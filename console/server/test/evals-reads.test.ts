/** `/api` eval reads (phase-8 plan §6.4, D11, D12, D28, D29; §13 items 9 (reads), 14, 20; owner-approved additions 3,
 *  4, 5 (read side), 8, 11). Data comes through the real `POST /v1/evals` route; a member session reads. */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ZodType } from 'zod';
import { EvalCaseHistoryResponse, EvalCasesResponse, EvalRunResponse, EvalRunsResponse, EvalSuiteResponse, EvalSuitesResponse } from '../src/read/schemas.ts';
import { call, login, makeApp, seedUser, type TestApp } from './helpers/app.ts';
import { noLimit, seedKey } from './helpers/ingest.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

const MAIN = 'refs/heads/main';
/** the response schema of an eval read, by its path (`read/schemas.ts`, stage 8.3) */
function schemaOf(url: string): ZodType {
  const p = url.split('?')[0]!;
  if (/\/evals$/.test(p)) return EvalSuitesResponse;
  if (/\/runs\/[^/]+\/cases$/.test(p)) return EvalCasesResponse;
  if (/\/runs\/[^/]+$/.test(p)) return EvalRunResponse;
  if (/\/runs$/.test(p)) return EvalRunsResponse;
  if (/\/cases$/.test(p)) return EvalCaseHistoryResponse;
  return EvalSuiteResponse;
}
let seq = 0;
function body(o: { suite?: string; version?: string; failing?: number[]; n?: number; traceProject?: string; ids?: (i: number) => string; ref?: string; scores?: boolean } = {}) {
  const n = o.n ?? 10;
  return {
    runKey: `read-key-${String(++seq).padStart(6, '0')}`, suite: o.suite ?? 's1', git: { sha: 'abcdef1234567', ref: o.ref ?? MAIN },
    agent: { id: 'writer', version: o.version ?? '7', alias: 'prod' },
    ...(o.traceProject ? { traceProject: o.traceProject } : {}),
    cases: Array.from({ length: n }, (_, i) => {
      const fail = (o.failing ?? []).includes(i + 1);
      return { id: o.ids ? o.ids(i) : `c${i + 1}`, pass: !fail, runId: (i + 1).toString(16).padStart(16, '0'), traceId: 'ab'.repeat(16),
        ...(o.scores ? { scores: { exact: fail ? 0 : 1 } } : {}), ...(fail ? { metric: 'exact', detail: `wrong ${i + 1}` } : {}) };
    }),
  };
}

describeDb('eval reads', () => {
  let db: TestDb;
  let t: TestApp;
  let member: string;
  let key: string;
  const post = async (b: unknown): Promise<Record<string, unknown>> => {
    const r = await t.app.inject({ method: 'POST', url: '/v1/evals', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, payload: JSON.stringify(b) });
    expect(r.statusCode, r.body).toBeLessThan(300);
    return r.json();
  };
  // every 200 answer parses with its response schema (stage 8.3: the web imports these types, never copies)
  const get = async (url: string, cookie: string | null = member) => {
    const r = await call(t.app, 'GET', url, { cookie });
    if (r.statusCode === 200) schemaOf(url).parse(r.json());
    return r;
  };
  beforeAll(async () => {
    db = await createTestDb();
    t = await makeApp(db, {}, { ingestBucket: noLimit() });
    await seedUser(t.pool, { email: 'm@example.com', role: 'member' });
    member = await login(t.app, 'm@example.com');
    key = (await seedKey(t.pool, 'pr', { scope: 'evals' })).key;
    await t.pool.query(`INSERT INTO agents (project_id, agent_id, next_version) VALUES ('pr', 'writer', 9)`);
    for (const v of [7, 8]) await t.pool.query(`INSERT INTO agent_versions (project_id, agent_id, version, config, config_sha256, config_bytes, created_by_label) VALUES ('pr', 'writer', $1, '{}', repeat('a', 64), 2, 't')`, [v]);
    await t.pool.query(`INSERT INTO agent_aliases (project_id, agent_id, alias, version, etag, updated_by_label) VALUES ('pr', 'writer', 'prod', 7, repeat('0', 32), 't')`);
    await t.pool.query(`INSERT INTO eval_suites (project_id, suite, gate, gate_etag, gate_updated_at, gate_updated_by_label)
      VALUES ('pr', 's1', '{"minPassRate":0.8,"baseline":{"alias":"prod","ref":"refs/heads/main","maxPassRateDrop":0,"noNewFailures":true},"onMissingBaseline":"pass"}', repeat('b', 32), '2026-12-20T09:00:00Z', 'Ana <ana@example.com>')`);
  }, 60_000);
  afterAll(async () => { await t.close(); await db.drop(); });

  describe('suites, suite, runs, run', () => {
    let base: Record<string, unknown>;
    let failed: Record<string, unknown>;
    beforeAll(async () => {
      base = await post(body({ scores: true }));
      failed = await post(body({ version: '8', failing: [3, 4], scores: true }));
      await post(body({ suite: 's2', version: '8' }));
    });

    it('the suites list: gate, last run, runs30d and total (owner addition 4); unknown project 404; signed out 401', async () => {
      const r = await get('/api/projects/pr/evals');
      expect(r.statusCode, r.body).toBe(200);
      const s1 = (r.json().suites as Array<Record<string, unknown>>).find((s) => s['suite'] === 's1')!;
      expect(s1).toMatchObject({ gateEtag: 'b'.repeat(32), gateUpdatedAt: '2026-12-20T09:00:00.000Z', gateUpdatedBy: 'Ana <ana@example.com>', runs30d: 2, total: 2, last: { id: failed['id'], verdict: 'fail', passRate: 0.8 } });
      expect((await get('/api/projects/nope/evals')).statusCode).toBe(404);
      expect((await get('/api/projects/pr/evals', null)).statusCode).toBe(401);
    });

    it('the suite answer: gate fields (addition 5), counts, trend points by time, version comparison with score means', async () => {
      const r = await get('/api/projects/pr/evals/s1');
      expect(r.statusCode, r.body).toBe(200);
      const a = r.json();
      expect(a).toMatchObject({ suite: 's1', gateEtag: 'b'.repeat(32), gateUpdatedBy: 'Ana <ana@example.com>', runs30d: 2, total: 2 });
      expect(a.trend).toMatchObject({ range: 90, runs: 2, mode: 'runs', buckets: [] });
      expect(a.trend.points.map((p: { runId: string }) => p.runId)).toEqual([base['id'], failed['id']]);
      expect(a.trend.points[1]).toMatchObject({ passRate: 0.8, verdict: 'fail', agentVersion: '8', gitRef: MAIN });
      expect(a.versions).toEqual([
        expect.objectContaining({ agentId: 'writer', agentVersion: '8', runs: 1, meanPassRate: 0.8, scoreMeans: { exact: 0.8 } }),
        expect.objectContaining({ agentId: 'writer', agentVersion: '7', runs: 1, meanPassRate: 1, scoreMeans: { exact: 1 } }),
      ]);
      // the version filter takes agent and version together (phase-7 D16 class)
      expect((await get('/api/projects/pr/evals/s1?version=8')).statusCode).toBe(400);
      expect((await get('/api/projects/pr/evals/s1?agent=writer&version=8')).json().trend.runs).toBe(1);
      expect((await get('/api/projects/pr/evals/nope')).json().code).toBe('SUITE_NOT_FOUND');
      expect((await get('/api/projects/pr/evals/Bad.Suite')).statusCode).toBe(404);
    });

    it('the run answer: stored reasons, gate snapshot, gateSetAt and baseline; malformed or unknown run id → 404 EVAL_RUN_NOT_FOUND', async () => {
      const r = await get(`/api/projects/pr/evals/s1/runs/${failed['id']}`);
      expect(r.statusCode, r.body).toBe(200);
      expect(r.json().run).toMatchObject({ id: failed['id'], verdict: 'fail', agentVersion: '8', failing: 2, newlyFailing: 2, gateSetAt: '2026-12-20T09:00:00.000Z', baseline: { runId: base['id'], version: '7', ref: MAIN } });
      expect(r.json().run.reasons).toEqual(failed['reasons']);
      // owner-approved sketch additions G1–G3 (8.3): the baseline run's time on the baseline block and the run rows,
      // and the alias's version at post time (the run page's "no baseline … v7 (prod)" line)
      const rows = (await get('/api/projects/pr/evals/s1/runs')).json().runs as Array<{ id: string; receivedAt: string; baselineRunId: string | null; baselineReceivedAt: string | null }>;
      const baseAt = rows.find((x) => x.id === base['id'])!.receivedAt;
      expect(r.json().run.baseline).toEqual({ runId: base['id'], alias: 'prod', version: '7', ref: MAIN, passRate: 1, receivedAt: baseAt });
      expect(r.json().run.aliasVersion).toBe('7');
      expect(rows.find((x) => x.id === failed['id'])).toMatchObject({ baselineRunId: base['id'], baselineReceivedAt: baseAt });
      expect(rows.find((x) => x.id === base['id'])).toMatchObject({ baselineRunId: null, baselineReceivedAt: null });
      expect(r.json().run.baselineReceivedAt).toBe(baseAt);
      expect(r.json().detailRetentionDays).toBe(30);
      expect((await get('/api/projects/pr/evals/s1/runs/not-a-uuid')).json().code).toBe('EVAL_RUN_NOT_FOUND');
      expect((await get('/api/projects/pr/evals/s2/runs/' + String(failed['id']))).json().code).toBe('EVAL_RUN_NOT_FOUND');
    });
  });

  it('runs: 25 per page newest first, keyset cursor, total; a cursor from another suite → 400 INVALID_CURSOR', async () => {
    for (let i = 0; i < 30; i++) await post(body({ suite: 'paged' }));
    const p1 = (await get('/api/projects/pr/evals/paged/runs')).json();
    expect(p1.runs).toHaveLength(25);
    expect(p1.total).toBe(30);
    const p2 = (await get(`/api/projects/pr/evals/paged/runs?cursor=${p1.next}`)).json();
    expect(p2.runs).toHaveLength(5);
    expect(p2.next).toBeNull();
    const all = [...p1.runs, ...p2.runs].map((r: { receivedAt: string; id: string }) => r.receivedAt);
    expect([...all].sort().reverse()).toEqual(all);
    expect(new Set([...p1.runs, ...p2.runs].map((r: { id: string }) => r.id)).size).toBe(30);
    expect((await get(`/api/projects/pr/evals/s1/runs?cursor=${p1.next}`)).json().code).toBe('INVALID_CURSOR');
  });

  it('runs filters (owner ruling G4): range, agent + version, limit; total per filter; the filters in the cursor; version needs agent', async () => {
    const recent: string[] = [];
    for (let i = 0; i < 6; i++) recent.push(String((await post(body({ suite: 'filt', version: i % 2 ? '8' : '7' })))['id']));
    // two runs 40 days old (outside range=30), one per version; eval rows are immutable, so they are inserted as old
    await t.pool.query(`INSERT INTO eval_runs (project_id, suite, run_key, body_sha256, cases, passed, verdict, verdict_detail, received_at, agent_id, agent_version)
      SELECT 'pr', 'filt', 'filt-old-' || g, repeat('a', 64), 10, 10, 'pass', '{}', now() - interval '40 days' - g * interval '1 minute', 'writer', CASE WHEN g = 1 THEN '7' ELSE '8' END
        FROM generate_series(1, 2) g`);
    const page = async (qs: string) => (await get(`/api/projects/pr/evals/filt/runs${qs}`)).json();
    expect((await page('')).total).toBe(8);
    const r30 = await page('?range=30');
    expect(r30.total).toBe(6);
    expect(r30.runs.map((x: { id: string }) => x.id).sort()).toEqual([...recent].sort());
    expect((await page('?agent=writer&version=8')).total).toBe(4);
    const v8 = await page('?range=30&agent=writer&version=8');
    expect(v8.total).toBe(3);
    expect(v8.runs.every((x: { agentVersion: string }) => x.agentVersion === '8')).toBe(true);
    expect((await page('?range=365&agent=writer')).total).toBe(8);
    // the text table's page size ("20 of 640 runs"): `limit`, newest first, keyset across pages under the same filters
    const p1 = await page('?range=30&limit=4');
    expect(p1.runs).toHaveLength(4);
    expect(p1.total).toBe(6);
    const p2 = await page(`?range=30&limit=4&cursor=${p1.next}`);
    expect(p2.runs).toHaveLength(2);
    expect(p2.next).toBeNull();
    expect(new Set([...p1.runs, ...p2.runs].map((x: { id: string }) => x.id)).size).toBe(6);
    // a cursor carries its filters: reusing it under other filters starts over with 400 INVALID_CURSOR
    expect((await get(`/api/projects/pr/evals/filt/runs?agent=writer&version=8&limit=4&cursor=${p1.next}`)).json().code).toBe('INVALID_CURSOR');
    for (const bad of ['?version=8', '?range=7', '?limit=0', '?limit=101']) expect((await get(`/api/projects/pr/evals/filt/runs${bad}`)).statusCode, bad).toBe(400);
  });

  it('dense trend (addition 11): more than 500 runs in the range → daily buckets with mean/min/max and verdict counts', async () => {
    await t.pool.query(`INSERT INTO eval_suites (project_id, suite) VALUES ('pr', 'dense')`);
    await t.pool.query(`INSERT INTO eval_runs (project_id, suite, run_key, body_sha256, cases, passed, verdict, verdict_detail, received_at)
      SELECT 'pr', 'dense', 'dense-key-' || g, repeat('a', 64), 10, 5 + (g % 6), CASE WHEN g % 6 >= 4 THEN 'pass' ELSE 'fail' END, '{}', now() - (g % 60) * interval '1 day'
        FROM generate_series(1, 600) g`);
    const a = (await get('/api/projects/pr/evals/dense?range=90')).json();
    expect(a.trend).toMatchObject({ mode: 'daily', runs: 600, points: [] });
    expect(a.trend.buckets.length).toBeGreaterThanOrEqual(60);
    expect(a.trend.buckets.reduce((n: number, b: { runs: number }) => n + b.runs, 0)).toBe(600);
    expect(a.trend.buckets[0]).toEqual({ day: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), runs: expect.any(Number), meanPassRate: expect.any(Number), minPassRate: expect.any(Number), maxPassRate: expect.any(Number), pass: expect.any(Number), fail: expect.any(Number), none: 0 });
    expect((await get('/api/projects/pr/evals/dense?range=30')).json().trend.mode).toBe('runs'); // 300 runs in 30 days
  });

  it('cases: failing first, newlyFailing (addition 3), runStored by one grouped read, the trace project rule (D28), paging, failing=1', async () => {
    const baseRun = await post(body({ suite: 'cases', n: 120 }));
    expect(baseRun['verdict']).toBe('none');
    await t.pool.query(`UPDATE eval_suites SET gate = '{"baseline":{"alias":"prod","ref":"refs/heads/main","maxPassRateDrop":1,"noNewFailures":true},"onMissingBaseline":"pass"}' WHERE project_id = 'pr' AND suite = 'cases'`);
    const seeded = await post(body({ suite: 'cases', n: 120 })); // passing: the baseline for the next run
    const run = await post(body({ suite: 'cases', n: 120, failing: [2, 60, 61] }));
    expect(run['baseline']).toMatchObject({ runId: seeded['id'] });
    // case c2's run is stored as a run span; c60's span exists but is a tool span (not a run)
    await t.pool.query(`INSERT INTO spans (project_id, span_id, trace_id, run_id, kind, name, status, started_at, ended_at) VALUES
      ('pr', $1, 't', $1, 'run', 'agent.run', 'ok', now(), now()), ('pr', $2, 't', 'x', 'tool', 'x', 'ok', now(), now())`, [(2).toString(16).padStart(16, '0'), (60).toString(16).padStart(16, '0')]);
    const url = `/api/projects/pr/evals/cases/runs/${run['id']}/cases`;
    const p1 = (await get(url)).json();
    expect(p1).toMatchObject({ total: 120, failing: 3, traceProject: 'pr' });
    expect(p1.cases.slice(0, 3).map((c: { id: string }) => c.id)).toEqual(['c2', 'c60', 'c61']);
    expect(p1.cases[0]).toMatchObject({ id: 'c2', pass: false, newlyFailing: true, runStored: true, metric: 'exact', detail: 'wrong 2', detailDeleted: false });
    expect(p1.cases[1]).toMatchObject({ id: 'c60', runStored: false });
    expect(p1.cases[3]).toMatchObject({ pass: true, newlyFailing: false });
    expect(p1.cases).toHaveLength(50);
    const p2 = (await get(`${url}?cursor=${p1.next}`)).json();
    const p3 = (await get(`${url}?cursor=${p2.next}`)).json();
    expect([...p1.cases, ...p2.cases, ...p3.cases]).toHaveLength(120);
    expect(new Set([...p1.cases, ...p2.cases, ...p3.cases].map((c: { id: string }) => c.id)).size).toBe(120);
    expect(p3.next).toBeNull();
    const f = (await get(`${url}?failing=1`)).json();
    expect(f.cases.map((c: { id: string }) => c.id)).toEqual(['c2', 'c60', 'c61']);
    expect(f.total).toBe(3);
    // a cursor made for another filter set restarts
    expect((await get(`${url}?failing=1&cursor=${p1.next}`)).json().code).toBe('INVALID_CURSOR');
    // one grouped spans read per page, not one per case (D12, p8)
    const spansReads: string[] = [];
    const orig = t.pool.query.bind(t.pool);
    (t.pool as unknown as { query: unknown }).query = (q: unknown, ...rest: unknown[]) => { if (typeof q === 'string' && /FROM spans/.test(q)) spansReads.push(q); return (orig as (...a: unknown[]) => unknown)(q, ...rest); };
    try { await get(url); } finally { (t.pool as unknown as { query: unknown }).query = orig; }
    expect(spansReads).toHaveLength(1);
  });

  it('D28: traceProject that does not exist → traceProject null and no run stored; an existing one is read for runStored', async () => {
    const gone = await post(body({ suite: 'tp', n: 2, failing: [1], traceProject: 'no-such-project' }));
    const a = (await get(`/api/projects/pr/evals/tp/runs/${gone['id']}/cases`)).json();
    expect(a.traceProject).toBeNull();
    expect(a.cases.every((c: { runStored: boolean }) => !c.runStored)).toBe(true);
    await t.pool.query(`INSERT INTO projects (id, name) VALUES ('tp-traces', 'traces')`);
    await t.pool.query(`INSERT INTO spans (project_id, span_id, trace_id, run_id, kind, name, status, started_at, ended_at) VALUES ('tp-traces', $1, 't', $1, 'run', 'agent.run', 'ok', now(), now())`, [(1).toString(16).padStart(16, '0')]);
    const there = await post(body({ suite: 'tp', n: 2, failing: [1], traceProject: 'tp-traces' }));
    const b = (await get(`/api/projects/pr/evals/tp/runs/${there['id']}/cases`)).json();
    expect(b.traceProject).toBe('tp-traces');
    expect(b.cases[0]).toMatchObject({ id: 'c1', runStored: true });
  });

  it('case history by query parameter (p9): a 128-emoji id with "/" and "?" works; last 30 runs newest first with agentVersion, gitSha, gitRef (addition 8)', async () => {
    const weird = `a/b? ${'\u{1F600}'.repeat(123)}`;
    expect([...weird].length).toBe(128);
    for (let i = 0; i < 32; i++) await post(body({ suite: 'hist', n: 2, version: String(7 + (i % 2)), ids: (k) => (k === 0 ? weird : `x${k}`), failing: i === 31 ? [1] : [] }));
    const r = await get(`/api/projects/pr/evals/hist/cases?id=${encodeURIComponent(weird)}`);
    expect(r.statusCode, r.body).toBe(200);
    const a = r.json();
    expect(a.caseId).toBe(weird);
    expect(a.runs).toHaveLength(30);
    expect(a.runs[0]).toMatchObject({ pass: false, agentVersion: '8', gitSha: 'abcdef1234567', gitRef: MAIN, agentId: 'writer' });
    expect((await get(`/api/projects/pr/evals/hist/cases?id=${encodeURIComponent('only-elsewhere')}`)).json().runs).toEqual([]);
    expect((await get(`/api/projects/pr/evals/hist/cases?id=${'x'.repeat(129)}`)).statusCode).toBe(400);
    expect((await get(`/api/projects/pr/evals/hist/cases`)).statusCode).toBe(400);
  });
});
