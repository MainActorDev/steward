// rv-p13: the 21st-alias cap (plan r3 V8 class): 20 concurrent first moves of NEW aliases when 19 exist, 10 rounds.
//  L: lock first — SELECT … FOR UPDATE on the agents row, count, then INSERT … ON CONFLICT DO UPDATE
//  I: the plan's literal order — INSERT … ON CONFLICT DO UPDATE first ("after the alias insert's conflict check"),
//     then SELECT … FOR UPDATE on the agents row and count. The insert's FK check holds FOR KEY SHARE on the agents
//     row, which FOR UPDATE conflicts with.
// Env: STEWARD_REPO, PG_URL, DRAFT_R3. Usage: node rv-p13-alias-cap.mjs
import { createRequire } from 'node:module';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
const repo = process.env.STEWARD_REPO;
const require = createRequire(join(repo, 'console/server/package.json'));
const pg = require('pg');
const BASE = process.env.PG_URL ?? 'postgres://postgres@127.0.0.1:55432/postgres';
const DB = `rv7_d_cap_${process.version.replace(/\W/g, '')}_${Date.now().toString(36)}`;
const a = new pg.Client({ connectionString: BASE }); await a.connect(); await a.query(`CREATE DATABASE ${DB}`); await a.end();
const url = BASE.replace(/\/[^/]*$/, `/${DB}`);
const c0 = new pg.Client({ connectionString: url }); await c0.connect();
const mig = join(repo, 'console/server/migrations');
for (const f of readdirSync(mig).filter((x) => x.endsWith('.sql')).sort()) await c0.query(readFileSync(join(mig, f), 'utf8'));
await c0.query(readFileSync(process.env.DRAFT_R3, 'utf8'));
await c0.query(`INSERT INTO projects (id, name) VALUES ('pa', 'A')`);
await c0.query(`INSERT INTO agents (project_id, agent_id, next_version) VALUES ('pa', 'bot', 2)`);
await c0.query(`INSERT INTO agent_versions (project_id, agent_id, version, config, config_sha256, config_bytes, created_by_label) VALUES ('pa','bot',1,'{}',repeat('a',64),2,'x')`);
console.log(`database ${DB}: released 0001-0007 + draft 0008 r3`);
const clients = []; for (let i = 0; i < 20; i++) { const c = new pg.Client({ connectionString: url }); await c.connect(); clients.push(c); }
const INS = `INSERT INTO agent_aliases (project_id, agent_id, alias, version, etag, updated_by_label) VALUES ('pa','bot',$1,1,repeat('a',32),'x')
  ON CONFLICT (project_id, agent_id, alias) DO UPDATE SET version = EXCLUDED.version RETURNING (xmax = 0) AS created`;
const LOCK = `SELECT 1 FROM agents WHERE project_id = 'pa' AND agent_id = 'bot' FOR UPDATE`;
const COUNT = `SELECT count(*)::int AS n FROM agent_aliases WHERE project_id = 'pa' AND agent_id = 'bot'`;
async function moveL(c, alias) {
  await c.query('BEGIN');
  try {
    await c.query(LOCK);
    const exists = (await c.query(`SELECT 1 FROM agent_aliases WHERE project_id='pa' AND agent_id='bot' AND alias=$1`, [alias])).rowCount > 0;
    if (!exists && (await c.query(COUNT)).rows[0].n >= 20) { await c.query('ROLLBACK'); return '409-AGENT_LIMIT'; }
    await c.query(INS, [alias]); await c.query('COMMIT'); return 'created';
  } catch (e) { await c.query('ROLLBACK'); return `err-${e.code}`; }
}
async function moveI(c, alias) {
  await c.query('BEGIN');
  try {
    const created = (await c.query(INS, [alias])).rows[0].created;
    if (created) { await c.query(LOCK); if ((await c.query(COUNT)).rows[0].n > 20) { await c.query('ROLLBACK'); return '409-AGENT_LIMIT'; } }
    await c.query('COMMIT'); return 'created';
  } catch (e) { await c.query('ROLLBACK'); return `err-${e.code}`; }
}
for (const [name, fn] of [['L lock-first', moveL], ['I insert-first (plan wording)', moveI]]) {
  const tally = {}; let over = 0; const t0 = performance.now();
  for (let round = 0; round < 10; round++) {
    await c0.query(`DELETE FROM agent_aliases WHERE project_id = 'pa' AND agent_id = 'bot'`);
    await c0.query(`INSERT INTO agent_aliases (project_id, agent_id, alias, version, etag, updated_by_label) SELECT 'pa','bot','old'||i,1,repeat('a',32),'x' FROM generate_series(1,19) i`);
    const res = await Promise.all(clients.map((c, i) => fn(c, `new${i}`)));
    for (const r of res) tally[r] = (tally[r] ?? 0) + 1;
    const n = (await c0.query(COUNT)).rows[0].n; if (n > 20) over++;
  }
  console.log(`${name}: 10 rounds x 20 → ${JSON.stringify(tally)}; rounds ending above 20 aliases: ${over}; ${((performance.now() - t0) / 1000).toFixed(1)} s`);
}
for (const c of clients) await c.end(); await c0.end();
