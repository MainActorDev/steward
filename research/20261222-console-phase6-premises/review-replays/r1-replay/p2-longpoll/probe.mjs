// p2: 200 approval long-polls on the real Fastify + pg pool (max 20, 2 s wait) — no held DB connection vs held (break);
// wake by in-process registry vs LISTEN/NOTIFY; the 201st poll gets 503; ingest-like queries alongside.
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const require = createRequire(fileURLToPath(new URL('../../../../../console/server/package.json', import.meta.url)));
const Fastify = require('fastify'); const { Pool, Client } = require('pg');
const BASE = process.env.PG_URL ?? 'postgres://postgres@127.0.0.1:55432/postgres';
const DB = process.env.P6_DB ?? 'rv6_longpoll';
const MODE = process.argv[2] ?? 'nohold'; // nohold | hold
const WAKE = process.argv[3] ?? 'inproc'; // inproc | notify
const N = 200, CAP = 200, WAIT_S = 6;
const admin = new Client({ connectionString: BASE }); await admin.connect();
const ex = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [DB]);
if (ex.rowCount === 0) await admin.query(`CREATE DATABASE ${DB}`);
await admin.end();
const url = BASE.replace(/\/[^/]*$/, `/${DB}`);
const pool = new Pool({ connectionString: url, max: 20, connectionTimeoutMillis: 2000, statement_timeout: 10000, application_name: 'p6probe' });
pool.on('error', () => {});
await pool.query(`CREATE TABLE IF NOT EXISTS approvals (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), state text NOT NULL DEFAULT 'pending', expires_at timestamptz NOT NULL, decided_at timestamptz)`);
await pool.query('TRUNCATE approvals');
const ids = (await pool.query(`INSERT INTO approvals (expires_at) SELECT now() + interval '30 min' FROM generate_series(1, ${N + 1}) RETURNING id`)).rows.map((r) => r.id);

const waiters = new Map(); let open = 0, refused = 0, dbBusy = 0;
const wake = (id) => { const s = waiters.get(id); if (s) for (const f of s) f(); };
let listener = null;
if (WAKE === 'notify') { listener = new Client({ connectionString: url, application_name: 'p6listen' }); await listener.connect(); await listener.query('LISTEN approvals'); listener.on('notification', (m) => wake(m.payload)); }
const readRow = async (c, id) => (await c.query('SELECT state FROM approvals WHERE id = $1', [id])).rows[0];
const app = Fastify();
app.get('/v1/approvals/:id', async (req, reply) => {
  if (open >= CAP) { refused++; return reply.code(503).header('retry-after', '2').send({ code: 'APPROVAL_WAITS_FULL' }); }
  open++;
  try {
    const id = req.params.id; const until = Date.now() + WAIT_S * 1000;
    if (MODE === 'hold') { // break: keeps one pooled client for the whole wait
      let c; try { c = await pool.connect(); } catch { dbBusy++; return reply.code(503).send({ code: 'DB_BUSY' }); }
      try { for (;;) { const r = await readRow(c, id); if (r.state !== 'pending' || Date.now() >= until) return r; await new Promise((f) => setTimeout(f, 50)); } } finally { c.release(); }
    }
    let r = await readRow(pool, id); if (r.state !== 'pending') return r;
    await new Promise((resolve) => {
      const done = () => { clearTimeout(t); req.raw.off('close', done); const s = waiters.get(id); s?.delete(done); if (s?.size === 0) waiters.delete(id); resolve(); };
      const t = setTimeout(done, until - Date.now());
      req.raw.on('close', done);
      if (!waiters.has(id)) waiters.set(id, new Set()); waiters.get(id).add(done);
    });
    r = await readRow(pool, id); return r;
  } catch (e) { if (/timeout exceeded when trying to connect/.test(String(e?.message))) { dbBusy++; return reply.code(503).send({ code: 'DB_BUSY' }); } throw e; }
  finally { open--; }
});
app.post('/decide/:id', async (req) => {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const r = await c.query(`UPDATE approvals SET state = 'approved', decided_at = now() WHERE id = $1 AND state = 'pending' AND expires_at > now() RETURNING id`, [req.params.id]);
    if (WAKE === 'notify' && r.rowCount) await c.query(`SELECT pg_notify('approvals', $1)`, [req.params.id]);
    await c.query('COMMIT');
    if (WAKE === 'inproc' && r.rowCount) wake(req.params.id);
    return { won: r.rowCount };
  } finally { c.release(); }
});
await app.listen({ port: 0, host: '127.0.0.1' });
const base = `http://127.0.0.1:${app.server.address().port}`;
const q = (a) => { const s = [...a].sort((x, y) => x - y); return { n: s.length, p50: s[Math.floor(s.length * 0.5)], p99: s[Math.min(s.length - 1, Math.floor(s.length * 0.99))], max: s.at(-1) }; };

const t0 = Date.now(); const answeredAt = new Map();
// opened in 10 batches of 20, 25 ms apart: macOS's accept backlog (kern.ipc.somaxconn = 128) resets a burst of 200
// simultaneous connects (chunk-2 finding; Linux defaults to 4096). Real apps do not open 200 polls in the same tick.
const pace = (i) => new Promise((f) => setTimeout(f, Math.floor(i / 20) * 25));
const polls = ids.slice(0, N).map((id, i) => pace(i).then(() => fetch(`${base}/v1/approvals/${id}`).then(async (r) => { answeredAt.set(id, Date.now()); return { status: r.status, body: await r.json() }; }).catch((e) => ({ status: 'fetch-failed', body: { code: String(e?.cause?.code ?? e) } }))));
await new Promise((f) => setTimeout(f, 1000));
let extraStatus; try { const extra = await fetch(`${base}/v1/approvals/${ids[N]}`); extraStatus = extra.status; await extra.text(); } catch (e) { extraStatus = 'fetch-failed'; }
const act = (await admin2()).rows;
async function admin2() { const c = new Client({ connectionString: url }); await c.connect(); const r = await c.query(`SELECT state, count(*)::int AS n FROM pg_stat_activity WHERE application_name = 'p6probe' GROUP BY state`); await c.end(); return r; }
// ingest-like work while 200 polls wait: 100 short queries, 10 at a time
const lat = []; let ingestFail = 0;
for (let b = 0; b < 10; b++) await Promise.all(Array.from({ length: 10 }, async () => { const s = Date.now(); try { await pool.query('SELECT pg_sleep(0.005)'); lat.push(Date.now() - s); } catch { ingestFail++; } }));
const poolDuring = { total: pool.totalCount, idle: pool.idleCount, waiting: pool.waitingCount, openPolls: open };
// decide all 200; measure decide -> poll answer
const decidedAt = new Map();
for (const id of ids.slice(0, N)) { const s = Date.now(); await fetch(`${base}/decide/${id}`, { method: 'POST' }).then((r) => r.text()).catch(() => ''); decidedAt.set(id, s); }
const res = await Promise.all(polls);
const wakeLat = ids.slice(0, N).map((id) => (answeredAt.get(id) ?? 0) - decidedAt.get(id));
const statuses = {}; for (const r of res) { const k = `${r.status}:${r.body.state ?? r.body.code}`; statuses[k] = (statuses[k] ?? 0) + 1; }
console.log(JSON.stringify({ mode: MODE, wake: WAKE, polls: N, cap: CAP, extraPollStatus: extraStatus, pgActivityWhileWaiting: act, poolWhileWaiting: poolDuring, ingestLikeQueries: q(lat), ingestFail, decideToAnswerMs: q(wakeLat.filter((x) => x >= 0)), answeredBeforeDecision: wakeLat.filter((x) => x < 0).length, statuses, dbBusy, refused, totalMs: Date.now() - t0 }));
await app.close(); await pool.end(); if (listener) await listener.end();
