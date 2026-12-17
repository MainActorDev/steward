# Architecture decision records

One-way-door decisions. Two-way doors stay as one-line Y-statements in the design doc's Decisions table.

| ADR | Title | Status | Date |
|---|---|---|---|
| [0001](0001-postgresql-17-console-database.md) | PostgreSQL 17 is the Console's only database | accepted | 2026-12-16 |
| [0002](0002-typescript-console-in-steward-repo.md) | The Console is TypeScript, inside the Steward repo | accepted | 2026-12-16 |
| [0003](0003-steward-push-ingest-and-otlp.md) | Steward pushes its own events to the Console; OTLP is a second receiver | accepted | 2026-12-16 |
| [0004](0004-telemetry-keys-project-and-span.md) | Telemetry rows are keyed by project and span | accepted | 2026-12-16 |
| [0005](0005-accounts-loopback-roles-argon2id.md) | Accounts: logins off only on loopback, two roles, Argon2id | accepted | 2026-12-16 |
| [0006](0006-content-off-by-default-redacted-twice.md) | Run content is off by default and redacted twice | accepted | 2026-12-16 |
