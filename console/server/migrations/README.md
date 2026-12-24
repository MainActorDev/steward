# Console migrations

Numbered SQL files, `NNNN_name.sql` (four digits, lower-case name), applied in order at start by `src/db/migrate.ts`:
one transaction for the whole run, holding `pg_advisory_xact_lock`, each file in its own savepoint, each recorded in
`schema_migrations`. Migrations only expand (add tables, columns, indexes); a database that holds a migration id this
build does not know refuses to start (`DB_NEWER_THAN_CODE`). No `CREATE INDEX CONCURRENTLY` (not allowed inside a
transaction). A migration may ship an inverse `NNNN_name.down.sql` (only `0009` does): `migrate` never applies it;
`steward-console migrate --down-to <id>` runs the down files newest first in one transaction under the same lock, after
refusing while a Console is connected (`CONSOLE_RUNNING`; every running Console holds a shared presence lock) and
after a pre-down dump (`pre-migration.<from>-<to>.<stamp>.dump`). Without down files the rollback is the older image
plus the pre-migration dump.

| File | Stage | Adds |
|---|---|---|
| `0001_accounts_projects.sql` | 1.3 | users, sessions, invites, reset and setup tokens, `audit_log`, `login_events`, projects, project keys |
| `0002_telemetry.sql` | 1.4 | `spans`, `usage`, `unknown_events`, `ingest_rejections` |
| `0003_jobs.sql` | 1.5 | `job_runs` |
| `0004_read_indexes.sql` | 3.1 | `usage_ts (project_id, ts)`, `usage_session (project_id, session_id)` for the read API |
| `0007_approvals.sql` | 6.2 | `approvals` (one row per gated tool call, unique `(project_id, span_id)`), its inbox and history indexes, `project_webhooks.events` |
| `0009_evals.sql` (+ `0009_evals.down.sql`) | 8.2 | `evals` key scope; `eval_suites` (gate + ETag), `eval_runs` (immutable, kept forever; suite-time, baseline (passing runs) and version indexes), loose `eval_results` and `eval_case_details`, `eval_purge_runs` (case rows purged in the background after a project or suite delete), the partial index `spans_runs_prod` (runs list without eval sessions) |
| `0008_agents.sql` | 7.2 | `agents` (per-agent version counter), `agent_versions` (immutable: a `BEFORE UPDATE` trigger raises; no CHECK on content columns), `agent_aliases` (with the alias's ETag), `agent_alias_moves` (history) and its keyset index; all removed only with the project |

Plans: `plans/20261216T045901Z-butler-console-v1-plan.md` (phase 1), `plans/20261216T045901Z-butler-console-v1-phase-3-plan.md` (phase 3).
