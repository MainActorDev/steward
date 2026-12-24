-- r3-q7 (OQ6 option b): adding `usage.budgeted boolean NOT NULL DEFAULT true` is a catalog-only change on PG 17
-- (a "missing value" default, no table rewrite): seed 200,000 usage rows, ALTER, check pg_attribute.atthasmissing and
-- that the table's relfilenode did not change, time it; then the spend sum with the new filter. Rolled back at the end.
\set ON_ERROR_STOP 1
\timing on
BEGIN;
INSERT INTO projects (id, name) VALUES ('p9u', 'p9 u');
INSERT INTO usage (project_id, span_id, trace_id, run_id, model, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, priced, ts)
SELECT 'p9u', lpad(to_hex(g), 16, '0'), lpad(to_hex(g / 10), 32, '0'), lpad(to_hex(g / 10), 16, '0'), 'gpt-x', 100, 0, 0, 50, 0.001, true, now()
  FROM generate_series(1, 200000) g;
SELECT pg_relation_filenode('usage') AS before_filenode \gset
ALTER TABLE usage ADD COLUMN budgeted boolean NOT NULL DEFAULT true;
SELECT pg_relation_filenode('usage') = :before_filenode AS same_filenode_no_rewrite,
       (SELECT atthasmissing FROM pg_attribute WHERE attrelid = 'usage'::regclass AND attname = 'budgeted') AS atthasmissing;
UPDATE usage SET budgeted = false WHERE project_id = 'p9u' AND span_id < lpad(to_hex(50001), 16, '0');
SELECT sum(cost_usd) FILTER (WHERE budgeted) AS budgeted_usd, sum(cost_usd) FILTER (WHERE NOT budgeted) AS otlp_not_counted_usd
  FROM usage WHERE project_id = 'p9u' AND ts >= date_trunc('month', now());
ROLLBACK;
