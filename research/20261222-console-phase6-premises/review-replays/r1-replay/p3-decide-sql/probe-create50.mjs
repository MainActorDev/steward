// p3b (plan S3): 50 concurrent creates of the same (project, span), 20 rounds, comparing
//  A: INSERT … ON CONFLICT DO NOTHING RETURNING + UNION re-select (p3's form)  vs
//  B: INSERT … ON CONFLICT … DO UPDATE SET project_id = EXCLUDED.project_id RETURNING id, (xmax = 0) AS created (the plan's D5)
// Counted: answers with NO row (the caller would get nothing back), rows created per round, distinct ids returned.
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const require = createRequire(fileURLToPath(new URL('../../../../../console/server/package.json', import.meta.url)));
const { Pool, Client } = require('pg');
const BASE = process.env.PG_URL ?? 'postgres://postgres@127.0.0.1:55432/postgres'; const DB = `rv6_create50_${Date.now().toString(36)}`;
const a = new Client({ connectionString: BASE }); await a.connect(); await a.query(`CREATE DATABASE ${DB}`); await a.end();
const pool = new Pool({ connectionString: BASE.replace(/\/[^/]*$/, `/${DB}`), max: 50 });
await pool.query(`CREATE TABLE approvals (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), project_id text NOT NULL, span_id text NOT NULL, UNIQUE (project_id, span_id))`);
const A = `WITH ins AS (INSERT INTO approvals (project_id, span_id) VALUES ('p', $1) ON CONFLICT (project_id, span_id) DO NOTHING RETURNING id, true AS created)
  SELECT id, created FROM ins UNION ALL SELECT id, false FROM approvals WHERE project_id = 'p' AND span_id = $1 AND NOT EXISTS (SELECT 1 FROM ins)`;
const B = `INSERT INTO approvals (project_id, span_id) VALUES ('p', $1) ON CONFLICT (project_id, span_id) DO UPDATE SET project_id = EXCLUDED.project_id RETURNING id, (xmax = 0) AS created`;
const out = {};
for (const [name, sql] of [['A_do_nothing_reselect', A], ['B_do_update_xmax', B]]) {
  let noRow = 0, created = 0, multiId = 0;
  for (let round = 0; round < 20; round++) {
    const span = `${name}-${round}`;
    const res = await Promise.all(Array.from({ length: 50 }, () => pool.query(sql, [span])));
    noRow += res.filter((r) => r.rowCount === 0).length;
    created += res.filter((r) => r.rows[0]?.created).length;
    if (new Set(res.filter((r) => r.rowCount).map((r) => r.rows[0].id)).size > 1) multiId++;
  }
  out[name] = { rounds: 20, callsPerRound: 50, answersWithNoRow: noRow, createdTotal: created, roundsWithMoreThanOneId: multiId };
}
console.log(JSON.stringify(out, null, 1)); await pool.end();
