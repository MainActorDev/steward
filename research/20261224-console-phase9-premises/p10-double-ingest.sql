-- p10: a Steward app sending the same runs through /v1/events AND Steward's own OTLP exporter, on the released
-- schema (0001-0009) with the released writer's statements (console/server/src/ingest/write.ts upsertSpans and
-- insertUsage, reduced to the columns that matter). Question: does the app's run get stored or counted twice
-- without a "native wins" change, and does its cost depend on arrival order?
\set ON_ERROR_STOP 1
INSERT INTO projects (id, name) VALUES ('p9a', 'p9 a') ON CONFLICT DO NOTHING;
CREATE TEMP TABLE scenario (name text, spans int, usage_rows int, cost numeric, run_rows int, model_attrs text);

-- the released span upsert (native end overwrites; written as a function of the arriving row)
CREATE OR REPLACE FUNCTION pg_temp.span(src text, sid text, kind text, run text, attrs jsonb) RETURNS void LANGUAGE sql AS $$
  INSERT INTO spans (project_id, span_id, trace_id, parent_span_id, run_id, kind, name, status, started_at, ended_at, attrs)
  VALUES ('p9a', sid, '0af7651916cd43dd8448eb211c80319c', CASE WHEN kind = 'run' THEN NULL ELSE '00f067aa0ba902b7' END, run, kind,
          src || ' ' || kind, 'ok', now() - interval '2 s', now(), attrs)
  ON CONFLICT (project_id, span_id) DO UPDATE SET run_id = excluded.run_id, kind = excluded.kind, name = excluded.name,
    status = excluded.status, ended_at = excluded.ended_at, attrs = excluded.attrs WHERE excluded.ended_at IS NOT NULL $$;
-- the released usage insert (first writer wins)
CREATE OR REPLACE FUNCTION pg_temp.use(cost numeric) RETURNS void LANGUAGE sql AS $$
  INSERT INTO usage (project_id, span_id, trace_id, run_id, model, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, priced, ts)
  VALUES ('p9a', 'b7ad6b7169203331', '0af7651916cd43dd8448eb211c80319c', '00f067aa0ba902b7', 'gpt-x', 100, 20, 0, 50, cost, cost IS NOT NULL, now())
  ON CONFLICT (project_id, span_id) DO NOTHING $$;

-- Steward priced the call at 0.0012 (its registry); the Console's price table (OQ3) says 0.0020 for gpt-x.
-- native = /v1/events; otlpA = OTLP mapped with the Console price table; otlpC = OTLP from scope `steward` keeps steward.cost.usd
CREATE OR REPLACE FUNCTION pg_temp.native() RETURNS void LANGUAGE sql AS $$
  SELECT pg_temp.span('native', '00f067aa0ba902b7', 'run', '00f067aa0ba902b7', '{}');
  SELECT pg_temp.span('native', 'b7ad6b7169203331', 'model', '00f067aa0ba902b7', '{"model":"gpt-x"}');
  SELECT pg_temp.use(0.0012) $$;
CREATE OR REPLACE FUNCTION pg_temp.otlp(cost numeric) RETURNS void LANGUAGE sql AS $$
  SELECT pg_temp.span('otlp', '00f067aa0ba902b7', 'run', '00f067aa0ba902b7', '{"source":"otlp"}');
  SELECT pg_temp.span('otlp', 'b7ad6b7169203331', 'model', '00f067aa0ba902b7', '{"source":"otlp"}');
  SELECT pg_temp.use(cost) $$;
CREATE OR REPLACE FUNCTION pg_temp.record(n text) RETURNS void LANGUAGE sql AS $$
  INSERT INTO scenario SELECT n, (SELECT count(*) FROM spans WHERE project_id = 'p9a'), (SELECT count(*) FROM usage WHERE project_id = 'p9a'),
    (SELECT sum(cost_usd) FROM usage WHERE project_id = 'p9a'), (SELECT count(*) FROM spans WHERE project_id = 'p9a' AND kind = 'run'),
    (SELECT attrs::text FROM spans WHERE project_id = 'p9a' AND span_id = 'b7ad6b7169203331');
  DELETE FROM usage WHERE project_id = 'p9a'; DELETE FROM spans WHERE project_id = 'p9a' $$;

SELECT pg_temp.native(); SELECT pg_temp.record('1 native only');
SELECT pg_temp.native(); SELECT pg_temp.otlp(0.0020); SELECT pg_temp.record('2 native then OTLP (Console price)');
SELECT pg_temp.otlp(0.0020); SELECT pg_temp.native(); SELECT pg_temp.record('3 OTLP (Console price) then native');
SELECT pg_temp.otlp(0.0012); SELECT pg_temp.native(); SELECT pg_temp.record('4 OTLP (steward.cost.usd kept) then native');
SELECT pg_temp.native(); SELECT pg_temp.otlp(0.0012); SELECT pg_temp.record('5 native then OTLP (steward.cost.usd kept)');
-- the same app pointed at two projects (OTLP key of project p9b): the case the PK cannot dedupe
INSERT INTO projects (id, name) VALUES ('p9b', 'p9 b') ON CONFLICT DO NOTHING;
SELECT pg_temp.native();
INSERT INTO usage (project_id, span_id, trace_id, run_id, model, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, priced, ts)
  VALUES ('p9b', 'b7ad6b7169203331', '0af7651916cd43dd8448eb211c80319c', '00f067aa0ba902b7', 'gpt-x', 100, 20, 0, 50, 0.0012, true, now());
INSERT INTO scenario SELECT '6 same app, OTLP key of another project: install-wide usage rows / cost', 0, (SELECT count(*) FROM usage WHERE project_id IN ('p9a','p9b')), (SELECT sum(cost_usd) FROM usage WHERE project_id IN ('p9a','p9b')), 0, null;
DELETE FROM usage WHERE project_id IN ('p9a','p9b'); DELETE FROM spans WHERE project_id = 'p9a';
SELECT * FROM scenario;
