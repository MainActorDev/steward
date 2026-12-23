// p6: scale checks on the real schema (released 0001-0007 + draft-0008.sql), PG 17.12.
//  (a) the 304 alias read with 1,000 versions on one agent: the alias-row form (plan r2 D8) vs the r1 join form
//  (b) the runs-list filter by version (plan D16) at the owner's size: 10 projects x 100 runs/day x 365 days
//      (365,000 runs, 3 child spans each = 1.46 M spans); the released runs-list WHERE (read/runs.ts) + `agent_version = $`
//      against the existing agent filter, common / old / absent values
//  (c) the project delete preview (released projectRowCounts, information_schema) counts the four new tables
// Env: STEWARD_REPO, PG_URL, DRAFT_0008. Run from the repo root: node --import tsx p6-scale.mts
import { createRequire } from 'node:module';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
const repo = process.env.STEWARD_REPO!;
const require = createRequire(join(repo, 'console/server/package.json'));
const pg = require('pg');
const BASE = process.env.PG_URL ?? 'postgres://postgres@127.0.0.1:55432/postgres';
const DB = `p7_scale_${process.version.replace(/\W/g, '')}_${Date.now().toString(36)}`;
const adm = new pg.Client({ connectionString: BASE }); await adm.connect(); await adm.query(`CREATE DATABASE ${DB}`); await adm.end();
const pool = new pg.Pool({ connectionString: BASE.replace(/\/[^/]*$/, `/${DB}`), max: 4 });
const q = (sql: string, v: unknown[] = []) => pool.query(sql, v);
const migDir = join(repo, 'console/server/migrations');
for (const f of readdirSync(migDir).filter((x) => x.endsWith('.sql')).sort()) await q(readFileSync(join(migDir, f), 'utf8'));
await q(readFileSync(process.env.DRAFT_0008!, 'utf8'));
console.log(`database ${DB}: released 0001-0007 + draft 0008`);

// (a) 1,000 versions on one agent
await q(`INSERT INTO projects (id, name) VALUES ('pa', 'A')`);
await q(`INSERT INTO agents (project_id, agent_id, next_version) VALUES ('pa', 'big', 1001), ('pa', 'other', 1001)`);
await q(`INSERT INTO agent_versions (project_id, agent_id, version, config, config_sha256, config_bytes, created_by_label)
  SELECT 'pa', a, v, jsonb_build_object('systemPrompt', repeat('x', 2000), 'model', 'm', 'tools', '[]'::jsonb, 'params', '{}'::jsonb),
         encode(sha256(convert_to(a || v, 'UTF8')), 'hex'), 2100, 'seed'
    FROM generate_series(1, 1000) v, unnest(ARRAY['big', 'other']) a`);
await q(`INSERT INTO agent_aliases (project_id, agent_id, alias, version, etag, updated_by_label) VALUES ('pa', 'big', 'prod', 500, repeat('a', 32), 'seed')`);
// a realistic alias table at the caps: 200 agents x 20 aliases (~4,000 rows), so the planner's choice is the real one
await q(`INSERT INTO agents (project_id, agent_id, next_version) SELECT 'pa', 'a' || i, 2 FROM generate_series(1, 198) i`);
await q(`INSERT INTO agent_versions (project_id, agent_id, version, config, config_sha256, config_bytes, created_by_label)
  SELECT 'pa', 'a' || i, 1, '{}'::jsonb, encode(sha256(convert_to('a' || i, 'UTF8')), 'hex'), 2, 'seed' FROM generate_series(1, 198) i`);
await q(`INSERT INTO agent_aliases (project_id, agent_id, alias, version, etag, updated_by_label)
  SELECT 'pa', 'a' || i, 'al' || j, 1, repeat('b', 32), 'seed' FROM generate_series(1, 198) i, generate_series(1, 20) j`);
await q(`INSERT INTO agent_aliases (project_id, agent_id, alias, version, etag, updated_by_label)
  SELECT 'pa', 'big', 'al' || j, 1 + j, repeat('c', 32), 'seed' FROM generate_series(1, 19) j`);
await q('ANALYZE');
const { rows: [ac] } = await q(`SELECT count(*)::int AS n FROM agent_aliases`);
console.log(`a seeded ${ac.n} alias rows, 1,000 versions on agent 'big' (and on 'other')`);
const plan = async (sql: string, v: unknown[]) => (await q(`EXPLAIN (ANALYZE, BUFFERS, COSTS OFF, TIMING OFF, SUMMARY ON) ${sql}`, v)).rows.map((r: Record<string, string>) => r['QUERY PLAN']);
console.log('a1 r2 form, alias row only:\n  ' + (await plan(`SELECT version, etag FROM agent_aliases WHERE project_id = $1 AND agent_id = $2 AND alias = $3`, ['pa', 'big', 'prod'])).join('\n  '));
console.log('a2 r1 join form, for contrast:\n  ' + (await plan(`SELECT a.version, v.config_sha256 FROM agent_aliases a JOIN agent_versions v USING (project_id, agent_id, version) WHERE a.project_id = $1 AND a.agent_id = $2 AND a.alias = $3`, ['pa', 'big', 'prod'])).join('\n  '));
console.log('a3 the 200 path, one version by its full key:\n  ' + (await plan(`SELECT config FROM agent_versions WHERE project_id = $1 AND agent_id = $2 AND version = $3`, ['pa', 'big', 500])).join('\n  '));

// (c) delete preview with the released function
const { projectRowCounts } = await import(join(repo, 'console/server/src/projects/projects.ts'));
await q(`INSERT INTO agent_alias_moves (project_id, agent_id, alias, from_version, to_version, by_label) VALUES ('pa', 'big', 'prod', NULL, 500, 'seed')`);
const counts = await projectRowCounts(pool, 'pa');
console.log(`c delete preview (released projectRowCounts): ${JSON.stringify(Object.fromEntries(Object.entries(counts).filter(([t]) => t.startsWith('agent'))))}`);

// (b) runs at the owner's size
const t0 = Date.now();
await q(`INSERT INTO projects (id, name) SELECT 'proj' || i, 'P' || i FROM generate_series(0, 9) i`);
await q(`INSERT INTO spans (project_id, span_id, trace_id, parent_span_id, run_id, agent_id, agent_version, kind, name, status, started_at, ended_at, received_at)
  SELECT 'proj' || p, substr(md5(p || 'r' || n), 1, 16), md5(p || 't' || n), NULL, substr(md5(p || 'r' || n), 1, 16),
         'agent-' || (n % 3), (13 - n / 2808)::text, 'run', 'agent.run', 'ok',
         now() - n * interval '864 seconds', now() - n * interval '864 seconds' + interval '5 s', now() - n * interval '864 seconds' + interval '6 s'
    FROM generate_series(0, 9) p, generate_series(0, 36499) n`);
await q(`INSERT INTO spans (project_id, span_id, trace_id, parent_span_id, run_id, agent_id, agent_version, kind, name, status, started_at, ended_at, received_at)
  SELECT 'proj' || p, substr(md5(p || 'c' || n || k), 1, 16), md5(p || 't' || n), substr(md5(p || 'r' || n), 1, 16), substr(md5(p || 'r' || n), 1, 16),
         'agent-' || (n % 3), (13 - n / 2808)::text, CASE WHEN k = 3 THEN 'tool' ELSE 'model' END, 'x', 'ok',
         now() - n * interval '864 seconds' + k * interval '1 s', now() - n * interval '864 seconds' + interval '4 s', now() - n * interval '864 seconds' + interval '6 s'
    FROM generate_series(0, 9) p, generate_series(0, 36499) n, generate_series(1, 3) k`);
await q('VACUUM ANALYZE spans');
const { rows: [cnt] } = await q(`SELECT count(*) FILTER (WHERE kind = 'run')::int AS runs, count(*)::int AS spans FROM spans`);
console.log(`b seeded ${cnt.runs} runs, ${cnt.spans} spans in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
// the released first-page WHERE (read/runs.ts:130, sql.ts topLevel/notRunning), limit 50 + 1
const now = new Date().toISOString();
const base = `s.project_id = $1 AND s.kind = 'run' AND coalesce((SELECT w.kind FROM spans w WHERE w.project_id = s.project_id AND w.span_id = s.parent_span_id), 'none') NOT IN ('run', 'tool') AND NOT (s.status = 'open' AND s.received_at >= $2::timestamptz - interval '24 hours')`;
const cases: [string, string, unknown[]][] = [
  ['no filter', '', []],
  ['agent (existing filter), common', ' AND s.agent_id = $3', ['agent-1']],
  ['agent (existing filter), absent', ' AND s.agent_id = $3', ['agent-9']],
  ['agent + version, newest version', ' AND s.agent_id = $3 AND s.agent_version = $4', ['agent-1', '13']],
  ['agent + version, oldest version (a year back)', ' AND s.agent_id = $3 AND s.agent_version = $4', ['agent-1', '1']],
  ['agent + version, absent version', ' AND s.agent_id = $3 AND s.agent_version = $4', ['agent-1', '99']],
];
for (const [label, extra, vals] of cases) {
  const sql = `SELECT s.span_id FROM spans s WHERE ${base}${extra} ORDER BY s.started_at DESC, s.span_id ASC LIMIT 51`;
  const times: number[] = [];
  for (let i = 0; i < 12; i++) { const t = performance.now(); await q(sql, ['proj3', now, ...vals]); times.push(performance.now() - t); }
  times.sort((x, y) => x - y);
  const ex = (await plan(sql, ['proj3', now, ...vals])).filter((l: string) => /Index|Rows Removed|Execution|Seq Scan|Buffers: shared/.test(l)).slice(0, 4).map((l: string) => l.trim());
  console.log(`b ${label}: p50 ${times[6].toFixed(1)} ms, max of 12 ${times[11].toFixed(1)} ms | ${ex.join(' | ')}`);
}
await pool.end();
