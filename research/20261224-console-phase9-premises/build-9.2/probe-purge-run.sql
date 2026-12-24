-- Probe: D19 purge batch time across a whole purge, ctid form (released 9.2) vs keyset form, on the bench's layout
-- (an install's other rows first, then the purged project's rows appended). Run in a scratch database:
--   psql "<url>/b92_purge_probe" -v form=ctid -f probe-purge-run.sql      (then -v form=keyset on a fresh database)
\timing on
SHOW shared_buffers;
SELECT current_setting('autovacuum') AS autovacuum;
CREATE TABLE t (project_id text NOT NULL, span_id text NOT NULL, trace_id text NOT NULL, run_id text NOT NULL, attrs jsonb NOT NULL DEFAULT '{}', PRIMARY KEY (project_id, span_id));
CREATE INDEX t_run ON t (project_id, run_id);
INSERT INTO t SELECT 'other', lpad(to_hex(g), 16, '0'), lpad(to_hex(g / 16), 32, '0'), lpad(to_hex(g - g % 16 + 1), 16, '0'), '{"source":"otlp","service.name":"svc"}' FROM generate_series(1, 1000000) g;
INSERT INTO t SELECT 'pg', md5(g::text)::char(16), lpad(to_hex(g / 16), 32, '0'), lpad(to_hex(g - g % 16 + 1), 16, '0'), '{"source":"otlp","service.name":"svc"}' FROM generate_series(1, 4000000) g;
ANALYZE t;
CREATE TABLE timings (batch int, ms float8);
SET probe.form = :'form';
DO $$
DECLARE i int := 0; n int; t0 timestamptz; last text := '';
BEGIN
  LOOP
    t0 := clock_timestamp();
    IF current_setting('probe.form') = 'ctid' THEN
      DELETE FROM t WHERE ctid = ANY (ARRAY(SELECT ctid FROM t WHERE project_id = 'pg' LIMIT 20000));
      GET DIAGNOSTICS n = ROW_COUNT;
    ELSE
      WITH d AS (DELETE FROM t WHERE project_id = 'pg' AND span_id IN (SELECT span_id FROM t WHERE project_id = 'pg' AND span_id > last ORDER BY span_id LIMIT 20000) RETURNING span_id)
        SELECT count(*), coalesce(max(span_id), last) INTO n, last FROM d;
    END IF;
    i := i + 1;
    INSERT INTO timings VALUES (i, extract(epoch FROM clock_timestamp() - t0) * 1000);
    COMMIT;
    EXIT WHEN n = 0;
  END LOOP;
END $$;
SELECT :'form' AS form, count(*) AS batches, round(percentile_cont(0.5) WITHIN GROUP (ORDER BY ms)::numeric, 1) AS p50,
  round(percentile_cont(0.95) WITHIN GROUP (ORDER BY ms)::numeric, 1) AS p95, round(max(ms)::numeric, 1) AS max,
  round(avg(ms) FILTER (WHERE batch <= 20)::numeric, 1) AS first20_avg, round(avg(ms) FILTER (WHERE batch > 180)::numeric, 1) AS last20_avg
  FROM timings;
