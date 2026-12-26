/** A serve key's limits and budget (steward serve plan §12d, §11 rows 5–11; screen contract §22.4; stage S4).
 *
 *  Every key answer (list, create, revoke, edit) carries `budgetSoftUsd`, `budgetHardUsd`, `runsPerMinute`,
 *  `concurrentRuns` (null = no limit, always null for ingest and evals keys), `budgetState` (the project budget's state
 *  function with the key's own limits; null for ingest and evals keys) and `refusedUntil` (the start of the next budget
 *  month, UTC, while the key is at its hard limit; else null; the owner's S4 decision 3).
 *
 *  `PATCH /api/projects/:id/keys/:keyId { budgetSoftUsd?, budgetHardUsd?, runsPerMinute?, concurrentRuns? }` (admin): an
 *  absent field stays, `null` clears it. Every bad field answers `400 VALIDATION` with `fields: { <name>: <rule> }`
 *  (rules: `above_hard`, `min_0`, `min_1`, `whole_number`, `max`, `max_6_decimals`, `not_a_number`, `unknown`) and fixed text, never the
 *  values, before any SQL; a `$0` hard limit is allowed (decision 4). A revoked key answers `409 KEY_REVOKED`, an
 *  ingest or evals key `400 VALIDATION` (only serve keys have limits), another project's or no key `404`. A change writes
 *  one `key_limits_updated` audit row with the changed fields from → to (decision 2); an unchanged save writes none. */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { KeysResponse } from '../src/read/schemas.ts';
import { call, login, makeApp, seedUser, truncateAll, type TestApp } from './helpers/app.ts';
import { noLimit } from './helpers/ingest.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

type Key = { id: string; scope: string; budgetSoftUsd: number | null; budgetHardUsd: number | null; runsPerMinute: number | null; concurrentRuns: number | null; budgetState: string | null; refusedUntil: string | null; revokedAt: string | null };

describeDb('serve key limits and budget', () => {
  let db: TestDb;
  let t: TestApp;
  let admin: string;
  let member: string;
  let serve: Key;
  let ingest: Key;
  beforeAll(async () => { db = await createTestDb(); t = await makeApp(db, {}, { ingestBucket: noLimit() }); }, 60_000);
  afterAll(async () => { await t.close(); await db.drop(); });
  beforeEach(async () => {
    await truncateAll(t.pool);
    await seedUser(t.pool, { email: 'admin@example.com', role: 'admin', name: 'Ana' });
    await seedUser(t.pool, { email: 'member@example.com', role: 'member' });
    admin = await login(t.app, 'admin@example.com');
    member = await login(t.app, 'member@example.com');
    for (const id of ['app', 'other']) expect((await call(t.app, 'POST', '/api/projects', { cookie: admin, body: { id, name: id } })).statusCode).toBe(201);
    serve = (await call(t.app, 'POST', '/api/projects/app/keys', { cookie: admin, body: { label: 'web', scope: 'serve' } })).json().key as Key;
    ingest = (await call(t.app, 'POST', '/api/projects/app/keys', { cookie: admin, body: { label: 'app' } })).json().key as Key;
  });

  const patch = (body: unknown, o: { key?: string; project?: string; cookie?: string } = {}) =>
    call(t.app, 'PATCH', `/api/projects/${o.project ?? 'app'}/keys/${o.key ?? serve.id}`, { cookie: o.cookie ?? admin, body });
  const keys = async (): Promise<Key[]> => {
    const r = await call(t.app, 'GET', '/api/projects/app/keys', { cookie: member });
    expect(r.statusCode, r.body).toBe(200);
    KeysResponse.parse(r.json()); // the response schema the web types come from
    return r.json().keys as Key[];
  };
  const limitsAudit = async () => (await t.pool.query(`SELECT actor_label, target_type, target_id, detail FROM audit_log WHERE action = 'key_limits_updated' ORDER BY id`)).rows;
  const spend = async (keyId: string, usd: number) => t.pool.query(`INSERT INTO usage (project_id, span_id, trace_id, run_id, model, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, priced, ts, serve_key_id)
    VALUES ('app', substr(md5(random()::text), 1, 16), 't', 'r', 'm', 1, 0, 0, 1, $2, true, now(), $1)`, [keyId, usd]);
  const nextMonth = (): string => { const d = new Date(); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)).toISOString(); };

  it('every key answer carries the fields: null limits, budgetState none for a fresh serve key, null for ingest keys', async () => {
    const want = { budgetSoftUsd: null, budgetHardUsd: null, runsPerMinute: null, concurrentRuns: null, refusedUntil: null };
    expect(serve).toMatchObject({ ...want, budgetState: 'none' });
    expect(ingest).toMatchObject({ ...want, budgetState: null });
    const list = await keys();
    expect(list.map((k) => [k.scope, k.budgetState])).toEqual([['serve', 'none'], ['ingest', null]]);
  });

  it('an admin saves all four (a whole save), the answer and the list carry them, one audit row names who and from → to', async () => {
    const r = await patch({ budgetSoftUsd: 15, budgetHardUsd: 20, runsPerMinute: 60, concurrentRuns: 4 });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json().key).toMatchObject({ id: serve.id, budgetSoftUsd: 15, budgetHardUsd: 20, runsPerMinute: 60, concurrentRuns: 4, budgetState: 'ok', refusedUntil: null });
    expect((await keys())[0]).toMatchObject({ budgetSoftUsd: 15, budgetHardUsd: 20, runsPerMinute: 60, concurrentRuns: 4, budgetState: 'ok' });
    expect(await limitsAudit()).toEqual([{ actor_label: expect.stringContaining('admin@example.com'), target_type: 'key', target_id: serve.id, detail: {
      projectId: 'app', label: 'web', changes: { budgetSoftUsd: { from: null, to: 15 }, budgetHardUsd: { from: null, to: 20 }, runsPerMinute: { from: null, to: 60 }, concurrentRuns: { from: null, to: 4 } },
    } }]);
  });

  it('absent fields stay, null clears; only changed fields are audited; an unchanged save writes no audit row', async () => {
    await patch({ budgetSoftUsd: 15, budgetHardUsd: 20, runsPerMinute: 60, concurrentRuns: 4 });
    const r = await patch({ budgetHardUsd: null, runsPerMinute: 30 });
    expect(r.json().key).toMatchObject({ budgetSoftUsd: 15, budgetHardUsd: null, runsPerMinute: 30, concurrentRuns: 4 });
    expect((await limitsAudit()).at(-1)!.detail.changes).toEqual({ budgetHardUsd: { from: 20, to: null }, runsPerMinute: { from: 60, to: 30 } });
    const same = await patch({ budgetSoftUsd: 15, budgetHardUsd: null, runsPerMinute: 30, concurrentRuns: 4 });
    expect(same.statusCode).toBe(200);
    expect(await limitsAudit()).toHaveLength(2);
  });

  it('money keeps 6 decimals exactly (numeric text, no float drift); USD_MAX is the top', async () => {
    const r = await patch({ budgetSoftUsd: 0.1, budgetHardUsd: 999_999_999.999999 });
    expect(r.json().key).toMatchObject({ budgetSoftUsd: 0.1, budgetHardUsd: 999_999_999.999999 });
    expect((await t.pool.query(`SELECT budget_soft_usd::text AS s, budget_hard_usd::text AS h FROM project_keys WHERE id = $1`, [serve.id])).rows[0]).toEqual({ s: '0.1', h: '999999999.999999' });
    // the smallest positive amount is kept as it is (never 0)
    expect((await patch({ budgetSoftUsd: 0.000001, budgetHardUsd: 5.000001 })).json().key).toMatchObject({ budgetSoftUsd: 0.000001, budgetHardUsd: 5.000001, budgetState: 'ok' });
  });

  it('state: soft over the soft limit (all spend); hard at the hard limit with refusedUntil = next UTC month; a $0 hard limit is hard at no spend', async () => {
    await patch({ budgetSoftUsd: 1, budgetHardUsd: 2 });
    await spend(serve.id, 1.5);
    expect((await keys())[0]).toMatchObject({ budgetState: 'soft', refusedUntil: null });
    await spend(serve.id, 0.5);
    expect((await keys())[0]).toMatchObject({ budgetState: 'hard', refusedUntil: nextMonth() });
    const z = await patch({ budgetSoftUsd: null, budgetHardUsd: 0 });
    expect(z.json().key).toMatchObject({ budgetHardUsd: 0, budgetState: 'hard', refusedUntil: nextMonth() });
    // raised again: refused no more
    expect((await patch({ budgetHardUsd: 100 })).json().key).toMatchObject({ budgetState: 'ok', refusedUntil: null });
  });

  describe('400 VALIDATION with field names (never values), before any SQL', () => {
    const cases: [string, unknown, Record<string, string>][] = [
      ['soft above hard', { budgetSoftUsd: 20, budgetHardUsd: 15 }, { budgetSoftUsd: 'above_hard' }],
      ['negative money', { budgetSoftUsd: -1, budgetHardUsd: -0.01 }, { budgetSoftUsd: 'min_0', budgetHardUsd: 'min_0' }],
      ['rate below 1', { runsPerMinute: 0, concurrentRuns: -3 }, { runsPerMinute: 'min_1', concurrentRuns: 'min_1' }],
      ['a fraction in a rate field', { runsPerMinute: 1.5, concurrentRuns: 2 }, { runsPerMinute: 'whole_number' }],
      ['above the top', { budgetHardUsd: 1e12, runsPerMinute: 1_000_001 }, { budgetHardUsd: 'max', runsPerMinute: 'max' }],
      // review S4 L1: never rounded (1e-7 would become a $0 "refuse every run" hard limit; 0.1234567 rounded up)
      ['more than 6 decimals (would round to $0)', { budgetSoftUsd: 0.0000004, budgetHardUsd: 1e-7 }, { budgetSoftUsd: 'max_6_decimals', budgetHardUsd: 'max_6_decimals' }],
      ['more than 6 decimals (would round up)', { budgetHardUsd: 0.1234567 }, { budgetHardUsd: 'max_6_decimals' }],
      ['not numbers', { budgetSoftUsd: '15', runsPerMinute: true, concurrentRuns: { n: 1 } }, { budgetSoftUsd: 'not_a_number', runsPerMinute: 'not_a_number', concurrentRuns: 'not_a_number' }],
      ['an unknown field', { budgetSoftUsd: 1, paused: true }, { paused: 'unknown' }],
      ['nothing to change', {}, {}],
      ['not an object', [1], {}],
    ];
    it.each(cases)('%s', async (_why, body, fields) => {
      // every statement the request runs (pool and its clients); the session check runs its own, the key route none
      const seen: string[] = [];
      const pq = t.pool.query.bind(t.pool);
      const pc = t.pool.connect.bind(t.pool);
      const tp = t.pool as unknown as { query: unknown; connect: unknown };
      tp.query = ((sql: unknown, ...rest: unknown[]) => { seen.push(String((sql as { text?: string })?.text ?? sql)); return (pq as (...x: unknown[]) => unknown)(sql, ...rest); }) as never;
      // pool.query connects with a callback (its statement is already recorded above): pass that through as it is
      tp.connect = ((cb?: unknown) => (typeof cb === 'function' ? (pc as (x: unknown) => unknown)(cb) : (async () => {
        const client = await pc();
        const cq = client.query.bind(client);
        (client as unknown as { query: unknown }).query = ((sql: unknown, ...rest: unknown[]) => { seen.push(String((sql as { text?: string })?.text ?? sql)); return (cq as (...x: unknown[]) => unknown)(sql, ...rest); }) as never;
        const release = client.release.bind(client);
        client.release = ((e?: unknown) => { (client as unknown as { query: unknown }).query = cq; return release(e as never); }) as never;
        return client;
      })())) as never;
      let r;
      try { r = await patch(body); } finally { tp.query = pq; tp.connect = pc; }
      expect(r.statusCode, r.body).toBe(400);
      const p = r.json();
      expect(p).toMatchObject({ code: 'VALIDATION', fields });
      expect(Object.keys(p.fields)).toEqual(Object.keys(fields));
      expect(p.detail).toMatch(/^(check the fields named in fields|send at least one of budgetSoftUsd, budgetHardUsd, runsPerMinute, concurrentRuns|the body must be an object)$/);
      expect(r.body).not.toContain('1000001');
      expect(seen.filter((q) => /project_keys|audit_log|usage/.test(q)), 'no key, audit or spend SQL ran').toEqual([]);
      expect(seen.length, 'the probe sees the session check').toBeGreaterThan(0);
    });

    it('soft above the STORED hard limit (a partial save) is refused on the soft field', async () => {
      await patch({ budgetHardUsd: 10 });
      const r = await patch({ budgetSoftUsd: 11 });
      expect([r.statusCode, r.json().code, r.json().fields]).toEqual([400, 'VALIDATION', { budgetSoftUsd: 'above_hard' }]);
      expect((await keys())[0]!.budgetSoftUsd).toBeNull();
    });
  });

  it('only serve keys have limits; revoked → 409 KEY_REVOKED; another project\'s key or none → 404; members 403; nothing written', async () => {
    const i = await patch({ runsPerMinute: 5 }, { key: ingest.id });
    expect([i.statusCode, i.json().code, i.json().detail]).toEqual([400, 'VALIDATION', 'only serve keys have limits']);
    expect((await patch({ runsPerMinute: 5 }, { project: 'other' })).statusCode).toBe(404);
    expect((await patch({ runsPerMinute: 5 }, { key: '0123456789abcdef' })).statusCode).toBe(404);
    expect((await patch({ runsPerMinute: 5 }, { cookie: member })).statusCode).toBe(403);
    expect((await call(t.app, 'POST', `/api/projects/app/keys/${serve.id}/revoke`, { cookie: admin, body: {} })).statusCode).toBe(200);
    const r = await patch({ runsPerMinute: 5 });
    expect([r.statusCode, r.json().code]).toEqual([409, 'KEY_REVOKED']);
    expect((await keys()).map((k) => k.runsPerMinute)).toEqual([null, null]);
    expect(await limitsAudit()).toEqual([]);
  });

  it('a revoked key keeps its limits, state and spend in the list (the keys page still shows them)', async () => {
    await patch({ budgetHardUsd: 1 });
    await spend(serve.id, 1);
    await call(t.app, 'POST', `/api/projects/app/keys/${serve.id}/revoke`, { cookie: admin, body: {} });
    expect((await keys())[0]).toMatchObject({ budgetHardUsd: 1, budgetState: 'hard', revokedAt: expect.any(String) });
  });
});
