# @mainactordev/steward-console-server

The Steward Console server (plan `plans/20261216T045901Z-butler-console-v1-plan.md`, design
`docs/design/20261216T092837Z-steward-console.md`). Stage 1.2 built the scaffold (boot, unsafe-configuration
refusals, migrations under a lock, health checks); stage 1.3 added accounts, sessions, roles, projects and project keys;
stage 1.4 adds `POST /v1/events`. Backups and the Compose install arrive in 1.5.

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

TLS to PostgreSQL: add `?sslmode=verify-full&sslrootcert=/path/ca.pem` to `DATABASE_URL`, or set `PGSSLMODE` (and
`PGSSLROOTCERT`) in the environment; node-postgres reads `PGSSLMODE` when the URL has no `sslmode`, and `pg_dump`
reads both. Note: node-postgres treats `sslmode=require` as `verify-full` unless `uselibpqcompat=true` is added.

Boot order: config → loopback rule → wait for PostgreSQL (up to 60 s; connection errors and the "role or database not
created yet" answers 28P01, 28000, 3D000, 57P03 are retried) → migrations → one timed Argon2id hash (logged as
`argon2Ms`) → claim token (logins on, no admin) → HTTP. `SIGTERM`/`SIGINT` drain in-flight
requests for up to 30 s.

| Route | Answer |
|---|---|
| `GET /healthz` | 200 while the process runs (no database) |
| `GET /readyz` | 200 when PostgreSQL answers and every migration is applied; else 503 problem `DB_UNAVAILABLE`, `DB_BUSY` or `NOT_READY` with `Retry-After` |

Every error is problem JSON (RFC 9457): `{ type, title, status, code, detail }`, `content-type:
application/problem+json`. Request bodies are limited to 1 MiB. Every `/api` route must declare `config.role`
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
events and prints the ack latency (target: p99 ≤ 500 ms, design Q1).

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
Vitest runs at most 2 workers.
