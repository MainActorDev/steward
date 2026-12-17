# Steward Console — the SDK side

The Steward Console is a self-hosted server that stores and shows what your Steward apps do (runs, traces, cost) for several projects and several people. Its design is `docs/design/20261216T092837Z-steward-console.md`; the build plan is `plans/20261216T045901Z-butler-console-v1-plan.md`.

This page covers what lives in the Steward package, and the Console server as far as it is built (stages 1.2 and 1.3: scaffold, accounts, projects and keys).

## Send your events to a Console

```ts
import { createTelemetry, consoleExporter } from '@mainactordev/steward';

const exporter = consoleExporter({
  url: 'https://console.example.com/v1/events',   // the full ingest URL, path included
  key: process.env.STEWARD_CONSOLE_KEY!,          // stw_<keyId>_<secret>, created per project in the Console
});

const telemetry = createTelemetry({ projectId: 'my-chatbot', observers: [exporter.observe] });
// runLoop(…, { telemetry }), registerConversationApi(app, { …, telemetry }), workflows, fan-out — as in docs/telemetry.md

process.on('SIGTERM', async () => { await exporter.close(); process.exit(0); });
```

The exporter is an ordinary telemetry observer, so it can sit next to the SQLite sink and the OTLP exporter. It sends every start and end event (the Console's live view needs the starts). The Console takes the project from the key, never from the event: the `projectId` you give `createTelemetry` must be the key's project, or the Console rejects those events.

## Options

| Option | Default | Meaning |
|---|---|---|
| `url` | required | Full ingest URL (`…/v1/events`). Checked at construction: an invalid or non-http(s) URL throws a `TypeError` at app start. |
| `key` | required | The project key, sent as `Authorization: Bearer <key>`. Never written to a log line. |
| `batchSize` | 200 | Events per POST. |
| `batchBytes` | 512 KiB | Serialised events per POST, so a batch stays under the Console's 1 MiB body limit. |
| `flushMs` | 1000 | How long a partial batch waits before it is sent. A full batch goes at once. |
| `maxQueue` | 10,000 | Events kept in memory. Past it the oldest event (not in the POST in flight) is dropped and counted. |
| `timeoutMs` | 5000 | Per POST. A request that takes longer counts as a network error. |
| `fetchImpl`, `sleep`, `now`, `random`, `log` | `fetch`, timers, `Date.now`, `Math.random`, `console.warn` | Test seams. |

## What each answer means

The exporter is the only retry layer between your app and the Console (the Console and its proxy do not retry). One POST is in flight at a time; a failed batch stays at the head of the queue.

| Console answer | What the exporter does |
|---|---|
| 2xx | Delivered. Items listed in the body's `rejected` array are counted as `rejected`, the rest as `sent`. |
| network error, timeout, 408, 429, 5xx (incl. the proxy's 502 while the Console restarts) | Retry the same batch after a full-jitter backoff: a random delay up to 1 s, 2 s, 4 s … capped at 60 s. A `Retry-After` header (seconds or an HTTP date, capped at 300 s) replaces the random delay. |
| 401 / 403 (key revoked or rotated) | Keep every event, retry every 60 s, set `stats().authFailing`, write at most one log line a minute. Delivery resumes as soon as the key works again. |
| 413 | Split the batch in half and retry. A one-event batch that is still too large is dropped and counted as `rejected`. |
| any other 4xx (404, 400 …) | The batch is malformed or the URL is wrong: drop it, count it as `rejected`, write one log line. |

The Console stores events idempotently (a span is keyed by project and span id), so a batch resent after a lost answer changes nothing.

## Stats

`exporter.stats()` returns:

| Field | Meaning |
|---|---|
| `queued` | Events in memory, including the batch in flight. |
| `sent` | Events the Console accepted. |
| `dropped` | Events lost on this side: queue overflow, an event that could not be serialised, events still queued when `close()` gave up. |
| `rejected` | Events the Console refused (malformed batch, per-item rejection, a single event over the size limit). |
| `batches` | POSTs answered 2xx. |
| `retries` | Failed attempts that are retried, auth failures included. |
| `splits` | 413 splits. |
| `authFailing` | The last answer was 401/403. |
| `lastStatus` | HTTP status of the last attempt; `0` = network error or timeout; `null` = nothing sent yet. |

Each POST also tells the Console the exporter's own `dropped` and `rejected` counts, the Steward version and a random per-process `instanceId`, so the Console can show losses per key.

## Shutdown

- `flush()` sends what is queued and resolves when it is delivered, or after an attempt fails (the exporter then keeps retrying in the background).
- `close(deadlineMs = 5000)` stops accepting events, sends what is queued (with one last attempt even in the middle of a backoff), and waits at most `deadlineMs`. Whatever is still queued then is counted as `dropped`.
- Every timer is unref'd: the exporter never keeps your process alive. Events still in memory when the process exits without `close()` (or crashes) are lost. At 10,000 events the queue holds about half a day to two days of traffic at roughly 100 runs a day.

The exporter follows the observer contract of `docs/telemetry.md`: it never throws into a run, and a run with it attached returns exactly what a run without it returns.

## Event contracts

A deployed Console must keep accepting events from apps on older Steward versions. The wire format of each schema version is pinned by recorded fixtures in `contracts/events/v<N>/`; the rule for changing an event is in `contracts/events/README.md`. In short: a change to what Steward emits must regenerate the fixtures in the same commit (`STEWARD_UPDATE_FIXTURES=1 npx vitest run test/contracts-events.test.ts`); adding a field keeps the version, renaming or removing one needs a new version.

## Subpath exports

`@mainactordev/steward/telemetry/events` and `@mainactordev/steward/telemetry/hooks` expose the event types, `TELEMETRY_SCHEMA_VERSION` and `PROJECT_ID_RE` without loading the package barrel (which pulls in the SQLite sink and its native driver). The Console server imports through these.

## The Console server (stages 1.2–1.5)

`console/server` (`@mainactordev/steward-console-server`) boots, refuses unsafe configurations, migrates PostgreSQL 17
under a lock, answers `/healthz` and `/readyz`, has accounts, roles, projects and project keys (stage 1.3) and stores
events sent to `POST /v1/events` (stage 1.4), runs its own backups, restore checks and retention, and installs with Docker Compose (stage 1.5,
below). Configuration, routes and the test setup are in
`console/server/README.md`.

- **Logins off means loopback only.** With `STEWARD_CONSOLE_LOGINS=off` (the default) the Console refuses to start on
  anything but `127.0.0.0/8` or `::1`.
- **`DATABASE_URL` must be read exactly as written.** node-postgres reads a raw password such as `p@ss&word:/x` as a
  different host, silently; the Console refuses such a URL at start without printing it. Percent-encode `@ : / ? # %`
  in the password, or generate a hex one (`openssl rand -hex 32`).
- **External PostgreSQL with TLS.** Add `?sslmode=verify-full&sslrootcert=/path/ca.pem` to `DATABASE_URL` (allowed query
  parameters: `sslmode`, `sslrootcert`, `sslcert`, `sslkey`, `uselibpqcompat`), or set `PGSSLMODE` and `PGSSLROOTCERT`
  in the Console's environment: node-postgres reads `PGSSLMODE` when the URL has no `sslmode`, and `pg_dump`/`pg_restore`
  (backups, stage 1.5) read both. node-postgres treats `sslmode=require` as `verify-full`; add `uselibpqcompat=true`
  for libpq's meaning. The Compose file's external-Postgres block (stage 1.5) repeats this.
- **Health.** `/healthz` answers while the process runs (use it for the container health check); `/readyz` only when
  PostgreSQL answers and every migration is applied (503 problem with `Retry-After` otherwise; use it for uptime checks).
- **Accounts (logins on).** The first start prints a one-time claim token (`STEWARD CONSOLE CLAIM TOKEN: …`) for
  `/setup`; admins then invite users (links valid 24 h) and reset passwords with `steward-console admin reset <email>`
  (1 h). Members read everything and change only their own password. Set `STEWARD_CONSOLE_PUBLIC_URL` to the address
  users open; scripts calling the API send `Origin: <that URL>` and JSON bodies.
- **Project keys** for the exporter (`consoleExporter({ key })`) are created per project by an admin and shown once.
- **Ingest.** Every span is stored once per project however often a batch is resent; items the Console refuses come
  back by index and are counted per key; a key that is revoked, or whose project was deleted, gets 401 and the exporter
  keeps its queue (`stats().authFailing`). More than 20 batches per second per key get 429. An app clock more than
  5 minutes off the Console's flags the key.

## Install (Docker Compose)

One server with Docker, ports 80 and 443 reachable, and a DNS name pointing at it. Everything lives in `console/deploy/`:
Caddy (HTTPS, certificate by itself), the Console, PostgreSQL 17.

```bash
git clone https://github.com/MainActorDev/steward && cd steward/console/deploy
cp .env.example .env                 # DOMAIN=console.example.com
sed -i "s/^STEWARD_DB_PASSWORD=.*/STEWARD_DB_PASSWORD=$(openssl rand -hex 32)/" .env
sed -i "s/^POSTGRES_SUPERUSER_PASSWORD=.*/POSTGRES_SUPERUSER_PASSWORD=$(openssl rand -hex 32)/" .env
cp console.env.example console.env   # optional settings; all commented out
docker compose up -d --build
docker compose logs console | grep 'CLAIM TOKEN'
```

- **Passwords are hex** (`openssl rand -hex 32`): they go into `DATABASE_URL` unencoded. The Console's database role
  `steward_console` has `LOGIN CREATEDB` and is **not** a superuser; the image's superuser password is used by nobody.
- **Every service restarts by itself** (`restart: unless-stopped`), also after a reboot. Logs rotate (10 MB × 5).
- **External PostgreSQL**: see the commented block at the end of `compose.yml` (the `CREATE ROLE`, and TLS:
  `?sslmode=…` in `DATABASE_URL` reaches `pg_dump` as `PGSSLMODE`; or set `PGSSLMODE`/`PGSSLROOTCERT` in
  `console.env`). The image's `pg_dump` is PostgreSQL 17, so the server must be 17 or older.

### First admin, projects and keys (no UI yet: `curl`)

State-changing calls need JSON and an `Origin` equal to the public URL; the session is a cookie, so keep a cookie jar.

```bash
C=https://console.example.com
J="-H content-type:application/json -H origin:$C -b jar -c jar"
curl -s $J $C/api/auth/setup -d '{"token":"<claim token>","email":"you@example.com","name":"You","password":"<12+ characters>"}'
curl -s $J $C/api/auth/login -d '{"email":"you@example.com","password":"<password>"}'
curl -s $J $C/api/projects -d '{"id":"my-chatbot","name":"My chatbot"}'
curl -s $J $C/api/projects/my-chatbot/keys -d '{"label":"production"}'   # the "secret" is shown once
curl -s $J $C/api/users -d '{"email":"colleague@example.com","name":"Colleague"}'   # returns an invite link (24 h)
```

Then in the app: `consoleExporter({ url: 'https://console.example.com/v1/events', key: '<the secret>' })`.

## Runbook

| Task | How |
|---|---|
| **Backups** | Automatic: a dump every day at 03:00 UTC (and at the next start when the last good one is over 24 h old) in the `backups` volume, `steward-console.<YYYYMMDD>.dump`, newest 14 kept (`STEWARD_CONSOLE_BACKUP_KEEP`). Before every migration an extra `pre-migration.<from>-<to>.<stamp>.dump` (newest 3 kept). Every Sunday 04:00 UTC the newest dump is restored into a scratch database and its row counts compared (the restore check). Runs are in `job_runs`. |
| **Copy backups off the server** | The volume is on the same disk: copy it elsewhere, encrypted, with your own tool, e.g. `docker compose cp console:/backups ./console-backups`, then `age`/`gpg` and `rsync`/`rclone`; delete the local copy afterwards. |
| **Restore a dump** | `docker compose stop console`, then `docker compose run --rm console steward-console restore /backups/<file>.dump --yes` (replaces every table; prints the row counts), then `docker compose start console`. |
| **Upgrade** | `git pull && docker compose up -d --build`. Migrations run at start, after the automatic pre-migration dump; if that dump fails the Console refuses to start (fix the backup volume, or set `STEWARD_CONSOLE_SKIP_PRE_MIGRATION_DUMP=1` for one start). No downgrade: restore the pre-migration dump with the old build. |
| **Rotate the database password** | `docker compose exec postgres psql -U postgres -c "ALTER ROLE steward_console PASSWORD '<new hex>'"`, put it in `.env` as `STEWARD_DB_PASSWORD`, `docker compose up -d console`. |
| **Rotate a project key** | Create a new key for the project, deploy it to the app, then revoke the old one (`POST /api/projects/<id>/keys/<keyId>/revoke`). |
| **Sign out everyone** | `POST /api/sessions/revoke-all` as an admin. |
| **Reset a password (also an admin's)** | `docker compose exec console steward-console admin reset <email>` prints a link valid for 1 hour. |
| **Certificate** | Caddy renews by itself; watch the expiry with an external uptime check on `https://<DOMAIN>/readyz` (it also tells you when the database is down). |

## Privacy notes

What the Console stores about people: Console accounts (name, email, role, password hash), the audit log (actor names
and emails with every change, kept forever), **sign-in records** (`login_events`: time, outcome, the email as typed,
the client IP, the user when the email matched; kept **90 days**, then deleted by the hourly retention job), and
sessions (until they expire). Telemetry carries no message text, tool arguments or results (sizes and codes only).
Retention per project: spans 365 days by default, usage forever unless set; rejected and unknown events 30 days;
job runs 90 days. Backups hold everything the database holds, for as long as you keep them.
