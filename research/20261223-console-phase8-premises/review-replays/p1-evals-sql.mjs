// p1 — draft 0009 on the real schema (released 0001–0008), as a non-superuser role that owns the tables.
// (a) apply; (b) idempotent post: 20 concurrent posts with one run key, lock-first vs breaks; (c) immutability with a
// no-op upsert allowed; (d) per-project suite cap under concurrency; (e) project delete cascade + preview tables;
// (f) what the PostgreSQL log receives from a failing results write (marker in a case detail).
// Env: STEWARD_TEST_PG (maintenance URL, superuser), PGLOG (the cluster's log file). Database prefix p8_.
import { createRequire } from 'node:module';
import { readFileSync, readdirSync, statSync, openSync, readSync, closeSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const REPO = fileURLToPath(new URL('../../../', import.meta.url));
const require = createRequire(join(REPO, 'console/server/package.json'));
const pg = require('pg');
const ADMIN = process.env.STEWARD_TEST_PG;
const PGLOG = process.env.PGLOG;
const out = (...a) => console.log(...a);
out(`node ${process.version}`);

const admin = new pg.Client({ connectionString: ADMIN }); await admin.connect();
const db = `rv8_p1${process.env.DRAFT?.includes('r2') ? 'r2' : ''}_${process.version.replace(/\W/g, '')}_${Date.now().toString(36)}`;
await admin.query(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'p8_owner') THEN CREATE ROLE p8_owner LOGIN CREATEDB; END IF; END $$`);
await admin.query(`CREATE DATABASE ${db} OWNER p8_owner`);
out(`database ${db} (owner p8_owner, non-superuser)`);
const u = new URL(ADMIN); u.username = 'p8_owner'; u.pathname = '/' + db;
const URL_ = u.toString();
const pool = new pg.Pool({ connectionString: URL_, max: 30 });

// released migrations, then the draft
const MIG = join(REPO, 'console/server/migrations');
for (const f of readdirSync(MIG).filter((f) => /^\d{4}_.*\.sql$/.test(f)).sort()) await pool.query(readFileSync(join(MIG, f), 'utf8'));
const DRAFT = process.env.DRAFT ?? 'draft-0009.sql';
await pool.query(readFileSync(new URL('./' + DRAFT, import.meta.url), 'utf8'));
out(`(a) 0001–0008 + ${DRAFT} applied as p8_owner: ok`);
const sv = (await pool.query(`SELECT current_setting('server_version') v, rolsuper FROM pg_roles WHERE rolname = current_user`)).rows[0];
out(`    server ${sv.v}, rolsuper=${sv.rolsuper}`);
for (const p of ['pa', 'pb']) await pool.query(`INSERT INTO projects (id, name) VALUES ($1, $1)`, [p]);

const sha = (s) => createHash('sha256').update(s).digest('hex');
const SUITE_CAP = 3;
function body(runKey, suite, n = 50, marker = '') {
  const cases = Array.from({ length: n }, (_, i) => ({ id: `case-${i}`, pass: i % 10 !== 0, scores: { exact: i % 10 === 0 ? 0 : 1 }, traceId: randomUUID().replace(/-/g, ''), detail: i === 3 ? `failure detail ${marker}` : undefined }));
  return { runKey, suite, git: { sha: 'a'.repeat(40) }, agent: { id: 'writer', version: '3' }, cases };
}

// the planned 8.2 write, statement order of §6.4 (lock first); opts.noLock / opts.selectThenInsert are the breaks
async function postRun(pid, b, opts = {}) {
  const text = JSON.stringify(b); const h = sha(text);
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    await c.query(`SET LOCAL log_parameter_max_length_on_error = ${opts.paramLog ?? 0}`);
    if (!opts.noLock) await c.query(`SELECT pg_advisory_xact_lock(hashtextextended('evals:' || $1, 0))`, [pid]);
    const ex = await c.query('SELECT id, body_sha256, verdict FROM eval_runs WHERE project_id = $1 AND run_key = $2', [pid, b.runKey]);
    if (ex.rows[0]) { await c.query('ROLLBACK'); return ex.rows[0].body_sha256 === h ? { replay: ex.rows[0].id } : { mismatch: 422 }; }
    const s = await c.query('SELECT 1 FROM eval_suites WHERE project_id = $1 AND suite = $2', [pid, b.suite]);
    if (!s.rows[0]) {
      const n = Number((await c.query('SELECT count(*) n FROM eval_suites WHERE project_id = $1', [pid])).rows[0].n);
      if (n >= SUITE_CAP) { await c.query('ROLLBACK'); return { limit: 409 }; }
      await c.query('INSERT INTO eval_suites (project_id, suite) VALUES ($1, $2) ON CONFLICT DO NOTHING', [pid, b.suite]);
    }
    const passed = b.cases.filter((x) => x.pass).length;
    let id;
    if (opts.upsert) {
      const r = await c.query(`INSERT INTO eval_runs (project_id, suite, run_key, body_sha256, cases, passed, verdict, verdict_detail)
        VALUES ($1,$2,$3,$4,$5,$6,'none','{}') ON CONFLICT (project_id, run_key) DO UPDATE SET run_key = EXCLUDED.run_key
        RETURNING id, (xmax = 0) AS created`, [pid, b.suite, b.runKey, h, b.cases.length, passed]);
      if (!r.rows[0].created) { await c.query('ROLLBACK'); return { replay: r.rows[0].id }; }
      id = r.rows[0].id;
    } else {
      id = (await c.query(`INSERT INTO eval_runs (project_id, suite, run_key, body_sha256, cases, passed, verdict, verdict_detail)
        VALUES ($1,$2,$3,$4,$5,$6,'none','{}') RETURNING id`, [pid, b.suite, b.runKey, h, b.cases.length, passed])).rows[0].id;
    }
    await c.query(`INSERT INTO eval_results (project_id, run_id, case_id, pass, scores, trace_id)
      SELECT $1, $2, x.case_id, x.pass, x.scores, x.trace_id FROM unnest($3::text[], $4::bool[], $5::jsonb[], $6::text[]) AS x(case_id, pass, scores, trace_id)`,
      [pid, id, b.cases.map((x) => x.id), b.cases.map((x) => x.pass), b.cases.map((x) => JSON.stringify(x.scores)), b.cases.map((x) => x.traceId)]);
    const det = b.cases.filter((x) => x.detail);
    const detIds = opts.dupDetail ? [...det.map((x) => x.id), det[0].id] : det.map((x) => x.id);
    const detTxt = opts.dupDetail ? [...det.map((x) => x.detail), det[0].detail] : det.map((x) => x.detail);
    await c.query(`INSERT INTO eval_case_details (project_id, run_id, case_id, detail) SELECT $1, $2, x.case_id, x.detail FROM unnest($3::text[], $4::text[]) AS x(case_id, detail)`, [pid, id, detIds, detTxt]);
    await c.query('UPDATE eval_suites SET last_run_at = now() WHERE project_id = $1 AND suite = $2', [pid, b.suite]);
    await c.query('COMMIT');
    return { created: id };
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); return { error: e.code }; } finally { c.release(); }
}
const tally = (rs) => rs.reduce((m, r) => { const k = Object.keys(r)[0] + (r.error ? ':' + r.error : ''); m[k] = (m[k] ?? 0) + 1; return m; }, {});

out('\n(b) idempotent post: 5 rounds × 20 concurrent posts of ONE body (same run key)');
for (const [label, opts] of [['lock first (planned)', {}], ['upsert DO UPDATE no-op, no lock', { noLock: true, upsert: true }], ['BREAK select-then-insert, no lock', { noLock: true }]]) {
  const per = [];
  for (let r = 0; r < 5; r++) { const b = body(`rk-${label.length}-${r}-${randomUUID()}`, 'smoke'); per.push(JSON.stringify(tally(await Promise.all(Array.from({ length: 20 }, () => postRun('pa', b, opts)))))); }
  out(`    ${label}: ${per.join(' | ')}`);
}
{
  const b = body(`rk-mm-${randomUUID()}`, 'smoke'); await postRun('pa', b);
  const b2 = structuredClone(b); b2.cases[0].pass = !b2.cases[0].pass;
  out(`    same key, different body → ${JSON.stringify(await postRun('pa', b2))}; same body again → ${Object.keys(await postRun('pa', b))[0]}`);
  const rows = (await pool.query('SELECT count(*) n FROM eval_results WHERE project_id = $1 AND run_id = (SELECT id FROM eval_runs WHERE run_key = $2)', ['pa', b.runKey])).rows[0].n;
  out(`    results rows for that run: ${rows} (50 cases)`);
}

out('\n(c) immutability as the owner role');
for (const [l, q] of [['UPDATE eval_runs SET verdict', `UPDATE eval_runs SET verdict = 'pass' WHERE project_id = 'pa'`], ['UPDATE eval_results SET pass', `UPDATE eval_results SET pass = NOT pass WHERE project_id = 'pa'`], ['no-op UPDATE eval_runs SET run_key = run_key', `UPDATE eval_runs SET run_key = run_key WHERE project_id = 'pa'`]]) {
  try { const r = await pool.query(q); out(`    ${l}: ok, ${r.rowCount} rows`); } catch (e) { out(`    ${l}: refused ${e.code} (${e.message})`); }
}
try { await pool.query('SET session_replication_role = replica'); out('    session_replication_role = replica: ALLOWED'); } catch (e) { out(`    session_replication_role = replica: refused ${e.code}`); }

out(`\n(d) suite cap ${SUITE_CAP} per project (pa holds 1 suite): 3 rounds × 20 concurrent posts to 20 NEW suites`);
for (const [label, opts] of [['lock first (planned)', {}], ['BREAK no advisory lock', { noLock: true }]]) {
  const per = [];
  for (let r = 0; r < 3; r++) {
    await pool.query(`DELETE FROM eval_suites WHERE project_id = 'pb'`);
    await postRun('pb', body(`seed-${randomUUID()}`, 'base'));
    const rs = await Promise.all(Array.from({ length: 20 }, (_, i) => postRun('pb', body(`k-${randomUUID()}`, `s-${r}-${i}`), opts)));
    const n = (await pool.query(`SELECT count(*) n FROM eval_suites WHERE project_id = 'pb'`)).rows[0].n;
    per.push(`${JSON.stringify(tally(rs))} → suites ${n}`);
  }
  out(`    ${label}: ${per.join(' | ')}`);
}

out('\n(f) PostgreSQL log from a failing results write (duplicate detail row after a planted marker)');
const MARK = 'P8LEAK' + randomUUID().slice(0, 8);
const logSize = () => (PGLOG ? statSync(PGLOG).size : 0);
const logSince = (from) => { if (!PGLOG) return ''; const to = statSync(PGLOG).size; const buf = Buffer.alloc(to - from); const fd = openSync(PGLOG, 'r'); readSync(fd, buf, 0, to - from, from); closeSync(fd); return buf.toString('utf8'); };
for (const [label, opts] of [['SET LOCAL log_parameter_max_length_on_error = 0 (planned)', { dupDetail: true }], ['session value 64, no SET LOCAL (break)', { dupDetail: true, paramLog: 64 }]]) {
  const from = logSize();
  const r = await postRun('pa', body(`leak-${randomUUID()}`, 'smoke', 10, MARK), opts);
  await new Promise((res) => setTimeout(res, 300));
  const txt = logSince(from);
  out(`    ${label}: ${JSON.stringify(r)}; log lines ${txt.split('\n').filter(Boolean).length}; with marker ${txt.split('\n').filter((l) => l.includes(MARK)).length}; 'Failing row' ${txt.split('\n').filter((l) => l.includes('Failing row')).length}`);
  for (const l of txt.split('\n').filter((l) => /DETAIL|CONTEXT/.test(l))) out(`      | ${l.replace(/^.*?(DETAIL|CONTEXT)/, '$1').slice(0, 160)}`);
}

out('\n(e) project delete');
const tables = (await pool.query(`SELECT table_name t FROM information_schema.columns WHERE table_schema = current_schema() AND column_name = 'project_id' AND table_name LIKE 'eval%' ORDER BY 1`)).rows.map((r) => r.t);
const counts = async () => Object.fromEntries(await Promise.all(tables.map(async (t) => [t, Number((await pool.query(`SELECT count(*) n FROM ${t} WHERE project_id = 'pa'`)).rows[0].n)])));
out(`    preview tables (the released projectRowCounts query): ${tables.join(', ')}`);
out(`    before: ${JSON.stringify(await counts())}`);
if (DRAFT.includes('r2')) {
  // r2: the planned order (case tables by project first, ctid batches), then the project row; and the safety net alone
  for (const t of ['eval_case_details', 'eval_results']) await pool.query(`DELETE FROM ${t} WHERE ctid = ANY (ARRAY(SELECT ctid FROM ${t} WHERE project_id = 'pa' LIMIT 50000))`);
  out(`    after the batched case-table deletes: ${JSON.stringify(await counts())}`);
  const pbBefore = Number((await pool.query(`SELECT count(*) n FROM eval_results WHERE project_id = 'pb'`)).rows[0].n);
  await pool.query(`DELETE FROM projects WHERE id = 'pb'`);
  out(`    safety net: DELETE FROM projects 'pb' alone (${pbBefore} case rows) → left ${(await pool.query(`SELECT count(*) n FROM eval_results WHERE project_id = 'pb'`)).rows[0].n}`);
  const orphan = await pool.query(`INSERT INTO eval_results (project_id, run_id, case_id, pass) VALUES ('nope', gen_random_uuid(), 'c', true)`).then(() => 'accepted', (e) => e.code);
  out(`    a case row for an unknown project → ${orphan}`);
}
await pool.query(`DELETE FROM projects WHERE id = 'pa'`);
out(`    after DELETE FROM projects: ${JSON.stringify(await counts())}`);
await pool.end(); await admin.end();
