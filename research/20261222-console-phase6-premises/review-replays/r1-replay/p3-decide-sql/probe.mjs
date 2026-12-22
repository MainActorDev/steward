// p3: approval rows on PG 17 — idempotent create (SDK resend), one winner for concurrent decisions (double click,
// two admins), audit row only for the winner, a decision after expiry refused, expiry computed on the Console clock,
// and the 30-day deletion query (decided and never-decided rows).
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const require = createRequire(fileURLToPath(new URL('../../../../../console/server/package.json', import.meta.url)));
const { Pool, Client } = require('pg');
const BASE = process.env.PG_URL ?? 'postgres://postgres@127.0.0.1:55432/postgres'; const DB = 'rv6_decide';
const a = new Client({ connectionString: BASE }); await a.connect();
if ((await a.query('SELECT 1 FROM pg_database WHERE datname = $1', [DB])).rowCount === 0) await a.query(`CREATE DATABASE ${DB}`);
await a.end();
const pool = new Pool({ connectionString: BASE.replace(/\/[^/]*$/, `/${DB}`), max: 20 });
await pool.query(`DROP TABLE IF EXISTS approvals; DROP TABLE IF EXISTS audit_log;
CREATE TABLE approvals (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), project_id text NOT NULL, span_id text NOT NULL, tool text NOT NULL,
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','approved','denied','edited','expired','cancelled')),
  created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL, decided_at timestamptz, decider text, UNIQUE (project_id, span_id));
CREATE TABLE audit_log (id bigserial PRIMARY KEY, action text, target_id text, actor text, at timestamptz DEFAULT now());`);
const out = {};
// 1. idempotent create: the same (project, span) posted twice (exporter resend after a lost answer) -> one row, same id
const create = (span, ms) => pool.query(`WITH ins AS (INSERT INTO approvals (project_id, span_id, tool, expires_at) VALUES ('p', $1, 't', now() + make_interval(secs => least(greatest($2::int, 1000), 1800000) / 1000.0)) ON CONFLICT (project_id, span_id) DO NOTHING RETURNING id, true AS created)
  SELECT id, created FROM ins UNION ALL SELECT id, false FROM approvals WHERE project_id = 'p' AND span_id = $1 AND NOT EXISTS (SELECT 1 FROM ins)`, [span, ms]);
const c1 = (await create('s1', 600000)).rows[0], c2 = (await create('s1', 600000)).rows[0];
const conc = await Promise.all(Array.from({ length: 10 }, () => create('s2', 600000)));
out.idempotentCreate = { sameId: c1.id === c2.id, first: c1.created, second: c2.created, concurrent10: { distinctIds: new Set(conc.map((r) => r.rows[0].id)).size, created: conc.filter((r) => r.rows[0].created).length } };
// expiry clamp on the Console clock: asked 45 min -> 30 min; asked 0 -> 1 s
const e45 = (await create('s3', 45 * 60000)).rows[0].id, e0 = (await create('s4', 0)).rows[0].id;
out.expiryClamp = (await pool.query(`SELECT span_id, round(extract(epoch FROM expires_at - created_at))::int AS secs FROM approvals WHERE id IN ($1, $2) ORDER BY span_id`, [e45, e0])).rows;
// 2. concurrent decisions: 20 parallel (approve x10 by A, deny x10 by B) -> exactly one winner, one audit row
const decide = async (id, state, who) => { const c = await pool.connect(); try { await c.query('BEGIN');
  const r = await c.query(`UPDATE approvals SET state = $2, decided_at = now(), decider = $3 WHERE id = $1 AND state = 'pending' AND expires_at > now() RETURNING state`, [id, state, who]);
  if (r.rowCount) await c.query(`INSERT INTO audit_log (action, target_id, actor) VALUES ('approval_decided', $1, $2)`, [id, who]);
  await c.query('COMMIT');
  if (r.rowCount) return { won: true, state };
  const cur = (await c.query('SELECT state, decider, expires_at <= now() AS expired FROM approvals WHERE id = $1', [id])).rows[0];
  return { won: false, current: cur.expired && cur.state === 'pending' ? 'expired' : cur.state, sameAsAsked: cur.state === state && cur.decider === who };
} finally { c.release(); } };
const res = await Promise.all([...Array.from({ length: 10 }, () => decide(c1.id, 'approved', 'A')), ...Array.from({ length: 10 }, () => decide(c1.id, 'denied', 'B'))]);
out.concurrentDecisions = { winners: res.filter((r) => r.won).length, losers: res.filter((r) => !r.won).length, auditRows: (await pool.query(`SELECT count(*)::int n FROM audit_log WHERE target_id = $1`, [c1.id])).rows[0].n,
  loserAnswers: res.filter((r) => !r.won).reduce((m, r) => { const k = `${r.current}/sameAsAsked=${r.sameAsAsked}`; m[k] = (m[k] ?? 0) + 1; return m; }, {}) };
// 3. decision after expiry: refused, row reported expired
const ex = (await pool.query(`INSERT INTO approvals (project_id, span_id, tool, expires_at) VALUES ('p', 's5', 't', now() - interval '1 s') RETURNING id`)).rows[0].id;
out.afterExpiry = await decide(ex, 'approved', 'A');
// 4. 30-day deletion: decided 31 d ago, decided 29 d ago, never decided expired 31 d ago, pending (fresh)
await pool.query(`INSERT INTO approvals (project_id, span_id, tool, state, created_at, expires_at, decided_at) VALUES
 ('p','d31','t','approved', now() - interval '31 days', now() - interval '31 days' + interval '10 min', now() - interval '31 days'),
 ('p','d29','t','denied',   now() - interval '29 days', now() - interval '29 days' + interval '10 min', now() - interval '29 days'),
 ('p','x31','t','pending',  now() - interval '31 days', now() - interval '31 days' + interval '10 min', NULL)`);
const del = await pool.query(`DELETE FROM approvals WHERE ctid IN (SELECT ctid FROM approvals WHERE coalesce(decided_at, expires_at) < now() - interval '30 days' LIMIT 1000) RETURNING span_id`);
out.retention30d = { deleted: del.rows.map((r) => r.span_id).sort(), kept: (await pool.query(`SELECT span_id FROM approvals WHERE span_id IN ('d29','s1','s2')`)).rows.map((r) => r.span_id).sort() };
console.log(JSON.stringify(out, null, 1));
await pool.end();
