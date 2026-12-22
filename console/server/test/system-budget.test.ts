/** System and key-health read side of stage 5.2 (phase-5 plan §8b, D8 N5, R13): `/api/system` shows the secret key
 *  as `set`/`missing` only (never its id), the sender state and counts, pending rows under an unknown key id, and the
 *  ack budget query's p99 and errors; key health's `lastBudgetCheckAt` is written by `GET /v1/budget` (not by acks),
 *  at most once a minute per key. */

import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { call, makeApp, SAME_ORIGIN, type TestApp } from './helpers/app.ts';
import { genEvents, noLimit, postEvents, seedKey } from './helpers/ingest.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';
import { SecretKeys } from '../src/webhooks/box.ts';
import { saveWebhook } from '../src/webhooks/store.ts';
import { SystemResponse } from '../src/read/schemas.ts';

const KEYS = new SecretKeys(randomBytes(32));
const OTHER = new SecretKeys(randomBytes(32));

describeDb('System rows and key health for budgets and webhooks', () => {
  let db: TestDb;
  let t: TestApp;
  let bare: TestApp;
  beforeAll(async () => {
    db = await createTestDb();
    t = await makeApp(db, { logins: false, secrets: KEYS }, { ingestBucket: noLimit() });
    bare = await makeApp(db, { logins: false }, { ingestBucket: noLimit() });
  }, 60_000);
  afterAll(async () => { await bare.close(); await t.close(); await db.drop(); });

  const sys = async (app: TestApp) => { const r = await call(app.app, 'GET', '/api/system', { headers: SAME_ORIGIN, cookie: null }); expect(r.statusCode, r.body).toBe(200); return r; };

  it('secret key set/missing (never its id), sender off here, pending under an unknown key id, budget query p99', async () => {
    await t.pool.query(`INSERT INTO projects (id, name) VALUES ('pk', 'K'), ('pu', 'U')`);
    await saveWebhook(t.pool, KEYS, 'pk', new URL('https://hooks.example.com/a'));
    await saveWebhook(t.pool, OTHER, 'pu', new URL('https://hooks.example.com/b'));
    await t.pool.query(`INSERT INTO webhook_deliveries (id, project_id, status, next_attempt_at, body) VALUES (gen_random_uuid(), 'pk', 'pending', now(), '{}'), (gen_random_uuid(), 'pu', 'pending', now(), '{}')`);
    const { key } = await seedKey(t.pool, 'pk');
    await postEvents(t.app, key, await genEvents(1, 2, 'pk'));
    const r = await sys(t);
    const body = SystemResponse.parse(r.json());
    expect(body.webhooks).toEqual({ secretKey: 'set', sender: 'off', inFlight: 0, cap: 16, pending: 2, pendingUnknownKey: 1, unknownKeyWebhooks: 1, deliveries24h: { delivered: 0, failed: 0, failedProjects: [] } });
    expect(body.budgetQuery?.samples).toBeGreaterThanOrEqual(1);
    expect(body.budgetQuery?.errors).toBe(0);
    for (const id of [KEYS.currentId, OTHER.currentId]) expect(r.body).not.toContain(id);
    const b = SystemResponse.parse((await sys(bare)).json());
    expect(b.webhooks).toMatchObject({ secretKey: 'missing', sender: 'no_key', unknownKeyWebhooks: 0 });
    expect(b.budgetQuery).toEqual({ p99Ms: null, samples: 0, errors: 0 });
    await t.pool.query(`DELETE FROM webhook_deliveries`);
  });

  it('5.3: 24 h delivery counts with the failing projects; banners for a webhook failing 3 times and one disabled by 410', async () => {
    await t.pool.query(`INSERT INTO projects (id, name) VALUES ('pf', 'F'), ('pg', 'G'), ('pok', 'OK')`);
    for (const p of ['pf', 'pg', 'pok']) await saveWebhook(t.pool, KEYS, p, new URL(`https://hooks.example.com/${p}`));
    await t.pool.query(`UPDATE project_webhooks SET enabled = false, disabled_reason = 'gone' WHERE project_id = 'pg'`);
    const ins = (p: string, status: string, ago: string) => t.pool.query(
      `INSERT INTO webhook_deliveries (id, project_id, status, body, created_at, finished_at) VALUES (gen_random_uuid(), $1, $2, '{}', now() - $3::interval, now() - $3::interval)`, [p, status, ago]);
    // pf: delivered, then 3 failures (the newest 3) → failing; pok: failed twice, then delivered → not failing
    await ins('pf', 'delivered', '5 hours'); for (const a of ['3 hours', '2 hours', '1 hour']) await ins('pf', 'failed', a);
    await ins('pok', 'failed', '3 hours'); await ins('pok', 'failed', '2 hours'); await ins('pok', 'delivered', '1 hour');
    await ins('pg', 'refused', '30 minutes');
    await ins('pok', 'delivered', '30 hours'); // outside 24 h
    const body = SystemResponse.parse((await sys(t)).json());
    expect(body.webhooks.deliveries24h).toEqual({ delivered: 2, failed: 6, failedProjects: ['pf', 'pg', 'pok'] });
    expect(body.banners.filter((x) => x.code.startsWith('WEBHOOK_'))).toEqual([
      { level: 'danger', code: 'WEBHOOK_FAILING', detail: { projects: ['pf'] } },
      { level: 'danger', code: 'WEBHOOK_DISABLED', detail: { projects: ['pg'] } },
    ]);
  });

  it('lastBudgetCheckAt: written by GET /v1/budget, not by acks, at most once a minute', async () => {
    const { key, keyId } = await seedKey(t.pool, 'kh');
    await postEvents(t.app, key, await genEvents(1, 2, 'kh'));
    const at = async () => (await t.pool.query(`SELECT last_budget_check_at AS a FROM project_keys WHERE id = $1`, [keyId])).rows[0].a as Date | null;
    expect(await at()).toBeNull();
    const get = () => t.app.inject({ method: 'GET', url: '/v1/budget', headers: { authorization: `Bearer ${key}` } });
    expect((await get()).statusCode).toBe(200);
    const first = await at();
    expect(first).not.toBeNull();
    expect((await get()).statusCode).toBe(200);
    expect((await at())!.getTime()).toBe(first!.getTime());
    await t.pool.query(`UPDATE project_keys SET last_budget_check_at = now() - interval '61 seconds' WHERE id = $1`, [keyId]);
    await get();
    expect((await at())!.getTime()).toBeGreaterThan(first!.getTime() - 1);
    const keys = (await call(t.app, 'GET', '/api/projects/kh/keys', { headers: SAME_ORIGIN, cookie: null })).json();
    expect(JSON.stringify(keys)).toContain('"lastBudgetCheckAt":"');
    const s = SystemResponse.parse((await sys(t)).json());
    expect(s.keys.find((k) => k.keyId === keyId)?.lastBudgetCheckAt).toEqual(expect.any(String));
  });
});
