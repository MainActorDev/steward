/** Budget and webhook /api routes, the §15 leak test, delete preview and delivery retention (phase-5 plan §10, §13c,
 *  §15; §13 done-when 8, 14, 23): limits read and changed (audited old/new), `BUDGET_INVALID`; the URL refused with a
 *  reason class only; the secret answered once and never readable again; members see host only; deliveries paged;
 *  a planted token (an unparsable URL, a URL failing DNS, one failing TLS) appears in no answer, server log line,
 *  audit row, delivery row or PG log line; the three new tables are in the delete preview and go with the project;
 *  deliveries older than 30 days go at retention. */

import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { call, makeApp, SAME_ORIGIN, type TestApp } from './helpers/app.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';
import { startReceiver, type Receiver } from './helpers/receiver.ts';
import { SecretKeys } from '../src/webhooks/box.ts';
import { createWebhookSender } from '../src/jobs/webhooks.ts';
import { runRetention } from '../src/jobs/retention.ts';
import { BudgetResponse, DeliveriesResponse, WebhookResponse } from '../src/read/schemas.ts';

const KEYS = new SecretKeys(randomBytes(32));
const TOKEN = 'LEAKTOKEN' + randomBytes(8).toString('hex');
const PG_LOG = process.env['STEWARD_TEST_PG_LOG'];

describeDb('budget and webhook /api routes', () => {
  let db: TestDb;
  let t: TestApp;
  let rx: Receiver;
  const logs: string[] = [];
  let pgLogStart = 0;
  beforeAll(async () => {
    db = await createTestDb();
    rx = await startReceiver();
    if (PG_LOG && existsSync(PG_LOG)) pgLogStart = statSync(PG_LOG).size;
    t = await makeApp(db, { logins: false, secrets: KEYS, logLevel: 'trace' }, {
      logStream: { write: (l: string) => { logs.push(l); } },
      webhookSend: { resolver: async (h) => { if (h === 'hook.test' || h === 'evil.test') return [{ address: '127.0.0.1', family: 4 }]; throw new Error('nx'); }, allow: rx.send.allow! },
    });
    await t.pool.query(`INSERT INTO projects (id, name) VALUES ('pa', 'A'), ('pb', 'B')`);
  }, 60_000);
  afterAll(async () => { await rx.close(); await t.close(); await db.drop(); });

  const req = (method: string, url: string, body?: unknown) => call(t.app, method, url, { ...(body !== undefined ? { body } : {}), headers: SAME_ORIGIN, cookie: null });

  it('limits: GET, PATCH (audited old/new), BUDGET_INVALID; GET carries calls, unpriced and alerts', async () => {
    const g0 = await req('GET', '/api/projects/pa/budget');
    expect(g0.statusCode).toBe(200);
    expect(g0.json()).toMatchObject({ budget: { state: 'none', softUsd: null, hardUsd: null }, calls: 0, unpricedCalls: 0, alerts: [] });
    // review S4 L1: more than 6 decimals is refused, never rounded (1e-7 would have become a $0 hard limit)
    for (const [bad, field] of [[{ softUsd: 5, hardUsd: 10.1234567 }, 'hardUsd'], [{ hardUsd: 1e-7 }, 'hardUsd'], [{ softUsd: 0.0000004 }, 'softUsd']] as const) {
      const r = await req('PATCH', '/api/projects/pa/budget', bad);
      expect([r.statusCode, r.json().code, r.json().detail]).toEqual([400, 'BUDGET_INVALID', `${field}: a limit has at most 6 decimals`]);
    }
    expect((await t.pool.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'budget_updated' AND target_id = 'pa'`)).rows[0].n).toBe(0);
    const p = await req('PATCH', '/api/projects/pa/budget', { softUsd: 5, hardUsd: 10.123457 });
    expect(p.statusCode, p.body).toBe(200);
    expect(p.json()).toEqual({ softUsd: 5, hardUsd: 10.123457 });
    for (const bad of [{ softUsd: 0 }, { hardUsd: -1 }, { softUsd: 20 }, { softUsd: 'x' }, { other: 1 }]) {
      const r = await req('PATCH', '/api/projects/pa/budget', bad);
      expect(r.statusCode).toBe(400);
    }
    expect((await req('PATCH', '/api/projects/pa/budget', { softUsd: 20 })).json().code).toBe('BUDGET_INVALID');
    expect((await req('PATCH', '/api/projects/pa/budget', { hardUsd: null })).json()).toEqual({ softUsd: 5, hardUsd: null });
    const au = (await t.pool.query(`SELECT detail FROM audit_log WHERE action = 'budget_updated' AND target_id = 'pa' ORDER BY id`)).rows.map((r) => r.detail);
    expect(au[0]).toEqual({ old: { softUsd: null, hardUsd: null }, new: { softUsd: 5, hardUsd: 10.123457 } });
    expect(au.at(-1)).toEqual({ old: { softUsd: 5, hardUsd: 10.123457 }, new: { softUsd: 5, hardUsd: null } });
    expect((await req('GET', '/api/projects/nope/budget')).statusCode).toBe(404);
  });

  it('5.3: each alert carries its newest alert delivery (never a budget.test one), null without one; the answer parses', async () => {
    await t.pool.query(`INSERT INTO projects (id, name) VALUES ('pd', 'D')`);
    await t.pool.query(`UPDATE projects SET budget_soft_usd = 1, budget_hard_usd = 2 WHERE id = 'pd'`);
    const P = `date_trunc('month', now() AT TIME ZONE 'UTC')::date`;
    await t.pool.query(`INSERT INTO budget_alerts (project_id, period, threshold, limit_usd, spent_usd, crossed_at) VALUES
      ('pd', ${P}, 'soft', 1, 1.5, now() - interval '2 hours'), ('pd', ${P}, 'hard', 2, 2.25, now() - interval '1 hour')`);
    // soft: an older failed message, the newer retrying one (the answer), and a newer budget.test row on the same keys
    await t.pool.query(`INSERT INTO webhook_deliveries (id, project_id, alert_period, threshold, attempt, status, http_status, error_class, body, url_host, created_at) VALUES
      (gen_random_uuid(), 'pd', ${P}, 'soft', 3, 'failed', 503, 'http_5xx', '{"type":"budget.soft"}', 'hook.test', now() - interval '90 minutes'),
      (gen_random_uuid(), 'pd', ${P}, 'soft', 2, 'pending', 502, 'http_5xx', '{"type":"budget.soft"}', 'hook.test', now() - interval '30 minutes'),
      (gen_random_uuid(), 'pd', ${P}, 'soft', 1, 'delivered', 204, NULL, '{"type":"budget.test"}', 'hook.test', now() - interval '1 minute')`);
    const r = await req('GET', '/api/projects/pd/budget');
    expect(r.statusCode, r.body).toBe(200);
    const body = BudgetResponse.parse(r.json());
    expect(body.alerts.map((a) => [a.threshold, a.delivery])).toEqual([
      ['soft', { status: 'pending', attempt: 2, httpStatus: 502, errorClass: 'http_5xx' }],
      ['hard', null],
    ]);
    // a Console without the secret key says so on the webhook read (contract §18.5)
    const nokey = await makeApp(db, { logins: false });
    try {
      const w = await call(nokey.app, 'GET', '/api/projects/pd/webhook', { headers: SAME_ORIGIN, cookie: null });
      expect(WebhookResponse.parse(w.json())).toEqual({ webhook: null, secretKey: 'missing' });
    } finally { await nokey.close(); }
    // the later sender test (DW 23) must not pick up these hand-made pending rows
    await t.pool.query(`DELETE FROM webhook_deliveries WHERE project_id = 'pd'`);
  });

  it('webhook: PUT answers the secret once; GET shows host only; secret replaced once; DELETE; all audited host only', async () => {
    expect((await req('GET', '/api/projects/pa/webhook')).json()).toEqual({ webhook: null, secretKey: 'set' });
    const put = await req('PUT', '/api/projects/pa/webhook', { url: `https://hook.test:${rx.port}/ok/${TOKEN}?q=${TOKEN}` });
    expect(put.statusCode, put.body).toBe(200);
    const { secret, host } = put.json();
    expect(host).toBe('hook.test');
    expect(secret).toMatch(/^whsec_/);
    expect(put.body).not.toContain(TOKEN);
    const g = await req('GET', '/api/projects/pa/webhook');
    WebhookResponse.parse(g.json());
    expect(g.json().webhook).toMatchObject({ host: 'hook.test', enabled: true, disabledReason: null, keyKnown: true, lastDelivery: null });
    expect(g.body).not.toContain(TOKEN);
    expect(g.body).not.toContain(secret);
    const s2 = await req('POST', '/api/projects/pa/webhook/secret');
    expect(s2.statusCode).toBe(200);
    expect(s2.json().secret).toMatch(/^whsec_/);
    expect(s2.json().secret).not.toBe(secret);
    const del = await req('DELETE', '/api/projects/pa/webhook');
    expect(del.statusCode).toBe(204);
    expect((await req('DELETE', '/api/projects/pa/webhook')).statusCode).toBe(404);
    const au = (await t.pool.query(`SELECT action, detail FROM audit_log WHERE action LIKE 'webhook_%' AND target_id = 'pa' ORDER BY id`)).rows;
    expect(au).toEqual([
      { action: 'webhook_set', detail: { host: 'hook.test', events: ['budget'] } },
      { action: 'webhook_secret_rotated', detail: { host: 'hook.test' } },
      { action: 'webhook_removed', detail: { host: 'hook.test' } },
    ]);
  });

  it('WEBHOOK_URL_REFUSED names a reason class only', async () => {
    const cases: [unknown, string][] = [
      [`https://hooks.example.com /services/${TOKEN}`, 'unparsable'], [`http://hook.test/${TOKEN}`, 'not_https'],
      [`https://nx.test/${TOKEN}`, 'dns'], [`https://127.0.0.2/${TOKEN}`, 'blocked_address'], [42, 'unparsable'],
    ];
    for (const [url, reason] of cases) {
      const r = await req('PUT', '/api/projects/pb/webhook', { url });
      expect(r.statusCode).toBe(400);
      expect(r.json().code).toBe('WEBHOOK_URL_REFUSED');
      expect(r.json().detail).toContain(reason);
      expect(r.body).not.toContain(TOKEN);
    }
  });

  it('DW 23: a planted token fails at DNS and TLS through the sender; it is in no answer, log, audit row, delivery row or PG log', async () => {
    // TLS: a name the receiver's certificate does not cover; DNS: a name the sender's resolver does not know
    for (const [p, url] of [['pb', `https://evil.test:${rx.port}/tls/${TOKEN}`], ['pa', `https://hook.test:${rx.port}/dns/${TOKEN}`]] as const) {
      const r = await req('PUT', `/api/projects/${p}/webhook`, { url });
      expect(r.statusCode, r.body).toBe(200);
      expect(r.body).not.toContain(TOKEN);
      expect((await req('POST', `/api/projects/${p}/webhook/test`)).statusCode).toBe(202);
    }
    const senderLogs: string[] = [];
    const s = createWebhookSender({
      pool: t.pool, keys: KEYS, now: () => new Date(Date.now() + 1_000), jitter: () => 0,
      log: (_l, m, e) => senderLogs.push(`${m} ${JSON.stringify(e ?? {})}`),
      send: { ca: rx.send.ca!, allow: rx.send.allow!, resolver: async (h) => { if (h === 'evil.test') return [{ address: '127.0.0.1', family: 4 }]; throw Object.assign(new Error(`nx ${h}`), { code: 'ENOTFOUND' }); } },
    });
    expect(await s.round()).toBe(2);
    const rows = (await t.pool.query(`SELECT d.*, d.body::text AS b FROM webhook_deliveries d ORDER BY project_id`)).rows;
    expect(rows.map((r) => [r.project_id, r.error_class])).toEqual([['pa', 'dns'], ['pb', 'tls']]);
    const lists = [
      ...(await req('GET', '/api/projects/pa/webhook/deliveries')).body, ...(await req('GET', '/api/projects/pb/webhook/deliveries')).body,
      (await req('GET', '/api/projects/pa/webhook')).body, (await req('GET', '/api/projects/pb/webhook')).body,
    ].join('');
    expect(lists).not.toContain(TOKEN);
    expect(JSON.stringify(rows)).not.toContain(TOKEN);
    expect(JSON.stringify((await t.pool.query(`SELECT * FROM audit_log`)).rows)).not.toContain(TOKEN);
    expect(JSON.stringify((await t.pool.query(`SELECT * FROM project_webhooks`)).rows)).not.toContain(TOKEN);
    expect(logs.length).toBeGreaterThan(5);
    expect(logs.join('\n')).not.toContain(TOKEN);
    expect(senderLogs.join('\n')).not.toContain(TOKEN);
    // a forced constraint failure on project_webhooks: its row (boxes + host) may reach the PG log, never the token
    await expect(t.pool.query(`INSERT INTO project_webhooks (project_id, url_box, url_host, secret_box, key_id) SELECT 'nope', url_box, url_host, secret_box, key_id FROM project_webhooks LIMIT 1`)).rejects.toMatchObject({ code: '23503' });
    if (PG_LOG && existsSync(PG_LOG)) {
      const tail = readFileSync(PG_LOG).subarray(pgLogStart).toString('utf8');
      expect(tail).not.toContain(TOKEN);
      process.stdout.write(`DW 23: PG log checked (${tail.length} new bytes), token absent\n`);
    } else {
      process.stdout.write('DW 23: NOTE the PG-log leg did not run: set STEWARD_TEST_PG_LOG to the cluster log file\n');
    }
  }, 30_000);

  it('deliveries list: newest first, paged by cursor; a bad cursor is 400', async () => {
    for (let i = 0; i < 5; i++) await t.pool.query(`INSERT INTO webhook_deliveries (id, project_id, status, body, url_host, created_at) VALUES (gen_random_uuid(), 'pb', 'delivered', '{"type":"budget.test"}', 'evil.test', now() - make_interval(mins => $1))`, [i + 1]);
    const a = DeliveriesResponse.parse((await req('GET', '/api/projects/pb/webhook/deliveries?limit=4')).json());
    expect(a.deliveries).toHaveLength(4);
    const b = (await req('GET', `/api/projects/pb/webhook/deliveries?limit=4&before=${a.next}`)).json();
    expect(b.deliveries).toHaveLength(2);
    expect(b.next).toBeNull();
    const all = [...a.deliveries, ...b.deliveries].map((d: { createdAt: string }) => d.createdAt);
    expect(all).toEqual([...all].sort().reverse());
    expect((await req('GET', '/api/projects/pb/webhook/deliveries?before=x')).statusCode).toBe(400);
  });

  it('DW 8: deliveries older than 30 days go at retention', async () => {
    await t.pool.query(`INSERT INTO webhook_deliveries (id, project_id, status, body, created_at) VALUES ('00000000-0000-4000-8000-000000000030', 'pb', 'delivered', '{}', now() - interval '31 days'), ('00000000-0000-4000-8000-000000000029', 'pb', 'delivered', '{}', now() - interval '29 days')`);
    const r = await runRetention(t.pool, new Date());
    expect((r.details as { deleted: Record<string, number> }).deleted['webhook_deliveries']).toBe(1);
    const ids = (await t.pool.query(`SELECT id FROM webhook_deliveries WHERE id IN ('00000000-0000-4000-8000-000000000030', '00000000-0000-4000-8000-000000000029')`)).rows.map((x) => x.id);
    expect(ids).toEqual(['00000000-0000-4000-8000-000000000029']);
  });

  it('DW 14: budget_alerts, project_webhooks and webhook_deliveries are in the delete preview and go with the project', async () => {
    await t.pool.query(`INSERT INTO budget_alerts (project_id, period, threshold, limit_usd, spent_usd) VALUES ('pb', '2026-12-01', 'soft', 1, 2)`);
    const pv = await req('GET', '/api/projects/pb/delete-preview');
    expect(pv.statusCode).toBe(200);
    const counts = JSON.stringify(pv.json());
    for (const tbl of ['budget_alerts', 'project_webhooks', 'webhook_deliveries']) expect(counts).toContain(`"${tbl}":`);
    const d = await req('DELETE', '/api/projects/pb', { confirm: 'pb' });
    expect(d.statusCode, d.body).toBeLessThan(300);
    for (const tbl of ['budget_alerts', 'project_webhooks', 'webhook_deliveries']) {
      expect((await t.pool.query(`SELECT count(*)::int AS n FROM ${tbl} WHERE project_id = 'pb'`)).rows[0].n).toBe(0);
    }
  });
});
