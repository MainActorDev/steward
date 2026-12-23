// p8: the first move of a NEW alias under concurrency (D5): 20 rounds x 20 admins at once, two forms.
//  A  INSERT ... ON CONFLICT DO NOTHING RETURNING, then a re-read in a new statement when no row came back (r2 text)
//  B  INSERT ... ON CONFLICT (pk) DO UPDATE SET version = agent_aliases.version RETURNING version, (xmax = 0) AS created
// Counts creators per round and answers with no row (the Console pitfall: DO NOTHING + re-select can miss the row).
// Env: STEWARD_REPO, PG_URL, DRAFT_0008. Usage: node p8-first-alias.mjs
import { createRequire } from 'node:module';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
const repo = process.env.STEWARD_REPO;
const require = createRequire(join(repo, 'console/server/package.json'));
const pg = require('pg');
const BASE = process.env.PG_URL ?? 'postgres://postgres@127.0.0.1:55432/postgres';
const DB = `p7_alias_${process.version.replace(/\W/g, '')}_${Date.now().toString(36)}`;
const adm = new pg.Client({ connectionString: BASE }); await adm.connect(); await adm.query(`CREATE DATABASE ${DB}`); await adm.end();
const pool = new pg.Pool({ connectionString: BASE.replace(/\/[^/]*$/, `/${DB}`), max: 25 });
const migDir = join(repo, 'console/server/migrations');
for (const f of readdirSync(migDir).filter((x) => x.endsWith('.sql')).sort()) await pool.query(readFileSync(join(migDir, f), 'utf8'));
await pool.query(readFileSync(process.env.DRAFT_0008, 'utf8'));
await pool.query(`INSERT INTO projects (id, name) VALUES ('pa', 'A')`);
await pool.query(`INSERT INTO agents (project_id, agent_id, next_version) VALUES ('pa', 'bot', 6)`);
await pool.query(`INSERT INTO agent_versions (project_id, agent_id, version, config, config_sha256, config_bytes, created_by_label)
  SELECT 'pa', 'bot', v, '{}'::jsonb, encode(sha256(convert_to('v' || v, 'UTF8')), 'hex'), 2, 's' FROM generate_series(1, 5) v`);
console.log(`database ${DB}, node ${process.version}`);
async function formA(alias, to) {
  const c = await pool.connect();
  try {
    const r = await c.query(`INSERT INTO agent_aliases (project_id, agent_id, alias, version, etag, updated_by_label) VALUES ('pa','bot',$1,$2,repeat('a',32),'x') ON CONFLICT DO NOTHING RETURNING version`, [alias, to]);
    if (r.rowCount === 1) return 'created';
    const s = await c.query(`SELECT version FROM agent_aliases WHERE project_id='pa' AND agent_id='bot' AND alias=$1`, [alias]);
    return s.rowCount === 0 ? 'NO ROW' : 'existing';
  } finally { c.release(); }
}
async function formB(alias, to) {
  const c = await pool.connect();
  try {
    const r = await c.query(`INSERT INTO agent_aliases (project_id, agent_id, alias, version, etag, updated_by_label) VALUES ('pa','bot',$1,$2,repeat('a',32),'x')
      ON CONFLICT (project_id, agent_id, alias) DO UPDATE SET version = agent_aliases.version RETURNING version, (xmax = 0) AS created`, [alias, to]);
    return r.rowCount === 0 ? 'NO ROW' : r.rows[0].created ? 'created' : 'existing';
  } finally { c.release(); }
}
for (const [name, fn] of [['A DO NOTHING + re-read', formA], ['B DO UPDATE no-op + xmax', formB]]) {
  const tally = { created: 0, existing: 0, 'NO ROW': 0 }; let roundsWithOneCreator = 0;
  for (let round = 0; round < 20; round++) {
    const alias = `${name[0].toLowerCase()}r${round}`;
    const res = await Promise.all(Array.from({ length: 20 }, (_, i) => fn(alias, 1 + (i % 5))));
    for (const x of res) tally[x]++;
    if (res.filter((x) => x === 'created').length === 1) roundsWithOneCreator++;
  }
  console.log(`${name}: 400 calls → ${JSON.stringify(tally)}; rounds with exactly one creator ${roundsWithOneCreator}/20`);
}
await pool.end();
