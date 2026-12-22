# @mainactordev/steward-console-server

The Steward Console server (plan `plans/20261216T045901Z-butler-console-v1-plan.md`, design
`docs/design/20261216T092837Z-steward-console.md`). Stage 1.2 built the scaffold (boot, unsafe-configuration
refusals, migrations under a lock, health checks); stage 1.3 added accounts, sessions, roles, projects and project keys;
stage 1.4 added `POST /v1/events`; stage 1.5 added jobs (backups, restore checks, retention), `steward-console
restore` and the Compose install (`console/deploy/`, runbook in `docs/console.md`); stage 3.1 (plan
`plans/20261216T045901Z-butler-console-v1-phase-3-plan.md`) adds the read API, the live stream `GET /api/live`, the
ingest metrics for the System page and the A2 bench (`bench/README.md`).

Node 24.16 or newer (Argon2id must run off the event loop; CI and the image use 24.24.0). PostgreSQL 17.

## Run

```bash
DATABASE_URL=postgres://steward_console:<hex password>@127.0.0.1:5432/steward \
  pnpm --filter @mainactordev/steward-console-server start
```

| Variable | Default | Meaning |
|---|---|---|
| `DATABASE_URL` | required | `postgres://user:password@host[:port]/database[?sslmode=…]`. Percent-encode `@ : / ? # %` in the password, or use a hex one (`openssl rand -hex 32`). Allowed query parameters: `sslmode`, `sslrootcert`, `sslcert`, `sslkey`, `uselibpqcompat`. A URL node-postgres would read differently from what is written is refused at start, without printing it. |
| `STEWARD_CONSOLE_HOST` | `127.0.0.1` | listen address |
| `STEWARD_CONSOLE_PORT` | `7430` | listen port (`0` = any free port) |
| `STEWARD_CONSOLE_LOGINS` | `off` | `off` = no accounts, allowed only on `127.0.0.0/8` or `::1`, every `/api` call acts as `local` (admin); `on` = accounts |
| `STEWARD_CONSOLE_PUBLIC_URL` | `http://127.0.0.1:<port>` with logins off; **required** with logins on | the origin users open (`https://console.example.com`, no path): invite and reset links, the CSRF `Origin` check |
| `STEWARD_CONSOLE_TRUST_PROXY` | none | comma-separated IPs or CIDRs (prefix 1–32 / 1–128) whose `X-Forwarded-For` is trusted for the client IP (Compose: the network subnet) |
| `STEWARD_CONSOLE_LOG_LEVEL` | `info` | `fatal` `error` `warn` `info` `debug` `trace` `silent` |
| `STEWARD_CONSOLE_BACKUP_DIR` | none = backups off (logged at boot) | absolute path for dumps (Compose: `/backups`); unset = no backup, no restore check, no pre-migration dump |
| `STEWARD_CONSOLE_BACKUP_KEEP` | `14` | daily dumps kept |
| `STEWARD_CONSOLE_SKIP_PRE_MIGRATION_DUMP` | unset | `1` = migrate even if the dump before a migration failed |
| `STEWARD_CONSOLE_JOBS` | `on` | `off` = this instance runs no scheduled job (retention, backup, restore check); for a second instance on the same database and the A2 bench's child; logged at start |
| `STEWARD_CONSOLE_SECRET_KEY` | unset | 32 bytes in base64 (`openssl rand -base64 32`): encrypts webhook URLs and signing secrets (stage 5.2). Unset = webhooks off (budgets still work); invalid = refuse to start. Never logged or stored; the server records only its key id in `console_settings` |
| `STEWARD_CONSOLE_SECRET_KEY_PREVIOUS` | unset | comma-separated older keys (at most 4) that may still open boxes while rotating; `steward-console secrets rotate` re-seals under the current key (docs/console.md) |
| `STEWARD_CONSOLE_APPROVAL_WAITS` | `200` | parked approval long-polls on this instance (1–100,000); past it a poll answers `503 APPROVAL_WAITS_FULL` + `Retry-After` (stage 6.2). Waiting polls hold no database connection |
| `STEWARD_CONSOLE_APPROVAL_WAITS_PER_PROJECT` | `50` | parked approval long-polls per project (1–100,000, at most `STEWARD_CONSOLE_APPROVAL_WAITS`, else the Console refuses to start), so one busy project cannot take every slot |
| `STEWARD_CONSOLE_DISK_BUDGET_GB` | unset | a budget in GB (1–1,000,000) for database + dump bytes on the System page (warning at 80 %); unset = the backup volume's filesystem size |

TLS to PostgreSQL: add `?sslmode=verify-full&sslrootcert=/path/ca.pem` to `DATABASE_URL`, or set `PGSSLMODE` (and
`PGSSLROOTCERT`) in the environment; node-postgres reads `PGSSLMODE` when the URL has no `sslmode`, and `pg_dump`
reads both; the Console passes the URL's `sslmode`/`sslrootcert`/`sslcert`/`sslkey` to `pg_dump` and `pg_restore` as
`PGSSLMODE`/`PGSSLROOTCERT`/`PGSSLCERT`/`PGSSLKEY` (they never get the URL). Note: node-postgres treats
`sslmode=require` as `verify-full` unless `uselibpqcompat=true` is added.

Boot order: config → loopback rule → wait for PostgreSQL (up to 60 s; connection errors and the "role or database not
created yet" answers 28P01, 28000, 3D000, 57P03 are retried) → the pre-migration dump when a migration is pending
(`pre-migration.<from>-<to>.<stamp>.dump`, newest 3 kept; a failed dump stops the start) → migrations → one timed Argon2id hash (logged as
`argon2Ms`) → claim token (logins on, no admin) → HTTP → jobs. `SIGTERM`/`SIGINT` drain in-flight
requests for up to 30 s, wait for a running job, and release the jobs lock.

## Jobs (stage 1.5)

Only the instance holding a PostgreSQL session advisory lock runs jobs (one at a time); another instance takes over
within seconds when it goes. Every run is a `job_runs` row (`running` → `ok`/`failed`/`skipped`, with details).

| Job | When (UTC) | Does |
|---|---|---|
| retention | hourly at :17 (and at once after a missed slot) | deletes, 5,000 rows per statement (60 s timeout): spans past the project's `retention_spans_days` and usage past `retention_usage_days` (never while it is NULL), by `received_at`; `unknown_events` 30 days; `ingest_rejections` 30 days after last seen; `login_events` 90 days; expired sessions; used or expired invites, resets and setup tokens after 1 day; `job_runs` 90 days; `exporter_stats` entries unseen 30 days. `audit_log` is never deleted |
| backup | 03:00 unless today's dump exists; at once when the newest good dump is over 24 h old | `steward-console.<YYYYMMDD>.dump` (custom format) with the row count of every table taken in the dump's own snapshot; newest `STEWARD_CONSOLE_BACKUP_KEEP` kept; free bytes recorded |
| restore check | Sunday 04:00; at once when the last good one is over 7 days old | restores the newest dump into `steward_restore_check_<yyyymmddhhmmss>`, compares the counts, drops it (and any such database older than a day) |

A failing backup or restore check is retried at most once an hour (backup) or every 6 hours (restore check), whatever
the outcome; with backups off neither is scheduled. The Console's role needs `CREATEDB` for the restore check.

`steward-console restore <file> --yes` replaces the database's contents with a dump (`pg_restore --clean --if-exists
--no-owner --exit-on-error`) and prints the row counts; stop the console service first.

| Route | Answer |
|---|---|
| `GET /healthz` | 200 while the process runs (no database) |
| `GET /readyz` | 200 when PostgreSQL answers and every migration is applied; else 503 problem `DB_UNAVAILABLE`, `DB_BUSY` or `NOT_READY` with `Retry-After` |

Every error is problem JSON (RFC 9457): `{ type, title, status, code, detail, requestId }`, `content-type:
application/problem+json`; `requestId` equals the `x-request-id` header every answer carries. `/api` answers are
`cache-control: no-store`. Request bodies are limited to 1 MiB. Every `/api` route must declare `config.role`
(`public`, `session`, `member`, `admin`), or the app refuses to start.

## Accounts (logins on)

- **First admin.** On a start with no enabled admin the server prints one line, outside the JSON log:
  `STEWARD CONSOLE CLAIM TOKEN: <token> (open <public URL>/setup and paste it; it works once)`. `POST /api/auth/setup`
  `{ token, email, name, password }` creates the admin. A later start without an admin replaces an unused token. This
  is the only secret the Console ever prints.
- **Users.** An admin creates a user (`POST /api/users`) and gets an invite link (`<public URL>/invite#token=…`, 24 h,
  once); `POST /api/auth/accept-invite { token, password }` sets the password. No email is sent.
- **Password reset.** `steward-console admin reset <email>` (in the container) prints `<public URL>/reset#token=…`
  (1 h, once); `POST /api/auth/reset { token, password }` sets the password and signs the user out everywhere.
- **Sign-in.** `POST /api/auth/login { email, password }` sets `__Host-steward_session` (HttpOnly, Secure, SameSite=Lax,
  7 days, sliding). 5 failed attempts per (IP, email) or 50 per IP in 15 minutes → 429 with `Retry-After`.
  Passwords: 12–1,024 characters, Argon2id (m = 19,456 KiB, t = 2, p = 1).
- **Roles.** `admin` changes users, projects and keys; `member` reads everything and changes only their own password
  (`POST /api/auth/password`). The last enabled admin cannot be demoted or disabled (409 `LAST_ADMIN`).
- **State-changing requests** (`POST`, `PATCH`, `DELETE` under `/api`) must be `application/json` (send `{}` when there
  is nothing to say) and carry `Sec-Fetch-Site: same-origin`, or, without that header, an `Origin` equal to
  `STEWARD_CONSOLE_PUBLIC_URL`; otherwise 403 `CSRF`. Browsers send these by themselves; scripts send `Origin`.
- **Logins off**: `/api` answers only to a loopback `Host` (`localhost`, `*.localhost`, `127.x.x.x`, `[::1]`, with no
  port or the Console's), else 421 `MISDIRECTED`; this blocks DNS-rebinding pages.
- **Records.** `audit_log` keeps every change to users, projects and keys with the actor's name, forever; sign-ins go to
  `login_events` (time, outcome, user, email as typed, IP, request id), kept 90 days (pruned from stage 1.5).

| Route | Role |
|---|---|
| `POST /api/auth/{login, setup, accept-invite, reset}` | public (setup only while no admin exists) |
| `POST /api/auth/logout`, `GET /api/auth/me`, `POST /api/auth/password` | any signed-in user |
| `GET /api/users`, `GET /api/projects`, `GET /api/projects/:id`, `GET /api/projects/:id/keys`, `GET /api/audit` | member or admin |
| stage 3.1 reads: `GET /api/projects/:id/{delete-preview, runs, agents, runs/:runId/trace, sessions, sessions/:sessionId, errors, usage}`, `GET /api/system`, `GET /api/live` | member or admin (shapes: `docs/console.md` "Read API") |
| `POST /api/users`, `POST /api/users/:id/invite`, `PATCH /api/users/:id`, `POST /api/sessions/revoke-all` | admin |
| `POST /api/projects`, `PATCH /api/projects/:id`, `DELETE /api/projects/:id` (`{ confirm: <id> }`) | admin |
| `POST /api/projects/:id/keys` (returns the key once), `POST /api/projects/:id/keys/:keyId/revoke` | admin |

Project keys look like `stw_<16 hex>_<43 base64url>`; only the SHA-256 of the secret part is stored. Deleting a project
deletes its keys and data; the audit row keeps the key ids, labels and row counts.

## Ingest (`POST /v1/events`, stage 1.4)

Apps send events with `consoleExporter({ url: '<public URL>/v1/events', key })` (`docs/console.md`). The request:
`Authorization: Bearer stw_<key id>_<secret>`, `Content-Type: application/json`, no `Content-Encoding`, body
`{ events: [...], exporter?: { dropped, rejected, sdkVersion, instanceId } }`, at most 1 MiB and 1,000 events.

| Answer | When |
|---|---|
| 200 `{ accepted, rejected: [{ index, code }] }` | stored; `rejected` lists items that were not (`PROJECT_MISMATCH`, `INVALID_EVENT`, `TOO_LARGE` > 64 KiB); the exporter does not resend them |
| 400 `INVALID_BATCH` | the body is not `{ events: [1 or more] }` or not JSON |
| 401 `KEY_INVALID` | no key, malformed, unknown, wrong secret, revoked, or its project deleted (checked before the body is read) |
| 413 `BODY_TOO_LARGE` / `BATCH_TOO_LARGE` | over 1 MiB / over 1,000 events: the exporter splits the batch |
| 415 `UNSUPPORTED_MEDIA_TYPE` | a `Content-Encoding` other than `identity`, or not JSON |
| 429 `RATE_LIMITED` | more than 20 requests per second per key (burst 40); `Retry-After` set |
| 503 `DB_UNAVAILABLE` / `DB_BUSY` | nothing of the batch was stored; `Retry-After` set; the exporter retries |

Every batch is checked item by item before anything is written, then written in one transaction. A span is stored once
per project (`(project_id, span_id)`), whatever arrives twice or out of order: a start never changes a stored row, an
end writes every field, `received_at` keeps the first arrival. Events of an unknown type or schema version are kept raw
in `unknown_events`. Per key the Console keeps `last_used_at`, the exporter's dropped/rejected counts per process
(`exporter_stats`, never double-counted on a resend), the number of distinct rejected items (`rejected_total`) and,
when an app's clock is more than 5 minutes off, `skew_ms`/`skew_seen_at`.

Bench: `STEWARD_TEST_PG=… pnpm --filter @mainactordev/steward-console-server bench:ingest` posts 200 batches of 200 real
events and prints the ack latency (target: p99 ≤ 500 ms, design Q1). The A2 bench (`bench:a2`, stage 3.1) measures the
reads, ingest and 200 live streams on a year of data: `bench/README.md`.

## Read API and live view (stage 3.1)

Routes, answers, cursors and the live protocol: `docs/console.md` "Read API". The response schemas (Zod) are in
`src/read/schemas.ts`, exported as `@mainactordev/steward-console-server/read-schemas` for the web app's types (it
imports only `zod`). The live publisher is in-process: after a batch commits, the ingest route hands the run ids to every
open stream that may read the project (`src/live/access.ts`), each coalesced to one message per second; at most 200
streams per instance. The System page's ingest numbers are this instance's last 5 minutes, kept in memory (at most
50,000 requests).

## Migrations

`migrations/NNNN_name.sql`, applied at start in one transaction holding `pg_advisory_xact_lock` (two instances starting
at once apply each migration once). A database holding a migration this build does not know refuses to start
(`DB_NEWER_THAN_CODE`). See `migrations/README.md`.

## Test

```bash
STEWARD_TEST_PG=postgres://postgres@127.0.0.1:5432/postgres pnpm --filter @mainactordev/steward-console-server check
```

`STEWARD_TEST_PG` names a maintenance database of a role that may `CREATE DATABASE`. The run creates one template
database (migrated once) and clones it per test file; all of them (`steward_test_<run>_*`) are dropped at the end.
Without `STEWARD_TEST_PG` the database suites are skipped and say so in their names; with `CI` set they fail instead.
Vitest runs at most 2 workers. The backup and restore-check tests need `pg_dump`/`pg_restore` (17 or newer) on `PATH`
and run as a role the harness creates (`LOGIN CREATEDB NOSUPERUSER`), so `STEWARD_TEST_PG`'s role must be allowed to
create roles (the CI action's user is a superuser).
