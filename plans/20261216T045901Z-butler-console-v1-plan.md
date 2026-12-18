# Steward Console — build plan (the whole arc, and phase 1 in detail)

- Source design (architecture source of truth): `docs/design/20261216T092837Z-steward-console.md`, rev 2, **approved** by the owner on 2026-12-16 ("approve"). This plan cites it and never changes it. ADRs `docs/adr/0001`–`0006`; grounded review `docs/design/20261216T092837Z-steward-console-review.md`.
- Brainstorm: `brainstorm/20261216T045901Z-butler-console-v1.md` (decisions C1–C11; C11 = design approved, hard budget fails open). Parent: `brainstorm/20261215T064704Z-butler-ai-platform.md`.
- Created: 2026-12-17 (WIB). Repo `MainActorDev/steward`, base `origin/main` @ `3595d42`. Written on branch `docs/console-plan`.
- Status: **r3 — approved** by the owner on 2026-12-17 ("yes" to the plan and to every phase-1 dependency in §6); the r3 diff check said ready for approval with two Low wording items (P1 → stage 1.5 init script: SQL on stdin via a quoted heredoc, never `psql -c`; P2 → stage 1.2 `DATABASE_URL` rule: allow a query string such as `?sslmode=require`, and document `PGSSLMODE`). Stage 1.1 may start. Earlier status: r3 — ready for diff check. Revised after review r1 (R1–R19) and the r2 re-review (N1–N8); see "Response to review r1" and "Response to r2 re-review" at the end. Phase 1 is planned to implementation depth; phases 2–9 are planned at arc depth (each gets its own stage plan before it is built). No product question blocks phase 1; the owner's explicit OK for the phase-1 dependency rows in §6 is still needed before stage 1.2 starts.
- Review: r1 reviewed by a fresh `hms-review-detailed-plan` pass, `reviews/20261216T045901Z-butler-console-v1-plan-review.md` (verdict on r1: Needs revision; 0 Critical, 0 High, 6 Medium, 13 Low; no owner questions; F1–F8 confirmed as engineering choices). That verdict stays the record for r1. The r2 re-review (same file, section "r2 re-review") closed R1–R19 and found N1–N8 (3 Medium, 5 Low); r3 fixes them and awaits a diff-only check against N1–N8.
- Evidence: `research/20261216-console-plan-premises/` (prototypes, one output file per run and per mutation, `FACTS.md`, `README.md`, `MANIFEST.sha256`; r2 added six probes and re-ran the exporter cases; r3 added six more; each listed in its README with "r2" / "r3"). Every prototype there is **a model of the seam, not the seam**: the real code is re-tested in its stage.

## 1. Decisions this plan builds on

Confirmed by the owner (word for word in the brainstorm's decision log and the design's Ledger):

| # | Decision | Where it binds this plan |
|---|---|---|
| C3 | The Console is open source and meant for other people to install | safe defaults, Compose install, docs in every phase |
| C4 | Accounts: logins off by default (localhost); when on, **admin** (manages projects, keys, users) and **member** (views everything); every member sees every project; key and user changes audited per person; **Argon2id**; a role check on every route; first-admin bootstrap; no OAuth/LDAP/SSO | stage 1.3 |
| C5, C6 | Design for the end goal G1–G8; delivery order is sequencing only; run content in scope, redacted, on per project | the arc (§3) keeps every capability |
| C7 | The Console lives in the Steward repo as packages | `console/server`, `console/web` in the pnpm workspace |
| C8 | ~10 projects, ~100 runs/day, server 6 vCPU / 12 GB; retention defaults: cost rows forever, run details 1 year, content 30 days, each per project | retention columns and job (stage 1.5) |
| C10 | Console server in TypeScript; database PostgreSQL 17 | whole arc |
| C11 | Design rev 2 approved; hard budget **fails open** when the Console is unreachable | phase 5 |
| C12 | This plan (r3) approved, and every phase-1 dependency row in §6 OK'd (owner, 2026-12-17: "yes") | stage 1.1 starts; §6 rows ticked |
| DC1–DC10 | The design's decisions (Postgres 17 only; TS in this repo; push ingest + OTLP second; `(project_id, span_id)` keys; accounts per C4; content off by default and redacted twice; retention by `received_at`; budget stop in an SDK interceptor; one instance; daily `pg_dump`, 14 kept, weekly restore check) | cited per stage |

Standing rules (owner, from earlier plans and the `butler` skill): merges are the owner's; one stage = one branch = one PR, branched from a fresh `origin/main`; no new runtime dependency without the owner's OK (rows in §6); every UI goes through a 2-variant sketch round, the owner picks, then a 1:1 build; Steward ships generic mechanisms only (no consumer names in `src/`).

## 2. Verified facts (main @ `3595d42`, 2026-12-17) and prototype results

Repo:
- No Console code exists: no `console/`, no `src/console/`, no `contracts/` directory (`ls`, 2026-12-17).
- The pnpm workspace has two members, `.` and `demo/ui` (`pnpm-workspace.yaml:1-3`). Root `pnpm check` = `tsc --noEmit && vitest run` for the root package only (`package.json` scripts); `tsconfig.json` includes `src`, `test`, `demo` only.
- CI (`.github/workflows/check.yml`): one job, pnpm 10, Node `24.12.0`, `pnpm install --frozen-lockfile`, `pnpm check`. No Postgres service. The 24.12.0 pin has no recorded reason (`git log -S24.12.0` → only `065b69b`, the stage-0 skeleton). `package.json` has no `engines` and no `packageManager`.
- Locked versions the Console reuses: fastify 5.12.5 (root devDependency), pg 8.23.0, zod 4.6.5, tsx 4.23.15, vitest 3.2.7, typescript 5.9.3, @types/pg 8.23.1 (`pnpm-lock.yaml`).
- The Postgres test leg convention: `STEWARD_TEST_PG` holds a connection string, the leg "skips honestly" without it (`test/storage-contract.test.ts:8,117-118`).
- Event schema v1: `src/telemetry/events.ts:9` (`TELEMETRY_SCHEMA_VERSION = 1`), `:44-52` (8 event types). Ids: 32-hex trace, 16-hex span (`src/telemetry/ids.ts:11-12`). Project id rule: `PROJECT_ID_RE` (`src/telemetry/hooks.ts:66`). Unpriced cost is `{ usd: null, priced: false }`, priced is `{ usd: number, priced: true }` (`src/telemetry/pricing.ts:27,32`).
- The OTLP exporter drops a failed batch and counts it (`src/telemetry/sinks/otlp.ts:146-148`); its shape (observe/flush/close/stats, `fetchImpl` test seam) is the model the Console exporter follows.
- The SQLite sink treats any type not ending in `.start` as an end (`src/telemetry/sinks/sqlite.ts:157`) and counts a failed write (`:176`), as the design says; that is phase 4's concern.
- `STEWARD_VERSION` lives in the barrel `src/index.ts:3`; `test/version.test.ts` checks it against `package.json`.
- The barrel `src/index.ts` re-exports the SQLite sink, which imports `better-sqlite3` at module load (`src/telemetry/sinks/sqlite.ts`, top import). `better-sqlite3@13.0.3` (the root dependency) ships prebuilt binaries for linux-x64/arm64 (glibc and musl), darwin and win32 inside its package (`out/native-build.prebuilds.txt`).
- Workflow runs emit a random session id: the run id is `wfr_${randomUUID().slice(0, 12)}` (`src/workflow/run.ts:109`) and is sent as `sessionId` on `workflow.start`/`workflow.end` (`:120`, `:80`) and on the stage runs (`:212`); the trace id is derived from it (`traceIdFrom`, `:119`).
- `.github/` holds only `workflows/check.yml`: no update bot is configured (`find .github -type f`; `git grep -i 'dependabot|renovate'` → 0 hits outside `research/` and `reviews/`).

Prototypes (all archived, numbers read from the archived output by a script; see the folder's `README.md`):

| Seam | What ran | Proven | Mutations that went red |
|---|---|---|---|
| Argon2id with Node's `crypto.argon2` (`argon2-proto.mjs`, `argon2-loop-probe.mjs`) | RFC 9106 known-answer vector; OWASP m = 19,456 KiB, t = 2, p = 1, 32-byte tag, 16-byte salt; PHC string; on Node 24.12.0, 24.16.0, 24.20.0, 24.24.0, 26.5.0 | KAT matches; round trip; wrong password refused; random salt; params read back from the stored string. **On Node 24.12.0 the async API blocks the event loop for the whole hash** (8 parallel hashes: 176.8 ms loop stall, `out/argon2.node24.12.none.txt`); fixed in **Node 24.16.0** by nodejs/node#62863 (`FACTS.md`) and measured there (r2): 8 parallel hashes 48 ms with 2.2 ms loop lag, p50 16.6 ms (`out/argon2.node24.16.none.txt`; loop probe 8–18 ms over 3 rounds, `out/argon2-loop-probe.node24.16.txt`). On 24.24.0: one hash p50 18.4 ms, p95 19.3 ms; 8 parallel hashes 54 ms with 0.9 ms loop lag (`out/argon2.node24.24.none.txt`) | fixed salt; verify with today's params instead of the stored ones; accept every password; argon2i instead of argon2id; hashing with the sync API (each red, `out/argon2.node24.24.*.txt`) |
| Ingest write path on real PostgreSQL 17.12 (`ingest-proto.mts`) | 1,360 real Steward events (40 runs from `runLoop` + `MockProvider`, every 5th unpriced), planned schema, planned validator (Zod 4) and writer | every span and usage row stored once; unpriced stored as NULL, never 0; replaying every batch leaves the tables byte-identical (hash includes `received_at`); a batch holding the same events twice is stored; end-before-start gives the same rows; a late start changes nothing; events naming another project are rejected `PROJECT_MISMATCH`; span ids reused by another project never touch the first project's rows; invalid items are rejected with their index and the rest stored; unknown type and unknown version stored raw; 30 rounds of two overlapping batches in opposite order on two connections: 0 deadlocks; two migrators at once: both succeed, each migration applied once (12/12, `out/ingest.none.txt`) | no in-batch de-duplication → error **21000**; rows keyed by `span_id` alone → the other project's rows overwritten; project taken from the event → cross-project write; start written as an upsert → late starts reopen ended spans; no validation → one bad item fails the whole batch (22P02); rows not sorted → **29 deadlocks** in 30 rounds; migrator without the advisory lock → 23505 (all 7 red, `out/ingest.*.txt`) |
| Exporter status-code table (`exporter-proto.mts`) | a model of `consoleExporter` against a scripted `node:http` fake Console on port 0 | 5xx and 502 retried until stored; connection refused keeps the queue; `Retry-After: 7` waits 7 s; backoff full-jitter 1 s → 60 s cap; 401 keeps every event, retries every 60 s, logs once a minute, delivers after the key works; 413 splits until it fits; 400 drops the batch as rejected and the next batch still goes; 1,300 events into a 1,000-event queue: 300 counted as dropped and exactly the newest 1,000 stored (r2 tightened this check from the newest 800 to all 1,000 and re-ran every case); a lost ack resent → stored once; bodies ≤ 512 KiB; `close()` flushes a partial batch (13/13, `out/exporter.none.txt`). The run found a real bug in the model: `close()` right after events were queued sent nothing (it trusted an earlier empty cut); fixed, and re-enacted by the `close-break` mutation | drop on 5xx; drop on 401; drop on 413; retry 400 forever; drop newest; ignore `Retry-After`; no 60 s cap; `close-break` (all 8 red, `out/exporter.*.txt`) |
| Backup → restore check (`backup-snapshot-proto.mts`) | 250K rows, a writer inserting during the dump (110,600 rows written meanwhile) | counts recorded **inside the dump's own snapshot** (`pg_export_snapshot()` + `pg_dump --snapshot`) equal the restored counts exactly | counting outside the snapshot → recorded 237,000 vs restored 242,800 (red, `out/backup-snapshot.no-snapshot.txt`) |
| Fastify 5.12.5 and pg_dump (`seams-probe.mts`) | `app.inject` | a 1.2 MB body → 413 `FST_ERR_CTP_BODY_TOO_LARGE` (default 1 MiB); `X-Forwarded-For` trusted only from the configured CIDR; **a body labelled `Content-Encoding: gzip` is parsed as plain JSON (Fastify ignores the header)**; pg_dump 18.4 → pg_restore into a scratch DB on a 17.12 server: counts equal | — (probe) |
| r2: real body sizes (`event-size-probe.mts`) | the 1,360 events above, cut as the exporter cuts them | average event 352 B; 200-event bodies 70,703–70,840 B; 100-event bodies 35,347–35,487 B; a 40,000 B limit is above every half batch and below every full batch (`out/event-size.40000.txt`) | — (probe) |
| r2: checks before the body is read (`onrequest-probe.mts`) | Fastify 5.12.5, key and encoding checks as `onRequest` hooks on the `/v1` scope | bad key + malformed 0.9 MiB body → 401 and the parser never runs; bad key + 1.2 MiB body → 401 (not 413); gzip label → 415 before parsing (`out/onrequest.none.txt`) | the same checks in `preHandler` → 400 / 413 / parsed body (red, `out/onrequest.prehandler.txt`) |
| r2: restore check as a non-superuser (`role-restore-probe.mts`) | scram-sha-256 cluster; role `steward_console` LOGIN CREATEDB NOSUPERUSER owning the database; password holding `@ & : /` passed as `PGPASSWORD` | `rolsuper f, rolcreatedb t`; `COPY … TO PROGRAM` refused (42501); a stale `steward_restore_check_…` database dropped by the role; CREATE DATABASE, pg_restore, DROP as the role; counts taken under `REPEATABLE READ READ ONLY` = restored counts while 112,600 rows were written (`out/role-restore.none.txt`). The first run failed on a mixed-case database name that `CREATE DATABASE` folded to lower case (`out/role-restore.none.run1-mixed-case-name.txt`) | role without CREATEDB → 42501; counting transaction left at READ COMMITTED → recorded 227,400 vs restored 200,200 (both red) |
| r2: resends of rejected and unknown items (`replay-extras-probe.mts`) | the same batch (1 invalid item, 2 unknown items) posted 3 times | the rejected item counts once; the unknown items are stored once each (`out/replay-extras.none.txt`) | a counter column (the r1 design) → 3; `bigserial` rows without a unique key (the r1 design) → 6 (both red) |
| r2: image install without build scripts (`native-build-probe.sh`) | a scratch copy of the repo manifests + `src/`, `pnpm@10.34.10 install --frozen-lockfile --ignore-scripts` | install exit 0; tsx runs the E13 subpath imports; `better-sqlite3` loads from its shipped prebuild (`out/native-build.txt`, `out/native-build.prebuilds.txt`) | — (probe) |
| r3: rejected and unknown items (`rej-dedupe-probe.mts`) | scram cluster; items de-duplicated and sorted by `item_sha256`; one `INSERT … ON CONFLICT DO UPDATE SET last_seen_at … RETURNING (xmax = 0) AS inserted`; `rejected_total` raised by the inserted rows | the same rejected item twice in one batch → one row; the same unknown item twice → one row; 4 posts of one item → total 1; rows aged out by retention → total still 1; 30 rounds of two concurrent opposite-order batches (40 rejected + 40 unknown each) → 0 deadlocks, total 1,201 = distinct items (`out/rej-dedupe.none.txt`) | no de-duplication → 21000; unsorted → 21 deadlocks; total += items per request → 4; total += `rowCount` (counts conflicts) → 3 (all red) |
| r3: job schedule (`schedule-probe.mts`) | pure model of E37, minute ticks, injected clock | a backup failing for 3 h → 3 attempts; no dump for 24 h → 4 skipped restore checks; stale by 30 h → one catch-up now, the next at 03:00; backups off → nothing; a healthy week → 7 dumps and 1 Sunday restore check (`out/schedule.none.txt`) | catch-up throttled by the last good run only (the r2 text) → 181 backup attempts in 3 h and 1,441 skipped restore checks in 24 h (red) |
| r3: role creation and the connection URL (`role-init-probe.sh`, `db-url-probe.mts`) | `psql -v pw=… PASSWORD :'pw'`; the §5.5 URL rule against `pg-connection-string` 2.14.0 (the copy `pg` uses) | a hex password and `p@ss&w:rd/x#y?z'q` both create the role and log in; the URL rule accepts a hex or percent-encoded password and refuses `p@ss&word:/x` (which pg alone parses as host `ss&word`) and the raw hostile password (`out/role-init.none.txt`, `out/db-url.none.txt`). The first URL rule was too loose and let `p@ss&word:/x` through (`out/db-url.none.run1-loose-regex.txt`) | shell-built `PASSWORD '${…}'` → syntax error on the quote; no URL rule → silent mis-parse (both red) |
| r3: readiness and auth codes (`isready-probe.sh`, `pgcodes.mts`) | a second server with `listen_addresses=''` (the image's init phase); node-postgres against the scram cluster | `pg_isready` on the socket says ready (exit 0) while `-h 127.0.0.1` gets no response (exit 2); a missing role and a wrong password both give **28P01** under scram, a missing database **3D000** (`out/isready.txt`, `out/pgcodes.txt`) | — (probe) |

Limits of the prototypes: they run on a Mac (Apple silicon), not the 6-vCPU server; the Postgres server came from the `@embedded-postgres/darwin-arm64` npm package because Docker's daemon was down and Homebrew's `postgresql@17` is not installed (`FACTS.md`); pg_dump was the 18.4 client (the image ships the 17 client). The r1 probes ran against a trust-auth cluster, the r2 role and replay probes against a scram-sha-256 one. Timings move between runs; the archived run is the one cited.

## 3. The arc

### 3.1 Order and why

The design's delivery column (`design §Goals`) fixes: G1 + G2 first; G3, G4, G6, G7 after G2; G5 after G3; G8 last. Inside that, this plan orders by what each phase needs from the one before:

1. **Phase 1 — foundation and ingest** (G1 server side, G2 ingest, the SDK exporter). Everything else stores into or reads from it.
2. **Phase 2 — UI sketch round** (no code). Placed before the first UI stage; it can run while phase 1 is built.
3. **Phase 3 — the Console web app and the read side of G2** (G1 screens, G2 runs/trace/sessions/usage/errors, live view, System page, load bench A2, published image).
4. **Phase 4 — G3 run content.** Before G5, because approvers see redacted tool arguments through the same redaction path (`design §Approvals`: "args redacted as content").
5. **Phase 5 — G4 budgets and alerts.** Its SDK change (a deny code) is small; it protects spend early.
6. **Phase 6 — G5 approvals.** Needs G3 (redaction) and its own SDK change (`HookCtx.signal`).
7. **Phase 7 — G6 agent versions and aliases.**
8. **Phase 8 — G7 evals and gates.** After G6, because a gate can be "no regression against the alias's last run" (`design §Evals`), which needs aliases.
9. **Phase 9 — G8 reach** (OTLP receiver; serve keys and `/v1/serve/authorize`). Last, per the design.

Phases 4–8 are independent apart from "G5 after G3" and "G7 after G6"; the owner can reorder them without changing any stage's content (non-blocking note, §10).

Each phase: SDK PR(s) first, then Console server PR(s), then Console web PR(s); each phase gets its own detailed stage plan and review before it is built; every merge is the owner's.

### 3.2 Phases

| Phase | Goal | Capabilities / design parts | PRs in dependency order | Acceptance checks closed |
|---|---|---|---|---|
| 0 | This plan and its evidence | — | rides as the first (docs-only) commits of PR 1.1 | — |
| 1 | An installable Console that accepts Steward's events safely, with accounts, projects and keys, backups and a Compose install | G1 (server side: accounts, roles, audit, projects, keys, deployment), G2 (ingest only), E4 exporter, E5, E6, E8, E9, E10, E14 runbook; `contracts/events/v1` | 1.1 SDK: exporter + event fixtures · 1.2 Console scaffold + DB + migrator · 1.3 accounts + projects + keys · 1.4 ingest · 1.5 jobs, backups, Docker, Compose + Caddy, update bot | A1, A3, A5 (CI part; the weekly job then runs in production), A6 (v1 without content), A7, A11 (classes that exist), A4 (`/v1/events` half) |
| 2 | Pick the Console's look and navigation | E7 design; `ui-design-system` greenfield path, 2 variants, owner picks | docs-only commit `sketches/console/` (lands with PR 3.2) | — |
| 3 | People can log in and see runs | G1 screens (setup, login, invite, reset, users, projects, keys, audit); G2 reads (runs with cursor pages incl. "running now", trace tree with per-call cost, sessions, errors, cost and tokens by day/model/agent, unpriced shown as unpriced, "abandoned" runs); SSE live view (in-process publisher, 200-stream cap); System page; A2 bench; image publishing with provenance attestation | 3.1 read API + SSE + bench · 3.2 `console/web` shell + account and admin screens · 3.3 monitoring screens + System page · 3.4 image publish workflow + docs | A2; A3 and A7 re-run over the new routes and static assets (stage plan: `plans/20261216T045901Z-butler-console-v1-phase-3-plan.md`) |
| 4 | Run content, redacted twice | G3; SDK: `content` event type, SQLite sink skips types it does not store, content capture interceptor, SDK redaction; Console: `content` table, project switch, Console redaction rules, content retention, delete a run's or session's content | 4.1 SDK · 4.2 Console server · 4.3 web | A8; A6 (content fixtures); A11 (content class) |
| 5 | Budgets and alerts | G4; SDK: optional `code` on a deny `Decision` kept by the loop, budget guard (fails open on the last known state, C11); Console: budget in every ack, `GET /v1/budget`, `budget_alerts`, `project_webhooks` (AES-256-GCM with `STEWARD_CONSOLE_SECRET_KEY`), `webhook_deliveries`, Standard Webhooks signing, SSRF guard, `steward-console secrets rotate` | 5.1 SDK · 5.2 Console server · 5.3 web | A10, A13 |
| 6 | Approvals inbox | G5; SDK: `HookCtx.signal`, approvals interceptor (expiry = min(30 min, remaining wall)); Console: `approvals`, long-poll without a held DB connection, 200-poll cap, audit, 30-day deletion | 6.1 SDK · 6.2 Console server · 6.3 web | A9 |
| 7 | Agent versions and aliases | G6; SDK: agent loader + `agent.version` on events; Console: `agents`, `agent_versions`, `agent_aliases`, ETag alias reads, audit | 7.1 SDK · 7.2 Console server · 7.3 web | A14 (alias part) |
| 8 | Evals and gates | G7; SDK: eval results carrying trace ids + a reporter + a CI command that exits non-zero on a failed gate; Console: `POST /v1/evals`, `eval_runs`, `eval_results`, gates, trends | 8.1 SDK · 8.2 Console server · 8.3 web | A14 (gate part) |
| 9 | Reach | G8; OTLP/HTTP receiver at `/otlp/v1/traces` (JSON + protobuf, gzip, 1 MiB after decompression, priced with Steward's price table); `serve` key scope + `POST /v1/serve/authorize` (Console side only; `steward serve` itself gets its own design when built, `design §Reach`) | 9.1 OTLP receiver · 9.2 serve scope | A12; A4 (`/otlp` half) |

### 3.3 Every SDK change in the design, mapped

| Design row (`design §SDK changes`) | Phase / PR |
|---|---|
| `src/console/` exporter | 1.1 |
| `src/console/` content capture | 4.1 |
| `src/console/` budget guard | 5.1 |
| `src/console/` approvals | 6.1 |
| `src/console/` agent loader | 7.1 |
| A `content` event type; the SQLite sink skips types it does not store | 4.1 |
| An optional `code` on a deny `Decision`, kept by the loop | 5.1 |
| `HookCtx.signal` (aborted on Stop and when the wall budget runs out) | 6.1 |
| `agent.version` filled on events | 7.1 |
| Eval results carrying trace IDs and a reporter that posts them | 8.1 |
| `contracts/events/v1/*.jsonl` + the regenerate-and-compare test (`design §Event versions`) | 1.1 (v1 types), 4.1 (content fixtures) |

### 3.4 Design elements, quality scenarios and failure modes, mapped

- Elements: E1 user → 3; E2, E3 exist (changed in 1.1, 4.1, 5.1, 6.1, 7.1, 8.1); E4 → 1.1, 4.1, 5.1, 6.1, 7.1, 8.1; E5 Caddy → 1.5; E6 server → 1.2 onward; E7 web → 3; E8 Postgres → 1.2/1.5; E9 jobs → 1.5 (+ content retention 4.2, approval/webhook deletion 5.2/6.2); E10 backup volume → 1.5; E11 OTLP apps → 9.1; E12 `steward serve` (Console side) → 9.2; E13 webhook receiver → 5.2; E14 off-server copy → runbook in 1.5 (the operator runs it).
- Quality scenarios: Q1 → A1 in 1.4; Q2 → A2 in 3.1; Q3 → A3 in 1.2/1.3, kept by every phase; Q4 → A4 in 1.4 and 9.1; Q5 → A5 in 1.5; Q6 → A6 in 1.1/1.4 and every later event change.
- Failure modes (`design §Failure modes`) built in phase 1: Console down, down beyond the queue, key revoked, batch too large, duplicate key in a batch, malformed event, app clock wrong (flag stored; shown in 3), Postgres down (503), disk full (retention + Docker log rotation; the gauge is on the System page in 3), retention failing (`job_runs`; banner in 3), bad migration (transaction + pre-migration dump), backup unusable (restore check), ingest flood (per-key bucket, size limits, pool wait), second instance (jobs lock). Later: abandoned-run display and waiting-connection caps (3), budget staleness and webhook failures (5), approval waits (6). Certificate renewal stays the operator's (design: deferred, operator).

### 3.5 Out of scope (only what the design itself excludes)

| Item | Design's reason |
|---|---|
| Per-project permissions | dropped by the owner (`design §Goals`, Non-goals; C4) |
| OAuth / SSO / LDAP | dropped by the owner (Non-goals; C4) |
| More than one Console instance (HA, zero-downtime upgrades) | DC9: one instance; trigger to revisit = a confirmed need for HA → `LISTEN/NOTIFY` + stateless replicas |
| Approvals and content capture for tools run inside the claude-cli provider | those tools never reach `beforeToolCall` (`loop.ts:355-369`); out until that provider routes tools through it (Non-goals) |
| Queue/Redis, ClickHouse or rollup tables, a separate worker process, object storage for content, an ORM, savepoints per item | removed in the design's deletion pass (`§Pre-mortem and deletions`) |
| Email sending | removed: invite and reset links are copied by hand |
| Prometheus endpoint | deferred until a scraper exists (`§Operations`) |
| Downgrade migrations | unsupported; restore the pre-migration dump instead (`§Operations`) |
| Detecting certificate-renewal failure | deferred to the operator's external uptime check (`§Failure modes`) |
| `steward serve` itself | "its own design comes when it is built"; this arc builds only the Console side (`§Reach`) |

Not in the design and therefore not in this arc: publishing Steward as built JS on npm (the brainstorm calls it "a separate follow-up", `brainstorm/…console-v1.md:45`). Apps outside this repo consume Steward through a git pin today, which already gives them the exporter.

## 4. Engineering decisions (inside the approved design; each with its evidence)

| # | Decision | Why / evidence |
|---|---|---|
| E1 | The Console runs on **Node ≥ 24.16**: image `node:24.24.0-bookworm-slim`, `engines.node: ">=24.16"` in `console/server/package.json`, the CI `console` job on 24.24.0. At boot the server hashes once and logs the time; it logs a warning if Node is older than 24.16 (the same number as `engines`). The SDK job stays on 24.12.0 (pnpm only warns about `engines` there, review r1). | Node 24.12's async `crypto.argon2` runs on the main thread (176.8 ms stall for 8 logins); fixed in 24.16.0 (nodejs/node#62863, `FACTS.md`). The floor is **measured**, not only read: 24.16.0 green 7/7 with 2.2 ms lag, and 24.20.0, 24.24.0, 26.5.0 green too (`out/argon2.node24.16.none.txt`, `…node24.20.none.txt`, `…node24.24.none.txt`). The design's "Node 24" holds. |
| E2 | Passwords: Argon2id through `crypto.argon2` (async only), OWASP m = 19,456 KiB, t = 2, p = 1, 32-byte tag, 16-byte random salt, stored as a PHC string `$argon2id$v=19$m=…,t=…,p=…$salt$hash`; verify reads the params from the stored string; an unknown email still runs one verify against a fixed dummy hash, so timing does not reveal which emails exist. | `argon2-proto.mjs` (KAT + 5 mutations red). |
| E3 | Ingest write: validate every item first; write the valid ones in **one transaction**, one multi-row statement per kind built from arrays (`unnest`); de-duplicate in memory (starts keep the first, ends the last) and **sort by `span_id`**; starts `ON CONFLICT DO NOTHING`; ends upsert every field except `received_at`; usage `DO NOTHING`. `received_at` = when the Console first received that span, so a replay changes nothing. The same rule covers the two hash-keyed tables (E34): rejected items and unknown items are de-duplicated in memory by `item_sha256` and both arrays sorted by `item_sha256` before their statements. | `ingest-proto.mts`, 7 mutations red (21000, cross-project overwrite, 29 deadlocks …); `rej-dedupe-probe.mts` for the hash-keyed tables (21000 without de-duplication, 21 deadlocks unsorted). Review N1. |
| E4 | Unknown fields on a known event are kept in `attrs`, not validated. | The design's "unknown fields are ignored" (`§Event versions`) plus "adding a field = same version": a stripped field would be lost silently. |
| E5 | An event with an unknown `v` is stored raw in `unknown_events` and counted, like an unknown type. | The design names unknown types only; its trace row for `unknown_events` is "events from a newer SDK are lost silently" (`§Trace`). The brainstorm's exploration proposed the opposite ("schema-version check (unknown `v` refused with a clear error)", `brainstorm/20261216T045901Z-butler-console-v1.md:111`, a proposal, not a C-decision); the approved design's Q6 and that trace row supersede it. |
| E6 | The exporter adds an optional `exporter.instanceId` (random per exporter) to its batch body; the Console keeps per key a map `instanceId → { dropped, rejected, sdkVersion, at }` in `project_keys.exporter_stats` (jsonb), merged with `GREATEST`, so a resent batch cannot double-count; the UI shows the sum. Entries unseen for 30 days are pruned. | The exporter's counters are per process and cumulative; the design stores counts "per key" (`§Ingest`). Optional field = additive, same contract. |
| E7 | `/v1/events` answers **415** to any `Content-Encoding` other than identity and to a non-JSON content type. | Fastify ignores `Content-Encoding` (`seams-probe`): a mislabelled body would be parsed anyway. The SDK never compresses. |
| E8 | More than 1,000 events in one body → **413** (as for > 1 MiB), so the exporter splits instead of dropping. | `design §Ingest` limits + the exporter's 413 rule. |
| E9 | Logins off: every `/api` request acts as a built-in actor `local` with admin rights (audited as "local (logins off)"). An **`/api`** request whose `Host` is not a loopback name gets 421 `MISDIRECTED`. Loopback names: `localhost`, any `*.localhost`, an IPv4 literal in `127.0.0.0/8`, `[::1]`; each with no port or with the configured port. `/v1` is not checked (a key already protects it, and a hosts-file alias used by a local app must not turn every batch into a dropped 4xx). | Logins off is loopback-only (C4, `§Accounts`); the Host check blocks DNS-rebinding pages from reaching an unauthenticated local Console. Scope per review R12. |
| E10 | The backup job opens `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY`, calls `pg_export_snapshot()`, counts every table's rows in that transaction, runs `pg_dump --snapshot=<id>`, then commits; the counts are stored with the run, and the weekly restore check compares the restored counts with them. | `backup-snapshot-proto.mts` (naive counts: red); `role-restore-probe.mts` (the same transaction left at READ COMMITTED: red, 227,400 vs 200,200). The design says "compares row counts" without saying against what. |
| E11 | Background jobs run only on the instance that holds a session-level `pg_try_advisory_lock` on a dedicated connection; others retry every 30 s and run nothing. | DC9, A11; lionidas-web runs backups "on the lead only" (`server/src/db/backup.ts:122-135`). |
| E12 | Migrations: numbered SQL files `console/server/migrations/NNNN_name.sql`, applied at start in one outer transaction holding `pg_advisory_xact_lock`, each in a savepoint; a database holding a migration id the build does not know refuses to start (`DB_NEWER_THAN_CODE`); no `CREATE INDEX CONCURRENTLY` (not allowed in a transaction; fine at this volume). | lionidas-web `server/src/db/migrate.ts:26-27,45-77`; `ingest-proto` S10 + `migrate-no-lock` red. |
| E13 | The server imports Steward's runtime values only through new subpath exports (`@mainactordev/steward/telemetry/hooks`, `…/telemetry/events`), never the barrel, so booting the Console does not load `better-sqlite3` or tree-sitter. Type-only imports may use the barrel. A test greps `console/server/src` for value imports from the barrel. | The barrel imports the SQLite sink (§2). |
| E14 | `STEWARD_VERSION` moves to `src/version.ts`, re-exported by the barrel, so the exporter can send `sdkVersion` without an import cycle. | `src/index.ts:3`; `test/version.test.ts` keeps passing. |
| E15 | The exporter takes test seams `fetchImpl`, `sleep`, `now`, `random`, `log`. A1 simulates the 1-hour outage with this injected clock instead of global fake timers. | Global fake timers would also freeze the HTTP client's own timers; the prototype used exactly this seam. |
| E16 | Console tests use a real Postgres from `STEWARD_TEST_PG`: a template database migrated once per run, cloned per test file (`CREATE DATABASE … TEMPLATE …`); without the variable the suite skips with a visible "SKIPPED" name, and **fails** when `CI` is set. Vitest capped at 2 workers. | Repo convention (§2); the `lionidas-vitest` rule on worker caps. |
| E17 | CI gains a `console` job: Node 24.24.0, `ikalnytskyi/action-setup-postgres@325155bfd7807b2a21ac9c2c7bb9b9a6eacc44df # v9` with `postgres-version: '17'` (puts pg_dump 17 on PATH), `pnpm --filter @mainactordev/steward-console-server check`. Stage 1.5 adds a Docker image build and a Compose smoke test. | lionidas-web `check.yml:24-29` uses the same pinned action; its `action.yml` accepts 17 (`FACTS.md`). |
| E18 | Exporter: one POST in flight; the head batch stays queued until it is resolved; overflow drops the oldest event not in the POST in flight; `close()` re-checks the queue before it stops. | `exporter-proto.mts` (the `close-break` bug). |
| E19 | The last enabled admin cannot be demoted or disabled (409 `LAST_ADMIN`). | Otherwise setup never reopens and only the CLI reset could recover. |
| E20 | Keys are `stw_<16 hex key id>_<43-char base64url secret>` (32 random bytes), parsed only with `^stw_([0-9a-f]{16})_([A-Za-z0-9_-]{43})$` (the secret's alphabet includes `_` and `-`, so a `split('_')` parser would refuse about half of all keys, review R11); lookup by key id, SHA-256 of the secret compared in constant time; scope `ingest` only until phase 9; `last_used_at` written at most once a minute. | `design §Accounts` (shape, SHA-256); lionidas-web `sessions.ts:6-8` (touch once a minute). |
| E21 | The "runs changed" publisher and SSE move to phase 3. | Their only reader (the live view) lands there (skill rule: a piece whose only reader is later moves with it). |
| E22 | Image publishing (GHCR, provenance attestation) is phase 3. | The first image worth publishing carries the UI; phase 1 builds the image locally and in CI only. |
| E23 | Every project-owned table references `projects(id) ON DELETE CASCADE`; deleting a project (admin, audited) deletes its data. The `project_deleted` audit row lists the deleted key ids with their labels and row counts per table, so the key history the design keeps "(audit)" survives in `audit_log` (with every `key_created`/`key_revoked` row). | `design §Data model`: projects live "until deleted by an admin"; review r1 measured the cascade at 0.55 s for 325K spans + 550K usage rows. |
| E24 | Pool: 20 connections, 2 s wait → 503 `DB_BUSY` + `Retry-After: 2`; `statement_timeout` 10 s on the pool; migrations, jobs and the restore check use their own clients and timeouts (retention batches 60 s). | `design §Failure modes` timeouts. |
| E25 | `pg_dump`/`pg_restore` get the connection through `PG*` environment variables, never a URL on the command line; dumps are written as `.part` and renamed on success; the password is scrubbed from any error text. | lionidas-web `backup.ts:15-46,84-117` (a password holding `@` broke every backup there). |
| E26 | If the pre-migration dump fails, the Console refuses to migrate and exits, naming the override `STEWARD_CONSOLE_SKIP_PRE_MIGRATION_DUMP=1`. With backups off (`STEWARD_CONSOLE_BACKUP_DIR` unset) it logs that no dump was taken. | The dump is the only way back (`§Operations`: downgrade unsupported). |
| E27 | Event fixtures are recorded from real `runLoop` runs and normalised (ids renumbered, `ts` re-stamped, `ms` recomputed) so the regenerate test is deterministic; each fixture's expected summary is computed by a small fold in the SDK test helper, independent of the Console's writer. | `design §Event versions`. |
| E28 | Sign-in events (`login`, `login_failed`, `logout`) go to their own table `login_events`, kept **90 days**, not to the forever `audit_log`; `audit_log` keeps only the changes the design lists and holds no IP address. A `login_events` row holds: time, outcome, the user id when the email matched a user, the email as typed (it may belong to no account), the client IP (E29 rule), and a request id. A throttled attempt (429) writes no row, so a flood grows the table by at most what the throttle admits. These fields are listed in the privacy notes of `docs/console.md`. | Review R6: failed logins come from the internet and would make the "forever (small)" audit log grow without limit and keep IPs and typed emails forever. |
| E29 | The Compose network gets a fixed subnet (`STEWARD_CONSOLE_SUBNET`, default `172.29.84.0/24`), passed to the server as its only trusted proxy range. | `design §Accounts`: "`trustProxy` set to the Compose network"; `seams-probe` shows `X-Forwarded-For` from outside the range is ignored. |
| E30 | Tables and columns are created by the phase that first reads or writes them (expand-only migrations); phase 1 creates no content, budget, approval, agent or eval tables. | `design §Operations` (expand → migrate → contract); avoids dead columns. |
| E31 | Validation of known events checks types and bounds, not value lists: `status`, `kind`-like fields and `errorCode` are strings of 1–32 / 1–128 characters, not enums; only `type` (to pick the schema) and `v` are matched exactly. | Review R7: the design allows "add a field = same version", and 0002 deliberately has no CHECK on `kind`/`status`; an enum would reject a newer SDK's new status item by item. The r1 prototype used enums; the stage does not. |
| E32 | On `/v1`, key auth, the per-key bucket and the media-type/encoding check run as `onRequest` hooks on the `/v1` scope, so a request is refused before its body is read or parsed; the route's own `bodyLimit` (1 MiB) and the shape check come after. | Fastify parses before `preValidation`/`preHandler`; `onrequest-probe.mts` (green) vs its `prehandler` mutation (400/413 instead of 401, body parsed). Review R13, threat T4. |
| E33 | The first-admin claim token is written by one dedicated writer (`src/accounts/claim-output.ts`, `process.stdout.write`, outside pino), exactly once per new token; it is the **only** secret that ever reaches stdout. The log-scan test allows exactly that one line, matched by its fixed prefix, and nothing else. | Review R14: "logs never contain a token" and "the claim token appears in `docker compose logs`" contradict each other unless the exception is named. |
| E34 | Resends must not inflate counts. A rejected item is recorded as a row in `ingest_rejections` keyed `(key_id, item_sha256)` (SHA-256 of the item's JSON as received) by one statement per batch, `INSERT … ON CONFLICT (key_id, item_sha256) DO UPDATE SET last_seen_at = now() RETURNING (xmax = 0) AS inserted`, after the E3 de-duplication and sort. The per-key rejected count the design stores is `project_keys.rejected_total`, raised in the same transaction by the number of rows returned with `inserted = true`; it only grows, and retention of the rows (30 days, by `last_seen_at`) does not lower it. `unknown_events` gains `item_sha256` with `UNIQUE (project_id, item_sha256)` and `ON CONFLICT DO NOTHING` (its key stays `id`, as in the design). The r1 per-request counter `rejected_items` stays removed. | Review R15; while fixing it, the same flaw was found in r1's `unknown_events` (a resend stored the raw rows again). `replay-extras-probe.mts`: green; counter → 3, serial rows → 6 (red). Review N1 + N6: `rej-dedupe-probe.mts` (green; four mutations red). |
| E35 | The Console connects to Postgres as a login role `steward_console` with `CREATEDB` and **without** superuser, owning the `steward` database. Compose creates it once with an init script; the official image's superuser gets its own password that the Console never sees. The external-Postgres block documents the same `CREATE ROLE`. | Review R4 (threats T3/T5: `COPY … TO PROGRAM` from an injection bug); the design's failure row needs only `CREATEDB`. `role-restore-probe.mts`: everything phase 1 does (migrations with `gen_random_uuid()`, `pg_export_snapshot`, `pg_dump`, CREATE/DROP of the scratch database, `pg_restore --no-owner`) works as that role, and `COPY … TO PROGRAM` is refused. |
| E36 | `.github/dependabot.yml` (stage 1.5) is the design's T12 "update bot": ecosystems `npm` (directory `/`, covers the pnpm lockfile and every workspace package), `docker` (`/console/deploy`, the Dockerfile's `node` base), `docker-compose` (`/console/deploy`, the `postgres` and `caddy` tags) and `github-actions` (`/`, including the pinned `action-setup-postgres` SHA); weekly; one grouped PR per ecosystem for minor and patch updates; `ignore` rules for `version-update:semver-major` on `postgres` (`docker-compose`) and `node` (`docker`), because a Postgres major cannot start on an existing data volume without `pg_upgrade` and Node majors leave the E1 line (DC1, E1); majors are planned work with a runbook. | Design §Security T12 ("frozen lockfile, update bot, pinned image tags, build provenance attestation"); review R5; Dependabot supports `docker`, `docker-compose`, `github-actions` and pnpm under `npm` (`FACTS.md`, github/docs `a3bdd10f`). |
| E37 | Job schedule (UTC, checked by the leader every minute): retention **hourly** at minute 17. Backup **daily at 03:00**, plus a catch-up when the newest good dump is more than 24 h old. Restore check **weekly, Sunday 04:00**, plus a catch-up when the last good restore check is more than 7 days old. Both the slot and the catch-up start a run only when the job's last **attempt** of any outcome (`ok`, `failed`, `skipped`) is more than **1 h** old (backup) or **6 h** old (restore check); a `skipped` run counts as an attempt. With backups off (`STEWARD_CONSOLE_BACKUP_DIR` unset) neither job is scheduled. A job that is already running is never started twice; every run is a `job_runs` row. | Design §Operations ("retention hourly, backup daily 03:00 UTC, restore check weekly"); review R9 (a server that is off at 03:00 would otherwise break Q5's ≤ 24 h loss); review N2 (throttling by the last good run restarts a failing dump every minute). `schedule-probe.mts`: green; keyed on the last good run → 181 attempts in 3 h (red). |
| E38 | Pruning beyond the 14 daily dumps: the newest **3** `pre-migration.*.dump` files are kept; at the start of every restore check, any `steward_restore_check_%` database older than 1 day is dropped; leftover `.part` files are deleted. Restore-check database names are `steward_restore_check_<yyyymmddhhmmss>` (digits only). | Review R8. The digits-only name: an unquoted `CREATE DATABASE` folds letters to lower case, which broke the first r2 probe run (`out/role-restore.none.run1-mixed-case-name.txt`). |
| E39 | Container settings: every service has `restart: unless-stopped` (the Compose default is `"no"`, so neither the §5.8 exit-and-restart path nor a host reboot would bring anything back, review N5); the `postgres` service has `healthcheck: pg_isready -h 127.0.0.1 -p 5432 -U steward_console -d steward` over TCP (the official image has none, `depends_on: service_healthy` needs one, and during init the image's temporary server listens on the socket only, so a socket check reports ready while the init script still runs, review N4), `command: postgres -c shared_buffers=1GB`, `shm_size: 256mb`; the image installs with `pnpm install --frozen-lockfile --ignore-scripts --filter "@mainactordev/steward-console-server..."`, so no install script runs and no compiler is needed. | Design §Operations (`shared_buffers` 1 GB); review R10. `native-build-probe.sh`: `--ignore-scripts` install works, tsx runs, and `better-sqlite3` (which the Console never loads, E13) ships its own prebuilds anyway. `shm_size`: Docker's 64 MB `/dev/shm` default is below what parallel queries may ask for with 1 GB buffers. `isready-probe.sh`: on a socket-only server `pg_isready` says ready on the socket and "no response" over TCP. |
| E40 | Database password and URL: `console.env.example` tells the owner to generate both Postgres passwords with `openssl rand -hex 32`; Compose builds `DATABASE_URL` from the hex `STEWARD_DB_PASSWORD` only. The init script passes the password to SQL with `psql -v pw="$STEWARD_DB_PASSWORD"` and `PASSWORD :'pw'` (psql quotes it as a literal; no shell or SQL interpolation). `loadConfig` accepts `DATABASE_URL` only when it parses as a URL and matches `postgres://user:password@host[:port]/db` with exactly one `@` and one path segment, and node-postgres's own parse agrees on host and password; otherwise it exits naming `DATABASE_URL` and the fix (percent-encode the password, or use a hex one), never echoing the value. | Review N3: node-postgres parses `p@ss&word:/x` silently as host `ss&word`; `#` or `?` throw. `role-init-probe.sh` and `db-url-probe.mts` (green; shell interpolation and "no URL rule" red). |
| E41 | Auth request bodies are capped before any hash or insert: `email` 3–320 characters, `password` 12–1,024 characters, `name` 1–200, tokens ≤ 128; violations answer 400 `INVALID_REQUEST` (the plan's existing code). The `/api/auth/*` routes have `bodyLimit` 16 KiB, so a larger body is 413 before parsing. | Review N7: the `login_events.email_typed` CHECK would otherwise turn a 10 KB email into a 500, and an unbounded password into a long Argon2 input. |

## 5. Phase 1 — detailed stage plan

### 5.1 Objective

An owner can install the Console with Docker Compose on their server, claim the first admin, create a project and a key, point a Steward app at it with `consoleExporter({ url, key })`, and every event that app sends is stored exactly once, even across a Console outage, key rotation or oversized batch; the database is backed up daily and restore-checked weekly. There is no web UI yet (phase 3); phase 1 is driven through the API and the CLI.

### 5.2 Done when (phase level; each item is a test or check named in its stage)

1. A1 passes in CI: scripted runs → real exporter → real Console → real Postgres, with a simulated 1-hour outage (~740 events queued), every batch also replayed twice, a 401 period and a 413 period whose 40,000 B limit is below every real 200-event body (`exporter.stats().splits > 0`): stored rows equal the expected rows exactly, 0 duplicates, 0 dropped (stage 1.4).
2. A3 passes: every registered route without credentials answers only if it is on the allow-list; boot with logins off on `0.0.0.0` exits non-zero with the reason (1.2, 1.3).
3. A4 (`/v1/events` half): a key for project A sending events naming B, or reusing B's span ids, leaves B unchanged; foreign items rejected `PROJECT_MISMATCH` (1.4).
4. A5 (CI part): dump → restore into a fresh database → row counts equal the counts recorded in the dump's snapshot (1.5).
5. A6 (v1): every fixture under `contracts/events/v1/` is stored as its summary says; the SDK test fails when the recorded events change without the fixtures (1.1, 1.4).
6. A7: every `/api` route × {none, member, admin} matches the table in code; no route without a declared role; members change nothing but their own password (1.3).
7. A11 (classes that exist in phase 1, incl. `login_events` 90 days, `ingest_rejections` 30 days, pre-migration dumps beyond 3, stale restore-check databases): rows past their age are gone after one retention run, `usage` untouched by default; a second instance against the same database runs no job (1.5).
8. The Docker image builds and the Compose smoke test answers `https://localhost/readyz` with 200 in CI; the Console's database role is not a superuser and has `CREATEDB`; `SHOW shared_buffers` is `1GB`; `.github/dependabot.yml` exists with its four ecosystems (1.5).
9. Ingest ack p99 ≤ 500 ms for 200-event batches on the developer machine against a local Postgres (`console/server/bench/ingest.ts`, result in the PR body). The server measurement is A2 in phase 3.
10. Each stage's deliberate-break round: every listed mutation turns a test red, then is restored; `pnpm check` and the console package's `check` are green.

### 5.3 Scope

In: the five stages below. Out (later phases, §3.2): any web page, the read API, SSE, the System page, A2, image publishing, content, budgets, webhooks, approvals, agents, evals, OTLP, serve keys, `STEWARD_CONSOLE_SECRET_KEY` (its first reader is phase 5).

### 5.4 Stages and PR boundaries

| Stage / PR | Branch | Delivers | Needs | Closes |
|---|---|---|---|---|
| 1.1 SDK: Console exporter + event fixtures | `wt/console-1-exporter` | `src/console/exporter.ts`, `contracts/events/v1/`, subpath exports, `src/version.ts`, docs | — | A6 (SDK half), exporter unit tests |
| 1.2 Console scaffold | `wt/console-2-scaffold` | `console/server` package, config + loopback rule, Fastify app + problem JSON, pool, migrator, `/healthz` `/readyz`, test harness, CI `console` job | 1.1 merged (subpath exports) | A3 (boot half) |
| 1.3 Accounts, projects, keys | `wt/console-3-accounts` | migration 0001, Argon2id, sessions, claim token, invites, CLI reset, CSRF, roles, throttling, audit, projects, keys | 1.2 | A3 (routes), A7 |
| 1.4 Ingest | `wt/console-4-ingest` | migration 0002, `POST /v1/events`, key auth, per-key bucket, validator, writer, A1/A4/A6 tests, ingest bench | 1.1, 1.3 | A1, A4 (half), A6 (Console half) |
| 1.5 Jobs, backups, deploy | `wt/console-5-ops` | migration 0003, jobs leader + schedule with catch-up, retention, daily backup, weekly restore check, pre-migration dump, pruning, `steward-console restore`, Dockerfile, Compose (non-superuser role, healthcheck, `shared_buffers`) + Caddy, env example, runbook, `.github/dependabot.yml`, CI image build + Compose smoke | 1.4 | A5 (CI), A11 |

Stage 1.3 stays one PR (review r1 called a split of projects and keys optional): roles, CSRF and the A7 matrix are tested over the whole `/api` table at once, and a projects-only PR would ship admin routes with nothing that uses them.

Why five PRs, not one: the SDK and the server are different packages with different risks, and the SDK change is useful (and testable against a fake server) on its own; 1.4's key check needs 1.3's keys; deployment and jobs are reviewed best on their own because they touch Docker, Caddy and the operator's runbook; each PR leaves `main` green with nothing half-wired (1.2 deploys nothing; 1.3 has no ingest; 1.4 has no Compose).

Why backups belong in phase 1: phase 1 ends with an installable Compose file, and an app pointed at it starts storing data at once; from that moment Q5 applies (`design §Trace`: "disk loss = total loss … a failed migration with no way back"). Phase 3's first migration also needs the pre-migration dump to exist already.

### 5.5 Configuration (all stages)

| Variable | Default | Meaning | Stage |
|---|---|---|---|
| `DATABASE_URL` | required | PostgreSQL connection (`design §Stack`); must pass the E40 rule (one `@`, one path segment, reserved characters in the password percent-encoded) | 1.2 |
| `STEWARD_CONSOLE_HOST` | `127.0.0.1` | listen address | 1.2 |
| `STEWARD_CONSOLE_PORT` | `7430` | listen port | 1.2 |
| `STEWARD_CONSOLE_LOGINS` | `off` | `on` or `off`; `off` is allowed only on `127.0.0.0/8` or `::1` (else exit 1 with the reason) | 1.2 |
| `STEWARD_CONSOLE_PUBLIC_URL` | `http://127.0.0.1:<port>` when logins are off; **required** when on | invite/reset links; the CSRF `Origin` fallback | 1.3 |
| `STEWARD_CONSOLE_TRUST_PROXY` | none | CIDR list whose `X-Forwarded-For` is trusted (Compose sets the network subnet) | 1.3 |
| `STEWARD_CONSOLE_LOG_LEVEL` | `info` | pino level | 1.2 |
| `STEWARD_CONSOLE_BACKUP_DIR` | none (backups off, logged at boot) | dump directory (Compose: `/backups`) | 1.5 |
| `STEWARD_CONSOLE_BACKUP_KEEP` | `14` | dumps kept (DC10) | 1.5 |
| `STEWARD_CONSOLE_SKIP_PRE_MIGRATION_DUMP` | unset | `1` = migrate even if the pre-migration dump failed | 1.5 |

Config is parsed once by `src/config.ts` with Zod; an invalid value exits 1 naming the variable. Only `config.ts` and the entry points read `process.env`.

### 5.6 Error codes (problem JSON, RFC 9457: `{ type, title, status, detail, code }`, `content-type: application/problem+json`)

| Status | `code` | When |
|---|---|---|
| 400 | `INVALID_REQUEST` | body or params fail Zod (API) |
| 400 | `INVALID_BATCH` | `/v1/events` body is not `{ events: [...], exporter? }` |
| 401 | `UNAUTHENTICATED` / `KEY_INVALID` | no or bad session / unknown, malformed or revoked key |
| 403 | `FORBIDDEN` / `CSRF` / `KEY_SCOPE` | role too low / fetch-metadata or origin check failed / key scope |
| 404 | `NOT_FOUND` | |
| 409 | `LAST_ADMIN` / `ALREADY_CLAIMED` / `EMAIL_TAKEN` / `PROJECT_EXISTS` | |
| 410 | `TOKEN_USED_OR_EXPIRED` | invite, reset or claim token already used or expired |
| 413 | `BODY_TOO_LARGE` / `BATCH_TOO_LARGE` | > 1 MiB / > 1,000 events |
| 415 | `UNSUPPORTED_MEDIA_TYPE` | not JSON, or a `Content-Encoding` |
| 421 | `MISDIRECTED` | logins off and an `/api` request whose `Host` is not a loopback name (E9) |
| 429 | `RATE_LIMITED` | login throttling, per-key bucket; `Retry-After` set |
| 503 | `DB_BUSY` / `DB_UNAVAILABLE` / `NOT_READY` | pool wait > 2 s / Postgres down or a write failed / migrations pending; `Retry-After` set |

The exporter's table (`design §Console exporter`) maps these: 408/429/5xx retry; 401/403 keep; 413 split; any other 4xx drop.

### 5.7 Stage 1.1 — SDK: Console exporter and event fixtures (PR 1)

**Objective.** Steward apps can send their events to a Console with the design's retry rules, and the wire format of schema v1 is pinned by recorded fixtures.

**Done when.**
1. `test/console-exporter.test.ts` passes every case of the prototype's T1–T10 against a `node:http` server on port 0 (5xx/network retry, `Retry-After`, 1 s → 60 s full-jitter cap, 401 keep + 60 s + one log a minute + `authFailing`, 413 split, other 4xx drop as rejected, overflow drops oldest and counts, lost ack resent, ≤ 512 KiB bodies, `close()` flush with deadline).
2. Observer contract: `observe` never throws (a non-serialisable event is counted as dropped); a run with the exporter attached returns exactly what a run without it returns (twin test, like `test/telemetry-loop.test.ts:41-56`).
3. `test/contracts-events.test.ts` regenerates every fixture and fails on any difference; `STEWARD_UPDATE_FIXTURES=1` rewrites them. Running it twice in a row is green both times (the workflow fixture's random session id is normalised, R1).
4. `pnpm check` green; the deliberate-break round below all red.

**Files.**
- `src/version.ts` (new): `export const STEWARD_VERSION = '0.9.0'`; `src/index.ts` re-exports it (E14).
- `src/console/exporter.ts` (new): `consoleExporter`.
- `src/index.ts`: export `consoleExporter` and its types.
- `package.json`: `exports` gains `"./telemetry/events": "./src/telemetry/events.ts"` and `"./telemetry/hooks": "./src/telemetry/hooks.ts"` (E13).
- `contracts/events/v1/{tree,priced-unpriced,denied,errors,spawn,workflow-pause-resume}.jsonl` and one `<name>.summary.json` each; `contracts/events/README.md` (the change rule from `design §Event versions`).
- `test/contracts/record.ts` (helper): runs each scenario with `runLoop` + `MockProvider` + `memorySink`, reusing the setups of `test/telemetry-loop.test.ts:57-80, 88-108, 170-179, 235-266` and `test/telemetry-propagation.test.ts:28-60, 61-104`; normalises, rewriting exactly these fields and no others: `traceId`, `spanId`, `parentSpanId`, `runId` (each distinct value → a sequential hex id of the same length, in order of first appearance), `sessionId` (each distinct value → `sess_<n>`, in order of first appearance; the workflow run id is random, `src/workflow/run.ts:109`), `ts` (= 1,767,225,600,000 + 10 ms × event index) and `ms` (an end's `ts` − its start's `ts`); a test asserts that every other field is byte-equal between two raw recordings; folds the summary `{ events, byType, spans, spansByKind, usageRows, pricedRows, unpricedRows, costUsd, roots, orphans: 0 }`.
- `test/contracts-events.test.ts`, `test/console-exporter.test.ts`.
- `docs/console.md` (new; exporter section: options, the status-code table, stats, shutdown), README docs-map row, CHANGELOG `[Unreleased]`.

**Interface (planned).**
```ts
export interface ConsoleExporterOptions {
  url: string;              // e.g. https://console.example.com/v1/events
  key: string;              // stw_<keyId>_<secret>
  batchSize?: number;       // 200
  batchBytes?: number;      // 512 KiB (serialised events)
  flushMs?: number;         // 1000
  maxQueue?: number;        // 10_000 events
  timeoutMs?: number;       // 5000 per POST
  // test seams (E15)
  fetchImpl?: typeof fetch; sleep?: (ms: number) => Promise<void>; now?: () => number; random?: () => number;
  log?: (line: string) => void;   // default: console.warn, at most one auth line a minute
}
export interface ConsoleExporterStats {
  queued: number; sent: number; dropped: number; rejected: number; batches: number;
  retries: number; splits: number; authFailing: boolean; lastStatus: number | null;
}
export function consoleExporter(o: ConsoleExporterOptions): {
  observe: Observer; flush(): Promise<void>; close(deadlineMs?: number): Promise<void>; stats(): ConsoleExporterStats;
};
```
Body: `{ events: StewardEvent[], exporter: { dropped, rejected, sdkVersion: STEWARD_VERSION, instanceId } }` (E6). Header `Authorization: Bearer <key>`. Every start and end event is sent (the live view needs starts). Timers are `unref`'d so the exporter never keeps a process alive. Rules: §5.6 and E18; backoff = `random() × min(60 s, 1 s × 2^(attempt−1))`; `Retry-After` (seconds or HTTP date, capped at 300 s) replaces the jittered delay; 401/403 → wait 60 s, keep everything; 413 on a one-event batch → dropped as rejected (backstop).

**Tests.** As in done-when; T7: 1,300 events observed at once with `maxQueue` 1,000 while the server answers 503 → exactly the newest 1,000 of 1,300 delivered (checked by span id) and 300 counted as dropped, as in the archived proof (`out/exporter.none.txt`: "dropped 300 stored 1000"); T9 uses 8 KB events; the twin test compares `LoopResult` and `onEvent` sequences.

**Deliberate-break round** (each must go red, then be restored): drop on 5xx; drop on 401; drop on 413; retry 400; drop newest on overflow; ignore `Retry-After`; no 60 s cap; `close()` trusts an earlier empty cut; `observe` lets a throw escape; change one field name in an event the loop emits (fixture test red); remove the `sessionId` rewrite from the normaliser (the second regenerate run red).

**Edge cases.** Process exit without `close()` → events in memory lost (documented, `design §Console exporter`); key wrong from the start → 401 path, queue fills to `maxQueue`, drops counted; a URL without `/v1/events` → 404 → batches dropped as rejected and logged (docs say the URL is the full ingest URL); clock jumps do not matter (the backoff uses delays, not dates).

**Validation.** `npx tsc --noEmit && npx vitest run test/console-exporter.test.ts test/contracts-events.test.ts test/version.test.ts`, then `pnpm check`.

**Handoff.** PR create-only. This PR's first commits are the docs commits of `docs/console-plan` (this plan, `research/20261216-console-plan-premises/`), cherry-picked and kept separate from the code commit.

### 5.8 Stage 1.2 — Console scaffold (PR 2)

**Objective.** A `console/server` package that boots, refuses unsafe configs, migrates under a lock, answers health checks, and is tested against a real Postgres in CI.

**Done when.**
1. Boot with `STEWARD_CONSOLE_LOGINS=off` and `STEWARD_CONSOLE_HOST=0.0.0.0` (and `::`, a LAN address) exits 1 with "logins are off; the Console only listens on loopback while logins are off" (A3 boot half; test runs `bin/steward-console.ts` with `execFile`).
2. Two migrator runs started together on one database both succeed and apply each migration once; a database holding an unknown migration id refuses to start with `DB_NEWER_THAN_CODE`.
3. `/healthz` 200 while the process runs; `/readyz` 200 only when Postgres answers and every known migration is applied, else 503.
4. CI `console` job green; locally without `STEWARD_TEST_PG` the DB suites show as skipped, with `CI=1` they fail.

**Files.**
- `pnpm-workspace.yaml`: add `console/server`.
- `console/server/package.json` (name `@mainactordev/steward-console-server`, `private`, `type: module`, `engines.node >=24.16`, `bin.steward-console = bin/steward-console.ts`, scripts `start`, `typecheck`, `test`, `check`), `tsconfig.json` (same compiler options as the root, includes `src`, `test`, `bin`, `bench`), `vitest.config.ts` (`include: test/**/*.test.ts`, `maxWorkers: 2`, `testTimeout: 20_000`, `globalSetup: test/helpers/global-setup.ts`), `README.md`.
- `bin/steward-console.ts` (thin: `node:util` `parseArgs` → `src/cli.ts`); `src/cli.ts` (`serve` default; more commands in 1.3/1.5).
- `src/main.ts` (boot order: config → loopback rule → pool → migrate → app → listen → SIGTERM drain 30 s), `src/config.ts`, `src/app.ts` (`buildApp(deps)`: Fastify with `logger` on and redaction of `authorization`, `cookie`, `set-cookie`; `bodyLimit` 1 MiB; error handler → problem JSON; `onRoute` guard that throws at startup when an `/api` route has no `config.role` — roles filled in 1.3), `src/http/problem.ts`, `src/db/pool.ts` (E24; `tx(client => …)`, explicit client passing; maps pool timeout → `DB_BUSY`), `src/db/migrate.ts` (E12), `src/health.ts`.
- `console/server/migrations/` (empty in this PR; the migrator tests use `test/fixtures/migrations/`).
- `test/helpers/pg.ts` + `global-setup.ts` (E16), `test/boot.test.ts`, `test/migrate.test.ts`, `test/health.test.ts`, `test/imports.test.ts` (E13 grep).
- `.github/workflows/check.yml`: new job `console` (E17).

**Interfaces (planned).**
```ts
export interface Config { databaseUrl: string; host: string; port: number; logins: boolean; publicUrl: string;
  trustProxy: string[]; logLevel: string; backupDir: string | null; backupKeep: number; skipPreMigrationDump: boolean }
export function loadConfig(env: NodeJS.ProcessEnv): Config;            // throws ConfigError naming the variable
export function assertSafeBind(c: Config): void;                      // logins off ⇒ loopback, else throws
export async function migrate(pool: pg.Pool, dir: string): Promise<{ ran: string[]; applied: number }>;
export function buildApp(deps: { config: Config; pool: pg.Pool; now?: () => Date }): FastifyInstance;
```

**Tests.** Done-when 1–3; `loadConfig` refusals per variable; the import grep (no value import from `@mainactordev/steward` in `src/`).

**Deliberate-break round.** Allow logins off on `0.0.0.0`; drop the advisory lock (race test → 23505, as in the prototype); remove the `DB_NEWER_THAN_CODE` check; `/readyz` ignores pending migrations; let an `/api` route register without a role.

**Edge cases.** Postgres down or still initialising at boot → retry the first connection for 60 s with a log line every 5 s, then exit 1 (Compose restarts it, E39). The retry covers connection errors (`ECONNREFUSED`, `ENOTFOUND`, `ETIMEDOUT`, 57P03 "starting up") **and** authentication and database-missing answers (28P01, 28000, 3D000), because on first install the role and database appear only when the init script finishes; under scram a missing role answers 28P01 like a wrong password (`out/pgcodes.txt`), so a genuinely wrong password also fails after 60 s with the last error named. A unit test feeds 28P01 twice, then success, and boot continues; a mutation that retries connection errors only turns it red. `DATABASE_URL` with unescaped reserved characters in the password → config error naming the variable (E40; test with `p@ss&word:/x`, `#`, `?` and a quote: refused raw, accepted percent-encoded, password never printed). SIGTERM during migration → the transaction rolls back, nothing half-applied.

**Validation.** `STEWARD_TEST_PG=postgres://postgres@127.0.0.1:<port>/postgres pnpm --filter @mainactordev/steward-console-server check`; `pnpm check` (root unaffected). Local Postgres when Docker is down: the scratch recipe in `research/…/FACTS.md` (never installed into the project).

### 5.9 Stage 1.3 — accounts, projects and keys (PR 3)

**Objective.** C4 accounts on every `/api` route, the first-admin bootstrap, users by invite, CLI reset, CSRF, throttling, an audit log, and admins managing projects and keys.

**Done when.**
1. A7: a generated matrix calls every `/api` route as {none, member, admin} and compares the status class with the route table below; any route missing a role fails at boot.
2. A3 (routes half): with logins on, every registered route without credentials answers 401/403 unless it is on the allow-list (`GET /healthz`, `GET /readyz`, `POST /api/auth/{login, setup, accept-invite, reset}`; setup only while no admin exists).
3. Claim: on first start with logins on and no admin, a token is printed once to stdout by the claim writer (E33: `STEWARD CONSOLE CLAIM TOKEN: …`, never through pino); its SHA-256 is stored; two concurrent setup calls with the token create exactly one admin; a later start with no admin replaces the unused token.
4. Sessions: 32 random bytes, stored as SHA-256, cookie `__Host-steward_session` (`Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=604800`), 7-day sliding expiry written at most once a minute, a new session at every login (the old cookie's session is deleted), deleted at logout and when the user is disabled or "sign out everyone" runs.
5. CSRF: a state-changing `/api` request passes only as `application/json` with `Sec-Fetch-Site: same-origin`, or, when the header is absent, with `Origin` equal to `STEWARD_CONSOLE_PUBLIC_URL`'s origin; everything else 403 `CSRF` (including `Sec-Fetch-Site: none` and `cross-site`).
6. Throttling: the 6th failed login for one (IP, email) within 15 min and the 51st for one IP → 429 with `Retry-After`; the client IP comes from `X-Forwarded-For` only when the peer is inside `STEWARD_CONSOLE_TRUST_PROXY`.
7. Logins off: `/api` works as actor `local` without a cookie; `/api` with `Host: evil.example:7430` gets 421; `/api` with `Host: localhost:7430`, `app.localhost`, `127.0.0.2` and `[::1]:7430` passes; `/v1/events` with a valid key and `Host: evil.example` is stored (200) (E9).
8. Invites (24 h) and resets (1 h) work once; a second use → 410. `steward-console admin reset <email>` prints a one-time link.
9. Passwords < 12 characters → 400; body caps (E41): a 321-character email → 400 `INVALID_REQUEST` and no `login_events` row; a 1,025-character password → 400 with no Argon2 run (a spy on the hash function counts 0); a 2 MB body → 413; stored hashes are Argon2id PHC strings (E2); a member can change only their own password (current password required; their other sessions are deleted).
10. Keys: creating one returns `stw_…` once; the database holds only the SHA-256; revoke sets `revoked_at`; listing never returns secrets; a generated key whose secret contains both `_` and `-` parses with the E20 regex (the parser lives in `src/projects/keys.ts`; 1.4's key auth reuses it).
11. Audit: exactly one module writes `audit_log` (a test greps for other `INSERT INTO audit_log`); actions below are written with the actor's label, which survives the user being disabled. Sign-in events are written only to `login_events` (E28) by `src/accounts/login-events.ts`.
12. Logs never contain a password, cookie, session id, token or key: a test captures pino's stream and the process's stdout through first start, login, setup, invite, reset and key creation and scans both; the only allowed secret is the single claim-token line from the E33 writer (exactly one, matched by its prefix).
13. `login_events`: a login, a failed login and a logout each write one row with the E28 fields; 200 failed attempts from one IP with 200 different emails add at most 50 rows (the throttle's admitted count); no row holds a password.

**Migration `0001_accounts_projects.sql`.**
```sql
CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL CHECK (length(email) BETWEEN 3 AND 320),
  email_key text GENERATED ALWAYS AS (lower(email)) STORED UNIQUE,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  role text NOT NULL CHECK (role IN ('admin', 'member')),
  password_hash text,                          -- Argon2id PHC; NULL until an invite or reset sets it
  disabled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE sessions (
  id bytea PRIMARY KEY,                        -- sha256(cookie value)
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL);
CREATE INDEX sessions_user ON sessions (user_id);
CREATE INDEX sessions_expires ON sessions (expires_at);
CREATE TABLE invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), token_sha256 bytea NOT NULL UNIQUE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE, created_by_label text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL, used_at timestamptz);
CREATE TABLE reset_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), token_sha256 bytea NOT NULL UNIQUE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE, created_by_label text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL, used_at timestamptz);
CREATE TABLE setup_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), token_sha256 bytea NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(), used_at timestamptz);
CREATE TABLE audit_log (
  id bigserial PRIMARY KEY, at timestamptz NOT NULL DEFAULT now(),
  actor_user_id uuid REFERENCES users(id) ON DELETE SET NULL, actor_label text NOT NULL,
  action text NOT NULL, target_type text, target_id text, detail jsonb NOT NULL DEFAULT '{}',
  request_id text);
CREATE INDEX audit_log_at ON audit_log (at DESC, id DESC);
CREATE TABLE login_events (                    -- E28: 90-day retention, not forever
  id bigserial PRIMARY KEY, at timestamptz NOT NULL DEFAULT now(),
  outcome text NOT NULL CHECK (outcome IN ('login', 'login_failed', 'logout')),
  user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  email_typed text CHECK (length(email_typed) <= 320), ip inet, request_id text);
CREATE INDEX login_events_at ON login_events (at);
CREATE TABLE projects (
  id text PRIMARY KEY CHECK (id ~ '^[a-z0-9][a-z0-9_-]{0,63}$'),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  retention_spans_days integer NOT NULL DEFAULT 365 CHECK (retention_spans_days BETWEEN 1 AND 36500),
  retention_usage_days integer CHECK (retention_usage_days BETWEEN 1 AND 36500),   -- NULL = forever (C8)
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE project_keys (
  id text PRIMARY KEY CHECK (id ~ '^[0-9a-f]{16}$'),
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  secret_sha256 bytea NOT NULL, label text NOT NULL CHECK (length(label) BETWEEN 1 AND 200),
  scope text NOT NULL CHECK (scope IN ('ingest')),           -- 'serve' added in phase 9
  created_by uuid REFERENCES users(id) ON DELETE SET NULL, created_by_label text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), last_used_at timestamptz, revoked_at timestamptz,
  exporter_stats jsonb NOT NULL DEFAULT '{}',
  rejected_total bigint NOT NULL DEFAULT 0,          -- E34: raised only by newly inserted ingest_rejections rows
  skew_ms integer, skew_seen_at timestamptz);
CREATE INDEX project_keys_project ON project_keys (project_id);
```
A test asserts the `projects.id` CHECK pattern equals `PROJECT_ID_RE.source` from the SDK.

**Routes and roles (the A7 table; `public` = allow-list, `session` = any logged-in user).**

| Route | Role | Audit action |
|---|---|---|
| `POST /api/auth/login` | public | `login_events`: `login`, `login_failed` (not `audit_log`, E28) |
| `POST /api/auth/setup` | public (only while no admin) | `setup_claimed` |
| `POST /api/auth/accept-invite` | public | `invite_accepted` |
| `POST /api/auth/reset` | public | `password_reset` |
| `POST /api/auth/logout` | session | `login_events`: `logout` |
| `GET /api/auth/me` | session | — |
| `POST /api/auth/password` | session (own password only) | `password_changed` |
| `GET /api/users`, `GET /api/projects`, `GET /api/projects/:id`, `GET /api/projects/:id/keys`, `GET /api/audit` | member | — |
| `POST /api/users` (create + invite link) | admin | `user_created`, `invite_issued` |
| `POST /api/users/:id/invite` | admin | `invite_issued` |
| `PATCH /api/users/:id` (`role`, `disabled`, `name`) | admin | `role_changed`, `user_disabled`, `user_enabled` |
| `POST /api/sessions/revoke-all` ("sign out everyone") | admin | `sessions_revoked_all` |
| `POST /api/projects` | admin | `project_created` |
| `PATCH /api/projects/:id` (`name`, retention days) | admin | `project_updated` (old → new) |
| `DELETE /api/projects/:id` (body `{ confirm: <id> }`) | admin | `project_deleted` (detail: key ids + labels, row counts, E23) |
| `POST /api/projects/:id/keys` | admin | `key_created` |
| `POST /api/projects/:id/keys/:keyId/revoke` | admin | `key_revoked` |
| CLI `steward-console admin reset <email>` | container shell | `password_reset_issued` (actor `cli`) |

`member` routes are allowed to admins; `admin` routes refuse members with 403.

**Files.** `migrations/0001_accounts_projects.sql`; `src/accounts/{passwords,tokens,users,sessions,setup,claim-output,invites,resets,audit,login-events,routes}.ts`; `src/http/{roles,csrf,throttle,client-ip,local-host}.ts`; `src/projects/{projects,keys,routes}.ts`; `src/cli.ts` (`admin reset`); `@fastify/cookie` registered in `app.ts`; tests `test/{roles-matrix,allow-list,setup,sessions,csrf,throttle,invites-resets,passwords,keys,projects,audit,login-events,logs-redaction,logins-off}.test.ts`; `test/helpers/app.ts` (app on a cloned DB + login helper).

**Deliberate-break round.** A member allowed on one admin route; accept `Sec-Fetch-Site: none`; skip the `Origin` fallback; throttling off; reuse the session id at login; keep sessions of a disabled user; don't mark an invite used; claim without the transaction lock (race test: two admins); drop the logins-off `Host` check; drop the last-admin guard; a second writer of `audit_log`; compare only the first 8 bytes of a key hash; remove the logger redaction of `cookie`; print the claim token through pino (log scan red); write sign-in events to `audit_log` (grep test red); drop the `email` length cap from the login body schema (the 321-character test answers 500 instead of 400: red); drop the `password` cap (the hash spy counts 1: red); write a `login_events` row for a throttled attempt (flood test red); parse keys with `split('_')` (the `_`/`-` key test red); apply the 421 check to `/v1` too (the `/v1` Host test red).

**Edge cases.** Unknown email → one dummy verify, same 401 body as a wrong password; disabled user → same 401; invite for an email that exists → 409; a user who never accepted an invite can be reset by the CLI; deleting a project with keys and data → all cascade (E23), audited with the key ids and row counts; logins switched from off to on later with users already present but no admin → claim token printed; argon2 on Node < 24.16 → works, boot warning (E1).

**Validation.** As 1.2, plus the round above in one scripted loop (one mutation at a time, only the covering test files, restore, `git status` clean).

### 5.10 Stage 1.4 — ingest (PR 4)

**Objective.** `POST /v1/events` stores Steward's events exactly once per span, per project, under the design's write rules, and the exporter from 1.1 delivers through outages.

**Done when.**
1. A1 (`test/a1-outage.test.ts`): 40 scripted runs (`runLoop` + `MockProvider`) → `consoleExporter` (real, injected clock) → `buildApp` listening on port 0 → Postgres. The server is closed for a simulated hour while ~740 events queue (the owner's peak rate, `design §Q1`), then reopened on the same port; a `fetchImpl` wrapper sends every request twice; one period answers 401 (an `onRequest` hook in the test app), one answers 413 to bodies over **40,000 B** (every real 200-event body is 70.7–70.8 KB and every 100-event half 35.3–35.5 KB, `out/event-size.40000.txt`, so each full batch splits once). Afterwards: spans and usage equal the expected rows computed from the memory sink (count and per-row hash), 0 duplicates, exporter `dropped` 0 and `splits > 0`.
2. A4 (`/v1/events` half): the prototype's S6a/S6b as tests through the route.
3. A6 (Console half): every `contracts/events/v1/*.jsonl` posted through the route (batches of 200) produces exactly its `summary.json` (span count by kind, usage rows, priced/unpriced rows, total cost as numeric, roots, no orphan parents).
4. The prototype's S1–S9 as route tests (unpriced NULL; replay byte-identical incl. `received_at`; duplicates in one batch; end-before-start; late start; invalid items with indexes; unknown type/version raw; concurrent overlapping batches, 0 deadlocks), plus: a batch holding unknown items and an invalid item posted three times leaves one `unknown_events` row per item and one `ingest_rejections` row (E34); one batch holding the same `PROJECT_MISMATCH` item twice and the same unknown item twice → 200, one row each (N1); S9's opposite-order concurrent test extended with 40 rejected and 40 unknown items per batch → 0 deadlocks (N1); a `tool.end` with `status: 'cancelled'` and a `run.end` with a new `errorCode` are stored with those values (E31).
5. Key and limits: unknown/revoked key → 401 `KEY_INVALID`; a bad key with a malformed 1 MiB body → 401 `KEY_INVALID`, not 400 or 413 (E32); > 1 MiB → 413; > 1,000 events → 413; `Content-Encoding: gzip` → 415; 41 requests sent at once for one key (with an injected clock that does not move) → exactly one 429 with `Retry-After` (bucket 20/s, burst 40).
6. Per-key bookkeeping: `last_used_at` set; `exporter_stats` holds the reported counts per instance and a replayed batch does not raise them; `project_keys.rejected_total` counts distinct rejected items: 1 after the same item is posted 3 times, and still 1 after the retention job deletes that row (E34, N6); an event whose `ts` is more than 5 minutes off `received_at` sets `skew_ms`/`skew_seen_at`.
7. Bench: `node --import tsx bench/ingest.ts` (200 batches of 200 real events) reports ack p50/p99; p99 ≤ 500 ms locally; numbers in the PR body.

**Migration `0002_telemetry.sql`** (`spans` and `usage` as run in `ingest-proto.mts`, plus the CHECK on cost; `unknown_events` and `ingest_rejections` as run in `replay-extras-probe.mts`, E34):
```sql
CREATE TABLE spans (
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE, span_id text NOT NULL,
  trace_id text NOT NULL, parent_span_id text, run_id text NOT NULL, session_id text,
  agent_id text, agent_version text, kind text NOT NULL, name text NOT NULL, status text NOT NULL,
  error_code text, started_at timestamptz NOT NULL, ended_at timestamptz,
  received_at timestamptz NOT NULL DEFAULT now(), attrs jsonb NOT NULL DEFAULT '{}',
  PRIMARY KEY (project_id, span_id));
CREATE INDEX spans_runs ON spans (project_id, started_at DESC, span_id) WHERE kind = 'run';  -- runs list + cursor
CREATE INDEX spans_trace ON spans (project_id, trace_id);
CREATE INDEX spans_session ON spans (project_id, session_id);
CREATE INDEX spans_received ON spans (project_id, received_at);                         -- retention
CREATE TABLE usage (
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE, span_id text NOT NULL,
  trace_id text NOT NULL, run_id text NOT NULL, session_id text, agent_id text, agent_version text,
  provider text, model_id text, model text NOT NULL,
  input_tokens bigint NOT NULL, cache_read_tokens bigint NOT NULL, cache_write_tokens bigint NOT NULL,
  output_tokens bigint NOT NULL, cost_usd numeric, priced boolean NOT NULL,
  ts timestamptz NOT NULL, received_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, span_id), CHECK (priced = (cost_usd IS NOT NULL)));
CREATE INDEX usage_received ON usage (project_id, received_at);                          -- budgets, charts, retention
CREATE INDEX usage_run ON usage (project_id, run_id);                                    -- per-run cost
CREATE TABLE unknown_events (
  id bigserial PRIMARY KEY, project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  item_sha256 bytea NOT NULL,                                                            -- E34: a resend stores nothing new
  key_id text NOT NULL, type text, v integer, raw jsonb NOT NULL, received_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, item_sha256));
CREATE INDEX unknown_events_received ON unknown_events (received_at);
CREATE TABLE ingest_rejections (                                                         -- E34: the per-key rejected count
  key_id text NOT NULL REFERENCES project_keys(id) ON DELETE CASCADE, item_sha256 bytea NOT NULL,
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  code text NOT NULL CHECK (code IN ('PROJECT_MISMATCH', 'INVALID_EVENT', 'TOO_LARGE')),
  first_seen_at timestamptz NOT NULL DEFAULT now(), last_seen_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (key_id, item_sha256));
CREATE INDEX ingest_rejections_seen ON ingest_rejections (last_seen_at);
```
`kind` and `status` carry no CHECK (wave 0's deviation note: a later kind would need a table rebuild, `plans/20261215T064704Z-butler-ai-platform-plan.md` Implementation record).

**Request flow (planned `src/ingest/route.ts`).** `onRequest` hooks on the `/v1` scope, before any body is read (E32): 1) key auth (`src/ingest/key-auth.ts`: the E20 regex, lookup, constant-time compare, scope, revoked) → 2) per-key token bucket → 3) media type and encoding (E7). Then 4) body ≤ 1 MiB (route `bodyLimit`) and shape `{ events: unknown[1..1000], exporter? }` → 5) `validate(events, keyProject)` (`src/ingest/validate.ts`, schemas in `src/ingest/schema.ts`: per-type Zod 4 `looseObject`s with the prototype's fields, but `status`, `kind`-like fields and `errorCode` as bounded strings, not enums (E31); item ≤ 64 KiB serialised → `TOO_LARGE`; `projectId` ≠ key's project → `PROJECT_MISMATCH`; schema failure → `INVALID_EVENT`; unknown type or `v` → raw) → 6) `writeBatch(client, key, valid, unknown, rejected, exporter)` (`src/ingest/write.ts`, E3, one transaction, also updates the key row) → 7) `200 { accepted, rejected: [{ index, code }] }`. A failure in 6 → 503 `DB_UNAVAILABLE` with `Retry-After: 1` (the exporter retries; the batch was rolled back whole). The project id written is always the key's.

**Files.** `migrations/0002_telemetry.sql`; `src/ingest/{schema,validate,write,key-auth,bucket,hooks,route}.ts` (`hooks.ts` = the three `onRequest` hooks); `bench/ingest.ts`; tests `test/{ingest-write,ingest-route,ingest-keys,a1-outage,a4-cross-project,a6-fixtures,ingest-logs}.test.ts` (the last one: the `Authorization` header and key never reach the logs).

**Deliberate-break round.** The prototype's six write-path mutations (no de-duplication → 21000; key by `span_id` alone; project from the event; start as upsert; no validation; no sort → deadlocks), plus: accept a revoked key; bucket off; ignore `Content-Encoding`; accept 1,001 events; add instead of `GREATEST` in `exporter_stats`; update `received_at` on an end (replay hash red); log the `Authorization` header; key auth in `preHandler` instead of `onRequest` (the bad-key + malformed-body test red); `status` as an enum (the `cancelled` test red); a counter instead of `ingest_rejections` rows, and `unknown_events` without its unique key (the resend tests red); no de-duplication of rejected items (the same-item-twice test: 21000, red); unsorted unknown and rejected items (the extended S9 test: deadlocks, red); `rejected_total` raised by the batch's rejected count, or by `rowCount` (the 3-posts test: red); in A1, an exporter that drops on 413 (A1 red: `dropped > 0`, rows missing).

**Edge cases.** A batch that is all rejects → 200 with `accepted: 0` and every index listed (the exporter does not retry it); an empty `events` array → 400 `INVALID_BATCH`; a `model.end` without `usage` → span only, no usage row; a `model.end` with usage but no `cost` → `priced = false`, `cost_usd` NULL; the same span id from two keys of one project → one row (same project); a project deleted while its app still sends → its keys are gone → 401 (exporter keeps the queue, the owner sees `authFailing`); Postgres restart mid-batch → rollback → 503 → retry → stored once.

**Validation.** As 1.2; the A1 file alone first, then the package `check`; the bench.

### 5.11 Stage 1.5 — jobs, backups and deployment (PR 5)

**Objective.** The data survives disk loss to the last daily dump and a failed upgrade to the pre-upgrade dump; old rows leave on time; one command installs the Console with HTTPS.

**Done when.**
1. A5 (CI): the backup job dumps a seeded database (all tables of 0001–0003 populated) with counts recorded in the dump's snapshot while a writer keeps inserting; the restore check restores it into `steward_restore_check_<yyyymmddhhmmss>` (E38), finds equal counts, records `{ counts, durationMs, file }` in `job_runs`, and drops the scratch database. `steward-console restore <file> --yes` restores a dump into an empty database with equal counts.
2. Backups: the run (E37 schedule) writes `steward-console.<YYYYMMDD>.dump` via `.part` + rename, keeps the newest 14, deletes empty leftovers, records free bytes of the backup volume (for the phase-3 System page) and never prints the password (a percent-encoded `DATABASE_URL` whose password holds `@ & : / # ?` and a quote succeeds, and the password is scrubbed from a forced error).
3. Pre-migration dump: starting a build with a pending migration on a non-empty database first writes `pre-migration.<from>-<to>.<stamp>.dump`; a forced dump failure makes the start exit 1 unless `STEWARD_CONSOLE_SKIP_PRE_MIGRATION_DUMP=1`.
4. A11: rows older than their class's age (spans by each project's `retention_spans_days` and `unknown_events` after 30 days, both by `received_at`; `ingest_rejections` 30 days by `last_seen_at`; `login_events` 90 days by `at`, while `audit_log` change rows of any age stay; expired sessions; used or expired invites/resets/setup tokens older than 1 day; `job_runs` 90 days; `exporter_stats` entries unseen 30 days) are gone after one run; `usage` is untouched while `retention_usage_days` is NULL; deletes run in batches of 5,000 with a 60 s statement timeout; a row whose app `ts` is two years old but `received_at` is today stays.
5. A11 (second instance): two job runners on one database — only the lock holder runs jobs; closing its connection hands the lock to the other within one retry interval.
6. CI builds the image and runs the Compose smoke test: `docker compose up -d` with `DOMAIN=localhost`, `postgres` and then `console` turn healthy, `curl -k https://localhost/readyz` → 200, the claim token line appears once in `docker compose logs console`, `SELECT rolsuper, rolcreatedb FROM pg_roles WHERE rolname = current_user` run as the Console's role returns `f, t`, `SHOW shared_buffers` returns `1GB`; `docker compose config` shows `restart: unless-stopped` on `caddy`, `console` and `postgres`; `docker compose kill -s SIGKILL console` → the console is healthy again within 60 s (N5); the smoke test generates both passwords with `openssl rand -hex 32` and runs on a fresh volume, so `postgres` is healthy only once TCP is open after init (N3, N4); `docker compose down -v`. The A5 and restore-check tests also run as a non-superuser `CREATEDB` role in CI (the test harness creates it).
7. Schedule (E37), with an injected clock: a "last good dump 30 h ago" fixture causes exactly one dump on the next tick and none on the tick after; a start at 10:00 with no dump for today and none in the last 24 h dumps once; retention runs once per hour; the restore check runs on Sunday 04:00 and catches up when the last good one is more than 7 days old. Persistent failures (N2): an unwritable backup directory over 3 h → at most 3 backup attempts; no dump yet over 24 h → at most 4 `skipped` restore-check rows; backups off → no backup or restore-check row in a simulated week (the model of this rule: `schedule-probe.mts`).
8. Pruning (E38): 5 seeded `pre-migration.*.dump` files leave the newest 3; a `steward_restore_check_…` database older than 1 day is dropped at the start of the next restore check; a `.part` file is deleted.
9. `.github/dependabot.yml` (E36) exists; a test in `console/server/test/dependabot.test.ts` parses it with `yaml` (a root devDependency already) and checks the four ecosystems, that each `directory` exists in the repo, and that `ignore` holds `version-update:semver-major` for `postgres` and for `node` (N8). After the merge, the stage checks the repository's Dependabot run list (`gh run list --workflow dependabot-updates` or Insights → Dependency graph → Dependabot) for config errors and notes the result in the plan's implementation record.

**Migration `0003_jobs.sql`.**
```sql
CREATE TABLE job_runs (
  job text NOT NULL, started_at timestamptz NOT NULL, ended_at timestamptz,
  result text NOT NULL CHECK (result IN ('running', 'ok', 'failed', 'skipped')),
  duration_ms integer, details jsonb NOT NULL DEFAULT '{}',
  PRIMARY KEY (job, started_at));
```

**Files.** `migrations/0003_jobs.sql`; `src/jobs/{leader,runs,schedule,backup,restore-check,retention,prune,pg-tools}.ts` (`pg-tools.ts` = E25 environment builder, `.part` writer, password scrubber; `prune.ts` = E38); `src/main.ts` (pre-migration dump before `migrate`, leader + schedule after listen, stop on SIGTERM); `src/cli.ts` (`restore <file> --yes`: refuses without `--yes`; restores with `pg_restore --clean --if-exists --no-owner --exit-on-error`; documented to run with the console service stopped); `console/deploy/Dockerfile`, `console/deploy/compose.yml`, `console/deploy/Caddyfile`, `console/deploy/console.env.example`, `console/deploy/initdb/10-steward-role.sh` (E35); `.github/dependabot.yml` (E36); `docs/console.md` (install, first admin, keys, the runbook, privacy notes incl. `login_events`); `.github/workflows/check.yml` (image build + Compose smoke steps in the `console` job); tests `test/{jobs-leader,schedule,backup,restore-check,pre-migration,prune,retention,dependabot}.test.ts`.

**Deployment shape.**
- `Dockerfile` (build context: the repo root): `node:24.24.0-bookworm-slim`; pnpm 10.34.10 (CI's major); `pnpm install --frozen-lockfile --ignore-scripts --filter "@mainactordev/steward-console-server..."` (E39: no install script runs, no compiler; `better-sqlite3` is pulled in by the SDK but never loaded, E13); runtime stage adds `postgresql-client-17` from PGDG (lionidas-web `deploy/server.Dockerfile:29-41` pattern); a non-root user; `/usr/local/bin/steward-console` wrapper → `node --import tsx /app/console/server/bin/steward-console.ts "$@"`; `HEALTHCHECK` on `/healthz`; `CMD ["steward-console", "serve"]` with node as PID 1 receiving SIGTERM.
- `compose.yml`: `caddy:2.11.9` (ports 80/443, volumes `caddy-data`, `caddy-config`), `console` (built locally in phase 1; `read_only: true`, `tmpfs: /tmp`, `env_file: console.env`, `STEWARD_CONSOLE_HOST=0.0.0.0`, `STEWARD_CONSOLE_LOGINS=on`, `STEWARD_CONSOLE_PUBLIC_URL=https://${DOMAIN}`, `STEWARD_CONSOLE_TRUST_PROXY=${STEWARD_CONSOLE_SUBNET}`, `STEWARD_CONSOLE_BACKUP_DIR=/backups`, volume `backups`, `expose: 7430` only, `stop_grace_period: 45s`, `depends_on: postgres: service_healthy`), `postgres:17.12` (volume `pgdata`, no published port; `POSTGRES_PASSWORD=${POSTGRES_SUPERUSER_PASSWORD}` for the image's own superuser, which the Console never uses; `initdb/10-steward-role.sh` mounted into `/docker-entrypoint-initdb.d/` creates `steward_console` LOGIN CREATEDB NOSUPERUSER with `${STEWARD_DB_PASSWORD}` and the `steward` database owned by it, E35; `DATABASE_URL` is built from that role and the hex `STEWARD_DB_PASSWORD` (E40); the init script runs `psql -v ON_ERROR_STOP=1 -v pw="$STEWARD_DB_PASSWORD"` with `CREATE ROLE steward_console LOGIN CREATEDB NOSUPERUSER PASSWORD :'pw'`; `healthcheck: pg_isready -h 127.0.0.1 -p 5432 -U steward_console -d steward` every 5 s; `command: postgres -c shared_buffers=1GB`; `shm_size: 256mb`, E39), network `steward` with subnet `${STEWARD_CONSOLE_SUBNET:-172.29.84.0/24}` (E29); `logging: json-file, max-size 10m, max-file 5` and `restart: unless-stopped` on every service (design: Docker log rotation; N5); a commented block for an external Postgres (`DATABASE_URL`, plus `CREATE ROLE steward_console LOGIN CREATEDB NOSUPERUSER …` and `CREATE DATABASE steward OWNER steward_console`).
- `Caddyfile`: `{$DOMAIN}`; `encode zstd gzip`; `reverse_proxy console:7430` with `transport http { read_timeout 0; write_timeout 0 }` (long polls and SSE later; lionidas-web `deploy/Caddyfile:13-19`); `request_body { max_size 2MB }` (the server enforces 1 MiB); headers `Content-Security-Policy "default-src 'self'"`, `X-Content-Type-Options nosniff`, `Referrer-Policy strict-origin-when-cross-origin`, `-Server`.
- Runbook in `docs/console.md` (from `design §Operations`): copy `backups/` off the server, encrypted (E14, the operator's tool); restore; upgrade (pull or build, `docker compose up -d`; migrations run at start after the automatic dump); rotate the DB password; rotate project keys (create, deploy, revoke); sign out everyone; reset an admin (`docker compose exec console steward-console admin reset <email>`); watch certificate expiry externally. Rotating `STEWARD_CONSOLE_SECRET_KEY` joins in phase 5.

**Deliberate-break round.** Count outside the dump's snapshot (restore check red); count inside it but under READ COMMITTED (restore check red, E10); jobs without the leader lock (second instance runs jobs); retention deletes `usage` when the setting is NULL; retention keyed on `ts` instead of `received_at`; retention deletes `audit_log` change rows with the login rows; skip the pre-migration dump; keep 15 dumps; keep every pre-migration dump (prune test red); no catch-up backup (the 30-h fixture red); a mixed-case restore-check name (restore red); put the URL on the `pg_dump` command line (the `@` password test red); leave the password in the error text; run the CI restore-check test as a superuser (the role assertion red); throttle catch-up by the last good run only (the persistent-failure tests red, N2); schedule jobs with backups off (red); remove `restart` from `console` (the SIGKILL smoke step red, N5); `pg_isready` without `-h` (the fresh-volume smoke run can reach "healthy" before the role exists; caught by the boot log showing a 28P01 retry, N4); build the init script's `CREATE ROLE` with shell interpolation (a quote in the test password breaks init, N3); drop the two Dependabot `ignore` rules (dependabot test red, N8).

**Edge cases.** Backup directory not writable → the job fails, recorded in `job_runs`, retried at most once an hour (E37), the server keeps running; disk full during a dump → `.part` removed, failure recorded; two days missed (server off) → the next start dumps once (catch-up, E37), not once per missed day, and never twice for one day; the restore check with no dump yet → `skipped`; the restore check without `CREATEDB` → `failed` with a message naming the missing right (42501 in the probe); a crash during the restore check → its scratch database is dropped by the next run (E38); Caddy cannot get a certificate (no public DNS) → Caddy logs it; the Console stays healthy (design: the operator's uptime check).

**Validation.** Package `check` with `STEWARD_TEST_PG` (pg_dump/pg_restore 17 on PATH in CI; locally the 18 client works against 17, as the prototype showed); the Docker steps run only in CI (this machine's Docker daemon is down; say so in the PR body).

### 5.12 Phase 1 rollout and handoff

- Each stage: branch from a fresh `origin/main` in its own worktree (`steward-wt/<task>`), `pnpm install --frozen-lockfile`, build, deliberate-break round, `pnpm check` + the console package `check`, create-only PR, the owner merges. Re-check migration numbers at stage start (renumber in this plan if a sibling took one).
- PR 1.1 carries this branch's docs commits first (r1, review r1, r2 and the research folder).
- Before stage 1.2 starts, the owner gives an explicit OK for each phase-1 row of §6 (the "Owner OK" column); a general "go" on the plan is not read as that OK. Stage 1.3's PR body quotes the `@fastify/cookie` manifest line it was built against (`index.js:223` `fastify: '5.x'` in 11.1.6, `FACTS.md`) and re-reads it if a newer 11.x is locked.
- After 1.5 merges, the owner may install on the server. Without a UI, setup and key creation use `curl` (documented with the needed `Origin` header and cookie jar). Recommended go-live: after phase 3 (non-blocking note, §10).
- Each PR updates `docs/console.md`, the README docs map (first time in 1.1) and the CHANGELOG `[Unreleased]`, and appends an "Implementation record" to this plan (deviations with reasons, bugs the tests caught, the deliberate-break list).

### Implementation record — stage 1.1 (branch `console/1.1-exporter`)

Built as §5.7 says. Gate: `npx tsc --noEmit`; the three targeted files (49 tests); `pnpm check` green on Node 24.12.0 (the SDK CI pin), 24.24.0 and 26.5.0 (474 passed, 6 skipped each).

| Deviation or addition | Why |
|---|---|
| Tests beyond the T1–T10 list: `Retry-After` as an HTTP date and the 300 s cap (T3b), 403 (T4b), 413 on a one-event batch (T5b), 404 for a wrong URL (T6b), per-item rejections in a 200 (T6c), the wire envelope and header, `flush()` while the Console is down, a request cut by `timeoutMs`, `close()` keeping its deadline, `close()` during a long backoff, events after `close()`, a key wrong from the start, construction checks, and a child process proving the exporter never keeps a process alive | §5.7's interface and edge cases name these behaviours; each now has a test |
| `consoleExporter` throws a `TypeError` at construction for a non-http(s) URL or an empty key | Same rule as `createTelemetry`: fail at app start, not on every batch |
| `flush()` resolves after delivery **or** after a failed attempt; `close()` cuts a running backoff short for one last attempt and stops retrying after a failure | §5.7 says only "flush" and "close() flush with deadline"; without these a flush or close could wait out a 60–300 s backoff |
| The `denied` fixture also holds a tool call denied by `beforeToolCall`; the `errors` fixture aborts after 5 ms (the source test uses 20 ms) | The fixtures should cover `tool.end` with `status: 'denied'`; the abort delay only shortens the run (`ms` is normalised) |
| Fixture project id `contracts` | Any valid id works; the Console test will create that project |

Bugs the tests caught while building: (1) the send loop idled forever on a partial batch, because the flush timer woke it without marking the batch as due (12 of 27 exporter tests red on the first run; fixed with a `timerDue` flag); (2) a test race: the fake Console stores before it answers, so T1, T4 and T5 read `stats()` before the exporter had read the last answer (seen once, as extra red tests under an unrelated mutation); those tests now also wait for `queued === 0`, and both files ran green 10 times in a row afterwards.

Deliberate-break round (each mutation applied alone, the covering file run, restored; `git status` clean afterwards):

| Mutation | Test file | Red tests |
|---|---|---|
| drop on 5xx | `test/console-exporter.test.ts` | T1 5xx (incl. Caddy's 502) is retried until stored; every event stored once; T3 Retry-After: 7 waits 7 s; backoff is full jitter growing 1 s → 60 s and never above 60 s; T3b Retry-After as an HTTP date, and capped at 300 s; T8 a lost ack (stored, then 502): the resent batch is stored once by an idempotent Console; close() during a long backoff makes one last attempt instead of waiting out the backoff; flush() does not hang while the Console is down: it resolves after the failed attempt |
| drop on 401 | `test/console-exporter.test.ts` | T4 401: keeps every event, reports authFailing, retries every 60 s, logs once a minute; delivers once the key works; T4b 403 is treated like 401; a key that is wrong from the start: the queue fills to maxQueue, then the oldest are dropped and counted |
| drop on 413 | `test/console-exporter.test.ts` | T5 413: the batch is split in half until it fits; nothing lost; T5b 413 on a one-event batch: dropped as rejected (the backstop), the queue moves on |
| retry 400 | `test/console-exporter.test.ts` | T6 other 4xx (malformed batch): dropped and counted as rejected; the next batch still goes |
| drop newest on overflow | `test/console-exporter.test.ts` | T7 bounded memory: 1,300 events into a 1,000-event queue → the newest 1,000 delivered, 300 dropped |
| ignore Retry-After | `test/console-exporter.test.ts` | T3 Retry-After: 7 waits 7 s; backoff is full jitter growing 1 s → 60 s and never above 60 s; T3b Retry-After as an HTTP date, and capped at 300 s |
| no 60 s cap | `test/console-exporter.test.ts` | T3 Retry-After: 7 waits 7 s; backoff is full jitter growing 1 s → 60 s and never above 60 s |
| close() trusts an earlier empty cut | `test/console-exporter.test.ts` | T10 close() flushes a partial batch before the flush timer fires |
| observe lets a throw escape | `test/console-exporter.test.ts` | observe never throws: an event that cannot be serialised is counted as dropped |
| rename a field the loop emits (run.end hops → hopCount) | `test/contracts-events.test.ts` | denied: regenerated events and summary equal the files; errors: regenerated events and summary equal the files; priced-unpriced: regenerated events and summary equal the files; spawn: regenerated events and summary equal the files; tree: regenerated events and summary equal the files; workflow-pause-resume: regenerated events and summary equal the files |
| normaliser without the sessionId rewrite | `test/contracts-events.test.ts` | spawn: regenerated events and summary equal the files; tree: regenerated events and summary equal the files; workflow-pause-resume: regenerated events and summary equal the files; workflow-pause-resume: two raw recordings differ only in the normalised fields |

### Implementation record — stage 1.2 (branch `console/1.2-scaffold`)

Built as §5.8 says, plus P2 from the r3 diff check. Gate: `tsc --noEmit` for root and `console/server`; the console
package's check on Node 24.24.0 with `STEWARD_TEST_PG` (embedded PostgreSQL 17.12, scram auth): 8 files, 107 tests
passed, also with `CI=true` and a `postgresql://…@localhost…` URL shaped like the CI action's output; without
`STEWARD_TEST_PG` 96 passed and 11 skipped with "SKIPPED: STEWARD_TEST_PG is not set" in their names; with `CI=1` and no
`STEWARD_TEST_PG` the run fails in global setup. Root `pnpm check` on Node 24.12.0 (the SDK pin): 63 files, 474 passed,
6 skipped, unchanged. `actionlint` 1.7.12 on `check.yml`: 0 errors (the action's `connection-uri` output was read from
its `action.yml` at the pinned SHA). Lockfile: one new importer (`console/server`), no new packages; frozen installs
pass with pnpm 10.34.10 (CI) and 11.24.0.

| Deviation or addition | Why |
|---|---|
| `Config` holds only the stage-1.2 variables (`databaseUrl`, `host`, `port`, `logins`, `logLevel`); `publicUrl`, `trustProxy` and the backup fields join in 1.3 and 1.5 | §5.5 assigns each variable a stage; E30 (created by the stage that first reads it) |
| `@mainactordev/steward` (`workspace:*`) is not a dependency yet | Nothing in 1.2 imports it; it joins in 1.3 with its first import. The E13 grep test already guards the barrel |
| `DATABASE_URL` may omit the password (`PGPASSWORD` or trust auth) and may carry a TLS-only query string; IPv6 hosts are accepted | P2; an external Postgres often supplies the password by environment. Any other query parameter (e.g. `host=`, `user=`, `options=`) is refused, because node-postgres lets it override the URL |
| Boot retry also covers `ECONNRESET`, `EAI_AGAIN`, `EHOSTUNREACH` and node-postgres's code-less connect timeout | Container restarts and Docker DNS produce these while Postgres comes up |
| Test seams: `migrate(pool, dir, { afterLock })`; `buildApp` deps `migrationsDir`, `logStream` | The race test needs a pause under the lock; tests use fixture migrations and capture logs |
| New files beyond §5.8's list: `src/db/wait.ts`, `src/log.ts` (boot log lines in pino's JSON shape, since pino is not a direct dependency), `test/helpers/{pg-decision,net}.ts`, `test/{config,app,wait,harness}.test.ts` | Each holds one tested piece of §5.8 |
| The Node < 24.16 boot warning (half of E1) is in 1.2; the boot hash timing waits for Argon2 in 1.3 | The warning needs nothing from 1.3 |
| SIGTERM before the server listens exits at once (code 1) | An open migration transaction is rolled back by Postgres when the connection drops; the test shows nothing is left. Postgres notices the dropped client only when the running statement returns, so the test's migration sleeps 3 s |
| The SDK CI job warns about `engines` (`>=24.16`) on Node 24.12 | pnpm only warns (no `engine-strict`); the SDK job is otherwise unchanged |

For stage 1.5: `pg_dump`/`pg_restore` get the connection as `PG*` variables (E25), so an `sslmode` in `DATABASE_URL`
must also be passed as `PGSSLMODE` (and `sslrootcert` as `PGSSLROOTCERT`); the Compose external-Postgres block names
`PGSSLMODE` (P2, documentation half).

Bugs the tests caught while building: the role guard throws when the plugin registers its routes (Fastify runs
`onRoute` there), not at `ready()`, so the guard tests await both; the SIGTERM-during-migration test first assumed the
server rolls back at once, but a backend inside `pg_sleep` only notices its client is gone when the statement ends.

Deliberate-break round (each mutation applied alone, the covering files run against Postgres, then restored in a
`finally`; file hashes checked after each restore). The first attempt at this round was cut off by a session restart;
afterwards every original line was checked present exactly once, every mutated line absent, the eight touched files
were read in full, and tsc plus all 107 tests passed before the round was re-run:

| Mutation | File | Red tests |
|---|---|---|
| allow logins off on 0.0.0.0 (and ::, LAN) | `src/config.ts` | logins off on 0.0.0.0 → exit 1 with the reason, before touching the database; logins off on 192.168.1.10 → exit 1 with the reason, before touching the database; logins off on :: → exit 1 with the reason, before touching the database; logins off + a non-loopback host → BindError with the reason |
| drop the advisory lock | `src/db/migrate.ts` | two migrators started together both succeed and apply each migration once |
| remove the DB_NEWER_THAN_CODE check | `src/db/migrate.ts` | a database holding an unknown migration id refuses: DB_NEWER_THAN_CODE, nothing applied |
| /readyz ignores pending migrations | `src/health.ts` | /readyz is 503 NOT_READY while a migration is pending |
| let an /api route register without a role | `src/app.ts` | an /api route without config.role stops the app at startup; an unknown role is refused too |
| boot retry covers connection errors only | `src/db/wait.ts` | 28P01 twice (role not created yet), then success → boot continues; retries 28000; retries 28P01; retries 3D000; retries 57P03 |
| loadConfig skips the DATABASE_URL rule | `src/config.ts` | a DATABASE_URL that node-postgres would misread → exit 1, password not printed |
| P2: no query string allowed (the r3 probe regex) | `src/config.ts` | accepts a query string ?sslmode=disable and node-postgres turns TLS on or off accordingly; accepts a query string ?sslmode=require and node-postgres turns TLS on or off accordingly; accepts a query string ?sslmode=verify-full and node-postgres turns TLS on or off accordingly; accepts a query string ?uselibpqcompat=true&sslmode=require and node-postgres turns TLS on or off accordingly; accepts sslrootcert pointing at a readable file; refuses one that cannot be read; refuses a query parameter an unknown sslmode, naming PGSSLMODE as the alternative; refuses a query parameter host=evil (would redirect the connection), naming PGSSLMODE as the alternative; refuses a query parameter options=-c… (server settings), naming PGSSLMODE as the alternative; refuses a query parameter user=postgres, naming PGSSLMODE as the alternative |
| any query parameter allowed | `src/config.ts` | refuses a query parameter host=evil (would redirect the connection), naming PGSSLMODE as the alternative; refuses a query parameter options=-c… (server settings), naming PGSSLMODE as the alternative; refuses a query parameter user=postgres, naming PGSSLMODE as the alternative |
| pool wait not mapped to DB_BUSY | `src/db/pool.ts` | a pool with no free client for 2 s answers 503 DB_BUSY with Retry-After: 2 |
| no log redaction | `src/app.ts` | authorization, cookie and set-cookie never reach a log line |
| body limit 10 MiB | `src/app.ts` | a body over 1 MiB → 413 BODY_TOO_LARGE |
| 500 answers echo the error message | `src/app.ts` | an unexpected error → 500 INTERNAL without its message |
| CI without STEWARD_TEST_PG skips instead of failing | `test/helpers/pg-decision.ts` | fails with CI=1 and no STEWARD_TEST_PG; fails with CI=true and no STEWARD_TEST_PG |
| value import from the barrel allowed | `test/imports.test.ts` | the check itself catches value imports and lets type-only ones through |

### Implementation record — stage 1.3 (branch `console/1.3-accounts`)

Built as §5.9 says. Gate: `tsc --noEmit` for root and `console/server`; the console package's tests on Node 24.24.0 with
`STEWARD_TEST_PG` (embedded PostgreSQL 17.12, scram auth): 22 files, 252 tests passed (three full runs green); without
`STEWARD_TEST_PG` 163 passed and 89 skipped with visible "SKIPPED" names; with `CI=1` and no `STEWARD_TEST_PG` the run
fails in global setup. Root `pnpm check` on Node 24.12.0 (pnpm 10.34.10, as CI): 63 files, 474 passed, 6 skipped,
unchanged. CI unchanged (the 1.2 `console` job runs the new tests). Lockfile: `@fastify/cookie` 11.1.6 (the §6 row;
`index.js:223` declares `fastify: '5.x'`) and its dependency `cookie` 2.0.2 (`fastify-plugin` 6.0.0 was already
locked), plus the `@mainactordev/steward` workspace link; updated with pnpm 11.24.0, frozen install verified with
pnpm 10.34.10.

| Deviation or addition | Why |
|---|---|
| Extra files `src/http/context.ts` (what route modules get) and `src/http/validate.ts` (Zod → 400 naming fields, never values) | shared by both route modules |
| New problem code 409 `ALREADY_ACTIVE`: re-inviting a user who has set a password | an invite would otherwise act as an admin-side password reset; the design gives that power to the CLI only |
| Audit action `user_renamed` for `PATCH /api/users/:id { name }` | the A7 table lists no action for a rename; the design's audit log "records user … changes" |
| `setup`, `accept-invite` and `reset` do not sign the user in (201/204, then `POST /api/auth/login`) | one place creates sessions and writes the `login` row |
| Invite and reset links carry the token in the fragment (`/invite#token=…`) | the browser never sends a fragment, so the token cannot reach a request log or a `Referer` |
| With logins off, `login`/`setup`/`accept-invite`/`reset`/`logout`/`password` answer 400 "logins are off"; `GET /api/auth/me` returns the `local` actor | there are no accounts to act on |
| Done-when 7's "`/v1/events` with a valid key and `Host: evil.example` is stored (200)": tested with a stand-in `/v1` route | `/v1/events` arrives in 1.4; its test there must repeat the Host case |
| A state-changing `/api` call without a body sends `{}` | the CSRF rule requires `application/json`; Fastify refuses an empty JSON body |
| A wrong current password on `POST /api/auth/password` → 400 `INVALID_REQUEST` | 401 would read as "signed out" to the UI |
| `STEWARD_CONSOLE_TRUST_PROXY` validated with `node:net` `isIP` and prefixes 1–32 / 1–128 (fix commit) | the break round showed Fastify's proxy-addr throws at start on `0.0.0.0/0`, which the first version accepted |
| Setup checks "admin exists" and "token unused" before hashing, then repeats both under the admins lock | an unauthenticated caller without a valid token cannot make the server hash; the lock stays the only race guard (its mutation goes red 4 of 4 runs) |
| `@mainactordev/steward` (`workspace:*`) added | `PROJECT_ID_RE` through the `telemetry/hooks` subpath (E13); deferred from 1.2 |
| `login_events` 90-day pruning and the privacy notes are not here | §5.11 (stage 1.5) owns retention and the privacy notes (F10) |

Package-manager note: pnpm 11 applies a default `minimumReleaseAge` of one day, so a pnpm 11 frozen install refuses
`@fastify/cookie` 11.1.6 (published 2026-12-16T14:25:33Z) until 2026-12-17T14:25Z, and pnpm 11's `install` adds a
`minimumReleaseAgeExclude` entry to `pnpm-workspace.yaml` (reverted here). CI's pnpm 10.34.10 has no such default.

Deliberate-break round (mutation list written to a scratch file before any mutation; each applied alone, the covering
files run against Postgres, restored in a `finally`, the file hash checked after each restore; `git status` clean at
the end). The plan's list:

| Mutation | File | Red tests |
|---|---|---|
| a member allowed on one admin route | `projects/routes.ts` | POST /api/projects (admin); the table lists exactly the registered /api routes, with the same roles |
| accept Sec-Fetch-Site: none | `http/csrf.ts` | the login form is covered too (login CSRF); POST Sec-Fetch-Site: none → { 'content-type': 'application/json', 'sec-fetch-site': 'none' } |
| skip the Origin fallback | `http/csrf.ts` | POST no Sec-Fetch-Site, Origin with a trailing slash → { 'content-type': 'application/json', origin: 'https://console.test/' }; POST no Sec-Fetch-Site, another Origin → { 'content-type': 'application/json', origin: 'https://evil.example' }; POST no Sec-Fetch-Site, no Origin → { 'content-type': 'application/json' } |
| throttling off | `accounts/routes.ts` | 200 failed attempts from one IP with 200 different emails add at most 50 rows; no row holds a password; the 51st failed attempt from one IP (different emails) → 429; the 6th failed attempt for one (IP, email) → 429 with Retry-After, even with the right password, without hashing |
| reuse the session id at login | `accounts/routes.ts` | every login makes a new session and deletes the one the old cookie named |
| keep sessions of a disabled user | `accounts/routes.ts` | disabling a user deletes their sessions; enabling does not bring them back |
| don't mark an invite used | `accounts/invites.ts` | an invite link works once; the user can then sign in; a second use → 410 |
| claim without the transaction lock | `accounts/setup.ts` | 8 concurrent setup calls with the token make exactly one admin (3 rounds) |
| drop the logins-off Host check | `app.ts` | /api with Host evil.example → 421 MISDIRECTED; /api with Host evil.example:7430 → 421 MISDIRECTED; /api with Host localhost:9999 → 421 MISDIRECTED |
| drop the last-admin guard | `accounts/routes.ts` | the last enabled admin cannot be demoted or disabled (409 LAST_ADMIN); with two admins one can go |
| a second writer of audit_log | `projects/routes.ts` | exactly one module writes audit_log |
| compare only the first 8 bytes of a key hash | `projects/keys.ts` | secrets are compared over the full SHA-256 (a hash differing only in its last byte fails) |
| remove the logger redaction of cookie | `app.ts` | authorization, cookie and set-cookie never reach a log line; a route that logs its request headers: cookie and set-cookie are redacted |
| print the claim token through pino | `accounts/claim-output.ts` | the real bin: first start → setup → login → invite → accept → reset → key; only the claim line holds a secret |
| write sign-in events to audit_log | `accounts/login-events.ts` | exactly one module writes audit_log; exactly one module writes login_events; GET /api/audit: members read it newest first, 2 per page; the actor label survives the actor being disabled; sign-ins are not in audit_log; 200 failed attempts from one IP with 200 different emails add at most 50 rows; no row holds a password; a login, a failed login and a logout each write one row with the E28 fields |
| drop the email length cap from the login body | `accounts/routes.ts` | a 321-character email → 400 INVALID_REQUEST, no login_events row, no hash |
| drop the password cap | `accounts/routes.ts` | a 1,025-character password → 400 with no Argon2 run |
| write a login_events row for a throttled attempt | `accounts/routes.ts` | 200 failed attempts from one IP with 200 different emails add at most 50 rows; no row holds a password |
| parse keys with split('_') | `projects/keys.ts` | a generated key whose secret holds both _ and - parses with the E20 regex; every generated key matches; malformed keys do not parse |
| apply the 421 check to /v1 too | `http/local-host.ts` | /v1 and the health routes are not Host-checked |

Added mutations:

| Mutation | File | Red tests |
|---|---|---|
| session cookie without Secure | `accounts/sessions.ts` | login sets __Host-steward_session (Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=604800); only its SHA-256 is stored; logout deletes the session and clears the cookie |
| expiry slid on every request (no once-a-minute rule) | `accounts/sessions.ts` | sliding expiry: written at most once a minute, the cookie re-sent when it is; 7 idle days → 401 |
| unknown email skips the dummy verify | `accounts/routes.ts` | an unknown email still costs exactly one verify and gets the same 401 body as a wrong password |
| X-Forwarded-For trusted from anyone | `http/client-ip.ts` | X-Forwarded-For counts only when the peer is inside STEWARD_CONSOLE_TRUST_PROXY |
| password change keeps the other sessions | `accounts/routes.ts` | a member changes only their own password: current password required; their other sessions are deleted |
| reset does not sign the user out | `accounts/resets.ts` | admin reset: the link (1 h) works once and signs the user out everywhere; unknown email → exit 1 |
| trust-proxy prefix 0 accepted | `config.ts` | refuses STEWARD_CONSOLE_TRUST_PROXY=0.0.0.0/0; refuses STEWARD_CONSOLE_TRUST_PROXY=::/0 |

The first form of the X-Forwarded-For mutation (`['0.0.0.0/0', '::/0']`) crashed the app in `beforeAll` instead of
failing a test, so the round's counter (failed tests only) read "not red"; that crash showed the prefix-0 config bug
above. The mutation was re-run as `trustProxy: true` and went red.

### Implementation record — stage 1.4 (branch `console/1.4-ingest`)

Built as §5.10 says. Gate: `tsc --noEmit` for root and `console/server`; the console package's tests on Node 24.24.0 with
`STEWARD_TEST_PG` (embedded PostgreSQL 17.12, scram auth): 29 files, 303 tests passed; without `STEWARD_TEST_PG` 163
passed and 140 skipped with visible "SKIPPED" names; with `CI=1` and no `STEWARD_TEST_PG` the run fails in global setup.
Root `pnpm check` on Node 24.12.0 (pnpm 10.34.10, as CI): 63 files, 474 passed, 6 skipped, unchanged. No new dependency,
lockfile and CI unchanged.

A1 (`test/a1-outage.test.ts`): 40 runs, 1,360 events; 748 queued during the simulated outage (3,811 s of simulated
time); every request sent twice at once (145 posts, 290 requests); the 401 period kept everything (`authFailing`);
under the 413-over-40,000-B period 8 requests over the limit, 4 splits; afterwards spans and usage equal the memory
sink's rows (count and per-row content), `dropped` 0, `rejected` 0, no open span, no rejection row.

Bench (`bench/ingest.ts`, 200 batches of 200 real events, 71.3–71.5 KB bodies, one sender paced at the 20/s bucket,
Node 24.24.0, PostgreSQL 17.12, local laptop): ack p50 / p99 / max = 20.6 / 144.9 / 313.3 ms, 14.7 / 85.5 / 151.8 ms and 6.4 / 38.7 / 48 ms over three
runs; Q1's target (p99 ≤ 500 ms) met each time; 20,001 spans and 7,059 usage rows stored, as expected.

| Deviation or addition | Why |
|---|---|
| Starts and ends of a batch go to `spans` in **one** statement: `ON CONFLICT … DO UPDATE SET … WHERE excluded.ended_at IS NOT NULL` (a start never changes a stored row; an end writes every field but `received_at`) | with two statements (the prototype's form), a batch holding the start of X and the end of Y deadlocks with one holding the start of Y and the end of X; the added crossing test goes red with the two-statement mutation. The write rules of E3 are unchanged |
| Lock order of every batch: spans → usage → unknown_events → ingest_rejections → the key row | the key row is the one row every batch of a key touches; taking it last keeps it out of every cycle |
| Unparsable JSON or an empty body → 400 `INVALID_BATCH` (a `/v1`-scoped error handler), not `INVALID_REQUEST` | §5.6: `INVALID_BATCH` = "the body is not `{ events: [...], exporter? }`" |
| A malformed `exporter` block is ignored (the events are stored); one without `instanceId` updates no stats | the block is optional bookkeeping (E6); refusing the batch would make the exporter drop real events |
| `item_sha256` = SHA-256 of `JSON.stringify` of the parsed item | Fastify parses the body before the route; the exporter resends the same JSON, so a resent item hashes the same |
| An unknown key id is compared against a dummy hash; refusals log `keyId` and the reason (`missing`, `malformed`, `unknown`, `secret`, `revoked`), never the key | an unknown id costs the same as a wrong secret; the log says why a key failed without holding it |
| Skew: the largest `ts − now` (signed, Console clock at receipt, clamped to int32) among the batch's known events; set when over 5 minutes, kept until a later flagged batch | design §Ingest "Two clocks"; the System page (phase 3) shows `skew_seen_at` |
| `accepted` = items not rejected (unknown items count as accepted) | the exporter needs only "not rejected"; unknown items are stored |
| No `budget` block in the answer and no "runs changed" publish | budgets are a later phase; the publisher moves to phase 3 (E21) |
| "Postgres restart mid-batch" is tested as a forced write failure (a trigger raising in `usage`): 503 `DB_UNAVAILABLE`, `Retry-After: 1`, nothing of the batch stored, the retry stores it once | the same code path (any write error → rollback → 503); a real restart needs the Compose stack (1.5) |
| The logins-off `/v1` Host case (1.3's stand-in route) now posts to the real `/v1/events` with a key and `Host: evil.example` → 200, stored | as the 1.3 record asked |
| Extra: `bench:ingest` script; `test/helpers/ingest.ts` (real events, keys, poster, snapshot) | reuse across the seven test files |
| Fix commit `e8089d6` (test): batches with only rejected and unknown items, in opposite order | the break round showed the extended S9 test could not see unsorted rejected/unknown items: the overlapping spans lock first and serialise the two transactions. The new case is red 3 of 3 runs with the items unsorted |

Deliberate-break round (mutation list written to a scratch file before any mutation; each applied alone, the covering
files run against Postgres, restored in a `finally`, every touched file's hash checked after the restore; a mutation
counts red on a failed test or a failed file; `git status` clean at the end). The plan's list:

| Mutation | File(s) | Red tests |
|---|---|---|
| no in-batch de-duplication of spans | `src/ingest/write.ts` | S1: every span and usage row stored once; unpriced calls have NULL cost, never 0; S2: replaying every batch, then the whole stream, changes nothing (hash incl. received_at); S3: a batch holding the same events twice is stored (in-batch de-duplication); S4: end-before-start (the stream reversed) gives the same rows as normal order; S7: invalid items are rejected with their index; the rest is stored; nothing of them reaches the tables |
| key spans by span_id alone | `migrations/0002_telemetry.sql`, `src/ingest/write.ts` | S6b: pb's own events reusing pa's span ids never touch pa's rows; they land in pb |
| project taken from the event | `src/ingest/validate.ts`, `src/ingest/write.ts` | S6a: events naming project pa, sent with pb's key, are all rejected PROJECT_MISMATCH; nothing is written |
| a start written as an upsert | `src/ingest/write.ts` | S4: end-before-start (the stream reversed) gives the same rows as normal order; S5: late starts after their ends change nothing |
| no validation | `src/ingest/validate.ts` | E31: a tool.end with status "cancelled" and a run.end with a new errorCode are stored with those values; E34: unknown items and an invalid item posted three times → one unknown_events row per item, one ingest_rejections row; S7: invalid items are rejected with their index; the rest is stored; nothing of them reaches the tables |
| spans not sorted (deadlocks) | `src/ingest/write.ts` | N1: S9 extended with 40 rejected and 40 unknown items per batch, 30 rounds in opposite order: 0 deadlocks; S9: the same overlapping ends sent concurrently in opposite order, 30 rounds: 0 deadlocks; starts and ends of crossing spans in concurrent batches (start X + end Y vs start Y + end X), 30 rounds: 0 deadlocks |
| accept a revoked key | `src/ingest/key-auth.ts` | missing, malformed, unknown, wrong-secret and revoked keys → 401 KEY_INVALID; nothing stored; no key, secret or Authorization value in any log line (debug level) |
| bucket off | `src/ingest/hooks.ts` | 41 requests at once for one key (clock not moving) → exactly one 429 with Retry-After; another key is not affected |
| ignore Content-Encoding | `src/ingest/hooks.ts` | Content-Encoding: br → 415 UNSUPPORTED_MEDIA_TYPE, nothing stored; Content-Encoding: gzip → 415 UNSUPPORTED_MEDIA_TYPE, nothing stored |
| accept 1,001 events | `src/ingest/route.ts` | 1,001 events → 413 BATCH_TOO_LARGE; 1,000 → 200 |
| exporter_stats added instead of GREATEST | `src/ingest/write.ts` | E6: exporter_stats keeps the counts per instance, max-merged: a replayed or older batch does not raise or lower them |
| an end updates received_at | `src/ingest/write.ts` | S2: replaying every batch, then the whole stream, changes nothing (hash incl. received_at) |
| log the Authorization header | `src/ingest/hooks.ts` | no key, secret or Authorization value in any log line (debug level) |
| key auth in preHandler instead of onRequest | `src/ingest/hooks.ts` | 41 requests at once for one key (clock not moving) → exactly one 429 with Retry-After; another key is not affected; E32: a bad key with a malformed 1 MiB body → 401 KEY_INVALID (not 400 or 413): the body is never read |
| status as an enum | `src/ingest/schema.ts` | E31: a tool.end with status "cancelled" and a run.end with a new errorCode are stored with those values |
| a counter instead of ingest_rejections rows | `src/ingest/write.ts` | E34/N6: rejected_total counts distinct rejected items: 1 after 3 posts of one item, still 1 after retention deletes its row; E34: unknown items and an invalid item posted three times → one unknown_events row per item, one ingest_rejections row; N1: S9 extended with 40 rejected and 40 unknown items per batch, 30 rounds in opposite order: 0 deadlocks; N1: the same PROJECT_MISMATCH item twice and the same unknown item twice in one batch → 200, one row each |
| unknown_events without its unique key | `migrations/0002_telemetry.sql`, `src/ingest/write.ts` | E34: unknown items and an invalid item posted three times → one unknown_events row per item, one ingest_rejections row |
| no de-duplication of rejected items | `src/ingest/write.ts` | N1: the same PROJECT_MISMATCH item twice and the same unknown item twice in one batch → 200, one row each |
| unknown and rejected items unsorted (deadlocks) | `src/ingest/write.ts` | N1: batches holding only rejected and unknown items (no spans to serialise them), 30 rounds in opposite order: 0 deadlocks |
| rejected_total raised by the batch's rejected count | `src/ingest/write.ts` | E34/N6: rejected_total counts distinct rejected items: 1 after 3 posts of one item, still 1 after retention deletes its row |
| rejected_total raised by rowCount | `src/ingest/write.ts` | E34/N6: rejected_total counts distinct rejected items: 1 after 3 posts of one item, still 1 after retention deletes its row |
| A1: the exporter drops on 413 | `src/console/exporter.ts` (SDK) | 40 runs: 0 lost, 0 duplicated, dropped 0, splits > 0 |

Added mutations:

| Mutation | File(s) | Red tests |
|---|---|---|
| starts and ends in two statements (the prototype form) | `src/ingest/write.ts` | E34: unknown items and an invalid item posted three times → one unknown_events row per item, one ingest_rejections row; N1: S9 extended with 40 rejected and 40 unknown items per batch, 30 rounds in opposite order: 0 deadlocks; starts and ends of crossing spans in concurrent batches (start X + end Y vs start Y + end X), 30 rounds: 0 deadlocks |
| body limit 10 MiB on /v1/events | `src/app.ts`, `src/ingest/route.ts` | a body over 1 MiB → 413 BODY_TOO_LARGE |
| skew flagged within 5 minutes | `src/ingest/write.ts` | clock skew: an event more than 5 minutes off the Console clock sets skew_ms and skew_seen_at; within 5 minutes it does not |
| no item size check | `src/ingest/validate.ts` | edge cases: all-rejected batch; model.end without usage; usage without cost; one span from two keys of a project; an item over 64 KiB |
| last_used_at not set | `src/ingest/write.ts` | last_used_at is set by a stored batch |
| usage overwritten on replay | `src/ingest/write.ts` | S2: replaying every batch, then the whole stream, changes nothing (hash incl. received_at) |
| a failed write answers 500 | `src/ingest/route.ts` | a write that fails → 503 DB_UNAVAILABLE with Retry-After: 1, the whole batch rolled back; the retry stores it once |
| unknown type rejected instead of stored raw | `src/ingest/validate.ts` | E34: unknown items and an invalid item posted three times → one unknown_events row per item, one ingest_rejections row; N1: S9 extended with 40 rejected and 40 unknown items per batch, 30 rounds in opposite order: 0 deadlocks; N1: the same PROJECT_MISMATCH item twice and the same unknown item twice in one batch → 200, one row each; S8: an unknown type and an unknown version are stored raw in unknown_events, not rejected |

### Implementation record — stage 1.5 (branch `console/1.5-deploy`)

Built as §5.11 says, with P1 (the init script's SQL on stdin through a quoted heredoc) and P2's documentation half
(`pg_dump`/`pg_restore` get the URL's `sslmode` as `PGSSLMODE`; the external-Postgres block names it). Local gate:
`tsc --noEmit` for root and `console/server`; the console package's tests on Node 24.24.0 with `STEWARD_TEST_PG`
(embedded PostgreSQL 17.12, scram auth; libpq 18.4 `psql`/`pg_dump`/`pg_restore` on `PATH`): 38 files, 350 tests passed
(three full runs green); without `STEWARD_TEST_PG` 189 passed and 161 skipped with visible names; with `CI=1` and no
`STEWARD_TEST_PG` the run fails in global setup. Root `pnpm check` on Node 24.12.0 (pnpm 10.34.10): 63 files, 474 passed,
6 skipped, unchanged. `actionlint` 1.7.12 on `check.yml`: 0 errors. No new npm dependency; lockfile unchanged.

**Proven only in CI** (Docker is down on the build machine): the image build (`docker build -f console/deploy/Dockerfile`)
and `console/deploy/smoke.sh` — Compose up on a fresh volume with `DOMAIN=localhost` and fresh hex passwords, both health
checks, `https://localhost/readyz` 200, one claim-token line, no 28P01 retry in the boot log (N4), the role's
`rolsuper f / rolcreatedb t`, `shared_buffers 1GB`, `restart: unless-stopped` on all three, a SIGKILLed console
restarted by Docker and healthy within 60 s (N5), `docker compose down -v`. Locally proven instead: the Dockerfile's
deps stage (the same `pnpm@10.34.10 install --frozen-lockfile --ignore-scripts --filter …` on the same manifests,
then `steward-console --help` through tsx), the init script run with `psql` against PostgreSQL 17.12 with a password
holding a quote (N3), and static checks of `compose.yml`, the Dockerfile, the Caddyfile and `dependabot.yml`
(`test/deploy.test.ts`, `test/dependabot.test.ts`), so the N3/N4/N5/N8 mutations go red without Docker too.
Still to do after the merge (done-when 9): read the repository's Dependabot run list for config errors and note it here.

| Deviation or addition | Why |
|---|---|
| Extra `src/jobs/runner.ts` (the one-job-at-a-time tick loop on the lock holder; order backup → restore check → retention) | §5.11's file list has no home for the loop; one job at a time keeps the restore check from reading a dump being written |
| A slot counts as reached when its time passed since the last attempt (not only on the exact minute); the 03:00 backup slot fires only if no good dump exists for that UTC day; a retention run in the 30 min before :17 counts for that slot | a slow tick or a restart would otherwise skip a slot; "never twice for one day" (§5.11 edge cases) after a 02:00 catch-up; "retention once per hour" after a 10:00 start. The N2 throttles and the `schedule-probe.mts` outcomes are unchanged (tests ported) |
| A lock holder that loses its connection sits out two retry intervals before trying again | the handover test showed the old holder reconnecting and retaking the lock in 4 of 5 runs; a healthy instance should take over |
| A crash's `running` rows are closed as `failed` ("interrupted") by the next lock holder | otherwise they read as running forever |
| No pre-migration dump on a database with no applied migration | a new database has nothing to lose; §5.11 says "non-empty database" |
| `.env.example` (Compose variables: `DOMAIN`, both passwords, subnet) next to `console.env.example` (the Console's own optional settings) | `env_file: console.env` must not carry the image superuser's password into the Console container (E35) |
| `console/deploy/smoke.sh` (the CI smoke test as a script), `Dockerfile.dockerignore`, `.gitignore` entries for the filled-in env files | one self-explanatory CI step; a small build context; no password file in git |
| Dockerfile copies the root `tsconfig.json` and `demo/ui/package.json` | `console/server/tsconfig.json` extends the root one (tsx reads it); a frozen filtered install needs every workspace manifest |
| `steward-console restore` exits 2 without `--yes`, 1 for a missing file, and prints the restored row counts | the operator sees what came back |
| The restore check drops scratch databases `WITH (FORCE)`; a stale one it cannot drop (another owner) is reported, not fatal | a crashed check may leave a connection; the role can drop only its own databases |
| Static tests of the install files (`test/deploy.test.ts`) | Docker is not available locally; the plan's N3/N4/N5 mutations would otherwise be red only in CI |
| Fix commit `12c3b63` (tests) | the break round's first pass left two mutations green: "jobs without the leader lock" (a non-holder only ticks after taking the lead, by when the job was recorded; the new test keeps a job due while another connection holds the lock) and "dump written in place" (a failed dump's file is removed either way; the test now checks `pg_dump --file` is the `.part`) |
| Test commit `1190ac7` | adds the "a 02:00 catch-up is the day's dump" schedule case before the round |

Deliberate-break round (mutation list written to a scratch file before any mutation; each applied alone, the covering
files run against Postgres, restored in a `finally`, every touched file's hash checked after the restore; red = a failed
test or a failed file; `git status` clean at the end; all 30 red). The plan's list:

| Mutation | File(s) | Red tests |
|---|---|---|
| count outside the dump's snapshot | `src/jobs/backup.ts` | dump while a writer inserts; the restore check restores, counts equal, records { counts, durationMs, file }, drops the scratch database |
| count inside the snapshot but under READ COMMITTED | `src/jobs/backup.ts` | dump while a writer inserts; the restore check restores, counts equal, records { counts, durationMs, file }, drops the scratch database |
| jobs without the leader lock | `src/jobs/runner.ts` | a runner that does not hold the lock runs nothing, even with a job due on every tick |
| retention deletes usage when the setting is NULL | `src/jobs/retention.ts` | one run: every class past its age is gone; what must stay stays |
| retention keyed on ts instead of received_at | `src/jobs/retention.ts` | one run: every class past its age is gone; what must stay stays |
| retention deletes audit_log rows with the login rows | `src/jobs/retention.ts` | one run: every class past its age is gone; what must stay stays |
| skip the pre-migration dump | `src/main.ts` | the real bin: an unwritable backup directory and a pending migration → exit 1 before migrating; with the override it starts |
| keep 15 dumps | `src/jobs/backup.ts` | keep = 3 keeps 3; writes steward-console.<YYYYMMDD>.dump via .part with counts of every table; keeps 14; drops empty leftovers and .part files |
| keep every pre-migration dump | `src/jobs/backup.ts` | a pending migration on a non-empty database → pre-migration.<from>-<to>.<stamp>.dump; 5 old ones leave the newest 3 |
| no catch-up backup | `src/jobs/schedule.ts` | N2: an unwritable backup directory over 3 h → at most 3 backup attempts |
| a mixed-case restore-check name | `src/jobs/restore-check.ts` | dump while a writer inserts; the restore check restores, counts equal, records { counts, durationMs, file }, drops the scratch database |
| the URL on the pg_dump command line | `src/jobs/pg-tools.ts` | a failing dump (disk full): the .part file is removed, the error is recorded without the password, the URL never reaches the command line |
| the password left in the error text | `src/jobs/pg-tools.ts` | scrub removes the URL and the password, raw and decoded; a failing dump (disk full): the .part file is removed, the error is recorded without the password, the URL never reaches the command line |
| the restore-check test run as a superuser | `test/helpers/role.ts` | the role is not a superuser and has CREATEDB (what the test runs as); without CREATEDB → failed, naming the missing right |
| catch-up throttled by the last good run only (N2) | `src/jobs/schedule.ts` | N2: an unwritable backup directory over 3 h → at most 3 backup attempts; N2: no dump yet over 24 h → at most 4 skipped restore-check rows |
| jobs scheduled with backups off | `src/jobs/schedule.ts` | backups off → no backup or restore-check run in a simulated week (retention still runs); retention runs once per hour (at :17, and at once after a start) |
| restart removed from console (N5) | `console/deploy/compose.yml` | three services; restart: unless-stopped and rotated json-file logs on every one (N5) |
| pg_isready without -h (N4) | `console/deploy/compose.yml` | postgres: 17.12, pg_isready over TCP as the Console role (N4), shared_buffers 1GB, shm 256mb, no published port, the init script mounted |
| the init script's CREATE ROLE built by the shell (N3) | `console/deploy/initdb/10-steward-role.sh` | P1: the SQL goes on stdin through a quoted heredoc; no psql -c; the password only as :'pw'; N3: creates steward_console (rolsuper f, rolcreatedb t) owning steward, with a password holding @ & : / # ? and a quote; the role can log in |
| the two Dependabot ignore rules dropped (N8) | `.github/dependabot.yml` | N8: semver-major updates ignored for postgres (docker-compose) and node (docker) |
Added mutations:

| Mutation | File(s) | Red tests |
|---|---|---|
| the scratch database left behind | `src/jobs/restore-check.ts` | dump while a writer inserts; the restore check restores, counts equal, records { counts, durationMs, file }, drops the scratch database |
| no stale restore-check drop | `src/jobs/prune.ts` | one older than a day is dropped at the next check; one younger stays; dump while a writer inserts; the restore check restores, counts equal, records { counts, durationMs, file }, drops the scratch database |
| retention deletes one batch only | `src/jobs/retention.ts` | one run: every class past its age is gone; what must stay stays |
| login_events kept a year | `src/jobs/retention.ts` | one run: every class past its age is gone; what must stay stays |
| dump written in place (no .part) | `src/jobs/pg-tools.ts` | a failing dump (disk full): the .part file is removed, the error is recorded without the password, the URL never reaches the command line |
| URL sslmode not passed as PGSSLMODE (P2) | `src/jobs/pg-tools.ts` | ?sslmode= and ?sslrootcert= become PGSSLMODE / PGSSLROOTCERT; an inherited PGSSLMODE stays when the URL has none |
| restore runs without --yes | `src/cli.ts` | `restore <file>` refuses without --yes; with --yes restores into an empty database with equal counts |
| a crashed run left running | `src/jobs/runner.ts` | a run left `running` by a crash is closed as failed by the next lock holder |
| the 03:00 slot dumps again after a catch-up | `src/jobs/schedule.ts` | a catch-up dump at 02:00 is the day's dump: the 03:00 slot does not dump again that day |
| backups off still dumps before migrating | `src/jobs/backup.ts` | nothing pending, a new database, or backups off → no dump |

### Phase 1 handoff (§5.12)

- With this stage merged, phase 1 (stages 1.1–1.5) is complete: the SDK exporter, the Console server (accounts,
  projects, keys, ingest), jobs and backups, and the Compose install. The owner may install it on the server
  (`docs/console.md` → Install; setup and keys with `curl`, documented with the `Origin` header and a cookie jar).
  Recommended: a trial install now, reliance after phase 3 (the UI; §10).
- After the merge: (1) the `console` job's image build and smoke test must be green on GitHub (their only proof);
  (2) read the Dependabot run list (`gh run list --workflow dependabot-updates`, or Insights → Dependency graph →
  Dependabot) for config errors and record the result here (done-when 9).
- Open items carried to later phases: image publishing and provenance (E22, phase 3); the System page that shows
  `job_runs`, free backup bytes, `exporter_stats` and `skew_ms` (phase 3); `STEWARD_CONSOLE_SECRET_KEY` rotation in the
  runbook (phase 5). Next: the phase-2 stage plan, then the UI sketch round before phase 3's first UI stage.

## 6. New dependencies needing the owner's OK

Phase 1. **Each row needed the owner's explicit OK**; given row by row on 2026-12-17 ("yes" to the plan and to every phase-1 dependency listed here). Versions are what the build pins.

| Package / image | Used by | Version | Already in the lockfile? | Why | Owner OK |
|---|---|---|---|---|---|
| `fastify` | console/server dependency | `^5.12.5` (locked 5.12.5; latest 5.12.10) | yes (root devDependency) | HTTP (design Stack) |yes (owner, 2026-12-17: "yes") |
| `pg` | console/server | `^8.23.0` (locked 8.23.0) | yes (root dependency) | Postgres driver |yes (owner, 2026-12-17: "yes") |
| `zod` | console/server | `^4.6.5` | yes | input checks |yes (owner, 2026-12-17: "yes") |
| `tsx` | console/server **runtime** | `^4.19.0` (locked 4.23.15) | yes (root devDependency) | the image runs TypeScript through tsx, as lionidas-web's image does (`deploy/server.Dockerfile:3,60`) |yes (owner, 2026-12-17: "yes") |
| `@fastify/cookie` | console/server | `^11.1.6` | **no — the only new direct npm package in phase 1**; it also brings `cookie@2.x` (the lockfile holds 0.7.2 and 1.1.1 only) and `fastify-plugin@6` | design Stack, "Logins" row; 11.1.6 read directly: no `peerDependencies`, Fastify 5 declared at `index.js:223` (`fastify: '5.x'`), tarball sha256 in `FACTS.md` |yes (owner, 2026-12-17: "yes") |
| `@mainactordev/steward` | console/server | `workspace:*` | — | shared event types and `PROJECT_ID_RE` |yes (owner, 2026-12-17: "yes") |
| dev: `typescript ^5.6.0`, `vitest ^3.0.0`, `@types/node ^24.0.0`, `@types/pg ^8.23.1`, `yaml ^2.9.0` (dependabot test) | console/server | locked versions | yes | same as the root |yes (owner, 2026-12-17: "yes") |
| image `node:24.24.0-bookworm-slim` | Dockerfile | 24.24.0 | — | E1 |yes (owner, 2026-12-17: "yes") |
| image `postgres:17.12` | Compose | 17.12 | — | DC1 |yes (owner, 2026-12-17: "yes") |
| image `caddy:2.11.9` | Compose | 2.11.9 | — | E5 |yes (owner, 2026-12-17: "yes") |
| apt `postgresql-client-17` (PGDG) | Dockerfile | 17.x | — | pg_dump ≥ server major (`design §Operations`) |yes (owner, 2026-12-17: "yes") |
| GitHub Action `ikalnytskyi/action-setup-postgres@325155bfd7807b2a21ac9c2c7bb9b9a6eacc44df` (v9) | CI | pinned SHA | — | Postgres 17 + pg_dump in CI (E17) |yes (owner, 2026-12-17: "yes") |
| Dependabot (GitHub's own service, configured by `.github/dependabot.yml`) | repo | — | — | the design's T12 update bot (E36); it opens PRs, the owner merges |yes (owner, 2026-12-17: "yes") |

Later phases (asked again in each phase's stage plan; majors copied from lionidas-web where it has them, `FACTS.md`; "latest" from `npm view`, 2026-12-17):

| Package | Phase | lionidas-web | Proposed | Note |
|---|---|---|---|---|
| `vue` | 3 | ^3.5.42 | ^3.5.47 | |
| `vue-router` | 3 | 4.6.4 | 4.x (lionidas major) | the design's evidence row lists 5.7.1 only as "exists"; latest is 5.7.2 |
| `reka-ui` | 3 | 2.11.0 | 2.12.0 | shadcn-vue base |
| `tailwindcss`, `@tailwindcss/vite` | 3 | 4.3.3 | 4.3.x | |
| `@lucide/vue` | 3 | 1.56.0 | 1.x | |
| `class-variance-authority`, `clsx`, `tailwind-merge` | 3 | 0.7.1, 2.1.1, 3.7.0 | same majors | shadcn-vue helpers |
| `@tanstack/vue-query` | 3 | — | 5.108.7 | design Stack |
| `@tanstack/vue-table` | 3 | — | 9.3.1 | design Stack |
| `vite`, `@vitejs/plugin-vue`, `vue-tsc` | 3 | ^6.4.3, ^5.2.4, ^2.2.12 | same majors (latest 8.4.4 / 6.1.1 / 3.4.2 not adopted) | proven together in-house |
| `vitest`, `happy-dom` | 3 | ^3.2.7, ^20.14.5 | same majors | |
| `@playwright/test`, `@axe-core/playwright` | 3 | — | 1.66.0, 4.14.1 | design Stack (UI tests) |
| `@fastify/static` | 3 | — | `^10.1.5` (already locked at the root, Fastify 5) unless the stage finds a reason for 11.0.0 | serves the built UI |
| charts library | 3 | — | picked in the sketch round | the design defers it to the UI step |
| none (node:crypto AES-256-GCM, HMAC-SHA256; fetch; node:dns) | 5 | — | — | webhooks, secret box, SSRF guard |
| protobuf decoder | 9 | — | chosen in phase 9 (candidates `@bufbuild/protobuf`, `protobufjs`) | OTLP protobuf (review C13) |

## 7. UI and user journeys

Phase 1 changes no screen: the Console has no web app until phase 3, and `demo/ui` is untouched. Journeys in phase 1 (API and CLI):

1. **Owner installs.** Copies `console/deploy/console.env.example` to `console.env`, sets `DOMAIN` and fills both Postgres passwords with `openssl rand -hex 32` (E40), runs `docker compose up -d`, reads the claim token in `docker compose logs console`, calls `POST /api/auth/setup` (curl with `Origin: https://<domain>`), and is the first admin.
2. **Admin adds a project.** `POST /api/projects` → `POST /api/projects/:id/keys` → copies the `stw_…` key once.
3. **App developer connects an app.** `createTelemetry({ projectId, observers: [exp.observe] })` with `exp = consoleExporter({ url: 'https://<domain>/v1/events', key })`, and `await exp.close()` on shutdown.
4. **Admin invites a member.** `POST /api/users` → passes the invite link on; the member sets a password through `POST /api/auth/accept-invite`.
5. **Lost admin password.** `docker compose exec console steward-console admin reset <email>` → a one-hour link.

Phase 2's sketch round (`ui-design-system`, greenfield path, 2 variants, owner picks) covers the shell and navigation for every G1–G8 destination (so later phases add pages without reworking the navigation) and phase 3's screens in detail, including empty, loading and error states, the setup/login/invite/reset screens and the System page. Later phases' new screens (content view, budget page, approvals inbox, agents, evals) get their own sketch round in their stage plan, or a straight build in the picked grammar when they fit; each stage plan says which. A picked sketch gets a "sketch shows | built | why" deviations table in its build stage.

## 8. Risks

- Node 24.24 with Vitest 3 in the new CI job: lionidas-web saw Node 24.20 crash Vitest workers on **arm64** runners (`check.yml:22`); the Console job runs on ubuntu x64. If it crashes there too, the fallback is the job on 24.12.0 with the event-loop assertion of the Argon2 test skipped and named, while the image stays on 24.24.0.
- Hash time on the real server is unmeasured (16–39 ms per hash on this Mac by Node version); the boot log line (E1) gives the number after the first deploy.
- The prototypes used an embedded Postgres 17.12 build and a newer pg_dump; CI and the image use PGDG 17 binaries (re-tested by the stage tests).
- Phase 1 is installable but without a UI; data stored meanwhile is fine (phase 3 reads it), but setup by `curl` is awkward.
- The Docker image and Compose file cannot be run on this machine (Docker daemon down); CI is their only proof in phase 1.
- Every design risk stays as written (`design §Risks`): budgets fail open; pattern redaction can miss secrets; unpriced calls invisible to budgets; content volume unmeasured.

## 9. Things in the design found incomplete or contradictory (none unbuildable)

| # | Finding | Evidence | Resolution |
|---|---|---|---|
| F1 | "Node 24.12 ships `crypto.argon2`" is true, but its async form blocks the event loop until 24.16 | `argon2-proto` on 24.12 (176.8 ms stall) and on 24.16.0 (2.2 ms lag, r2), nodejs/node#62863 | E1 (Console on ≥ 24.16, measured; still "Node 24") |
| F2 | "The restore check … compares row counts" does not say against what; counts taken after the dump never match under live ingest | `backup-snapshot-proto` red | E10 |
| F3 | Dropped/rejected counts "stored per key" cannot be kept idempotent from per-process cumulative counters | exporter design + E6 | optional `instanceId` field, max-merge per instance |
| F4 | Unknown event **version** handling is not stated (only unknown types); the brainstorm's exploration proposed refusing unknown `v` (`brainstorm/…console-v1.md:111`), a proposal the approved design supersedes | `design §Event versions`, `§Trace` row for `unknown_events`, Q6 | E5 (store raw, count; shown on the System page in phase 3) |
| F5 | A1 says "fake timers"; global fake timers would freeze the HTTP client too | prototype seam | E15 (an injected clock; still a simulated hour) |
| F6 | Fastify ignores `Content-Encoding`, so a body labelled gzip is parsed as plain JSON | `seams-probe` | E7 |
| F7 | Logins-off loopback mode is open to DNS-rebinding pages | — (standard attack on unauthenticated localhost servers) | E9 |
| F8 | The runs index `(project_id, started_at DESC)` cannot serve the `(started_at, span_id)` cursor without `span_id` | `design §API surface` | index includes `span_id` (0002) |
| F9 | The `butler` skill still says the Console hashes with `crypto.scrypt` and that fail-open/closed is open; both are settled by the approved design and C11 | `butler` SKILL.md "Steward Console" section | skill corrected in this task |
| F10 | The design's privacy list ("Console accounts (name, email), the audit log (actor names), …") does not cover sign-in records; r2 keeps them (typed email, IP) for 90 days in `login_events` | `design §Privacy`; review R6 | E28; disclosed in `docs/console.md` privacy notes (1.5) and in §10 |
| F11 | The design's data model says `project_keys` are "kept (audit)", while deleting a project cascades its keys | `design §Data model`; review r1 (accepted, with a suggestion) | E23: the key ids and labels go into the `project_deleted` audit row |

## 10. Notes for the owner (non-blocking; no product question blocks phase 1)

- **Order of phases 4–8.** Planned: content → budgets → approvals → agent versions → evals. Fixed by the design: approvals after content, and (from the gate rule) evals after agent versions. Any other order works with the same stage contents.
- **When to go live.** Phase 1 can run on the server and collect data, but only phase 3 lets anyone see it without SQL. Recommended: install after phase 1 for a trial, rely on it after phase 3.
- **Dependency OK (needed before stage 1.2).** Please tick the "Owner OK" column in §6 row by row. In plain words: one new npm package (`@fastify/cookie` 11.1.6, which brings `cookie` 2.x), `tsx` moving from a dev tool to something the server runs on, three Docker images (Node 24.24.0, Postgres 17.12, Caddy 2.11.9), the Postgres 17 client from the PostgreSQL apt repository, one pinned GitHub Action for Postgres in CI, and Dependabot opening update PRs.
- **Sign-in records (for your information).** Logins and failed logins are kept for 90 days with the email typed and the IP address (E28), outside the forever audit log. Say if you want a shorter period or no failed-login rows at all (counts only).

## Review

- r1: reviewed by a fresh `hms-review-detailed-plan` pass, `reviews/20261216T045901Z-butler-console-v1-plan-review.md`. Verdict on r1: **Needs revision** (0 Critical, 0 High, 6 Medium, 13 Low; no owner questions; F1–F8 confirmed as engineering choices inside the design). The verdict applies to r1 only.
- r2: re-reviewed (same file, "r2 re-review", plan sha256 `94a71ed0…`): R1–R19 all closed; new N1–N8 (3 Medium, 5 Low), each with a stated fix; verdict Needs revision (small); owner question: the §6 dependency OK only.
- r3: fixes N1–N8 (table "Response to r2 re-review" below); awaits a diff-only check against N1–N8.

### Response to review r1

| Finding | Sev | Corrected contract | Owned work item | Falsifiable check | Where in r2 |
|---|---|---|---|---|---|
| R1 | Medium | the fixture normaliser rewrites `sessionId` (→ `sess_<n>`) and a listed set of fields only | stage 1.1, `test/contracts/record.ts` | the regenerate test is green twice in a row; removing the `sessionId` rewrite turns the second run red | §2 facts; §5.7 done-when 3, Files, break round |
| R2 | Medium | A1's 413 period refuses bodies over 40,000 B, below every real 200-event body (70.7–70.8 KB) and above every half (35.3–35.5 KB) | stage 1.4, `test/a1-outage.test.ts` | `splits > 0`, `dropped === 0`; an exporter that drops on 413 turns A1 red | §2 table (`event-size-probe`); §5.2 item 1; §5.10 done-when 1, break round |
| R3 | Medium | T7 = newest 1,000 of 1,300 delivered, 300 dropped | stage 1.1, `test/console-exporter.test.ts` | the r2 prototype run checks all 1,000 by span id (green) and `drop-newest` goes red (`out/exporter.*.txt` re-run) | §2 table; §5.7 Tests |
| R4 | Medium | the Console uses `steward_console` (LOGIN, CREATEDB, not superuser), created by a Compose init script; the superuser has its own password | stage 1.5, `console/deploy/initdb/10-steward-role.sh`, compose | Compose smoke: `rolsuper f, rolcreatedb t`; the CI restore-check tests run as such a role; `role-restore-probe` proves every phase-1 database action works as it and `COPY … TO PROGRAM` is refused | E35; §5.11 done-when 6, deployment shape, break round |
| R5 | Medium | `.github/dependabot.yml` with `npm`, `docker`, `docker-compose`, `github-actions` | stage 1.5 | `dependabot.test.ts` (ecosystems + directories); after merge, Dependabot runs without config errors (noted in the implementation record) | §2 facts; E36; §3.2; §5.2 item 8; §5.11 done-when 9, Files; §6 row |
| R6 | Medium | sign-in events in `login_events` (90 days), not `audit_log` (no IP column); personal data listed | stages 1.3 (table, writer) and 1.5 (retention, privacy notes) | `login-events.test.ts`: one row per event, 200-attempt flood ≤ 50 rows; A11: login rows > 90 days deleted, change rows kept | E28; F10; §5.9 done-when 11–13, migration, routes; §5.11 done-when 4; §10 |
| R7 | Low | `status`, `kind`-like fields and `errorCode` validated as bounded strings | stage 1.4, `src/ingest/schema.ts` | a `tool.end` with `status: 'cancelled'` is stored; an enum mutation turns it red | E31; §5.10 done-when 4, request flow, break round |
| R8 | Low | keep 3 pre-migration dumps; drop `steward_restore_check_%` databases older than 1 day; digits-only names | stage 1.5, `src/jobs/prune.ts` | 5 dumps → 3; a stale database dropped (also shown as the role in `role-restore-probe`) | E38; §5.11 done-when 1, 8, edge cases |
| R9 | Low | retention hourly; backup 03:00 + catch-up when the newest good dump is > 24 h old; restore check Sunday 04:00 + catch-up after 7 days | stage 1.5, `src/jobs/schedule.ts` | injected-clock test: a 30-h-old dump causes exactly one dump | E37; §5.11 done-when 2, 7, edge cases |
| R10 | Low | Postgres `healthcheck`, `shared_buffers=1GB`, `shm_size`; image install with `--ignore-scripts` | stage 1.5, compose + Dockerfile | the Compose smoke test reaches healthy and `SHOW shared_buffers` = 1GB; `native-build-probe` shows the install works without scripts | E39; §5.11 done-when 6, deployment shape |
| R11 | Low | keys parsed only with `^stw_([0-9a-f]{16})_([A-Za-z0-9_-]{43})$` | stage 1.3 (`src/projects/keys.ts`), reused by 1.4 | a key whose secret has `_` and `-` authenticates; a `split('_')` mutation turns it red | E20; §5.9 done-when 10, break round; §5.10 request flow |
| R12 | Low | 421 only on `/api`, loopback names listed | stage 1.3, `src/http/local-host.ts` | `/api` + `evil.example` → 421; listed names pass; `/v1/events` + valid key + `evil.example` → 200; a `/v1` mutation turns it red | E9; §5.6; §5.9 done-when 7, break round |
| R13 | Low | key auth, bucket and encoding checks are `onRequest` hooks on `/v1` | stage 1.4, `src/ingest/hooks.ts` | bad key + malformed 1 MiB body → 401 `KEY_INVALID`; `onrequest-probe` (green) and its `preHandler` mutation (red) | E32; §5.10 done-when 5, request flow, break round |
| R14 | Low | the claim token is the single secret on stdout, written once by a dedicated writer outside pino | stage 1.3, `src/accounts/claim-output.ts` | the log scan (pino + stdout) allows exactly that line; printing it through pino turns the scan red | E33; §5.9 done-when 3, 12, break round |
| R15 | Low | rejected items are rows keyed `(key_id, item_sha256)`; `unknown_events` unique on `(project_id, item_sha256)` (same flaw, found while fixing R15) | stage 1.4, migration 0002 + writer | the same batch posted 3 times: 1 rejection row, 1 row per unknown item; `replay-extras-probe` green, counter → 3 and serial rows → 6 (red) | E34; §5.9 migration 0001 (`rejected_items` removed); §5.10 done-when 4, 6, migration 0002, break round |
| R16 | Low | `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY` named for the backup's counting transaction | stage 1.5, `src/jobs/backup.ts` | READ COMMITTED mutation turns A5 red (probe: 227,400 vs 200,200) | E10; §5.11 break round |
| R17 | Low | an empty "Owner OK" column per phase-1 row; `@fastify/cookie` 11.1.6 read directly (no peer deps, `fastify: '5.x'`), `cookie@2` named | owner (before 1.2); stage 1.3 PR body | the column exists; the 1.3 PR body quotes the 11.1.6 manifest line | §6; §5.12; §10 |
| R18 | Low | floor `>= 24.16` kept, now measured on 24.16.0 (and 24.20.0) | — (evidence) | `out/argon2.node24.16.none.txt` and `out/argon2-loop-probe.node24.16.txt` (green, 2.2 ms lag); `out/argon2.node24.20.none.txt` | §2 table; E1; F1 |
| R19 | Low | F4/E5 cite the brainstorm's "unknown `v` refused" proposal as superseded by the design | — (wording) | — | E5; F4 |

Review suggestions also taken: deleted key ids in the `project_deleted` audit detail (E23, F11). Stage 1.3 is kept as one PR (reason in §5.4).

### Response to r2 re-review

| Finding | Sev | Corrected contract | Owned work item | Falsifiable check | Mutation that must go red | Where in r3 |
|---|---|---|---|---|---|---|
| N1 | Medium | rejected and unknown items de-duplicated in memory by `item_sha256` and sorted by it before their statements, as spans are by `span_id` | stage 1.4, `src/ingest/write.ts` | one batch with the same `PROJECT_MISMATCH` item twice and the same unknown item twice → 200, one row each; S9 extended with rejected + unknown items → 0 deadlocks | no de-duplication → 21000; unsorted → deadlocks (`rej-dedupe-probe`: 21000; 21 deadlocks) | §2 table; E3; E34; §5.10 done-when 4, break round |
| N2 | Medium | slot and catch-up start a run only when the last attempt of any outcome is > 1 h (backup) / > 6 h (restore check) old; skipped runs count; nothing scheduled with backups off | stage 1.5, `src/jobs/schedule.ts` | injected clock: unwritable directory over 3 h → ≤ 3 attempts; no dump over 24 h → ≤ 4 skipped rows; backups off → 0 rows in a week | catch-up keyed on the last good run (`schedule-probe`: 181 attempts, 1,441 skipped) | §2 table; E37; §5.11 done-when 7, break round, edge cases |
| N3 | Low | hex passwords generated with `openssl rand -hex 32`; `psql -v pw=… PASSWORD :'pw'` in the init script; `DATABASE_URL` accepted only when it parses unambiguously (E40) | stage 1.2 (`src/config.ts`), stage 1.5 (init script, env example, compose) | config test: `p@ss&word:/x`, `#`, `?`, a quote → refused raw, accepted percent-encoded; `role-init-probe` creates and logs in with `p@ss&w:rd/x#y?z'q`; the smoke test uses generated passwords | shell-built `PASSWORD '${…}'` (syntax error); no URL rule (silent mis-parse: host `ss&word`) | §2 table; E40; §5.5; §5.8 edge cases; §5.11 done-when 2, 6, deployment shape, break round; §7 |
| N4 | Low | `pg_isready -h 127.0.0.1 -p 5432 …` (TCP); the boot retry also retries 28P01, 28000, 3D000 and 57P03 for its 60 s | stage 1.5 (compose), stage 1.2 (`src/main.ts` retry) | unit test: 28P01 twice, then success → boot continues; the smoke test on a fresh volume | retry connection errors only (unit test red); socket `pg_isready` (`isready-probe`: ready on the socket while TCP has no response) | §2 table; E39; §5.8 edge cases; §5.11 deployment shape, break round |
| N5 | Medium | `restart: unless-stopped` on `caddy`, `console` and `postgres` | stage 1.5, `console/deploy/compose.yml` | smoke: `docker compose config` shows the policy on all three; `kill -s SIGKILL console` → healthy again within 60 s | remove `restart` from `console` (the SIGKILL step red) | E39; §5.11 done-when 6, deployment shape, break round |
| N6 | Low | `project_keys.rejected_total`, raised in the same transaction only by rows returned `inserted = true` (`RETURNING (xmax = 0)`); retention never lowers it | stage 1.3 (column in 0001), stage 1.4 (writer) | the same item posted 3 times → total 1; after retention deletes the row → still 1 | total += batch rejected count → 4; total += `rowCount` → 3 (`rej-dedupe-probe`) | §2 table; E34; §5.9 migration 0001; §5.10 done-when 6, break round |
| N7 | Low | auth bodies capped: email 3–320, password 12–1,024, name 1–200, tokens ≤ 128 → 400 `INVALID_REQUEST`; `/api/auth/*` `bodyLimit` 16 KiB → 413 | stage 1.3, auth body schemas | a 321-character email → 400 and no row; a 1,025-character password → 400 with 0 Argon2 runs; a 2 MB body → 413 | drop the email cap (500 instead of 400); drop the password cap (hash spy counts 1) | E41; §5.9 done-when 9, break round |
| N8 | Low | Dependabot `ignore` of `version-update:semver-major` for `postgres` and `node` | stage 1.5, `.github/dependabot.yml` | `dependabot.test.ts` asserts both rules | drop the rules (test red) | E36; §5.11 done-when 9, break round |

Superseded wording removed in r3: "on any tick when the newest good dump", "on any tick when the last good restore check", "the count of those rows (kept 30 days)", "`pg_isready -U steward_console -d steward`" without `-h`, "(pg parses it; tested once more in 1.5 for pg_dump)", "a URL with `@` and `&` in the password succeeds" (each grepped: 0 hits above `## Review`).

## Drafting notes (author's own)

- Negative claims checked before writing: no `console/`, `src/console/`, `contracts/` (`ls`); no Postgres service and no `engines` (`check.yml`, `package.json`); no linter config in the repo (`ls -a`, `git grep oxlint|eslint`); root `check` covers the root package only; the Prometheus and email exclusions are the design's own words (`§Operations`, `§Pre-mortem`).
- Scratch-only actions: `pnpm install --frozen-lockfile` in this worktree (locked deps only); `npm pack` of `@embedded-postgres/darwin-arm64@17.12.0-beta.19` and `@fastify/cookie@11.1.5`, and the Node 24.24.0 tarball, into `~/.hermes/cache/scratch/console-plan/`; the throwaway Postgres cluster was stopped and deleted.
- r2 scratch-only actions: Node 24.16.0 tarball (sha256 in `FACTS.md`); `npm pack @fastify/cookie@11.1.6`; `gh api` reads of the Dependabot options reference; a second throwaway Postgres 17.12 cluster with scram-sha-256 (stopped and deleted); a scratch copy of the repo manifests installed with `pnpm@10.34.10 --ignore-scripts` (deleted). Two dump files in `/tmp` left by the review's replay of these prototypes were removed.
- r3 scratch-only actions: a third throwaway Postgres 17.12 cluster (scram-sha-256) plus a socket-only one for the readiness probe, both stopped and deleted; no package installed anywhere.
- r2 negative claims checked: no update bot (`find .github -type f`, `git grep -i 'dependabot|renovate'`); the design's privacy list has no sign-in records (`design §Privacy`, read in full); `project_keys` is the only table with a rejected counter in r1 (plan text).

## Revision history

- r1 (2026-12-17): draft — arc for G1–G8 and every SDK change; phase 1 in five stages; prototypes for Argon2id, the ingest write path on Postgres 17, the exporter status-code table, and the backup/restore check, each with its mutations.
- r2 (2026-12-17): revised after review r1 (`reviews/20261216T045901Z-butler-console-v1-plan-review.md`): R1–R19 each mapped to a contract, a work item and a check ("Response to review r1"); new rows E31–E39 and F10–F11; `login_events` and `ingest_rejections` tables; `audit_log.ip` and `project_keys.rejected_items` removed; Owner OK column; six new probes and a re-run of the exporter cases archived. Status: r2 — ready for re-review.
- r3 (2026-12-17): revised after the r2 re-review (N1–N8; "Response to r2 re-review"): hash-keyed items de-duplicated and sorted; catch-up throttled by the last attempt; hex passwords, `psql -v` and the `DATABASE_URL` rule (E40); TCP `pg_isready` and auth-error boot retry; `restart: unless-stopped`; `project_keys.rejected_total`; auth body caps (E41); Dependabot major-version ignores. Six new probes archived (`rej-dedupe`, `schedule`, `role-init`, `db-url`, `isready`, `pgcodes`). Status: r3 — ready for diff check.
- r3 approved (2026-12-17): owner "yes" to the plan and the §6 phase-1 dependencies (C12). No content change except the status, the §6 Owner OK column and C12; P1/P2 from the r3 diff check assigned to stages 1.5 and 1.2.
