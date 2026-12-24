-- draft 0010_reach.down.sql (r2). Lost: every `serve` key (listed by the down command before deletion), the price
-- table, the OTLP daily counters. Kept: every OTLP span, usage row and content item (0.6.0 reads them as generic rows,
-- chunk-2 read check), every other table.
DELETE FROM project_keys WHERE scope = 'serve';
ALTER TABLE project_keys DROP CONSTRAINT project_keys_scope_check;
ALTER TABLE project_keys ADD CONSTRAINT project_keys_scope_check CHECK (scope IN ('ingest', 'evals'));
DROP TABLE otlp_daily;
DROP TABLE model_prices;
