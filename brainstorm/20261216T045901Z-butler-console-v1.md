# Butler Console v1 — monitoring for every project that uses Butler

- Source prompt: "go" (2026-12-16), after the user picked "our own console" (parent brainstorm D7) and wave 0 merged. Original idea (D6): "a (reusable) web platform … when we can 'register projects' and managing 'cost' and so on for every project that want to use Butler. It's some kind of monitoring platform too."
- Parent: `brainstorm/20261215T064704Z-butler-ai-platform.md` (decisions D1–D7)
- Created: 2026-12-16T04:59:01Z
- Status: **Direction selected** (2026-12-16): target scope T1–T8 confirmed (C6); design in progress at `docs/design/20261216T092837Z-steward-console.md`. Earlier status: **On hold, ready to resume** (2026-12-16). The two skills the user asked for exist: `system-design` (v1.1, with diagram-design) and `ui-design-system` (v1.1); research reports in `~/Research/reports/`. Next: design the console with them; the architecture goes in its own doc `docs/design/<stem>.md` per `system-design`. Rev 3: scope is the full end goal, not a v1 slice (C5); the capability list below awaits the user's confirmation.

## Goal and context

**Direct (user):** a reusable web platform where projects that use Butler are registered, their cost is managed, and their activity is monitored (D6). Build our own, monitoring first, right after wave 0 (D7).

**Interpretation (proposal):** v1 is read-only monitoring: register a project, get a key, point the app's Butler at the console, then see its runs, costs and errors. Budgets, alerts, agent versions, approvals and API keys for a hosted Butler come in later steps that ride the later waves (parent brainstorm, "Butler Console (D6)" ladder).

## Confirmed inputs and decisions

Verified this session against `MainActorDev/butler` main @ `83aca99` (wave 0 merged):

- **Wave 0 already produces the console's data.** Events schema v1 (`src/telemetry/events.ts`): `run/model/tool/workflow` start + end, each carrying `projectId`, `traceId`, `spanId`, `parentSpanId`, `runId`, `sessionId`, `agent`; model ends carry `served`, `usage`, `cost` (null when unpriced). No content in events (sizes, codes, tokens only). End events alone can build a span.
- **A store with the console's reads exists:** `SqliteTelemetrySink` (`src/telemetry/sinks/sqlite.ts`): tables `butler_spans`, `butler_usage`; reads `traces({projectId})`, `trace(traceId)` (tree), `usage({projectId, groupBy: day|model|agent})`. Already keyed by project.
- **Two exporters exist:** `memorySink`, `otlpHttpExporter` (OTLP/HTTP JSON, end events only). There is no exporter that sends Butler's own events to a remote server yet.
- **Repo stack:** pnpm workspace (`pnpm-workspace.yaml`: `.` and `demo/ui`); server side Fastify 5 + better-sqlite3; the demo UI is Vue 3.5 + Vite 6, no component library (`demo/ui/package.json`), one 256-line `App.vue`.
- **Parent decisions that bind this brainstorm:** Butler is private and generic (D1); no company system is a dependency or consumer (D1); own console, keep OTel export (D7); events never carry message text (wave 0 contract, `docs/telemetry.md`).
- **User working rules (profile/memory):** UI work goes through 2 sketches → user picks → 1:1 build; plan → self-review → user go; research first, adopt proven patterns.
- **Deployment target (user, 2026-12-16):** "I plan to deploy this on a server" — the user's own install runs on a server, not a laptop, so for the user's install auth is on (C4's enabled mode) and the ingest endpoint is reachable over the network.
- **Live consumers today:** the in-repo demo only (parent census: company-web is a company repo; the personal `legacy-app` has been dormant since 2026-10-27). So v1's first real project is the demo, then the user's next personal projects.

## Decision log
| # | Decision | Provenance |
|---|---|---|
| C1 | ~~Single owner per console~~ *(reopened by C3)*: no accounts, admin token, localhost by default. Multi-user only if a real need appears. | Agent's call after the user asked why the question mattered ("why does it matter? what do you think is that for?"): it only decides whether to build logins/users/permissions, and Butler serves the user's own projects, so it was not worth a question. |
| C3 | The console (like Butler, MIT) is open source and meant for other people to install and use, not only the user. **Reopens C1**: other installers may be teams. | User, 2026-12-16: "I meant it also open-source. So people might use it" |
| C2 | ~~Console lives in the Butler repo as a `console/` workspace package.~~ **Reopened 2026-12-16** by the user ("Should we create a new repo for it? Maybe using other names or something"); see Exploration → Where it lives (rev 4). | Agent's call (low stakes, reversible: it can move to its own repo later). |
| C5 | **Design for the end goal, not a v1 slice.** The Console is designed once with every capability it needs; "v1" framing is dropped. Delivery still happens in an order, because some capabilities need Butler features that don't exist yet (per-call approvals, agent versions, evals, `butler serve`): that order is sequencing, never a scope cut. Answers question 2: run content (messages, tool inputs/results) is **in scope**, with redaction built in and turned on per project (default proposal). Replaces "Not in v1" below. | User, 2026-12-16: "what there should be versioning to decide what's build? the important thing is the end goals. it should have everything we need" |
| C6 | **Target scope T1–T8 confirmed** as the Console's end goal; delivery order per the table is sequencing only. | User, 2026-12-16: "yes" (to "does this list match what you need?") |
| C7 | **Where it lives: a package inside the Steward repo** (resolves C2's reopening; Steward = a full copy of Butler, parent D8/D9). Rev 4's point stands: a deployed Console must accept older event schema versions. | User, 2026-12-16: "I meant create a repo copy of Butler and continue from that"; "I go with Steward" |
| C8 | **Scale and retention**: ~10 projects, ~100 runs/day, server 6 vCPU / 12 GB; retention defaults per project: cost numbers forever, run details 1 year, run content 30 days (supersedes the 90-day proposal). | User, 2026-12-16: "Perhaps around 10", "100", "6 vCPU Cores and 12GB RAM", "use those defaults" |
| C12 | **Build plan approved**: `plans/20261216T045901Z-butler-console-v1-plan.md` r3 (arc G1–G8 in phases 0–9; phase 1 in five PRs), reviewed three times (`reviews/20261216T045901Z-butler-console-v1-plan-review.md`). Every phase-1 dependency in the plan's §6 OK'd. | User, 2026-12-17: "yes" |
| C11 | **Design approved**: `docs/design/20261216T092837Z-steward-console.md` rev 2 (TypeScript + PostgreSQL 17, one Console program behind Caddy, the SDK's Console client as the single retry layer, accounts per C4, retention per C8). Hard budget **fails open** when the Console is unreachable. One-way doors recorded as `docs/adr/0001`–`0006`. | User, 2026-12-16: "let calls through", "approve" |
| C10 | **Supersedes C9: Console server stays TypeScript; database PostgreSQL 17.** Go dropped; SQLite dropped (company-web freeze + migration-cost evidence). | User, 2026-12-16: "OK just change DB to Postgre then" |
| C9 | ~~Superseded by C10~~ **Console server in Go, database PostgreSQL 17**; Steward (SDK) stays TypeScript; event format shared through `contracts/events/` fixtures tested on both sides. Overrides the agent's TypeScript recommendation. | User, 2026-12-16: "why not making the BE in Golang and the BE in PostgreSQL?", "I think I want to opt for Go. Do what necessary since we already moved Steward to its own repo" |
| C4 | **Accounts in v1, Phoenix-style** (option b; replaces C1's "no accounts, admin token"): auth **off by default** (localhost bind); when the installer turns it on: user accounts with two roles — **admin** (manages projects, ingest keys, users) and **member** (views everything); every member sees every project; key and user changes are audited per person; no OAuth/LDAP/SSO in v1. Adds to v1: login screen, users table, password hashing (Argon2id), sessions, a role check on every route, first-admin bootstrap. | User, 2026-12-16: "B" (recommended (b), accepted). |

## Open-source implications (rev 2, verified 2026-12-16)
- **Phoenix's pattern** (Arize Phoenix self-hosting docs, "Authentication"): deploys with authentication **disabled by default** (first try, or inside a private network); when enabled it has user management, role-based access, system and user API keys, and optional OAuth2/LDAP. Turning auth on blocks trace ingest until API keys exist. Langfuse (38.7k stars) has organisations, projects, users and roles from the start.
- So for an open-source console, "who uses one install" is the installer's choice, not ours: a solo developer runs it on their laptop; a small team shares one copy.
- **Butler itself can't be installed by others yet:** `package.json` has `"private": true` and `main: src/index.ts` (raw TypeScript, Node ≥ 24.12). Publishing Butler (built JS + types on npm) is a separate follow-up the console's adoption depends on; not part of console v1.
- Other open-source basics v1 must have: one-command start (`npx` / Docker), config by env with safe defaults (localhost bind), stable versioned schema + migrations, a README quickstart.

## Research annex (proven art)

From `~/Research/research_notes/Butler AI platform direction/platform_services_llmops.md` (verified 2026-12-15):
- **Langfuse** (MIT core, the default self-hosted trace UI): self-hosting needs Postgres + ClickHouse + Redis + S3 (+ web and worker). Concepts worth copying: projects with their own API keys; traces grouped into **sessions**; a trace tree/waterfall; cost dashboards by model and day; trace attributes set on every span for filtering. Too heavy to run for one person's projects; that weight is the reason D7 picked our own.
- **Phoenix** (ELv2, lighter): single-process with SQLite or Postgres. Copy the shape: one process, SQLite default, OTLP-native.
- **Every serious backend ingests OTLP**, so an OTLP receiver keeps the console open to non-Butler apps later.

What to copy, from where:
| Piece | From | Butler Console v1 |
|---|---|---|
| Project + per-project ingest key | Langfuse | yes |
| Sessions view (runs of one conversation) | Langfuse | yes (`sessionId` already on events) |
| Trace waterfall/tree with per-span cost | Langfuse / Phoenix | yes |
| Cost by day / model / agent | Langfuse dashboards | yes (reads exist) |
| Single process + SQLite | Phoenix | yes |
| Prompt management, evals, scores, datasets | Langfuse | no (waves 1–2) |

## Exploration

### Target scope — everything the Console needs (rev 3, proposal awaiting confirmation)
| # | Capability | Needs from Butler | Butler has it today? |
|---|---|---|---|
| T1 | Projects, per-project ingest keys, accounts with admin/member roles, audit of key/user changes, server deployment (C4) | `projectId` on events | yes (wave 0) |
| T2 | Monitoring: runs (live "running now"), trace tree with timing and per-call cost, sessions, errors, cost and tokens by day/model/agent, unpriced shown as unpriced | events schema v1, store reads | yes (wave 0) |
| T3 | Run content: messages, tool inputs/results, with redaction, on per project, retention per project | content events + redaction hook | no (wave 1 redaction; content events new) |
| T4 | Budgets and alerts per project: soft (alert) and hard (the SDK refuses calls once spent) | budget check read from the Console | partly (local hop/token budgets only) |
| T5 | Approvals inbox: approve / deny / edit a paused tool call | per-call approvals | no (wave 1) |
| T6 | Agent versions and aliases per project | versioned agent config | no (wave 2) |
| T7 | Eval results and regression gates per project | evals from traces | partly (3 evals, no trace link) |
| T8 | Reach: keys + budgets for apps calling `butler serve`; OTLP receiver for non-Butler apps | `butler serve` | no (wave 4) |

One design covers T1–T8 (data model, auth, navigation, API). Build order follows what Butler can emit: T1–T2 first, then each later row as its Butler feature lands.

### First delivery (was "What v1 is"; now the first slice of the target, not its boundary)
A **single-owner, self-hosted** web app (one person per install; anyone can install their own), with:
1. **Projects:** create (name, slug = `projectId`), list with today / 7-day / 30-day cost, runs, error rate; rotate the ingest key (shown once, stored hashed).
2. **Runs:** a project's runs, newest first, filters (status, agent, session, model, date); live "running now" rows.
3. **Run detail:** the trace tree with timing bars; per model call: model asked vs model that answered, attempts, tokens (incl. cached), cost or "unpriced"; per tool call: sizes, status, hook decisions.
4. **Sessions:** runs grouped by conversation.
5. **Usage:** cost and tokens by day, model and agent; unpriced calls counted visibly, never as 0.
6. **Retention:** per-project days to keep (default proposal: 90), pruned daily.

~~Not in v1: …~~ Superseded by C5 and the target scope table: these are later deliveries of the same design, not out of scope. Still out unless the user adds them: per-project permissions, OAuth/SSO.

### How data reaches the console (the main engineering choice)
| Path | How | Pros | Cons |
|---|---|---|---|
| **A. Push Butler events (recommended)** | new `consoleExporter({ url, key })` sink in Butler sends start + end events in batches to `POST /v1/events`; the console validates the key ↔ `projectId` and writes them through the same `SqliteTelemetrySink` | exact schema v1; start events give live "running now"; reuses the store and its reads as-is | a Butler-specific protocol |
| B. OTLP receiver | console accepts `/v1/traces`; apps use the existing `otlpHttpExporter` | standard; non-Butler apps could send too | end events only (no live runs); Butler fields come back from attributes, lossy for decisions; more mapping code |
| C. Read each project's SQLite file | console opens each project's DB path read-only | no network code | same machine only; not "register any project"; breaks when apps move to Postgres |
Recommendation: A for v1, with B as a later add-on when a non-Butler app needs it. Engineering choice; recorded for the plan, not asked.

### Where it lives
**Rev 5 note:** the user meant a copy of the whole of Butler as a new platform repo (parent brainstorm D8), not a Console-only repo. If D8 is accepted, the Console is a package inside that new repo, and the Rev 4 proposal below is superseded except for its point that deployed Consoles must accept older event schema versions.

**Rev 4 (2026-12-16, after the user asked about a separate repo with its own name) — proposal: its own repo and name.** Changed premises since C2: the Console is open source (C3), deployed on a server with accounts (C4), aims at the full end goal incl. non-Butler apps over OTLP (C5, T8) — a product, not a Butler demo. Evidence (gh api, 2026-12-16): Langfuse keeps the server (`langfuse/langfuse`, 38.7k stars) and the in-app SDK (`langfuse/langfuse-js`) in separate repos; Phoenix keeps server + its own client packages in one repo (`Arize-ai/phoenix`, 12.7k) but its in-app instrumentation in a separate repo (`Arize-ai/openinference`). In both, the code that runs inside apps lives apart from the server product; Butler is the in-app side. The contract between them is the **versioned event schema** (`TELEMETRY_SCHEMA_VERSION`, events over HTTP), not shared code: a deployed Console must accept events from apps pinned to different Butler versions anyway, whichever repo it lives in. Proposed shape: Butler publishes the schema as a JSON Schema file per version (plus its `consoleExporter`); the Console repo pins that file and runs a contract test against it; the Console has its own store (no import of Butler's runtime). Cost: a schema change is two PRs (Butler, then Console) instead of one; Butler needs no npm publish for this. Name: open, user's choice (candidates to be checked for GitHub/npm collisions).

Rev 1 text (superseded):
A new workspace package in the Butler repo, `console/` (server + UI), importing Butler's telemetry types and store. One version of the event schema, one CI. Alternative: its own repo (cleaner separation, but the schema then has to be published or pinned). Recommendation: same repo; it can move out later.

### Security shape (proposal)
- Ingest: per-project key, `Authorization: Bearer`; stored as sha256; a key only writes events whose `projectId` is its project (others refused and counted).
- UI/API: binds to 127.0.0.1 by default with auth off; turning auth on enables accounts with admin/member roles (C4). Design of the first-admin bootstrap and the no-login recovery path belongs to the system design.
- Bounded ingest: batch size cap, body size cap, schema-version check (unknown `v` refused with a clear error).
- **Server deployment (proposal, after the user said they will deploy on a server):** the console **refuses to start on a non-localhost address while auth is off** (avoids the "exposed with no login" failure; Grafana's default admin/admin is the counter-example); the first admin is created by a one-time setup token printed to the server log or a `console admin create` command, never a default password; TLS terminates at a reverse proxy (documented, not built in); login rate limiting; one container + one data volume with SQLite, backups via the SQLite backup API. Details belong to the system design.

### UI
Needs a sketch round (2 variants → user picks → 1:1 build) before the build plan's UI stage, per the user's standing rule. Variants likely differ on navigation (project-first sidebar vs a global runs feed with a project filter) and on the run detail (waterfall vs indented tree).

## Open questions

1. ~~**Accounts in v1?**~~ Answered: C4 (option b). (reopened by C3) (a) Auth off by default on localhost, a single admin token to expose it, accounts later; or (b) Phoenix-style: auth off by default, and when turned on, accounts with two roles (admin manages projects/keys/users; member views) — every member sees every project, no OAuth/LDAP yet. Recommended: (b), because open-source teams will try it together and adding logins to every route later costs more than now.
2. ~~**Should the console show what was said in a run?**~~ Answered by C5: yes, in scope, with redaction, per project. (Original wording:) Wave 0 events carry none of it, on purpose. Options: no transcripts in v1, runs show only timing, models, tokens, cost (recommended now; content comes with redaction in wave 1, opt-in per project); or yes, opt-in per project in v1, which pulls redaction forward.
3. ~~Same repo or its own repo?~~ Decided C7: a package inside the Steward repo.

## Next step
~~Design~~ done and approved (C11): `docs/design/20261216T092837Z-steward-console.md`. Next: the plan, its self-review, and a 2-variant sketch round for the UI (`ui-design-system`, greenfield path) before the UI stage is built.
