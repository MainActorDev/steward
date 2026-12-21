// Phase-4 r3 probe P7: which fields that the REAL Console 0.1.0 already accepts can carry U+0000 or a lone surrogate,
// and what that does (review H1: does a 0.1.0 hardening release need to come first?). Also models the 4.0b fix: a
// per-item walk over every string (keys and values) that flags NUL or an unpaired surrogate, before any SQL.
// r4 (diff-check N1, N6): the model check is split. IDENTITY fields (the envelope ids, type, v, sessionId, agent.*,
// name, tool, invocationId, workflowId, requestedModel, served.*, status, errorCode) and every KEY are refused; every
// other string value (free text: decisions[].*, stopReason, extra attribute values, unknown types' values) is
// sanitised to U+FFFD and counted. The sanitised event is then posted to the real 0.1.0 server to show it is stored
// with its usage row. Posts are paced (60 ms) and the batch case uses a fresh key, so the per-key bucket (20/s, burst
// 40, console/server/src/ingest/bucket.ts:5) never answers 429.
// Run: PATH=<pg17 bin>:$PATH node p7-poison-fields-probe.mjs <repo> <maintenance pg url>
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';

const [repo, adminUrl] = process.argv.slice(2);
const require = createRequire(`${repo}/console/server/package.json`);
const pg = require('pg');
const out = [];
const log = (s) => { out.push(s); console.log(s); };
const freePort = () => new Promise((r) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
const db = `p7_${Date.now()}`;
const admin = new pg.Client({ connectionString: adminUrl });
await admin.connect();
await admin.query(`CREATE DATABASE ${db}`);
await admin.end();
const dbUrl = adminUrl.replace(/\/[^/]*$/, `/${db}`);
const port = await freePort();
const origin = `http://127.0.0.1:${port}`;
const env = { PATH: process.env.PATH, HOME: process.env.HOME, DATABASE_URL: dbUrl, STEWARD_CONSOLE_PORT: String(port), STEWARD_CONSOLE_HOST: '127.0.0.1', STEWARD_CONSOLE_JOBS: 'off', STEWARD_CONSOLE_LOGINS: 'off', STEWARD_CONSOLE_LOG_LEVEL: 'warn' };
const srv = spawn(process.execPath, ['--import', 'tsx', 'bin/steward-console.ts', 'serve'], { cwd: `${repo}/console/server`, env, stdio: ['ignore', 'pipe', 'pipe'] });
let srvLog = '';
srv.stdout.on('data', (d) => { srvLog += d; });
srv.stderr.on('data', (d) => { srvLog += d; });

/** the r3 check (model): true when any string (key or value) holds U+0000 or an unpaired surrogate */
const bad = (str) => str.includes('\u0000') || !str.isWellFormed();
function poisoned(v) {
  if (typeof v === 'string') return bad(v);
  if (Array.isArray(v)) return v.some(poisoned);
  if (v && typeof v === 'object') return Object.entries(v).some(([k, x]) => poisoned(k) || poisoned(x));
  return false;
}
/** the r4 split (model): 'refuse' when a key or an identity field is poisoned; otherwise free text is sanitised */
const IDENTITY = new Set(['type', 'v', 'ts', 'projectId', 'traceId', 'spanId', 'parentSpanId', 'runId', 'sessionId', 'name', 'tool', 'invocationId', 'workflowId', 'requestedModel', 'status', 'errorCode']);
const IDENTITY_OBJECTS = new Set(['agent', 'served']);
function classify(ev) {
  let refuse = false; let sanitized = 0;
  const walk = (v, top, inIdObj) => {
    if (typeof v === 'string') { if (bad(v)) { if (inIdObj || (top != null && IDENTITY.has(top))) refuse = true; else { sanitized++; } } return v.replace(/\u0000/g, '\ufffd').toWellFormed(); }
    if (Array.isArray(v)) return v.map((x) => walk(x, null, inIdObj));
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => { if (bad(k)) refuse = true; return [k, walk(x, top === undefined ? k : null, inIdObj || (top === undefined && IDENTITY_OBJECTS.has(k)))]; }));
    return v;
  };
  const clean = walk(ev, undefined, false);
  return { verdict: refuse ? 'refuse' : sanitized ? 'sanitise' : 'clean', sanitized, clean };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

try {
  for (let i = 0; ; i++) {
    try { const r = await fetch(`${origin}/readyz`); if (r.ok) break; } catch { /* not up */ }
    if (i > 300) throw new Error(`server not ready: ${srvLog.slice(-500)}`);
    await new Promise((r) => setTimeout(r, 100));
  }
  const api = async (method, path, body) => {
    const r = await fetch(`${origin}${path}`, { method, headers: { 'content-type': 'application/json', origin }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  await api('POST', '/api/projects', { id: 'p7', name: 'p7' });
  const k = await api('POST', '/api/projects/p7/keys', { label: 'p7' });
  let key = k.body?.secret ?? k.body?.key?.secret ?? k.body?.token;
  const post = async (events, exporter) => {
    await sleep(60);
    const r = await fetch(`${origin}/v1/events`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` }, body: JSON.stringify(exporter ? { events, exporter } : { events }) });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  const hex = (n) => randomBytes(n / 2).toString('hex');
  const base = () => ({ v: 1, ts: Date.now(), projectId: 'p7', traceId: hex(32), spanId: hex(16), runId: hex(16) });
  const T = {
    'run.start': () => ({ ...base(), type: 'run.start', name: 'agent.run', sessionId: 'sess_1', agent: { id: 'writer', version: '1' } }),
    'run.end': () => ({ ...base(), type: 'run.end', name: 'agent.run', status: 'ok', hops: 1, ms: 5, stopReason: 'stop', errorCode: 'E_X' }),
    'model.end': () => ({ ...base(), type: 'model.end', name: 'model.call', hop: 0, requestedModel: 'm', status: 'ok', ms: 2, served: { model: 'm', kind: 'k', modelId: 'id', provider: 'p' }, usage: { input: 1, cacheRead: 0, cacheWrite: 0, output: 1 }, cost: { usd: null, priced: false }, decisions: [{ hook: 'h', action: 'allow', reason: 'r' }] }),
    'tool.end': () => ({ ...base(), type: 'tool.end', name: 'tool.call', hop: 0, tool: 'read', invocationId: 'c1', status: 'ok', argBytes: 1, resultBytes: 1, ms: 1 }),
    'workflow.start': () => ({ ...base(), type: 'workflow.start', name: 'wf', workflowId: 'wf1' }),
    'x.unknown': () => ({ ...base(), type: 'x.unknown', note: 'n' }),
  };
  const paths = {
    'run.start': ['name', 'sessionId', 'agent.id', 'agent.version', 'extraField', 'key:extra'],
    'run.end': ['status', 'errorCode', 'stopReason'],
    'model.end': ['requestedModel', 'served.model', 'served.provider', 'served.modelId', 'decisions.0.reason'],
    'tool.end': ['tool', 'invocationId'],
    'workflow.start': ['workflowId'],
    'x.unknown': ['note', 'type'],
  };
  const set = (o, path, val) => {
    if (path.startsWith('key:')) { o[`k${val}`] = 'x'; return o; }
    const ks = path.split('.'); let t = o;
    for (const k2 of ks.slice(0, -1)) t = t[k2];
    t[ks.at(-1)] = path === 'type' ? `x.unk${val}` : `a${val}b`;
    return o;
  };
  const rows = [];
  for (const [type, ps] of Object.entries(paths)) {
    for (const p of ps) {
      for (const [label, ch] of [['NUL', '\u0000'], ['lone surrogate', '\ud800']]) {
        const ev = set(T[type](), p, ch);
        const r = await post([ev]);
        rows.push({ field: `${type} ${p}`, label, http: `${r.status}${r.body?.code ? ` ${r.body.code}` : ''}`, flagged: poisoned(ev), r4: classify(ev).verdict });
      }
    }
  }
  for (const [label, ch] of [['NUL', '\u0000'], ['lone surrogate', '\ud800']]) {
    const r = await post([T['run.start']()], { dropped: 0, rejected: 0, sdkVersion: `0.9${ch}`, instanceId: 'abc' });
    rows.push({ field: 'exporter block sdkVersion', label, http: `${r.status}${r.body?.code ? ` ${r.body.code}` : ''}`, flagged: poisoned({ sdkVersion: `0.9${ch}` }), r4: 'block ignored' });
  }
  const bad = rows.filter((r) => !r.http.startsWith('200'));
  for (const r of rows) log(`field ${r.field.padEnd(34)} ${r.label.padEnd(15)} -> ${r.http.padEnd(20)} r3 check flags it: ${String(r.flagged).padEnd(5)} r4 split: ${r.r4}`);
  const by = {}; for (const r of rows) by[r.r4] = (by[r.r4] ?? 0) + 1;
  log(`r4 split over the ${rows.length} cases: ${JSON.stringify(by)}`);
  log(`SUMMARY: ${bad.length}/${rows.length} poisoned single-event posts fail the whole batch on 0.1.0; the model check flags ${rows.filter((r) => r.flagged).length}/${rows.length}`);

  // one poisoned event in front of 50 valid ones (a fresh key: the bucket cannot answer 429)
  const k2 = await api('POST', '/api/projects/p7/keys', { label: 'p7-batch' });
  key = k2.body?.secret ?? k2.body?.key?.secret ?? k2.body?.token;
  await sleep(1100);
  const good = Array.from({ length: 50 }, () => T['run.start']());
  const head = set(T['tool.end'](), 'tool', '\u0000');
  const r = await post([head, ...good]);
  const c = new pg.Client({ connectionString: dbUrl }); await c.connect();
  const n = (await c.query(`SELECT count(*)::int n FROM spans WHERE project_id = 'p7' AND span_id = ANY($1::text[])`, [good.map((g) => g.spanId)])).rows[0].n;
  log(`batch [poisoned tool.end, 50 valid run.start] on 0.1.0 -> HTTP ${r.status} ${r.body?.code ?? ''}; valid events stored: ${n}/50`);
  // model of the 4.0b validator over that batch: which items it would refuse
  log(`model check over that batch: refuses index ${[head, ...good].map((e, i) => (poisoned(e) ? i : -1)).filter((i) => i >= 0).join(',')} only`);
  // r4 (N1): a model.end whose decisions[0].reason holds a lone surrogate (an interceptor sliced an emoji)
  const me = T['model.end'](); me.decisions[0].reason = `blocked: ${'\ud83d\ude00'.repeat(3).slice(0, 5)}`;
  const cm = classify(me);
  const raw = await post([me]);
  const san = await post([cm.clean]);
  const sp = (await c.query(`SELECT count(*)::int n, max(attrs::text) a FROM spans WHERE project_id = 'p7' AND span_id = $1`, [me.spanId])).rows[0];
  const us = (await c.query(`SELECT count(*)::int n FROM usage WHERE project_id = 'p7' AND span_id = $1`, [me.spanId])).rows[0].n;
  log(`N1: model.end with a lone surrogate in decisions[0].reason: 0.1.0 as sent -> HTTP ${raw.status} ${raw.body?.code ?? ''}; r4 split: ${cm.verdict} (${cm.sanitized} sanitised); the sanitised event on 0.1.0 -> HTTP ${san.status}; span stored ${sp.n}, usage row ${us}, reason stored with U+FFFD: ${(sp.a ?? '').includes('\ufffd')}`);
  // cost of the walk over a 1 MiB batch of 1,000 events with ~1 KiB of strings each
  const big = Array.from({ length: 1000 }, () => ({ ...T['model.end'](), extra: 'x'.repeat(900), nested: { a: ['y'.repeat(20), { b: 'z' }] } }));
  const t0 = performance.now(); let f = 0; for (let i = 0; i < 20; i++) f += big.filter(poisoned).length;
  log(`walk cost: 1,000 events (~${(Buffer.byteLength(JSON.stringify(big)) / 1024).toFixed(0)} KiB) -> ${((performance.now() - t0) / 20).toFixed(2)} ms per batch (flagged ${f})`);
  const t1 = performance.now(); for (let i = 0; i < 20; i++) big.forEach(classify);
  log(`r4 split walk cost (rebuilds each event): ${((performance.now() - t1) / 20).toFixed(2)} ms per batch`);
  // does a text column take a lone surrogate silently? (node-pg encodes it as U+FFFD)
  await c.query('CREATE TEMP TABLE t (s text)');
  await c.query('INSERT INTO t VALUES ($1)', ['a\ud800b']);
  const back = (await c.query('SELECT s FROM t')).rows[0].s;
  log(`text column, lone surrogate in: stored as ${JSON.stringify(back)} (U+FFFD = ${back.includes('\ufffd')})`);
  await c.end();
} finally {
  srv.kill('SIGTERM');
}
