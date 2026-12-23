// p7 — project delete of one project's year of eval data (p2's database: 7,300 runs, 1.46 M case rows per project),
// under the pool's statement_timeout = 10s per statement. Variants: C = FKs kept, children deleted first in ctid
// batches, then the cascading DELETE FROM projects; B = FKs on eval_results/eval_case_details dropped (draft r2),
// same batches. RUN ONCE, Node 24.24 only (reuses p2's database, name in DB env).
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
const REPO = fileURLToPath(new URL('../../../', import.meta.url));
const pg = createRequire(join(REPO, 'console/server/package.json'))('pg');
const out = (...a) => console.log(...a);
const u = new URL(process.env.STEWARD_TEST_PG); u.username = 'p8_owner'; u.pathname = '/' + process.env.DB;
const c = new pg.Client({ connectionString: u.toString() }); await c.connect();
out(`node ${process.version}; database ${process.env.DB}`);
await c.query(`SET statement_timeout = '10s'`);
const BATCH = Number(process.env.BATCH ?? 50000);
async function batched(table, pid) {
  let n = 0, max = 0, k; const t0 = Date.now();
  do {
    const a = Date.now();
    k = (await c.query(`DELETE FROM ${table} WHERE ctid = ANY (ARRAY(SELECT ctid FROM ${table} WHERE project_id = $1 LIMIT ${BATCH}))`, [pid])).rowCount;
    max = Math.max(max, Date.now() - a); n += k;
  } while (k > 0);
  return `${table}: ${n} rows, total ${((Date.now() - t0) / 1000).toFixed(2)} s, slowest batch ${(max / 1000).toFixed(2)} s`;
}
async function variant(label, pid) {
  const t0 = Date.now();
  await c.query('BEGIN');
  try {
    out(`  ${await batched('eval_case_details', pid)}`);
    out(`  ${await batched('eval_results', pid)}`);
    const a = Date.now();
    await c.query('DELETE FROM projects WHERE id = $1', [pid]);
    out(`  DELETE FROM projects (cascade: runs, suites): ${((Date.now() - a) / 1000).toFixed(2)} s`);
    await c.query('COMMIT');
    out(`  ${label}: total ${((Date.now() - t0) / 1000).toFixed(2)} s in one transaction, every statement under 10 s`);
  } catch (e) { await c.query('ROLLBACK'); out(`  ${label}: ${e.code} ${e.message} after ${((Date.now() - t0) / 1000).toFixed(2)} s`); }
}
out(`batch ${BATCH} rows`);
out('\nC: FKs kept (draft r1), project p7');
await variant('C', 'p7');
out('\nB: FKs from eval_results / eval_case_details dropped (draft r2), project p9');
await c.query('ALTER TABLE eval_case_details DROP CONSTRAINT IF EXISTS eval_case_details_project_id_run_id_case_id_fkey');
await c.query('ALTER TABLE eval_results DROP CONSTRAINT IF EXISTS eval_results_project_id_run_id_fkey');
out(`  constraints left on eval_results/eval_case_details: ${(await c.query(`SELECT string_agg(conname, ', ') s FROM pg_constraint WHERE conrelid IN ('eval_results'::regclass, 'eval_case_details'::regclass) AND contype = 'f'`)).rows[0].s ?? 'no FK'}`);
await variant('B', 'p9');
await c.end();
