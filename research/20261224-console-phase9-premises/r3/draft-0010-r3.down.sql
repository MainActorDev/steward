-- draft 0010_reach.down.sql (r3). Lost: `serve` keys (listed by the down command first), the price table, the OTLP
-- counters, the `budgeted` mark (OTLP spend then counts in 0.6.0 budgets). Projects queued for purge are deleted now
-- (listed first; the migrate command runs without a statement timeout). OTLP spans, usage and content stay.
DELETE FROM projects WHERE id IN (SELECT project_id FROM project_purge);
DROP TABLE project_purge;
ALTER TABLE projects DROP COLUMN deleting_at;
ALTER TABLE usage DROP COLUMN budgeted;
DELETE FROM project_keys WHERE scope = 'serve';
ALTER TABLE project_keys DROP CONSTRAINT project_keys_scope_check;
ALTER TABLE project_keys ADD CONSTRAINT project_keys_scope_check CHECK (scope IN ('ingest', 'evals'));
DROP TABLE otlp_daily;
DROP TABLE model_prices;
