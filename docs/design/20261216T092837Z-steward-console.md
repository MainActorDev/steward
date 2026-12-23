# Steward Console — design

- Status: **approved** (2026-12-16, rev 2). Next: the build plan (`hms-plan-from-brainstorm`), which cites this doc instead of redoing it. Option row 0 (TypeScript + PostgreSQL 17); passes written; grounded review folded in; diagrams regenerated against rev 2 (`gen.py` exit 0, self-check and vision check passed).
- Size: **full doc**. Reason: a new system with a database schema, a public ingest contract, user accounts and a server deployment (several one-way doors). Sections stay short.
- Owner / approvers: the user (Steward's owner) approves.
- Brainstorm: `brainstorm/20261216T045901Z-butler-console-v1.md` (decisions C1–C10), parent `brainstorm/20261215T064704Z-butler-ai-platform.md` (D1–D9).
- Revisit by: when the first Steward-side feature behind G3–G8 lands, or when a second Console instance is wanted.
- Review: `docs/design/20261216T092837Z-steward-console-review.md` (rev 1) — verified 23 / refuted 6 / unverifiable 4. All six refuted claims are fixed in rev 2 (Change log); the 20 builder questions are answered in the design or listed under Risks.
- Diagrams: `docs/design/20261216T092837Z-steward-console/` (`gen.py` parses this doc's tables; `index.html` shows all views).
- Approval: the owner, 2026-12-16, rev 2: "approve". One-way-door decisions DC1–DC6 recorded as ADRs in `docs/adr/0001`–`0006`.

IDs: capabilities `G1–G8` (the brainstorm's T1–T8, renamed so `T…` stays free for threats), quality scenarios `Q…`, elements `E…`, relations `R…`, threats `T…`, acceptance checks `A…`, decisions `DC…`.

## ★ Context and scope

Greenfield: no Console code exists. Facts it must work with, verified against `MainActorDev/steward` main @ `c2c5f68` (by the author and again by the grounded review):

- **Events Steward already emits** (`src/telemetry/events.ts:44-52`, schema `v: 1`): `run`, `model`, `tool`, `workflow` start + end. Each carries `projectId`, `traceId`, `spanId`, `parentSpanId`, `runId`, `sessionId`, `agent` (`:13-28`). `model.end` carries the model that served, usage (incl. cache tokens) and `cost: { usd, priced }` (`:38,48`). No message text, tool arguments or results: sizes and codes only (`:1-5`). `ts` is the app's clock.
- **Interceptors see content and can decide**: `beforeModelCall / afterModelCall / beforeToolCall / afterToolCall` receive messages, tool args and results and return `allow | deny | modify` (`src/telemetry/hooks.ts:26-45`). Limits found by the review: a hook is awaited with **no timeout and no abort signal** (`hooks.ts:129`, `HookCtx` `:15-24`); the loop checks its wall-clock budget (default **10 min**, `loop.ts:56`) only at the top of each hop (`loop.ts:327-330`); **any deny becomes error code `HOOK_DENIED`** (`loop.ts:221-223`); tools run by the claude-cli provider go through `onTool` and **never reach `beforeToolCall`** (`loop.ts:355-369`).
- **`projectId` format**: `^[a-z0-9][a-z0-9_-]{0,63}$` (`src/telemetry/hooks.ts:66`, enforced `:70-71`).
- **The SQLite trace store** (`src/telemetry/sinks/sqlite.ts:61-103`): `steward_spans` and `steward_usage` keyed by `span_id` alone; `steward_usage` carries trace, run, session and agent columns. Reads: `traces`, `trace` (tree), `usage` by day / model / agent. A start is `INSERT OR IGNORE` (`:137`); an end upserts the full row (`:139-142`), so a late start changes nothing. Any event type not ending in `.start` is treated as an end (`:157-172`), so a new event type would be counted as a failed write there.
- **Exporters**: in-memory, SQLite, OTLP/HTTP JSON. The OTLP exporter batches with a drop-oldest queue (2,048) and a 5 s timeout, and **drops failed batches without retry** (`src/telemetry/sinks/otlp.ts:126-167`). Nothing sends Steward's own events to a remote server yet.
- **Evals**: a fixture-driven CI harness (`src/eval.ts:1-9`); results are not linked to traces.
- **Runtime facts**: Node 24.12 ships `crypto.argon2` (checked: `typeof crypto.argon2 === 'function'` on v24.12.0). Fastify 5's logger (pino) is **off unless enabled**; its default body limit is 1 MiB (review C15).
- **Repo**: pnpm workspace (`.` and `demo/ui`), Node ≥ 24.12, Fastify 5, `pg` 8 (memory storage), Zod 4.
- **Owner's existing server in the same stack** (lionidas-web): TypeScript, Fastify 5, PostgreSQL 17 **on a separate server** (`deploy/compose.server.yml:1`) via `pg`; the web app is served by Caddy from its own container; migrations under `pg_advisory_xact_lock` held for the whole run (`server/src/db/migrate.ts:26-27,45-46`); accounts module (~670 lines): scrypt hashing (`accounts/hashing.ts:10`), DB sessions with a 7-day sliding TTL and an `HttpOnly; SameSite=Lax` cookie with `Secure` when on HTTPS (`accounts/sessions.ts:6,61`), first admin via a claim token printed to the log (`accounts/setup.ts:1-3`), a rate limiter, a single-writer audit log (`accounts/audit.ts:5-7`), an AES secret box for stored secrets (`connectors/secret-box.ts`); daily `pg_dump` custom-format backups keeping the newest N (`db/backup.ts:74`).
- **Deployment**: the owner's install runs on a server reachable over the network, 6 vCPU / 12 GB RAM (user, 2026-12-16). Others install their own copy (open source, C3).
- **Peers' documented shapes** (brainstorm research annex; not re-checked by the review): Langfuse = projects with their own keys, sessions, trace tree, cost dashboards; Postgres + ClickHouse + Redis + S3. Phoenix = one process on SQLite or Postgres, auth off by default, users / roles / API keys when on, OTLP-native.

## ★ Ledger

| Kind | Item | Source |
|---|---|---|
| Confirmed | Own console, not Langfuse | user, D7 |
| Confirmed | Open source; anyone can install their own | user, C3 |
| Confirmed | Accounts (C4): logins off by default on localhost; when on, two roles — **admin** (manages projects, keys, users) and **member** (**views everything**); every member sees every project; key and user changes audited per person; **Argon2id** password hashing; a role check on every route; first-admin bootstrap; no OAuth/LDAP/SSO | user, C4 ("B", accepting the recommended option b as written in the brainstorm) |
| Confirmed | Deployed on the owner's server | user, 2026-12-16 |
| Confirmed | Design for the end goal (G1–G8), delivery order is sequencing only | user, C5/C6 ("yes" to the scope table) |
| Confirmed | Run content (messages, tool inputs/results) in scope, with redaction, on per project | user, C5 |
| Confirmed | The Console lives in the Steward repo as a package | user, D8/D9, C7 |
| Confirmed | Scale: about 10 projects, about 100 runs per day in total; server 6 vCPU, 12 GB RAM | user, 2026-12-16 ("Perhaps around 10", "100", "6 vCPU Cores and 12GB RAM") |
| Measured | One typical run (8 model calls, 14 tool calls) = 23 spans, 8 usage rows, **10.8 KB** in the SQLite schema; a long run (30 model calls) = 89 spans, **42 KB**. Reproduced byte-for-byte by the review. Whether this run shape is typical of real apps is unmeasured | spike in `docs/design/20261216T092837Z-steward-console-evidence/` |
| Measured | The same rows in Postgres 17 take **1.65–1.68×** the SQLite bytes | review spike (appendix of the review file) |
| Derived | Run details: **0.65–2.6 GB/year** in Postgres; usage rows 0.29–1.1 M/year; content unmeasured (a rough 50–500 KB per run = 5–50 MB/day) | arithmetic on both spikes |
| Confirmed | Retention defaults, each adjustable per project: **cost numbers (usage rows) forever; run details (spans) 1 year; run content 30 days** | user, 2026-12-16: "use those defaults" (C8) |
| Confirmed | Database **PostgreSQL 17**; Console server **TypeScript** (Go considered, then dropped) | user, 2026-12-16: "OK just change DB to Postgre then" (C10) |
| Proposed | Logins can be off **only** while the Console listens on loopback; on any other address it refuses to start. This is how C4's "off by default (localhost bind)" holds on a server | agent, from C4 + the server deployment |
| Proposed | Under C4, approving tool calls (G5), moving agent aliases (G6) and changing settings are **admin** actions; members only view | agent, applying C4 to G5/G6 |
| Proposed | Postgres runs in the **same Compose** as the Console by default (one host to install); a separate Postgres works by setting `DATABASE_URL`, as lionidas-web does | agent |
| Proposed | Response measures in Q1, Q2, Q5 (ack p99 ≤ 500 ms; runs page p95 ≤ 300 ms; data loss ≤ 24 h, restore ≤ 1 h) | agent, from the volume above |
| Confirmed | When the Console is unreachable, the hard budget **fails open**: the SDK keeps the last known budget state (already `hard` → calls stay blocked; otherwise calls go through) | user, 2026-12-16: "let calls through" |
| Deviation | Agent versions (G6) get a **fourth table**, `agent_alias_moves` (the alias history, kept with the agent), beside the design's three; aliases carry their **ETag** (`agent_aliases.etag`, set by every move) so a 304 is one primary-key read | phase-7 plan D7, D8, D19; built in stage 7.2 |
| Deviation | G6 has **no delete routes** (agents, versions and aliases leave only with the project) and **fixed caps**: 200 agents per project, 1,000 versions per agent, 20 aliases per agent, 256 MiB of version config per project; versions are guarded by a `BEFORE UPDATE` trigger and carry **no CHECK on content columns** (a failing CHECK would quote the config into the PostgreSQL log) | phase-7 plan D3, D15, D19, D20; built in stage 7.2 |
| Deviation | Versions are created by **admins in the Console only** (no `/v1` write with a project key); the existing `GET /api/projects/:id/agents` keeps its `agents` field and gains `versioned`; the owner-picked sketch A1 adds read fields (last run per version, aliases held before, moved back, the latest version's creation) and `404 VERSION_NOT_FOUND` | phase-7 plan OQ1 (a), §6.4, §13; built in stage 7.2 |
| Deviation | Server-wide since 0.5.0: path parts up to 128 characters, Fastify's routing errors as problem bodies, and a deadlock (`40P01`) as `503 DB_BUSY` | phase-7 plan §6.3, D21; built in stage 7.2 |
| Deviation | Approvals are made idempotent by the **tool span id** (unique `(project_id, span_id)`), not a separate request id ("approvals by request id" below): the span id already names the call on both sides. Approval rows are kept **min(project content retention, 30 days)** after the decision (30 when content is off), not a flat 30 days, so args never outlive content | phase-6 plan D5, D20; built in stage 6.2 |

## ★ Goals and non-goals

Goals: the eight capabilities below, all designed now (data model, auth, navigation, API), built in the order Steward can feed them.

| # | Capability | Needs from Steward | Steward has it today? | Delivery order |
|---|---|---|---|---|
| G1 | Projects, per-project keys, accounts (admin/member), audit of key and user changes, server deployment | `projectId` on events | yes | 1 |
| G2 | Monitoring: runs (incl. running now), trace tree with timing and per-call cost, sessions, errors, cost and tokens by day/model/agent, unpriced shown as unpriced | events schema v1 + a Console exporter | events yes, exporter no | 1 |
| G3 | Run content: messages, tool inputs/results, redacted, on per project | a `content` event type, a capture interceptor, redaction | seam yes, feature no | after G2 |
| G4 | Budgets and alerts per project: soft (alert) and hard (the SDK refuses calls) | a budget guard interceptor; a deny code the loop keeps | seam yes, feature no | after G2 |
| G5 | Approvals inbox: approve / deny / edit a paused tool call | an approvals interceptor + an abort signal for waiting hooks | seam partly (no signal, wall clock), feature no | after G3 (approvers see arguments) |
| G6 | Agent versions and aliases per project | an agent loader + `agent.version` on events (`events.ts:27`) | no | after G2 |
| G7 | Eval results and regression gates per project | evals reporting results linked to traces | partly (`src/eval.ts`) | after G2 |
| G8 | Reach: OTLP receiver for apps not built on Steward; keys and budgets for `steward serve` | `steward serve` | no | last |

Non-goals (dropped by the user): per-project permissions; OAuth / SSO / LDAP. Also out: more than one Console instance (DC9 names the trigger). Approvals and content capture for tools run **inside** the claude-cli provider are out until that provider routes tools through `beforeToolCall` (`loop.ts:355-369`).

## ★ Quality scenarios (prioritized)

| ID | Source | Stimulus | Environment | Artifact | Response | Response measure |
|---|---|---|---|---|---|---|
| Q1 | an app's Console exporter | sends batches of events, including while the Console is down for a while | ~100 runs/day ≈ 4,600–17,800 events/day; a Console outage of up to 1 h | ingest endpoint + exporter | stores every event exactly once; retried batches change nothing | 0 lost and 0 duplicated events across a 1 h outage; ack p99 ≤ 500 ms for a 200-event batch |
| Q2 | a member | opens a project's runs list, then one run's trace | one year at the owner's volume: ~3,650 runs and ~85K–325K spans per project, 10 projects | runs page, trace page | newest runs with status, duration and cost; the trace tree with per-call cost | API p95 ≤ 300 ms (runs page) and ≤ 500 ms (trace) on the 6 vCPU server |
| Q3 | anyone on the internet | reaches the Console | server install | every route | nothing that reads or changes data works without a valid session or key | only the allow-list in *Accounts and access* answers unauthenticated; start refused when logins are off on a non-loopback address |
| Q4 | a project key | sends events naming another project, or span IDs that exist in another project | normal | ingest endpoints | refuses the foreign items; never touches another project's rows | 0 cross-project writes (test) |
| Q5 | the owner | loses the server disk | backups copied off the server by the operator | backups | restores to the last daily backup | data loss ≤ 24 h; restore ≤ 1 h; restore tested automatically every week |
| Q6 | an app on an older Steward | sends schema v1 events after the Console supports v2 | — | ingest endpoint | accepts and stores them | 100% of supported versions accepted (fixture test per version) |

Q1 and Q5 double as the SLOs. UI availability has no target: one server is accepted (DC9).

## ★ Options

Capacity check (arithmetic on the measured spikes): ~100 runs/day is ~4,600–17,800 events a day (~0.05–0.2 per second on average) and 0.65–2.6 GB a year of run details in Postgres. Any row below carries that load; the choice is about moving parts, freezes and who owns the code.

| # | Option | Serves which requirement better than row 0 | Runtime pieces | Risk | Verdict |
|---|---|---|---|---|---|
| 0 | **One Console program + PostgreSQL 17; Steward pushes its own events.** The program serves the Vue UI, the API and `POST /v1/events`; Steward gets a Console exporter that sends start + end events in batches with a per-project key. | — | 1 program, 1 Postgres, 1 Caddy | apps on older Steward versions keep sending old event versions: see Event versions | **chosen** |
| 1 | Row 0 on SQLite | fewer containers | 1 program, 1 file | the synchronous SQLite driver froze lionidas-web's whole server during big writes (`lionidas-web/docs/plans/2026-11-02-async-tree-cache-and-postgres.md` §B.1); lionidas-web's later move to Postgres was estimated at 55–75 person-days (`…/2026-11-04-sqlite-to-postgres-migration.md` §1) | ~~struck~~ |
| 2 | **OTLP only** (Phoenix's model) | G8's apps not built on Steward work from day one | 1 program + OTLP mapping | end events only (no "running now"), lossy mapping, one-way, so no hard budget stop (G4) or approvals (G5) | not the only path; **added to row 0 as a second receiver** (G8) |
| 3 | **Langfuse-style split**: ingest worker + queue + ClickHouse + Postgres + object storage | none: built for volumes ~1000× this one | 5+ services | heavy to run for 100 runs/day | ~~struck~~ |

Y-statement: we decide for **row 0 in TypeScript on PostgreSQL 17** (OTLP receiver added for G8), and against SQLite, OTLP-only, a Langfuse-style split and a Go server, to meet Q1–Q6 at about 100 runs/day on one 6-vCPU server with the fewest moving parts, no event-loop freezes and Steward's types shared directly, accepting one more container (Postgres) to run and back up.

## ★ Language and stack

Decision: **TypeScript end to end** (Steward SDK, Console server, Console UI) on **PostgreSQL 17**. Source: user, 2026-12-16 ("OK just change DB to Postgre then").

The Console imports Steward's event types and helpers from the workspace package, so a change to Steward's events is a type error in the Console. Steward events arrive priced (`cost` on `model.end`); OTLP spans (G8) carry no cost, so the Console prices them with Steward's own price-table code.

| Part | Choice | Why |
|---|---|---|
| Runtime | Node 24, TypeScript | same as Steward |
| HTTP | Fastify 5, logger switched on (pino, JSON to stdout) | Steward and lionidas-web use Fastify; its logger is off by default |
| Database | PostgreSQL 17 via `pg` (node-postgres), hand-written SQL, async | Steward's memory storage and lionidas-web use `pg`; async driver = no event-loop freezes |
| Migrations | numbered SQL files applied at start under one `pg_advisory_xact_lock` held for the whole run | lionidas-web's pattern (`server/src/db/migrate.ts:26-27,45-46`) |
| Input checks | Zod 4 | Steward and lionidas-web use it |
| Passwords | Node's built-in `crypto.argon2` (Argon2id), OWASP parameters (m = 19 MiB, t = 2, p = 1) | C4 names Argon2id; OWASP's first choice; no dependency |
| Logins | server-side session rows in Postgres + `__Host-` prefixed `HttpOnly; Secure; SameSite=Lax` cookie (`@fastify/cookie`) | lionidas-web's model, with `Secure` always on (HTTPS via Caddy) |
| Live "running now" view | Server-Sent Events from an in-process publisher | one-way updates; no extra library; one instance (DC9) |
| Stored secrets (webhook signing keys) | AES-256-GCM with a key from `STEWARD_CONSOLE_SECRET_KEY` | the same idea as lionidas-web's secret box |
| UI | Vue 3, Vite, TypeScript, Vue Router, TanStack Query, Reka UI + shadcn-vue, Tailwind CSS 4, TanStack Table, Lucide icons; charts library confirmed in the UI step | same family as lionidas-web's web app; designed with `ui-design-system` |
| Shipping | the server serves the built UI (`@fastify/static`): one Docker image, which also carries the PostgreSQL 17 client tools for backups | one thing to deploy and version (lionidas-web serves its UI from Caddy instead; one image is simpler for other people's installs) |
| Tests | Vitest against a real Postgres (CI service container; local Docker); Playwright + axe for the UI | real database, no mocks of SQL |
| Deploy | Docker Compose: Caddy (HTTPS) + Console + Postgres 17 on one host; `DATABASE_URL` points at an external Postgres instead when wanted | one host is the simplest install for others; lionidas-web keeps Postgres on its own server |

Repo layout (Steward stays at the repo root; the pnpm workspace gains two members):

```
steward/
  src/, test/, bin/          the TypeScript SDK; gains src/console/ (exporter, content capture,
                             budget guard, approvals, agent loader: element E4)
  contracts/events/v1/       recorded event fixtures (JSON Lines) per schema version
  console/
    server/                  Fastify app; imports @mainactordev/steward (workspace:*)
      src/                   ingest, store, auth, api, jobs, otlp
      migrations/            NNNN_*.sql
      bench/                 the A2 load script
    web/                     Vue app, built and served by console/server
  docs/design/               this doc
```

Steward's own SQLite trace store stays for people who use the SDK without a Console.

### SDK changes this design needs (Steward side)

| Change | Why | For |
|---|---|---|
| `src/console/`: exporter, content capture, budget guard, approvals, agent loader | the Console client (E4) | G2–G7 |
| A `content` event type (`events.ts`), and the SQLite sink skipping types it does not store instead of counting them as failed ends (`sqlite.ts:157-172`) | content must not break existing sinks | G3 |
| An optional `code` on a deny `Decision`, kept by the loop as the error code (today every deny is `HOOK_DENIED`, `loop.ts:221-223`) | a budget stop must say `BUDGET_EXCEEDED` | G4 |
| `HookCtx.signal` (an `AbortSignal` aborted on Stop and when the wall budget runs out) | a waiting approval must end when the run is stopped | G5 |
| `agent.version` filled on events | which version ran | G6 |
| Eval results carrying trace IDs and a reporter that posts them | eval gates | G7 |

## ★ Event versions

A deployed Console receives events from apps on older Steward versions (Q6), so shared types alone are not enough.

- `contracts/events/v1/*.jsonl` hold real events recorded from `runLoop` with the mock provider (tools, errors, unpriced calls, workflows, content). A Steward test regenerates them and fails when output changes without the fixtures being updated in the same commit.
- A Console test feeds every fixture of every supported version through `POST /v1/events` into a real Postgres and checks the stored runs, tree and costs against an expected summary saved next to the fixture.
- Each event carries `v` (schema version, today `1`, `src/telemetry/events.ts:9,14`). Unknown fields are ignored; an unknown event `type` is stored raw in `unknown_events` (30-day retention) and counted, not dropped.
- Adding a field or an event type = same version, new fixtures. Renaming, removing or changing a field's meaning = new version (`v2/`), with `v1` still accepted until a dated removal note.

## ★ Proposed design

**Shape.** One Console program (E6) behind Caddy (E5), with PostgreSQL 17 (E8) on the same host and its port not published. Apps built on Steward (E2) add a Console client (E4) inside the SDK: it sends events in batches with a project key, and it is also how budget stops, approvals and agent versions reach the app, because all three ride on interceptors the SDK already has. The browser app (E7) talks to the same program with a session cookie. Background jobs (E9: retention, backups, restore check) run inside the program under a Postgres advisory lock; dumps land on a backup volume (E10) that the operator copies off the server (E14).

### Ingest (G2, Q1, Q4)

- `POST /v1/events`, `Authorization: Bearer stw_<keyId>_<secret>`. Body `{ events: [...], exporter: { dropped, rejected, sdkVersion } }`, at most 1 MiB and 1,000 events.
- **Validate first, then write.** Every item is checked (Zod, size, `projectId` = the key's project) before any SQL. Failing items are listed in the response (`PROJECT_MISMATCH`, `INVALID_EVENT`, `TOO_LARGE`) and never reach the database. The valid items are written in one transaction; a database error fails the whole batch with 5xx, which the exporter retries. No savepoints.
- **De-duplicate inside the batch** before each multi-row statement (Postgres rejects one `INSERT … ON CONFLICT` that touches the same key twice, error 21000, review spike).
- All rows are keyed by **`(project_id, span_id)`**, so a span ID reused in another project can never touch it (Q4).
- Write rules: `*.start` → `INSERT … ON CONFLICT DO NOTHING`; `*.end` → upsert that writes every field (an end carries all the start's fields, so end-before-start makes a complete row and the late start changes nothing, as in the SQLite sink); `model.end` → a `usage` row, `ON CONFLICT DO NOTHING`; `content` → `ON CONFLICT DO NOTHING` on `(project_id, span_id, kind, seq)`. Replaying a batch changes nothing.
- **Two clocks.** Each row keeps the app's `ts` (shown in the UI) and the Console's `received_at`. Budgets, retention and the "abandoned run" rule use `received_at`, so a wrong app clock cannot dodge them. A key whose `ts` is more than 5 minutes off `received_at` is flagged on the System page.
- Response: `200 { accepted, rejected: [{ index, code }], budget: { state, spentUsd, softUsd, hardUsd, periodEnd } }`. Errors use RFC 9457 problem JSON.
- After commit the program publishes one "runs changed" message per batch (with the run IDs) to the project's SSE subscribers. A client that reconnects re-fetches its page; no event replay.
- The exporter's `dropped` and `rejected` counts are stored per key, so the UI can say "this app dropped N events" instead of showing a silent gap.

### Console exporter (E4, in the SDK)

`consoleExporter({ url, key, batchSize = 200, batchBytes = 512 KiB, flushMs = 1000, maxQueue = 10_000, timeoutMs = 5000 })`, an `Observer` like the OTLP exporter, with these differences:
- **It is the only retry layer** (Caddy and the server do not retry). A failed batch stays at the head of the queue and is retried with capped exponential backoff and full jitter (1 s → 60 s), honouring `Retry-After`.
- **What each answer means**: network error, 408, 429, 5xx (incl. Caddy's 502 while the Console restarts) → retry. **401/403** (key revoked or rotated) → keep the queue, keep retrying at the slowest interval, report it in `stats()` and one log line per minute. **413** → split the batch in half and retry (batches are already cut at 512 KiB and content items at 64 KB, so this is a backstop). Other 4xx → the batch is malformed: drop it and count it as `rejected`.
- **Bounded memory**: past `maxQueue` the oldest event is dropped and counted. 10,000 events is 0.56–2.2 days of the whole install's traffic at the owner's volume (more for one app). Events still in memory when the process crashes are lost; `close()` flushes with a deadline on shutdown.

### Content and redaction (G3)

- Off per project by default. Two switches must both be on: the app passes `content: true` to the Console client, and an admin enables content for the project. A project with content off has its content events dropped at ingest (counted).
- Capture is an interceptor that always answers `allow` and emits `content` events: `{ spanId, kind: 'model.input' | 'model.output' | 'tool.args' | 'tool.result', seq, text, bytes, truncated }`. For model input it sends only the **messages added since the previous call** (the whole transcript every time would grow with the square of the run length); `seq` is the message's index in the transcript, and 0 for the other kinds, so a replay never duplicates.
- Redaction happens twice, both in code: **in the SDK before anything leaves the app** (built-in patterns for API keys, bearer tokens, private keys and card numbers, plus an app-supplied function), and **in the Console before writing** (the project's own regex rules, edited by admins). Each item is capped at 64 KB in the SDK (truncated and flagged) and checked again at ingest.
- Stored in `content`, deleted after the project's content retention (default 30 days). Never written to logs (log serializers drop bodies and auth headers). Shown in the UI as escaped text; markdown rendering, if used, has raw HTML off.

### Budgets and alerts (G4)

- Per project and calendar month (UTC, by `received_at`): a soft limit (alert) and a hard limit (stop), in USD.
- The Console sums month-to-date `usage.cost_usd` on each ingest (indexed on `(project_id, received_at)`; at most ~93K rows per project per month even if all traffic were long runs in one project) and returns the state in every ack; `GET /v1/budget` gives it at run start.
- The SDK's budget guard is an interceptor: `beforeModelCall` denies with code `BUDGET_EXCEEDED` (SDK change above) when the last known state is `hard`. The state is at most one flush old (~1 s plus latency).
- When the Console cannot be reached, the guard keeps the last known state (fail open, confirmed by the owner): a project already at `hard` stays blocked; otherwise calls go through, so spend can pass the limit until the Console answers again.
- Unpriced calls cannot count towards a budget; the budget page shows their share.
- Alerts: crossing soft or hard shows a banner and sends one webhook per threshold per period to the project's webhook, if set (`project_webhooks`). Signed per Standard Webhooks (HMAC-SHA256); the signing secret is generated by the Console, shown once to the admin, stored encrypted (AES-256-GCM). Up to 3 attempts with jitter; each delivery result is kept 30 days (`webhook_deliveries`). The payload carries project, threshold and amounts only, never content.

### Approvals (G5)

- The app lists the tools that need approval. The approvals interceptor's `beforeToolCall` posts `{ runId, spanId, tool, args }` (args redacted as content) to `POST /v1/approvals`, then long-polls `GET /v1/approvals/:id?wait=25`, which answers `{ state: 'pending' }` after 25 s or the decision as soon as it exists.
- Approve → `allow`; deny → `deny` with the approver's reason; edit → `modify` with the edited args (`hooks.ts:26,42`).
- **Expiry** = the smaller of 30 min and the run's remaining wall budget (default wall 10 min, `loop.ts:56`); at expiry → deny "approval timed out". Apps that need longer approvals raise `wallMs`.
- **Stop**: the wait listens to `HookCtx.signal` (SDK change above); a stopped run cancels its pending approval (`DELETE /v1/approvals/:id`).
- Console unreachable during a wait → the client keeps polling until expiry, then denies. App restarted mid-wait → the request expires and the inbox shows "requester gone".
- Only admins decide (C4). The inbox updates live over SSE. Every decision is audited. Approval rows are deleted 30 days after the decision.

### Agent versions (G6)

- Immutable versions of an agent's config (system prompt, model, tool allow-list, parameters), and aliases (`prod`, `staging`) that point at a version.
- The SDK's agent loader fetches `GET /v1/agents/:agentId/aliases/:alias` with the project key and an ETag, caches it, and stamps `agent.version` on events. If the Console is unreachable it keeps the cached version; at first start it falls back to a config the app ships, or fails loudly if none.
- Admins create versions and move aliases (C4); both are audited, and a run page shows which version ran.

### Evals (G7)

- The Console never runs agents. Evals run in the app or in CI and post `POST /v1/evals` (suite, git SHA, agent version, per-case results with trace IDs).
- A suite has a gate (a minimum pass rate, or no regression against the alias's last run); the response says pass/fail, and the CI command exits non-zero on fail.
- The UI shows trends per suite and compares agent versions.

### Reach (G8)

- **OTLP receiver**: OTLP/HTTP at `/otlp/v1/traces` (JSON and protobuf, gzip accepted), so standard SDKs are configured with the endpoint `https://<host>/otlp` and append `/v1/traces` themselves. Project key in the `Authorization` header. The 1 MiB limit applies to the **decompressed** body. Spans are mapped to `spans` and `usage`; GenAI token attributes are priced with Steward's price table; spans without them are stored as generic spans.
- **`steward serve`**: a Steward process that serves agents over HTTP. Its callers present **serve keys** (scope `serve`, issued per project in the Console). It checks each caller key with `POST /v1/serve/authorize { key }` → `{ projectId, budget }` (cached 60 s) and applies that project's budget; it sends events with its own project key. Its own design comes when it is built; the Console side is this endpoint and the scope.

### Accounts and access (G1, Q3)

- **Logins off** only while the program listens on loopback (`127.0.0.1` / `::1`); any other address with logins off → refuse to start, saying why. The Compose file turns logins on.
- **First admin**: on first start with logins on and no admin, a one-time claim token is printed to the server log; `/setup` accepts it once.
- **Users**: admins create users and get a one-time invite link (24 h) to pass on; no email sending, no sign-up. Admin reset (`steward-console admin reset <email>` in the container) prints a one-time reset link (1 h). Claim, invite and reset tokens are stored as SHA-256 and work once.
- **Passwords**: at least 12 characters; Argon2id (C4).
- **Sessions**: 32 random bytes, stored hashed, 7-day sliding expiry, rotated at login, destroyed at logout and when a user is disabled. Cookie `__Host-steward_session`.
- **Login throttling**: 5 failed attempts per (IP, email) per 15 min and 50 per IP per 15 min → 429. The client IP is taken from `X-Forwarded-For` only when the request comes from Caddy (Fastify `trustProxy` set to the Compose network).
- **CSRF**: state-changing requests must be `application/json` and carry `Sec-Fetch-Site: same-origin`; when the header is absent, `Origin` must equal the configured public URL; otherwise 403 (OWASP's Fetch Metadata rules, including its required `Origin` fallback).
- **Roles** (C4): `admin` does everything; `member` views everything (incl. content) and changes nothing except their own password. One `requireRole` check that every `/api` route declares; a test lists every route and its role.
- **Unauthenticated allow-list**: `GET /healthz`, `GET /readyz`, the app shell and its static assets (no data in them), and `POST /api/auth/{login, setup, accept-invite, reset}` (setup only until the first admin exists). Everything else needs a session (`/api`) or a key (`/v1`, `/otlp`).
- **Project keys**: `stw_<keyId>_<secret>`, a 32-byte random secret, shown once, stored as SHA-256 (no slow hash for a random secret; keeps hashing cost off the ingest path), revocable, with `last_used_at`. Scopes: `ingest` (events, budget, approvals, agents, evals, OTLP for its project) and `serve` (G8).
- **Audit log**: one writer; records user, key, project-setting (content, redaction, retention, budget, webhook), version, alias, approval-decision and deletion changes, with the actor's name kept after the user is gone.

### Data model (Postgres; every project-owned table starts with `project_id`)

| Table | Holds | Key | Retention |
|---|---|---|---|
| `projects` | id (Steward's projectId format), name, content on/off, redaction rules, retention days per class, budget soft/hard USD | `id` | until deleted by an admin |
| `project_keys` | project_id, key id, SHA-256 of secret, label, scope, created_by, last_used_at, dropped and rejected counts, clock-skew flag, revoked_at | `id` | kept (audit) |
| `project_webhooks` | project_id, URL, encrypted signing secret | `project_id` | until removed |
| `webhook_deliveries` | project_id, threshold, period, attempt, status, at | `id` | 30 days |
| `users`, `sessions`, `invites`, `reset_tokens`, `setup_tokens` | accounts; token and session hashes only (`setup_tokens` holds the first-admin claim token) | `id` | sessions: expiry; invites 24 h; resets 1 h; claim token until used |
| `audit_log` | who did what, when | `id` | forever (small) |
| `spans` | trace_id, parent_span_id, run_id, session_id, agent id + version, kind, name, status, error, `started_at` and `ended_at` (the app's `ts`), `received_at`, `attrs` JSONB | `(project_id, span_id)` | run details: 1 year default |
| `usage` | trace_id, run_id, session_id, agent id + version, provider, model_id, model, tokens (4 kinds), `cost_usd` (numeric, null = unpriced), priced, `ts`, `received_at` | `(project_id, span_id)` | forever |
| `content` | kind, seq, redacted text, bytes, truncated, `received_at` | `(project_id, span_id, kind, seq)` | 30 days default |
| `unknown_events` | project_id, type, v, raw JSON, `received_at` | `id` | 30 days |
| `budget_alerts` | alerts sent per project, period and threshold | `(project_id, period, threshold)` | forever (small) |
| `approvals` | project_id, run_id, span_id, tool, args (redacted), state, expires_at, decider, decision, reason, edited args | `id` | 30 days after the decision |
| `agents`, `agent_versions`, `agent_aliases` | project_id, agent_id; immutable versioned configs; alias → version (`agent_aliases.version`) | `(project_id, agent_id[, version / alias])` | forever |
| `eval_runs`, `eval_results` | project_id, suite, git SHA, agent version, gate verdict; per-case results with `eval_run_id` and trace IDs | `id` | forever (small) |
| `job_runs` | job, started_at, ended_at, result, duration, details (e.g. restore-check row counts) | `(job, started_at)` | 90 days |

Indexes: `spans (project_id, started_at DESC) WHERE kind = 'run'` for the runs list; `spans (project_id, trace_id)`; `spans (project_id, session_id)`; `spans (project_id, received_at)` for retention; `usage (project_id, received_at)` for budgets and cost charts; `usage (project_id, run_id)` for per-run cost; `content (project_id, received_at)` for retention. No rollup tables: usage at the owner's volume is 0.29–1.1 M rows a year, small enough to aggregate directly. `usage` keeps trace, run and agent columns because spans expire after a year while cost by run and agent is kept forever.

### API surface

| Who | Prefix | Auth | Routes |
|---|---|---|---|
| Steward apps, CI, `steward serve` | `/v1` | project key | `POST /events`, `GET /budget`, `POST /approvals`, `GET /approvals/:id?wait=`, `DELETE /approvals/:id`, `GET /agents/:agentId/aliases/:alias`, `POST /evals`, `POST /serve/authorize` (serve scope) |
| Apps not built on Steward | `/otlp` | project key | `POST /v1/traces` |
| Browser app | `/api` | session cookie + role | projects, runs (cursor pages), traces, sessions, usage, content, budgets, webhooks, approvals (`GET /api/approvals`, `POST /api/approvals/:id/decision`), agents, evals, users, invites, keys, audit, settings, system; `GET /api/projects/:id/live` (SSE); `/api/auth/*` |
| Anyone | — | none | the allow-list under *Accounts and access* |

Pagination: opaque cursor over `(started_at, span_id)`, page size ≤ 100, no exact totals.

**Waiting connections**: approval long-polls and SSE streams never hold a database connection while they wait (they wait on the in-process publisher and query when woken). Limits: Postgres pool 20; at most 200 SSE streams and 200 long-polls per instance, then 503 + `Retry-After`.

### Design model

Elements

| ID | Name | Kind | Technology | Trust zone | Req IDs | Status |
|---|---|---|---|---|---|---|
| E1 | Console user (admin / member) | person | web browser | internet | G1, G2, Q2, Q3 | planned |
| E2 | App or CI job built on Steward | external | Node, @mainactordev/steward | app host | G2, Q1, Q6 | built |
| E3 | Steward telemetry and interceptors | component | createTelemetry, Interceptor (src/telemetry/hooks.ts) | app host | G2, Q1 | built |
| E4 | Console client in the SDK | component | exporter, content capture, budget guard, approvals, agent loader | app host | G2, G3, G4, G5, G6, G7, Q1, Q4 | planned |
| E5 | Caddy | container | Caddy 2, automatic HTTPS | server edge | Q3 | planned |
| E6 | Console server | container | Fastify 5, Node 24 | server internal | G1, G2, G3, G4, G5, G6, G7, G8, Q1, Q2, Q3, Q4, Q6 | planned |
| E7 | Console web app | container | Vue 3 SPA, served by E6, runs in the browser | internet | G1, G2, G5, Q2 | planned |
| E8 | PostgreSQL 17 | container | postgres:17, port not published | server internal | Q1, Q2, Q5 | planned |
| E9 | Background jobs | component | in E6; advisory-lock guarded timers | server internal | Q5, G3 | planned |
| E10 | Backup volume | container | Docker volume of pg_dump files, 14 kept | server internal | Q5 | planned |
| E11 | App not built on Steward | external | any OpenTelemetry SDK | app host | G8 | planned |
| E12 | steward serve | container | Steward SDK over HTTP | app host | G8 | planned |
| E13 | Alert webhook receiver | external | HTTPS endpoint (e.g. a chat webhook) | internet | G4 | planned |
| E14 | Off-server backup copy | external | the operator's copy tool, encrypted (e.g. restic) | off-server backup | Q5 | planned |

Relations

| ID | From | To | Intent | Protocol | Data class | Status |
|---|---|---|---|---|---|---|
| R1 | E2 | E3 | runs agents; emits events, calls interceptors | in-process | telemetry, content | built |
| R2 | E3 | E4 | events to the exporter; interceptor calls | in-process | telemetry, content | planned |
| R3 | E4 | E5 | send event batches | HTTPS JSON, project key | telemetry, redacted content | planned |
| R4 | E4 | E5 | budget, approvals, agent configs, eval results | HTTPS JSON, project key | control | planned |
| R5 | E5 | E6 | forward /v1, /otlp, /api and the app | HTTP, Compose network | all | planned |
| R6 | E6 | E8 | read and write | SQL (pg) | all | planned |
| R7 | E1 | E7 | uses the Console | browser | — | planned |
| R8 | E7 | E5 | API calls and live updates | HTTPS JSON + SSE, session cookie | telemetry, content, accounts | planned |
| R9 | E9 | E8 | retention deletes, dumps, restore checks | SQL, pg_dump, pg_restore | all | planned |
| R10 | E9 | E10 | write the daily dump | file | all, incl. content | planned |
| R11 | E11 | E5 | send traces | OTLP/HTTP, project key | telemetry | planned |
| R12 | E12 | E5 | check serve keys and budgets; send events | HTTPS JSON, serve + project key | control, telemetry | planned |
| R13 | E6 | E13 | budget alerts | HTTPS webhook, signed | alert summary (no content) | planned |
| R14 | E10 | E14 | copy dumps off the server | operator's tool, encrypted | all, incl. content | planned |

### View plan

Generator: `docs/design/20261216T092837Z-steward-console/gen.py` (parses this doc's tables; drawn IDs ⊆ model IDs).

| View | diagram-design type | Elements shown | Why this view |
|---|---|---|---|
| V1 System context (C4 L1) | Architecture, Console focal | E1, E2, E11, E6 (as "Steward Console"), E13, E14 | who talks to the Console |
| V2 Containers (C4 L2) | Architecture, flat zones by trust (app host / server / off-server) | E2, E4, E5, E6, E7, E8, E9, E10, E12, E14 | the runtime units and the one ingress |
| V3 Ingest with retry | Sequence | E4, E5, E6, E8 | Q1: the single retry layer and idempotent replay |
| V4 Approval | Sequence | E2/E4, E6, E7, E1 | G5: pause, decide, resume, expire |
| V5 Threat model | Architecture + Secure paved road | E1, E7, E4, E11, E12, E5, E6, E8, E10, E13, E14 | Q3, Q4: permitted and forbidden ingress |
| V6 Data model | ER, split (control drawn as two figures, ≤ 8 tables each): telemetry (projects, project_keys, spans, usage, content) / control (projects, budget_alerts, project_webhooks, approvals, agents, agent_versions, agent_aliases, eval_runs, eval_results) | tables above | one-way-door schema |
| V7 Deployment | Deployment | Caddy, Console, Postgres, volumes, off-server copy | what the operator runs |

## ★ Trace

| Component | Req ID | Source | What fails if removed |
|---|---|---|---|
| E6 Console server | G1–G8, Q1–Q6 | user D7, C5 | there is no Console |
| E7 Console web app | G1, G2, G5 | user C4/C5 (login screen, views) | nobody can see or decide anything |
| E8 PostgreSQL 17 | Q1, Q2, Q5 | user C10 | nowhere to store; SQLite struck (Options row 1) |
| E5 Caddy | Q3 | server deployment (user, 2026-12-16) | no TLS on an internet-facing install |
| E4 Console client | Q1, G2–G7 | no remote Steward exporter exists (`otlp.ts` drops failed batches) | no Steward data reaches the Console; no budget stop, approvals or agent versions |
| E9 retention job | C8 | user, "use those defaults" | data grows forever; content outlives 30 days |
| E9 backup job, E10, E14, restore check, pre-migration dump | Q5 | Q5 (proposed numbers; the need for backups follows from the server deployment) | disk loss = total loss; untested backups; a failed migration with no way back |
| `(project_id, span_id)` keys | Q4 | security pass | a span ID reused in another project overwrites its rows |
| Exporter retry + idempotent writes | Q1 | Q1 | outage = lost events |
| Loopback-only logins-off | Q3 | C4 ("localhost bind") + server deployment | an exposed install with no login |
| Claim token, invites, reset CLI | G1 | C4 ("first-admin bootstrap"); no email sending | no way to create the first admin, add users, or recover a lost password |
| Audit log | G1 | C4 ("audited per person") | key and user changes are not attributable |
| SSE live view | G2 | C5 scope table ("running now") | runs page needs manual refresh |
| `content` table + two redaction layers | G3 | C5 ("content… with redaction") | no content, or unredacted content |
| `budget_alerts`, `project_webhooks`, E13 | G4 | C6 ("budgets and alerts") | alerts only visible to someone already looking at the Console |
| `approvals` | G5 | C6 | no approvals inbox |
| `agents`, `agent_versions`, `agent_aliases` | G6 | C6 | no versions or aliases |
| `eval_runs`, `eval_results` | G7 | C6 | no eval history or gates |
| OTLP receiver, E11 | G8 | C6 | apps not built on Steward cannot report |
| `/v1/serve/authorize`, `serve` scope, E12 | G8 | C6 ("keys and budgets for apps calling Steward over the network") | `steward serve` has no keys or budgets |
| `unknown_events` | Q6 | event change rule | events from a newer SDK are lost silently |
| System page | Q1, Q5 | failure-mode detection column | dropped events, failed jobs and skew go unseen |

## ★ Evidence for capability claims

| Claim | Load-bearing? | Evidence | Status |
|---|---|---|---|
| Interceptors receive messages, tool args and results and can allow / deny / modify | yes (G3–G5) | `src/telemetry/hooks.ts:26-45` @ `c2c5f68`; review C3a | verified |
| A waiting interceptor has no timeout or signal; the wall budget (10 min) and Stop do not reach it | yes (G5) | `hooks.ts:15-24,129`, `loop.ts:56,327-330`; review C3b | verified → SDK change |
| Any deny becomes `HOOK_DENIED` | yes (G4) | `loop.ts:221-223`; review C24 | verified → SDK change |
| The OTLP exporter drops failed batches without retry | yes (why E4 is new) | `otlp.ts:135-150`; review C6 | verified |
| A run costs 10.8–42 KB in the SQLite schema; Postgres takes 1.65–1.68× | yes (capacity) | spike (evidence folder); review re-run + Postgres 17.7 spike | verified |
| Replay, end-before-start and cross-project span IDs leave Postgres data unchanged with the write rules above; duplicates in one multi-row upsert fail with 21000 | yes (Q1, Q4) | review Postgres spike | verified |
| Packages exist (2026-12-16): pg 8.23.1, fastify 5.12.10, @fastify/cookie 11.1.5, @fastify/static 11.0.0, zod 4.6.7, vue 3.5.47, vue-router 5.7.1, @tanstack/vue-query 5.108.7, @tanstack/vue-table 9.3.1, reka-ui 2.12.0, shadcn-vue 2.9.0, tailwindcss 4.3.5, @lucide/vue 1.93.0, @playwright/test 1.66.0, @axe-core/playwright 4.14.1 | yes | `npm view`; review C13 (also Fastify 5 support of the two plugins) | verified |
| `pg_advisory_xact_lock` serialises migrations across starts | yes | lionidas-web `migrate.ts:26-27,45-46`; review C29 | verified |
| Node 24.12 has built-in Argon2 (`crypto.argon2`) | yes (C4) | `node -e "typeof require('crypto').argon2"` → `function` on v24.12.0 | verified |
| OWASP Argon2id minimum m = 19 MiB, t = 2, p = 1 | no | OWASP Password Storage Cheat Sheet (research notes, 2026-12-16) | unverified this session |
| Fastify logs with pino when enabled; default body limit 1 MiB | no | Fastify 5.12.10 docs (Logging.md, Routes.md); review C15 | verified |
| OWASP CSRF: Fetch Metadata requires an Origin fallback | no | OWASP CSRF Cheat Sheet; review C20 | verified |
| Standard Webhooks signs with HMAC-SHA256 | no | review C21 | verified |
| OTLP/HTTP SDKs append `/v1/traces` to the base endpoint and send JSON or protobuf | yes (G8 path) | review C22 | verified |
| Caddy streams SSE responses through `reverse_proxy` | yes (G2 live) | review C19 | see review |
| A SHA-256 hash is enough for a 32-byte random key | no | common practice for high-entropy tokens (inference) | unverified |

## ★ Failure modes

| Component / dependency | Failure | Detection | User impact | Blast radius | Mitigation | Now / deferred |
|---|---|---|---|---|---|---|
| Console down or restarting | apps cannot send (Caddy answers 502) | exporter `stats()`; `/readyz` | live view stale; no data loss within the queue | all projects | exporter queue (10K events) + retry; replay is idempotent | now (Q1) |
| Console down beyond the queue | oldest events dropped | exporter `dropped`, shown per key | gaps in traces | the affected apps | bounded and counted, never silent | now (Q1) |
| Key revoked or rotated while an app runs | 401/403 on every batch | exporter stats + log; key's `last_used_at` stops | no new data from that app | one app | queue kept and retried slowly until a valid key is deployed or the queue overflows (counted) | now (Q1) |
| Batch too large | 413 | exporter stats | none | one batch | batches cut at 512 KiB, content at 64 KB; 413 → split and retry | now (Q1) |
| Duplicate key inside one batch | Postgres error 21000 | — | would block the queue | one app | de-duplicate in memory before each statement | now (Q1) |
| Malformed event | rejected | per-item codes; `rejected` per key | that item lost | one item | validate before writing; the rest of the batch is stored | now |
| App process crashes | events in memory lost | run never ends | one run's tail missing | one run | runs with no end 24 h after `received_at` are shown as "abandoned" | now |
| App clock wrong | `ts` far off | skew flag per key | wrong times shown for that app | one app | budgets, retention and "abandoned" use `received_at` | now |
| Postgres down | ingest and UI fail | `/readyz` fails; 503s | everything waits | whole Console | 503 + `Retry-After`; exporters retry | now (Q1) |
| Disk full | writes fail | System page: DB size (`pg_database_size`) and backup-volume free space (`statfs`); warning at 80% of a configured disk budget | ingest 503s | whole Console | retention jobs; 64 KB content cap; Docker log rotation (json-file, 10 MB × 5) | now (Q5) |
| Retention job fails repeatedly | data grows past policy | `job_runs`; System page "last success" | none at first | disk | banner after 2 missed runs | now |
| Bad migration on upgrade | start fails mid-upgrade | start logs; `/readyz` | Console down | whole Console | migrations in a transaction; automatic `pg_dump` before pending migrations; downgrade unsupported, restore that dump | now (Q5) |
| Backup job fails or dumps are unusable | no good backup | weekly restore check in `job_runs` (row counts, duration) | none until the disk dies | all data | restore check restores the newest dump into a scratch database (the Console role has `CREATEDB`) and compares row counts | now (Q5) |
| Ingest flood (bug or leaked key) | load spike | 429 counts per key | other projects slow | instance | per-key token bucket (20 requests/s, burst 40), 1 MiB / 1,000-event limits, pool wait 2 s → 503 | now (Q3) |
| Too many waiting connections | SSE or long-polls pile up | counts on the System page | new ones refused | instance | 200 + 200 cap → 503; waits hold no DB connection | now |
| Approval wait | the run waits | approval age in the inbox | that run pauses | one run | expiry = min(30 min, remaining wall); Stop cancels via `HookCtx.signal` | now (G5) |
| Console unreachable during an approval | no decision arrives | client polling | denied at expiry | one run | keep polling until expiry | now (G5) |
| Budget state stale or Console unreachable | hard stop late or missing | — | overspend up to one flush, or until the Console returns | one project | last known state (fail open, owner's decision); overspend shown on the budget page once events arrive | now (G4) |
| Webhook receiver down | alert missed | `webhook_deliveries` | nobody hears outside the UI | one project | 3 attempts with jitter, then shown as failed | now (G4) |
| Caddy cannot renew the certificate | browsers and apps get TLS errors | Caddy logs; an external uptime check (operator) | Console unreachable | whole Console | runbook item; detection outside the Console | deferred (operator) |
| Second Console instance started by mistake | jobs could run twice; SSE split | advisory lock held by the other | live view misses events | instance | jobs take an advisory lock; docs state one instance | now (DC9) |

Timeouts: exporter 5 s per POST; approvals long-poll 25 s per request; API statement timeout 10 s; retention batches 60 s; webhook 5 s; Postgres pool wait 2 s → 503. · Retry layer (exactly one): the SDK's Console client (exporter, approvals poll); webhooks are an outbound sender with their own 3 attempts that nothing retries again. · Idempotency: natural keys with `ON CONFLICT`, in-batch de-duplication; approvals by request id. · Past capacity: 429 per key, 503 + `Retry-After` on pool or connection caps, 413 on oversize bodies. · Backup + tested restore: daily `pg_dump -Fc` kept 14 days, weekly automated restore check. · Exceptional conditions: auth fails closed (no key or session = 401); unknown event types stored raw; invalid items rejected per item.

## ★ Security

Trust zones: **internet** (browsers, webhook receivers) · **app host** (machines that run apps: outside the Console's control, treated exactly like the internet) · **server edge** (Caddy; the only published ports are 80/443) · **server internal** (Console, Postgres and the backup volume, on the Compose network) · **off-server backup** (the operator's encrypted copy).

| Crossing | Data | Allowed ingress | STRIDE threats | Control (code seam) |
|---|---|---|---|---|
| App host → Caddy → `/v1`, `/otlp` (Steward apps, OTLP apps, `steward serve`) | telemetry, redacted content, approval args, control | HTTPS with a project or serve key | T1 S stolen key · T2 T cross-project write · T4 D flood or decompression bomb | keys hashed, scoped, revocable, `last_used_at` shown (T1); project taken from the key, `(project_id, span_id)` keys, validate-then-write (T2, Q4); 1 MiB limit on decompressed bodies, 1,000 events, per-key token bucket (T4) |
| Internet → Caddy → `/api` and the app | everything the UI shows | HTTPS with a session | T5 E member does admin work · T6 S password guessing · T7 T CSRF · T10 T,I stored XSS via model output | `requireRole` on every route + route/role test (T5); login throttling + Argon2id (T6); `Sec-Fetch-Site` with `Origin` fallback + JSON-only (T7); content rendered as text, CSP `default-src 'self'` at Caddy (T10) |
| Caddy → Console (Compose network) | all | only from Caddy | T15 S spoofed client IP to dodge throttling | `trustProxy` limited to the Compose network; the Console's port is not published |
| Anyone → Console on a non-loopback address with logins off | everything | none | T11 I exposed install | start refused (code check at boot) |
| Console → webhook URL | alert summary | outbound only | T8 E,I SSRF to internal hosts | admin-only setting; https only; the resolved address must not be private, loopback or link-local; 5 s timeout; no redirects |
| Console → Postgres | all | Compose network only | T3 I database read by a neighbour | port not published; a password from the env file |
| Backup volume → off-server copy | all, incl. content | the operator's tool | T13 I backup leak | runbook: encrypt the off-server copy; while backups run, dumps (daily and pre-migration, both kept ≤ `STEWARD_CONSOLE_BACKUP_KEEP` days, 14 by default) hold content ≤ its retention + that many days; if backups stop, the last good dump is kept until they resume |
| Content at rest and in logs | prompts, tool data | — | T14 I secrets in captured content or logs | content off by default; SDK + Console redaction; 30-day retention; log serializers drop bodies, cookies and auth headers |
| Key, user and setting changes | — | — | T9 R "who changed this?" | single-writer audit log |
| Dependencies and images | — | — | T12 T supply chain | frozen lockfile, update bot, pinned image tags, build provenance attestation on the published image |

Secure defaults: no default credentials (claim token); no sign-up (invites only); content off; Postgres and Console ports not published; the Console container runs as a non-root user with a read-only root filesystem; the Docker socket is never mounted.

## ★ Operations and cost

| Item | Answer |
|---|---|
| New runtime pieces | 3 containers (Caddy, Console, Postgres), 3 volumes (pgdata, backups, caddy data), 3 jobs inside the Console (retention hourly, backup daily 03:00 UTC, restore check weekly), 2 lasting secrets (Postgres password, `STEWARD_CONSOLE_SECRET_KEY`) plus the one-time claim token. Operated by the owner. |
| Image contents | Node 24 runtime, the built UI, and the PostgreSQL **17** client tools (`pg_dump`/`pg_restore` must be at least the server's major version). |
| Observability | `/healthz` (process up) and `/readyz` (DB reachable, migrations applied) separate; JSON logs to stdout without tokens, cookies or bodies; a **System** page: ingest rate, error rate, p95 latency, pool use, open SSE and long-poll counts, DB size, backup-volume free space, last success and duration of each job, dropped/rejected events and clock skew per key. A Prometheus endpoint is deferred until a scraper exists. |
| Migrations | forward-only numbered SQL; expand → migrate → contract across releases; a `pg_dump` is taken automatically before pending migrations run; downgrade unsupported (restore that dump instead). |
| Runbook | backup (automatic; copy `backups/` off the server, encrypted) · tested restore (weekly job; `steward-console restore <file>` documented) · upgrade (pin the new tag, `docker compose up -d`; migrations run at start) · rotate the DB password (env + restart) · rotate `STEWARD_CONSOLE_SECRET_KEY` (`steward-console secrets rotate` re-encrypts webhook secrets) · rotate project keys (create new, deploy, revoke old) · "sign out everyone" (admin action) · reset admin (CLI) · watch certificate expiry (external uptime check). |
| Footprint | Console: one Node process, RAM measured by A2 (expected a few hundred MB). Postgres 17 with `shared_buffers` 1 GB. Both fit 6 vCPU / 12 GB with room to spare. |
| Growth | run details = 10.8–42 KB × 1.65 (Postgres) × 100 runs × 365 days = **0.65–2.6 GB** in the first year, then steady (1-year retention); usage 0.29–1.1 M rows a year, kept forever (well under 1 GB a year); content ≈ 5–50 MB/day × 30 days = 0.15–1.5 GB steady (estimate). Backups: 14 compressed dumps. |
| Capacity envelope | ~0.2 events/s average; the decision does not depend on throughput (not load-tested; A2 measures it). The runs page reads one indexed page of ≤ 100 rows from ≤ ~325K spans per project. |

## ★ Privacy

- **Personal data**: Console accounts (name, email), the audit log (actor names), session IDs chosen by apps, and run content, which may hold end users' messages.
- **Retention per class**: content 30 days; run details 1 year; cost numbers forever (IDs only, no text); approvals 30 days after decision; webhook deliveries 30 days; sessions until expiry; invites 24 h; reset links 1 h; audit forever.
- **Copies**: while backups run, daily and pre-migration dumps are kept at most 14 days (configurable), so deleted content can live up to 14 more days in backups; if backups stop, the last good dump is kept; a restore re-applies later content deletes while the current database is readable; the off-server copy follows the operator's own retention.
- **Minimisation**: content off by default; redaction in the SDK before sending; admins can delete one run's or one session's content at once (audited). Apps are told to use opaque session IDs, not emails.

## ★ Branch deciders

| Branch | Decided by | Gap? |
|---|---|---|
| Which project an event belongs to | code: the key's project | no |
| Store content or drop it | code: project setting + SDK switch | no |
| Redact | code: built-in patterns + project regexes | no (patterns can miss secrets: Risks) |
| Stop a model call for budget | code: budget guard on the last known state | no |
| Pause a tool call for approval | code: the app's tool list | no |
| Approve / deny / edit | an admin | intended |
| Retry, split or drop a batch | code: the exporter's status-code table | no |
| Delete old data | code: retention job | no |
| Send a budget alert | code: threshold crossing, de-duplicated | no |
| Eval gate pass/fail | code: threshold on recorded results | no |
| Who may do an action | code: `requireRole` | no |

No branch in the Console is decided by a model.

## ★ Pre-mortem and deletions

Failure stories (a year from now, it failed because…):
1. A chatty project turned content on, the retention job had been failing for weeks, and the disk filled. → job health on the System page, banner after 2 missed runs, disk warning, 64 KB item cap.
2. A prompt carrying an API key ended up readable in an old backup. → content off by default, two redaction layers, encrypted off-server copies, retention bounds stated.
3. The Console was down for a long weekend and traces have holes nobody noticed. → per-key dropped counts shown in the UI.
4. An upgrade's migration failed halfway. → transactional migrations, automatic pre-migration dump.
5. A hard budget did not stop spend, because the calls were unpriced. → unpriced share shown on the budget page (risk stays).
6. The only admin forgot their password. → CLI reset.
7. A key leaked in a public repo and flooded a project. → per-key rate limit, revocation, `last_used_at`.
8. An app rotated its key and silently lost a day of events. → 401/403 keep the queue; stats and logs say why.
9. Approvals never worked in production because runs hit their 10-minute wall while waiting. → expiry tied to the remaining wall; documented `wallMs` guidance; A9.

Removed after the deletion pass:
- **Queue / Redis**: in-process publish after commit is enough for one instance.
- **ClickHouse or other analytics store; rollup tables**: usage aggregates fine in Postgres at this volume.
- **Separate worker process**: jobs run in the Console under an advisory lock.
- **Object storage for content**: items are ≤ 64 KB; Postgres stores them.
- **Email sending**: invite and reset links are copied by hand.
- **Prometheus endpoint**: the System page covers the golden signals until a scraper exists.
- **ORM**: hand-written SQL, as in lionidas-web.
- **Savepoints per item**: validate-then-write makes them unnecessary.

## ★ Acceptance checks

| ID | Bound to | Method | Pass threshold | Executor | Result (after build) |
|---|---|---|---|---|---|
| A1 | Q1 | integration test, real Postgres: scripted runs → exporter → Console; the Console is unreachable for a simulated 1 h (fake timers, ~740 events at the owner's peak rate queued), then returns; every batch also replayed twice; plus a 401 period and a 413 | stored rows = expected exactly; 0 duplicates; 0 dropped | Vitest in CI | — |
| A2 | Q1, Q2 | load script: seed one year at the owner's volume for 10 projects (~36,500 runs), 200 requests per endpoint, 200-event ingest batches; records Console RAM | runs page p95 ≤ 300 ms; trace p95 ≤ 500 ms; ingest ack p99 ≤ 500 ms | `console/server/bench/`; the owner runs it on the server before go-live and after each upgrade that touches migrations; CI runs it nightly on a smaller seed as a regression signal | — |
| A3 | Q3 | route test: every registered route without credentials; boot test with logins off on `0.0.0.0` | only the allow-list answers; boot exits non-zero | Vitest in CI | — |
| A4 | Q4 | test: a key for A sends events for B and span IDs that exist in B, on `/v1/events` and `/otlp/v1/traces` | B unchanged; items rejected with `PROJECT_MISMATCH` | Vitest in CI | — |
| A5 | Q5 | CI: dump → restore into a fresh database → row counts per table; production: the weekly restore check records counts and duration in `job_runs` | counts equal; production restore ≤ 1 h | Vitest in CI; weekly job (System page) | — |
| A6 | Q6 | fixture test over `contracts/events/*` | 100% of fixtures of every supported version stored as expected | Vitest in CI | — |
| A7 | T5 | role matrix: every `/api` route × {none, member, admin} | matches the table in code; no route without a declared role; members change nothing but their own password | Vitest in CI | — |
| A8 | G3, T14 | fixtures with planted secrets (API keys, bearer tokens, private keys, card numbers, a project regex) through both layers | none of the planted values in `content`, logs or responses | Vitest in CI | — |
| A9 | G5 | scripted run with an approval-gated tool: approve, deny, edit, expiry, Stop during the wait, Console down during the wait | each outcome maps to allow / deny / modify; Stop ends the wait within 1 s; expiry ≤ remaining wall | Vitest in CI | — |
| A10 | G4 | scripted spend: cross soft, then hard; repeat the crossing | one webhook per threshold per period; the next model call is denied with `BUDGET_EXCEEDED` | Vitest in CI | — |
| A11 | DC7, DC9 | retention test with rows past each class's age; a second instance started against the same DB | expired rows gone after one job run, `usage` untouched; the second instance's jobs do not run | Vitest in CI | — |
| A12 | G8 | OTLP payloads recorded from the official OpenTelemetry JS SDK (JSON and protobuf, gzip) | spans and usage stored and priced as expected; the decompressed-size limit enforced | Vitest in CI | — |
| A13 | T8 | webhook URLs resolving to private, loopback and link-local addresses, and a redirect to one | all refused | Vitest in CI | — |
| A14 | G6, G7 | alias resolution with ETag; eval post with a failing gate | 304 on unchanged alias; the CI command exits non-zero on a failed gate | Vitest in CI | — |

## ★ Risks and open questions

- The hard budget fails open (owner's decision): during a Console outage a project can spend past its hard limit.
- Under C4 only admins approve tool calls; an install that wants other people to approve must make them admins.
- Redaction by patterns can miss secrets; content stays off by default for this reason.
- Unpriced calls are invisible to budgets until a price is known.
- The measured run shape (8 and 30 model calls) is a scripted scenario, not a real app; content volume is unmeasured. Both are far inside the disk.
- G3–G8 need the SDK changes listed under Language and stack; none are built.
- Approvals and content capture do not cover tools run inside the claude-cli provider.

## ★ Decisions

| Decision | Door | Drivers | Confirmation | Record |
|---|---|---|---|---|
| DC1 PostgreSQL 17 as the only Console database | one-way | Q1, Q2, Q5; C10 | A2, A5 | [ADR-0001](../adr/0001-postgresql-17-console-database.md) |
| DC2 TypeScript Console as packages in the Steward repo | one-way | C7, C10 | A6 | [ADR-0002](../adr/0002-typescript-console-in-steward-repo.md) |
| DC3 Steward pushes its own events to `/v1/events` with project keys; OTLP at `/otlp` as a second receiver | one-way (wire contract) | Q1, Q6, G8 | A1, A6, A12 | [ADR-0003](../adr/0003-steward-push-ingest-and-otlp.md) |
| DC4 Telemetry rows keyed `(project_id, span_id)`; project taken from the key; app time and receive time both kept | one-way (schema) | Q4 | A4 | [ADR-0004](../adr/0004-telemetry-keys-project-and-span.md) |
| DC5 Accounts per C4: logins off only on loopback; claim token; DB sessions; Argon2id; admin / member (view-only) | one-way | Q3, C4 | A3, A7 | [ADR-0005](../adr/0005-accounts-loopback-roles-argon2id.md) |
| DC6 Content off by default; redaction in the SDK and in the Console | one-way (privacy) | G3, C5 | A8 | [ADR-0006](../adr/0006-content-off-by-default-redacted-twice.md) |
| DC7 Retention per data class (C8 defaults) by hourly batched deletes on `received_at` | two-way | C8 | A11 | Y-statement |
| DC8 Budget stop in an SDK interceptor fed by ingest acks, with its own deny code; fails open on the last known state when the Console is unreachable | two-way | G4 | A10 | Y-statement |
| DC9 One Console instance; jobs in-process under an advisory lock; trigger to change: a confirmed need for zero-downtime upgrades or HA → SSE via `LISTEN/NOTIFY` and stateless replicas | two-way | Q1–Q5 | A11 | Y-statement |
| DC10 Daily `pg_dump`, 14 kept, weekly restore check | two-way | Q5 | A5 | Y-statement |

## Change log
- 2026-12-23: phase 7 (G6) server built (stage 7.2): Ledger rows for the agent tables, caps, routes and the server-wide routing/deadlock answers.
- 2026-12-16: **approved** by the owner ("approve"); ADRs 0001–0006 written for DC1–DC6.
- 2026-12-16: hard budget fails open when the Console is unreachable (owner: "let calls through").
- 2026-12-16 (rev 2): grounded review folded in. Refuted claims fixed: approvals need an abort signal and an expiry tied to the loop's wall budget (SDK changes listed); late-start rule corrected to match the SQLite sink; month-to-date bound corrected to ~93K; Compose/UI hosting no longer called "lionidas-web's shape"; budget stop needs a deny code (SDK change); queue buffer restated as 0.56–2.2 days. Also: Argon2id and member = view-only restored per C4 (the earlier role split and scrypt were departures from C4); exporter status-code table (401/403 keep the queue, 413 splits); validate-then-write and in-batch de-duplication; app vs receive time; `usage` keeps trace/run/agent columns; webhook tables and an encrypted secret; CSRF `Origin` fallback; unauthenticated allow-list fixed; `__Host-` cookie and login throttling numbers; OTLP path `/otlp/v1/traces` with decompressed-size limit; E10 split into backup volume + E14 off-server copy (R14); app-host trust zone defined; threat IDs made unique (T13–T15 added); acceptance checks A8–A14 added and A1/A2/A5 made runnable; Postgres growth uses the measured 1.65×. Then, from the diagram pass: `spans.started_at/ended_at` named, `setup_tokens` table for the claim token, `eval_results.eval_run_id` and `agent_aliases.version` columns named.
- 2026-12-16: passes written: proposed design, design model and view plan, trace, evidence, failure modes, security, operations and cost, privacy, branch deciders, pre-mortem, acceptance checks, decisions. Capabilities renamed T1–T8 → G1–G8.
- 2026-12-16: Go dropped by the user; stack back to TypeScript on PostgreSQL 17.
- 2026-12-16: option row 0 chosen with Go + PostgreSQL 17 (user); SQLite struck on lionidas-web's freeze and migration evidence.
- 2026-12-16: retention defaults confirmed; options table with recommendation (row 0).
- 2026-12-16: scale answers recorded; storage per run measured by spike.
- 2026-12-16: draft with context, ledger, goals and quality scenarios.
