// p5: claims about the RELEASED Console 0.3.0 (tag console-v0.3.0; the checkout's console/ and src/ are byte-identical
// to the tag, `git diff --quiet console-v0.3.0 HEAD -- console src` checked by run.sh). Starts the real server
// (logins off, jobs off) on a fresh rv6_ database, creates a project and an ingest key over /api, then:
//  (a) what /v1/approvals answers with a valid key, a bad key and no key (expect the catch-all 404 → the 0.12 SDK denies);
//  (b) that the /v1 scope's hooks (key auth, per-key bucket, media type) do NOT run for unknown routes, but do for a
//      known one (/v1/budget) — so 6.2's routes get them only by being registered inside the scope;
//  (c) a database holding migration 7 → the 0.3.0 server refuses to start (DB_NEWER_THAN_CODE).
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const repo = fileURLToPath(new URL('../../../../../', import.meta.url));
const require = createRequire(repo + 'console/server/package.json');
const { Client } = require('pg');
const BASE = process.env.PG_URL ?? 'postgres://postgres@127.0.0.1:55432/postgres';
const DB = `rv6_rel030_${Date.now().toString(36)}`; const PORT = 57000 + Math.floor(Math.random() * 900);
const a = new Client({ connectionString: BASE }); await a.connect(); await a.query(`CREATE DATABASE ${DB}`); await a.end();
const url = BASE.replace(/\/[^/]*$/, `/${DB}`);
const env = { ...process.env, DATABASE_URL: url, STEWARD_CONSOLE_PORT: String(PORT), STEWARD_CONSOLE_LOGINS: 'off', STEWARD_CONSOLE_JOBS: 'off' };
const start = () => { const p = spawn(process.execPath, ['--import', 'tsx', 'bin/steward-console.ts', 'serve'], { cwd: repo + 'console/server', env }); let log = ''; p.stdout.on('data', (d) => (log += d)); p.stderr.on('data', (d) => (log += d)); return { p, log: () => log }; };
const origin = `http://127.0.0.1:${PORT}`;
const up = async (s) => { for (let i = 0; i < 150; i++) { if (s.p.exitCode !== null) return false; try { if ((await fetch(origin + '/healthz')).ok) return true; } catch {} await new Promise((r) => setTimeout(r, 200)); } return false; };
const out = { database: DB };
let s = start();
out.started = await up(s);
if (!out.started) { console.log(JSON.stringify({ ...out, log: s.log().slice(-1500) })); process.exit(1); }
const api = async (m, path, body) => { const r = await fetch(origin + path, { method: m, headers: { 'content-type': 'application/json', origin }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, body: await r.json().catch(() => null) }; };
const proj = await api('POST', '/api/projects', { id: 'p6probe', name: 'p6 probe' });
const pid = proj.body?.project?.id ?? proj.body?.id;
const key = await api('POST', `/api/projects/${pid}/keys`, { label: 'p6' });
const secret = JSON.stringify(key.body ?? {}).match(/stw_[0-9a-f]{16}_[A-Za-z0-9_-]{43}/)?.[0];
out.setup = { project: proj.status, key: key.status, keyFieldNames: Object.keys(key.body ?? {}), gotSecret: Boolean(secret) };
const v1 = async (m, path, auth, body, type = 'application/json') => { const h = {}; if (auth) h.authorization = `Bearer ${auth}`; if (body !== undefined) h['content-type'] = type; const r = await fetch(origin + path, { method: m, headers: h, body }); return { status: r.status, code: (await r.json().catch(() => ({})))?.code ?? null }; };
const post = JSON.stringify({ spanId: 's1', runId: 'r1', traceId: 't1', tool: 'send_email', args: '{}', expiresInMs: 60000 });
out.a_approvalsOn030 = {
  postValidKey: await v1('POST', '/v1/approvals', secret, post),
  postBadKey: await v1('POST', '/v1/approvals', 'stw_0000000000000000_' + 'A'.repeat(43), post),
  postNoKey: await v1('POST', '/v1/approvals', null, post),
  getValidKey: await v1('GET', '/v1/approvals/00000000-0000-0000-0000-000000000000?wait=25', secret),
  deleteValidKey: await v1('DELETE', '/v1/approvals/00000000-0000-0000-0000-000000000000', secret),
};
// (b) the scope hooks on a known route: /v1/budget with no key → 401; DELETE-like bodyless POST on /v1/events → 415
const burst = []; for (let i = 0; i < 60; i++) burst.push(v1('GET', '/v1/budget', secret));
const br = await Promise.all(burst); const cnt = {}; for (const r of br) cnt[`${r.status}:${r.code}`] = (cnt[`${r.status}:${r.code}`] ?? 0) + 1;
const burst2 = []; for (let i = 0; i < 60; i++) burst2.push(v1('POST', '/v1/approvals', secret, post));
const br2 = await Promise.all(burst2); const cnt2 = {}; for (const r of br2) cnt2[`${r.status}:${r.code}`] = (cnt2[`${r.status}:${r.code}`] ?? 0) + 1;
out.b_scopeHooks = { budgetNoKey: await v1('GET', '/v1/budget', null), eventsBodylessNoType: await v1('POST', '/v1/events', secret, ''), budget60Burst: cnt, approvals60Burst: cnt2 };
s.p.kill('SIGTERM'); await new Promise((r) => s.p.once('exit', r));
// (c) migration 7 present → refuse
const c = new Client({ connectionString: url }); await c.connect();
out.c_migrationsBefore = (await c.query('SELECT max(id)::int AS max FROM schema_migrations')).rows[0].max;
await c.query(`INSERT INTO schema_migrations (id, name) VALUES (7, '0007_approvals.sql')`); await c.end();
s = start(); const code = await new Promise((r) => { const t = setTimeout(() => { s.p.kill('SIGKILL'); r('still running after 20 s'); }, 20000); s.p.once('exit', (x) => { clearTimeout(t); r(x); }); });
out.c_restartWith0007 = { exitCode: code, refused: /DB_NEWER_THAN_CODE/.test(s.log()), line: (s.log().match(/[^\n]*DB_NEWER_THAN_CODE[^\n]*/)?.[0] ?? '').slice(0, 300) };
console.log(JSON.stringify(out, null, 1));
