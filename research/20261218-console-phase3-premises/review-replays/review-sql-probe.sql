-- r2 review replay (phase-3 plan): extra checks on the plan's own SQL, run on the seeded database (seed.sql + 0004).
-- 1) microsecond cursor round trip; 2) fractional `ms` through the real ingest formula; 3) a run whose parent span
-- never arrives (an app that passes its own traceId/parentSpanId, `TraceContext`, src/telemetry/hooks.ts:161-171);
-- 4) the plan's runs-page SQL as written in §9.5 (cursor both directions, status filter, q) and an alternative
-- top-level rule; 5) a trace shared by many runs (`spans_trace` + LIMIT 5001 then the subtree in TypeScript).
\set ON_ERROR_STOP 1
\pset footer off
\timing off

\echo '== 1) microsecond cursor: (extract(epoch)*1e6)::int8 -> text -> epoch + $t * 1 us == original, for 1,000,000 random us timestamps 1970-2200'
SELECT count(*) AS samples,
       count(*) FILTER (WHERE timestamptz 'epoch' + ((extract(epoch FROM t) * 1000000)::int8)::text::float8 * interval '1 microsecond' <> t) AS mismatches
FROM (SELECT timestamptz 'epoch' + (random() * 7258118400000000)::int8 * interval '1 microsecond' AS t FROM generate_series(1, 1000000)) x;

\echo '== 2) the ingest formula with a fractional ms (schema.ts: ms is z.number().nonnegative(), not .int())'
SELECT to_timestamp((1766052000123 - 12.3456) / 1000.0) AS started_at_from_fractional_ms,
       (extract(epoch FROM to_timestamp((1766052000123 - 12.3456) / 1000.0)) * 1000000)::int8 % 1000 AS sub_ms_micros;

\echo '== 3) a top-level run whose parent span is the app''s own (never sent): does the planned rule list it?'
BEGIN;
INSERT INTO spans (project_id, span_id, trace_id, parent_span_id, run_id, session_id, agent_id, kind, name, status, started_at, ended_at, received_at, attrs)
VALUES ('p05', 'ext0000000000001', 'ext00000000000000000000000000001', 'appsp00000000001', 'ext0000000000001', NULL, 'agent-ext', 'run', 'agent.run', 'ok',
        now() - interval '1 minute', now() - interval '50 seconds', now() - interval '1 minute', '{"hops":1}');
SELECT 'plan rule (P2/P3)' AS rule, count(*) AS listed FROM spans s
 WHERE s.project_id = 'p05' AND s.kind = 'run' AND s.span_id = 'ext0000000000001'
   AND (s.parent_span_id IS NULL OR (SELECT w.kind FROM spans w WHERE w.project_id = s.project_id AND w.span_id = s.parent_span_id) = 'workflow')
UNION ALL
SELECT 'alt: child only when the parent is a stored run/tool span', count(*) FROM spans s
 WHERE s.project_id = 'p05' AND s.kind = 'run' AND s.span_id = 'ext0000000000001'
   AND coalesce((SELECT w.kind FROM spans w WHERE w.project_id = s.project_id AND w.span_id = s.parent_span_id), 'none') NOT IN ('run', 'tool');
ROLLBACK;

\echo '== 4) EXPLAIN ANALYZE of the plan''s §9.5 runs SQL (heavy project p00), page 1 / older deep cursor / newer cursor / status=error,abandoned / q'
\timing on
PREPARE runs_p1(text, timestamptz, int) AS
SELECT s.span_id, s.trace_id, s.parent_span_id, s.name,
       CASE WHEN s.status = 'open' THEN CASE WHEN s.received_at >= $2 - interval '24 hours' THEN 'running' ELSE 'abandoned' END ELSE s.status END AS status,
       s.error_code, s.agent_id, s.agent_version, s.session_id, s.started_at, s.ended_at, s.received_at, (s.attrs->>'hops')::int AS hops,
       (extract(epoch FROM s.started_at) * 1000000)::int8 AS t_us
FROM spans s
WHERE s.project_id = $1 AND s.kind = 'run'
  AND (s.parent_span_id IS NULL OR (SELECT w.kind FROM spans w WHERE w.project_id = s.project_id AND w.span_id = s.parent_span_id) = 'workflow')
  AND NOT (s.status = 'open' AND s.received_at >= $2 - interval '24 hours')
ORDER BY s.started_at DESC, s.span_id ASC
LIMIT $3 + 1;
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF) EXECUTE runs_p1('p00', now(), 50);

-- the cursor row: the 2,000th top-level finished run
SELECT (extract(epoch FROM started_at) * 1000000)::int8::text AS t, span_id AS id FROM spans s
 WHERE project_id = 'p00' AND kind = 'run'
   AND (s.parent_span_id IS NULL OR (SELECT w.kind FROM spans w WHERE w.project_id = s.project_id AND w.span_id = s.parent_span_id) = 'workflow')
 ORDER BY started_at DESC, span_id LIMIT 1 OFFSET 2000 \gset cur_

PREPARE runs_older(text, timestamptz, int, text, text) AS
SELECT s.span_id, s.started_at FROM spans s
WHERE s.project_id = $1 AND s.kind = 'run'
  AND (s.parent_span_id IS NULL OR (SELECT w.kind FROM spans w WHERE w.project_id = s.project_id AND w.span_id = s.parent_span_id) = 'workflow')
  AND NOT (s.status = 'open' AND s.received_at >= $2 - interval '24 hours')
  AND (s.started_at < timestamptz 'epoch' + $4::float8 * interval '1 microsecond'
       OR (s.started_at = timestamptz 'epoch' + $4::float8 * interval '1 microsecond' AND s.span_id > $5))
ORDER BY s.started_at DESC, s.span_id ASC
LIMIT $3 + 1;
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF) EXECUTE runs_older('p00', now(), 50, :'cur_t', :'cur_id');

PREPARE runs_newer(text, timestamptz, int, text, text) AS
SELECT s.span_id, s.started_at FROM spans s
WHERE s.project_id = $1 AND s.kind = 'run'
  AND (s.parent_span_id IS NULL OR (SELECT w.kind FROM spans w WHERE w.project_id = s.project_id AND w.span_id = s.parent_span_id) = 'workflow')
  AND NOT (s.status = 'open' AND s.received_at >= $2 - interval '24 hours')
  AND (s.started_at > timestamptz 'epoch' + $4::float8 * interval '1 microsecond'
       OR (s.started_at = timestamptz 'epoch' + $4::float8 * interval '1 microsecond' AND s.span_id < $5))
ORDER BY s.started_at ASC, s.span_id DESC
LIMIT $3 + 1;
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF) EXECUTE runs_newer('p00', now(), 50, :'cur_t', :'cur_id');

PREPARE runs_status(text, timestamptz, int, text[]) AS
SELECT s.span_id FROM spans s
WHERE s.project_id = $1 AND s.kind = 'run'
  AND (s.parent_span_id IS NULL OR (SELECT w.kind FROM spans w WHERE w.project_id = s.project_id AND w.span_id = s.parent_span_id) = 'workflow')
  AND NOT (s.status = 'open' AND s.received_at >= $2 - interval '24 hours')
  AND (s.status = ANY($4) OR ('abandoned' = ANY($4) AND s.status = 'open' AND s.received_at < $2 - interval '24 hours'))
ORDER BY s.started_at DESC, s.span_id ASC
LIMIT $3 + 1;
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF) EXECUTE runs_status('p00', now(), 50, ARRAY['error', 'abandoned']);

PREPARE runs_q(text, timestamptz, int, text) AS
SELECT s.span_id FROM spans s
WHERE s.project_id = $1 AND s.kind = 'run'
  AND (s.parent_span_id IS NULL OR (SELECT w.kind FROM spans w WHERE w.project_id = s.project_id AND w.span_id = s.parent_span_id) = 'workflow')
  AND NOT (s.status = 'open' AND s.received_at >= $2 - interval '24 hours')
  AND (strpos(lower(s.span_id), lower($4)) > 0 OR strpos(lower(coalesce(s.session_id, '')), lower($4)) > 0 OR strpos(lower(coalesce(s.agent_id, '')), lower($4)) > 0)
ORDER BY s.started_at DESC, s.span_id ASC
LIMIT $3 + 1;
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF) EXECUTE runs_q('p00', now(), 50, 'zzzz');

\echo '-- alternative top-level rule (missing parent = top-level), page 1, heavy'
PREPARE runs_alt(text, timestamptz, int) AS
SELECT s.span_id FROM spans s
WHERE s.project_id = $1 AND s.kind = 'run'
  AND coalesce((SELECT w.kind FROM spans w WHERE w.project_id = s.project_id AND w.span_id = s.parent_span_id), 'none') NOT IN ('run', 'tool')
  AND NOT (s.status = 'open' AND s.received_at >= $2 - interval '24 hours')
ORDER BY s.started_at DESC, s.span_id ASC
LIMIT $3 + 1;
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF) EXECUTE runs_alt('p00', now(), 50);
\timing off

\echo '== 5) one trace shared by many runs (an app that reuses its own traceId): spans of the trace vs the run''s subtree'
BEGIN;
-- move 300 heavy-project runs (and all their spans) into one trace id
UPDATE spans SET trace_id = 'shared0000000000000000000000000' WHERE project_id = 'p00'
   AND trace_id IN (SELECT trace_id FROM spans WHERE project_id = 'p00' AND kind = 'run' AND parent_span_id IS NULL ORDER BY started_at DESC LIMIT 300);
SELECT count(*) AS spans_in_shared_trace, count(*) FILTER (WHERE kind = 'run') AS runs_in_shared_trace FROM spans WHERE project_id = 'p00' AND trace_id = 'shared0000000000000000000000000';
-- the newest run of that trace: is its own subtree inside the first 5,001 spans by start time?
WITH newest AS (SELECT span_id, started_at FROM spans WHERE project_id = 'p00' AND trace_id = 'shared0000000000000000000000000' AND kind = 'run' ORDER BY started_at DESC LIMIT 1),
     first5001 AS (SELECT span_id, run_id FROM spans WHERE project_id = 'p00' AND trace_id = 'shared0000000000000000000000000' ORDER BY started_at, span_id LIMIT 5001)
SELECT (SELECT count(*) FROM spans WHERE project_id = 'p00' AND run_id = (SELECT span_id FROM newest)) AS subtree_spans,
       (SELECT count(*) FROM first5001 WHERE run_id = (SELECT span_id FROM newest)) AS subtree_spans_within_limit;
ROLLBACK;
