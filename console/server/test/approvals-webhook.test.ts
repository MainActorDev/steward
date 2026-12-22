/** Per-webhook events and the `approval.requested` message (phase-6 plan §7, OQ2 = c; §13 done-when 18, 19; p10):
 *  - `PUT /api/projects/:id/webhook` takes `events` (alone: the selection only, no new secret); a bad value is refused
 *    400 `WEBHOOK_EVENTS_INVALID` before any SQL (and by the 0007 CHECK, 23514); audited with the events; `GET` returns
 *    them; a new webhook starts with `{budget}`;
 *  - p10 on the real `evaluateAlerts`: a crossed soft limit creates the alert row in every case but queues a budget
 *    delivery for `{budget}` 1, `{approval}` 0, `{budget,approval}` 1; the test button still sends for `{approval}`;
 *  - a new approval queues exactly one `approval.requested` delivery (no args) in the create statement, only for an
 *    enabled webhook with `approval` ticked; a resend queues none; the sender is woken once; with no sender on the
 *    instance (`STEWARD_CONSOLE_JOBS=off`) the row stays pending, nothing is sent; the delivery log lists its type. */

import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { call, makeApp, SAME_ORIGIN, type TestApp } from './helpers/app.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';
import { noLimit, seedKey } from './helpers/ingest.ts';
import { startReceiver, type Receiver } from './helpers/receiver.ts';
import { SecretKeys } from '../src/webhooks/box.ts';
import { saveWebhook } from '../src/webhooks/store.ts';
import { evaluateAlerts } from '../src/budget/alerts.ts';
import { readSpend } from '../src/budget/spend.ts';
import type { WebhookSender } from '../src/jobs/webhooks.ts';
import { DeliveriesResponse, WebhookResponse } from '../src/read/schemas.ts';

const KEYS = new SecretKeys(randomBytes(32));
let spanSeq = 0;
const span = (): string => (0x5000000000000 + ++spanSeq).toString(16).padStart(16, '0');

describeDb('per-webhook events and approval.requested', () => {
  let db: TestDb;
  let t: TestApp;
  let app: FastifyInstance;
  let rx: Receiver;
  let wakes = 0;
  const sqls: string[] = [];

  const req = (method: string, url: string, body?: unknown) => call(app, method, url, { ...(body !== undefined ? { body } : {}), headers: SAME_ORIGIN, cookie: null });
  const webhook = async (projectId: string, events: string, enabled = true): Promise<void> => {
    await t.pool.query(`INSERT INTO projects (id, name) VALUES ($1, $1) ON CONFLICT DO NOTHING`, [projectId]);
    await saveWebhook(t.pool, KEYS, projectId, new URL('https://hook.test/x'));
    await t.pool.query(`UPDATE project_webhooks SET events = $2, enabled = $3 WHERE project_id = $1`, [projectId, events, enabled]);
  };
  const deliveries = async (projectId: string) => (await t.pool.query(`SELECT id, status, attempt, body, alert_period, threshold FROM webhook_deliveries WHERE project_id = $1 ORDER BY created_at`, [projectId])).rows;
  const createApproval = (key: string, body: Record<string, unknown>) => app.inject({ method: 'POST', url: '/v1/approvals', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, payload: JSON.stringify(body) });
  const approvalBody = (over: Record<string, unknown> = {}) => ({ spanId: span(), runId: 'bbbbbbbbbbbbbbbb', traceId: 'c'.repeat(32), tool: 'send_email', args: '{"to":"a@example.com","note":"SECRETARGVALUE"}', argsRedactions: 0, argsTruncated: false, expiresInMs: 600_000, ...over });

  beforeAll(async () => {
    db = await createTestDb();
    rx = await startReceiver();
    // a sender stand-in that only counts wakes: nothing is ever sent from this app (as with STEWARD_CONSOLE_JOBS=off)
    t = await makeApp(db, { logins: false, secrets: KEYS }, {
      ingestBucket: noLimit(),
      webhookSender: { wake: () => { wakes += 1; } } as unknown as WebhookSender,
      webhookSend: { resolver: async (h) => { if (h === 'hook.test') return [{ address: '127.0.0.1', family: 4 }]; throw new Error('nx'); }, allow: rx.send.allow! },
    });
    app = t.app;
    const q = t.pool.query.bind(t.pool) as (...a: unknown[]) => Promise<unknown>;
    (t.pool as unknown as { query: (...a: unknown[]) => Promise<unknown> }).query = (...a: unknown[]) => { sqls.push(String(a[0])); return q(...a); };
    await t.pool.query(`INSERT INTO projects (id, name) VALUES ('pa', 'A'), ('pb', 'B')`);
  }, 60_000);
  afterAll(async () => { await rx.close(); await t.close(); await db.drop(); });

  it('D1: PUT events (alone or with url), refused before SQL when empty or unknown, audited, returned by GET; a new webhook starts {budget}', async () => {
    const put = await req('PUT', '/api/projects/pa/webhook', { url: 'https://hook.test/a' });
    expect(put.statusCode, put.body).toBe(200);
    expect(put.json()).toMatchObject({ host: 'hook.test', events: ['budget'], secret: expect.stringMatching(/^whsec_/) });
    const g = await req('GET', '/api/projects/pa/webhook');
    WebhookResponse.parse(g.json());
    expect(g.json().webhook.events).toEqual(['budget']);

    const only = await req('PUT', '/api/projects/pa/webhook', { events: ['approval', 'budget', 'approval'] });
    expect(only.statusCode, only.body).toBe(200);
    expect(only.json()).toEqual({ host: 'hook.test', events: ['budget', 'approval'] }); // no new secret
    expect((await req('PUT', '/api/projects/pa/webhook', { events: ['approval'] })).json()).toEqual({ host: 'hook.test', events: ['approval'] });
    expect((await req('GET', '/api/projects/pa/webhook')).json().webhook.events).toEqual(['approval']);
    // saving the URL again keeps the selection
    expect((await req('PUT', '/api/projects/pa/webhook', { url: 'https://hook.test/b' })).json().events).toEqual(['approval']);

    for (const bad of [[], ['other'], ['budget', 'other'], 'budget', [1], null, ['BUDGET']]) {
      sqls.length = 0;
      const r = await req('PUT', '/api/projects/pa/webhook', { events: bad });
      expect(r.statusCode, JSON.stringify(bad)).toBe(400);
      expect(r.json().code).toBe('WEBHOOK_EVENTS_INVALID');
      expect(sqls.filter((s) => /project_webhooks|audit_log/.test(s))).toEqual([]);
      const withUrl = await req('PUT', '/api/projects/pa/webhook', { url: 'https://hook.test/c', events: bad });
      expect(withUrl.json().code).toBe('WEBHOOK_EVENTS_INVALID');
    }
    expect((await req('GET', '/api/projects/pa/webhook')).json().webhook.events).toEqual(['approval']);
    expect((await req('PUT', '/api/projects/pa/webhook', {})).statusCode).toBe(400);
    expect((await req('PUT', '/api/projects/pb/webhook', { events: ['budget'] })).statusCode).toBe(404); // no webhook there
    for (const bad of ['{}', '{other}', '{budget,other}']) {
      await expect(t.pool.query(`UPDATE project_webhooks SET events = $2 WHERE project_id = $1`, ['pa', bad])).rejects.toMatchObject({ code: '23514' });
    }
    const au = (await t.pool.query(`SELECT detail FROM audit_log WHERE action = 'webhook_set' AND target_id = 'pa' ORDER BY id`)).rows.map((r) => r.detail);
    expect(au).toEqual([
      { host: 'hook.test', events: ['budget'] }, { host: 'hook.test', events: ['budget', 'approval'] },
      { host: 'hook.test', events: ['approval'] }, { host: 'hook.test', events: ['approval'] },
    ]);
  });

  it('DW 19 (p10) on the real evaluateAlerts: the alert row always, a budget delivery for {budget} 1, {approval} 0, {budget,approval} 1', async () => {
    const out: Record<string, [number, number]> = {};
    for (const [p, ev] of [['e1', '{budget}'], ['e2', '{approval}'], ['e3', '{budget,approval}']] as const) {
      await webhook(p, ev);
      await t.pool.query(`UPDATE projects SET budget_soft_usd = 1 WHERE id = $1`, [p]);
      await t.pool.query(`INSERT INTO usage (project_id, span_id, trace_id, run_id, model, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, priced, ts)
        VALUES ($1, 'aaaaaaaaaaaaaaaa', $2, 'bbbbbbbbbbbbbbbb', 'm', 1, 0, 0, 1, 2, true, now())`, [p, 'c'.repeat(32)]);
      const s = (await readSpend(t.pool, p))!;
      const created = await evaluateAlerts(t.pool, p, s);
      const alerts = (await t.pool.query(`SELECT count(*)::int AS n FROM budget_alerts WHERE project_id = $1`, [p])).rows[0].n as number;
      out[ev] = [alerts, created.filter((c) => c.deliveryId !== null).length];
      expect((await deliveries(p)).length).toBe(out[ev]![1]);
    }
    expect(out).toEqual({ '{budget}': [1, 1], '{approval}': [1, 0], '{budget,approval}': [1, 1] });
  });

  it('DW 19: the test button queues budget.test for a webhook with events {approval}', async () => {
    await webhook('e4', '{approval}');
    const r = await req('POST', '/api/projects/e4/webhook/test');
    expect(r.statusCode, r.body).toBe(202);
    expect((await deliveries('e4')).map((d) => d.body.type)).toEqual(['budget.test']);
  });

  it('DW 18: one approval.requested per new approval (no args) for an enabled webhook with `approval`; none for {budget}, disabled or no webhook; a resend none; jobs off: stays pending', async () => {
    const cases = [['a1', '{approval}', true, 1], ['a2', '{budget,approval}', true, 1], ['a3', '{budget}', true, 0], ['a4', '{approval}', false, 0], ['a5', null, true, 0]] as const;
    for (const [p, ev, enabled, want] of cases) {
      if (ev !== null) await webhook(p, ev, enabled);
      const key = (await seedKey(t.pool, p)).key;
      wakes = 0;
      const b = approvalBody();
      const r = await createApproval(key, b);
      expect(r.statusCode, r.body).toBe(201);
      const again = await createApproval(key, b);
      expect(again.statusCode).toBe(200);
      const ds = await deliveries(p);
      expect(ds.length, p).toBe(want);
      expect(wakes, p).toBe(want);
      if (want === 1) {
        const a = r.json() as { id: string; expiresAt: string };
        expect(ds[0]).toMatchObject({ status: 'pending', attempt: 0, alert_period: null, threshold: null });
        expect(ds[0].body).toEqual({
          type: 'approval.requested', timestamp: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/),
          data: { projectId: p, approvalId: a.id, tool: 'send_email', runId: 'bbbbbbbbbbbbbbbb', expiresAt: a.expiresAt, inboxUrl: `https://console.test/p/${p}/approvals` },
        });
        expect(JSON.stringify(ds[0].body)).not.toContain('SECRETARGVALUE');
        expect(JSON.stringify(ds[0].body)).not.toContain('a@example.com');
        const log = await req('GET', `/api/projects/${p}/webhook/deliveries`);
        DeliveriesResponse.parse(log.json());
        expect(log.json().deliveries.map((d: { type: string; threshold: string | null }) => [d.type, d.threshold])).toEqual([['approval.requested', null]]);
      }
    }
    // nothing sends on this instance: every queued row is still pending after a second
    await new Promise((r) => setTimeout(r, 1_000));
    expect((await t.pool.query(`SELECT count(*)::int AS n FROM webhook_deliveries WHERE body->>'type' = 'approval.requested' AND (status <> 'pending' OR attempt <> 0)`)).rows[0].n).toBe(0);
    expect(rx.got.length).toBe(0);
  });

  it('DW 18: 10 concurrent creates of one call (all past the resend check) → one row, one approval.requested, one wake', async () => {
    await webhook('a6', '{approval}');
    const key = (await seedKey(t.pool, 'a6')).key;
    wakes = 0;
    const b = approvalBody();
    const out = await Promise.all(Array.from({ length: 10 }, () => createApproval(key, b)));
    expect(out.map((r) => r.statusCode).sort()).toEqual([200, 200, 200, 200, 200, 200, 200, 200, 200, 201]);
    expect(new Set(out.map((r) => r.json().id)).size).toBe(1);
    expect((await deliveries('a6')).length).toBe(1);
    expect(wakes).toBe(1);
  });
});
