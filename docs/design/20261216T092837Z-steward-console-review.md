# Grounded review: Steward Console design

- Design reviewed: `docs/design/20261216T092837Z-steward-console.md` (working-tree copy, 461 lines, 2026-12-16)
- Repo: `steward` @ `c2c5f68` (design doc and brainstorm edits uncommitted, read as they are); sibling `lionidas-web` @ `d2019e33`
- Reviewer: fresh subagent, 2026-12-16. Only this file was written in the repos. Spikes ran in `~/.hermes/cache/scratch/console-review/` (pruned after 24 h idle; the Postgres spike script is copied into the Appendix so it survives).
- Postgres spike note: Docker Desktop's daemon was not running, so the spike used a throwaway PostgreSQL **17.7** cluster from Homebrew's `postgresql@17` (initdb into scratch, `127.0.0.1` on a random port, stopped and deleted afterwards). Same major version as the design.

## Verdict counts

**33 claims: 23 verified · 6 refuted · 4 unverifiable.**

Refuted:
1. **C3b** Approvals do not "plug in without changing the loop": a 30-minute `beforeToolCall` wait outlives the loop's default 10-minute wall (`loop.ts:56`), so the run fails with `BUDGET_EXCEEDED` (`budget-wall`) at the next hop. The hook gets no abort signal, so a user's Stop is ignored while it waits. Tools run by the claude-cli harness never reach `beforeToolCall`.
2. **C5b** "The late start fills only what is missing, as the SQLite sink does today" is wrong. The SQLite sink's start is `INSERT OR IGNORE` (`sqlite.ts:137`), so a late start fills nothing. The design also says start = `ON CONFLICT DO NOTHING` on the same line, which contradicts it. This is harmless in practice, because the end event carries every start field (shown by the spike).
3. **C12b** "Month-to-date usage ≤ ~25K rows per project" is the typical-run figure with all traffic in one project (100 × 8 × 31). With the design's own long runs it is about 93K. The impact is low.
4. **C23** "Docker Compose: Console + Postgres 17 + Caddy = lionidas-web's shape" is wrong. lionidas-web's Compose deliberately leaves Postgres out (`deploy/compose.server.yml:1`: "PostgreSQL is NOT here (separate server)").
5. **C24** "The budget guard answers `deny` with `BUDGET_EXCEEDED`" is wrong. Any interceptor deny becomes `LoopError` `HOOK_DENIED` and span `errorCode: 'HOOK_DENIED'` (`loop.ts:222-223`). `BUDGET_EXCEEDED` can only appear inside the free-text reason.
6. **C25** "maxQueue 10,000 ≈ half a day of the owner's average volume" holds only at the top of the range. 10,000 events = 0.56–2.2 days of the whole install's 4,600–17,800 events/day, and longer per app. The claim is conservative and low impact.

## Claims

| ID | Verdict | Evidence | Note |
|---|---|---|---|
| C1 | verified | `src/telemetry/events.ts:1-5` (no text/args/results), `:9` (`TELEMETRY_SCHEMA_VERSION = 1`), `:13-28` (v, ts, projectId, traceId, spanId, parentSpanId?, runId, sessionId?, agent?), `:44-52` (run/model/tool/workflow start+end) | `parentSpanId`, `sessionId` and `agent` are optional. `decisions[].reason` (`:40`, carried on `model.end`/`tool.end`) is free text written by interceptors, so "never content" depends on what interceptors put in reasons (e.g. an approver's deny reason). |
| C2 | verified | `events.ts:37-38` `Cost { usd: number \| null; priced: boolean }` with the comment "usd: null + priced: false when no price is known — never 0"; `:48` `model.end … cost?: Cost` | `cost` and `usage` are optional on `model.end` (absent when the call failed). |
| C3a | verified | `src/telemetry/hooks.ts:26` `Decision = allow \| deny{reason} \| modify{value}`; `:29-32` values: messages+tools, assistant message, tool+args, tool+args+result; `:34-45` the four hooks, `MaybePromise` (async allowed); `:129` awaited | The seam exists and can deny before a model call (`loop.ts:220-224`). Interceptors fail closed: a throw, an unknown action or a bad `modify` = deny (`hooks.ts:4-5`, `:129-156`). |
| C3b | **refuted** | `intercept()` awaits each hook with no timeout and no signal (`hooks.ts:129`). `HookCtx` has no `AbortSignal` (`hooks.ts:15-24`). The wall is checked only at the top of each hop: `remainingMs = wallAt - now; if (remainingMs <= 0) throw wallError()` (`loop.ts:327-330`). `DEFAULT_BUDGET.wallMs = 10 * 60_000` (`loop.ts:56`; same default in `orchestrate/supervisor.ts:50,62`). Tools get `deadlineAt: workAt` (`loop.ts:266`), which has already passed after a long wait. Harness tools of the claude-cli provider are reported through `onTool` (`loop.ts:355-369`) and never go through `runTool`/`beforeToolCall` (`loop.ts:244-275`). | A 30-minute approval completes, but the run then dies with `BUDGET_EXCEEDED`/`budget-wall` unless every app raises `wallMs` above 30 min (fan-out children only get the remaining wall). While it waits, the caller's Stop (`deps.signal`) is not seen, so the run cannot be cancelled. With the claude-cli provider, approvals and content capture miss the harness tools (Read/Edit/MCP). If the Console is unreachable during the wait, the hook's throw becomes a deny (fail closed), which the design never states. |
| C4 | verified | `hooks.ts:48` (doc comment), `hooks.ts:66` `PROJECT_ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/`, enforced at `:70-71` | The real constant is at `:66`, not `:48-49`. |
| C5a | verified | `src/telemetry/sinks/sqlite.ts:61-103` schema (`steward_spans`, `steward_usage` + indexes), reads `traces()` `:181`, `trace()` `:205`, `usage()` by day/model/agent `:226`. End before start: the end upsert inserts the full row with `started_at = ts − ms` (`:139-142`, `:162`). | The SQLite keys are `span_id` alone, not `(project_id, span_id)`, so the Console's key is new. The SQLite usage write is `INSERT OR REPLACE` (`:143`), not DO NOTHING. |
| C5b | **refuted** | Start is `INSERT OR IGNORE` (`sqlite.ts:137`). A late start changes nothing. Postgres spike: writing a run's end events, then its start events: "late starts after ends change nothing: true". | The design's line 148 says both "start → ON CONFLICT DO NOTHING" and "the late start fills only what is missing". Only the first is what the code (and the spike) does. Harmless, because end events carry every start field. In reversed order, 1 of 1,150 rows got a `started_at` 1 ms different, and attrs and status were identical. |
| C6 | verified | `sinks/otlp.ts:125` batchSize 64, `:126` `maxQueue ?? 2048`, `:127` `timeoutMs ?? 5_000`, `:141` `AbortSignal.timeout`, `:146-148` catch → `st.failed += batch.length` (no retry, batch gone), `:167` `queue.shift(); st.dropped += 1` (drop oldest) | Failed batches are counted in `failed`, not `dropped`. Default flush 2 s (`:159`). |
| C7 | verified | `src/eval.ts:1-9` ("fixture-driven metrics that run in CI and CAN FAIL"; mock provider by default). No `trace` reference in `eval.ts` (grep). CI runs `pnpm check` = tsc + vitest (`.github/workflows/check.yml:21`, `package.json` scripts) including `test/eval.test.ts`. | |
| C8 | verified | `pnpm-workspace.yaml` packages `.` and `demo/ui`. Node 24.12: `README.md:197` "Node ≥ 24.12", CI `node-version: 24.12.0` (`check.yml:18`), local `node --version` = v24.12.0. `package.json`: `fastify ^5.0.0` (devDependency), `pg ^8.23.0`, `zod ^4.6.5`, `src/memory/postgres.ts` exists. | `package.json` has no `engines` field, so the Node floor is documented, not enforced. Steward already depends on `@fastify/static ^10.1.5`; the design picks 11.0.0 (a major bump for the repo). |
| C9 | verified | lionidas-web: `server/src/db/open.ts:1` `import pg`. Postgres off-host and 17: `deploy/compose.server.yml:1` + `PG_MAJOR: ${PG_MAJOR:-17}`. `db/migrate.ts:45-46` `db.tx` + `SELECT pg_advisory_xact_lock(...)` held for the whole run, each migration in a nested `db.tx` (`:66-69`). `accounts/hashing.ts:10` `scryptSync(plain, salt, 64)` (no options = Node defaults N=16384, r=8, p=1). `accounts/sessions.ts:6` 7-day TTL, `:37-39` sliding, `:61` `HttpOnly; SameSite=Lax; …${secure ? '; Secure' : ''}`. Claim token: `accounts/setup.ts:7-10`, `main.ts:25`. Audit single writer: `accounts/audit.ts:5-7`. Backup: `db/backup.ts:73-74` (custom format, newest `BACKUP_KEEP`), `:91` `--format=custom`. `deploy/Caddyfile` exists. Accounts: `wc -l` = 674 lines in 8 files incl. `rate-limit.ts`. | Citation offsets: the claim token is at `setup.ts:7-10`, not `:1-3` (imports). `Secure` is conditional on a flag, not always set. lionidas-web hashes with `scryptSync` (blocks the event loop); the design's async `crypto.scrypt` is a change, not "lionidas-web's pattern". |
| C10 | verified | `docs/plans/2026-11-02-async-tree-cache-and-postgres.md:142` (§B.1): "`better-sqlite3` sinkron: transaksi besar (mis. upsert ribuan case di `sync.ts`) membekukan seluruh server". `docs/plans/2026-11-04-sqlite-to-postgres-migration.md:16` (§1): "55–75 hari kerja satu orang". | Context the design leaves out: the freeze came from upserting thousands of rows in one sync transaction, and the 55–75 days cover a large existing codebase (464 route call sites, 75 test files / 922 DB calls). Neither number transfers directly to a new Console at ~0.2 events/s. They support the choice; they do not measure it. |
| C11 | verified (reproduced) | `node --import tsx …/size-spike.ts 2000 8` → `{"spans":46000,"usage":16000,"spansPerRun":23,"dbBytes":21618688,"bytesPerRun":10809}`; `500 30` → `{"spans":44500,"usage":15000,"spansPerRun":89,"bytesPerRun":41992}`. Byte-identical to `size-spike.out.txt`; MANIFEST hashes match. Extra run at the default hop cap: `2000 12` → 35 spans, 16,421 B/run. | Whether this is "typical" cannot be verified: the scenario (8 model calls, 2 tools per hop, no errors, no interceptor `decisions`, no workflows or fan-out) is the author's choice, not measured from a real Steward app. The 30-call "long run" exceeds `DEFAULT_BUDGET.maxHops = 12` (`loop.ts:56`), so it only happens with a raised cap. The spike measures SQLite with content off. |
| C12a | verified | Arithmetic: 23 spans × 2 events × 100 = 4,600/day; 89 × 2 × 100 = 17,800/day; 10,809 B × 100 × 365 = 0.39 GB; 41,992 × 36,500 = 1.53 GB; 100 × 8 × 365 = 292,000 usage rows; 10 runs/day × 365 = 3,650 runs/project; 23 × 3,650 = 83,950 and 89 × 3,650 = 324,850 spans; 17,800 / 86,400 = 0.21 events/s. | The usage rows use typical runs only. With long runs it is ~1.1M/year, still small. The per-project figures assume traffic is split evenly across 10 projects. |
| C12b | **refuted** (as an upper bound) | 100 × 8 × 31 = 24,800 needs all traffic in one project at 8 calls. With long runs, 100 × 30 × 31 = 93,000; split evenly, it is 2,480–9,300. | "At most ~25K" is not an upper bound. Even 93K rows is a trivial indexed sum. |
| C13 | verified | `npm view <name> version` (2026-12-16): pg 8.23.1, fastify 5.12.10, @fastify/cookie 11.1.5, @fastify/static 11.0.0, zod 4.6.7, vue 3.5.47, vue-router 5.7.1, @tanstack/vue-query 5.108.7, @tanstack/vue-table 9.3.1, reka-ui 2.12.0, shadcn-vue 2.9.0, tailwindcss 4.3.5, @lucide/vue 1.93.0, @playwright/test 1.66.0, @axe-core/playwright 4.14.1. All 15 match. Fastify 5 support: `npm pack` tarballs: `@fastify/cookie@11.1.5` `index.js:219` `fastify: '5.x'`, README "`>=10.x` → `^5.x`"; `@fastify/static@11.0.0` `index.js:1107` `fastify: '5.x'`, README "`>=8.x` → `^5.x`". | Not in the table but implied: an OTLP protobuf decoder (G8 accepts protobuf), a charts library ("confirmed in the UI step"), Vite, Vitest. |
| C14 | verified | OWASP Password Storage Cheat Sheet (GitHub `OWASP/CheatSheetSeries` master, last commit 2026-12-15) line 12: "If Argon2id is not available, use scrypt with a minimum CPU/memory cost parameter of (2^17), a minimum block size of 8 (1024 bytes), and a parallelization parameter of 1"; lines 126-130 give the equivalent settings. Node 24.12 spike (`scrypt.mjs`): `scryptSync(…, {N:2**17, r:8, p:1})` with the default maxmem → `ERR_CRYPTO_INVALID_SCRYPT_PARAMS … memory limit exceeded`; with `maxmem: 256 MiB` → OK, 164 ms. Node defaults (N=2^14) → 19 ms. | **maxmem must be raised** (needs 128 × N × r = 128 MiB, default maxmem is 32 MiB). The design does not say this. Each login then holds 128 MiB; libuv's 4 threads → up to 512 MiB under a login burst. OWASP prefers **Argon2id**, and Node 24.12 ships `crypto.argon2` (added v24.7.0, Stability 1.2 release candidate; `argon2Sync('argon2id', …)` ran here in 26 ms). The brainstorm's accepted C4 text said "password hashing (Argon2id)". The design switches to scrypt without saying so. |
| C15 | verified | `fastify@5.12.10` tarball: `package.json:215` depends on `pino`; `docs/Reference/Logging.md:12-14` "uses pino as its logger"; `docs/Reference/Routes.md:114-117` route option `bodyLimit` (default 1,048,576 = 1 MiB). | Logging is **disabled by default** (`Logging.md:5-6`), so the server must pass `logger: true`. "1 MB" is already Fastify's global default. `requestTimeout`, `connectionTimeout` and `handlerTimeout` default to 0 (no limit) (`Server.md:142-240`). |
| C16 | verified (spike) | Postgres 17.7, design schema, real Steward events (50 runs, batches of 200, one transaction per batch): normal order → 1,150 spans / 400 usage, hash `3ce714…`. Every batch twice, then the whole stream again → same counts, same hash. Fully reversed stream (every end before its start) → same counts and hash (`started_at` excluded from the hash; 1 row differs by 1 ms). Late starts after ends → no change. The same events under another project id leave the original project's rows unchanged. | **Pitfall found:** a *multi-row* `INSERT … ON CONFLICT DO UPDATE` holding the same key twice fails with `21000 ON CONFLICT DO UPDATE command cannot affect row a second time`. If the builder batches end upserts into one statement, a batch with a duplicated end event becomes a permanent 5xx, the exporter retries it forever, and the queue is blocked. One statement per event, or dedupe per batch, avoids this. |
| C17 | verified (measured) | Same spike, `VACUUM ANALYZE`, `pg_total_relation_size(spans)+…(usage)`: 2,000 runs × 8 hops → **17,818 B/run** (vs SQLite 10,809 = 1.65×); 500 × 30 → **70,631 B/run** (vs 41,992 = 1.68×). | Under 2× for this schema (text ids, `jsonb` attrs, three span indexes, one usage index). WAL and dead tuples from later updates are not included. Revised growth: ~0.65–2.6 GB/year of run details before content and backups. |
| C18 | verified (quotes), with deviations | Brainstorm console-v1: C3 `:31`, C4 `:39` ("B"), C5 `:33`, C6 `:34`, C7 `:35`, C8 `:36` ("Perhaps around 10", "100", "6 vCPU Cores and 12GB RAM", "use those defaults"), C10 `:37` ("OK just change DB to Postgre then"), server deployment `:24`. Parent: D7 `:22` ("our own console"), D8 `:21`, D9 `:20`. All Ledger quotes match. | (1) The C4 text the user accepted says **member = "views everything"** and **Argon2id**. The design's Proposed role split gives members write actions (approvals, aliases), and the stack uses scrypt; neither row flags the change from C4. (2) C5 marks "turned on per project" as a "(default proposal)", but the Ledger shows the whole content row as Confirmed. |
| C19 | verified (docs) | Caddy docs `caddyfile/directives/reverse_proxy.md:441-442` (caddyserver/website master): `flush_interval` "is ignored and responses are flushed immediately … if `Content-Type: text/event-stream`". Caddy source `reverseproxy/streaming.go:428-440` (same rule); `encode/encode.go:310-336` writes SSE headers at once and flushes the encoder (#6293). Latest release v2.11.9. | Not spiked (no Caddy image here). The design does not pin a Caddy version. Long-poll (25 s) and SSE also rely on Caddy having no default response timeout (none is set by default; lionidas-web sets `read_timeout 0`/`write_timeout 0`). |
| C20 | verified, with a gap | OWASP CSRF Cheat Sheet (master): "Fetch Metadata headers" `:118-143`, policy `:146-207`; "Disallowing simple requests" `:234-243` (reject `text/plain`/form content types). | OWASP `:122`: "a fallback to standard origin verification headers **is a mandatory requirement** for any Fetch Metadata implementation", and absent headers should be treated as unknown and blocked or origin-checked (`:205-207`). The design does not mention the `Origin` fallback. Its "(or none)" also allows `Sec-Fetch-Site: none`, which OWASP allows only "for user-driven top-level navigations" (`:203`), not for state-changing JSON requests. |
| C21 | verified | `standard-webhooks/standard-webhooks` `spec/standard-webhooks.md` (main, last commit 2026-12-04): `:176` "Signature scheme `HMAC-SHA256`" (ed25519 as the asymmetric option), `:202-205` `base64(HMAC-SHA256(key=secret, msg="msg_id.timestamp.payload"))`, headers `webhook-id`/`webhook-timestamp`/`webhook-signature` `:254-256`, secret 24–64 bytes `:178`. | The data model has no table or column for the webhook URL, its signing secret, or delivery results (the failure table says "delivery result stored"). |
| C22 | verified | `open-telemetry/opentelemetry-proto` `docs/specification.md` (release v1.12.0): binary protobuf (`application/x-protobuf`) `:439-445` and JSON protobuf (`application/json`) `:447-489`; "default URL path … is `/v1/traces`" `:500`. GenAI: the conventions moved to `open-telemetry/semantic-conventions-genai` (release v0.1.0, 2026-11-21); `docs/registry/attributes/gen-ai.md:89-90` `gen_ai.usage.input_tokens`, `gen_ai.usage.output_tokens`, plus `:84-85` `gen_ai.usage.cache_read.input_tokens` / `cache_write.input_tokens`; all marked **Development**. | Steward's own `otel-names.ts:1-5` says the same (Development, renamed in v0.1.0). The receiver will see older names from older instrumentations. The design's path `/v1/otlp/traces` is not the OTLP default; standard SDKs append `/v1/traces` to `OTEL_EXPORTER_OTLP_ENDPOINT`, and Steward's own exporter does too (`otlp.ts:129`). |
| C23 | **refuted** | lionidas-web `deploy/compose.server.yml:1` "VM-1: server + web/proxy. PostgreSQL is NOT here (separate server, LIONIDAS_DATABASE_URL in server.env)"; the web app is a separate `web` container with Caddy serving static files (`Caddyfile` `handle { root * /srv/web … file_server }`). | The design puts Postgres in the same Compose and serves the UI from Fastify (`@fastify/static`). Both differ from lionidas-web, so "lionidas-web's shape" (Stack table, Deploy row) is not evidence for them. |
| C24 | **refuted** | `loop.ts:221-223`: any `beforeModelCall` deny → `end('denied', { errorCode: 'HOOK_DENIED' })` and `LoopError(…, 'HOOK_DENIED', …, 'hook-denied')`. `Decision` deny carries only `reason: string` (`hooks.ts:26`). | Budget stops will look like any other hook denial in spans and errors, unless the loop gains a code or the Console parses reasons. |
| C25 | **refuted** | 10,000 / 17,800 = 0.56 day; 10,000 / 4,600 = 2.2 days, for the **whole install**. One app's queue holds only its own events. | Understates the buffer (safe direction). |
| C26 | unverifiable | Not checked this session (the design itself marks it unverified). | SHA-256 for a 32-byte random key. |
| C27 | unverifiable | Not checked this session. | Langfuse/Phoenix shapes (Context, peers). |
| C28 | unverifiable | No measurement and no source. | "Content 50–500 KB per run". The design labels it rough. It drives the content GB figures. |
| C29 | verified | lionidas-web `db/migrate.ts:26-27` ("Held for the whole run so two servers booting together apply each migration once"), `:45-46`. | The lock is per outer transaction (whole run), with each migration in a nested transaction. |
| C30 | unverifiable | No load test. | "A Fastify + Postgres path that handles hundreds per second". The load is ~0.2 events/s, so it does not matter for the decision. |

## 1. Components with no requirement behind them (trace gaps)

- **E12 `steward serve` + `POST /v1/serve/authorize` + the `serve` key scope.** G8 is confirmed (C6), but the Trace has no row, and the endpoint's contract is undefined ("its own design comes when it is built"). Whose keys does it check, and which budget?
- **E13 alert webhook receiver + Standard Webhooks signing + `budget_alerts`.** G4 says "alerts", but no Trace row, and sending a webhook (rather than only showing a banner) is the agent's choice.
- **E7 web app**, approvals (G5), agent versions (G6) and evals (G7) tables have no Trace rows. Only E4 cites G3–G7.
- **`unknown_events` table** has no Trace row.
- **Invites (24 h links), admin-reset CLI, "sign out everyone", password ≥ 12 chars, the System page metrics (ingest rate, p95, pool saturation), and the automatic pre-migration dump** are agent proposals with no Trace row.
- **E9 backup + weekly restore check** is traced to "agent proposal (Ledger)". Q5's numbers are Proposed, not Confirmed, so the source is weak per the skill's own rule.
- **The role split** giving members write powers (approvals, aliases) is Proposed and contradicts the accepted C4 text ("member (views everything)").

## 2. Failure, security, operations and cost rows that are missing or thin

Failure:
- **Oversized batch → poison drop.** Content items are up to 64 KB, the exporter sends 200 events per batch, and the body limit is 1 MB. A batch carrying content gets 413, which the exporter treats as poison ("4xx other than 408/429"). The whole batch, telemetry included, is dropped. There is no row for this, and it breaks Q1's "0 lost".
- **401/403 on ingest** (revoked or rotated key, wrong URL) is also treated as "poison", so events are dropped instead of kept. There is no row for this.
- **Duplicate key in one multi-row upsert** → error 21000 → permanent 5xx → endless retry and a blocked queue (spike C16). There is no row for this.
- **Per-item rejection inside one transaction.** A database error on one item aborts the whole Postgres transaction unless savepoints are used. The design does not say how "the rest of the batch is stored".
- **Approval wait vs the loop wall and Stop** (C3b). There is also no row for the Console being unreachable during a wait (the throw becomes a deny) or the app restarting mid-wait.
- **Long-polls (25 s) and SSE holding resources.** Does a waiting handler hold a pool connection (pool wait 2 s → 503)? There is no connection or subscriber limit.
- **Clock skew.** `started_at` and `usage.created_at` come from app clocks (`ts`), so budgets per UTC month, retention and the "abandoned after 24 h" rule all run on app time. There is no row for this.
- **Existing sinks receiving new content events.** `SqliteTelemetrySink.write` treats any non-`.start` type as an end (`sqlite.ts:157-172`), so it will fail and count it. The OTLP exporter ignores it. Not mentioned.
- **Caddy or certificate renewal failure** and **Docker log growth**: no rows.

Security:
- The `Origin` fallback for a missing `Sec-Fetch-Site` (OWASP calls it mandatory), and accepting `none` on state-changing requests (C20).
- How invite and reset tokens are stored (hashed?) and when reset links expire. Only the invite expiry (24 h) is given.
- Where the webhook signing secret is stored, how it is rotated, and whether delivery results are kept. There is no table for any of these.
- `/login` as a DoS lever: each scrypt at OWASP cost holds 128 MiB and ~160 ms of a threadpool slot. The login rate-limit numbers are not given.
- OTLP ingress: protobuf parsing and gzip `Content-Encoding`. Does the 1 MB limit apply before or after decompression? There is no STRIDE row for E11 or for the `serve` scope (E12).
- Session cookie hardening beyond lionidas-web's (e.g. a `__Host-` prefix) is not addressed. Secure is conditional in lionidas-web (C9).

Operations and cost:
- The secrets count ("1 secret, the Postgres password") leaves out webhook signing secrets and the claim token.
- The `pg_dump`/`pg_restore` client inside the Console image must be at least the server's major version (17). The restore check needs permission to create a scratch database. Neither is stated.
- The disk gauge "at 80%" needs volume stats from inside the container. How is it read?
- Growth uses SQLite bytes. Measured Postgres bytes are ~1.65× (C17), which gives 0.65–2.6 GB/year of run details. Content volume (C28) is not measured.
- The "Footprint: a few hundred MB RAM" is an estimate with no measurement planned in any acceptance check.

## 3. Acceptance checks with no method, threshold or executor

- **A1** tests a **60 s** outage. Q1's scenario is **1 h**, so Q1 is not checked as written.
- **A2**'s executor is "run on the server before go-live": no named person, no repeat trigger, not in CI. It also carries Q1's ack threshold, but the exporter's default batch is 200, not the 1,000 events measured.
- **A5**'s threshold "restore ≤ 1 h at one year of data" cannot be met by the CI test (no year of data). The production job compares row counts, and nothing says it records the restore duration.
- **DC7** ("job health check"), **DC8** ("test with a scripted spend") and **DC9** ("—") give confirmations that are not in the A-table and have no threshold or executor.
- **DC6** cites A6 as its confirmation, but A6 checks storage of fixtures, not redaction. No check asserts that secrets are redacted (G3).
- There are no checks for G5 approvals (pause, decide, resume, 30-min expiry), G6 alias resolution, G7 eval gate exit codes, G8 OTLP mapping and pricing, the T8 SSRF guard, budget-alert de-duplication, or the retention job deleting on time.

## 4. Prose vs model tables (E1–E13, R1–R13, view plan)

- **Trust zones disagree.** Security lists four zones (internet, server edge, server internal, backup) and puts "apps on other hosts" in *internet*. The Elements table uses an **"app host"** zone (E2, E3, E4, E11, E12) that Security never defines. V2 uses "app host / server / backup".
- **V6 shows a `budgets` table** that does not exist in the Data model (limits are columns on `projects`; the only budget table is `budget_alerts`).
- **Element Req IDs.** E13 (webhook receiver) is tagged Q3 but serves G4. E11 and E12 are tagged Q3 only but exist for G8. No element cites a G-ID, while the Trace table does.
- **The ingest write rule contradicts itself** (start = DO NOTHING vs "late start fills what is missing"; C5b).
- **Q3/A3 allow-list vs prose.** Only "login, health, readiness and setup" may answer without credentials. But invite links and admin-reset links must open unauthenticated to set a password, and the SPA's static assets must load before login. As written, A3 would fail, or those flows can't work.
- **E7** is "container … served by E6" in zone *internet*. V2 "Containers" includes E4 and E9, which are components, and leaves out E3.
- **V5 (threat model)** leaves out E7, where T10 (stored XSS) lives, and E2.
- **The Data model vs G2 reads.** `usage` has no `trace_id`/`run_id`/`agent_id` columns, and the index list has no `usage(project_id, trace_id)`. Yet the runs list shows per-run cost and G2 needs cost by agent. Spans (which hold agent) expire after 1 year while usage is kept forever. The SQLite store carries these columns and the index (`sqlite.ts:82-102`).
- **API path vs OTLP convention.** The Relations table says R11 is "OTLP/HTTP", but the route `/v1/otlp/traces` does not match the `/v1/traces` suffix that OTLP SDKs append (C22).
- **Context and the Stack table** call Compose with Postgres "lionidas-web's shape" (C23).

## 5. Questions a builder would be blocked by

1. Approvals: must apps raise `wallMs` above 30 min, or should the expiry be shorter than the wall? How does a user's Stop reach a hook that is waiting (no signal in `HookCtx`)? Are claude-cli harness tools out of scope for approvals and content capture?
2. Is 401/403/413 from ingest a poison batch (dropped) or retryable? Should the exporter split batches by bytes so content cannot exceed 1 MB?
3. Is "per-item rejection, rest stored" done with savepoints, by validating before writing, or by one statement per event? Are multi-row upserts allowed (C16 pitfall)?
4. Content events: what is the event type name and shape? Who assigns `seq` in `content (project_id, span_id, seq)` so that a replay does not duplicate? Is the 64 KB cap applied in the SDK (before sending) or only in the Console?
5. Which columns does `usage` carry (trace, run, session, agent, provider, model_id)? Which indexes back the per-run cost on the runs list?
6. Are timestamps app time (`ts`) or Console receive time for budgets, retention and "abandoned" runs?
7. How does the runs list find root spans efficiently (a partial index on `parent_span_id IS NULL`, or a `runs` view)? The listed index is on all spans.
8. Should the budget stop have its own error code (the loop only knows `HOOK_DENIED`)?
9. Password hashing: scrypt with `maxmem` raised (N=2^17 needs 128 MiB), or Node's built-in Argon2id (OWASP's first choice, and what C4 named)?
10. CSRF: what happens when `Sec-Fetch-Site` is absent (an `Origin` check?), and is `none` really accepted on POSTs?
11. Which routes are unauthenticated besides login, health, readiness and setup: invite acceptance, reset link, static assets?
12. Where are the webhook URL, signing secret and delivery results stored? Is there one webhook per project or per install?
13. `steward serve`: whose keys does `/v1/serve/authorize` check, which budget does it apply, and what does it return?
14. OTLP receiver: which path will standard SDKs be told to use? Which protobuf library? Which GenAI attribute versions are accepted? Is the body limit checked before or after gzip?
15. Does Postgres run in the same Compose as the Console (unlike lionidas-web)? Which `pg_dump` version ships in the Console image?
16. Does a waiting long-poll or SSE handler hold a pool connection? What are the pool size and subscriber limits?
17. Where does "running now" stop being live: is the SSE publish per run, per span or per batch, and does the SSE client re-sync after a reconnect?
18. Who runs A2, and when is it re-run? How is the "restore ≤ 1 h" duration recorded?
19. The role split: do members decide approvals and move aliases (Proposed), or only view (C4 as accepted)?
20. Fail open or fail closed for the hard budget (the open owner decision): the guard's code depends on it.

## Appendix: Postgres spike

Output (`pg-spike.out.txt`, sha256 `49e80620bf2f15f4699fac373054d2e49e6459c7403afa10ee38137c2541fc8e`):

```
normal order         {"spans":1150,"usage":400,"hash":"3ce71490c2ec3170ac34d0c9aa725fc2"}
every batch x2 + full replay {"spans":1150,"usage":400,"hash":"3ce71490c2ec3170ac34d0c9aa725fc2","sameAsNormal":true}
reverse order (every end before its start) {"spans":1150,"usage":400,"sameAsNormal":true,"rows":1150}
reverse vs normal per-row {"differing":1,"max_ms":1,"attrs_differ":0,"status_differ":0}
late starts after ends change nothing: true
cross-project: original project rows unchanged: true p_other rows: 101
multi-row upsert with a duplicate key: ERROR 21000 ON CONFLICT DO UPDATE command cannot affect row a second time
{"runs":2000,"hops":8,"spans":46000,"usage":16000,"spansBytes":31825920,"spansHeap":27500544,"spansIdx":4284416,"usageBytes":3809280,"tablesPlusIndexesPerRun":17818}
{"runs":500,"hops":30,"spans":44500,"usage":15000,"spansBytes":31809536,"spansHeap":27762688,"spansIdx":4005888,"usageBytes":3506176,"tablesPlusIndexesPerRun":70631}
```

scrypt check (`scrypt.mjs`, Node v24.12.0):

```
default maxmem: FAIL ERR_CRYPTO_INVALID_SCRYPT_PARAMS Invalid scrypt params: error:030000AC:digital envelope routines::memory limit exceeded
maxmem 256MiB: OK 164 ms
node default params (N=16384,r=8,p=1): 19 ms
```

Script (`pg-spike.mts`, sha256 `34f90a53a3b21dc11d2dbaf73f5c0bc1afa73ee37d935bb955090e32c20e05fa`; run from the steward root with `node --import tsx pg-spike.mts <port>` against an empty PostgreSQL 17 with the `dblink` extension available):

```ts
// Review spike: the design's Postgres write rules (start = ON CONFLICT DO NOTHING, end = upsert,
// usage = ON CONFLICT DO NOTHING, keys (project_id, span_id)) fed with real Steward events.
// Checks: replay idempotency, end-before-start, cross-project isolation, duplicate key in one
// multi-row upsert, and bytes per run in Postgres vs the SQLite spike.
// Run from the steward repo root: node --import tsx <this file> <port>
import { createRequire } from 'node:module';
const STEWARD = process.env.STEWARD_REPO ?? process.cwd(); // the Steward checkout
const require = createRequire(STEWARD + '/package.json');
const pg = require('pg');
const { runLoop } = await import(STEWARD + '/src/loop.ts');
const { MockProvider } = await import(STEWARD + '/src/provider/mock.ts');
const { createTelemetry } = await import(STEWARD + '/src/telemetry/hooks.ts');
const { memorySink } = await import(STEWARD + '/src/telemetry/sinks/sqlite.ts');

const PORT = Number(process.argv[2]);
const admin = new pg.Client({ host: '127.0.0.1', port: PORT, user: 'postgres', database: 'postgres' });
await admin.connect();

async function freshDb(name: string) {
  await admin.query(`DROP DATABASE IF EXISTS ${name}`);
  await admin.query(`CREATE DATABASE ${name}`);
  const c = new pg.Client({ host: '127.0.0.1', port: PORT, user: 'postgres', database: name });
  await c.connect();
  await c.query(`
    CREATE TABLE spans(
      project_id text NOT NULL, span_id text NOT NULL, trace_id text NOT NULL, parent_span_id text, run_id text NOT NULL,
      session_id text, agent_id text, agent_version text, kind text NOT NULL, name text NOT NULL, status text NOT NULL,
      error_code text, started_at timestamptz NOT NULL, ended_at timestamptz, attrs jsonb NOT NULL DEFAULT '{}',
      PRIMARY KEY (project_id, span_id));
    CREATE INDEX ON spans (project_id, started_at DESC);
    CREATE INDEX ON spans (project_id, trace_id);
    CREATE INDEX ON spans (project_id, session_id);
    CREATE TABLE usage(
      project_id text NOT NULL, span_id text NOT NULL, trace_id text NOT NULL, run_id text NOT NULL, agent_id text,
      provider text, model_id text, model text NOT NULL, input_tokens int NOT NULL, cache_read_tokens int NOT NULL,
      cache_write_tokens int NOT NULL, output_tokens int NOT NULL, cost_usd numeric, priced boolean NOT NULL,
      created_at timestamptz NOT NULL, PRIMARY KEY (project_id, span_id));
    CREATE INDEX ON usage (project_id, created_at);`);
  return c;
}

const kindOf = (t: string) => (t.startsWith('run.') ? 'run' : t.startsWith('model.') ? 'model' : t.startsWith('tool.') ? 'tool' : 'workflow');
function attrsOf(e: any) {
  const { v, ts, projectId, traceId, spanId, parentSpanId, runId, sessionId, agent, type, name, status, errorCode, ...rest } = e;
  return rest;
}

async function writeBatch(c: any, events: any[], projectOverride?: string) {
  await c.query('BEGIN');
  for (const e0 of events) {
    const e = projectOverride ? { ...e0, projectId: projectOverride } : e0;
    const base = [e.projectId, e.spanId, e.traceId, e.parentSpanId ?? null, e.runId, e.sessionId ?? null, e.agent?.id ?? null, e.agent?.version ?? null, kindOf(e.type), e.name];
    if (e.type.endsWith('.start')) {
      await c.query(`INSERT INTO spans(project_id, span_id, trace_id, parent_span_id, run_id, session_id, agent_id, agent_version, kind, name, status, started_at, attrs)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'open',to_timestamp($11/1000.0),$12) ON CONFLICT DO NOTHING`, [...base, e.ts, JSON.stringify(attrsOf(e))]);
    } else {
      await c.query(`INSERT INTO spans(project_id, span_id, trace_id, parent_span_id, run_id, session_id, agent_id, agent_version, kind, name, status, error_code, started_at, ended_at, attrs)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,to_timestamp($13/1000.0),to_timestamp($14/1000.0),$15)
        ON CONFLICT (project_id, span_id) DO UPDATE SET status = excluded.status, error_code = excluded.error_code, ended_at = excluded.ended_at, name = excluded.name, attrs = excluded.attrs`,
        [...base, e.status, e.errorCode ?? null, e.ts - e.ms, e.ts, JSON.stringify(attrsOf(e))]);
      if (e.type === 'model.end' && e.usage) {
        await c.query(`INSERT INTO usage VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,to_timestamp($15/1000.0)) ON CONFLICT DO NOTHING`,
          [e.projectId, e.spanId, e.traceId, e.runId, e.agent?.id ?? null, e.served?.provider ?? e.served?.kind ?? null, e.served?.modelId ?? null, e.served?.model ?? e.requestedModel,
           e.usage.input, e.usage.cacheRead, e.usage.cacheWrite, e.usage.output, e.cost?.usd ?? null, !!e.cost?.priced, e.ts]);
      }
    }
  }
  await c.query('COMMIT');
}

async function genEvents(runs: number, hops: number) {
  const sink = memorySink();
  const tool = (name: string) => ({ name, description: name, parameters: { type: 'object' }, execute: async () => 'x'.repeat(2000) });
  const tools = [tool('search_files'), tool('read_file')];
  const script = () => [
    ...Array.from({ length: hops - 1 }, (_, h) => ({ kind: 'assistant', content: null,
      toolCalls: [0, 1].map((i) => ({ id: `c${h}_${i}`, type: 'function', function: { name: tools[i]!.name, arguments: '{"q":"abc"}' } })),
      usage: { promptTokens: 3000, completionTokens: 200, cacheReadTokens: 2000 } })),
    { kind: 'assistant', content: 'done', usage: { promptTokens: 3000, completionTokens: 400 } },
  ];
  const PRICES = { 'mock-model': { inputPerMTok: 3, outputPerMTok: 15, cacheReadPerMTok: 0.3 } };
  for (let r = 0; r < runs; r++) {
    await runLoop('s', 'u', { provider: new MockProvider(script() as any), tools, budget: { maxHops: hops + 2 },
      telemetry: createTelemetry({ projectId: `p${r % 10}`, observers: [sink.observe], prices: PRICES }),
      trace: { sessionId: `sess_${r % 50}`, agent: { id: 'writer' } } } as any);
  }
  return sink.events;
}

const batches = (ev: any[], n = 200) => Array.from({ length: Math.ceil(ev.length / n) }, (_, i) => ev.slice(i * n, i * n + n));
const SNAP = `SELECT md5(string_agg(x, '|' ORDER BY x)) FROM (
  SELECT concat_ws(',', project_id, span_id, trace_id, parent_span_id, run_id, session_id, agent_id, kind, name, status, error_code, ended_at, attrs::text) AS x FROM spans
  UNION ALL SELECT concat_ws(',', project_id, span_id, model, input_tokens, output_tokens, cost_usd, priced, created_at) FROM usage) t`;
const counts = async (c: any) => (await c.query('SELECT (SELECT count(*) FROM spans)::int AS spans, (SELECT count(*) FROM usage)::int AS usage')).rows[0];
const snap = async (c: any) => (await c.query(SNAP)).rows[0].md5;

// --- correctness on 50 runs
const ev = await genEvents(50, 8);
const a = await freshDb('spike_a'); for (const b of batches(ev)) await writeBatch(a, b);
const ref = { ...(await counts(a)), hash: await snap(a) };
console.log('normal order        ', JSON.stringify(ref));

const b2 = await freshDb('spike_b'); for (const b of batches(ev)) { await writeBatch(b2, b); await writeBatch(b2, b); }
for (const b of batches(ev)) await writeBatch(b2, b); // whole stream replayed a third time
console.log('every batch x2 + full replay', JSON.stringify({ ...(await counts(b2)), hash: await snap(b2), sameAsNormal: (await snap(b2)) === ref.hash }));

const rev = [...ev].reverse();
const c3 = await freshDb('spike_c'); for (const b of batches(rev)) await writeBatch(c3, b);
const startDiff = (await c3.query(`SELECT count(*)::int AS n FROM spans`)).rows[0];
console.log('reverse order (every end before its start)', JSON.stringify({ ...(await counts(c3)), sameAsNormal: (await snap(c3)) === ref.hash, rows: startDiff.n }));
// started_at differences between normal and reversed
await a.query(`CREATE EXTENSION IF NOT EXISTS dblink`);
const diff = await a.query(`SELECT count(*) FILTER (WHERE abs(extract(epoch FROM (n.started_at - r.started_at))*1000) > 0)::int AS differing,
  max(abs(extract(epoch FROM (n.started_at - r.started_at))*1000))::float AS max_ms,
  count(*) FILTER (WHERE n.attrs <> r.attrs)::int AS attrs_differ, count(*) FILTER (WHERE n.status <> r.status)::int AS status_differ
  FROM spans n JOIN dblink('dbname=spike_c user=postgres port=${PORT} host=127.0.0.1', 'select project_id, span_id, started_at, attrs, status from spans')
  AS r(project_id text, span_id text, started_at timestamptz, attrs jsonb, status text) USING (project_id, span_id)`);
console.log('reverse vs normal per-row', JSON.stringify(diff.rows[0]));

// late start after end, for an open run: does a late start ever change an ended row?
const one = ev.filter((e: any) => e.runId === ev[0].runId);
const d4 = await freshDb('spike_d');
await writeBatch(d4, one.filter((e: any) => e.type.endsWith('.end')));
const before = await snap(d4);
await writeBatch(d4, one.filter((e: any) => e.type.endsWith('.start')));
console.log('late starts after ends change nothing:', before === (await snap(d4)));

// cross-project: same events under another project id
await writeBatch(a, ev.slice(0, 200), 'p_other');
const own = (await a.query(`SELECT count(*)::int AS n FROM spans WHERE project_id <> 'p_other'`)).rows[0].n;
console.log('cross-project: original project rows unchanged:', own === ref.spans, 'p_other rows:', (await a.query(`SELECT count(*)::int AS n FROM spans WHERE project_id='p_other'`)).rows[0].n);

// one multi-row upsert carrying the same end twice (a batch with a duplicated event)
const end = ev.find((e: any) => e.type === 'run.end');
try {
  await a.query(`INSERT INTO spans(project_id, span_id, trace_id, run_id, kind, name, status, started_at) VALUES
    ($1,$2,'t','r','run','n','ok',now()), ($1,$2,'t','r','run','n','ok',now())
    ON CONFLICT (project_id, span_id) DO UPDATE SET status = excluded.status`, [end.projectId, end.spanId]);
  console.log('multi-row upsert with a duplicate key: OK');
} catch (err: any) { console.log('multi-row upsert with a duplicate key: ERROR', err.code, err.message); }

// --- size per run
for (const [runs, hops] of [[2000, 8], [500, 30]] as const) {
  const e = await genEvents(runs, hops);
  const s = await freshDb(`spike_size_${hops}`);
  for (const b of batches(e)) await writeBatch(s, b);
  await s.query('VACUUM ANALYZE');
  const sz = (await s.query(`SELECT pg_total_relation_size('spans')::bigint AS spans, pg_total_relation_size('usage')::bigint AS usage,
     pg_relation_size('spans')::bigint AS spans_heap, pg_indexes_size('spans')::bigint AS spans_idx, pg_database_size(current_database())::bigint AS db`)).rows[0];
  const total = Number(sz.spans) + Number(sz.usage);
  console.log(JSON.stringify({ runs, hops, ...(await counts(s)), spansBytes: Number(sz.spans), spansHeap: Number(sz.spans_heap), spansIdx: Number(sz.spans_idx), usageBytes: Number(sz.usage), tablesPlusIndexesPerRun: Math.round(total / runs) }));
  await s.end();
}
await Promise.all([a.end(), b2.end(), c3.end(), d4.end()]);
await admin.end();
```
