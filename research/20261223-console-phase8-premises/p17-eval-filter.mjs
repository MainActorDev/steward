// p17 — review W17 on the author's 3 M-span database (p8's, 1,075 MiB; more spans than a year at the owner's ~100
// runs a day). Project p1 holds 300,000 run spans; the newest 290,000 are turned into eval case runs
// (session 'eval:<k>'), the oldest 10,000 stay production: the reviewer's "late" worst case (CI busy, production
// quiet), at ~29 days of the envelope's 10,000 case runs a day. Compares, for the default "eval runs hidden" page 1
// (50 rows) and the hidden count:
//   (r3) filter on the walk of the released spans_runs index;
//   (b)  the reviewer's bounded walk (5,000 index rows, then a continue cursor) + capped count;
//   (a1) an `is_eval` column set at ingest + partial index WHERE kind = 'run' AND NOT is_eval;
//   (a2) a partial index on the session predicate itself (no column, no ingest change).
// Also the migration cost of (a1)/(a2): ADD COLUMN, index build inside one transaction (the released migrator's
// rule: no CONCURRENTLY), and whether a concurrent ingest INSERT waits during the build. ONCE, Node 24.24.
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
const REPO = fileURLToPath(new URL('../../', import.meta.url));
const pg = createRequire(join(REPO, 'console/server/package.json'))('pg');
const out = (...a) => console.log(...a);
const u = new URL(process.env.STEWARD_TEST_PG); u.username = 'p8_owner'; u.pathname = '/' + process.env.DB;
const c = new pg.Client({ connectionString: u.toString() }); await c.connect();
const c2 = new pg.Client({ connectionString: u.toString() }); await c2.connect();
out(`node ${process.version}; database ${process.env.DB}; spans ${(await c.query('SELECT count(*) n FROM spans')).rows[0].n}`);
const ms = async (sql, args = [], n = 20) => { for (let i = 0; i < 3; i++) await c.query(sql, args); const ts = []; let r; for (let i = 0; i < n; i++) { const a = process.hrtime.bigint(); r = await c.query(sql, args); ts.push(Number(process.hrtime.bigint() - a) / 1e6); } ts.sort((x, y) => x - y); return { p50: ts[Math.floor(n / 2)], max: ts[n - 1], rows: r.rows }; };
const plan = async (sql, args) => { const p = (await c.query(`EXPLAIN (ANALYZE, BUFFERS) ${sql}`, args)).rows.map((r) => r['QUERY PLAN'].trim()); return `${p.find((l) => /Index|Seq/.test(l))?.replace(/\(cost=[^)]*\)\s*/, '').replace(/\(actual time=[^)]*\)/, '').slice(0, 70)} | ${p.find((l) => /Rows Removed/.test(l)) ?? 'no rows removed'} | ${p.find((l) => /Buffers/.test(l))}`; };

const evalRuns = Number((await c.query(`SELECT count(*) n FROM spans WHERE project_id = 'p1' AND kind = 'run' AND session_id LIKE 'eval:%'`)).rows[0].n);
if (evalRuns === 0) {
  const t = Date.now();
  await c.query(`UPDATE spans SET session_id = 'eval:' || (ctid::text) WHERE project_id = 'p1' AND kind = 'run' AND span_id IN (SELECT span_id FROM spans WHERE project_id = 'p1' AND kind = 'run' ORDER BY started_at DESC LIMIT 290000)`);
  await c.query('VACUUM ANALYZE spans');
  out(`marked 290,000 newest p1 run spans as eval sessions in ${((Date.now() - t) / 1000).toFixed(1)} s`);
}
out(`p1 run spans: ${(await c.query(`SELECT count(*) FILTER (WHERE session_id LIKE 'eval:%') e, count(*) FILTER (WHERE session_id IS NULL OR session_id NOT LIKE 'eval:%') p FROM spans WHERE project_id = 'p1' AND kind = 'run'`)).rows.map((r) => `${r.e} eval, ${r.p} production`)[0]}`);

const PRED = `(s.session_id IS NULL OR s.session_id NOT LIKE 'eval:%')`;
const released = `SELECT s.span_id, s.started_at FROM spans s WHERE s.project_id = $1 AND s.kind = 'run' ORDER BY s.started_at DESC, s.span_id DESC LIMIT 51`;
const r3 = `SELECT s.span_id, s.started_at FROM spans s WHERE s.project_id = $1 AND s.kind = 'run' AND ${PRED} ORDER BY s.started_at DESC, s.span_id DESC LIMIT 51`;
const bounded = `SELECT w.span_id, w.started_at, w.session_id FROM (SELECT s.span_id, s.started_at, s.session_id FROM spans s WHERE s.project_id = $1 AND s.kind = 'run' ORDER BY s.started_at DESC, s.span_id DESC LIMIT 5000) w WHERE (w.session_id IS NULL OR w.session_id NOT LIKE 'eval:%') LIMIT 51`;
const countFull = `SELECT count(*) n FROM spans s WHERE s.project_id = $1 AND s.kind = 'run' AND s.session_id LIKE 'eval:%'`;
const countCapped = `SELECT count(*) n FROM (SELECT 1 FROM spans s WHERE s.project_id = $1 AND s.kind = 'run' AND s.session_id LIKE 'eval:%' LIMIT 1001) x`;
out('\nwithout new indexes:');
for (const [l, q] of [['released page 1 (no filter)', released], ['(r3) filtered walk, page 1', r3], ['(b) bounded walk 5,000 rows, page 1', bounded], ['hidden count, full', countFull], ['(b) hidden count, capped at 1,001', countCapped]]) {
  const m = await ms(q, ['p1'], q === countFull ? 5 : 20);
  out(`  ${l}: ${m.rows.length === 1 && 'n' in m.rows[0] ? `n=${m.rows[0].n}` : `${m.rows.length} rows`}, p50 ${m.p50.toFixed(2)} ms, max ${m.max.toFixed(2)} ms | ${await plan(q, ['p1'])}`);
}

out('\nmigration cost, inside one transaction as the released migrator runs it:');
for (const [label, ddl, idx] of [
  ['(a1) ADD COLUMN is_eval boolean NOT NULL DEFAULT false', `ALTER TABLE spans ADD COLUMN IF NOT EXISTS is_eval boolean NOT NULL DEFAULT false`, null],
  ['(a1) partial index WHERE kind = run AND NOT is_eval', `CREATE INDEX spans_runs_prod_a1 ON spans (project_id, started_at DESC, span_id) WHERE kind = 'run' AND NOT is_eval`, 'spans_runs_prod_a1'],
  ['(a2) partial index on the session predicate', `CREATE INDEX spans_runs_prod_a2 ON spans (project_id, started_at DESC, span_id) WHERE kind = 'run' AND (session_id IS NULL OR session_id NOT LIKE 'eval:%')`, 'spans_runs_prod_a2'],
]) {
  if (idx) await c.query(`DROP INDEX IF EXISTS ${idx}`);
  await c.query('BEGIN');
  const a = Date.now(); await c.query(ddl); const took = Date.now() - a;
  // a concurrent ingest insert while the DDL's transaction is open
  await c2.query(`SET lock_timeout = '1s'`);
  const blocked = await c2.query(`INSERT INTO spans (project_id, span_id, trace_id, run_id, kind, name, status, started_at) VALUES ('p2', md5(random()::text)::varchar(16), md5('t'), 'ffffffffffffffff', 'model', 'x', 'ok', now())`).then(() => 'not blocked', (e) => `${e.code} (${e.message})`);
  await c.query('COMMIT');
  out(`  ${label}: ${took} ms; a concurrent ingest INSERT meanwhile → ${blocked}${idx ? `; size ${((await c.query(`SELECT pg_relation_size($1) b`, [idx])).rows[0].b / 1048576).toFixed(1)} MiB` : ''}`);
}
const t = Date.now();
await c.query(`UPDATE spans SET is_eval = true WHERE project_id = 'p1' AND kind = 'run' AND session_id LIKE 'eval:%'`);
await c.query('VACUUM ANALYZE spans');
out(`  (ingest would set is_eval at insert; the probe sets it on the 290,000 rows here in ${((Date.now() - t) / 1000).toFixed(1)} s — not a migration cost)`);

out('\nwith the indexes:');
const a1 = `SELECT s.span_id, s.started_at FROM spans s WHERE s.project_id = $1 AND s.kind = 'run' AND NOT s.is_eval ORDER BY s.started_at DESC, s.span_id DESC LIMIT 51`;
const a2 = r3; // same predicate text: the planner can use spans_runs_prod_a2
await c.query('DROP INDEX spans_runs_prod_a2');
const ma1 = await ms(a1, ['p1']); out(`  (a1) page 1: ${ma1.rows.length} rows, p50 ${ma1.p50.toFixed(2)} ms | ${await plan(a1, ['p1'])}`);
const oldest = ma1.rows[49].started_at;
const rangeCount = `SELECT count(*) n FROM (SELECT 1 FROM spans s WHERE s.project_id = $1 AND s.kind = 'run' AND s.started_at >= $2 AND s.is_eval LIMIT 1001) x`;
const mrc = await ms(rangeCount, ['p1', oldest]); out(`  (a1) hidden count in the page's time range, capped: n=${mrc.rows[0].n}, p50 ${mrc.p50.toFixed(2)} ms | ${await plan(rangeCount, ['p1', oldest])}`);
await c.query('DROP INDEX spans_runs_prod_a1');
await c.query(`CREATE INDEX spans_runs_prod_a2 ON spans (project_id, started_at DESC, span_id) WHERE kind = 'run' AND (session_id IS NULL OR session_id NOT LIKE 'eval:%')`);
await c.query('ANALYZE spans');
const ma2 = await ms(a2, ['p1']); out(`  (a2) page 1: ${ma2.rows.length} rows, p50 ${ma2.p50.toFixed(2)} ms | ${await plan(a2, ['p1'])}`);
const rangeCount2 = `SELECT count(*) n FROM (SELECT 1 FROM spans s WHERE s.project_id = $1 AND s.kind = 'run' AND s.started_at >= $2 AND s.session_id LIKE 'eval:%' LIMIT 1001) x`;
const mrc2 = await ms(rangeCount2, ['p1', oldest]); out(`  (a2) hidden count in the page's time range, capped: n=${mrc2.rows[0].n}, p50 ${mrc2.p50.toFixed(2)} ms`);
const page2 = `SELECT s.span_id FROM spans s WHERE s.project_id = $1 AND s.kind = 'run' AND ${PRED} AND (s.started_at, s.span_id) < ($2, $3) ORDER BY s.started_at DESC, s.span_id DESC LIMIT 51`;
const mp2 = await ms(page2, ['p1', oldest, ma1.rows[49].span_id]); out(`  (a2) page 2 (keyset): ${mp2.rows.length} rows, p50 ${mp2.p50.toFixed(2)} ms`);
await c.query('DROP INDEX spans_runs_prod_a2');
await c.query('ALTER TABLE spans DROP COLUMN is_eval');
out('(probe indexes and column dropped again; the eval session marks stay for replays)');
await c.end(); await c2.end();
