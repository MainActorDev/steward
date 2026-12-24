/** The default "eval runs hidden" filter (phase-8 plan D24, W17, W20a; §13 items 21, 25, 27; owner addition 7): the
 *  runs list, the error groups and the per-version run stats (E1 `lastRunAt`) leave out `eval:` sessions unless
 *  `includeEval=1`; the runs list and Errors carry the hidden count, capped at 1,000 and limited to the answer's time
 *  range; the default list walks `spans_runs_prod`; `includeEval` enters the cursor hash only when set, so a cursor
 *  made by the released 0.5.0 still decodes. */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Pool } from 'pg';
import { encodeCursor, filterHash } from '../src/read/cursor.ts';
import { runsFilterHash } from '../src/read/runs.ts';
import { call, login, makeApp, seedUser, type TestApp } from './helpers/app.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

/** console-v0.5.0's `runsFilterHash`, verbatim (console/server/src/read/runs.ts:123 at the tag) */
const released050Hash = (q: { status?: string[]; agent?: string; agentVersion?: string; q?: string }): string =>
  filterHash({ status: q.status ? [...new Set(q.status)].sort() : null, agent: q.agent ?? null, q: q.q ?? null, agentVersion: q.agentVersion });

let n = 0;
/** finished top-level runs; `minutesAgo` per run; eval runs in `eval:<key>` sessions; optional failed model span */
async function runs(pool: Pool, project: string, count: number, o: { eval?: boolean; minutesAgo?: (i: number) => number; agent?: string; version?: string; fail?: boolean } = {}): Promise<void> {
  await pool.query(`INSERT INTO spans (project_id, span_id, trace_id, run_id, session_id, agent_id, agent_version, kind, name, status, error_code, started_at, ended_at, received_at)
    SELECT $1, lpad(to_hex($2::int + g), 16, '0'), lpad(to_hex($2::int + g), 32, '0'), lpad(to_hex($2::int + g), 16, '0'), $3, $5, $6, 'run', 'agent.run',
           CASE WHEN $7 THEN 'error' ELSE 'ok' END, CASE WHEN $7 THEN 'PROVIDER_ERROR' END,
           now() - ($4::float8[])[g] * interval '1 minute', now() - ($4::float8[])[g] * interval '1 minute' + interval '1 second', now()
      FROM generate_series(1, $8::int) g`,
  [project, n, o.eval ? 'eval:run-key-0001' : null, Array.from({ length: count }, (_, i) => (o.minutesAgo ? o.minutesAgo(i) : i + 1)), o.agent ?? 'writer', o.version ?? '7', o.fail === true, count]);
  n += count;
}

describeDb('eval runs hidden by default (D24)', () => {
  let db: TestDb;
  let t: TestApp;
  let member: string;
  const get = (url: string) => call(t.app, 'GET', url, { cookie: member });
  beforeAll(async () => {
    db = await createTestDb();
    t = await makeApp(db);
    await seedUser(t.pool, { email: 'm@example.com', role: 'member' });
    member = await login(t.app, 'm@example.com');
    await t.pool.query(`INSERT INTO projects (id, name) VALUES ('ph', 'H'), ('only', 'O'), ('cap', 'C'), ('plan', 'P'), ('err', 'E')`);
  }, 60_000);
  afterAll(async () => { await t.close(); await db.drop(); });

  it('runs: eval runs hidden with the count over the page\'s range; includeEval=1 shows them and keeps the count (owner ruling G5: evalRuns in both states)', async () => {
    await runs(t.pool, 'ph', 10, { minutesAgo: (i) => 10 + i });          // production: 10–19 minutes ago
    await runs(t.pool, 'ph', 5, { eval: true, minutesAgo: (i) => 1 + i }); // eval, newer than every production run
    await runs(t.pool, 'ph', 7, { eval: true, minutesAgo: (i) => 500 + i }); // eval, older than the page's oldest row
    const a = (await get('/api/projects/ph/runs?limit=50')).json();
    expect(a.runs).toHaveLength(10);
    expect(a.runs.every((r: { sessionId: string | null }) => r.sessionId === null)).toBe(true);
    expect(a.evalRuns).toEqual({ count: 5, capped: false, included: false }); // the 7 older ones are outside the page's range
    expect(a).not.toHaveProperty('hiddenEval');
    const b = (await get('/api/projects/ph/runs?limit=50&includeEval=1')).json();
    expect(b.runs).toHaveLength(22);
    // included: the page's range now reaches the oldest eval run (500–506 min ago): all 12 eval runs ("including 12 eval runs")
    expect(b.evalRuns).toEqual({ count: 12, capped: false, included: true });
    expect((await get('/api/projects/ph/runs?includeEval=0')).statusCode).toBe(400);
  });

  it('a project with only eval runs: an empty page counts every hidden eval run (the empty state points at the toggle)', async () => {
    await runs(t.pool, 'only', 3, { eval: true });
    const a = (await get('/api/projects/only/runs')).json();
    expect(a).toMatchObject({ runs: [], evalRuns: { count: 3, capped: false, included: false } });
  });

  it('the hidden count is capped: 1,200 eval runs → { count: 1000, capped: true } ("1,000+")', async () => {
    await runs(t.pool, 'cap', 2, { minutesAgo: (i) => 2000 + i });
    await runs(t.pool, 'cap', 1200, { eval: true, minutesAgo: (i) => 1 + i });
    expect((await get('/api/projects/cap/runs')).json().evalRuns).toEqual({ count: 1000, capped: true, included: false });
    // included: page 1 is the 50 newest runs, all eval runs — the count covers the page's range, as when hidden
    expect((await get('/api/projects/cap/runs?includeEval=1')).json().evalRuns).toEqual({ count: 50, capped: false, included: true });
  });

  it('W17: the default list query walks spans_runs_prod (290 eval runs newer than every production run)', async () => {
    await runs(t.pool, 'plan', 100, { minutesAgo: (i) => 1000 + i });
    await runs(t.pool, 'plan', 3000, { eval: true, minutesAgo: (i) => 1 + i / 10 });
    await t.pool.query('ANALYZE spans');
    const seen: Array<{ text: string; values: unknown[] }> = [];
    const orig = t.pool.query.bind(t.pool);
    (t.pool as unknown as { query: unknown }).query = (q: unknown, v?: unknown[]) => {
      if (typeof q === 'string' && /FROM spans s WHERE/.test(q) && /ORDER BY s\.started_at DESC, s\.span_id ASC LIMIT \$/.test(q)) seen.push({ text: q, values: v ?? [] });
      return (orig as (...a: unknown[]) => unknown)(q, v);
    };
    try { expect((await get('/api/projects/plan/runs')).json().runs).toHaveLength(50); } finally { (t.pool as unknown as { query: unknown }).query = orig; }
    expect(seen).toHaveLength(1);
    expect(seen[0]!.text).toContain(`(s.session_id IS NULL OR s.session_id NOT LIKE 'eval:%')`);
    const plan = (await t.pool.query(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${seen[0]!.text}`, seen[0]!.values)).rows[0]['QUERY PLAN'][0];
    process.stdout.write(`runs page 1, 3,000 eval runs newer than 100 production: ${plan['Execution Time'].toFixed(2)} ms, shared hit ${plan.Plan['Shared Hit Blocks']}\n`);
    expect(JSON.stringify(plan)).toContain('spans_runs_prod');
  });

  it('W20a: includeEval enters the cursor hash only when set — a cursor made by the released 0.5.0 decodes', async () => {
    expect(runsFilterHash({})).toBe(released050Hash({}));
    expect(runsFilterHash({ agent: 'writer', agentVersion: '7', status: ['ok'] })).toBe(released050Hash({ agent: 'writer', agentVersion: '7', status: ['ok'] }));
    expect(runsFilterHash({ includeEval: true })).not.toBe(released050Hash({}));
    const first = (await get('/api/projects/ph/runs?limit=4')).json();
    const made = JSON.parse(Buffer.from(first.next as string, 'base64url').toString('utf8')) as { t: string; id: string };
    // the same position, with the hash exactly as 0.5.0 computed it for an unfiltered list
    const cursor050 = encodeCursor({ k: 'runs', d: 'older', t: made.t, id: made.id, f: released050Hash({}) });
    const r = await get(`/api/projects/ph/runs?limit=4&cursor=${cursor050}`);
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json().runs).toHaveLength(4);
    // a cursor made without the toggle restarts when the toggle changes
    expect((await get(`/api/projects/ph/runs?limit=4&includeEval=1&cursor=${first.next}`)).json().code).toBe('INVALID_CURSOR');
  });

  it('errors: failed eval runs are left out with the capped hidden count; includeEval=1 shows them', async () => {
    await runs(t.pool, 'err', 2, { fail: true });
    await runs(t.pool, 'err', 3, { fail: true, eval: true });
    const a = (await get('/api/projects/err/errors')).json();
    expect(a.groups.reduce((s: number, g: { count: number }) => s + g.count, 0)).toBe(2);
    expect(a.evalRuns).toEqual({ count: 3, capped: false, included: false });
    const b = (await get('/api/projects/err/errors?includeEval=1')).json();
    expect(b.groups.reduce((s: number, g: { count: number }) => s + g.count, 0)).toBe(5);
    expect(b.evalRuns).toEqual({ count: 3, capped: false, included: true });
  });

  describe('per-version run stats (E1 lastRunAt)', () => {
    it('an eval run is not the version\'s last run unless includeEval=1', async () => {
      await t.pool.query(`INSERT INTO agents (project_id, agent_id, next_version) VALUES ('ph', 'writer', 9)`);
      for (const v of [7, 8]) await t.pool.query(`INSERT INTO agent_versions (project_id, agent_id, version, config, config_sha256, config_bytes, created_by_label) VALUES ('ph', 'writer', $1, '{"systemPrompt":"p","model":"m","tools":[],"params":{}}', repeat('a', 64), 2, 't')`, [v]);
      await runs(t.pool, 'ph', 1, { eval: true, version: '8', minutesAgo: () => 1 });
      const a = (await get('/api/projects/ph/agents/writer')).json();
      const v8 = a.versions.find((v: { version: number }) => v.version === 8);
      expect(v8.lastRunAt).toBeNull();
      const b = (await get('/api/projects/ph/agents/writer?includeEval=1')).json();
      expect(b.versions.find((v: { version: number }) => v.version === 8).lastRunAt).not.toBeNull();
      expect((await get('/api/projects/ph/agents/writer/versions/8')).json().lastRunAt).toBeNull();
      expect((await get('/api/projects/ph/agents/writer/versions/8?includeEval=1')).json().lastRunAt).not.toBeNull();
      // the released version-detail route ignores unknown query parameters; it still does (chunk-C ruling on 21)
      const lenient = await get('/api/projects/ph/agents/writer/versions/8?utm_source=bookmark&includeEval=1&x=');
      expect(lenient.statusCode, lenient.body).toBe(200);
      expect(lenient.json().lastRunAt).not.toBeNull();
      expect((await get('/api/projects/ph/agents/writer/versions/8?tab=config')).statusCode).toBe(200);
    });
  });
});
