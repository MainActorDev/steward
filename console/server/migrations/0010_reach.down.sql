-- 0010 reach DOWN (phase-8 D21; phase-9 plan §7, §17, r4 R4): the exact inverse of 0010_reach.sql, run only by
-- `steward-console migrate --down-to 0009`, in one transaction under the migration lock, after the CONSOLE_RUNNING
-- guard and the pre-down dump (which still holds everything below). The command lists first, in its log and audit
-- row: every key of scope 'serve' and every project queued for purge with its spans + usage + content row counts.
--
-- Lost: the price table, `serve` keys, the OTLP daily counters, the `budgeted` mark (OTLP spend then counts toward
-- 0.6.0's hard limit too). Projects queued for purge are deleted now (the released cascade, about 4 s per 1 M rows;
-- the migrate command runs without a statement timeout). Kept: every OTLP span, usage row (with the cost it was
-- priced at) and content item; everything else.
DELETE FROM projects WHERE id IN (SELECT project_id FROM project_purge);
DROP TRIGGER spans_purge_dirty_ins ON spans;
DROP TRIGGER spans_purge_dirty_upd ON spans;
DROP TRIGGER usage_purge_dirty_ins ON usage;
DROP TRIGGER usage_purge_dirty_upd ON usage;
DROP TRIGGER content_purge_dirty_ins ON content;
DROP TRIGGER content_purge_dirty_upd ON content;
DROP FUNCTION project_purge_mark_dirty();
DROP TABLE project_purge;
ALTER TABLE projects DROP COLUMN deleting_at;
-- dropping the column drops 0010's usage_received_cost (it INCLUDEs budgeted) and usage_unpriced_otlp (its predicate
-- reads budgeted); 0006's index comes back as it was
ALTER TABLE usage DROP COLUMN budgeted;
CREATE INDEX usage_received_cost ON usage (project_id, received_at) INCLUDE (cost_usd, priced);
DELETE FROM project_keys WHERE scope = 'serve';
ALTER TABLE project_keys DROP CONSTRAINT project_keys_scope_check;
ALTER TABLE project_keys ADD CONSTRAINT project_keys_scope_check CHECK (scope IN ('ingest', 'evals'));
DROP INDEX spans_otlp_waiting;
DROP INDEX usage_otlp_waiting;
-- the whole table goes, every counter with it (incl. `sanitized`, added in the 9.2 build)
DROP TABLE otlp_daily;
DROP TABLE model_prices;
