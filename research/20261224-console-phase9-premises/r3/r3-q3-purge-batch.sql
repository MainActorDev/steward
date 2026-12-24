-- r3-q3 (V5): batch size for a background purge of an OTLP-heavy project, on the released schema + draft 0010
-- (p9_p8, table owner p9_owner). Seeds 300,000 spans (6,000 traces x 50: 1 run, 5 model spans with usage, 44 generic)
-- and 30,000 usage rows in one project, the reviewer's rv-s1 row shape, then deletes them the way the released retention
-- job does (`DELETE … WHERE ctid = ANY(ARRAY(SELECT ctid … LIMIT n))`, jobs/retention.ts) at n = 5,000, 20,000 and 50,000,
-- and finally deletes the emptied project row (the cascade then has nothing left to do).
\set ON_ERROR_STOP 1
\timing on
INSERT INTO projects (id, name) VALUES ('p9del', 'p9 del');
INSERT INTO spans (project_id, span_id, trace_id, parent_span_id, run_id, kind, name, status, started_at, ended_at, received_at, attrs)
SELECT 'p9del', lpad(to_hex(t * 64 + s), 16, '0'), lpad(to_hex(t), 32, '0'),
       CASE WHEN s = 0 THEN NULL ELSE lpad(to_hex(t * 64), 16, '0') END, lpad(to_hex(t * 64), 16, '0'),
       CASE WHEN s = 0 THEN 'run' WHEN s <= 5 THEN 'model' ELSE 'span' END, 'GET /internal/db/query', 'ok',
       now() - make_interval(secs => t), now() - make_interval(secs => t) + interval '200 ms', now() - make_interval(secs => t),
       jsonb_build_object('source', 'otlp', 'service.name', 'demo-app', 'http.request.method', 'GET', 'http.response.status_code', 200, 'server.address', 'db.internal.example')
  FROM generate_series(1, 6000) t, generate_series(0, 49) s;
INSERT INTO usage (project_id, span_id, trace_id, run_id, model, provider, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, priced, ts, received_at)
SELECT 'p9del', lpad(to_hex(t * 64 + s), 16, '0'), lpad(to_hex(t), 32, '0'), lpad(to_hex(t * 64), 16, '0'), 'gpt-4o-mini', 'openai', 1200, 0, 0, 300, 0.00036, true, now(), now()
  FROM generate_series(1, 6000) t, generate_series(1, 5) s;
ANALYZE spans; ANALYZE usage;
\echo '== batch 5,000 spans'
DELETE FROM spans WHERE ctid = ANY(ARRAY(SELECT ctid FROM spans WHERE project_id = 'p9del' LIMIT 5000));
\echo '== batch 5,000 spans (again)'
DELETE FROM spans WHERE ctid = ANY(ARRAY(SELECT ctid FROM spans WHERE project_id = 'p9del' LIMIT 5000));
\echo '== batch 20,000 spans'
DELETE FROM spans WHERE ctid = ANY(ARRAY(SELECT ctid FROM spans WHERE project_id = 'p9del' LIMIT 20000));
\echo '== batch 50,000 spans'
DELETE FROM spans WHERE ctid = ANY(ARRAY(SELECT ctid FROM spans WHERE project_id = 'p9del' LIMIT 50000));
\echo '== batch 5,000 usage'
DELETE FROM usage WHERE ctid = ANY(ARRAY(SELECT ctid FROM usage WHERE project_id = 'p9del' LIMIT 5000));
\echo '== the rest of the spans (220,000) in one statement, for comparison'
DELETE FROM spans WHERE project_id = 'p9del';
\echo '== the rest of usage'
DELETE FROM usage WHERE project_id = 'p9del';
\echo '== the emptied project row (released deleteProject cascade)'
DELETE FROM projects WHERE id = 'p9del';
