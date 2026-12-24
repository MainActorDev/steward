-- r3-q5 (V3): an early child's content under the placeholder run id, then the root arrives. With the plan's re-point
-- (spans + usage + content, one transaction) vs the r2 re-point (spans + usage only), then the released run-content
-- delete (content/delete.ts: subtree by run id, then DELETE FROM content WHERE run_id = ANY(subtree)).
\set ON_ERROR_STOP 1
INSERT INTO projects (id, name) VALUES ('p9c', 'p9 c') ON CONFLICT DO NOTHING;
CREATE TEMP TABLE result (variant text, content_rows_left int);
CREATE OR REPLACE FUNCTION pg_temp.scenario(with_content boolean) RETURNS int LANGUAGE plpgsql AS $$
DECLARE tr text := 'c0ffee00c0ffee00c0ffee00c0ffee00'; root text := 'aaaaaaaaaaaaaaaa'; kid text := 'bbbbbbbbbbbbbbbb'; n int;
BEGIN
  -- batch 1: the child and its prompt, root unknown
  INSERT INTO spans (project_id, span_id, trace_id, parent_span_id, run_id, kind, name, status, started_at, ended_at, attrs)
    VALUES ('p9c', kid, tr, root, 'otlp:' || tr, 'model', 'chat', 'ok', now(), now(), '{"source":"otlp"}');
  INSERT INTO content (project_id, span_id, kind, seq, trace_id, run_id, text, bytes, stored_bytes, truncated, redactions_sdk, redactions_console, ts)
    VALUES ('p9c', kid, 'model.input', 0, tr, 'otlp:' || tr, 'a prompt', 8, 8, false, 0, 0, now());
  -- batch 2: the root, and the re-point
  INSERT INTO spans (project_id, span_id, trace_id, run_id, kind, name, status, started_at, ended_at, attrs)
    VALUES ('p9c', root, tr, root, 'run', 'POST /chat', 'ok', now(), now(), '{"source":"otlp"}');
  UPDATE spans SET run_id = root WHERE project_id = 'p9c' AND trace_id = tr AND run_id = 'otlp:' || tr;
  UPDATE usage SET run_id = root WHERE project_id = 'p9c' AND trace_id = tr AND run_id = 'otlp:' || tr;
  IF with_content THEN UPDATE content SET run_id = root WHERE project_id = 'p9c' AND trace_id = tr AND run_id = 'otlp:' || tr; END IF;
  -- the released "delete this run's content" for run `root` (its subtree is just itself here)
  DELETE FROM content WHERE project_id = 'p9c' AND run_id = ANY(ARRAY[root]);
  SELECT count(*) INTO n FROM content WHERE project_id = 'p9c';
  DELETE FROM content WHERE project_id = 'p9c'; DELETE FROM spans WHERE project_id = 'p9c';
  RETURN n;
END $$;
INSERT INTO result VALUES ('plan r3: re-point spans + usage + content', pg_temp.scenario(true));
INSERT INTO result VALUES ('r2 / break: re-point spans + usage only', pg_temp.scenario(false));
SELECT * FROM result;
