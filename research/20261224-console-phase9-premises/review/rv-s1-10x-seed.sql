-- rv-s1: reduced-scale 10x seed for OQ5 (run ONCE, PostgreSQL 17, released schema 0001-0009 in rv9_p8).
-- 10x = 100,000 OTLP spans/day; this seeds 1,000,000 spans (10 days at 10x, 1/36.5 of the 10x year) in one project as
-- 20,000 traces x 50 spans (1 root run, 44 generic spans, 5 model spans each with a usage row), allow-listed attrs only.
-- Measures bytes per span row and per usage row (heap + indexes + toast), the released count(*) per table that the delete
-- preview and delete route run, the runs-list-style read, and the cascade delete; extrapolates linearly to the year.
\set ON_ERROR_STOP 1
\timing on
INSERT INTO projects (id, name) VALUES ('rv9-big', 'rv9 big');
SELECT pg_total_relation_size('spans') AS spans0, pg_total_relation_size('usage') AS usage0 \gset
INSERT INTO spans (project_id, span_id, trace_id, parent_span_id, run_id, kind, name, status, started_at, ended_at, received_at, attrs)
SELECT 'rv9-big', lpad(to_hex(t * 64 + s), 16, '0'), lpad(to_hex(t), 32, '0'),
       CASE WHEN s = 0 THEN NULL ELSE lpad(to_hex(t * 64), 16, '0') END, lpad(to_hex(t * 64), 16, '0'),
       CASE WHEN s = 0 THEN 'run' WHEN s <= 5 THEN 'model' ELSE 'span' END,
       CASE WHEN s = 0 THEN 'POST /api/chat' WHEN s <= 5 THEN 'chat gpt-4o-mini' ELSE 'GET /internal/db/query' END,
       CASE WHEN s % 97 = 0 THEN 'error' ELSE 'ok' END,
       now() - make_interval(secs => (t % 864000)) , now() - make_interval(secs => (t % 864000)) + interval '200 ms', now() - make_interval(secs => (t % 864000)),
       CASE WHEN s <= 5 AND s > 0 THEN jsonb_build_object('source', 'otlp', 'service.name', 'demo-app', 'gen_ai.request.temperature', 0.2, 'gen_ai.request.max_tokens', 1024, 'gen_ai.response.finish_reasons', jsonb_build_array('stop'), 'gen_ai.response.id', 'chatcmpl-' || md5(t::text || s::text))
            ELSE jsonb_build_object('source', 'otlp', 'service.name', 'demo-app', 'http.request.method', 'GET', 'http.response.status_code', 200, 'server.address', 'db.internal.example') END
  FROM generate_series(1, 20000) t, generate_series(0, 49) s;
INSERT INTO usage (project_id, span_id, trace_id, run_id, model, provider, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, priced, ts, received_at)
SELECT 'rv9-big', lpad(to_hex(t * 64 + s), 16, '0'), lpad(to_hex(t), 32, '0'), lpad(to_hex(t * 64), 16, '0'), 'gpt-4o-mini', 'openai', 1200, 0, 0, 300, 0.00036, true,
       now() - make_interval(secs => (t % 864000)), now() - make_interval(secs => (t % 864000))
  FROM generate_series(1, 20000) t, generate_series(1, 5) s;
ANALYZE spans; ANALYZE usage;
SELECT (pg_total_relation_size('spans') - :spans0) / 1000000.0 AS bytes_per_span_row,
       (pg_total_relation_size('usage') - :usage0) / 100000.0 AS bytes_per_usage_row,
       pg_size_pretty(pg_total_relation_size('spans') - :spans0) AS spans_added, pg_size_pretty(pg_database_size(current_database())) AS db_size;
-- the released delete preview counts (projects/routes.ts projectRowCounts shape)
SELECT count(*) FROM spans WHERE project_id = 'rv9-big';
SELECT count(*) FROM usage WHERE project_id = 'rv9-big';
-- month-to-date spend (budget/spend.ts shape)
SELECT sum(cost_usd), count(*) FROM usage WHERE project_id = 'rv9-big' AND received_at >= date_trunc('month', now());
-- a runs-list page (top-level runs, newest first, 50) with per-run cost
SELECT s.span_id, (SELECT sum(cost_usd) FROM usage u WHERE u.project_id = s.project_id AND u.run_id = s.span_id) FROM spans s
 WHERE s.project_id = 'rv9-big' AND s.kind = 'run' AND s.parent_span_id IS NULL ORDER BY s.started_at DESC LIMIT 50 \g /dev/null
-- one trace (50 spans) by run subtree
SELECT count(*) FROM spans WHERE project_id = 'rv9-big' AND trace_id = lpad(to_hex(777), 32, '0') AND run_id = ANY(ARRAY[lpad(to_hex(777 * 64), 16, '0')]);
-- project delete (cascade), the released delete route's statement shape
DELETE FROM projects WHERE id = 'rv9-big';
