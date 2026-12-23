-- 0009 evals DOWN (D21): the exact inverse of 0009_evals.sql, run only by `steward-console migrate --down-to 0008`, in
-- one transaction under the migration lock, after the CONSOLE_RUNNING guard and the pre-down dump. Loses only what 0009
-- added: every eval suite, gate, run, case result and detail, the purge queue, and every key of scope 'evals' (listed
-- in the command's log and audit row first). Telemetry, content, approvals, budgets, webhooks, agents, audit rows
-- (eval_* rows included), users, 'ingest' keys and settings are kept. The command removes the schema_migrations row.
DROP INDEX spans_runs_prod;
DROP TABLE eval_purge_runs, eval_case_details, eval_results, eval_runs, eval_suites;
DROP FUNCTION eval_rows_immutable();
DELETE FROM project_keys WHERE scope = 'evals';
ALTER TABLE project_keys DROP CONSTRAINT project_keys_scope_check;
ALTER TABLE project_keys ADD CONSTRAINT project_keys_scope_check CHECK (scope IN ('ingest'));
