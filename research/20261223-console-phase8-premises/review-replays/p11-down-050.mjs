// p11 — the recommended rollback (D21 (a), review W2): a PROTOTYPE of `steward-console migrate --down-to 0008` against
// the RELEASED Console 0.5.0 as a real server (this checkout = tag console-v0.5.0, recorded). Steps: 0.5.0 creates
// projects, keys and audit rows; draft-0009-r3.sql applied + recorded as 9; eval rows, an `evals` key and an
// `eval_gate_changed` audit row written; the command (1) refuses unless every applied id above the target has a
// .down.sql, (2) takes the pre-down dump (pg_dump -Fc), (3) runs the down file in one transaction under the
// migration advisory lock and writes its own audit row; then 0.5.0 starts and serves the earlier data. Node 24.24.
import { createRequire } from 'node:module';
import { spawn, execFileSync } from 'node:child_process';
import { readFileSync, existsSync, statSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const REPO = fileURLToPath(new URL('../../../', import.meta.url));
const SERVER = join(REPO, 'console/server');
const pg = createRequire(join(SERVER, 'package.json'))('pg');
const out = (...a) => console.log(...a);
out(`node ${process.version}`);
const diff = execFileSync('git', ['-C', REPO, 'diff', '--stat', 'console-v0.5.0', 'HEAD', '--', 'console', 'src', 'contracts', 'package.json', 'pnpm-lock.yaml']).toString().trim();
out(`git diff --stat console-v0.5.0 HEAD -- console src contracts package.json pnpm-lock.yaml: ${diff === '' ? '(empty: identical)' : diff}`);

const admin = new pg.Client({ connectionString: process.env.STEWARD_TEST_PG }); await admin.connect();
const db = `rv8_p11down_${Date.now().toString(36)}`;
await admin.query(`CREATE DATABASE ${db} OWNER p8_owner`);
const u = new URL(process.env.STEWARD_TEST_PG); u.username = 'p8_owner'; u.pathname = '/' + db;
const PORT = 7000 + Math.floor(Math.random() * 900);
const BASE = `http://127.0.0.1:${PORT}`;
function start() {
  const env = { HOME: process.env.HOME, PATH: process.env.PATH, DATABASE_URL: u.toString(), STEWARD_CONSOLE_HOST: '127.0.0.1', STEWARD_CONSOLE_PORT: String(PORT), STEWARD_CONSOLE_LOGINS: 'off', STEWARD_CONSOLE_JOBS: 'off', STEWARD_CONSOLE_SKIP_PRE_MIGRATION_DUMP: '1' };
  const ch = spawn(process.execPath, ['--import', 'tsx', 'bin/steward-console.ts', 'serve'], { cwd: SERVER, env, stdio: ['ignore', 'pipe', 'pipe'] });
  const lines = []; let exit = null;
  const onData = (d) => lines.push(...d.toString().split('\n').filter(Boolean));
  ch.stdout.on('data', onData); ch.stderr.on('data', onData);
  const exited = new Promise((res) => ch.on('exit', (code) => { exit = code; res(code); }));
  return { ch, lines, exited, get exit() { return exit; } };
}
async function ready(s) { for (let i = 0; i < 150; i++) { if (s.exit !== null) return false; try { if ((await fetch(`${BASE}/readyz`)).ok) return true; } catch {} await new Promise((r) => setTimeout(r, 200)); } return false; }
const api = (path, body) => fetch(`${BASE}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' }, body: JSON.stringify(body) });
const get = async (path) => { const r = await fetch(`${BASE}${path}`); return [r.status, await r.json().catch(() => null)]; };
const c = new pg.Client({ connectionString: u.toString() });

let s = start();
out(`\n1. released 0.5.0 ready: ${await ready(s)}`);
for (const p of ['evals-demo', 'other']) { await api('/api/projects', { id: p, name: p }); await api(`/api/projects/${p}/keys`, { label: 'ci' }); }
s.ch.kill('SIGTERM'); await s.exited;
await c.connect();
const nonEval = async () => {
  const ts = (await c.query(`SELECT table_name t FROM information_schema.tables WHERE table_schema = current_schema() AND table_type = 'BASE TABLE' AND table_name NOT LIKE 'eval%' ORDER BY 1`)).rows.map((r) => r.t);
  return Object.fromEntries(await Promise.all(ts.map(async (t) => [t, Number((await c.query(`SELECT count(*) n FROM "${t}"`)).rows[0].n)])));
};

out('2. draft-0009-r3.sql applied and recorded as 9 (the 0.6.0 upgrade), eval data written');
await c.query(readFileSync(join(HERE, 'draft-0009-r3.sql'), 'utf8'));
await c.query(`INSERT INTO schema_migrations (id, name) VALUES (9, '0009_evals')`);
await c.query(`INSERT INTO eval_suites (project_id, suite, gate, gate_etag) VALUES ('evals-demo', 'smoke', '{"minPassRate":0.9}', md5('x'))`);
const run = (await c.query(`INSERT INTO eval_runs (project_id, suite, run_key, body_sha256, cases, passed, verdict, verdict_detail) VALUES ('evals-demo', 'smoke', 'rk-12345678', repeat('0', 64), 2, 1, 'fail', '{}') RETURNING id`)).rows[0].id;
await c.query(`INSERT INTO eval_results (project_id, run_id, case_id, pass) VALUES ('evals-demo', $1, 'c1', true), ('evals-demo', $1, 'c2', false)`, [run]);
await c.query(`INSERT INTO eval_case_details (project_id, run_id, case_id, detail) VALUES ('evals-demo', $1, 'c2', 'x')`, [run]);
await c.query(`INSERT INTO project_keys (id, project_id, secret_sha256, label, scope, created_by_label) VALUES ('e0e0e0e0e0e0e0e0', 'evals-demo', '\\x00', 'ci evals', 'evals', 'admin')`);
await c.query(`INSERT INTO audit_log (actor_label, action, target_type, target_id, detail) VALUES ('admin', 'eval_gate_changed', 'eval_suite', 'evals-demo/smoke', '{"from":null,"to":{"minPassRate":0.9}}')`);
const before = await nonEval();
out(`   non-eval rows before the down step: ${JSON.stringify(before)}`);

s = start();
const blocked = await ready(s); await Promise.race([s.exited, new Promise((r) => setTimeout(r, 15000))]);
out(`3. 0.5.0 on the upgraded database: ready ${blocked}, exit ${s.exit}, DB_NEWER_THAN_CODE lines ${s.lines.filter((l) => l.includes('DB_NEWER_THAN_CODE')).length}`);
if (s.exit === null) { s.ch.kill('SIGTERM'); await s.exited; }

// ── the command prototype ─────────────────────────────────────────────────────────────────────────────────────
async function migrateDown(target, downDir, { dumpDir }) {
  const applied = (await c.query('SELECT id, name FROM schema_migrations WHERE id > $1 ORDER BY id DESC', [target])).rows;
  const missing = applied.filter((m) => !existsSync(join(downDir, `${m.name}.down.sql`)));
  if (missing.length) return { refused: `MIGRATION_NO_DOWN: ${missing.map((m) => m.name).join(', ')} ${missing.length === 1 ? 'has' : 'have'} no down file; restore the pre-migration dump instead` };
  const dump = join(dumpDir, `pre-down-${applied.map((m) => m.id).join('-')}.dump`);
  execFileSync(process.env.PG_DUMP ?? 'pg_dump', ['-Fc', '-f', dump, '--dbname', u.toString()]);
  await c.query('BEGIN');
  await c.query('SELECT pg_advisory_xact_lock($1)', [0x5354_4557]);
  for (const m of applied) await c.query(readFileSync(join(downDir, `${m.name}.down.sql`), 'utf8'));
  await c.query(`INSERT INTO audit_log (actor_label, action, target_type, target_id, detail) VALUES ('steward-console migrate', 'migrated_down', 'database', $1, $2)`, [String(target), { from: applied.map((m) => m.name), dumpBytes: statSync(dump).size }]);
  await c.query('COMMIT');
  return { downed: applied.map((m) => m.name), dumpBytes: statSync(dump).size };
}
const dumpDir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'p8p11-'));
// a down directory that only knows 0009 under another name → refusal (stands for "a migration above the target has no down file")
const emptyDir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'p8p11-empty-'));
out(`4. migrate --down-to 0008 with no down file present: ${JSON.stringify(await migrateDown(8, emptyDir, { dumpDir }))}`);
out(`   schema_migrations max after the refusal: ${(await c.query('SELECT max(id) m FROM schema_migrations')).rows[0].m}; dump files: none taken before the check`);
// the real down dir: the draft down file under the migration's name
const downDir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'p8p11-down-'));
execFileSync('cp', [join(HERE, 'draft-0009-r3.down.sql'), join(downDir, '0009_evals.down.sql')]);
const r = await migrateDown(8, downDir, { dumpDir });
out(`5. migrate --down-to 0008: downed ${r.downed}; pre-down dump taken first (${r.dumpBytes} bytes, pg_dump -Fc)`);
const after = await nonEval();
const changed = Object.keys(before).filter((t) => before[t] !== after[t]).map((t) => `${t} ${before[t]} → ${after[t]}`);
out(`   eval tables left: ${(await c.query(`SELECT count(*) n FROM information_schema.tables WHERE table_schema = current_schema() AND table_name LIKE 'eval%'`)).rows[0].n}; non-eval tables changed: ${changed.join('; ') || 'none'}`);
out(`   key scopes now: ${JSON.stringify((await c.query('SELECT scope, count(*)::int n FROM project_keys GROUP BY 1')).rows)}; scope CHECK: ${(await c.query(`SELECT pg_get_constraintdef(oid) d FROM pg_constraint WHERE conname = 'project_keys_scope_check'`)).rows[0].d}`);
await c.end();

s = start();
out(`6. released 0.5.0 after the down step: ready ${await ready(s)}`);
const [ps, pj] = await get('/api/projects/evals-demo'); out(`   GET /api/projects/evals-demo → ${ps} ${pj?.project?.id}`);
const [ks, kj] = await get('/api/projects/evals-demo/keys'); out(`   GET …/keys → ${ks}, labels ${JSON.stringify((kj?.keys ?? []).map((k) => `${k.label}:${k.scope}`))}`);
const [as, aj] = await get('/api/audit'); const acts = (aj?.entries ?? aj?.audit ?? aj?.items ?? []).map((e) => e.action);
out(`   GET /api/audit → ${as}, actions ${JSON.stringify(acts)}`);
const [dps, dpj] = await get('/api/projects/evals-demo/delete-preview'); out(`   GET …/delete-preview → ${dps} ${JSON.stringify(dpj).slice(0, 200)}`);
const [o, oj] = await get('/api/projects/other'); out(`   GET /api/projects/other → ${o} ${oj?.project?.id}`);
s.ch.kill('SIGTERM'); await s.exited;
out(`database ${db} left for the owner's cleanup`);
await admin.end();
