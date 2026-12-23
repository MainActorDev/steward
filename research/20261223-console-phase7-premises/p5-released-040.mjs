// p5: claims about the RELEASED Console 0.4.0, through the real server built from tag console-v0.4.0 (a detached
// worktree at env REL040, installed with pnpm 10.34.10 --frozen-lockfile). Logins off, jobs off, fresh p7_ database.
//  (a) GET /v1/agents/:agentId/aliases/:alias with a valid, a wrong and no key (+ If-None-Match) → expect the catch-all 404
//  (b) a known /v1 route (/v1/budget) without a key → 401 (the scope hooks run only for routes inside the scope)
//  (c) ingest metrics (/api/system → ingest) do not move for /v1/agents requests; they do for /v1/events
//  (d) request bodies are not logged: a marker planted in /api and /v1 bodies (valid and invalid) never reaches stdout/stderr
//  (e) a versioned event batch (agent.version '3') is accepted and read back as agentVersion '3' on runs and trace
//  (f) the draft 0008 applied + schema_migrations id 8 → the 0.4.0 server refuses to start (DB_NEWER_THAN_CODE)
// Env: REL040, PG_URL (maintenance URL), DRAFT_0008 (path to draft-0008.sql), FIXTURE (agent-version.jsonl)
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const rel = process.env.REL040.replace(/\/?$/, '/');
const require = createRequire(rel + 'console/server/package.json');
const { Client } = require('pg');
const BASE = process.env.PG_URL ?? 'postgres://postgres@127.0.0.1:55432/postgres';
const DB = `p7_rel040_${Date.now().toString(36)}`; const PORT = 57000 + Math.floor(Math.random() * 900);
const a = new Client({ connectionString: BASE }); await a.connect(); await a.query(`CREATE DATABASE ${DB}`); await a.end();
const url = BASE.replace(/\/[^/]*$/, `/${DB}`);
const env = { ...process.env, DATABASE_URL: url, STEWARD_CONSOLE_PORT: String(PORT), STEWARD_CONSOLE_LOGINS: 'off', STEWARD_CONSOLE_JOBS: 'off' };
const start = () => { const p = spawn(process.execPath, ['--import', 'tsx', 'bin/steward-console.ts', 'serve'], { cwd: rel + 'console/server', env }); let log = ''; p.stdout.on('data', (d) => (log += d)); p.stderr.on('data', (d) => (log += d)); return { p, log: () => log }; };
const origin = `http://127.0.0.1:${PORT}`;
const up = async (s) => { for (let i = 0; i < 150; i++) { if (s.p.exitCode !== null) return false; try { if ((await fetch(origin + '/healthz')).ok) return true; } catch {} await new Promise((r) => setTimeout(r, 200)); } return false; };
const out = { database: DB, consoleVersion: JSON.parse(readFileSync(rel + 'console/server/package.json', 'utf8')).version };
let s = start();
out.started = await up(s);
if (!out.started) { console.log(JSON.stringify({ ...out, log: s.log().slice(-1500) })); process.exit(1); }
const MARK = 'P7MARKERzq81';
const api = async (m, path, body, raw) => { const r = await fetch(origin + path, { method: m, headers: { 'content-type': 'application/json', origin }, body: raw ?? (body ? JSON.stringify(body) : undefined) }); return { status: r.status, body: await r.json().catch(() => null) }; };
const proj = await api('POST', '/api/projects', { id: 'p7probe', name: `p7 probe ${MARK}` });
const pid = proj.body?.project?.id ?? proj.body?.id;
const key = await api('POST', `/api/projects/${pid}/keys`, { label: `p7 ${MARK}` });
const secret = JSON.stringify(key.body ?? {}).match(/stw_[0-9a-f]{16}_[A-Za-z0-9_-]{43}/)?.[0];
out.setup = { project: proj.status, key: key.status, gotSecret: Boolean(secret) };
const v1 = async (m, path, auth, body, extra = {}) => { const h = { ...extra }; if (auth) h.authorization = `Bearer ${auth}`; if (body !== undefined) h['content-type'] = 'application/json'; const r = await fetch(origin + path, { method: m, headers: h, body }); const text = await r.text(); let j = null; try { j = JSON.parse(text); } catch {} return { status: r.status, contentType: r.headers.get('content-type'), etag: r.headers.get('etag'), body: j ?? text }; };
const ingestTotals = async () => (await api('GET', '/api/system')).body?.ingest?.total ?? null;
const before = await ingestTotals();
out.a_agentsOn040 = {
  validKey: await v1('GET', '/v1/agents/support-bot/aliases/prod', secret),
  validKeyIfNoneMatch: await v1('GET', '/v1/agents/support-bot/aliases/prod', secret, undefined, { 'if-none-match': '"abc"' }),
  wrongKey: await v1('GET', '/v1/agents/support-bot/aliases/prod', 'stw_0000000000000000_' + 'A'.repeat(43)),
  noKey: await v1('GET', '/v1/agents/support-bot/aliases/prod', null),
};
for (const k of Object.keys(out.a_agentsOn040)) if (out.a_agentsOn040[k].body?.requestId) out.a_agentsOn040[k].body.requestId = '<request id>';
out.b_knownRouteNoKey = { status: (await v1('GET', '/v1/budget', null)).status };
for (let i = 0; i < 20; i++) await v1('GET', '/v1/agents/support-bot/aliases/prod', secret);
const afterAgents = await ingestTotals();
// (e) versioned events (also moves ingest metrics, as a positive control for (c))
const events = readFileSync(process.env.FIXTURE, 'utf8').split('\n').filter(Boolean).map((l) => ({ ...JSON.parse(l), projectId: pid }));
const post = await v1('POST', '/v1/events', secret, JSON.stringify({ events }));
const afterEvents = await ingestTotals();
out.c_ingestMetrics = { before, after20AgentsGets: afterAgents, afterOneEventsPost: afterEvents };
const runs = await api('GET', `/api/projects/${pid}/runs`);
const run = runs.body?.runs?.[0];
const trace = run ? await api('GET', `/api/projects/${pid}/runs/${run.runId ?? run.id}/trace`) : null;
const spans = trace?.body?.spans ?? [];
out.e_versionedEvents = { post: post.status, accepted: post.body?.accepted, runAgent: run ? { agentId: run.agentId, agentVersion: run.agentVersion } : null, traceSpans: spans.length, traceSpanVersions: [...new Set(spans.map((x) => x.agentVersion))] };
// (d) bodies with the marker: invalid JSON to /api and /v1, an invalid batch, a body on the unknown agents route
await api('POST', '/api/projects', null, `{"id":"bad","name":"${MARK}"`);
await v1('POST', '/v1/events', secret, `{"events":[{"x":"${MARK}"`);
await v1('POST', '/v1/events', secret, JSON.stringify({ events: [{ v: 1, type: 'run.start', name: MARK }] }));
await v1('POST', '/v1/agents/support-bot/versions', secret, JSON.stringify({ systemPrompt: MARK }));
await new Promise((r) => setTimeout(r, 300));
s.p.kill('SIGTERM'); await new Promise((r) => s.p.once('exit', r));
const log = s.log();
out.d_bodiesInLog = { logLines: log.split('\n').length, markerHits: log.split(MARK).length - 1, markerLines: log.split('\n').filter((l) => l.includes(MARK)).map((l) => l.slice(0, 300)) };
// (f) draft 0008 + schema_migrations id 8 → refuse
const c = new Client({ connectionString: url }); await c.connect();
out.f_migrationsBefore = (await c.query('SELECT max(id)::int AS max FROM schema_migrations')).rows[0].max;
await c.query(readFileSync(process.env.DRAFT_0008, 'utf8'));
await c.query(`INSERT INTO schema_migrations (id, name) VALUES (8, '0008_agents.sql')`); await c.end();
s = start(); const code = await new Promise((r) => { const t = setTimeout(() => { s.p.kill('SIGKILL'); r('still running after 20 s'); }, 20000); s.p.once('exit', (x) => { clearTimeout(t); r(x); }); });
out.f_restartWith0008 = { exitCode: code, refused: /DB_NEWER_THAN_CODE/.test(s.log()), line: (s.log().match(/[^\n]*DB_NEWER_THAN_CODE[^\n]*/)?.[0] ?? '').slice(0, 400) };
console.log(JSON.stringify(out, null, 1));
