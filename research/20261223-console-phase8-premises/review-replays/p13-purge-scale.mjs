// p13 — review W6 and W1 at scale, on the p2 database (one year at the envelope; projects p1–p5 left, each 7,300
// runs and 1.46 M case rows; FKs from the case tables were made loose here, as in draft r3). ONCE, Node 24.24.
// (a) delete preview: count(*) over the case tables (released `projectRowCounts`) vs sum(cases) over run rows (r3);
// (b) W1: the r3 baseline index with git_ref + verdict, the baseline read at a year;
// (c) W6: project delete at 1× and at 10× run count (p2's project padded to 73,000 runs): the synchronous request
//     path of r3 (queue the run ids, delete the project row) and the async purge job's batches (25 runs each, own
//     transaction), against the r2 path (case rows deleted in the request, p7b: 12.68 s at 1×).
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
const REPO = fileURLToPath(new URL('../../../', import.meta.url));
const pg = createRequire(join(REPO, 'console/server/package.json'))('pg');
const out = (...a) => console.log(...a);
const u = new URL(process.env.STEWARD_TEST_PG); u.username = 'p8_owner'; u.pathname = '/' + process.env.DB;
const c = new pg.Client({ connectionString: u.toString() }); await c.connect();
out(`node ${process.version}; database ${process.env.DB}`);
const t = async (label, sql, args = []) => { const a = process.hrtime.bigint(); const r = await c.query(sql, args); const ms = Number(process.hrtime.bigint() - a) / 1e6; return { ms, r, label }; };
const buffers = async (sql, args) => (await c.query(`EXPLAIN (ANALYZE, BUFFERS) ${sql}`, args)).rows.map((r) => r['QUERY PLAN']).find((l) => /Buffers:/.test(l))?.trim() ?? '';

// make the case tables loose (r3) and add the purge queue + the r3 baseline index
await c.query(`ALTER TABLE eval_results DROP CONSTRAINT IF EXISTS eval_results_project_fk`);
await c.query(`ALTER TABLE eval_case_details DROP CONSTRAINT IF EXISTS eval_case_details_project_fk`);
await c.query(`CREATE TABLE IF NOT EXISTS eval_purge_runs (project_id text NOT NULL, run_id uuid NOT NULL, cases integer NOT NULL, queued_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (project_id, run_id))`);
await c.query(`CREATE INDEX IF NOT EXISTS eval_purge_runs_queue ON eval_purge_runs (queued_at, project_id, run_id)`);
out(`projects: ${(await c.query(`SELECT string_agg(id, ',' ORDER BY id) s FROM projects`)).rows[0].s}; case rows ${(await c.query(`SELECT count(*) n FROM eval_results`)).rows[0].n}`);

out('\n(a) delete preview for p3 (1.46 M case rows): count(*) vs sum(cases)');
for (const [l, q] of [['count(*) eval_results (released preview)', `SELECT count(*) n FROM eval_results WHERE project_id = $1`], ['count(*) eval_case_details', `SELECT count(*) n FROM eval_case_details WHERE project_id = $1`], ['sum(cases) eval_runs (r3)', `SELECT coalesce(sum(cases), 0) n FROM eval_runs WHERE project_id = $1`], ['sum(cases) eval_purge_runs (r3, rows still to purge)', `SELECT coalesce(sum(cases), 0) n FROM eval_purge_runs WHERE project_id = $1`]]) {
  const first = await t(l, q, ['p3']); const ts = []; for (let i = 0; i < 5; i++) ts.push((await t(l, q, ['p3'])).ms); ts.sort((x, y) => x - y);
  out(`  ${l}: ${first.r.rows[0].n} — first ${first.ms.toFixed(1)} ms, warm p50 ${ts[2].toFixed(2)} ms | ${await buffers(q, ['p3'])}`);
}

out('\n(b) W1: refs on p4\'s runs (1 in 4 on refs/heads/main, the rest on PR refs), the r3 partial baseline index');
await c.query(`ALTER TABLE eval_runs DISABLE TRIGGER eval_runs_no_update`);
await c.query(`UPDATE eval_runs SET git_ref = CASE WHEN (hashtext(id::text) & 3) = 0 THEN 'refs/heads/main' ELSE 'refs/pull/' || (abs(hashtext(id::text)) % 500) || '/merge' END WHERE project_id = 'p4'`);
await c.query(`ALTER TABLE eval_runs ENABLE TRIGGER eval_runs_no_update`);
await c.query(`CREATE INDEX IF NOT EXISTS eval_runs_baseline_r3 ON eval_runs (project_id, suite, agent_id, agent_version, git_ref, received_at DESC) WHERE verdict = 'pass'`);
await c.query('ANALYZE eval_runs');
for (const v of ['13', '1', '99']) {
  const q = `SELECT id, cases, passed FROM eval_runs WHERE project_id = $1 AND suite = $2 AND agent_id = 'writer' AND agent_version = $3 AND git_ref = 'refs/heads/main' AND verdict = 'pass' ORDER BY received_at DESC LIMIT 1`;
  for (let i = 0; i < 3; i++) await c.query(q, ['p4', 'suite-2', v]);
  const ts = []; let n; for (let i = 0; i < 20; i++) { const x = await t('', q, ['p4', 'suite-2', v]); ts.push(x.ms); n = x.r.rowCount; } ts.sort((x, y) => x - y);
  const plan = (await c.query(`EXPLAIN (ANALYZE, BUFFERS) ${q}`, ['p4', 'suite-2', v])).rows.map((r) => r['QUERY PLAN'].trim());
  out(`  version ${v}: ${n} row, p50 ${ts[10].toFixed(2)} ms | ${plan.find((l) => /Index/.test(l))?.replace(/\(cost=[^)]*\)\s*/, '').slice(0, 90)} | ${plan.find((l) => /Buffers/.test(l))}`);
}

async function purge(pid, batchRuns) {
  let batches = 0, rows = 0, max = 0; const t0 = Date.now();
  for (;;) {
    const a = Date.now();
    await c.query('BEGIN');
    const ids = (await c.query(`SELECT run_id FROM eval_purge_runs WHERE project_id = $1 ORDER BY queued_at, run_id LIMIT ${batchRuns} FOR UPDATE SKIP LOCKED`, [pid])).rows.map((r) => r.run_id);
    if (!ids.length) { await c.query('COMMIT'); break; }
    rows += (await c.query(`DELETE FROM eval_results WHERE project_id = $1 AND run_id = ANY($2::uuid[])`, [pid, ids])).rowCount;
    await c.query(`DELETE FROM eval_case_details WHERE project_id = $1 AND run_id = ANY($2::uuid[])`, [pid, ids]);
    await c.query(`DELETE FROM eval_purge_runs WHERE project_id = $1 AND run_id = ANY($2::uuid[])`, [pid, ids]);
    await c.query('COMMIT');
    batches++; max = Math.max(max, Date.now() - a);
  }
  return { batches, rows, max, total: Date.now() - t0 };
}
await c.query(`SET statement_timeout = '10s'`);
out('\n(c) W6: project delete, r3 (queue + project row in the request; case rows purged by the job)');
for (const [pid, pad] of [['p1', 0], ['p2', 65_700]]) {
  if (pad) await c.query(`INSERT INTO eval_runs (project_id, suite, run_key, body_sha256, agent_id, agent_version, received_at, cases, passed, verdict, verdict_detail)
    SELECT $1, 'suite-' || (1 + g % 5), 'pad-' || g, repeat('0', 64), 'writer', '1', now() - make_interval(secs => g), 200, 190, 'pass', '{}' FROM generate_series(1, ${pad}) g`, [pid]);
  const runs = Number((await c.query(`SELECT count(*) n FROM eval_runs WHERE project_id = $1`, [pid])).rows[0].n);
  const a = Date.now();
  await c.query('BEGIN');
  const q1 = Date.now(); await c.query(`INSERT INTO eval_purge_runs (project_id, run_id, cases) SELECT project_id, id, cases FROM eval_runs WHERE project_id = $1`, [pid]); const q1ms = Date.now() - q1;
  const q2 = Date.now(); await c.query(`DELETE FROM projects WHERE id = $1`, [pid]); const q2ms = Date.now() - q2;
  await c.query('COMMIT');
  out(`  ${pid}: ${runs} runs${pad ? ' (10× run count)' : ''} — request transaction ${((Date.now() - a) / 1000).toFixed(2)} s (queue insert ${q1ms} ms, DELETE FROM projects ${q2ms} ms)`);
}
for (const b of [25]) {
  const r = await purge('p1', b);
  out(`  purge job, p1 (1×), ${b} runs per batch: ${r.batches} batches, ${r.rows} case rows, slowest batch ${r.max} ms, total ${(r.total / 1000).toFixed(1)} s (${Math.round(r.rows / (r.total / 1000))} rows/s)`);
}
const p2case = Number((await c.query(`SELECT count(*) n FROM eval_results WHERE project_id = 'p2'`)).rows[0].n);
const r2 = await purge('p2', 25);
out(`  purge job, p2 (73,000 queued runs, of which 7,300 hold ${p2case} case rows): ${r2.batches} batches, ${r2.rows} case rows, slowest batch ${r2.max} ms, total ${(r2.total / 1000).toFixed(1)} s`);
out(`  queue left: ${(await c.query(`SELECT count(*) n FROM eval_purge_runs`)).rows[0].n}`);
await c.end();
