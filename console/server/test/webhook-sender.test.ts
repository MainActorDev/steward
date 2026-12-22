/** Alerts and the sender against PostgreSQL and a local receiver (phase-5 plan §8, D10, R5, OQ1; §13 done-when 3, 7,
 *  17): 10 concurrent crossing ingests → one alert row and one delivery; a limit edit in the same period sends nothing
 *  new; retries with an injected clock (attempt 3 at +6 min verified by the spec verifier, one webhook-id across
 *  attempts), a new sender instance (restart) resumes the schedule, `410` disables the webhook (audited as system),
 *  `400` fails without a retry. */

import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { makeApp, type TestApp } from './helpers/app.ts';
import { genEvents, noLimit, postEvents, seedKey } from './helpers/ingest.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';
import { startReceiver, type Receiver } from './helpers/receiver.ts';
import { SecretKeys } from '../src/webhooks/box.ts';
import { saveWebhook } from '../src/webhooks/store.ts';
import { createWebhookSender } from '../src/jobs/webhooks.ts';
import { specVerify } from './helpers/verify.ts';

const KEYS = new SecretKeys(randomBytes(32));

describeDb('budget alerts and the webhook sender', () => {
  let db: TestDb;
  let t: TestApp;
  let rx: Receiver;
  const logs: string[] = [];
  beforeAll(async () => {
    db = await createTestDb();
    t = await makeApp(db, { secrets: KEYS, logLevel: 'warn' }, { ingestBucket: noLimit(), logStream: { write: (l: string) => { logs.push(l); } } });
    rx = await startReceiver();
  }, 60_000);
  afterAll(async () => { await rx.close(); await t.close(); await db.drop(); });

  const row = async (id: string) => (await t.pool.query(`SELECT * FROM webhook_deliveries WHERE id = $1`, [id])).rows[0];

  it('DW 3: 10 concurrent crossing ingests → one alert per threshold and one delivery each; a raised limit crossed again sends nothing', async () => {
    const { key } = await seedKey(t.pool, 'race');
    await saveWebhook(t.pool, KEYS, 'race', rx.url('/ok'));
    await t.pool.query(`UPDATE projects SET budget_soft_usd = 0.000001, budget_hard_usd = 0.000002 WHERE id = 'race'`);
    const sets = await Promise.all(Array.from({ length: 10 }, () => genEvents(1, 2, 'race')));
    const res = await Promise.all(sets.map((ev) => postEvents(t.app, key, ev)));
    for (const r of res) expect(r.statusCode).toBe(200);
    // the losers of the race are quiet no-ops (ON CONFLICT DO NOTHING), not unique-violation errors
    expect(logs.filter((l) => l.includes('budget alert evaluation failed'))).toEqual([]);
    expect((await t.pool.query(`SELECT threshold, count(*)::int AS n FROM budget_alerts WHERE project_id = 'race' GROUP BY 1 ORDER BY 1`)).rows).toEqual([{ threshold: 'hard', n: 1 }, { threshold: 'soft', n: 1 }]);
    expect((await t.pool.query(`SELECT count(*)::int AS n FROM webhook_deliveries WHERE project_id = 'race'`)).rows[0].n).toBe(2);
    await t.pool.query(`UPDATE projects SET budget_hard_usd = 0.0000025 WHERE id = 'race'`);
    await postEvents(t.app, key, await genEvents(1, 2, 'race'));
    expect((await t.pool.query(`SELECT count(*)::int AS n FROM webhook_deliveries WHERE project_id = 'race'`)).rows[0].n).toBe(2);
    expect(logs.filter((l) => l.includes('budget alert evaluation failed'))).toEqual([]);
    const body = (await t.pool.query(`SELECT body FROM webhook_deliveries WHERE project_id = 'race' AND threshold = 'hard'`)).rows[0].body;
    expect(body).toMatchObject({ type: 'budget.threshold_crossed', data: { projectId: 'race', threshold: 'hard', limitUsd: 0.000002 } });
    await t.pool.query(`UPDATE webhook_deliveries SET status = 'delivered' WHERE project_id = 'race'`); // no sender runs in this app
  }, 60_000);

  it('DW 17 + DW 7: attempts at 0, +5 s, +6 min with a fresh signature each, one webhook-id; a restart resumes', async () => {
    await t.pool.query(`INSERT INTO projects (id, name) VALUES ('retry', 'R')`);
    const saved = (await saveWebhook(t.pool, KEYS, 'retry', rx.url('/seq/retry')))!;
    rx.scripts.set('retry', [500, 503, 200]);
    await t.pool.query(`INSERT INTO webhook_deliveries (id, project_id, status, next_attempt_at, body, url_host) VALUES ('00000000-0000-4000-8000-000000000017', 'retry', 'pending', now(), '{"type":"budget.test"}', 'hook.test')`);
    let clock = new Date(Date.now() + 1_000);
    const mk = () => createWebhookSender({ pool: t.pool, keys: KEYS, now: () => clock, send: rx.send, jitter: () => 0 });
    const n0 = rx.got.length;
    expect(await mk().round()).toBe(1);
    let r = await row('00000000-0000-4000-8000-000000000017');
    expect(r).toMatchObject({ status: 'pending', attempt: 1, http_status: 500, error_class: 'http_5xx' });
    expect(r.next_attempt_at.getTime() - clock.getTime()).toBe(5_000);
    expect(await mk().round()).toBe(0); // not due yet
    clock = new Date(clock.getTime() + 5_000);
    expect(await mk().round()).toBe(1); // a new instance: restart mid-schedule
    r = await row('00000000-0000-4000-8000-000000000017');
    expect(r).toMatchObject({ status: 'pending', attempt: 2 });
    expect(r.next_attempt_at.getTime() - clock.getTime()).toBe(300_000);
    clock = new Date(clock.getTime() + 355_000); // attempt 3 at +6 min from the first
    expect(await mk().round()).toBe(1);
    expect(await row('00000000-0000-4000-8000-000000000017')).toMatchObject({ status: 'delivered', attempt: 3, http_status: 200 });
    const sent = rx.got.slice(n0);
    expect(sent).toHaveLength(3);
    expect(new Set(sent.map((s) => s.headers['webhook-id']))).toEqual(new Set(['msg_00000000-0000-4000-8000-000000000017']));
    expect(new Set(sent.map((s) => s.headers['webhook-timestamp'])).size).toBe(3);
    const last = sent[2]!;
    expect(specVerify(saved.secret, last.headers, last.body, Math.floor(clock.getTime() / 1000))).toBe('ok');
    expect(specVerify(saved.secret, { ...last.headers, 'webhook-timestamp': sent[0]!.headers['webhook-timestamp'], 'webhook-signature': sent[0]!.headers['webhook-signature'] }, last.body, Math.floor(clock.getTime() / 1000))).toBe('timestamp out of tolerance');
  }, 30_000);

  it('DW 7: 410 disables the webhook (audited, actor system); 400 fails without a retry', async () => {
    await t.pool.query(`INSERT INTO projects (id, name) VALUES ('gone', 'G'), ('bad', 'B')`);
    await saveWebhook(t.pool, KEYS, 'gone', rx.url('/s/410'));
    await saveWebhook(t.pool, KEYS, 'bad', rx.url('/s/400'));
    await t.pool.query(`INSERT INTO webhook_deliveries (id, project_id, status, next_attempt_at, body) VALUES
      ('00000000-0000-4000-8000-000000000410', 'gone', 'pending', now(), '{}'), ('00000000-0000-4000-8000-000000000400', 'bad', 'pending', now(), '{}')`);
    const s = createWebhookSender({ pool: t.pool, keys: KEYS, now: () => new Date(Date.now() + 1_000), send: rx.send, jitter: () => 0 });
    expect(await s.round()).toBe(2);
    expect(await row('00000000-0000-4000-8000-000000000410')).toMatchObject({ status: 'failed', error_class: 'gone', attempt: 1 });
    expect(await row('00000000-0000-4000-8000-000000000400')).toMatchObject({ status: 'failed', error_class: 'http_4xx', attempt: 1, next_attempt_at: null });
    expect((await t.pool.query(`SELECT enabled, disabled_reason FROM project_webhooks WHERE project_id = 'gone'`)).rows[0]).toEqual({ enabled: false, disabled_reason: 'gone' });
    const a = (await t.pool.query(`SELECT actor_label, detail FROM audit_log WHERE action = 'webhook_disabled' AND target_id = 'gone'`)).rows;
    expect(a).toEqual([{ actor_label: 'system', detail: { host: 'hook.test', reason: 'gone' } }]);
  }, 30_000);

  it('a box that does not open is never sent and fails the delivery, but does NOT disable the webhook as if the receiver answered 410', async () => {
    await t.pool.query(`INSERT INTO projects (id, name) VALUES ('sealed', 'S')`);
    await saveWebhook(t.pool, KEYS, 'sealed', rx.url('/ok'));
    // the boxes are bound to their column (AAD): swapped, neither opens
    await t.pool.query(`UPDATE project_webhooks SET url_box = secret_box, secret_box = url_box WHERE project_id = 'sealed'`);
    await t.pool.query(`INSERT INTO webhook_deliveries (id, project_id, status, next_attempt_at, body) VALUES ('00000000-0000-4000-8000-0000000000b0', 'sealed', 'pending', now(), '{}')`);
    const n0 = rx.got.length;
    const s = createWebhookSender({ pool: t.pool, keys: KEYS, now: () => new Date(Date.now() + 1_000), send: rx.send, jitter: () => 0 });
    expect(await s.round()).toBe(1);
    expect(rx.got.length).toBe(n0);
    expect(await row('00000000-0000-4000-8000-0000000000b0')).toMatchObject({ status: 'failed', attempt: 1, http_status: null });
    expect((await t.pool.query(`SELECT enabled, disabled_reason FROM project_webhooks WHERE project_id = 'sealed'`)).rows[0]).toEqual({ enabled: true, disabled_reason: null });
    expect((await t.pool.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'webhook_disabled' AND target_id = 'sealed'`)).rows[0].n).toBe(0);
  }, 30_000);
});
