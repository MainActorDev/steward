// p12: r4 claims on PostgreSQL 17 with node-pg (pool max 20, 2 s wait, like console/server/src/db/pool.ts).
// A) N1: 16 webhook sends to hanging receivers (deadline 2 s here, 5 s in the plan) run in a loop for 6 s while
//    12 concurrent "ingests" (a short insert transaction + 150 ms of in-transaction work, like a batch write) run.
//    modes: baseline (no sender) | break: lock the row and send inside the transaction (connection held) |
//    fix: claim (short tx: status 'sending', lease_until) → send with no connection → record (short statement).
// B) N1 lease: a claimed row whose lease expired is claimed again, with the same message id (at-least-once).
// C) N2: AAD spellings of created_at across session time zones: toISOString (ms) vs ::text vs epoch microseconds.
// usage: PGHOST.. PGDATABASE=<fresh db> node p12-sender-claim-aad-r4.mjs
import pg from 'pg'; import http from 'node:http';
const pool = new pg.Pool({ max: 20, connectionTimeoutMillis: 2000 });
const hang = http.createServer(() => {}); await new Promise((r) => hang.listen(0, '127.0.0.1', r));
const send = () => new Promise((res) => { const q = http.request({ host: '127.0.0.1', port: hang.address().port, method: 'POST', agent: new http.Agent({ keepAlive: false }), signal: AbortSignal.timeout(2000) }, (s) => { s.resume(); s.on('end', res); }); q.on('error', () => res()); q.end('{}'); });
await pool.query(`CREATE TABLE ing (id bigserial PRIMARY KEY, v text);
  CREATE TABLE d (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), project text, status text NOT NULL, lease_until timestamptz, next_attempt_at timestamptz NOT NULL DEFAULT now(), attempt int NOT NULL DEFAULT 0);
  INSERT INTO d (project, status) SELECT 'p' || g, 'pending' FROM generate_series(1, 16) g;`);
const pct = (a, x) => (a.length ? a.sort((m, n) => m - n)[Math.floor(x * (a.length - 1))].toFixed(0) : '-');
async function run(mode) {
  await pool.query(`UPDATE d SET status = 'pending', lease_until = NULL, next_attempt_at = now(), attempt = 0`);
  const end = Date.now() + 6000; const waits = []; let done = 0, busy = 0;
  const ingest = async () => { while (Date.now() < end) { const t0 = performance.now(); let c; try { c = await pool.connect(); } catch { busy++; continue; } waits.push(performance.now() - t0);
    try { await c.query('BEGIN'); await c.query(`INSERT INTO ing (v) VALUES ('x')`); await c.query('SELECT pg_sleep(0.15)'); await c.query('COMMIT'); done++; } finally { c.release(); } } };
  const senderHeld = async (proj) => { while (Date.now() < end) { const c = await pool.connect(); try { await c.query('BEGIN');
    const r = await c.query(`SELECT id FROM d WHERE project = $1 AND status = 'pending' AND next_attempt_at <= now() FOR UPDATE SKIP LOCKED`, [proj]);
    if (r.rows[0]) { await send(); await c.query(`UPDATE d SET attempt = attempt + 1 WHERE id = $1`, [r.rows[0].id]); } await c.query('COMMIT'); } finally { c.release(); } } };
  const senderClaim = async (proj) => { while (Date.now() < end) {
    const r = await pool.query(`UPDATE d SET status = 'sending', lease_until = now() + interval '30 seconds', attempt = attempt + 1
      WHERE id IN (SELECT id FROM d WHERE project = $1 AND (status = 'pending' AND next_attempt_at <= now() OR status = 'sending' AND lease_until < now()) FOR UPDATE SKIP LOCKED LIMIT 1) RETURNING id`, [proj]);
    if (!r.rows[0]) { await new Promise((s) => setTimeout(s, 50)); continue; }
    await send(); // no connection held here
    await pool.query(`UPDATE d SET status = 'pending', lease_until = NULL, next_attempt_at = now() WHERE id = $1 AND status = 'sending'`, [r.rows[0].id]); } };
  const senders = mode === 'baseline' ? [] : Array.from({ length: 16 }, (_, i) => (mode === 'held' ? senderHeld : senderClaim)(`p${i + 1}`));
  await Promise.all([...Array.from({ length: 12 }, ingest), ...senders]);
  console.log(`  ${mode.padEnd(28)} ingests ${String(done).padStart(4)} | pool wait p50 ${pct(waits, 0.5)} ms p99 ${pct(waits, 0.99)} ms | DB_BUSY ${busy}`);
}
console.log('node', process.version, '| A: 16 hanging receivers (2 s deadline) + 12 concurrent ingests for 6 s, pool max 20');
for (const m of ['baseline', 'held (break: lock during send)', 'claim / send / record (fix)']) await run(m.startsWith('held') ? 'held' : m.startsWith('claim') ? 'claim' : 'baseline');
// B: lease expiry → re-claimed, same id
await pool.query(`UPDATE d SET status = 'sending', lease_until = now() - interval '1 second' WHERE project = 'p1'`);
const again = await pool.query(`UPDATE d SET status = 'sending', lease_until = now() + interval '30 seconds', attempt = attempt + 1 WHERE id IN (SELECT id FROM d WHERE status = 'sending' AND lease_until < now() FOR UPDATE SKIP LOCKED) RETURNING id, project`);
const live = await pool.query(`SELECT count(*)::int n FROM d WHERE status = 'sending' AND lease_until < now()`);
console.log('B expired lease re-claimed:', JSON.stringify(again.rows.map((r) => r.project)), '| same id kept (at-least-once, same webhook-id):', again.rows.length === 1, '| expired leases left:', live.rows[0].n);
// C: AAD spelling of created_at
await pool.query(`CREATE TABLE pr (id text PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT clock_timestamp())`); await pool.query(`INSERT INTO pr (id) VALUES ('p1')`);
const CREATED_US = `(extract(epoch FROM created_at) * 1000000)::bigint::text`; // the planned shared SQL fragment
for (const tz of ['UTC', 'Asia/Jakarta']) { const c = await pool.connect(); try { await c.query(`SET TIME ZONE '${tz}'`);
  const r = await c.query(`SELECT created_at, created_at::text AS t, ${CREATED_US} AS us FROM pr WHERE id = 'p1'`); const x = r.rows[0];
  console.log(`C session ${tz.padEnd(12)} toISOString ${x.created_at.toISOString()} | ::text ${x.t} | epoch µs ${x.us}`); } finally { c.release(); } }
await pool.end(); hang.closeAllConnections(); hang.close();
