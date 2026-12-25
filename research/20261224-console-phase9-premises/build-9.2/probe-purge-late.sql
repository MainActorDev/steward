-- Probe: why a late D19 batch is slow (stage 9.2). On a database where probe-purge-run.sql (form=ctid) ran, append
-- 4,000,000 rows of project 'pg' after 1,000,000 'other' rows, delete 3,000,000 of them the way the batches do, then
-- explain the next batch with the scan starting at block 0 (no synchronized scan) and with a block-range bound.
\timing on
TRUNCATE t;
INSERT INTO t SELECT 'other', lpad(to_hex(g), 16, '0'), lpad(to_hex(g / 16), 32, '0'), lpad(to_hex(g - g % 16 + 1), 16, '0'), '{"source":"otlp","service.name":"svc"}' FROM generate_series(1, 1000000) g;
INSERT INTO t SELECT 'pg', md5(g::text)::char(16), lpad(to_hex(g / 16), 32, '0'), lpad(to_hex(g - g % 16 + 1), 16, '0'), '{"source":"otlp","service.name":"svc"}' FROM generate_series(1, 4000000) g;
ANALYZE t;
SET synchronize_seqscans = off;
\echo '== EARLY batch'
BEGIN; EXPLAIN (ANALYZE, BUFFERS) DELETE FROM t WHERE ctid = ANY (ARRAY(SELECT ctid FROM t WHERE project_id = 'pg' LIMIT 20000)); ROLLBACK;
DO $$ BEGIN FOR i IN 1..150 LOOP DELETE FROM t WHERE ctid = ANY (ARRAY(SELECT ctid FROM t WHERE project_id = 'pg' LIMIT 20000)); COMMIT; END LOOP; END $$;
\echo '== LATE batch (3,000,000 deleted, before vacuum)'
BEGIN; EXPLAIN (ANALYZE, BUFFERS) DELETE FROM t WHERE ctid = ANY (ARRAY(SELECT ctid FROM t WHERE project_id = 'pg' LIMIT 20000)); ROLLBACK;
SELECT pg_relation_size('t') / 8192 AS blocks;
