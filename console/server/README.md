# @mainactordev/steward-console-server

The Steward Console server (plan `plans/20261216T045901Z-butler-console-v1-plan.md`, design
`docs/design/20261216T092837Z-steward-console.md`). Stage 1.2 is the scaffold: it boots, refuses unsafe
configurations, migrates PostgreSQL under a lock and answers health checks. Accounts, projects and keys arrive in
stage 1.3, ingest in 1.4, backups and the Compose install in 1.5.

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
| `STEWARD_CONSOLE_LOGINS` | `off` | `off` = no accounts, allowed only on `127.0.0.0/8` or `::1`; `on` = accounts (stage 1.3) |
| `STEWARD_CONSOLE_LOG_LEVEL` | `info` | `fatal` `error` `warn` `info` `debug` `trace` `silent` |

TLS to PostgreSQL: add `?sslmode=verify-full&sslrootcert=/path/ca.pem` to `DATABASE_URL`, or set `PGSSLMODE` (and
`PGSSLROOTCERT`) in the environment; node-postgres reads `PGSSLMODE` when the URL has no `sslmode`, and `pg_dump`
reads both. Note: node-postgres treats `sslmode=require` as `verify-full` unless `uselibpqcompat=true` is added.

Boot order: config → loopback rule → wait for PostgreSQL (up to 60 s; connection errors and the "role or database not
created yet" answers 28P01, 28000, 3D000, 57P03 are retried) → migrations → HTTP. `SIGTERM`/`SIGINT` drain in-flight
requests for up to 30 s.

| Route | Answer |
|---|---|
| `GET /healthz` | 200 while the process runs (no database) |
| `GET /readyz` | 200 when PostgreSQL answers and every migration is applied; else 503 problem `DB_UNAVAILABLE`, `DB_BUSY` or `NOT_READY` with `Retry-After` |

Every error is problem JSON (RFC 9457): `{ type, title, status, code, detail }`, `content-type:
application/problem+json`. Request bodies are limited to 1 MiB. Every `/api` route must declare `config.role`
(`public`, `session`, `member`, `admin`), or the app refuses to start.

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
