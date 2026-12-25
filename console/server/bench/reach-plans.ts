/** The 9.4 query plans (phase-9 plan §13c, chunk F): every read the 9.4 screens added or changed, EXPLAINed in ONE run
 *  on the A2 full year seed plus an OpenTelemetry layer. Run once on Node 24.24:
 *
 *    STEWARD_TEST_PG=postgres://… node --import tsx bench/reach-plans.ts [--out file.json]
 *
 *  A new `b94_plans_<stamp>` database (left for the operator to drop): migrate, the A2 `full` seed (10 projects,
 *  365 days), then the OTLP layer:
 *  - every project: 30 days × 100 OTLP runs (root `attrs.source = 'otlp'`, `service.name` of 3 services) with 5 model
 *    spans each; one usage row per model span, `budgeted = false`, 1 in 20 unpriced (cost NULL, 60 model names);
 *  - every project: 2,000 spans and 500 usage rows still waiting for their root (`otlp:` placeholder runs);
 *  - one trace of 6,000 spans (S4's 5,000-span cap) in `bench-01`;
 *  - 2,500 price rows, `otlp_daily` for 365 days × 10 projects, one project being deleted (`gone`, 50,000 spans).
 *  ANALYZE, then the reads run through a recording pool (the real functions, so the statements are the shipped ones)
 *  and each recorded SELECT is EXPLAINed (ANALYZE, BUFFERS). Gate: no Seq Scan on spans, usage or content (the big
 *  tables); exit 1 otherwise. Prints one JSON line (seed size, one row per statement: plan nodes, buffers, time). */

import { writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { Client, type Pool, type QueryResult } from 'pg';
import { createPool } from '../src/db/pool.ts';
import { migrate } from '../src/db/migrate.ts';
import { DEFAULT_OTLP } from '../src/config.ts';
import { projectOtlp, systemOtlp } from '../src/otlp/stats.ts';
import { listUnpriced, listPrices, countPrices, previewImport } from '../src/prices/store.ts';
import { listRuns } from '../src/read/runs.ts';
import { readTrace } from '../src/read/trace.ts';
import { listErrors } from '../src/read/errors.ts';
import { readSpend } from '../src/budget/spend.ts';
import { seedSql } from './a2.ts';

const { values } = parseArgs({ options: { out: { type: 'string' } } });
const admin = process.env['STEWARD_TEST_PG'];
if (!admin) { process.stderr.write('STEWARD_TEST_PG is required\n'); process.exit(2); }

const name = `b94_plans_${Date.now()}`;
{ const c = new Client({ connectionString: admin }); await c.connect(); await c.query(`CREATE DATABASE ${name}`); await c.end(); }
const u = new URL(admin); u.pathname = `/${name}`;
const url = u.toString();

const OTLP_LAYER = `
INSERT INTO projects (id, name) VALUES ('gone', 'Gone') ON CONFLICT DO NOTHING;
-- OTLP runs: 30 days x 100 per project, 5 model spans each
CREATE TEMP TABLE o_runs AS
SELECT p.id AS project_id, d, r, substr(md5('or' || p.id || d || ':' || r), 1, 16) AS run_id, md5('ot' || p.id || d || ':' || r) AS trace_id,
       date_trunc('day', now()) - d * interval '1 day' + r * interval '7 minutes' AS started_at
  FROM projects p, generate_series(0, 29) d, generate_series(1, 100) r WHERE p.id <> 'gone';
INSERT INTO spans (project_id, span_id, trace_id, parent_span_id, run_id, session_id, agent_id, kind, name, status, started_at, ended_at, received_at, attrs)
SELECT project_id, run_id, trace_id, NULL, run_id, NULL, NULL, 'run', 'invoke_agent', CASE WHEN r % 17 = 0 THEN 'error' ELSE 'ok' END,
  started_at, started_at + interval '4 seconds', started_at + interval '5 seconds',
  jsonb_build_object('source', 'otlp', 'service.name', 'svc-' || (r % 3), 'error.type', CASE WHEN r % 17 = 0 THEN 'TimeoutError' END)
FROM o_runs;
INSERT INTO spans (project_id, span_id, trace_id, parent_span_id, run_id, session_id, agent_id, kind, name, status, started_at, ended_at, received_at, attrs)
SELECT project_id, substr(md5('om' || run_id || i), 1, 16), trace_id, run_id, run_id, NULL, NULL, 'model', 'chat', 'ok',
  started_at + i * interval '500 ms', started_at + i * interval '500 ms' + interval '400 ms', started_at + interval '5 seconds',
  jsonb_build_object('source', 'otlp', 'service.name', 'svc-' || (r % 3), 'otlp', jsonb_build_object('droppedAttributes', i % 2))
FROM o_runs, generate_series(1, 5) i;
INSERT INTO usage (project_id, span_id, trace_id, run_id, provider, model_id, model, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, priced, ts, received_at, budgeted)
SELECT project_id, substr(md5('om' || run_id || i), 1, 16), trace_id, run_id, 'openai',
  CASE WHEN (r + i) % 20 = 0 THEN 'unpriced-' || ((r * 7 + i) % 60) ELSE 'gpt-4.1' END, CASE WHEN (r + i) % 20 = 0 THEN 'unpriced-' || ((r * 7 + i) % 60) ELSE 'gpt-4.1' END,
  1200, 0, 0, 300, CASE WHEN (r + i) % 20 = 0 THEN NULL ELSE 0.0042 END, (r + i) % 20 <> 0,
  started_at + i * interval '500 ms', started_at + interval '5 seconds', false
FROM o_runs, generate_series(1, 5) i;
-- spans and usage still waiting for their root
INSERT INTO spans (project_id, span_id, trace_id, parent_span_id, run_id, session_id, agent_id, kind, name, status, started_at, ended_at, received_at, attrs)
SELECT p.id, substr(md5('ow' || p.id || g), 1, 16), md5('owt' || p.id || (g / 10)), substr(md5('owr' || p.id || (g / 10)), 1, 16), 'otlp:' || md5('owt' || p.id || (g / 10)),
  NULL, NULL, 'model', 'chat', 'ok', now() - interval '10 minutes', now() - interval '9 minutes', now() - interval '9 minutes', '{"source":"otlp"}'::jsonb
FROM projects p, generate_series(1, 2000) g WHERE p.id <> 'gone';
INSERT INTO usage (project_id, span_id, trace_id, run_id, provider, model_id, model, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, priced, ts, received_at, budgeted)
SELECT p.id, substr(md5('ow' || p.id || g), 1, 16), md5('owt' || p.id || (g / 10)), 'otlp:' || md5('owt' || p.id || (g / 10)), 'openai', 'gpt-4.1', 'gpt-4.1',
  1000, 0, 0, 200, 0.0031, true, now() - interval '9 minutes', now() - interval '9 minutes', false
FROM projects p, generate_series(1, 500) g WHERE p.id <> 'gone';
-- one trace past the 5,000-span cap
INSERT INTO spans (project_id, span_id, trace_id, parent_span_id, run_id, session_id, agent_id, kind, name, status, started_at, ended_at, received_at, attrs)
VALUES ('bench-01', 'bigtrace00000000', 'bigtrace0000000000000000000000ff', NULL, 'bigtrace00000000', NULL, NULL, 'run', 'invoke_agent', 'ok', now() - interval '1 hour', now() - interval '50 minutes', now() - interval '50 minutes', '{"source":"otlp","service.name":"svc-big"}');
INSERT INTO spans (project_id, span_id, trace_id, parent_span_id, run_id, session_id, agent_id, kind, name, status, started_at, ended_at, received_at, attrs)
SELECT 'bench-01', substr(md5('bt' || g), 1, 16), 'bigtrace0000000000000000000000ff', 'bigtrace00000000', 'bigtrace00000000', NULL, NULL, CASE WHEN g % 3 = 0 THEN 'model' ELSE 'span' END, 'step', 'ok',
  now() - interval '1 hour' + g * interval '100 ms', now() - interval '1 hour' + g * interval '100 ms' + interval '50 ms', now() - interval '50 minutes', '{"source":"otlp"}'::jsonb
FROM generate_series(1, 5999) g;
-- the project being deleted
UPDATE projects SET deleting_at = now() WHERE id = 'gone';
INSERT INTO spans (project_id, span_id, trace_id, parent_span_id, run_id, session_id, agent_id, kind, name, status, started_at, ended_at, received_at, attrs)
SELECT 'gone', substr(md5('gn' || g), 1, 16), md5('gnt' || (g / 50)), NULL, substr(md5('gn' || g), 1, 16), NULL, NULL, 'run', 'invoke_agent', 'ok', now() - interval '2 days', now() - interval '2 days', now() - interval '2 days', '{"source":"otlp"}'::jsonb
FROM generate_series(1, 50000) g;
INSERT INTO project_purge (project_id, queued_rows, purged_rows) VALUES ('gone', 50000, 12000);
-- prices and the daily counters
INSERT INTO model_prices (model, input_per_mtok, output_per_mtok, updated_by_label, updated_via)
SELECT 'model-' || lpad(g::text, 5, '0'), 1.25, 5, 'bench', CASE WHEN g % 2 = 0 THEN 'import' ELSE 'manual' END FROM generate_series(1, 2500) g;
INSERT INTO model_prices (model, input_per_mtok, output_per_mtok, updated_by_label) VALUES ('gpt-4.1', 2, 8, 'bench') ON CONFLICT DO NOTHING;
INSERT INTO otlp_daily (project_id, day, spans, rejected_invalid, rejected_mismatch, rejected_project_cap, rejected_install_cap, content_dropped, cost_fallbacks, attrs_too_deep, steward_scope, sanitized)
SELECT p.id, current_date - d, 3000 + d, d % 5, d % 3, 0, 0, d % 7, 0, d % 2, 0, 0 FROM projects p, generate_series(0, 364) d;
DROP TABLE o_runs;
`;

const t0 = performance.now();
{
  const migPool = createPool(url);
  await migrate(migPool);
  await migPool.end();
  const s = new Client({ connectionString: url });
  await s.connect();
  await s.query(seedSql('full'));
  await s.query(OTLP_LAYER);
  await s.query('VACUUM ANALYZE');
  await s.end();
}
const seedMs = Math.round(performance.now() - t0);

const pool = createPool(url, { max: 2 });
const size = (await pool.query<Record<string, string>>(`SELECT (SELECT count(*) FROM spans) AS spans, (SELECT count(*) FROM usage) AS usage,
  (SELECT count(*) FROM content) AS content, (SELECT count(*) FROM model_prices) AS prices, (SELECT count(*) FROM otlp_daily) AS otlp_daily,
  (SELECT count(*) FROM spans WHERE attrs->>'source' = 'otlp') AS otlp_spans, (SELECT count(*) FROM usage WHERE cost_usd IS NULL AND NOT budgeted) AS unpriced_otlp_usage,
  (SELECT count(*) FROM spans WHERE run_id LIKE 'otlp:%') AS waiting_spans, pg_size_pretty(pg_database_size(current_database())) AS db_size`)).rows[0]!;

/** the recording pool: runs every statement for real (the read needs its rows) and keeps the SELECTs */
const recorded: { read: string; sql: string; params: unknown[] }[] = [];
let current = '';
const rec = new Proxy(pool, { get(target, prop, recv) {
  if (prop === 'query') return async (sql: string, params?: unknown[]): Promise<QueryResult> => {
    if (/^\s*(WITH|SELECT)\b/i.test(sql)) recorded.push({ read: current, sql, params: params ?? [] });
    return target.query(sql, params);
  };
  return Reflect.get(target, prop, recv);
} }) as Pool;

const now = new Date();
const reads: [string, () => Promise<unknown>][] = [
  ['X3 unpriced models (gap 1)', () => listUnpriced(rec, now)],
  ['S5 prices page 1', () => listPrices(rec, { limit: 100 })],
  ['S5 prices page 3 (keyset)', () => listPrices(rec, { after: 'model-00200', limit: 100 })],
  ['S5 prices count', () => countPrices(rec)],
  ['S5 import preview (gap 9, 2,000 models)', () => previewImport(rec, new Map(Array.from({ length: 2000 }, (_, i) => [`model-${String(i * 2).padStart(5, '0')}`, { inputPerMTok: 1.5, outputPerMTok: 5 }])))],
  ['S1 project OTLP (gaps 2, 3, 4)', () => projectOtlp(rec, 'bench-01', { config: DEFAULT_OTLP, publicUrl: 'http://console.test', now })],
  ['S6 System OTLP (gaps 2, 12)', () => systemOtlp(rec, { config: DEFAULT_OTLP, now, jobs: true, sweeper: null })],
  ['S3 runs list (gaps 4, 5)', () => listRuns(rec, 'bench-01', { limit: 50 }, now)],
  ['S4 trace past the cap (gap 6)', () => readTrace(rec, 'bench-01', 'bigtrace00000000', now)],
  ['S8 errors by source', () => listErrors(rec, 'bench-01', now)],
  ['S9 spend (allSpentUsd)', () => readSpend(rec, 'bench-01', now)],
];
for (const [label, run] of reads) { current = label; await run(); }
// not reachable through a function without the whole System deps: the two statements as shipped
const extra: [string, string][] = [
  ['S6 purge rows (gaps 14, 15)', `SELECT q.project_id, p.name, q.queued_at, q.last_error, q.last_error_at, q.vacuum_wait_since IS NOT NULL AS waiting,
            greatest(0, q.queued_rows - q.purged_rows) AS left
       FROM project_purge q JOIN projects p ON p.id = q.project_id ORDER BY q.queued_at, q.project_id LIMIT 100`],
  ['S6 root sweep waiting (gap 13)', `SELECT count(*) AS n FROM spans s WHERE s.run_id LIKE 'otlp:%'
      AND NOT EXISTS (SELECT 1 FROM project_purge q WHERE q.project_id = s.project_id)`],
];
for (const [label, sql] of extra) recorded.push({ read: label, sql, params: [] });

const BIG = new Set(['spans', 'usage', 'content']);
interface Node { 'Node Type': string; 'Relation Name'?: string; 'Index Name'?: string; 'Actual Rows'?: number; 'Shared Hit Blocks'?: number; 'Shared Read Blocks'?: number; Plans?: Node[] }
const walk = (n: Node, out: Node[] = []): Node[] => { out.push(n); for (const c of n.Plans ?? []) walk(c, out); return out; };
const rows: { read: string; statement: string; nodes: string[]; bufHit: number; bufRead: number; ms: number; bigSeq: string[] }[] = [];
const c = await pool.connect();
try {
  for (const r of recorded) {
    const e = (await c.query<{ 'QUERY PLAN': { Plan: Node; 'Execution Time': number }[] }>(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${r.sql}`, r.params)).rows[0]!['QUERY PLAN'][0]!;
    const nodes = walk(e.Plan);
    const scans = nodes.filter((n) => n['Relation Name'] !== undefined || n['Index Name'] !== undefined)
      .map((n) => `${n['Node Type']}${n['Index Name'] ? ` ${n['Index Name']}` : ''}${n['Relation Name'] ? ` on ${n['Relation Name']}` : ''}`);
    rows.push({
      read: r.read, statement: r.sql.replace(/\s+/g, ' ').trim().slice(0, 90), nodes: [...new Set(scans)],
      bufHit: e.Plan['Shared Hit Blocks'] ?? 0, bufRead: e.Plan['Shared Read Blocks'] ?? 0, ms: Math.round(e['Execution Time'] * 100) / 100,
      bigSeq: nodes.filter((n) => n['Node Type'] === 'Seq Scan' && BIG.has(n['Relation Name'] ?? '')).map((n) => n['Relation Name']!),
    });
  }
} finally { c.release(); }
await pool.end();

const failed = rows.filter((r) => r.bigSeq.length > 0);
const out = { database: name, node: process.version, seedMs, seed: size, rows, bigTableSeqScans: failed.length };
const line = JSON.stringify(out);
if (values.out) writeFileSync(values.out, `${JSON.stringify(out, null, 2)}\n`);
process.stdout.write(`${line}\n`);
process.exit(failed.length > 0 ? 1 : 0);
