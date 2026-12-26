/** `POST /v1/serve/authorize` (phase-9 plan §6.4, D13, §5.1 D13, D14, §3 item 8, §13b; stage 9.3), through the real
 *  app, with EVERY answer checked against the contract `contracts/serve/v1/authorize.json` (9.1): status, the
 *  contract's headers, and the body — `active`/`inactive` byte for byte (the active budget from a seeded split spend),
 *  problem bodies field for field (only `requestId` = `x-request-id`, and a released `detail` where the contract leaves
 *  it out, may be added: the contract's `notes`). Also: the seven `inactiveWhen` cases give one identical body; the
 *  one-path rule (one query and one compare per case, with spies, not a clock); extra fields ignored; the 1,024-byte
 *  bound; the caller's 401/403/429; last-use stamping; revocation answered at once; nothing about either key in the
 *  log; the budget is `GET /v1/budget`'s block. */

import { existsSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { TokenBucket } from '../src/ingest/bucket.ts';
import { DUMMY_HASH } from '../src/ingest/key-auth.ts';
import { generateKey, secretMatches } from '../src/projects/keys.ts';
import { CACHE_ACTIVE, CACHE_INACTIVE, checkServeKey, NO_SUCH_KEY_ID, SERVE_BODY_LIMIT, SERVE_INVALID_DETAIL } from '../src/serve/routes-v1.ts';
import { call, login, makeApp, seedUser, truncateAll, type TestApp } from './helpers/app.ts';
import { noLimit, seedKey, type SeededKey } from './helpers/ingest.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

interface Answer { status: number; headers: Record<string, string>; body: Record<string, unknown> }
const C = JSON.parse(readFileSync(fileURLToPath(new URL('../../../contracts/serve/v1/authorize.json', import.meta.url)), 'utf8')) as {
  route: { method: string; path: string; requestMaxBytes: number; callerKeyScope: string; checkedKeyScope: string };
  answers: Record<'active' | 'activeAtKeyHardLimit' | 'inactive' | 'invalidBody' | 'bodyTooLarge' | 'callerKeyInvalid' | 'callerKeyScope' | 'rateLimited', Answer>;
  inactiveWhen: string[];
  invalidBodies: unknown[];
};

/** validates one server answer against the named contract answer; returns the parsed body */
function expectContract(name: keyof typeof C.answers, r: LightMyRequestResponse, label: string = name): Record<string, unknown> {
  const a = C.answers[name];
  expect(r.statusCode, `${label}: ${r.body}`).toBe(a.status);
  for (const [h, v] of Object.entries(a.headers)) {
    const got = String(r.headers[h] ?? '');
    // the media type is the contract (Fastify may add `; charset=utf-8`)
    if (h === 'content-type') expect(got.split(';')[0], `${label} ${h}`).toBe(v);
    else expect(got, `${label} ${h}`).toBe(v);
  }
  const body = JSON.parse(r.body) as Record<string, unknown>;
  if (a.status === 200) {
    expect(String(r.headers['content-type']).split(';')[0], label).toBe('application/json');
    if (name === 'inactive') expect(r.body, label).toBe(JSON.stringify(a.body)); // byte for byte
    else {
      // same keys in the same order, same value types; values are the seeded spend's (checked by the caller)
      expect(Object.keys(body), label).toEqual(Object.keys(a.body));
      const cb = a.body['budget'] as Record<string, unknown>;
      const sb = body['budget'] as Record<string, unknown>;
      expect(Object.keys(sb), label).toEqual(Object.keys(cb));
      // the released block's types (limits may be null when unset; the SDK's budget parser reads the same rules)
      expect(['none', 'ok', 'soft', 'hard'], label).toContain(sb['state']);
      for (const k of ['spentUsd', 'allSpentUsd']) expect(Number.isFinite(sb[k]) && (sb[k] as number) >= 0, `${label} ${k}`).toBe(true);
      for (const k of ['softUsd', 'hardUsd']) expect(sb[k] === null || (Number.isFinite(sb[k]) && (sb[k] as number) >= 0), `${label} ${k}`).toBe(true);
      for (const k of ['periodStart', 'periodEnd']) expect(new Date(sb[k] as string).toISOString(), `${label} ${k}`).toBe(sb[k]);
      expect(body['active']).toBe(true);
      // S4 (§6.5): the key's own block, same keys in the same order as the contract's example for this state
      const ck = a.body['keyBudget'] as Record<string, unknown>;
      const kb = body['keyBudget'] as Record<string, unknown>;
      expect(Object.keys(kb), label).toEqual(Object.keys(ck));
      expect(['none', 'ok', 'soft', 'hard'], label).toContain(kb['state']);
      for (const k of ['spentUsd', 'allSpentUsd']) expect(Number.isFinite(kb[k]) && (kb[k] as number) >= 0, `${label} keyBudget.${k}`).toBe(true);
      for (const k of ['softUsd', 'hardUsd']) expect(kb[k] === null || (Number.isFinite(kb[k]) && (kb[k] as number) >= 0), `${label} keyBudget.${k}`).toBe(true);
      for (const k of ['periodStart', 'periodEnd', 'refusedUntil']) if (k in kb) expect(new Date(kb[k] as string).toISOString(), `${label} keyBudget.${k}`).toBe(kb[k]);
      const lim = body['limits'] as Record<string, unknown>;
      expect(Object.keys(lim).every((k) => k === 'runsPerMinute' || k === 'concurrentRuns'), label).toBe(true);
      for (const v of Object.values(lim)) expect(Number.isInteger(v) && (v as number) >= 1, label).toBe(true);
    }
    return body;
  }
  // problem JSON: every contract field equal; extras only requestId (= x-request-id) and a released detail
  for (const [k, v] of Object.entries(a.body)) expect(body[k], `${label} ${k}`).toEqual(v);
  const extra = Object.keys(body).filter((k) => !(k in a.body));
  expect(extra.filter((k) => k !== 'requestId' && k !== 'detail'), label).toEqual([]);
  expect(body['requestId'], label).toBe(r.headers['x-request-id']);
  if (body['detail'] !== undefined) expect(typeof body['detail'], label).toBe('string');
  return body;
}

describe('the contract fixture this file validates against', () => {
  it('names this route, the 1 KiB bound and the seven inactive cases', () => {
    expect(C.route).toMatchObject({ method: 'POST', path: '/v1/serve/authorize', callerKeyScope: 'ingest', checkedKeyScope: 'serve', requestMaxBytes: SERVE_BODY_LIMIT });
    expect(C.answers.active.headers['cache-control']).toBe(CACHE_ACTIVE);
    expect(C.answers.inactive.headers['cache-control']).toBe(CACHE_INACTIVE);
    expect(C.answers.invalidBody.body['detail']).toBe(SERVE_INVALID_DETAIL);
    expect(C.inactiveWhen).toHaveLength(7);
  });
});

describeDb('POST /v1/serve/authorize', () => {
  let db: TestDb;
  let t: TestApp;
  const logs: string[] = [];
  let caller: SeededKey; // ingest key of pa: the steward serve process
  let serve: SeededKey; // serve key of pa: what its caller presented
  beforeAll(async () => {
    db = await createTestDb();
    t = await makeApp(db, { logLevel: 'info' }, { ingestBucket: noLimit(), logStream: { write: (l: string) => { logs.push(l); } } });
  }, 60_000);
  afterAll(async () => { await t.close(); await db.drop(); });
  beforeEach(async () => {
    await truncateAll(t.pool);
    logs.length = 0;
    caller = await seedKey(t.pool, 'pa');
    serve = await seedKey(t.pool, 'pa', { scope: 'serve' });
  });

  /** every status this file saw the route send (the README drift test at the end compares the README's table) */
  const seen = new Set<number>();
  const authorize = async (body: unknown, o: { key?: string | null; raw?: string; type?: string; app?: TestApp } = {}) => {
    const r = await (o.app ?? t).app.inject({
      method: 'POST', url: '/v1/serve/authorize', payload: o.raw ?? JSON.stringify(body),
      headers: { 'content-type': o.type ?? 'application/json', ...(o.key === null ? {} : { authorization: `Bearer ${o.key ?? caller.key}` }) },
    });
    seen.add(r.statusCode);
    return r;
  };

  /** the OQ6 (c) split, as in the contract's example: soft $50 / hard $100, Steward $40, OTLP $70 */
  const seedSplitSpend = async (): Promise<void> => {
    await t.pool.query(`UPDATE projects SET budget_soft_usd = 50, budget_hard_usd = 100 WHERE id = 'pa'`);
    await t.pool.query(`INSERT INTO usage (project_id, span_id, trace_id, run_id, model, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, priced, ts, budgeted)
      VALUES ('pa', '0000000000000001', '00000000000000000000000000000001', '0000000000000001', 'm', 1, 0, 0, 1, 40, true, now(), true),
             ('pa', '0000000000000002', '00000000000000000000000000000002', '0000000000000002', 'm', 1, 0, 0, 1, 70, true, now(), false)`);
  };

  it('active: a live serve key of the caller\'s project → the contract\'s active answer; budget = GET /v1/budget\'s block (split spend)', async () => {
    await seedSplitSpend();
    const r = await authorize({ key: serve.key });
    const body = expectContract('active', r);
    expect(body).toEqual({ active: true, projectId: 'pa', keyId: serve.keyId, budget: expect.any(Object), keyBudget: expect.any(Object), limits: {} });
    expect(body['budget']).toMatchObject({ state: 'soft', spentUsd: 40, softUsd: 50, hardUsd: 100, allSpentUsd: 110 });
    const g = await t.app.inject({ method: 'GET', url: '/v1/budget', headers: { authorization: `Bearer ${caller.key}` } });
    expect(body['budget']).toEqual(JSON.parse(g.body).budget);
    // the contract's own example values (same split) give the same block apart from the period
    const { periodStart: _s, periodEnd: _e, ...rest } = C.answers.active.body['budget'] as Record<string, unknown>;
    expect(body['budget']).toMatchObject(rest);
  });

  /** usage rows of this month attributed to a serve key (as the ingest writer stores them for a validated caller) */
  const seedKeySpend = async (keyId: string, ...costs: number[]): Promise<void> => {
    for (const [i, cost] of costs.entries()) {
      await t.pool.query(`INSERT INTO usage (project_id, span_id, trace_id, run_id, model, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, priced, ts, serve_key_id)
        VALUES ('pa', $1, '00000000000000000000000000000009', $1, 'm', 1, 0, 0, 1, $2, true, now(), $3)`, [`${keyId.slice(0, 8)}${String(i).padStart(8, '0')}`, cost, keyId]);
    }
  };
  const setLimits = (keyId: string, soft: number | null, hard: number | null, rpm: number | null, conc: number | null) =>
    t.pool.query(`UPDATE project_keys SET budget_soft_usd = $2, budget_hard_usd = $3, runs_per_minute = $4, concurrent_runs = $5 WHERE id = $1`, [keyId, soft, hard, rpm, conc]);

  it('S4 keyBudget + limits: the key\'s own month block (only its attributed spend, split like budget) and the limits set on it', async () => {
    await seedSplitSpend(); // the project's spend: never in the key's block
    const other = await seedKey(t.pool, 'pa', { scope: 'serve' });
    await setLimits(serve.keyId, 15, 20, 60, 4);
    await seedKeySpend(serve.keyId, 10, 2.5);
    await seedKeySpend(other.keyId, 99);
    const body = expectContract('active', await authorize({ key: serve.key }));
    const { periodStart, periodEnd, ...rest } = C.answers.active.body['keyBudget'] as Record<string, unknown>;
    expect(body['keyBudget']).toEqual({ ...rest, periodStart: expect.any(String), periodEnd: expect.any(String) }); // 12.5 of 15 / 20: ok
    expect([periodStart, periodEnd].every((x) => typeof x === 'string')).toBe(true);
    expect((body['keyBudget'] as Record<string, unknown>)['periodEnd']).toBe((body['budget'] as Record<string, unknown>)['periodEnd']);
    expect(body['limits']).toEqual(C.answers.active.body['limits']);
    // only one limit set: only that one is sent
    await setLimits(serve.keyId, null, null, null, 2);
    expect(expectContract('active', await authorize({ key: serve.key }))['limits']).toEqual({ concurrentRuns: 2 });
  });

  it('S4: at its hard limit the key\'s block is hard with refusedUntil = the period end (the contract\'s activeAtKeyHardLimit); the project stays as it is', async () => {
    await setLimits(serve.keyId, 15, 20, null, null);
    await seedKeySpend(serve.keyId, 20, 0.25);
    const body = expectContract('activeAtKeyHardLimit', await authorize({ key: serve.key }));
    const kb = body['keyBudget'] as Record<string, unknown>;
    expect(kb).toMatchObject({ state: 'hard', spentUsd: 20.25, allSpentUsd: 20.25, softUsd: 15, hardUsd: 20 });
    expect(kb['refusedUntil']).toBe(kb['periodEnd']);
    expect(body['limits']).toEqual({});
    expect((body['budget'] as Record<string, unknown>)['state']).toBe('none');
  });

  it('S4: a 0 hard limit refuses at no spend (hard, refusedUntil); a key with no limits reads none', async () => {
    await setLimits(serve.keyId, null, 0, null, null);
    const z = expectContract('activeAtKeyHardLimit', await authorize({ key: serve.key }));
    expect(z['keyBudget']).toMatchObject({ state: 'hard', spentUsd: 0, hardUsd: 0, softUsd: null });
    await setLimits(serve.keyId, null, null, null, null);
    const n = expectContract('active', await authorize({ key: serve.key }));
    expect(n['keyBudget']).toMatchObject({ state: 'none', spentUsd: 0, allSpentUsd: 0, softUsd: null, hardUsd: null });
    expect(n['keyBudget']).not.toHaveProperty('refusedUntil');
  });

  it('S4: the key\'s spend read failing → 503 DB_UNAVAILABLE + Retry-After, never an active answer without keyBudget', async () => {
    const down = await makeApp(db, {}, { ingestBucket: noLimit() });
    try {
      const q = down.pool.query.bind(down.pool);
      (down.pool as unknown as { query: unknown }).query = ((sql: string, params: unknown[]) =>
        sql.includes('u.serve_key_id = k.id') ? Promise.reject(Object.assign(new Error('Connection terminated'), { code: '57P01' })) : q(sql, params)) as never;
      const r = await authorize({ key: serve.key }, { app: down });
      expect([r.statusCode, r.json().code, r.headers['retry-after']]).toEqual([503, 'DB_UNAVAILABLE', '1']);
    } finally { await down.close(); }
  });

  it('a project without limits: active with the released null limits', async () => {
    const body = expectContract('active', await authorize({ key: serve.key }));
    expect(body['budget']).toMatchObject({ state: 'none', spentUsd: 0, softUsd: null, hardUsd: null, allSpentUsd: 0 });
  });

  it('the seven inactiveWhen cases → one identical body, max-age=5; nothing written for any of them', async () => {
    const other = await seedKey(t.pool, 'pb', { scope: 'serve' });
    const revoked = await seedKey(t.pool, 'pa', { scope: 'serve', revoked: true });
    const ingest = await seedKey(t.pool, 'pa');
    const evals = await seedKey(t.pool, 'pa', { scope: 'evals' });
    const cases: Record<string, string> = {
      'unknown key id': generateKey().key,
      'wrong secret': `stw_${serve.keyId}_${generateKey().secret}`,
      'malformed key': 'stw_not_a_key',
      'revoked serve key': revoked.key,
      'a key of scope ingest': ingest.key,
      'a key of scope evals': evals.key,
      'a serve key of another project': other.key,
    };
    expect(Object.keys(cases)).toEqual(C.inactiveWhen);
    const bodies = new Set<string>();
    for (const [why, key] of Object.entries(cases)) {
      const r = await authorize({ key });
      expectContract('inactive', r, why);
      bodies.add(r.body);
    }
    // more malformed shapes take the same answer
    for (const key of ['', ' ', 'stw_', serve.key.toUpperCase(), ` ${serve.key}`, `${serve.key}\n`, `Bearer ${serve.key}`, 'x'.repeat(900)]) {
      const r = await authorize({ key });
      expectContract('inactive', r, JSON.stringify(key.slice(0, 30)));
      bodies.add(r.body);
    }
    expect([...bodies]).toEqual(['{"active":false}']);
    const stamped = (await t.pool.query(`SELECT count(*)::int AS n FROM project_keys WHERE last_used_at IS NOT NULL`)).rows[0].n;
    expect(stamped).toBe(0);
  });

  it('a serve key of project B asked by B\'s own caller is active; the same key asked by A\'s caller is inactive (A4-style)', async () => {
    const callerB = await seedKey(t.pool, 'pb');
    const serveB = await seedKey(t.pool, 'pb', { scope: 'serve' });
    expect(expectContract('active', await authorize({ key: serveB.key }, { key: callerB.key }))['projectId']).toBe('pb');
    expectContract('inactive', await authorize({ key: serveB.key }));
    expectContract('inactive', await authorize({ key: serve.key }, { key: callerB.key }));
  });

  it('every invalidBodies entry of the contract, bad JSON and an empty body → 400 SERVE_INVALID with the contract\'s detail', async () => {
    for (const b of C.invalidBodies) expectContract('invalidBody', await authorize(b), JSON.stringify(b));
    for (const raw of ['', '{', '{"key":', 'null', '"stw"', '1', '{"__proto__":{"key":"x"}}', '{"Key":"x"}']) {
      expectContract('invalidBody', await authorize(undefined, { raw }), raw);
    }
  });

  it('fields other than key are ignored (active stays active, inactive stays inactive)', async () => {
    expectContract('active', await authorize({ key: serve.key, active: false, projectId: 'pb', extra: { a: 1 } }));
    expectContract('inactive', await authorize({ key: 'nope', active: true }));
  });

  it('the 1,024-byte bound: 1,024 bytes are read, 1,025 → 413 BODY_TOO_LARGE', async () => {
    const at = (n: number): string => { const s = JSON.stringify({ key: serve.key, pad: '' }); return JSON.stringify({ key: serve.key, pad: 'x'.repeat(n - s.length) }); };
    expect(Buffer.byteLength(at(1024))).toBe(1024);
    expectContract('active', await authorize(undefined, { raw: at(1024) }));
    expectContract('bodyTooLarge', await authorize(undefined, { raw: at(1025) }));
    expectContract('bodyTooLarge', await authorize(undefined, { raw: JSON.stringify({ key: 'x'.repeat(64 * 1024) }) }));
  });

  it('the caller: no key / a bad key / a revoked key → 401; a serve or evals key → 403 KEY_SCOPE; another media type → 415', async () => {
    expectContract('callerKeyInvalid', await authorize({ key: serve.key }, { key: null }), 'no key');
    expectContract('callerKeyInvalid', await authorize({ key: serve.key }, { key: 'stw_bad' }), 'bad key');
    const rv = await seedKey(t.pool, 'pa', { revoked: true });
    expectContract('callerKeyInvalid', await authorize({ key: serve.key }, { key: rv.key }), 'revoked caller');
    // a serve key cannot check itself or another serve key: it is never a caller (D14)
    const s = expectContract('callerKeyScope', await authorize({ key: serve.key }, { key: serve.key }), 'serve caller');
    expect(s['detail']).toBe('this key is a serve key: give it to callers of steward serve; it cannot send data');
    const ev = await seedKey(t.pool, 'pa', { scope: 'evals' });
    expectContract('callerKeyScope', await authorize({ key: serve.key }, { key: ev.key }), 'evals caller');
    const m = await authorize({ key: serve.key }, { type: 'text/plain' });
    expect([m.statusCode, m.json().code]).toEqual([415, 'UNSUPPORTED_MEDIA_TYPE']);
  });

  it('the caller key\'s bucket: an empty bucket → 429 RATE_LIMITED with the contract\'s Retry-After', async () => {
    const limited = await makeApp(db, {}, { ingestBucket: new TokenBucket(() => 0, { ratePerSec: 1, burst: 1 }) });
    try {
      expectContract('active', await authorize({ key: serve.key }, { app: limited }));
      expectContract('rateLimited', await authorize({ key: serve.key }, { app: limited }));
    } finally { await limited.close(); }
  });

  it('last use: an active check stamps the serve key\'s last_used_at at most once a minute; the caller key is not stamped', async () => {
    const at = async (id: string): Promise<Date | null> => (await t.pool.query(`SELECT last_used_at FROM project_keys WHERE id = $1`, [id])).rows[0].last_used_at;
    expectContract('active', await authorize({ key: serve.key }));
    const first = await at(serve.keyId);
    expect(first).toBeInstanceOf(Date);
    expectContract('active', await authorize({ key: serve.key }));
    expect(await at(serve.keyId)).toEqual(first);
    await t.pool.query(`UPDATE project_keys SET last_used_at = now() - interval '2 minutes' WHERE id = $1`, [serve.keyId]);
    const old = await at(serve.keyId);
    expectContract('active', await authorize({ key: serve.key }));
    expect((await at(serve.keyId))!.getTime()).toBeGreaterThan(old!.getTime());
    expect(await at(caller.keyId)).toBeNull();
  });

  it('revocation applies at once on the server (the 60 s are the caller\'s cache, contract README)', async () => {
    await seedUser(t.pool, { email: 'admin@example.com', role: 'admin' });
    const admin = await login(t.app, 'admin@example.com');
    expectContract('active', await authorize({ key: serve.key }));
    expect((await call(t.app, 'POST', `/api/projects/pa/keys/${serve.keyId}/revoke`, { cookie: admin, body: {} })).statusCode).toBe(200);
    expectContract('inactive', await authorize({ key: serve.key }));
  });

  it('the budget read failing → 503 DB_UNAVAILABLE + Retry-After (as GET /v1/budget); never an active answer without a budget', async () => {
    const broken = await makeApp(db, {}, { ingestBucket: noLimit(), readSpend: async () => { throw Object.assign(new Error('boom'), { code: '57P01' }); } });
    try {
      const r = await authorize({ key: serve.key }, { app: broken });
      expect([r.statusCode, r.json().code, r.headers['retry-after']]).toEqual([503, 'DB_UNAVAILABLE', '1']);
      // counted on System's budget-query row, as a failed GET /v1/budget is
      expect(broken.app.budgetMetrics.summary().errors).toBe(1);
      // an inactive key needs no budget: still the inactive answer
      expectContract('inactive', await authorize({ key: 'nope' }, { app: broken }));
    } finally { await broken.close(); }
  });

  it('a database error on the key lookup → 503 (DB_UNAVAILABLE or DB_BUSY) + Retry-After, never an answer about the key', async () => {
    const down = await makeApp(db, {}, { ingestBucket: noLimit() });
    try {
      // the caller's key check passes on the real pool; the checked key's lookup then meets a dead connection
      const q = down.pool.query.bind(down.pool);
      (down.pool as unknown as { query: unknown }).query = ((sql: string, params: unknown[]) =>
        sql.startsWith('SELECT project_id, secret_sha256') ? Promise.reject(Object.assign(new Error('Connection terminated'), { code: '57P01' })) : q(sql, params)) as never;
      const r = await authorize({ key: serve.key }, { app: down });
      expect([r.statusCode, r.json().code, r.headers['retry-after']]).toEqual([503, 'DB_UNAVAILABLE', '1']);
    } finally { await down.close(); }
  });

  it('the log: one line per check with the caller key id and active; neither key (nor its secret) anywhere', async () => {
    const other = await seedKey(t.pool, 'pb', { scope: 'serve' });
    await authorize({ key: serve.key });
    await authorize({ key: other.key });
    await authorize({ key: 'stw_garbage' });
    const checked = logs.map((l) => JSON.parse(l) as Record<string, unknown>).filter((l) => l['msg'] === 'serve key checked');
    expect(checked.map((l) => [l['keyId'], l['active']])).toEqual([[caller.keyId, true], [caller.keyId, false], [caller.keyId, false]]);
    const all = logs.join('\n');
    for (const k of [serve.key, other.key, caller.key]) {
      expect(all).not.toContain(k);
      expect(all).not.toContain(k.slice(21)); // the secret part
    }
    expect(all).not.toContain(other.keyId);
    expect(all).not.toContain(serve.keyId);
  });

  describe('one path for every checked key (§6.4; p11: a clock cannot show it, so spies count)', () => {
    it('each case: exactly one query (by primary key) and one constant-time compare; a malformed key looks up an id no key can have', async () => {
      const other = await seedKey(t.pool, 'pb', { scope: 'serve' });
      const revoked = await seedKey(t.pool, 'pa', { scope: 'serve', revoked: true });
      const ingest = await seedKey(t.pool, 'pa');
      const evals = await seedKey(t.pool, 'pa', { scope: 'evals' });
      const cases: [string, string, boolean][] = [
        ['active', serve.key, true], ['unknown', generateKey().key, false], ['wrong secret', `stw_${serve.keyId}_${generateKey().secret}`, false],
        ['malformed', 'stw_x', false], ['empty', '', false], ['revoked', revoked.key, false], ['ingest', ingest.key, false], ['evals', evals.key, false],
        ['other project', other.key, false],
      ];
      for (const [why, key, active] of cases) {
        const queries: { sql: string; params: unknown[] }[] = [];
        const compares: Buffer[] = [];
        const out = await checkServeKey({
          db: { query: ((sql: string, params: unknown[]) => { queries.push({ sql, params }); return t.pool.query(sql, params); }) as never },
          compare: (stored, secret) => { compares.push(stored); return secretMatches(stored, secret); },
        }, 'pa', key);
        expect(out.active, why).toBe(active);
        expect(queries, why).toHaveLength(1);
        expect(queries[0]!.sql, why).toBe('SELECT project_id, secret_sha256, scope, revoked_at FROM project_keys WHERE id = $1');
        expect(compares, why).toHaveLength(1);
        expect(compares[0]!.length, why).toBe(32);
        if (why === 'malformed' || why === 'empty') {
          expect(queries[0]!.params, why).toEqual([NO_SUCH_KEY_ID]);
          expect(compares[0]!.equals(DUMMY_HASH), why).toBe(true);
        }
        if (why === 'unknown') expect(compares[0]!.equals(DUMMY_HASH), why).toBe(true);
      }
      expect(NO_SUCH_KEY_ID).not.toMatch(/^[0-9a-f]{16}$/);
    });
  });

  it('README drift: the contract README\'s answer table lists exactly the statuses this file saw the route send', () => {
    const readme = readFileSync(fileURLToPath(new URL('../../../contracts/serve/v1/README.md', import.meta.url)), 'utf8');
    const table = readme.split('## Answers')[1]!.split('\n## ')[0]!.split('\n').filter((l) => l.startsWith('| `')).map((l) => l.split(' | ')[0]).join('\n');
    const listed = new Set([...table.matchAll(/`(\d{3})[ `]/g)].map((m) => Number(m[1])));
    expect([...seen].sort()).toEqual([...listed].sort());
    expect([...listed].sort()).toEqual([200, 400, 401, 403, 413, 415, 429, 503]);
  });
});

describeDb('POST /v1/serve/authorize and the PostgreSQL log (§15; stage 9.3)', () => {
  const pgLog = process.env['STEWARD_TEST_PG_LOG'];
  const logFrom = (): number => (pgLog && existsSync(pgLog) ? statSync(pgLog).size : 0);
  const logSince = (at: number): string => readFileSync(pgLog!).subarray(at).toString('utf8');
  let db: TestDb;
  beforeAll(async () => { db = await createTestDb(); });
  afterAll(async () => { await db.drop(); });

  it('with every statement and its parameters logged, no checked key secret, caller secret or malformed key text reaches the log', async () => {
    if (!pgLog || !existsSync(pgLog)) {
      // CI wires the log (check.yml): there the leg must run, never pass with a note
      if (process.env['CI']) throw new Error('CI must run the PG-log leg: set STEWARD_TEST_PG_LOG to the server log file');
      process.stdout.write('PG-log leg did not run: set STEWARD_TEST_PG_LOG\n');
      return;
    }
    const setup = await makeApp(db);
    // the loudest an operator can make it: every statement, bind parameters in full, and on error too
    await setup.pool.query(`ALTER DATABASE ${db.name} SET log_statement = 'all'`);
    await setup.pool.query(`ALTER DATABASE ${db.name} SET log_parameter_max_length = -1`);
    await setup.pool.query(`ALTER DATABASE ${db.name} SET log_parameter_max_length_on_error = -1`);
    await setup.close();
    const t = await makeApp(db, {}, { ingestBucket: noLimit() });
    try {
      const M = 'P93LEAKMARKER';
      const caller = await seedKey(t.pool, 'pl');
      const serve = await seedKey(t.pool, 'pl', { scope: 'serve' });
      const other = await seedKey(t.pool, 'pm', { scope: 'serve' });
      // the leg is live: a bind parameter of this database's statements reaches the log
      const at0 = logFrom();
      await t.pool.query('SELECT $1::text AS probe', [`${M}PROBE`]);
      await new Promise((r) => setTimeout(r, 300));
      expect(logSince(at0)).toContain(`${M}PROBE`);

      const at1 = logFrom();
      const ask = (key: string) => t.app.inject({ method: 'POST', url: '/v1/serve/authorize', payload: JSON.stringify({ key }), headers: { 'content-type': 'application/json', authorization: `Bearer ${caller.key}` } });
      expect((await ask(serve.key)).json().active).toBe(true);
      const wrong = `stw_${serve.keyId}_${generateKey().secret}`;
      for (const k of [other.key, wrong, `stw_${M}_malformed`, `${M}${serve.key}`]) expect((await ask(k)).json()).toEqual({ active: false });
      await new Promise((r) => setTimeout(r, 300));
      const text = logSince(at1);
      expect(text).toContain('FROM project_keys WHERE id = $1'); // the statements were logged
      for (const k of [serve.key, other.key, caller.key, wrong]) expect(text).not.toContain(k.slice(21)); // no secret
      expect(text).not.toContain(M); // the malformed key's text never reaches SQL (it looks up the sentinel id)
    } finally {
      await t.close();
    }
  });
});
