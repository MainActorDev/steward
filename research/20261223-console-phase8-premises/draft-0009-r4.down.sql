-- DRAFT 0009 r4 DOWN: the exact inverse of draft-0009-r4.sql (r3's down plus the spans_runs_prod index). The command
-- refuses with CONSOLE_RUNNING while a Console is connected (r4, W16) and dumps through the released helper (W19).
-- DRAFT 0009 r3 DOWN (D21 (a), review W2): the exact inverse of draft-0009-r3.sql, for `steward-console migrate
-- --down-to 0008`. Loses only what 0009 added: every eval suite, gate, run, case result and detail, the purge queue,
-- and every key of scope 'evals' (deleted, listed in the command's log and audit row first; their CI posts then get
-- 0.5.0's 404). Telemetry, content, approvals, budgets, webhooks, agents, audit rows (incl. eval_* audit rows), users,
-- keys of scope 'ingest' and settings are kept. Runs in the migrator's one transaction under its advisory lock.
DROP INDEX spans_runs_prod;
DROP TABLE eval_purge_runs, eval_case_details, eval_results, eval_runs, eval_suites;
DROP FUNCTION eval_rows_immutable();
DELETE FROM project_keys WHERE scope = 'evals';
ALTER TABLE project_keys DROP CONSTRAINT project_keys_scope_check;
ALTER TABLE project_keys ADD CONSTRAINT project_keys_scope_check CHECK (scope IN ('ingest'));
DELETE FROM schema_migrations WHERE id = 9;
