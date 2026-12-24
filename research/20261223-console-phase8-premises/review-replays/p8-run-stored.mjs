// p8 — D12's `runStored` mark on a run page of 100 cases: ONE grouped primary-key read on the released `spans` table
// (`span_id = ANY($ids) AND kind = 'run'`) vs one query per case (the V12-class break), at 3 M spans (10 projects;
// run spans 1 in 5). Half the ids exist, half do not (deleted by retention). Real schema 0001–0008 + draft r2.
// Once, Node 24.24 (seed size); the query part replays on 24.12 with REUSE=<db>.
import { createRequire } from 'node:module';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
const REPO = fileURLToPath(new URL('../../../', import.meta.url));
const pg = createRequire(join(REPO, 'console/server/package.json'))('pg');
const out = (...a) => console.log(...a);
out(`node ${process.version}`);
const admin = new pg.Client({ connectionString: process.env.STEWARD_TEST_PG }); await admin.connect();
const db = process.env.REUSE ?? `rv8_p8_${Date.now().toString(36)}`;
if (!process.env.REUSE) await admin.query(`CREATE DATABASE ${db} OWNER p8_owner`);
const u = new URL(process.env.STEWARD_TEST_PG); u.username = 'p8_owner'; u.pathname = '/' + db;
const c = new pg.Client({ connectionString: u.toString() }); await c.connect();
const N = 3_000_000;
if (!process.env.REUSE) {
  const MIG = join(REPO, 'console/server/migrations');
  for (const f of readdirSync(MIG).filter((f) => /^\d{4}_.*\.sql$/.test(f)).sort()) await c.query(readFileSync(join(MIG, f), 'utf8'));
  await c.query(readFileSync(new URL('./draft-0009-r2.sql', import.meta.url), 'utf8'));
  await c.query(`INSERT INTO projects (id, name) SELECT 'p' || g, 'p' || g FROM generate_series(1, 10) g`);
  const t = Date.now();
  await c.query(`INSERT INTO spans (project_id, span_id, trace_id, run_id, kind, name, status, started_at, received_at)
    SELECT 'p' || (1 + g % 10), lpad(to_hex(g), 16, '0'), md5((g / 5)::text), lpad(to_hex(g - g % 5), 16, '0'),
      CASE WHEN g % 5 = 0 THEN 'run' ELSE 'model' END, 'x', 'ok', now() - make_interval(secs => g), now() - make_interval(secs => g)
    FROM generate_series(1, ${N}) g`);
  await c.query('VACUUM ANALYZE spans');
  out(`seeded ${N} spans in ${((Date.now() - t) / 1000).toFixed(1)} s (database ${db})`);
} else out(`reusing ${db}`);
out(`spans rows: ${(await c.query('SELECT count(*) n FROM spans')).rows[0].n}, size ${((await c.query(`SELECT pg_total_relation_size('spans') b`)).rows[0].b / 1048576).toFixed(0)} MiB`);
// p3's run spans are g = 3, 13, 23 … with g % 5 = 0 → g = 10k + 3? (1 + g % 10 = 3 → g % 10 = 2); run spans need g % 5 = 0 → none.
// so pick project p1 (g % 10 = 0: every g is a run span) — 50 present ids, 50 absent ones
const present = Array.from({ length: 50 }, (_, i) => (i + 1) * 20_000).map((g) => g.toString(16).padStart(16, '0'));
const absent = Array.from({ length: 50 }, (_, i) => (9_000_000 + i * 10).toString(16).padStart(16, '0'));
const ids = [...present, ...absent];
const grouped = async () => (await c.query(`SELECT span_id FROM spans WHERE project_id = $1 AND span_id = ANY($2::text[]) AND kind = 'run'`, ['p1', ids])).rows.length;
const perRow = async () => { let n = 0; for (const id of ids) n += (await c.query(`SELECT 1 FROM spans WHERE project_id = $1 AND span_id = $2 AND kind = 'run'`, ['p1', id])).rows.length; return n; };
for (const [label, fn] of [['grouped (planned)', grouped], ['one query per case (break)', perRow]]) {
  await fn(); await fn();
  const ts = []; let n = 0;
  for (let i = 0; i < 20; i++) { const a = process.hrtime.bigint(); n = await fn(); ts.push(Number(process.hrtime.bigint() - a) / 1e6); }
  ts.sort((x, y) => x - y);
  out(`  ${label}: found ${n} of 100, p50 ${ts[10].toFixed(2)} ms, max ${ts[19].toFixed(2)} ms`);
}
const plan = (await c.query(`EXPLAIN (ANALYZE, BUFFERS) SELECT span_id FROM spans WHERE project_id = $1 AND span_id = ANY($2::text[]) AND kind = 'run'`, ['p1', ids])).rows.map((r) => r['QUERY PLAN'].trim());
for (const l of plan.filter((l) => /Scan|Buffers|Execution/.test(l))) out(`    ${l.replace(/\(cost=[^)]*\)\s*/, '').slice(0, 140)}`);
out(`database ${db} left for the owner's cleanup`);
await c.end(); await admin.end();
