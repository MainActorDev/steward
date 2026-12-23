// p2 — scale: a year of eval data at the plan's envelope (§8), real schema + draft 0009, then the read queries the
// 8.2 routes plan (EXPLAIN ANALYZE BUFFERS + p50 of 20), table sizes, the detail retention delete, and one project
// delete under the pool's 10 s statement_timeout. RUN ONCE, Node 24.24 only.
// SIZE=full (default): 10 projects × 5 suites × 4 runs/day × 365 days = 73,000 runs × 200 cases = 14.6 M results.
// SIZE=small: same runs, 20 cases each (1.46 M results), for a quick replay.
import { createRequire } from 'node:module';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const REPO = fileURLToPath(new URL('../../../', import.meta.url));
const require = createRequire(join(REPO, 'console/server/package.json'));
const pg = require('pg');
const SIZE = process.env.SIZE ?? 'full';
const CASES = SIZE === 'small' ? 20 : 200;
const P = 10, S = 5, PER_DAY = 4, DAYS = 365;
const out = (...a) => console.log(...a);
out(`node ${process.version}, SIZE=${SIZE}: ${P} projects × ${S} suites × ${PER_DAY}/day × ${DAYS} d = ${P * S * PER_DAY * DAYS} runs × ${CASES} cases`);

const admin = new pg.Client({ connectionString: process.env.STEWARD_TEST_PG }); await admin.connect();
const db = `rv8_p2_${SIZE}_${Date.now().toString(36)}`;
await admin.query(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'p8_owner') THEN CREATE ROLE p8_owner LOGIN CREATEDB; END IF; END $$`);
await admin.query(`CREATE DATABASE ${db} OWNER p8_owner`);
const u = new URL(process.env.STEWARD_TEST_PG); u.username = 'p8_owner'; u.pathname = '/' + db;
const c = new pg.Client({ connectionString: u.toString() }); await c.connect();
const MIG = join(REPO, 'console/server/migrations');
for (const f of readdirSync(MIG).filter((f) => /^\d{4}_.*\.sql$/.test(f)).sort()) await c.query(readFileSync(join(MIG, f), 'utf8'));
await c.query(readFileSync(new URL('./draft-0009.sql', import.meta.url), 'utf8'));
out(`database ${db}; server ${(await c.query('SHOW server_version')).rows[0].server_version}`);

let t = Date.now();
await c.query(`INSERT INTO projects (id, name) SELECT 'p' || g, 'p' || g FROM generate_series(1, ${P}) g`);
await c.query(`INSERT INTO eval_suites (project_id, suite) SELECT 'p' || p, 'suite-' || s FROM generate_series(1, ${P}) p, generate_series(1, ${S}) s`);
// runs: received over the past year; agent version changes every 28 days (13 versions)
await c.query(`INSERT INTO eval_runs (project_id, suite, run_key, body_sha256, git_sha, agent_id, agent_version, received_at, cases, passed, score_means, verdict, verdict_detail)
  SELECT 'p' || p, 'suite-' || s, 'k-' || p || '-' || s || '-' || n, md5(p || '/' || s || '/' || n) || md5('x' || n), md5(n::text) || 'abcd1234',
    'writer', (1 + ((${DAYS * PER_DAY} - n) / (28 * ${PER_DAY})))::text, now() - make_interval(secs => (n * 86400.0 / ${PER_DAY})),
    ${CASES}, ${CASES} - (n % 7), jsonb_build_object('exact', 0.9), CASE WHEN n % 11 = 0 THEN 'fail' ELSE 'pass' END, '{}'::jsonb
  FROM generate_series(1, ${P}) p, generate_series(1, ${S}) s, generate_series(0, ${DAYS * PER_DAY - 1}) n`);
out(`seed runs: ${(Date.now() - t) / 1000} s`); t = Date.now();
await c.query(`INSERT INTO eval_results (project_id, run_id, case_id, pass, scores, trace_id)
  SELECT r.project_id, r.id, 'case-' || i, (i % 17) <> 0, jsonb_build_object('exact', CASE WHEN i % 17 = 0 THEN 0 ELSE 1 END), md5(r.id::text || i)
  FROM eval_runs r, generate_series(1, ${CASES}) i`);
out(`seed results: ${(Date.now() - t) / 1000} s`); t = Date.now();
await c.query(`INSERT INTO eval_case_details (project_id, run_id, case_id, metric, detail, received_at)
  SELECT x.project_id, x.run_id, x.case_id, 'validator ground-truth', repeat('detail text ', 20), r.received_at
  FROM eval_results x JOIN eval_runs r ON r.project_id = x.project_id AND r.id = x.run_id WHERE NOT x.pass`);
out(`seed details (every failing case, a year): ${(Date.now() - t) / 1000} s`);
await c.query('VACUUM ANALYZE');

out('\nsizes (table + indexes + toast):');
let total = 0;
for (const tb of ['eval_suites', 'eval_runs', 'eval_results', 'eval_case_details']) {
  const r = (await c.query(`SELECT pg_total_relation_size($1) b, (SELECT count(*) FROM ${tb}) n`, [tb])).rows[0];
  total += Number(r.b);
  out(`  ${tb}: ${r.n} rows, ${(r.b / 1048576).toFixed(1)} MiB (${(r.b / Math.max(1, r.n)).toFixed(0)} B/row)`);
}
out(`  total ${(total / 1048576).toFixed(1)} MiB per year at this envelope`);

const pid = 'p3', suite = 'suite-2';
const runOld = (await c.query(`SELECT id FROM eval_runs WHERE project_id = $1 AND suite = $2 ORDER BY received_at ASC LIMIT 1`, [pid, suite])).rows[0].id;
const runNew = (await c.query(`SELECT id FROM eval_runs WHERE project_id = $1 AND suite = $2 ORDER BY received_at DESC LIMIT 1`, [pid, suite])).rows[0].id;
const Q = {
  'Q1 trend: a suite, a year, newest first': [`SELECT id, received_at, cases, passed, verdict, agent_version, git_sha FROM eval_runs WHERE project_id = $1 AND suite = $2 AND received_at > now() - interval '365 days' ORDER BY received_at DESC, id DESC LIMIT 1500`, [pid, suite]],
  'Q2 compare versions of one agent in a suite (a year)': [`SELECT agent_version, count(*) runs, sum(passed)::float8 / nullif(sum(cases), 0) rate, max(received_at) last FROM eval_runs WHERE project_id = $1 AND suite = $2 AND agent_id = 'writer' GROUP BY agent_version`, [pid, suite]],
  'Q3a baseline: newest run on the newest version': [`SELECT id, cases, passed FROM eval_runs WHERE project_id = $1 AND suite = $2 AND agent_id = 'writer' AND agent_version = '13' ORDER BY received_at DESC LIMIT 1`, [pid, suite]],
  'Q3b baseline: newest run on the oldest version (a year back)': [`SELECT id, cases, passed FROM eval_runs WHERE project_id = $1 AND suite = $2 AND agent_id = 'writer' AND agent_version = '1' ORDER BY received_at DESC LIMIT 1`, [pid, suite]],
  'Q3c baseline: absent version': [`SELECT id, cases, passed FROM eval_runs WHERE project_id = $1 AND suite = $2 AND agent_id = 'writer' AND agent_version = '99' ORDER BY received_at DESC LIMIT 1`, [pid, suite]],
  'Q4 baseline cases that passed': [`SELECT case_id FROM eval_results WHERE project_id = $1 AND run_id = $2 AND pass`, [pid, runNew]],
  'Q5 one case over the last 30 runs': [`SELECT r.received_at, x.pass, x.scores FROM (SELECT id, received_at FROM eval_runs WHERE project_id = $1 AND suite = $2 ORDER BY received_at DESC, id DESC LIMIT 30) r LEFT JOIN eval_results x ON x.project_id = $1 AND x.run_id = r.id AND x.case_id = 'case-17'`, [pid, suite]],
  'Q6 suites list with each last run': [`SELECT s.suite, r.received_at, r.verdict, r.cases, r.passed FROM eval_suites s LEFT JOIN LATERAL (SELECT received_at, verdict, cases, passed FROM eval_runs WHERE project_id = s.project_id AND suite = s.suite ORDER BY received_at DESC, id DESC LIMIT 1) r ON true WHERE s.project_id = $1`, [pid]],
  'Q7 run page: failing cases first, page of 100 (oldest run)': [`SELECT x.case_id, x.pass, x.scores, x.trace_id, d.detail FROM eval_results x LEFT JOIN eval_case_details d USING (project_id, run_id, case_id) WHERE x.project_id = $1 AND x.run_id = $2 ORDER BY x.pass, x.case_id LIMIT 100`, [pid, runOld]],
  'Q8 trace link: spans of one case trace (released index)': [`SELECT span_id FROM spans WHERE project_id = $1 AND trace_id = $2`, [pid, 'ab'.repeat(16)]],
};
out('\nqueries (p50 of 20 warm runs; plan summary of one EXPLAIN ANALYZE BUFFERS):');
for (const [name, [sql, args]] of Object.entries(Q)) {
  for (let i = 0; i < 3; i++) await c.query(sql, args);
  const ts = [];
  for (let i = 0; i < 20; i++) { const a = process.hrtime.bigint(); await c.query(sql, args); ts.push(Number(process.hrtime.bigint() - a) / 1e6); }
  ts.sort((a, b) => a - b);
  const plan = (await c.query(`EXPLAIN (ANALYZE, BUFFERS) ${sql}`, args)).rows.map((r) => r['QUERY PLAN']);
  const nodes = plan.filter((l) => /Scan|Sort|Aggregate|Nested|Limit/.test(l)).map((l) => l.trim().replace(/\s+\(cost=.*?\)/, '').replace(/\(actual time=[^ ]+ /, '(').slice(0, 110));
  const buf = plan.find((l) => /Buffers:/.test(l))?.trim() ?? '';
  out(`  ${name}: p50 ${ts[10].toFixed(2)} ms, max ${ts[19].toFixed(2)} ms | ${buf}`);
  for (const n of nodes.slice(0, 4)) out(`      ${n}`);
}

out('\nretention: delete details older than 30 days, batches of 5,000 (the released ctid pattern)');
t = Date.now(); let n = 0, k;
do {
  k = (await c.query(`DELETE FROM eval_case_details WHERE ctid = ANY (ARRAY(SELECT d.ctid FROM eval_case_details d JOIN projects p ON p.id = d.project_id WHERE d.received_at < now() - interval '30 days' LIMIT 5000))`)).rowCount;
  n += k;
} while (k > 0);
out(`  deleted ${n} rows in ${((Date.now() - t) / 1000).toFixed(1)} s`);

out(`\nproject delete under statement_timeout = 10s (one project: ${S * PER_DAY * DAYS} runs, ${S * PER_DAY * DAYS * CASES} results)`);
await c.query(`SET statement_timeout = '10s'`);
t = Date.now();
try { await c.query(`DELETE FROM projects WHERE id = 'p7'`); out(`  DELETE FROM projects: ok in ${((Date.now() - t) / 1000).toFixed(2)} s`); } catch (e) { out(`  DELETE FROM projects: ${e.code} after ${((Date.now() - t) / 1000).toFixed(2)} s (${e.message})`); }
t = Date.now();
await c.query(`SET statement_timeout = 0`);
try { await c.query(`DELETE FROM projects WHERE id = 'p8'`); out(`  same size, no timeout: ${((Date.now() - t) / 1000).toFixed(2)} s`); } catch (e) { out(`  no-timeout delete: ${e.code}`); }
out(`database ${db} left for the owner's cleanup (no DROP in a child turn)`);
await c.end(); await admin.end();
