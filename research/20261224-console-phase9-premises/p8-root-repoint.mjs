// p8: D2's root re-point under concurrency, on the released schema (0001-0009), as the table owner (not superuser).
// A child batch inserts a span whose root has not arrived (run_id = 'otlp:<trace>') and commits LATE; meanwhile the
// root's batch inserts the root and re-points the trace's placeholder rows. Does the child stay orphaned? Then: does
// the planned fix (child looks the root up + root re-points + a sweep) leave zero orphans over 200 random interleavings?
// Usage: STEWARD_REPO=<checkout> PGURL=postgres://p9_owner@127.0.0.1:55432/p9_p8 node p8-root-repoint.mjs
import { createRequire } from 'node:module';
const require = createRequire(`${process.env.STEWARD_REPO}/console/server/package.json`);
const { Client } = require('pg');
const url = process.env.PGURL;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const admin = new Client({ connectionString: url }); await admin.connect();
await admin.query(`INSERT INTO projects (id, name) VALUES ('p9r', 'p9 r') ON CONFLICT DO NOTHING`);
const ins = (c, trace, span, parent, run, kind) => c.query(
  `INSERT INTO spans (project_id, span_id, trace_id, parent_span_id, run_id, kind, name, status, started_at, ended_at)
   VALUES ('p9r', $1, $2, $3, $4, $5, 'x', 'ok', now(), now()) ON CONFLICT DO NOTHING`, [span, trace, parent, run, kind]);
const rootOf = async (c, trace) => (await c.query(`SELECT span_id FROM spans WHERE project_id = 'p9r' AND trace_id = $1 AND kind = 'run' AND parent_span_id IS NULL LIMIT 1`, [trace])).rows[0]?.span_id;
const repoint = (c, trace, root) => c.query(`UPDATE spans SET run_id = $2 WHERE project_id = 'p9r' AND trace_id = $1 AND run_id = 'otlp:' || $1`, [trace, root]);
const sweep = (c) => c.query(`UPDATE spans c SET run_id = r.span_id FROM spans r
   WHERE c.project_id = 'p9r' AND c.run_id LIKE 'otlp:%' AND r.project_id = c.project_id AND r.trace_id = c.trace_id
     AND r.kind = 'run' AND r.parent_span_id IS NULL`);
const orphans = async () => Number((await admin.query(`SELECT count(*) FROM spans WHERE project_id = 'p9r' AND run_id LIKE 'otlp:%'`)).rows[0].count);

const lock = (c) => c.query(`SELECT pg_advisory_xact_lock(hashtextextended('otlp:' || 'p9r', 0))`);
async function round(i, planned) {
  const trace = i.toString(16).padStart(32, '0'); const root = (i + 1).toString(16).padStart(16, '0'); const kid = (i + 900000).toString(16).padStart(16, '0');
  const a = new Client({ connectionString: url }); const b = new Client({ connectionString: url }); await a.connect(); await b.connect();
  const childDelay = Math.floor(Math.random() * 6); const rootDelay = Math.floor(Math.random() * 6);
  const child = (async () => { await a.query('BEGIN'); if (planned === 'locked') await lock(a); const r = planned ? await rootOf(a, trace) : undefined; await ins(a, trace, kid, root, r ?? `otlp:${trace}`, 'span'); await sleep(childDelay); await a.query('COMMIT'); })();
  const rootTx = (async () => { await sleep(rootDelay); await b.query('BEGIN'); if (planned === 'locked') await lock(b); await ins(b, trace, root, null, root, 'run'); await repoint(b, trace, root); await b.query('COMMIT'); })();
  await Promise.all([child, rootTx]); await a.end(); await b.end();
}
await admin.query(`DELETE FROM spans WHERE project_id = 'p9r'`);
// forced race: child inserted, root commits its re-point before the child commits
{
  const a = new Client({ connectionString: url }); const b = new Client({ connectionString: url }); await a.connect(); await b.connect();
  const trace = 'f'.repeat(32);
  await a.query('BEGIN'); await ins(a, trace, 'aaaaaaaaaaaaaaaa', 'bbbbbbbbbbbbbbbb', `otlp:${trace}`, 'span');
  await b.query('BEGIN'); await ins(b, trace, 'bbbbbbbbbbbbbbbb', null, 'bbbbbbbbbbbbbbbb', 'run'); const r = await repoint(b, trace, 'bbbbbbbbbbbbbbbb'); await b.query('COMMIT');
  await a.query('COMMIT');
  console.log(`forced race: root's re-point updated ${r.rowCount} rows; orphans after both commit: ${await orphans()}`);
  const s = await sweep(admin); console.log(`sweep re-pointed ${s.rowCount}; orphans after sweep: ${await orphans()}`);
  await a.end(); await b.end();
}
for (const planned of [false, true, 'locked']) {
  await admin.query(`DELETE FROM spans WHERE project_id = 'p9r'`);
  for (let i = 0; i < 200; i++) await round(i, planned);
  const before = await orphans(); const s = await sweep(admin);
  console.log(`${planned === 'locked' ? 'per-project advisory lock + lookup + re-point' : planned ? 'lookup + re-point, no lock' : 're-point only'}: 200 random interleavings -> orphans ${before}; sweep re-pointed ${s.rowCount}; after sweep ${await orphans()}`);
}
await admin.query(`DELETE FROM spans WHERE project_id = 'p9r'`);
console.log('node', process.version);
await admin.end();
