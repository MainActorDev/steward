// rv-p11 (reviewer, derived from p3): rollback and preview on the RELEASED Console 0.5.0 answers to the phase-8 routes, as a real server. The main checkout's console/,
// src/, contracts/, package.json and lockfile are byte-identical to tag console-v0.5.0 (`git diff --stat
// console-v0.5.0 HEAD -- …` is empty; recorded in the output). Server: bin/steward-console.ts serve, logins off,
// jobs off, no backups, on a fresh p8_rel050_* database. Then draft 0009 is applied and recorded as migration 9, and
// the same build is started again. Node 24.24 (the image's version).
import { createRequire } from 'node:module';
import { spawn, execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const REPO = fileURLToPath(new URL('../../../', import.meta.url));
const SERVER = join(REPO, 'console/server');
const require = createRequire(join(SERVER, 'package.json'));
const pg = require('pg');
const out = (...a) => console.log(...a);
out(`node ${process.version}`);
const diff = execFileSync('git', ['-C', REPO, 'diff', '--stat', 'console-v0.5.0', 'HEAD', '--', 'console', 'src', 'contracts', 'package.json', 'pnpm-lock.yaml']).toString().trim();
out(`git diff --stat console-v0.5.0 HEAD -- console src contracts package.json pnpm-lock.yaml: ${diff === '' ? '(empty: identical)' : diff}`);
out(`console/server package.json version: ${JSON.parse(readFileSync(join(SERVER, 'package.json'), 'utf8')).version}`);

const admin = new pg.Client({ connectionString: process.env.STEWARD_TEST_PG }); await admin.connect();
const db = `rv8_p11_${Date.now().toString(36)}`;
await admin.query(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'p8_owner') THEN CREATE ROLE p8_owner LOGIN CREATEDB; END IF; END $$`);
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
async function ready(s) {
  for (let i = 0; i < 150; i++) {
    if (s.exit !== null) return false;
    try { const r = await fetch(`${BASE}/readyz`); if (r.ok) return true; } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  return false;
}
const api = (path, body) => fetch(`${BASE}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' }, body: JSON.stringify(body) });

// rv-p11 part 2 (reviewer). 1: released 0.5.0 with a project + key; 2: draft r2 tables present but NOT recorded, the
// released delete-preview route; 3: recorded as migration 9 -> DB_NEWER_THAN_CODE (p3 on the r2 shape); 4: a down
// step (drop the 0009 objects + its schema_migrations row) -> does 0.5.0 start again with the non-eval data kept?
const sql = async (q) => { const c = new pg.Client({ connectionString: u.toString() }); await c.connect(); try { return await c.query(q); } finally { await c.end(); } };
const get = async (path) => { const r = await fetch(`${BASE}${path}`); return [r.status, await r.text()]; };

let s = start();
out(`server A ready: ${await ready(s)}`);
await api('/api/projects', { id: 'evals-demo', name: 'evals demo' });
const k = await (await api('/api/projects/evals-demo/keys', { label: 'ci' })).json();
out(`project + key created: ${/stw_/.test(JSON.stringify(k))}`);
s.ch.kill('SIGTERM'); await s.exited;

await sql(readFileSync(new URL('./draft-0009-r2.sql', import.meta.url), 'utf8'));
await sql(`INSERT INTO eval_suites (project_id, suite) VALUES ('evals-demo', 'smoke')`);
const tables = (await sql(`SELECT string_agg(DISTINCT table_name, ',') t FROM information_schema.columns WHERE table_schema = current_schema() AND column_name = 'project_id' AND table_name LIKE 'eval%'`)).rows[0].t;
out(`\neval tables with project_id: ${tables}`);
s = start();
out(`server B (0009 tables present, not recorded) ready: ${await ready(s)}`);
const [st, body] = await get('/api/projects/evals-demo/delete-preview');
let rows = {}; try { rows = JSON.parse(body).rows ?? {}; } catch {}
out(`  delete-preview ${st}: eval entries ${JSON.stringify(Object.fromEntries(Object.entries(rows).filter(([t]) => t.startsWith('eval'))))}`);
s.ch.kill('SIGTERM'); await s.exited;

await sql(`INSERT INTO schema_migrations (id, name) VALUES (9, '0009_evals')`);
s = start();
const ok3 = await ready(s);
await Promise.race([s.exited, new Promise((r) => setTimeout(r, 15000))]);
out(`\nserver C (0009 recorded): ready ${ok3}; exit ${s.exit}; DB_NEWER_THAN_CODE lines: ${s.lines.filter((l) => l.includes('DB_NEWER_THAN_CODE')).length}`);
if (s.exit === null) { s.ch.kill('SIGTERM'); await s.exited; }

await sql(`BEGIN; DROP TABLE eval_case_details, eval_results, eval_runs, eval_suites; DROP FUNCTION eval_rows_immutable(); DELETE FROM schema_migrations WHERE id = 9; COMMIT`);
s = start();
out(`\nserver D (0009 objects dropped by a down step) ready: ${await ready(s)}`);
const [ps] = await get('/api/projects/evals-demo');
const kl = await get('/api/projects/evals-demo/keys');
out(`  project after the down step: ${ps}; keys listed: ${kl[0]}, key 'ci' present: ${/"label":"ci"/.test(kl[1])}`);
s.ch.kill('SIGTERM'); await s.exited;
out(`database ${db} left for the owner's cleanup`);
await admin.end();
