// p3 — what the RELEASED Console 0.5.0 answers to the phase-8 routes, as a real server. The main checkout's console/,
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
const db = `rv8_rel050_${Date.now().toString(36)}`;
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

const s1 = start();
out(`server 1 ready: ${await ready(s1)}`);
const MARK = 'P8REL' + Math.random().toString(36).slice(2, 8);
const proj = await (await api('/api/projects', { id: 'evals-demo', name: 'evals demo' })).json();
const keyAns = await (await api('/api/projects/evals-demo/keys', { label: 'ci' })).json();
const key = JSON.stringify(keyAns).match(/stw_[A-Za-z0-9_-]+/)?.[0];
out(`project: ${proj.project?.id}; key created: ${key ? 'yes (stw_…)' : 'NO ' + JSON.stringify(keyAns).slice(0, 200)}`);

const evalBody = { runKey: '7b0c1f6e-1a2b-4c3d-9e8f-001122334455', suite: 'smoke', git: { sha: 'a'.repeat(40) }, agent: { id: 'writer', version: '3', alias: 'prod' }, cases: [{ id: 'c1', pass: false, scores: { exact: 0 }, traceId: 'ab'.repeat(16), detail: `planted ${MARK}` }] };
const show = async (label, init, path = '/v1/evals') => {
  const r = await fetch(`${BASE}${path}`, init);
  const txt = await r.text();
  out(`  ${label}: ${r.status} ${r.headers.get('content-type')} ${txt.replace(/"requestId":"[^"]+"/, '"requestId":…').slice(0, 220)}`);
};
out('\nPOST /v1/evals on 0.5.0:');
await show('valid key', { method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify(evalBody) });
await show('wrong key', { method: 'POST', headers: { authorization: 'Bearer stw_aaaaaaaaaaaaaaaa_' + 'b'.repeat(43), 'content-type': 'application/json' }, body: JSON.stringify(evalBody) });
await show('no key', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(evalBody) });
await show('valid key, 3 MiB body', { method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify({ ...evalBody, pad: 'x'.repeat(3 * 1048576) }) });
await show('valid key, broken JSON', { method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: '{"suite": "smoke", ' + MARK });
await show('GET /v1/evals/suites/smoke/verdict (a read the SDK might try)', { headers: { authorization: `Bearer ${key}` } }, '/v1/evals/suites/smoke');
await show('GET /api/projects/evals-demo/evals', {}, '/api/projects/evals-demo/evals');
await show('control: GET /v1/budget, no key', {}, '/v1/budget');
const sys = await (await fetch(`${BASE}/api/system`)).json();
out(`  ingest metrics after the posts: ${JSON.stringify(sys.ingest?.total ?? sys.ingest ?? Object.keys(sys)).slice(0, 200)}`);
out(`  server log lines: ${s1.lines.length}; lines with the planted marker: ${s1.lines.filter((l) => l.includes(MARK)).length}`);
s1.ch.kill('SIGTERM'); await s1.exited;

out('\ndraft 0009 applied and recorded as migration 9, then the same 0.5.0 build started again:');
const c = new pg.Client({ connectionString: u.toString() }); await c.connect();
await c.query(readFileSync(new URL('./draft-0009.sql', import.meta.url), 'utf8'));
await c.query(`INSERT INTO schema_migrations (id, name) VALUES (9, '0009_evals')`);
await c.end();
const s2 = start();
const ok2 = await ready(s2);
await Promise.race([s2.exited, new Promise((r) => setTimeout(r, 15000))]);
out(`  ready: ${ok2}; exit code: ${s2.exit}`);
for (const l of s2.lines.filter((l) => /DB_NEWER|level":5|level":6/.test(l))) out(`  | ${l.replace(/"time":\d+,/, '').replace(/"pid":\d+,/, '').replace(/"hostname":"[^"]+",/, '').slice(0, 400)}`);
if (s2.exit === null) s2.ch.kill('SIGTERM');
out(`database ${db} left for the owner's cleanup`);
await admin.end();
