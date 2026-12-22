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
    expect(body.webhooks).toEqual({ secretKey: 'set', sender: 'off', inFlight: 0, cap: 16, pending: 2, pendingUnknownKey: 1 });
    expect(body.budgetQuery?.samples).toBeGreaterThanOrEqual(1);
    expect(body.budgetQuery?.errors).toBe(0);
    for (const id of [KEYS.currentId, OTHER.currentId]) expect(r.body).not.toContain(id);
    const b = SystemResponse.parse((await sys(bare)).json());
    expect(b.webhooks).toMatchObject({ secretKey: 'missing', sender: 'no_key' });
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
