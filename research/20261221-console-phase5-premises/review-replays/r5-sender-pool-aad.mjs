// r5 (reviewer, r3 diff check): two seams the r3 fixes add on PostgreSQL.
// (A) D10 + D14: the sender polls due rows "with FOR UPDATE SKIP LOCKED" on the jobs leader, and the jobs use the
//     request pool (`jobs/runner.ts` passes `d.pool`; `db/pool.ts`: max 20, 2 s wait → DB_BUSY 503). If a send holds
//     its row lock (an open transaction, so a pooled connection) for the 5 s deadline, 16 in-flight sends leave 4
//     connections for ingest. Model: pg.Pool({max:20, connectionTimeoutMillis:2000}); 16 "sends" each BEGIN, lock one
//     due row FOR UPDATE SKIP LOCKED, wait 5 s, COMMIT; meanwhile 12 concurrent "ingests" each hold a connection
//     150 ms, for 5 s. Compare with claim-and-release (UPDATE … SET lease, COMMIT, then send without a connection).
// (B) D7: the AAD carries "projects.created_at ISO". timestamptz keeps microseconds; node-pg's Date keeps ms, and
//     SQL text forms differ. Shows which spellings a writer (server, `secrets rotate` CLI, a restore) could produce.
// usage (embedded PG running): PGHOST=127.0.0.1 PGPORT=55432 PGUSER=postgres PGDATABASE=rv5_r3_r5 node r5-sender-pool-aad.mjs
import pg from 'pg';
console.log('node', process.version);
const admin = new pg.Client(); await admin.connect();
await admin.query('DROP TABLE IF EXISTS d; CREATE TABLE d (id int PRIMARY KEY, status text, lease timestamptz)');
await admin.query("INSERT INTO d SELECT g, 'pending', NULL FROM generate_series(1, 16) g");
async function scenario(holdTxn) {
  await admin.query("UPDATE d SET status = 'pending', lease = NULL");
  const pool = new pg.Pool({ max: 20, connectionTimeoutMillis: 2000 }); pool.on('error', () => {});
  const sends = Array.from({ length: 16 }, async () => {
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      const r = await c.query("SELECT id FROM d WHERE status = 'pending' ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED");
      if (!holdTxn) { await c.query("UPDATE d SET status = 'sending', lease = now() + interval '30 s' WHERE id = $1", [r.rows[0].id]); await c.query('COMMIT'); c.release(); }
      await new Promise((res) => setTimeout(res, 5000)); // the HTTP send, up to its 5 s deadline
      if (holdTxn) { await c.query("UPDATE d SET status = 'delivered' WHERE id = $1", [r.rows[0].id]); await c.query('COMMIT'); c.release(); }
      else await pool.query("UPDATE d SET status = 'delivered' WHERE id = $1", [r.rows[0].id]);
      return r.rows[0].id;
    } catch (e) { return `err ${e.message}`; }
  });
  await new Promise((res) => setTimeout(res, 200));
  const waits = []; let busy = 0; const t0 = Date.now();
  await Promise.all(Array.from({ length: 12 }, async () => {
    while (Date.now() - t0 < 5000) {
      const a = Date.now();
      try { const c = await pool.connect(); waits.push(Date.now() - a); try { await c.query('SELECT pg_sleep(0.15)'); } finally { c.release(); } }
      catch { busy++; }
    }
  }));
  const ids = await Promise.all(sends); waits.sort((x, y) => x - y);
  const q = (p) => waits[Math.min(waits.length - 1, Math.floor(p * waits.length))] ?? 'n/a';
  console.log(`A ${holdTxn ? 'lock held during the send (txn open)' : 'claim + lease, then send without a connection'}: ingest requests ${waits.length} ok, ${busy} DB_BUSY (pool wait > 2 s); acquire wait p50 ${q(0.5)} p99 ${q(0.99)} ms; distinct rows sent ${new Set(ids).size}/16`);
  await pool.end();
}
await scenario(true);
await scenario(false);
await admin.query('DROP TABLE IF EXISTS pr; CREATE TABLE pr (id text PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now())');
await admin.query("INSERT INTO pr (id) VALUES ('p1')");
const r = (await admin.query("SELECT created_at, created_at::text AS t, to_json(created_at)#>>'{}' AS j, to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') AS ms FROM pr")).rows[0];
console.log('B created_at spellings: node-pg Date.toISOString()', r.created_at.toISOString(), '| ::text', r.t, '| to_json', r.j, '| to_char ms UTC', r.ms);
console.log('B equal to toISOString(): ::text', r.t === r.created_at.toISOString(), '| to_json', r.j === r.created_at.toISOString(), '| to_char ms', r.ms === r.created_at.toISOString());
await admin.query('DROP TABLE d; DROP TABLE pr'); await admin.end();
