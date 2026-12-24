// p7b — draft r2's shape at p2's scale: the case tables get FK (project_id) → projects ON DELETE CASCADE (NOT VALID,
// so the 14.6 M existing rows are not re-checked; it is enforced and cascades from now on), then one project's year is
// deleted the planned way (case tables in ctid batches, then the project row). Also: the safety net alone (the
// cascade from projects straight into 1.46 M case rows) under statement_timeout 10 s. Once, Node 24.24.
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
const REPO = fileURLToPath(new URL('../../../', import.meta.url));
const pg = createRequire(join(REPO, 'console/server/package.json'))('pg');
const out = (...a) => console.log(...a);
const u = new URL(process.env.STEWARD_TEST_PG); u.username = 'p8_owner'; u.pathname = '/' + process.env.DB;
const c = new pg.Client({ connectionString: u.toString() }); await c.connect();
out(`node ${process.version}; database ${process.env.DB}`);
for (const t of ['eval_results', 'eval_case_details']) {
  await c.query(`ALTER TABLE ${t} ADD CONSTRAINT ${t}_project_fk FOREIGN KEY (project_id) REFERENCES projects ON DELETE CASCADE NOT VALID`);
}
out(`FKs now: ${(await c.query(`SELECT string_agg(conrelid::regclass || ' → ' || confrelid::regclass, ', ' ORDER BY 1) s FROM pg_constraint WHERE conrelid IN ('eval_results'::regclass, 'eval_case_details'::regclass) AND contype = 'f'`)).rows[0].s}`);
await c.query(`SET statement_timeout = '10s'`);
const BATCH = 50000;
async function batched(table, pid) {
  let n = 0, max = 0, k; const t0 = Date.now();
  do { const a = Date.now(); k = (await c.query(`DELETE FROM ${table} WHERE ctid = ANY (ARRAY(SELECT ctid FROM ${table} WHERE project_id = $1 LIMIT ${BATCH}))`, [pid])).rowCount; max = Math.max(max, Date.now() - a); n += k; } while (k > 0);
  return `${table}: ${n} rows, ${((Date.now() - t0) / 1000).toFixed(2)} s, slowest batch ${(max / 1000).toFixed(2)} s`;
}
out('\nplanned order, project p10:');
let t0 = Date.now();
await c.query('BEGIN');
out(`  ${await batched('eval_case_details', 'p10')}`);
out(`  ${await batched('eval_results', 'p10')}`);
let a = Date.now();
await c.query(`DELETE FROM projects WHERE id = 'p10'`);
out(`  DELETE FROM projects (cascade finds the case tables empty): ${((Date.now() - a) / 1000).toFixed(2)} s`);
await c.query('COMMIT');
out(`  total ${((Date.now() - t0) / 1000).toFixed(2)} s`);
out('\nsafety net alone, project p6 (no batched delete first):');
a = Date.now();
try { await c.query(`DELETE FROM projects WHERE id = 'p6'`); out(`  ok in ${((Date.now() - a) / 1000).toFixed(2)} s`); } catch (e) { out(`  ${e.code} after ${((Date.now() - a) / 1000).toFixed(2)} s (${e.message})`); }
await c.end();
