// p11: project delete with large agent data (review V9), under the Console pool's 10 s statement_timeout.
// One database, two projects (plan r3 D15: 256 MiB of version config per project):
//   pa: 50 agents × 100 versions × ~12.8 KiB = 5,000 versions, ~64 MiB
//   pb: 200 agents × 100 versions × ~12.8 KiB = 20,000 versions, ~256 MiB (the r3 per-project cap)
// each agent with 20 aliases and 50 moves. Config text is md5 hex (compresses poorly, like real prose after TOAST).
// Measures the released single `DELETE FROM projects WHERE id = $1` (projects.ts) with statement_timeout = 10 s.
// Env: STEWARD_REPO, PG_URL, DRAFT_R3. Usage: node p11-project-delete.mjs
import { createRequire } from 'node:module';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
const repo = process.env.STEWARD_REPO;
const require = createRequire(join(repo, 'console/server/package.json'));
const pg = require('pg');
const BASE = process.env.PG_URL ?? 'postgres://postgres@127.0.0.1:55432/postgres';
const DB = `p7_del_${process.version.replace(/\W/g, '')}_${Date.now().toString(36)}`;
const adm = new pg.Client({ connectionString: BASE }); await adm.connect(); await adm.query(`CREATE DATABASE ${DB}`); await adm.end();
const c = new pg.Client({ connectionString: BASE.replace(/\/[^/]*$/, `/${DB}`) }); await c.connect();
const migDir = join(repo, 'console/server/migrations');
for (const f of readdirSync(migDir).filter((x) => x.endsWith('.sql')).sort()) await c.query(readFileSync(join(migDir, f), 'utf8'));
await c.query(readFileSync(process.env.DRAFT_R3, 'utf8'));
console.log(`database ${DB}, node ${process.version}`);
async function seed(p, agents) {
  const t = Date.now();
  await c.query(`INSERT INTO projects (id, name) VALUES ($1, $1)`, [p]);
  await c.query(`INSERT INTO agents (project_id, agent_id, next_version) SELECT $1, 'agent-' || a, 101 FROM generate_series(1, $2) a`, [p, agents]);
  await c.query(`INSERT INTO agent_versions (project_id, agent_id, version, config, config_sha256, config_bytes, created_by_label)
    SELECT $1, 'agent-' || a, v,
           jsonb_build_object('systemPrompt', (SELECT string_agg(md5(a::text || ':' || v::text || ':' || g::text), '') FROM generate_series(1, 400) g), 'model', 'm', 'tools', '[]'::jsonb, 'params', '{}'::jsonb),
           md5(a::text || v::text) || md5(v::text || a::text), 12850, 'seed'
      FROM generate_series(1, $2) a, generate_series(1, 100) v`, [p, agents]);
  await c.query(`INSERT INTO agent_aliases (project_id, agent_id, alias, version, etag, updated_by_label)
    SELECT $1, 'agent-' || a, 'al' || j, 1 + j, md5(a::text || j::text), 's' FROM generate_series(1, $2) a, generate_series(1, 20) j`, [p, agents]);
  await c.query(`INSERT INTO agent_alias_moves (project_id, agent_id, alias, from_version, to_version, by_label)
    SELECT $1, 'agent-' || a, 'al' || (m % 20 + 1), m, m + 1, 's' FROM generate_series(1, $2) a, generate_series(1, 50) m`, [p, agents]);
  const { rows: [s] } = await c.query(`SELECT count(*)::int AS n, pg_size_pretty(sum(pg_column_size(config))) AS stored, sum(octet_length(config::text))::bigint AS text_bytes FROM agent_versions WHERE project_id = $1`, [p]);
  console.log(`seed ${p}: ${s.n} versions, config text ${(Number(s.text_bytes) / 2 ** 20).toFixed(0)} MiB, stored (after TOAST compression) ${s.stored}, in ${((Date.now() - t) / 1000).toFixed(1)} s`);
}
await seed('pa', 50);
await seed('pb', 200);
await c.query('VACUUM ANALYZE');
const { rows: [sz] } = await c.query(`SELECT pg_size_pretty(pg_database_size(current_database())) AS db`);
console.log(`database size ${sz.db}`);
for (const p of ['pa', 'pb']) {
  await c.query(`SET statement_timeout = '10s'`);
  const t = performance.now();
  try {
    await c.query('BEGIN');
    await c.query('DELETE FROM projects WHERE id = $1', [p]);
    await c.query('COMMIT');
    console.log(`delete ${p}: ok in ${((performance.now() - t) / 1000).toFixed(2)} s (statement_timeout 10 s)`);
  } catch (e) { await c.query('ROLLBACK'); console.log(`delete ${p}: FAILED ${e.code} after ${((performance.now() - t) / 1000).toFixed(2)} s`); }
  await c.query('RESET statement_timeout');
}
const { rows: [left] } = await c.query(`SELECT (SELECT count(*) FROM agent_versions) + (SELECT count(*) FROM agent_aliases) + (SELECT count(*) FROM agent_alias_moves) + (SELECT count(*) FROM agents) AS n`);
console.log(`rows left in the four tables: ${left.n}`);
await c.end();
