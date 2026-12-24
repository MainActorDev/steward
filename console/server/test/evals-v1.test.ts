/** `POST /v1/evals` (phase-8 plan §6.3, §13 items 2–4, 6, 7, 13–17, 26; D3, D6, D14, D16–D19, D26). Through the real
 *  app (`inject`), with keys of scope `evals`:
 *  - the 8.1 contract body `contracts/evals/v1/post.json` byte for byte → 201; the same bytes again → 200 replay;
 *  - 20 concurrent posts of one body → 1 created + 19 replays with the same id and verdict, no 503 (p1 b);
 *  - caps under 20-way races: suites (100) and runs per UTC day (2,000) exact (p1 d);
 *  - the p10, p10r3 (rv-p12 A–H) and p10r4 (Q, T, R) verdict scenarios as named tests;
 *  - key scope, 401/429/413, non-JSON → 400 EVAL_INVALID;
 *  - the PG log after forced failures on every eval table, with log_parameter_max_length_on_error raised for the
 *    database: DETAIL lines present, no planted marker, no `Failing row` (D18, W18; needs STEWARD_TEST_PG_LOG). */

import { existsSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Pool } from 'pg';
import { TokenBucket } from '../src/ingest/bucket.ts';
import { makeApp, type TestApp } from './helpers/app.ts';
import { noLimit, seedKey } from './helpers/ingest.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

const POST_RAW = readFileSync(fileURLToPath(new URL('../../../contracts/evals/v1/post.json', import.meta.url)), 'utf8');
const MAIN = 'refs/heads/main';
const SHA = 'abcdef1234567';

interface Res { status: number; body: Record<string, unknown> }
async function post(t: TestApp, key: string, body: unknown, raw?: string): Promise<Res> {
  const r = await t.app.inject({ method: 'POST', url: '/v1/evals', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, payload: raw ?? JSON.stringify(body) });
  return { status: r.statusCode, body: r.json() };
}

let seq = 0;
/** one run of 10 cases c1..c10; `failing` fail */
function run(o: { suite?: string; version?: number | null; ref?: string | null; failing?: string[]; agent?: string | null; scores?: (i: number) => Record<string, number>; detail?: string; gitRef?: string }) {
  const agent = o.agent === undefined ? 'writer' : o.agent;
  return {
    runKey: `run-key-${String(++seq).padStart(6, '0')}`,
    suite: o.suite ?? 's1',
    git: o.ref === null ? { sha: SHA } : { sha: SHA, ref: o.ref ?? MAIN },
    ...(agent !== null ? { agent: { id: agent, ...(o.version !== null ? { version: String(o.version ?? 7) } : {}), alias: 'prod' } } : {}),
    cases: Array.from({ length: 10 }, (_, i) => {
      const id = `c${i + 1}`;
      const fail = (o.failing ?? []).includes(id);
      return { id, pass: !fail, ...(o.scores ? { scores: o.scores(i) } : {}), ...(fail && o.detail ? { detail: o.detail } : {}) };
    }),
  };
}

async function seedAgent(pool: Pool, project: string): Promise<void> {
  await pool.query(`INSERT INTO agents (project_id, agent_id, next_version) VALUES ($1, 'writer', 10)`, [project]);
  for (const v of [7, 8, 9]) {
    await pool.query(`INSERT INTO agent_versions (project_id, agent_id, version, config, config_sha256, config_bytes, created_by_label) VALUES ($1, 'writer', $2, '{}', $3, 2, 't')`, [project, v, String(v).repeat(64).slice(0, 64).replace(/[^0-9a-f]/g, 'a')]);
  }
  await pool.query(`INSERT INTO agent_aliases (project_id, agent_id, alias, version, etag, updated_by_label) VALUES ($1, 'writer', 'prod', 7, $2, 't')`, [project, '0'.repeat(32)]);
}
const setGate = async (pool: Pool, project: string, gate: unknown, suite = 's1'): Promise<void> => {
  await pool.query(`INSERT INTO eval_suites (project_id, suite, gate, gate_updated_at, gate_updated_by_label) VALUES ($1, $2, $3, now(), 'Ana')
    ON CONFLICT (project_id, suite) DO UPDATE SET gate = EXCLUDED.gate, gate_updated_at = now()`, [project, suite, gate === null ? null : JSON.stringify(gate)]);
};
const moveProd = (pool: Pool, project: string, v: number) => pool.query(`UPDATE agent_aliases SET version = $2 WHERE project_id = $1 AND agent_id = 'writer' AND alias = 'prod'`, [project, v]);
const vsProd = (o: Record<string, unknown> = {}) => ({ alias: 'prod', ref: MAIN, maxPassRateDrop: 0, noNewFailures: true, ...o });

describeDb('POST /v1/evals', () => {
  let db: TestDb;
  let t: TestApp;
  beforeAll(async () => { db = await createTestDb(); t = await makeApp(db, {}, { ingestBucket: noLimit() }); });
  afterAll(async () => { await t.close(); await db.drop(); });

  describe('contract, replay, scope and transport', () => {
    let key: string;
    beforeAll(async () => { key = (await seedKey(t.pool, 'pc', { scope: 'evals' })).key; });

    it('8.1 post.json byte for byte → 201 with the answer shape; the same bytes → 200 replay, same id and verdict', async () => {
      const a = await post(t, key, null, POST_RAW);
      expect(a.status, JSON.stringify(a.body)).toBe(201);
      expect(a.body).toMatchObject({ suite: 'support-authoring', verdict: 'none', reasons: [], cases: 2, passed: 1, passRate: 0.5, scoreMeans: { exact: 0.5 }, baseline: null, replayed: false, gateSetAt: null });
      expect(a.body['url']).toBe(`https://console.test/p/pc/evals/support-authoring/runs/${a.body['id']}`);
      const b = await post(t, key, null, POST_RAW);
      expect(b.status).toBe(200);
      expect(b.body).toEqual({ ...a.body, replayed: true });
      const row = (await t.pool.query(`SELECT git_ref, agent_id, agent_version, agent_alias, trace_project FROM eval_runs WHERE id = $1`, [a.body['id']])).rows[0];
      expect(row).toEqual({ git_ref: 'refs/pull/12/merge', agent_id: 'support-agent', agent_version: '7', agent_alias: 'prod', trace_project: 'support-evals' });
      expect((await t.pool.query(`SELECT count(*)::int AS n FROM eval_results WHERE run_id = $1`, [a.body['id']])).rows[0].n).toBe(2);
    });

    it('ruling 11: url comes from the configured public URL, never from a request Host or X-Forwarded-Host header', async () => {
      const r = await t.app.inject({ method: 'POST', url: '/v1/evals', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json', host: 'evil.example', 'x-forwarded-host': 'evil.example', 'x-forwarded-proto': 'http' }, payload: JSON.stringify(run({ agent: null })) });
      expect(r.statusCode, r.body).toBe(201);
      expect(r.json().url).toMatch(/^https:\/\/console\.test\/p\/pc\/evals\/s1\/runs\/[0-9a-f-]{36}$/);
      expect(r.body).not.toContain('evil.example');
    });

    it('D3: the same runKey with other bytes → 422 EVAL_RUN_MISMATCH (even whitespace: the raw bytes are hashed)', async () => {
      const r = await post(t, key, null, `${POST_RAW} `);
      expect(r).toMatchObject({ status: 422, body: { code: 'EVAL_RUN_MISMATCH' } });
      const other = JSON.parse(POST_RAW); other.cases[0].pass = false;
      expect((await post(t, key, other)).status).toBe(422);
    });

    it('D14: an ingest key → 403 KEY_SCOPE "create a key of scope evals"; no key → 401; a bad body → 400 before SQL', async () => {
      const ing = (await seedKey(t.pool, 'pc')).key;
      expect(await post(t, ing, run({}))).toMatchObject({ status: 403, body: { code: 'KEY_SCOPE', detail: 'this key may not post eval runs; create a key of scope evals' } });
      const nokey = await t.app.inject({ method: 'POST', url: '/v1/evals', headers: { 'content-type': 'application/json' }, payload: '{}' });
      expect(nokey.statusCode).toBe(401);
      expect(await post(t, key, null, '{"runKey": P8MARKER')).toMatchObject({ status: 400, body: { code: 'EVAL_INVALID', detail: 'the body is not valid JSON', path: '' } });
      expect(await post(t, key, { ...run({}), cases: [] })).toMatchObject({ status: 400, body: { code: 'EVAL_INVALID', path: 'cases' } });
      const big = await t.app.inject({ method: 'POST', url: '/v1/evals', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, payload: `{"x":"${'a'.repeat(1024 * 1024)}"}` });
      expect(big.statusCode).toBe(413);
      const text = await t.app.inject({ method: 'POST', url: '/v1/evals', headers: { authorization: `Bearer ${key}`, 'content-type': 'text/plain' }, payload: 'x' });
      expect(text.statusCode).toBe(415);
    });

    it('the per-key bucket answers 429 on /v1/evals too', async () => {
      const tight = await makeApp(db, {}, { ingestBucket: new TokenBucket(() => 0, { ratePerSec: 1, burst: 1 }) });
      try {
        const k = (await seedKey(tight.pool, 'pc', { scope: 'evals' })).key;
        await post(tight, k, run({}));
        expect((await post(tight, k, run({}))).status).toBe(429);
      } finally { await tight.close(); }
    });
  });

  describe('races (p1 b, d)', () => {
    it('20 concurrent posts of one body → 1 created + 19 replays, one id and verdict, no 503', async () => {
      const key = (await seedKey(t.pool, 'pr1', { scope: 'evals' })).key;
      const raw = JSON.stringify(run({ agent: null }));
      const rs = await Promise.all(Array.from({ length: 20 }, () => post(t, key, null, raw)));
      expect(rs.map((r) => r.status).sort()).toEqual([...Array(19).fill(200), 201]);
      expect(new Set(rs.map((r) => r.body['id'])).size).toBe(1);
      expect(new Set(rs.map((r) => r.body['verdict'])).size).toBe(1);
      expect((await t.pool.query(`SELECT count(*)::int AS n FROM eval_runs WHERE project_id = 'pr1'`)).rows[0].n).toBe(1);
      expect((await t.pool.query(`SELECT count(*)::int AS n FROM eval_results WHERE project_id = 'pr1'`)).rows[0].n).toBe(10);
    });

    it('suite cap: 98 suites + 20 concurrent posts to 20 new suites → exactly 2 created, 18 × 409 EVAL_LIMIT, 100 suites', async () => {
      const key = (await seedKey(t.pool, 'pr2', { scope: 'evals' })).key;
      await t.pool.query(`INSERT INTO eval_suites (project_id, suite) SELECT 'pr2', 'old-' || g FROM generate_series(1, 98) g`);
      const rs = await Promise.all(Array.from({ length: 20 }, (_, i) => post(t, key, run({ suite: `new-${i}`, agent: null }))));
      expect(rs.filter((r) => r.status === 201)).toHaveLength(2);
      const refused = rs.filter((r) => r.status === 409);
      expect(refused).toHaveLength(18);
      expect(refused[0]!.body).toMatchObject({ code: 'EVAL_LIMIT', cap: 'suites', limit: 100 });
      expect((await t.pool.query(`SELECT count(*)::int AS n FROM eval_suites WHERE project_id = 'pr2'`)).rows[0].n).toBe(100);
    });

    it('runs per UTC day: 1,998 today + 20 concurrent → exactly 2 created, 18 × 409 runsPerDay; yesterday\'s runs do not count', async () => {
      const key = (await seedKey(t.pool, 'pr3', { scope: 'evals' })).key;
      await t.pool.query(`INSERT INTO eval_suites (project_id, suite) VALUES ('pr3', 's1')`);
      await t.pool.query(`INSERT INTO eval_runs (project_id, suite, run_key, body_sha256, cases, passed, verdict, verdict_detail, received_at)
        SELECT 'pr3', 's1', 'seed-key-' || g, repeat('a', 64), 1, 1, 'none', '{}', CASE WHEN g <= 1998 THEN now() ELSE (date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC') - interval '1 minute' END
          FROM generate_series(1, 2100) g`);
      const rs = await Promise.all(Array.from({ length: 20 }, () => post(t, key, run({ agent: null }))));
      expect(rs.filter((r) => r.status === 201)).toHaveLength(2);
      expect(rs.filter((r) => r.status === 409).map((r) => r.body['cap'])).toEqual(Array(18).fill('runsPerDay'));
    });
  });

  describe('p10 verdict scenarios (D5, D6, D26)', () => {
    const P = 'pv10';
    let key: string;
    beforeAll(async () => {
      key = (await seedKey(t.pool, P, { scope: 'evals' })).key;
      await seedAgent(t.pool, P);
      await setGate(t.pool, P, { minPassRate: 0.85, baseline: vsProd(), onMissingBaseline: 'pass' });
    });
    const ids: Record<string, string> = {};

    it('p10-1 first run on v7 → pass with "no baseline" (onMissingBaseline pass)', async () => {
      const r = await post(t, key, run({ version: 7 }));
      expect(r.body).toMatchObject({ verdict: 'pass', reasons: ['gate cannot resolve its baseline: no passing run of writer v7 (prod) on refs/heads/main yet; on missing baseline = pass; the first passing gated run on that ref becomes the baseline'], baseline: null });
      expect(r.body['gateSetAt']).toEqual(expect.any(String));
      ids['v7'] = r.body['id'] as string;
    });

    it('p10-2 v8 with c4 + c9 failing → fail with three reasons vs prod (v7)', async () => {
      const r = await post(t, key, run({ version: 8, failing: ['c4', 'c9'] }));
      expect(r.body['verdict']).toBe('fail');
      expect(r.body['reasons']).toEqual([
        "pass rate 80% is below the minimum 85%",
        'pass rate dropped 20 pts vs the baseline (max 0)',
        '2 cases fail that passed on the baseline',
      ]);
      expect(r.body['baseline']).toEqual({ runId: ids['v7'], alias: 'prod', version: '7', ref: MAIN, passRate: 1 });
    });

    it('p10-3 only c9 failing (rate 0.9 meets the minimum) → still fail: c9 newly failing (singular)', async () => {
      const r = await post(t, key, run({ version: 8, failing: ['c9'] }));
      expect(r.body).toMatchObject({ verdict: 'fail' });
      expect(r.body['reasons']).toEqual(['pass rate dropped 10 pts vs the baseline (max 0)', '1 case fails that passed on the baseline']);
    });

    it('p10-4 moving prod 7 → 8 changes the next run\'s baseline: v8 has no passing run yet → pass with the note; then v8\'s own passing run is the baseline', async () => {
      await moveProd(t.pool, P, 8);
      const a = await post(t, key, run({ version: 8 }));
      expect(a.body).toMatchObject({ verdict: 'pass', reasons: ['gate cannot resolve its baseline: no passing run of writer v8 (prod) on refs/heads/main yet; on missing baseline = pass; the first passing gated run on that ref becomes the baseline'] });
      const b = await post(t, key, run({ version: 8, failing: ['c2'] }));
      expect(b.body['verdict']).toBe('fail');
      expect((b.body['baseline'] as { runId: string; version: string })).toMatchObject({ runId: a.body['id'], version: '8' });
    });

    it('p10-5 the baseline on the run\'s own version is the PREVIOUS run, found before this run\'s insert (never itself)', async () => {
      await moveProd(t.pool, P, 9);
      const first = await post(t, key, run({ version: 9 }));
      const second = await post(t, key, run({ version: 9 }));
      expect(second.body['verdict']).toBe('pass');
      expect((second.body['baseline'] as { runId: string }).runId).toBe(first.body['id']);
      expect((second.body['baseline'] as { runId: string }).runId).not.toBe(second.body['id']);
    });

    it('p10-6 onMissingBaseline fail → fail with the same line', async () => {
      await setGate(t.pool, P, { baseline: vsProd(), onMissingBaseline: 'fail' }, 'miss');
      const r = await post(t, key, run({ suite: 'miss', version: 9 }));
      expect(r.body).toMatchObject({ verdict: 'fail', reasons: ['gate cannot resolve its baseline: no passing run of writer v9 (prod) on refs/heads/main yet; on missing baseline = fail; the first passing gated run on that ref becomes the baseline'] });
    });

    it('p10-7 / p10r3 J K L: unresolvable baselines fail — no agent id, unknown agent, unknown alias', async () => {
      await setGate(t.pool, P, { baseline: vsProd({ alias: 'canary' }), onMissingBaseline: 'pass' }, 'canary');
      expect((await post(t, key, run({ suite: 'canary' }))).body).toMatchObject({ verdict: 'fail', reasons: ['gate cannot resolve its baseline: alias canary not found on agent writer'] });
      expect((await post(t, key, run({ agent: null }))).body).toMatchObject({ verdict: 'fail', reasons: ['gate cannot resolve its baseline: the run has no agent id'] });
      expect((await post(t, key, run({ agent: 'writr' }))).body).toMatchObject({ verdict: 'fail', reasons: ['gate cannot resolve its baseline: agent writr not found'] });
    });

    it('p10-8 minScores exact 0.95 at mean 0.9 → fail; p10-9 no gate → none', async () => {
      await setGate(t.pool, P, { minScores: { exact: 0.95 }, onMissingBaseline: 'pass' }, 'scores');
      const r = await post(t, key, run({ suite: 'scores', scores: (i) => ({ exact: i < 9 ? 1 : 0 }) }));
      expect(r.body).toMatchObject({ verdict: 'fail', reasons: ["exact mean 0.90 is below 0.95"] });
      expect((await post(t, key, run({ suite: 'nogate' }))).body).toMatchObject({ verdict: 'none', reasons: [], gateSetAt: null });
    });

    it('p10-10 clearing the gate leaves every stored verdict, reason and snapshot unchanged; a replay still answers the old verdict', async () => {
      const body = run({ suite: 'scores', scores: () => ({ exact: 0.5 }) });
      const before = await post(t, key, body);
      expect(before.body['verdict']).toBe('fail');
      const snap = (await t.pool.query(`SELECT verdict, verdict_detail FROM eval_runs WHERE project_id = $1 ORDER BY received_at`, [P])).rows;
      await setGate(t.pool, P, null, 'scores');
      expect((await t.pool.query(`SELECT verdict, verdict_detail FROM eval_runs WHERE project_id = $1 ORDER BY received_at`, [P])).rows).toEqual(snap);
      const replay = await post(t, key, body);
      expect(replay.body).toEqual({ ...before.body, replayed: true });
      expect((await post(t, key, run({ suite: 'scores', scores: () => ({ exact: 0.5 }) }))).body['verdict']).toBe('none');
    });
  });

  describe('p10r3 / p10r4: baselines by git ref (rv-p12 A–H, W15 Q T R)', () => {
    const P = 'pv12';
    let key: string;
    const ids: Record<string, string> = {};
    beforeAll(async () => {
      key = (await seedKey(t.pool, P, { scope: 'evals' })).key;
      await seedAgent(t.pool, P);
      await setGate(t.pool, P, { baseline: vsProd(), onMissingBaseline: 'pass' });
    });
    const go = async (tag: string, o: Parameters<typeof run>[0]): Promise<Res> => { const r = await post(t, key, run(o)); ids[tag] = r.body['id'] as string; return r; };
    const base = (r: Res): string | null => (r.body['baseline'] as { runId: string } | null)?.runId ?? null;

    it('A main all pass → pass (first run); B PR breaks c4, c5 → fail vs A', async () => {
      expect((await go('A', {})).body['verdict']).toBe('pass');
      const b = await go('B', { ref: 'refs/pull/1/merge', failing: ['c4', 'c5'] });
      expect(b.body['verdict']).toBe('fail');
      expect(base(b)).toBe(ids['A']);
    });

    it('C and D: PRs breaking c4–c6 fail with all three ids (a failed PR run never becomes a baseline)', async () => {
      for (const tag of ['C', 'D']) {
        const r = await go(tag, { ref: `refs/pull/${tag === 'C' ? 2 : 3}/merge`, failing: ['c4', 'c5', 'c6'] });
        expect(r.body['verdict']).toBe('fail');
        expect(base(r)).toBe(ids['A']);
        expect(r.body['reasons']).toContain('3 cases fail that passed on the baseline');
      }
    });

    it('E main with c4 failing → fail, and it does not become the baseline; F PR all pass → pass vs A', async () => {
      expect((await go('E', { failing: ['c4'] })).body['verdict']).toBe('fail');
      const f = await go('F', { ref: 'refs/pull/4/merge' });
      expect(f.body['verdict']).toBe('pass');
      expect(base(f)).toBe(ids['A']);
    });

    it('G main all pass → the new baseline; H PR breaks c9 → fail vs G', async () => {
      expect((await go('G', {})).body['verdict']).toBe('pass');
      const h = await go('H', { ref: 'refs/pull/5/merge', failing: ['c9'] });
      expect(h.body['verdict']).toBe('fail');
      expect(base(h)).toBe(ids['G']);
    });

    it('W15: Q (fork PR via pull_request_target, refs/pull/9/merge) and T (no ref) pass but never become baselines; R main → vs G', async () => {
      expect((await go('Q', { ref: 'refs/pull/9/merge' })).body['verdict']).toBe('pass');
      expect((await go('T', { ref: null })).body['verdict']).toBe('pass');
      const r = await go('R', {});
      expect(base(r)).toBe(ids['G']);
      const off = (await t.pool.query(`SELECT count(*)::int AS n FROM eval_runs r JOIN eval_runs b ON b.project_id = r.project_id AND b.id = r.baseline_run_id
        WHERE r.project_id = $1 AND (b.git_ref IS NULL OR b.git_ref NOT LIKE 'refs/heads/%')`, [P])).rows[0].n;
      expect(off).toBe(0);
    });
  });
});

describeDb('POST /v1/evals and the PostgreSQL log (D18, W18; item 7, 26)', () => {
  const pgLog = process.env['STEWARD_TEST_PG_LOG'];
  const logFrom = (): number => (pgLog && existsSync(pgLog) ? statSync(pgLog).size : 0);
  const logSince = (at: number): string => readFileSync(pgLog!).subarray(at).toString('utf8');
  let db: TestDb;
  beforeAll(async () => { db = await createTestDb(); });
  afterAll(async () => { await db.drop(); });

  it('raised log_parameter_max_length_on_error: forced failures on eval_suites, eval_runs, eval_results and eval_case_details log DETAIL lines but no marker, no Failing row', async () => {
    if (!pgLog || !existsSync(pgLog)) {
      // CI wires the log (check.yml restarts Postgres with --log): there the leg must run, never pass with a note
      if (process.env['CI']) throw new Error('CI must run the PG-log leg: set STEWARD_TEST_PG_LOG to the server log file');
      process.stdout.write('PG-log leg did not run: set STEWARD_TEST_PG_LOG\n');
      return;
    }
    const setup = await makeApp(db);
    await setup.pool.query(`ALTER DATABASE ${db.name} SET log_parameter_max_length_on_error = 64`);
    await setup.close();
    const M = 'P8LEAKMARKER';
    let failNext: 'run' | 'suite' | null = null;
    const t = await makeApp(db, {}, {
      ingestBucket: noLimit(),
      evalHooks: {
        afterLock: async (c) => { if (failNext === 'suite') { failNext = null; await c.query(`DELETE FROM projects WHERE id = 'pl2'`); } },
        beforeInsert: async (c) => {
          if (failNext === 'run') { failNext = null; await c.query(`INSERT INTO eval_runs (project_id, suite, run_key, body_sha256, cases, passed, verdict, verdict_detail) VALUES ('pl', 's1', 'run-key-leak-0001', repeat('a', 64), 1, 1, 'none', '{}')`); }
        },
      },
    });
    try {
      expect((await t.pool.query('SHOW log_parameter_max_length_on_error')).rows[0].log_parameter_max_length_on_error).toBe('64B');
      const key = (await seedKey(t.pool, 'pl', { scope: 'evals' })).key;
      // the leg is live: a failing insert WITHOUT the SET LOCAL logs its bind values
      const at0 = logFrom();
      await t.pool.query(`INSERT INTO eval_suites (project_id, suite, gate_updated_by_label) VALUES ('no-such', 's', $1)`, [`${M}PROBE`]).catch(() => undefined);
      await new Promise((r) => setTimeout(r, 300));
      expect(logSince(at0)).toContain(`${M}PROBE`);
      // results / details: an AFTER INSERT trigger on eval_runs plants a row with the same key → 23505 with DETAIL
      await t.pool.query(`CREATE FUNCTION t_plant() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
        IF NEW.run_key LIKE 'run-key-plant-res%' THEN INSERT INTO eval_results (project_id, run_id, case_id, pass) VALUES (NEW.project_id, NEW.id, 'c1', true); END IF;
        IF NEW.run_key LIKE 'run-key-plant-det%' THEN INSERT INTO eval_case_details (project_id, run_id, case_id) VALUES (NEW.project_id, NEW.id, 'c4'); END IF;
        RETURN NEW; END $$`);
      await t.pool.query(`CREATE TRIGGER t_plant AFTER INSERT ON eval_runs FOR EACH ROW EXECUTE FUNCTION t_plant()`);
      const at1 = logFrom();
      const body = (runKey: string, gitRef: string) => ({ ...run({ agent: null, failing: ['c4'], detail: `judge said ${M} detail` }), runKey, git: { sha: SHA, ref: gitRef } });
      expect((await post(t, key, body('run-key-plant-res1', `refs/heads/${M}a`))).status).toBe(500);
      expect((await post(t, key, body('run-key-plant-det1', `refs/heads/${M}b`))).status).toBe(500);
      failNext = 'run';
      expect((await post(t, key, body('run-key-leak-0001', `refs/heads/${M}c`))).status).toBe(500);
      const k2 = (await seedKey(t.pool, 'pl2', { scope: 'evals' })).key;
      failNext = 'suite';
      expect((await post(t, k2, body('run-key-gone-0001', `refs/heads/${M}d`))).status).toBe(404); // 23503 → 404
      await new Promise((r) => setTimeout(r, 400));
      const text = logSince(at1);
      expect(text).toMatch(/DETAIL: {2}Key \(project_id, run_id, case_id\)=\(pl, [0-9a-f-]+, c1\) already exists/);
      expect(text).toMatch(/DETAIL: {2}Key \(project_id, run_id, case_id\)=\(pl, [0-9a-f-]+, c4\) already exists/);
      expect(text).toMatch(/DETAIL: {2}Key \(project_id, run_key\)=\(pl, run-key-leak-0001\) already exists/);
      expect(text).toMatch(/DETAIL: {2}Key \(project_id\)=\(pl2\) is not present in table "projects"/);
      expect(text).not.toContain(M);
      expect(text).not.toContain('Failing row contains');
    } finally { await t.close(); }
  }, 60_000);
});
