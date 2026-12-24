// rv-p13pad (reviewer): one purge batch of r3's job when the runs are FULL (1,000 cases each, the D16 cap) with a
// failure detail on every case (worst case: a run where every case fails), instead of p13's 200-case runs.
// Background rows in another project keep the indexes realistic. Node 24.24, once. Database prefix rv8_.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const REPO = fileURLToPath(new URL('../../../', import.meta.url));
const require = createRequire(join(REPO, 'console/server/package.json'));
const pg = require('pg');
const out = (...a) => console.log(...a);
const BG_RUNS = Number(process.env.BG_RUNS ?? 2000), RUNS = 100, CASES = 1000, DETAIL = Number(process.env.DETAIL ?? 1024);
out(`node ${process.version}; background ${BG_RUNS} runs × ${CASES} cases in project bg; ${RUNS} full runs (${CASES} cases, every case a ${DETAIL}-byte detail) in project pz`);
const admin = new pg.Client({ connectionString: process.env.STEWARD_TEST_PG }); await admin.connect();
const db = `rv8_p13pad_${Date.now().toString(36)}`;
await admin.query(`CREATE DATABASE ${db} OWNER p8_owner`);
const u = new URL(process.env.STEWARD_TEST_PG); u.username = 'p8_owner'; u.pathname = '/' + db;
const c = new pg.Client({ connectionString: u.toString() }); await c.connect();
const MIG = join(REPO, 'console/server/migrations');
for (const f of readdirSync(MIG).filter((f) => /^\d{4}_.*\.sql$/.test(f)).sort()) await c.query(readFileSync(join(MIG, f), 'utf8'));
await c.query(readFileSync(new URL('./draft-0009-r3.sql', import.meta.url), 'utf8'));
await c.query(`INSERT INTO projects (id, name) VALUES ('bg', 'bg'), ('pz', 'pz')`);
let t = Date.now();
for (const [p, n] of [['bg', BG_RUNS], ['pz', RUNS]]) {
  await c.query(`INSERT INTO eval_suites (project_id, suite, gate_etag) VALUES ($1, 's1', md5('null'))`, [p]);
  await c.query(`INSERT INTO eval_runs (project_id, suite, run_key, body_sha256, agent_id, agent_version, cases, passed, verdict, verdict_detail)
    SELECT $1, 's1', gen_random_uuid()::text, repeat('0', 64), 'writer', '1', ${CASES}, 0, 'none', '{}' FROM generate_series(1, ${n})`, [p]);
  await c.query(`INSERT INTO eval_results (project_id, run_id, case_id, pass, scores, trace_id, run_span_id)
    SELECT r.project_id, r.id, 'case-' || g, false, '{"exact":0,"judge":0.31}', md5(r.id::text || g) , left(md5(g::text), 16)
    FROM eval_runs r, generate_series(1, ${CASES}) g WHERE r.project_id = $1`, [p]);
  if (p === 'pz') await c.query(`INSERT INTO eval_case_details (project_id, run_id, case_id, metric, detail)
    SELECT r.project_id, r.id, 'case-' || g, 'judge ≥ 0.8', repeat(md5(g::text), ${Math.ceil(DETAIL / 32)})
    FROM eval_runs r, generate_series(1, ${CASES}) g WHERE r.project_id = $1`, [p]);
}
await c.query('VACUUM ANALYZE');
const size = (await c.query(`SELECT pg_size_pretty(pg_total_relation_size('eval_results')) r, pg_size_pretty(pg_total_relation_size('eval_case_details')) d, (SELECT count(*) FROM eval_results) n`)).rows[0];
out(`seeded in ${((Date.now() - t) / 1000).toFixed(1)} s: eval_results ${size.n} rows ${size.r}; eval_case_details ${size.d}`);
await c.query(`INSERT INTO eval_purge_runs (project_id, run_id, cases) SELECT project_id, id, cases FROM eval_runs WHERE project_id = 'pz'`);
await c.query(`DELETE FROM projects WHERE id = 'pz'`);
const times = [];
for (;;) {
  const a = Date.now();
  await c.query('BEGIN');
  const ids = (await c.query(`SELECT run_id FROM eval_purge_runs WHERE project_id = 'pz' ORDER BY queued_at, run_id LIMIT 25 FOR UPDATE SKIP LOCKED`)).rows.map((r) => r.run_id);
  if (!ids.length) { await c.query('COMMIT'); break; }
  const n1 = (await c.query(`DELETE FROM eval_results WHERE project_id = 'pz' AND run_id = ANY($1::uuid[])`, [ids])).rowCount;
  const n2 = (await c.query(`DELETE FROM eval_case_details WHERE project_id = 'pz' AND run_id = ANY($1::uuid[])`, [ids])).rowCount;
  await c.query(`DELETE FROM eval_purge_runs WHERE project_id = 'pz' AND run_id = ANY($1::uuid[])`, [ids]);
  await c.query('COMMIT');
  times.push(Date.now() - a);
  out(`  batch ${times.length}: ${n1} case rows + ${n2} details, ${times[times.length - 1]} ms`);
}
out(`full-run batches: slowest ${Math.max(...times)} ms (p13 at 200 cases/run: slowest 728 ms); queue left ${(await c.query(`SELECT count(*) n FROM eval_purge_runs`)).rows[0].n}`);
out(`database ${db} left for the owner's cleanup`);
await c.end(); await admin.end();
