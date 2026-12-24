-- rv-l6: plan §7/§17 "OTLP spans, usage and content stay after a down and 0.6.0 reads them".
-- On the live 0.6.0 database (project rv9-a), with the Console stopped: apply draft 0010 up, record id 10, write the rows the
-- planned OTLP writer would write (root run, generic `span` child, model child + usage, an orphan placeholder child,
-- a usage row under the placeholder, attrs.source = 'otlp'), then the draft down and delete id 10. 0.6.0 is then started.
\set ON_ERROR_STOP 1
\set ON_ERROR_ROLLBACK off
BEGIN;
\i draft-0010-r2.sql
INSERT INTO schema_migrations (id, name) VALUES (10, '0010_reach.sql');
INSERT INTO spans (project_id, span_id, trace_id, parent_span_id, run_id, kind, name, status, started_at, ended_at, attrs) VALUES
 ('rv9-a', 'a000000000000001', 'aaaa0000000000000000000000000001', NULL, 'a000000000000001', 'run', 'POST /chat', 'ok', now() - interval '10 s', now() - interval '5 s', '{"source":"otlp","service.name":"demo-app"}'),
 ('rv9-a', 'a000000000000002', 'aaaa0000000000000000000000000001', 'a000000000000001', 'a000000000000001', 'span', 'GET /db', 'error', now() - interval '9 s', now() - interval '8 s', '{"source":"otlp"}'),
 ('rv9-a', 'a000000000000003', 'aaaa0000000000000000000000000001', 'a000000000000001', 'a000000000000001', 'model', 'chat gpt-x', 'ok', now() - interval '8 s', now() - interval '6 s', '{"source":"otlp"}'),
 ('rv9-a', 'b000000000000002', 'bbbb0000000000000000000000000002', 'b000000000000001', 'otlp:bbbb0000000000000000000000000002', 'model', 'orphan chat', 'ok', now() - interval '8 s', now() - interval '6 s', '{"source":"otlp"}');
UPDATE spans SET error_code = 'OTLP_ERROR' WHERE project_id = 'rv9-a' AND span_id = 'a000000000000002';
INSERT INTO usage (project_id, span_id, run_id, trace_id, model, provider, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, priced, ts)
SELECT 'rv9-a', 'a000000000000003', 'a000000000000001', 'aaaa0000000000000000000000000001', 'gpt-x', 'openai', 1000, 0, 0, 200, 0.0012, true, now()
UNION ALL SELECT 'rv9-a', 'b000000000000002', 'otlp:bbbb0000000000000000000000000002', 'bbbb0000000000000000000000000002', 'gpt-x', 'openai', 1000, 0, 0, 200, 0.0030, true, now();
\i draft-0010-r2.down.sql
DELETE FROM schema_migrations WHERE id = 10;
SELECT kind, count(*) FROM spans WHERE project_id = 'rv9-a' GROUP BY 1 ORDER BY 1;
SELECT count(*) AS usage_rows, sum(cost_usd) AS usd FROM usage WHERE project_id = 'rv9-a';
COMMIT;
