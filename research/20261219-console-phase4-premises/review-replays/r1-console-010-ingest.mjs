// Review replay R1 (phase-4 plan review): the REAL Console 0.1.0 server (repo main @ 2f0dc52) on a scratch PostgreSQL 17.
// (a) what 0.1.0 does with a `content` item (plan D3 premise); (b) what a NUL or a lone surrogate in an item does to the
// batch (a premise the plan does not test). Secret-shaped values are assembled at run time (no literal secrets on disk).
// Run from anywhere:  node r1-console-010-ingest.mjs <repo> <maintenance pg url, e.g. postgres://postgres@127.0.0.1:55447/postgres>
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
const db = `r1_${Date.now()}`;
const admin = new pg.Client({ connectionString: adminUrl });
await admin.connect();
await admin.query(`CREATE DATABASE ${db}`);
const dbUrl = adminUrl.replace(/\/[^/]*$/, `/${db}`);
const port = await freePort();
const origin = `http://127.0.0.1:${port}`;
const env = { PATH: process.env.PATH, HOME: process.env.HOME, DATABASE_URL: dbUrl, STEWARD_CONSOLE_PORT: String(port), STEWARD_CONSOLE_HOST: '127.0.0.1', STEWARD_CONSOLE_JOBS: 'off', STEWARD_CONSOLE_LOGINS: 'off', STEWARD_CONSOLE_LOG_LEVEL: 'warn' };
const srv = spawn(process.execPath, ['--import', 'tsx', 'bin/steward-console.ts', 'serve'], { cwd: `${repo}/console/server`, env, stdio: ['ignore', 'pipe', 'pipe'] });
let srvLog = '';
srv.stdout.on('data', (d) => { srvLog += d; });
srv.stderr.on('data', (d) => { srvLog += d; });
try {
  for (let i = 0; ; i++) {
    try { const r = await fetch(`${origin}/readyz`); if (r.ok) break; } catch { /* not up yet */ }
    if (i > 300) throw new Error(`server not ready: ${srvLog.slice(-500)}`);
    await new Promise((r) => setTimeout(r, 100));
  }
  const version = (await (await fetch(`${origin}/healthz`)).json().catch(() => null));
  log(`Console under test: ${repo.split('/').slice(-1)[0]} console/server (healthz ${JSON.stringify(version)}), node ${process.version}`);
  const api = async (method, path, body) => {
    const r = await fetch(`${origin}${path}`, { method, headers: { 'content-type': 'application/json', origin }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  const p = await api('POST', '/api/projects', { id: 'p4review', name: 'p4 review' });
  const k = await api('POST', '/api/projects/p4review/keys', { label: 'review' });
  const key = k.body?.secret ?? k.body?.key?.secret ?? k.body?.token;
  log(`project ${p.status}, key ${k.status} (${key ? 'secret received' : JSON.stringify(k.body).slice(0, 200)})`);
  const post = async (events) => {
    const r = await fetch(`${origin}/v1/events`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` }, body: JSON.stringify({ events }) });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  const hex = (n) => randomBytes(n / 2).toString('hex');
  const alnum = (n) => Array.from(randomBytes(n), (b) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'[b % 62]).join('');
  const secret = ['sk', 'ant', alnum(80)].join('-');
  const env1 = () => ({ v: 1, ts: Date.now(), projectId: 'p4review', traceId: hex(32), spanId: hex(16), runId: hex(16) });
  const content = (text) => ({ ...env1(), type: 'content', kind: 'tool.result', seq: 0, text, bytes: Buffer.byteLength(text), truncated: false, redactions: 0 });

  // (a) a content item on 0.1.0
  const a = await post([content(`the tool printed ${secret} and more`)]);
  const raw = await admin.query('SELECT 1').then(async () => {
    const c = new pg.Client({ connectionString: dbUrl }); await c.connect();
    const r = await c.query(`SELECT type, v, raw::text AS raw, received_at FROM unknown_events WHERE project_id = 'p4review'`);
    const ret = await c.query(`SELECT count(*)::int AS n FROM content_tables_probe_dummy WHERE false`).catch(() => ({ rows: [{ n: 'n/a (no content table in 0.1.0)' }] }));
    await c.end(); return { rows: r.rows, ret: ret.rows[0].n };
  });
  log(`(a) POST one content item -> HTTP ${a.status} ${JSON.stringify(a.body)}`);
  log(`(a) unknown_events rows: ${raw.rows.length}; type=${raw.rows[0]?.type} v=${raw.rows[0]?.v}; raw JSON holds the planted secret: ${raw.rows[0]?.raw.includes(secret)}`);
  const sys = await api('GET', '/api/system');
  log(`(a) /api/system shows unknown events as counts only: ${JSON.stringify(sys.body).includes(secret) ? 'NO - secret in response' : 'yes (secret not in the response)'}`);

  // (b) control characters and lone surrogates (JSON-legal, common in tool output read from binary files)
  const cases = {
    'content text with U+0000 (unknown type on 0.1.0 -> raw jsonb)': [content(`binary\u0000file`)],
    'content text with a lone surrogate \\ud800': [content(`broken \ud800 text`)],
    'known tool.end whose tool name holds U+0000 (pre-existing path)': [{ ...env1(), type: 'tool.end', name: 'tool.call', hop: 1, tool: 'rea\u0000d', argBytes: 1, resultBytes: 1, status: 'ok', ms: 1 }],
    'known run.start whose sessionId holds U+0000 (pre-existing path)': [{ ...env1(), type: 'run.start', name: 'agent.run', sessionId: 's\u0000' }],
  };
  for (const [name, events] of Object.entries(cases)) {
    const codes = [];
    for (let i = 0; i < 3; i++) { const r = await post(events); codes.push(`${r.status}${r.body?.code ? ` ${r.body.code}` : ''}`); }
    log(`(b) ${name}: 3 attempts -> ${codes.join(' | ')}`);
  }
  // the same batch with one good span event in front: does the good event get stored?
  const good = { ...env1(), type: 'run.start', name: 'agent.run' };
  const mixed = await post([good, content(`x\u0000y`)]);
  const c2 = new pg.Client({ connectionString: dbUrl }); await c2.connect();
  const stored = (await c2.query(`SELECT count(*)::int AS n FROM spans WHERE project_id = 'p4review' AND span_id = $1`, [good.spanId])).rows[0].n;
  await c2.end();
  log(`(b) batch [good run.start, content with U+0000] -> HTTP ${mixed.status} ${mixed.body?.code ?? ''}; the good span stored: ${stored === 1}`);
  const warn = srvLog.split('\n').filter((l) => l.includes('ingest write failed')).length;
  log(`(b) server log lines 'ingest write failed': ${warn}; any line holds the planted secret: ${srvLog.includes(secret)}`);

  // (c) the reviewer's alternative to D3's ack handshake: content in its own top-level array of the batch body. 0.1.0
  //     reads only `events` (route.ts:22-29), so it should accept the batch and store none of the content.
  const secret2 = ['sk', 'proj', alnum(60)].join('-');
  const c = await fetch(`${origin}/v1/events`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
    body: JSON.stringify({ events: [{ ...env1(), type: 'run.start', name: 'agent.run' }], content: [content(`second ${secret2}`)] }) });
  const cBody = await c.json().catch(() => null);
  const { execFileSync } = await import('node:child_process');
  const dump = execFileSync('pg_dump', ['--data-only', dbUrl], { maxBuffer: 1 << 26 }).toString('utf8');
  log(`(c) POST { events: [run.start], content: [item] } -> HTTP ${c.status} ${JSON.stringify(cBody)}; pg_dump --data-only holds the second secret: ${dump.includes(secret2)}; holds the (a) secret: ${dump.includes(secret)}`);
} finally {
  srv.kill('SIGTERM');
  await new Promise((r) => srv.once('exit', r));
  await admin.query(`DROP DATABASE IF EXISTS ${db} WITH (FORCE)`);
  await admin.end();
}
