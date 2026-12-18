// Phase 3 read-path probe: EXPLAIN (ANALYZE, BUFFERS) and warm timings of every planned read query, on the
// seeded database (seed.sql). A model of the queries the stage-3.1 routes will run, not the routes themselves.
// Usage: node --import tsx read-queries-probe.mts <pg url> <label> [outdir]
import { createRequire } from 'node:module';
import { writeFileSync, mkdirSync } from 'node:fs';
const require = createRequire(process.env.REPO_PKG ?? `${process.cwd()}/package.json`);
const pg = require('pg') as typeof import('pg');

const url = process.argv[2]!;
const label = process.argv[3] ?? 'baseline';
const outDir = process.argv[4] ?? 'out';
mkdirSync(outDir, { recursive: true });
const pool = new pg.Pool({ connectionString: url, max: 2 });

const NOW = "(SELECT max(received_at) + interval '1 minute' FROM spans)";
const TOP = `(s.parent_span_id IS NULL OR EXISTS (SELECT 1 FROM spans w WHERE w.project_id = s.project_id AND w.span_id = s.parent_span_id AND w.kind = 'workflow'))`;
// variant: a scalar subquery per row instead of EXISTS (the planner otherwise may hash-join a parallel seq scan of spans)
const TOP2 = `(s.parent_span_id IS NULL OR (SELECT w.kind FROM spans w WHERE w.project_id = s.project_id AND w.span_id = s.parent_span_id) = 'workflow')`;
const RUN_COLS = `s.span_id AS run_id, s.trace_id, s.parent_span_id, s.session_id, s.agent_id, s.agent_version, s.name, s.status, s.error_code,
  s.started_at, s.ended_at, s.received_at, (extract(epoch FROM s.started_at) * 1000000)::int8 AS started_us, s.attrs->'hops' AS hops`;

interface Q { name: string; sql: string; params: unknown[] }
const queries: Q[] = [];
const P = 'p00'; // heavy project: 326,820 spans
const P2 = 'p05'; // typical project

async function one(sql: string, params: unknown[]): Promise<pg.QueryResult> { return pool.query(sql, params); }

// cursor for a deep page: the 2,000th newest top-level finished run of P
const deep = (await one(`SELECT started_at, span_id FROM spans s WHERE project_id = $1 AND kind = 'run' AND ${TOP} ORDER BY started_at DESC, span_id LIMIT 1 OFFSET 2000`, [P])).rows[0];
const now = (await one(`SELECT ${NOW} AS now`, [])).rows[0].now as Date;

for (const [proj, tag] of [[P, 'heavy'], [P2, 'typical']] as const) {
  // R1 runs page 1 (finished = everything but running), newest first
  queries.push({ name: `R1 runs page 1 (${tag})`, params: [proj, now], sql: `SELECT ${RUN_COLS} FROM spans s
    WHERE s.project_id = $1 AND s.kind = 'run' AND ${TOP}
      AND NOT (s.status = 'open' AND s.received_at >= $2::timestamptz - interval '24 hours')
    ORDER BY s.started_at DESC, s.span_id LIMIT 51` });
  queries.push({ name: `R1 runs status=error (${tag})`, params: [proj], sql: `SELECT ${RUN_COLS} FROM spans s
    WHERE s.project_id = $1 AND s.kind = 'run' AND ${TOP} AND s.status = 'error'
    ORDER BY s.started_at DESC, s.span_id LIMIT 51` });
  queries.push({ name: `R1 runs status=abandoned (${tag})`, params: [proj, now], sql: `SELECT ${RUN_COLS} FROM spans s
    WHERE s.project_id = $1 AND s.kind = 'run' AND ${TOP} AND s.status = 'open' AND s.received_at < $2::timestamptz - interval '24 hours'
    ORDER BY s.started_at DESC, s.span_id LIMIT 51` });
  queries.push({ name: `R1 runs agent filter (${tag})`, params: [proj, now, 'agent-3'], sql: `SELECT ${RUN_COLS} FROM spans s
    WHERE s.project_id = $1 AND s.kind = 'run' AND ${TOP} AND s.agent_id = $3
      AND NOT (s.status = 'open' AND s.received_at >= $2::timestamptz - interval '24 hours')
    ORDER BY s.started_at DESC, s.span_id LIMIT 51` });
  queries.push({ name: `R1 runs text search, no match (${tag})`, params: [proj, now, 'zzzz'], sql: `SELECT ${RUN_COLS} FROM spans s
    WHERE s.project_id = $1 AND s.kind = 'run' AND ${TOP}
      AND NOT (s.status = 'open' AND s.received_at >= $2::timestamptz - interval '24 hours')
      AND (strpos(s.span_id, lower($3)) > 0 OR strpos(lower(coalesce(s.session_id, '')), lower($3)) > 0 OR strpos(lower(coalesce(s.agent_id, '')), lower($3)) > 0)
    ORDER BY s.started_at DESC, s.span_id LIMIT 51` });
  queries.push({ name: `R2 running now (${tag})`, params: [proj, now], sql: `SELECT ${RUN_COLS} FROM spans s
    WHERE s.project_id = $1 AND s.kind = 'run' AND ${TOP} AND s.status = 'open' AND s.received_at >= $2::timestamptz - interval '24 hours'
    ORDER BY s.started_at DESC, s.span_id LIMIT 51` });
  queries.push({ name: `R1x agents for the filter (${tag})`, params: [proj], sql: `SELECT DISTINCT agent_id FROM spans WHERE project_id = $1 AND kind = 'run' AND agent_id IS NOT NULL ORDER BY 1 LIMIT 201` });
}
for (const [proj, tag] of [[P, 'heavy'], [P2, 'typical']] as const) {
  queries.push({ name: `R1v runs page 1, scalar-subquery top-level rule (${tag})`, params: [proj, now], sql: `SELECT ${RUN_COLS} FROM spans s
    WHERE s.project_id = $1 AND s.kind = 'run' AND ${TOP2}
      AND NOT (s.status = 'open' AND s.received_at >= $2::timestamptz - interval '24 hours')
    ORDER BY s.started_at DESC, s.span_id LIMIT 51` });
  queries.push({ name: `R1v runs status=abandoned, scalar-subquery rule (${tag})`, params: [proj, now], sql: `SELECT ${RUN_COLS} FROM spans s
    WHERE s.project_id = $1 AND s.kind = 'run' AND ${TOP2} AND s.status = 'open' AND s.received_at < $2::timestamptz - interval '24 hours'
    ORDER BY s.started_at DESC, s.span_id LIMIT 51` });
  queries.push({ name: `R1v runs text search no match, scalar-subquery rule (${tag})`, params: [proj, now, 'zzzz'], sql: `SELECT ${RUN_COLS} FROM spans s
    WHERE s.project_id = $1 AND s.kind = 'run' AND ${TOP2}
      AND NOT (s.status = 'open' AND s.received_at >= $2::timestamptz - interval '24 hours')
      AND (strpos(s.span_id, lower($3)) > 0 OR strpos(lower(coalesce(s.session_id, '')), lower($3)) > 0 OR strpos(lower(coalesce(s.agent_id, '')), lower($3)) > 0)
    ORDER BY s.started_at DESC, s.span_id LIMIT 51` });
}
// R1 deep page (older than the 2,000th run) on the heavy project
queries.push({ name: 'R1 runs deep page (heavy, after 2,000 runs)', params: [P, now, deep.started_at, deep.span_id], sql: `SELECT ${RUN_COLS} FROM spans s
  WHERE s.project_id = $1 AND s.kind = 'run' AND ${TOP}
    AND NOT (s.status = 'open' AND s.received_at >= $2::timestamptz - interval '24 hours')
    AND (s.started_at < $3 OR (s.started_at = $3 AND s.span_id > $4))
  ORDER BY s.started_at DESC, s.span_id LIMIT 51` });

// page details for the heavy project's first page: every span of the page's traces, then usage of their model spans
const page = (await one(queries[0]!.sql, queries[0]!.params)).rows.slice(0, 50);
const traceIds = [...new Set(page.map((r) => r.trace_id))];
queries.push({ name: 'R1b spans of the page traces (heavy, 50 runs)', params: [P, traceIds], sql: `SELECT trace_id, span_id, parent_span_id, run_id, kind, status, name, started_at, ended_at,
    attrs->>'tool' AS tool, attrs->'served'->>'model' AS served_model, attrs->>'requestedModel' AS requested_model
  FROM spans WHERE project_id = $1 AND trace_id = ANY($2::text[])` });
const pageSpans = (await one(queries.at(-1)!.sql, queries.at(-1)!.params)).rows;
queries.push({ name: "R1b' per-run counts of the page traces, grouped in SQL, + parent run of each run span (heavy, 50 runs)", params: [P, traceIds], sql: `SELECT s.trace_id, s.run_id,
    count(*) FILTER (WHERE s.kind = 'model') AS model_calls, count(*) FILTER (WHERE s.kind = 'tool') AS tool_calls,
    max(CASE WHEN s.kind = 'run' AND s.span_id = s.run_id THEN (SELECT p.run_id FROM spans p WHERE p.project_id = s.project_id AND p.span_id = s.parent_span_id) END) AS parent_run_id
  FROM spans s WHERE s.project_id = $1 AND s.trace_id = ANY($2::text[]) GROUP BY s.trace_id, s.run_id` });
const modelSpanIds = pageSpans.filter((s) => s.kind === 'model').map((s) => s.span_id);
queries.push({ name: 'R1c usage of the page model spans by PK (heavy)', params: [P, modelSpanIds], sql: `SELECT run_id, count(*) AS calls,
    sum(input_tokens + cache_read_tokens + cache_write_tokens + output_tokens) AS tokens, sum(cost_usd) AS cost_usd, count(*) FILTER (WHERE NOT priced) AS unpriced
  FROM usage WHERE project_id = $1 AND span_id = ANY($2::text[]) GROUP BY run_id` });
const runIds = [...new Set(pageSpans.map((s) => s.run_id))];
queries.push({ name: 'R1c\' usage of the page runs by run_id (heavy)', params: [P, runIds], sql: `SELECT run_id, count(*) AS calls,
    sum(input_tokens + cache_read_tokens + cache_write_tokens + output_tokens) AS tokens, sum(cost_usd) AS cost_usd, count(*) FILTER (WHERE NOT priced) AS unpriced
  FROM usage WHERE project_id = $1 AND run_id = ANY($2::text[]) GROUP BY run_id` });

// R3 trace: the biggest trace of the heavy project (a long run that spawned children)
const big = (await one(`SELECT trace_id, count(*) AS n FROM spans WHERE project_id = $1 GROUP BY 1 ORDER BY 2 DESC LIMIT 1`, [P])).rows[0];
const bigRun = (await one(`SELECT span_id FROM spans WHERE project_id = $1 AND trace_id = $2 AND kind = 'run' ORDER BY started_at, span_id LIMIT 1`, [P, big.trace_id])).rows[0].span_id;
queries.push({ name: `R3a run lookup by PK (heavy)`, params: [P, bigRun], sql: `SELECT trace_id FROM spans WHERE project_id = $1 AND span_id = $2 AND kind = 'run'` });
queries.push({ name: `R3b spans of the trace (heavy, ${big.n} spans)`, params: [P, big.trace_id], sql: `SELECT span_id, parent_span_id, run_id, session_id, agent_id, agent_version, kind, name, status, error_code,
    started_at, ended_at, received_at, attrs FROM spans WHERE project_id = $1 AND trace_id = $2 ORDER BY started_at, span_id LIMIT 5001` });
const tm = (await one(`SELECT span_id FROM spans WHERE project_id = $1 AND trace_id = $2 AND kind = 'model'`, [P, big.trace_id])).rows.map((r) => r.span_id);
queries.push({ name: 'R3c usage of the trace model spans by PK (heavy)', params: [P, tm], sql: `SELECT span_id, provider, model_id, model, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, priced
  FROM usage WHERE project_id = $1 AND span_id = ANY($2::text[])` });

for (const [proj, tag] of [[P, 'heavy'], [P2, 'typical']] as const) {
  // R4 sessions page 1 + usage of the page's sessions
  queries.push({ name: `R4a sessions page 1 (${tag})`, params: [proj], sql: `SELECT session_id, count(*) AS runs, min(started_at) AS first_started_at, max(started_at) AS last_started_at,
      array_agg(DISTINCT agent_id) FILTER (WHERE agent_id IS NOT NULL) AS agents, count(*) FILTER (WHERE status = 'error') AS errors
    FROM spans WHERE project_id = $1 AND kind = 'run' AND session_id IS NOT NULL
    GROUP BY session_id ORDER BY max(started_at) DESC, session_id LIMIT 51` });
  const sess = (await one(queries.at(-1)!.sql, [proj])).rows.map((r) => r.session_id);
  queries.push({ name: `R4b usage of the page sessions (${tag})`, params: [proj, sess], sql: `SELECT session_id, sum(input_tokens + cache_read_tokens + cache_write_tokens + output_tokens) AS tokens,
      sum(cost_usd) AS cost_usd, count(*) FILTER (WHERE NOT priced) AS unpriced FROM usage WHERE project_id = $1 AND session_id = ANY($2::text[]) GROUP BY session_id` });
  queries.push({ name: `R4c runs without a session (${tag})`, params: [proj], sql: `SELECT count(*) FROM spans WHERE project_id = $1 AND kind = 'run' AND session_id IS NULL` });
  // R5 errors, last 24 h by received_at, plus the derived ABANDONED group
  queries.push({ name: `R5a errors 24h (${tag})`, params: [proj, now], sql: `SELECT kind,
      CASE kind WHEN 'tool' THEN attrs->>'tool' WHEN 'model' THEN coalesce(attrs->'served'->>'model', attrs->>'requestedModel') ELSE name END AS name,
      error_code, count(*) AS count, count(DISTINCT run_id) AS runs, min(started_at) AS first_seen, max(started_at) AS last_seen,
      (array_agg(run_id ORDER BY started_at DESC, span_id))[1] AS sample_run_id, (array_agg(span_id ORDER BY started_at DESC, span_id))[1] AS sample_span_id
    FROM spans WHERE project_id = $1 AND received_at >= $2::timestamptz - interval '24 hours' AND status IN ('error', 'denied')
    GROUP BY 1, 2, 3 ORDER BY count(*) DESC, max(started_at) DESC LIMIT 101` });
  queries.push({ name: `R5a' errors 30d (${tag})`, params: [proj, now], sql: `SELECT kind,
      CASE kind WHEN 'tool' THEN attrs->>'tool' WHEN 'model' THEN coalesce(attrs->'served'->>'model', attrs->>'requestedModel') ELSE name END AS name,
      error_code, count(*) AS count, count(DISTINCT run_id) AS runs, min(started_at) AS first_seen, max(started_at) AS last_seen,
      (array_agg(run_id ORDER BY started_at DESC, span_id))[1] AS sample_run_id, (array_agg(span_id ORDER BY started_at DESC, span_id))[1] AS sample_span_id
    FROM spans WHERE project_id = $1 AND received_at >= $2::timestamptz - interval '30 days' AND status IN ('error', 'denied')
    GROUP BY 1, 2, 3 ORDER BY count(*) DESC, max(started_at) DESC LIMIT 101` });
  queries.push({ name: `R5b abandoned in the window (${tag})`, params: [proj, now], sql: `SELECT count(*) AS count, min(started_at) AS first_seen, max(started_at) AS last_seen,
      (array_agg(span_id ORDER BY started_at DESC, span_id))[1] AS sample_run_id
    FROM spans s WHERE project_id = $1 AND kind = 'run' AND status = 'open'
      AND received_at >= $2::timestamptz - interval '48 hours' AND received_at < $2::timestamptz - interval '24 hours'` });
  // R6 usage: one scan grouped by UTC day x model x provider x agent for the range + the previous range
  for (const days of [30, 90]) {
    queries.push({ name: `R6a usage ${days}d by day/model/agent, filter on ts (${tag})`, params: [proj, now, days], sql: `SELECT (date_trunc('day', ts AT TIME ZONE 'UTC'))::date AS day, model, provider, agent_id,
        count(*) AS calls, sum(input_tokens) AS input_tokens, sum(cache_read_tokens) AS cache_read_tokens, sum(cache_write_tokens) AS cache_write_tokens,
        sum(output_tokens) AS output_tokens, sum(cost_usd) AS cost_usd, count(*) FILTER (WHERE NOT priced) AS unpriced_calls,
        sum(input_tokens + cache_read_tokens + cache_write_tokens + output_tokens) FILTER (WHERE NOT priced) AS unpriced_tokens
      FROM usage WHERE project_id = $1 AND ts >= $2::timestamptz - make_interval(days => $3) AND ts < $2::timestamptz
      GROUP BY 1, 2, 3, 4` });
    queries.push({ name: `R6b usage previous ${days}d KPIs, filter on ts (${tag})`, params: [proj, now, days], sql: `SELECT count(*) AS calls, sum(input_tokens + cache_read_tokens + cache_write_tokens + output_tokens) AS tokens,
        sum(cost_usd) AS cost_usd, count(*) FILTER (WHERE NOT priced) AS unpriced_calls
      FROM usage WHERE project_id = $1 AND ts >= $2::timestamptz - make_interval(days => 2 * $3) AND ts < $2::timestamptz - make_interval(days => $3)` });
  }
}
// R7 System page reads
queries.push({ name: 'R7a per-key health (all keys)', params: [], sql: `SELECT k.id, k.project_id, k.label, k.last_used_at, k.revoked_at, k.exporter_stats, k.rejected_total, k.skew_ms, k.skew_seen_at
  FROM project_keys k ORDER BY k.project_id, k.created_at, k.id` });
queries.push({ name: 'R7b unknown events 30d', params: [now], sql: `SELECT project_id, type, v, count(*) AS count, max(received_at) AS last
  FROM unknown_events WHERE received_at >= $1::timestamptz - interval '30 days' GROUP BY 1, 2, 3 ORDER BY 4 DESC LIMIT 100` });
queries.push({ name: 'R7c database size', params: [], sql: `SELECT pg_database_size(current_database()) AS bytes` });
queries.push({ name: 'R7d jobs: last run and last ok per job', params: [], sql: `SELECT j.job, l.started_at, l.ended_at, l.result, l.duration_ms, l.details, o.started_at AS last_ok_at,
    (SELECT array_agg(result ORDER BY started_at DESC) FROM (SELECT result, started_at FROM job_runs x WHERE x.job = j.job ORDER BY started_at DESC LIMIT 2) t) AS last_two
  FROM (VALUES ('backup'), ('restore_check'), ('retention')) j(job)
  LEFT JOIN LATERAL (SELECT * FROM job_runs r WHERE r.job = j.job ORDER BY started_at DESC LIMIT 1) l ON true
  LEFT JOIN LATERAL (SELECT started_at FROM job_runs r WHERE r.job = j.job AND r.result = 'ok' ORDER BY started_at DESC LIMIT 1) o ON true` });
// R8 projects list extras
queries.push({ name: 'R8 projects with last event and active keys', params: [], sql: `SELECT p.id, p.name,
    (SELECT max(received_at) FROM spans s WHERE s.project_id = p.id) AS last_event_at,
    (SELECT count(*) FROM project_keys k WHERE k.project_id = p.id AND k.revoked_at IS NULL) AS active_keys
  FROM projects p ORDER BY p.id` });
queries.push({ name: 'R9 delete preview: spans + usage counts (heavy)', params: [P], sql: `SELECT (SELECT count(*) FROM spans WHERE project_id = $1) AS spans, (SELECT count(*) FROM usage WHERE project_id = $1) AS usage` });

const pct = (xs: number[], p: number): number => { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)]!; };
let report = `# read-queries probe — ${label}\nPostgreSQL: ${(await one('SELECT version()', [])).rows[0].version}\nnow = ${now.toISOString()}\n\n| query | rows | p50 ms | p95 ms | max ms | plan (top node) |\n|---|---:|---:|---:|---:|---|\n`;
let plans = '';
for (const q of queries) {
  const ex = await one(`EXPLAIN (ANALYZE, BUFFERS, FORMAT TEXT) ${q.sql}`, q.params);
  const planText = ex.rows.map((r) => r['QUERY PLAN']).join('\n');
  plans += `\n## ${q.name}\n\n\`\`\`sql\n${q.sql}\n\`\`\`\n\n\`\`\`\n${planText}\n\`\`\`\n`;
  for (let i = 0; i < 5; i++) await one(q.sql, q.params);
  const ts: number[] = []; let rows = 0;
  for (let i = 0; i < 40; i++) { const t0 = performance.now(); const r = await one(q.sql, q.params); ts.push(performance.now() - t0); rows = r.rowCount ?? 0; }
  const top = planText.split('\n').filter((l) => /Index|Seq Scan|Bitmap/.test(l)).map((l) => l.trim().replace(/\s+\(cost.*$/, '').replace(/^->\s*/, '').slice(0, 110)).slice(0, 3).join('; ');
  report += `| ${q.name} | ${rows} | ${pct(ts, 50).toFixed(2)} | ${pct(ts, 95).toFixed(2)} | ${Math.max(...ts).toFixed(2)} | ${top} |\n`;
}
writeFileSync(`${outDir}/read-queries.${label}.md`, report);
writeFileSync(`${outDir}/read-queries.${label}.plans.md`, plans);
console.log(report);
await pool.end();
