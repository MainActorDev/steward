// rv-p14: the cost of the r3 per-project byte cap check (D15) when configs are small enough to stay in the heap
// (under the ~2 KB TOAST threshold, so a sum over config_bytes reads every heap page holding the configs).
// 100,000 versions of ~1.7 KB (170 MB of config) in one project; then the sum the cap needs, 5 runs each:
//   (1) SELECT sum(config_bytes) FROM agent_versions WHERE project_id = $1   (what a create would run under the lock)
// Env: STEWARD_REPO, PG_URL, DRAFT_R3. Usage: node rv-p14-cap-sum.mjs
import { createRequire } from 'node:module';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
const repo = process.env.STEWARD_REPO;
const require = createRequire(join(repo, 'console/server/package.json'));
const pg = require('pg');
const BASE = process.env.PG_URL ?? 'postgres://postgres@127.0.0.1:55432/postgres';
const DB = `rv7_d_sum_${process.version.replace(/\W/g, '')}_${Date.now().toString(36)}`;
const a = new pg.Client({ connectionString: BASE }); await a.connect(); await a.query(`CREATE DATABASE ${DB}`); await a.end();
const c = new pg.Client({ connectionString: BASE.replace(/\/[^/]*$/, `/${DB}`) }); await c.connect();
const mig = join(repo, 'console/server/migrations');
for (const f of readdirSync(mig).filter((x) => x.endsWith('.sql')).sort()) await c.query(readFileSync(join(mig, f), 'utf8'));
await c.query(readFileSync(process.env.DRAFT_R3, 'utf8'));
await c.query(`INSERT INTO projects (id, name) VALUES ('pb', 'B')`);
await c.query(`INSERT INTO agents (project_id, agent_id, next_version) SELECT 'pb', 'a' || i, 1001 FROM generate_series(1, 100) i`);
let t = performance.now();
await c.query(`INSERT INTO agent_versions (project_id, agent_id, version, config, config_sha256, config_bytes, created_by_label)
  SELECT 'pb', 'a' || i, v, jsonb_build_object('systemPrompt', (SELECT string_agg(md5(i::text || v::text || k::text), '') FROM generate_series(1, 52) k), 'model', 'm', 'tools', '[]'::jsonb, 'params', '{}'::jsonb),
         encode(sha256(convert_to(i || '/' || v, 'UTF8')), 'hex'), 1900, 'seed'
    FROM generate_series(1, 100) i, generate_series(1, 1000) v`);
await c.query('VACUUM ANALYZE agent_versions');
const size = (await c.query(`SELECT pg_size_pretty(pg_relation_size('agent_versions')) AS heap, pg_size_pretty(coalesce(pg_relation_size((SELECT reltoastrelid FROM pg_class WHERE relname = 'agent_versions')), 0)) AS toast`)).rows[0];
console.log(`database ${DB}: seeded 100,000 versions in ${((performance.now() - t) / 1000).toFixed(1)} s; heap ${size.heap}, toast ${size.toast}`);
const times = [];
for (let i = 0; i < 5; i++) { t = performance.now(); await c.query(`SELECT sum(config_bytes) FROM agent_versions WHERE project_id = $1`, ['pb']); times.push(performance.now() - t); }
console.log(`sum(config_bytes) for the project, 5 runs: ${times.map((x) => x.toFixed(0)).join(', ')} ms`);
const plan = (await c.query(`EXPLAIN (ANALYZE, BUFFERS, COSTS OFF, TIMING OFF) SELECT sum(config_bytes) FROM agent_versions WHERE project_id = 'pb'`)).rows.map((r) => r['QUERY PLAN']).join(' | ');
console.log(`plan: ${plan}`);
await c.end();
