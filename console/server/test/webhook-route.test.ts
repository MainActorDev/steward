/** The test-webhook route and delivery latency (phase-5 plan §10 R16, D10 R6; §13 done-when 18): 202 and a
 *  `budget.test` delivery with no alert row, 429 within 10 s, host-only audit, 404 without a webhook, 409 when the
 *  webhook is disabled or the key is missing (member → 403 is in the role matrix). DW 18: with a running sender the
 *  first attempt leaves < 2 s after the crossing ingest; with jobs off on the only instance the delivery stays
 *  `pending` and the System-row data says `off`. */

import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { call, makeApp, SAME_ORIGIN, type TestApp } from './helpers/app.ts';
import { genEvents, noLimit, postEvents, seedKey } from './helpers/ingest.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';
import { startReceiver, type Receiver } from './helpers/receiver.ts';
import { SecretKeys } from '../src/webhooks/box.ts';
import { saveWebhook } from '../src/webhooks/store.ts';
import { createWebhookSender, senderStatus, type WebhookSender } from '../src/jobs/webhooks.ts';

const KEYS = new SecretKeys(randomBytes(32));
const TOKEN = 'ROUTETOKEN' + randomBytes(6).toString('hex');

describeDb('test-webhook route and delivery latency', () => {
  let db: TestDb;
  let rx: Receiver;
  let on: TestApp; let sender: WebhookSender;
  let off: TestApp; let idle: WebhookSender;
  let noKey: TestApp;
  let clock = new Date('2027-05-01T10:00:00Z');
  beforeAll(async () => {
    db = await createTestDb();
    rx = await startReceiver();
    const p = (await import('../src/db/pool.ts')).createPool(db.url, { max: 5 });
    sender = createWebhookSender({ pool: p, keys: KEYS, send: rx.send, pollMs: 60_000 }); // only a wake can meet 2 s
    idle = createWebhookSender({ pool: p, keys: KEYS, send: rx.send }); // never started: jobs off
    on = await makeApp(db, { logins: false, secrets: KEYS }, { ingestBucket: noLimit(), webhookSender: sender, now: () => clock });
    off = await makeApp(db, { logins: false, secrets: KEYS }, { ingestBucket: noLimit(), webhookSender: idle });
    noKey = await makeApp(db, { logins: false }, { ingestBucket: noLimit() });
    (on as unknown as { p: unknown }).p = p;
    sender.start();
  }, 60_000);
  afterAll(async () => { await sender.stop(); await rx.close(); await noKey.close(); await off.close(); await on.close(); await db.drop(); });

  const test = (app: TestApp, id: string) => call(app.app, 'POST', `/api/projects/${id}/webhook/test`, { body: {}, headers: SAME_ORIGIN, cookie: null });

  it('202, a budget.test delivery, no alert row, host-only audit; 429 within 10 s; 202 again after 10 s', async () => {
    await on.pool.query(`INSERT INTO projects (id, name) VALUES ('tw', 'T')`);
    await saveWebhook(on.pool, KEYS, 'tw', rx.url(`/ok/${TOKEN}`));
    const a = await test(on, 'tw');
    expect(a.statusCode, a.body).toBe(202);
    expect(a.json()).toEqual({ deliveryId: expect.any(String), host: 'hook.test' });
    expect(a.body).not.toContain(TOKEN);
    const d = (await on.pool.query(`SELECT alert_period, threshold, body, url_host FROM webhook_deliveries WHERE id = $1`, [a.json().deliveryId])).rows[0];
    expect(d).toMatchObject({ alert_period: null, threshold: null, url_host: 'hook.test', body: { type: 'budget.test', data: { projectId: 'tw', test: true } } });
    expect((await on.pool.query(`SELECT count(*)::int AS n FROM budget_alerts WHERE project_id = 'tw'`)).rows[0].n).toBe(0);
    const au = (await on.pool.query(`SELECT detail FROM audit_log WHERE action = 'webhook_tested' AND target_id = 'tw'`)).rows;
    expect(au).toEqual([{ detail: { host: 'hook.test' } }]);
    clock = new Date(clock.getTime() + 9_000);
    const b = await test(on, 'tw');
    expect(b.statusCode).toBe(429);
    expect(b.json().code).toBe('RATE_LIMITED');
    expect(b.headers['retry-after']).toBe('1');
    clock = new Date(clock.getTime() + 1_000);
    expect((await test(on, 'tw')).statusCode).toBe(202);
  });

  it('404 without a project or a webhook; 409 when disabled; 409 SECRET_KEY_MISSING without a key', async () => {
    await on.pool.query(`INSERT INTO projects (id, name) VALUES ('nohook', 'N'), ('dis', 'D')`);
    expect((await test(on, 'missing')).statusCode).toBe(404);
    expect((await test(on, 'nohook')).statusCode).toBe(404);
    await saveWebhook(on.pool, KEYS, 'dis', rx.url('/ok'));
    await on.pool.query(`UPDATE project_webhooks SET enabled = false, disabled_reason = 'gone' WHERE project_id = 'dis'`);
    const d = await test(on, 'dis');
    expect(d.statusCode).toBe(409);
    expect(d.json().code).toBe('WEBHOOK_DISABLED');
    const k = await test(noKey, 'tw');
    expect(k.statusCode).toBe(409);
    expect(k.json().code).toBe('SECRET_KEY_MISSING');
  });

  it('DW 18: the first attempt leaves < 2 s after the crossing ingest (woken, not the 60 s tick)', async () => {
    const { key } = await seedKey(on.pool, 'fast');
    await saveWebhook(on.pool, KEYS, 'fast', rx.url('/ok/fast'));
    await on.pool.query(`UPDATE projects SET budget_hard_usd = 0.000001 WHERE id = 'fast'`);
    const ev = await genEvents(1, 2, 'fast');
    const t0 = Date.now();
    expect((await postEvents(on.app, key, ev)).json().budget.state).toBe('hard');
    const deadline = Date.now() + 3_000;
    while (!rx.got.some((g) => g.path === '/ok/fast') && Date.now() < deadline) await new Promise((r) => setTimeout(r, 20));
    const hit = rx.got.find((g) => g.path === '/ok/fast');
    expect(hit).toBeDefined();
    const ms = hit!.at - t0;
    process.stdout.write(`DW 18: first attempt left ${ms} ms after the crossing ingest\n`);
    expect(ms).toBeLessThan(2_000);
    expect(await senderStatus(on.pool, sender, KEYS)).toMatchObject({ state: 'running', cap: 16 });
  });

  it('DW 18: jobs off on the only instance → the delivery stays pending; the System-row data says off', async () => {
    const { key } = await seedKey(off.pool, 'slow');
    await saveWebhook(off.pool, KEYS, 'slow', rx.url('/ok/slow'));
    await off.pool.query(`UPDATE projects SET budget_hard_usd = 0.000001 WHERE id = 'slow'`);
    await sender.stop(); // the only instance now has jobs off
    expect((await postEvents(off.app, key, await genEvents(1, 2, 'slow'))).json().budget.state).toBe('hard');
    await new Promise((r) => setTimeout(r, 2_500));
    expect(rx.got.some((g) => g.path === '/ok/slow')).toBe(false);
    expect((await off.pool.query(`SELECT status FROM webhook_deliveries WHERE project_id = 'slow'`)).rows).toEqual([{ status: 'pending' }]);
    const st = await senderStatus(off.pool, off.app.webhookSender, KEYS);
    expect(st).toMatchObject({ state: 'off', inFlight: 0 });
    expect(st.pending).toBeGreaterThanOrEqual(1);
    expect(await senderStatus(off.pool, null, undefined)).toMatchObject({ state: 'no_key' });
  }, 10_000);
});
