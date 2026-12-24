-- Probe, second part: the late batch with the scan starting at block 0 (synchronize_seqscans off), as when another
-- scan of `spans` (autovacuum, a read) has moved the shared start position. Run after probe-purge-batch.sql.
\timing on
SET synchronize_seqscans = off;
\echo '== LATE batch, ctid form, scan from block 0'
BEGIN;
EXPLAIN (ANALYZE, BUFFERS) DELETE FROM spans WHERE ctid = ANY (ARRAY(SELECT ctid FROM spans WHERE project_id = 'px' LIMIT 20000));
ROLLBACK;
\echo '== where the live px rows sit (first block) and how many dead tuples spans holds'
SELECT min((ctid::text::point)[0])::bigint AS first_live_block FROM spans WHERE project_id = 'px';
SELECT n_live_tup, n_dead_tup FROM pg_stat_user_tables WHERE relname = 'spans';
