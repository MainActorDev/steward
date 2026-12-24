// rv-p14 (reviewer): r3's default runs-list filter "hide eval: sessions" (D24, S9) on the released spans_runs index,
// with eval case runs outnumbering production runs (the envelope's 40,000 case runs a day vs ~100 production runs).
// Reduced scale: DAYS days. Page 1 (limit 50) with the filter, the "N eval runs hidden" count, and the worst case: a
// project whose production runs are all older than its eval runs. Node 24.24, once. Database prefix rv8_.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const REPO = fileURLToPath(new URL('../../../', import.meta.url));
const require = createRequire(join(REPO, 'console/server/package.json'));
const pg = require('pg');
const out = (...a) => console.log(...a);
const DAYS = Number(process.env.DAYS ?? 10), EVAL_PER_DAY = 40000, PROD_PER_DAY = 100;
out(`node ${process.version}; ${DAYS} days × (${EVAL_PER_DAY} eval case runs + ${PROD_PER_DAY} production runs) per project`);
const admin = new pg.Client({ connectionString: process.env.STEWARD_TEST_PG }); await admin.connect();
const db = `rv8_p14_${Date.now().toString(36)}`;
await admin.query(`CREATE DATABASE ${db} OWNER p8_owner`);
const u = new URL(process.env.STEWARD_TEST_PG); u.username = 'p8_owner'; u.pathname = '/' + db;
const c = new pg.Client({ connectionString: u.toString() }); await c.connect();
const MIG = join(REPO, 'console/server/migrations');
for (const f of readdirSync(MIG).filter((f) => /^\d{4}_.*\.sql$/.test(f)).sort()) await c.query(readFileSync(join(MIG, f), 'utf8'));
await c.query(`INSERT INTO projects (id, name) VALUES ('mixed', 'mixed'), ('late', 'late')`);
let t = Date.now();
const N = DAYS * EVAL_PER_DAY, M = DAYS * PROD_PER_DAY;
// mixed: eval and prod runs interleaved over DAYS; late: prod runs all older than the eval runs (prod quiet, CI busy)
await c.query(`INSERT INTO spans (project_id, span_id, trace_id, run_id, session_id, kind, name, status, started_at, ended_at)
  SELECT p, md5(p || 'e' || g), md5('t' || p || g), md5(p || 'e' || g), 'eval:' || (g / 200), 'run', 'eval smoke/c', 'ok',
    now() - make_interval(secs => g * ${DAYS} * 86400.0 / ${N}), now() - make_interval(secs => g * ${DAYS} * 86400.0 / ${N}) + interval '1 s'
  FROM unnest(ARRAY['mixed', 'late']) p, generate_series(1, ${N}) g`);
await c.query(`INSERT INTO spans (project_id, span_id, trace_id, run_id, session_id, kind, name, status, started_at, ended_at)
  SELECT 'mixed', md5('mp' || g), md5('mt' || g), md5('mp' || g), NULL, 'run', 'prod', 'ok',
    now() - make_interval(secs => g * ${DAYS} * 86400.0 / ${M}), now() - make_interval(secs => g * ${DAYS} * 86400.0 / ${M}) + interval '1 s'
  FROM generate_series(1, ${M}) g`);
await c.query(`INSERT INTO spans (project_id, span_id, trace_id, run_id, session_id, kind, name, status, started_at, ended_at)
  SELECT 'late', md5('lp' || g), md5('lt' || g), md5('lp' || g), NULL, 'run', 'prod', 'ok',
    now() - interval '${DAYS + 1} days' - make_interval(secs => g * 60), now() - interval '${DAYS + 1} days' - make_interval(secs => g * 60) + interval '1 s'
  FROM generate_series(1, ${M}) g`);
await c.query('VACUUM ANALYZE spans');
out(`seeded ${(2 * N + 2 * M)} run spans in ${((Date.now() - t) / 1000).toFixed(1)} s; spans ${(await c.query(`SELECT pg_size_pretty(pg_total_relation_size('spans')) s`)).rows[0].s}`);
const HIDE = `(s.session_id IS NULL OR s.session_id NOT LIKE 'eval:%')`;
async function time(label, sql, params) {
  const xs = [];
  for (let i = 0; i < 5; i++) { const a = performance.now(); await c.query(sql, params); xs.push(performance.now() - a); }
  xs.sort((a, b) => a - b);
  const plan = (await c.query(`EXPLAIN (ANALYZE, BUFFERS) ${sql}`, params)).rows.map((r) => r['QUERY PLAN'].trim());
  out(`  ${label}: p50 ${xs[2].toFixed(1)} ms, max ${xs[4].toFixed(1)} ms | ${plan.find((l) => /Rows Removed by Filter/.test(l)) ?? ''} | ${plan.find((l) => /Buffers/.test(l)) ?? ''}`);
}
const PAGE = `SELECT s.span_id FROM spans s WHERE s.project_id = $1 AND s.kind = 'run' AND s.parent_span_id IS NULL`;
for (const p of ['mixed', 'late']) {
  out(`\nproject ${p}:`);
  await time('page 1, released (no filter)', `${PAGE} ORDER BY s.started_at DESC, s.span_id ASC LIMIT 51`, [p]);
  await time('page 1, r3 default (eval hidden)', `${PAGE} AND ${HIDE} ORDER BY s.started_at DESC, s.span_id ASC LIMIT 51`, [p]);
  await time('"N eval runs hidden" count (all time)', `SELECT count(*) FROM spans s WHERE s.project_id = $1 AND s.kind = 'run' AND s.parent_span_id IS NULL AND NOT ${HIDE}`, [p]);
}
out(`database ${db} left for the owner's cleanup`);
await c.end(); await admin.end();
