-- Probe: the D19 purge batch statement, early vs late (stage 9.2, bench finding). Run against a bench database:
--   psql "<url>" -f probe-purge-batch.sql
\timing on
INSERT INTO projects (id, name, deleting_at) VALUES ('px', 'px', now()) ON CONFLICT DO NOTHING;
INSERT INTO spans (project_id, span_id, trace_id, run_id, kind, name, status, started_at, ended_at)
  SELECT 'px', lpad(to_hex(g), 16, '0'), lpad(to_hex(g / 16), 32, '0'), lpad(to_hex(g - g % 16 + 1), 16, '0'), 'span', 'op', 'ok', now(), now()
    FROM generate_series(1, 2000000) g;
ANALYZE spans;
\echo '== EARLY batch (the released 9.2 form: ctid of the first 20,000 rows of the project)'
BEGIN;
EXPLAIN (ANALYZE, BUFFERS) DELETE FROM spans WHERE ctid = ANY (ARRAY(SELECT ctid FROM spans WHERE project_id = 'px' LIMIT 20000));
ROLLBACK;
\echo '== remove 1,800,000 of the project rows the way the batches do (committed, no vacuum in between)'
DO $$ BEGIN FOR i IN 1..90 LOOP DELETE FROM spans WHERE ctid = ANY (ARRAY(SELECT ctid FROM spans WHERE project_id = 'px' LIMIT 20000)); COMMIT; END LOOP; END $$;
\echo '== LATE batch, same form'
BEGIN;
EXPLAIN (ANALYZE, BUFFERS) DELETE FROM spans WHERE ctid = ANY (ARRAY(SELECT ctid FROM spans WHERE project_id = 'px' LIMIT 20000));
ROLLBACK;
\echo '== LATE batch, keyset form (span_id > the last deleted key, on spans_pkey)'
BEGIN;
EXPLAIN (ANALYZE, BUFFERS) DELETE FROM spans WHERE project_id = 'px' AND span_id IN (SELECT span_id FROM spans WHERE project_id = 'px' AND span_id > (SELECT lpad(to_hex(1800000), 16, '0')) ORDER BY span_id LIMIT 20000);
ROLLBACK;
