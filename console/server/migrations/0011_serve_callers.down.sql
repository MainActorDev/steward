-- 0011 serve callers DOWN (steward serve plan §17): the exact inverse of 0011_serve_callers.sql, run only by
-- `steward-console migrate --down-to 0010`, in one transaction under the migration lock, after the CONSOLE_RUNNING guard
-- and the pre-down dump (which still holds everything below). The command lists first, in its log and audit row, every
-- serve key whose limits or budget this drops.
--
-- Lost: per-key budgets and limits (every per-key hard stop in force stops applying; the project budget is unaffected)
-- and the serve-key attribution of usage rows and runs (per-key spend history becomes unattributable; the rows and
-- their cost stay, and `spans.attrs` still holds each event's `caller` as sent).
ALTER TABLE project_keys DROP CONSTRAINT project_keys_serve_limits;
ALTER TABLE project_keys DROP COLUMN concurrent_runs;
ALTER TABLE project_keys DROP COLUMN runs_per_minute;
ALTER TABLE project_keys DROP COLUMN budget_hard_usd;
ALTER TABLE project_keys DROP COLUMN budget_soft_usd;
-- dropping the columns drops their partial indexes (usage_serve_key, spans_serve_key)
ALTER TABLE spans DROP COLUMN serve_key_id;
ALTER TABLE usage DROP COLUMN serve_key_id;
