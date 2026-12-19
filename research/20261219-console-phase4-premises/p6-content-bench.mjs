// Phase-4 planning probe P6: the planned `content` table on PostgreSQL 17 at the owner's volume (model of the seam).
// Seeds 30 days of content (100 runs/day in total over 10 projects, ~60 items per run, sizes 0.5-64 KiB of
// incompressible hex), then times the reads and writes phase 4 plans. Run:
//   node p6-content-bench.mjs <repo> <pg url> <scale>
import { createRequire } from 'node:module';
const [repo, url, scaleArg] = process.argv.slice(2);
const require = createRequire(`${repo}/console/server/package.json`);
const pg = require('pg');
const scale = Number(scaleArg ?? 1);
const c = new pg.Client({ connectionString: url });
await c.connect();
const out = [];
const log = (s) => { out.push(s); console.log(s); };
const t = async (f) => { const t0 = performance.now(); const r = await f(); return [performance.now() - t0, r]; };
const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };

await c.query(`DROP TABLE IF EXISTS content, projects, pool CASCADE`);
await c.query(`CREATE TABLE projects (id text PRIMARY KEY, retention_content_days integer NOT NULL DEFAULT 30 CHECK (retention_content_days BETWEEN 1 AND 36500))`);
await c.query(`CREATE TABLE content (
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE, span_id text NOT NULL, kind text NOT NULL, seq integer NOT NULL,
  trace_id text NOT NULL, run_id text NOT NULL, session_id text, role text, text text NOT NULL,
  bytes integer NOT NULL, truncated boolean NOT NULL, redactions integer NOT NULL DEFAULT 0,
  ts timestamptz NOT NULL, received_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, span_id, kind, seq))`);
await c.query(`CREATE INDEX content_run ON content (project_id, run_id)`);
await c.query(`CREATE INDEX content_session ON content (project_id, session_id)`);
await c.query(`CREATE INDEX content_received ON content (project_id, received_at)`);
await c.query(`INSERT INTO projects SELECT 'bench-0' || g FROM generate_series(0, 9) g`);
// a pool of 64 random 64 KiB hex strings; rows take slices (no repeats inside a row: realistic TOAST size)
await c.query(`CREATE TABLE pool AS SELECT k, (SELECT string_agg(md5(random()::text || k || g), '') FROM generate_series(1, 2048) g) AS t FROM generate_series(0, 63) k`);
const runs = 3000 * scale;
const [seedMs] = await t(() => c.query(`
  WITH r AS (SELECT g AS run, 'bench-0' || (g % 10) AS p, now() - make_interval(secs => (g::float8 / $1) * 31 * 86400) AS at FROM generate_series(1, $1) g),
  items AS (
    SELECT r.p, r.run, r.at, i,
      CASE WHEN i <= 32 THEN 'm' || (i - 1) / 4 ELSE 't' || (i - 33) / 2 END AS span,
      CASE WHEN i <= 32 THEN (CASE WHEN (i - 1) % 4 = 3 THEN 'model.output' ELSE 'model.input' END) ELSE (CASE WHEN (i - 33) % 2 = 0 THEN 'tool.args' ELSE 'tool.result' END) END AS kind,
      CASE WHEN i <= 32 THEN i ELSE 0 END AS seq,
      (abs(hashint4(r.run * 100 + i)) % 1000) AS h
    FROM r, generate_series(1, 60) i)
  INSERT INTO content (project_id, span_id, kind, seq, trace_id, run_id, session_id, role, text, bytes, truncated, ts, received_at)
  SELECT p, lpad(to_hex(run), 10, '0') || lpad(span, 6, '0'), kind, seq, md5(run::text), lpad(to_hex(run), 16, '0'), 'sess_' || (run / 10),
    CASE WHEN kind LIKE 'model.%' THEN 'user' END,
    substr((SELECT t FROM pool WHERE k = h % 64), 1 + (h * 37) % 1000, CASE WHEN h < 700 THEN 512 + h * 2 WHEN h < 950 THEN 2048 + (h - 700) * 56 ELSE 32768 + (h - 950) * 655 END),
    0, false, at, at
  FROM items`, [runs]));
await c.query('ANALYZE content');
const size = (await c.query(`SELECT count(*)::int n, pg_size_pretty(pg_total_relation_size('content')) total, pg_size_pretty(pg_relation_size('content')) heap, pg_size_pretty(pg_total_relation_size('content') - pg_relation_size('content') - pg_indexes_size('content')) toast_etc, pg_size_pretty(pg_indexes_size('content')) idx, round(avg(octet_length(text))) avg_bytes FROM content`)).rows[0];
log(`seed: ${runs} runs over 31 days -> ${size.n} items (avg ${size.avg_bytes} B) in ${(seedMs / 1000).toFixed(1)} s; table ${size.total} (heap ${size.heap}, toast ${size.toast_etc}, indexes ${size.idx})`);

const spans = (await c.query(`SELECT project_id, span_id FROM content TABLESAMPLE SYSTEM (1) LIMIT 200`)).rows;
const big = (await c.query(`SELECT project_id, span_id FROM content GROUP BY 1, 2 ORDER BY sum(octet_length(text)) DESC LIMIT 1`)).rows[0];
const lat = (a) => `p50 ${pct(a, 0.5).toFixed(2)} / p95 ${pct(a, 0.95).toFixed(2)} / max ${Math.max(...a).toFixed(2)} ms`;
const q1 = [];
for (const s of [...spans, big, big, big]) { const [ms] = await t(() => c.query(`SELECT kind, seq, role, text, bytes, truncated FROM content WHERE project_id = $1 AND span_id = $2 ORDER BY kind, seq`, [s.project_id, s.span_id])); q1.push(ms); }
log(`Q1 one span's content (200 random spans + the largest x3): ${lat(q1)}`);
const q2 = []; const q3 = []; const q4 = [];
for (let i = 0; i < 100; i++) {
  const run = 1 + Math.floor(Math.random() * runs);
  const p = `bench-0${run % 10}`;
  const ids = [run, run + 10, run + 20].map((x) => x.toString(16).padStart(16, '0'));
  const [a] = await t(() => c.query(`SELECT count(*)::int n, coalesce(sum(octet_length(text)), 0)::bigint b FROM content WHERE project_id = $1 AND run_id = ANY($2::text[])`, [p, ids])); q2.push(a);
  const [b] = await t(() => c.query(`SELECT count(*)::int n, coalesce(sum(octet_length(text)), 0)::bigint b FROM content WHERE project_id = $1 AND session_id = $2`, [p, `sess_${Math.floor(run / 10)}`])); q3.push(b);
  await c.query('BEGIN');
  const [d] = await t(() => c.query(`DELETE FROM content WHERE project_id = $1 AND run_id = ANY($2::text[])`, [p, ids])); q4.push(d);
  await c.query('ROLLBACK');
}
log(`Q2 run-subtree delete preview (3 run ids): ${lat(q2)}`);
log(`Q3 session delete preview: ${lat(q3)}`);
log(`Q4 delete a run subtree's content (rolled back): ${lat(q4)}`);
await c.query('BEGIN');
const [rms, rr] = await t(() => c.query(`DELETE FROM content WHERE ctid = ANY (ARRAY(SELECT c.ctid FROM content c JOIN projects p ON p.id = c.project_id WHERE c.received_at < $1::timestamptz - make_interval(days => p.retention_content_days) LIMIT 5000))`, [new Date()]));
await c.query('ROLLBACK');
log(`Q5 retention batch (5,000-row limit, rows past 30 days): ${rr.rowCount} rows in ${rms.toFixed(1)} ms`);
// Q6 ingest: 200 items of ~2.5 KiB (~512 KiB), sorted by key, one unnest statement; then the same batch again
const pool0 = (await c.query(`SELECT t FROM pool WHERE k = 1`)).rows[0].t;
const q6 = []; const q6r = []; let ins = 0; let reins = 0;
for (let b = 0; b < 30; b++) {
  const rows = Array.from({ length: 200 }, (_, i) => ({ span: `ff${String(b).padStart(4, '0')}${String(i).padStart(10, '0')}`, kind: i % 2 ? 'tool.result' : 'tool.args', seq: 0, text: pool0.slice(i * 100, i * 100 + 2600) }))
    .sort((x, y) => (x.span + x.kind < y.span + y.kind ? -1 : 1));
  const q = () => c.query(`INSERT INTO content (project_id, span_id, kind, seq, trace_id, run_id, session_id, role, text, bytes, truncated, ts)
    SELECT 'bench-01', s, k, q, 'tr', 'run', NULL, NULL, tx, octet_length(tx), false, now() FROM unnest($1::text[], $2::text[], $3::int[], $4::text[]) AS x (s, k, q, tx)
    ON CONFLICT (project_id, span_id, kind, seq) DO NOTHING RETURNING (xmax = 0) AS inserted`, [rows.map((r) => r.span), rows.map((r) => r.kind), rows.map((r) => r.seq), rows.map((r) => r.text)]);
  const [a, r1] = await t(q); q6.push(a); ins += r1.rows.length;
  const [bb, r2] = await t(q); q6r.push(bb); reins += r2.rows.length;
}
log(`Q6 ingest 200 content items (~512 KiB) per statement x30: ${lat(q6)}; rows inserted ${ins}`);
log(`Q6r replay of the same batches: ${lat(q6r)}; rows inserted ${reins}`);
const plan = (await c.query(`EXPLAIN SELECT text FROM content WHERE project_id = $1 AND span_id = $2`, [big.project_id, big.span_id])).rows.map((r) => r['QUERY PLAN']).join(' | ');
log(`plan Q1: ${plan}`);
await c.end();
