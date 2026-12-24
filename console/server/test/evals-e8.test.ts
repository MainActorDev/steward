/** E8 (owner-approved addition; the 8.0 ruling): the agent page's "last eval" per version = per suite, the newest run of
 *  that version on the suite gate's baseline ref (`refs/heads/main` when the suite has no baseline rule), ANY verdict;
 *  PR-ref runs never shown. Fed in the agent answers as `lastEvals` (versions list rows and the version detail).
 *  The read is one statement per page (suites × versions, each a top-1 probe of `eval_runs_versions`); its plan is
 *  checked at a year of the §8 envelope (10 projects × 5 suites × 4 runs a day × 365 = 73,000 runs). */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LAST_EVALS_SQL } from '../src/agents/routes-api.ts';
import { call, login, makeApp, seedUser, type TestApp } from './helpers/app.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

describeDb('E8: last eval per agent version', () => {
  let db: TestDb;
  let t: TestApp;
  let member: string;
  beforeAll(async () => {
    db = await createTestDb();
    t = await makeApp(db);
    await seedUser(t.pool, { email: 'm@example.com', role: 'member' });
    member = await login(t.app, 'm@example.com');
  }, 60_000);
  afterAll(async () => { await t.close(); await db.drop(); });

  describe('the answer', () => {
    const ids: Record<string, string> = {};
    beforeAll(async () => {
      const q = (s: string, a: unknown[] = []) => t.pool.query(s, a);
      await q(`INSERT INTO projects (id, name) VALUES ('pe', 'E')`);
      await q(`INSERT INTO agents (project_id, agent_id, next_version) VALUES ('pe', 'writer', 9)`);
      for (const v of [7, 8]) await q(`INSERT INTO agent_versions (project_id, agent_id, version, config, config_sha256, config_bytes, created_by_label) VALUES ('pe', 'writer', $1, '{"systemPrompt":"p","model":"m","tools":[],"params":{}}', repeat('a', 64), 2, 't')`, [v]);
      await q(`INSERT INTO eval_suites (project_id, suite, gate) VALUES
        ('pe', 'main-gate', '{"baseline":{"alias":"prod","ref":"refs/heads/main","maxPassRateDrop":0,"noNewFailures":false},"onMissingBaseline":"pass"}'),
        ('pe', 'release-gate', '{"baseline":{"alias":"prod","ref":"refs/heads/release","maxPassRateDrop":0,"noNewFailures":false},"onMissingBaseline":"pass"}'),
        ('pe', 'no-gate', NULL)`);
      let n = 0;
      const run = async (tag: string, suite: string, version: string, ref: string | null, verdict: string, minutesAgo: number, passed = 10) => {
        ids[tag] = (await q(`INSERT INTO eval_runs (project_id, suite, run_key, body_sha256, agent_id, agent_version, git_ref, cases, passed, verdict, verdict_detail, received_at)
          VALUES ('pe', $1, $2, repeat('a', 64), 'writer', $3, $4, 10, $5, $6, '{}', now() - $7 * interval '1 minute') RETURNING id`, [suite, `e8-key-${++n}-pad`, version, ref, passed, verdict, minutesAgo])).rows[0].id;
      };
      await run('m7', 'main-gate', '7', 'refs/heads/main', 'pass', 60);
      await run('m7pr', 'main-gate', '7', 'refs/pull/3/merge', 'fail', 10, 4); // newer, but a PR ref: never shown
      await run('m8old', 'main-gate', '8', 'refs/heads/main', 'pass', 90);
      await run('m8', 'main-gate', '8', 'refs/heads/main', 'fail', 5, 6);     // any verdict: the newest wins
      await run('r8main', 'release-gate', '8', 'refs/heads/main', 'pass', 3); // not the gate's ref
      await run('r8', 'release-gate', '8', 'refs/heads/release', 'pass', 30);
      await run('n7', 'no-gate', '7', 'refs/heads/main', 'none', 20, 7);
      await run('n7noref', 'no-gate', '7', null, 'none', 1);                  // no ref: never shown
    });

    it('versions list rows and the version detail carry lastEvals per suite, on the baseline ref only, any verdict', async () => {
      const r = await call(t.app, 'GET', '/api/projects/pe/agents/writer', { cookie: member });
      expect(r.statusCode, r.body).toBe(200);
      const byV = Object.fromEntries((r.json().versions as Array<{ version: number; lastEvals: unknown[] }>).map((v) => [v.version, v.lastEvals]));
      expect(byV[8]).toEqual([
        { suite: 'main-gate', ref: 'refs/heads/main', runId: ids['m8'], verdict: 'fail', passRate: 0.6, receivedAt: expect.any(String) },
        { suite: 'release-gate', ref: 'refs/heads/release', runId: ids['r8'], verdict: 'pass', passRate: 1, receivedAt: expect.any(String) },
      ]);
      expect(byV[7]).toEqual([
        { suite: 'main-gate', ref: 'refs/heads/main', runId: ids['m7'], verdict: 'pass', passRate: 1, receivedAt: expect.any(String) },
        { suite: 'no-gate', ref: 'refs/heads/main', runId: ids['n7'], verdict: 'none', passRate: 0.7, receivedAt: expect.any(String) },
      ]);
      const d = await call(t.app, 'GET', '/api/projects/pe/agents/writer/versions/8', { cookie: member });
      expect(d.json().lastEvals).toEqual(byV[8]);
    });
  });

  it('EXPLAIN at a year of the envelope (73,000 runs): one probe of eval_runs_versions per suite × version, no seq scan', async () => {
    const q = (s: string, a: unknown[] = []) => t.pool.query(s, a);
    await q(`INSERT INTO projects (id, name) SELECT 'y' || p, 'Y' FROM generate_series(1, 10) p`);
    await q(`INSERT INTO eval_suites (project_id, suite) SELECT 'y' || p, 's' || s FROM generate_series(1, 10) p, generate_series(1, 5) s`);
    const t0 = performance.now();
    // 4 runs a day per suite for 365 days; versions 1..50 over the year; half on main, half on PR refs
    await q(`INSERT INTO eval_runs (project_id, suite, run_key, body_sha256, agent_id, agent_version, git_ref, cases, passed, verdict, verdict_detail, received_at)
      SELECT 'y' || p, 's' || s, 'y-' || p || '-' || s || '-' || d || '-' || k, repeat('a', 64), 'writer', ((d * 50) / 365 + 1)::text,
             CASE WHEN k % 2 = 0 THEN 'refs/heads/main' ELSE 'refs/pull/' || d || '/merge' END, 200, 180 + (k % 20),
             CASE WHEN k % 3 = 0 THEN 'fail' ELSE 'pass' END, '{}', now() - (365 - d) * interval '1 day' + k * interval '1 hour'
        FROM generate_series(1, 10) p, generate_series(1, 5) s, generate_series(0, 364) d, generate_series(0, 3) k`);
    const seedMs = Math.round(performance.now() - t0);
    await q('ANALYZE eval_runs');
    expect((await q(`SELECT count(*)::int AS n FROM eval_runs WHERE project_id LIKE 'y%'`)).rows[0].n).toBe(73_000);
    const versions = Array.from({ length: 50 }, (_, i) => String(50 - i)); // a full page of the versions list
    const c = await t.pool.connect();
    try {
      const timings: number[] = [];
      for (let i = 0; i < 20; i++) { const s = performance.now(); await c.query(LAST_EVALS_SQL, ['y3', 'writer', versions]); timings.push(performance.now() - s); }
      timings.sort((a, b) => a - b);
      const plan = (await c.query(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${LAST_EVALS_SQL}`, ['y3', 'writer', versions])).rows[0]['QUERY PLAN'][0];
      const text = JSON.stringify(plan);
      const rows = (await c.query(LAST_EVALS_SQL, ['y3', 'writer', versions])).rows.length;
      process.stdout.write(`E8 EXPLAIN (73,000 runs, seed ${seedMs} ms): execution ${plan['Execution Time'].toFixed(2)} ms, planning ${plan['Planning Time'].toFixed(2)} ms, shared hit ${plan.Plan['Shared Hit Blocks']} read ${plan.Plan['Shared Read Blocks']}, rows ${rows}; 20 warm runs p50 ${timings[10]!.toFixed(2)} ms max ${timings[19]!.toFixed(2)} ms\n`);
      expect(text).toContain('eval_runs_versions');
      expect(text).not.toMatch(/"Node Type":"Seq Scan","Parallel Aware":false,"Async Capable":false,"Relation Name":"eval_runs"/);
      expect(rows).toBeGreaterThan(200);
    } finally { c.release(); }
  }, 120_000);
});
