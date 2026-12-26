/** Per-serve-key spend alerts (steward serve plan §12d build notes, owner 2026-12-26; the Edit limits dialog's "One
 *  alert when this key's spend passes it"). After an ingest batch commits, each serve key the batch attributed spend to
 *  is checked against its own limits with the key's month spend (`budget/key-spend.ts`, the project's split: the soft
 *  alert counts all spend, the hard one only budgeted spend). A crossing inserts `serve_key_alerts … ON CONFLICT DO
 *  NOTHING`, so exactly one alert per key per threshold per budget month, also after a limit edit; with an enabled
 *  budget webhook it queues one `budget.threshold_crossed` delivery whose body carries `serveKeyId` (and its row
 *  `serve_key_id`). The project's own alerts and their delivery join never see a key's alert. */

import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { evaluateKeyAlerts } from '../src/budget/alerts.ts';
import { SecretKeys } from '../src/webhooks/box.ts';
import { saveWebhook } from '../src/webhooks/store.ts';
import { call, login, makeApp, seedUser, truncateAll, type TestApp } from './helpers/app.ts';
import { genEvents, noLimit, postEvents, seedKey, type Ev, type SeededKey } from './helpers/ingest.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

const KEYS = new SecretKeys(randomBytes(32));

describeDb('per-serve-key spend alerts', () => {
  let db: TestDb;
  let t: TestApp;
  let ingest: SeededKey;
  let a: SeededKey;
  let b: SeededKey;
  beforeAll(async () => { db = await createTestDb(); t = await makeApp(db, {}, { ingestBucket: noLimit() }); }, 60_000);
  afterAll(async () => { await t.close(); await db.drop(); });
  beforeEach(async () => {
    await truncateAll(t.pool);
    ingest = await seedKey(t.pool, 'pa');
    a = await seedKey(t.pool, 'pa', { scope: 'serve' });
    b = await seedKey(t.pool, 'pa', { scope: 'serve' });
  });

  const limits = (keyId: string, soft: number | null, hard: number | null) =>
    t.pool.query(`UPDATE project_keys SET budget_soft_usd = $2, budget_hard_usd = $3 WHERE id = $1`, [keyId, soft, hard]);
  /** one fresh run (new ids) whose model calls cost `usd` in total, sent by `keyId`'s caller (null: no caller) */
  const run = async (keyId: string | null, usd: number): Promise<void> => {
    const ev = await genEvents(1, 1, 'pa');
    const priced = ev.filter((e) => (e as { cost?: { priced?: boolean } }).cost?.priced);
    expect(priced.length).toBeGreaterThan(0);
    const out = ev.map((e) => {
      const withCost = priced.includes(e) ? { ...e, cost: { ...(e as { cost: object }).cost, usd: usd / priced.length } } : e;
      return (keyId === null ? withCost : { ...withCost, caller: { keyId } }) as Ev;
    });
    const r = await postEvents(t.app, ingest.key, out);
    expect(r.statusCode, r.body).toBe(200);
  };
  const keyAlerts = async () => (await t.pool.query(`SELECT key_id, threshold, limit_usd::text AS l, spent_usd::text AS s, to_char(period, 'YYYY-MM') AS p FROM serve_key_alerts ORDER BY crossed_at, threshold`)).rows;
  const deliveries = async () => (await t.pool.query(`SELECT serve_key_id, threshold, to_char(alert_period, 'YYYY-MM') AS p, body FROM webhook_deliveries ORDER BY created_at, id`)).rows;
  const month = new Date().toISOString().slice(0, 7);

  it('soft then hard, once each per month; repeat batches and a limit edit add none; with a webhook one delivery each carrying serveKeyId', async () => {
    await saveWebhook(t.pool, KEYS, 'pa', new URL('https://hooks.example.com/x'));
    await limits(a.keyId, 1, 2);
    await run(a.keyId, 0.5);
    expect(await keyAlerts()).toEqual([]);
    await run(a.keyId, 0.75); // 1.25 ≥ soft 1
    await run(a.keyId, 0.25); // still soft: no second soft alert
    expect(await keyAlerts()).toEqual([{ key_id: a.keyId, threshold: 'soft', l: '1', s: '1.25', p: month }]);
    await run(a.keyId, 1); // 2.5 ≥ hard 2
    await limits(a.keyId, 0.5, 2.25); // an edit below the spend: still one per threshold per month
    await run(a.keyId, 1);
    expect((await keyAlerts()).map((x: { threshold: string }) => x.threshold)).toEqual(['soft', 'hard']);
    const d = await deliveries();
    expect(d.map((x: { serve_key_id: string; threshold: string; p: string }) => [x.serve_key_id, x.threshold, x.p])).toEqual([[a.keyId, 'soft', month], [a.keyId, 'hard', month]]);
    expect(d[1].body).toEqual({ type: 'budget.threshold_crossed', timestamp: expect.any(String), data: { projectId: 'pa', serveKeyId: a.keyId, threshold: 'hard', period: month, spentUsd: 2.5, limitUsd: 2, unpricedCalls: 0 } });
  });

  it('each key on its own: only the key whose spend crossed alerts; no caller and keys without limits never alert; no webhook → the alert row only', async () => {
    await limits(a.keyId, 1, null);
    await limits(b.keyId, 5, null);
    await run(a.keyId, 2);
    await run(b.keyId, 2);
    await run(null, 50);
    expect((await keyAlerts()).map((x: { key_id: string }) => x.key_id)).toEqual([a.keyId]);
    expect(await deliveries()).toEqual([]);
  });

  it('the project\'s alerts and their delivery join never see a key\'s alert (same period and threshold)', async () => {
    await saveWebhook(t.pool, KEYS, 'pa', new URL('https://hooks.example.com/x'));
    await t.pool.query(`UPDATE projects SET budget_soft_usd = 1 WHERE id = 'pa'`);
    await limits(a.keyId, 1, null);
    await run(a.keyId, 2); // both cross soft in one batch
    const d = await deliveries();
    expect(d.map((x: { serve_key_id: string | null }) => x.serve_key_id).sort()).toEqual([a.keyId, null].sort());
    await seedUser(t.pool, { email: 'm@example.com' });
    const cookie = await login(t.app, 'm@example.com');
    // tell the two messages apart: the project's delivered, the key's still pending and the newer of the two
    await t.pool.query(`UPDATE webhook_deliveries SET status = 'delivered', attempt = 1, http_status = 204, finished_at = now() WHERE serve_key_id IS NULL`);
    await t.pool.query(`UPDATE webhook_deliveries SET created_at = now() + interval '1 second' WHERE serve_key_id IS NOT NULL`);
    const r = await call(t.app, 'GET', '/api/projects/pa/budget', { cookie });
    expect(r.json().alerts).toHaveLength(1);
    expect(r.json().alerts[0].delivery).toMatchObject({ status: 'delivered', httpStatus: 204 });
    const list = (await call(t.app, 'GET', '/api/projects/pa/webhook/deliveries', { cookie })).json().deliveries as { serveKeyId: string | null }[];
    expect(list.map((x) => x.serveKeyId).sort()).toEqual([a.keyId, null].sort());
    // the project alert's delivery is the project's message (no serveKeyId in its body)
    const projectDelivery = d.find((x: { serve_key_id: string | null }) => x.serve_key_id === null)!;
    expect(projectDelivery.body.data).not.toHaveProperty('serveKeyId');
  });

  it('the hard alert counts only budgeted spend, the soft one all spend (the project split)', async () => {
    await limits(a.keyId, 3, 3);
    await t.pool.query(`INSERT INTO usage (project_id, span_id, trace_id, run_id, model, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, priced, ts, budgeted, serve_key_id)
      VALUES ('pa', 'k1', 't', 'r', 'm', 1, 0, 0, 1, 2, true, now(), true, $1), ('pa', 'k2', 't', 'r', 'm', 1, 0, 0, 1, 2, true, now(), false, $1)`, [a.keyId]);
    const created = await evaluateKeyAlerts(t.pool, 'pa', [a.keyId]);
    expect(created.map((c) => [c.keyId, c.threshold])).toEqual([[a.keyId, 'soft']]);
    expect(await keyAlerts()).toEqual([{ key_id: a.keyId, threshold: 'soft', l: '3', s: '4', p: month }]);
  });
});
