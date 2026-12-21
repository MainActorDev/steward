// p4b: ack-path cost: the month-to-date query run per ingest, 10 concurrent clients x 200 queries (pg from the console's node_modules)
import pg from 'pg';
const pool = new pg.Pool({ host: process.env.PGHOST, port: Number(process.env.PGPORT), database: process.env.PGDATABASE, user: process.env.PGUSER, max: 10 });
const q = `SELECT coalesce(sum(cost_usd),0) s, count(*) FILTER (WHERE NOT priced) u FROM usage WHERE project_id=$1 AND received_at >= date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'`;
for (const label of ['p1 (93K+ rows this month)', 'p2 (~3K rows this month)']) {
  const id = label.split(' ')[0]; const t = [];
  await Promise.all(Array.from({ length: 10 }, async () => { for (let i = 0; i < 200; i++) { const t0 = performance.now(); await pool.query(q, [id]); t.push(performance.now() - t0); } }));
  t.sort((a, b) => a - b); const p = (x) => t[Math.floor(x * (t.length - 1))].toFixed(2);
  console.log(label, 'n', t.length, 'p50', p(0.5), 'p95', p(0.95), 'p99', p(0.99), 'max', t.at(-1).toFixed(2), 'ms');
}
await pool.end();
