# `steward serve` — build plan (G8: the serve process, its run API, the OpenAI Responses adapter, its client)

- Brainstorm and binding decisions: `brainstorm/20261225T235403Z-steward-serve.md` (Decision log D1–D3, facts F1–F10).
  Owner, 2026-12-26: "go ahead as long as we don't settle for low and it's for the best of the project". Every choice
  below is the best option with its mainstream precedent named in one clause; no stage trims scope to save effort.
- Design inputs: `docs/design/20261216T092837Z-steward-console.md` §Reach (G8) ("`steward serve` … checks each caller key
  with `POST /v1/serve/authorize { key }` → `{ projectId, budget }` (cached 60 s) …"); platform brainstorm
  `brainstorm/20261215T064704Z-butler-ai-platform.md` lines ~100–115 and ~225–240 (F1: "OpenAI-compatible model endpoint,
  `POST /v1/agents/{alias}/runs`, and MCP; API keys with per-key budgets and rate limits"); the serve contract
  `contracts/serve/v1/README.md` (released in Console 0.7.0); phase-9 plan §6.4 and D13.
- Format follows `plans/20261224T143000Z-butler-console-v1-phase-9-plan.md` (r4, approved) and its review
  `reviews/20261224T143000Z-butler-console-v1-phase-9-plan-review.md`. This plan's review goes to
  `reviews/20261225T235403Z-steward-serve-plan-review.md`.
- Created 2026-12-26 (WIB). Premises read on `main` @ `4d8608c` (SDK 0.16.0, **Console 0.8.1**; released Console tags
  `console-v0.7.0` (shipped serve keys and the authorize route), `console-v0.8.0`, `console-v0.8.1`). The Console stages
  of this plan (S4, S5) therefore ship as **Console 0.9.0**.
- Status: **r5 — approved by the owner 2026-12-26** (see §20). Before approval: **r5 — ready for owner approval** (the review's "Diff check (r4)" says ready for owner approval with four Low
  findings N5–N8, all folded in; see "Fix pass (r5)"). r4 fixed the diff check (r3) (N1–N4; "Fix pass (r4)"). r3 fixed the first review (3 High, 6 Medium, 6 Low; "Fix pass (r3)"). r2 was the author's chunk 2: Probes p1–p3 replayed on Node 24.12.0
  (same results); live checks L1–L3 run against a running Console **0.7.0** (tag `console-v0.7.0`) and **0.8.1**
  (`main` @ `4d8608c`) on PostgreSQL 17.7; new probes p5 (slow clients) and p6 (run store at 10×); precedents checked
  against their sources (§2a). Items still open are in "Self-review, second pass (r2)".
- Evidence: `research/20261226-steward-serve-premises/` (probes `p1`–`p7b`, `l-live.mjs`, outputs under `out/` per Node
  version, source excerpts under `out/precedents/EXCERPTS.md`, `MANIFEST.sha256`); the reviewer's replays and probes
  r1/r2 under `research/20261226-steward-serve-review/`.

## Revision history

| Rev | Date | What changed |
|---|---|---|
| r1 | 2026-12-26 | First draft (chunk 1): inputs read, probes p1–p4, full draft, author's self-review. Three probe results shape the plan: **p1** the MCP client in the SDK's existing dependency lists and calls tools over stdio and streamable HTTP, times out with `McpError -32001`, and honours an `AbortSignal`; tool names `server.tool` fail the provider tool-name rule `^[a-zA-Z0-9_-]{1,64}$`, `server__tool` passes (D6). **p2** the released Console keeps an unknown `caller` block on a v1 event and stores it in `spans.attrs`, but `usage` has no column for it and the value is not validated (D14). **p3** the official `openai` JS client (7.82.1) against a stub: request shapes, the ten stream event names it surfaces, `NotFoundError` with `code: model_not_found` from an OpenAI-shaped 404, and **no `Idempotency-Key` on its POSTs while retrying by default** (D11) |
| r2 | 2026-12-26 | Chunk 2. **L1–L3 live** on Console 0.7.0 and 0.8.1: authorize answers, cache headers and refusals as the contract says; `caller` lands in `spans.attrs` of the run AND model span, `usage` gets nothing; no `keyBudget`/`limits` in either release; both stop at migration 10, so S4's is `0011` (§2). **MCP SDK version corrected:** the lockfile resolves 1.32.3; the 1.32.2 seen in r1 is the main checkout's stale install (§2). **Provider block corrected** to the router's registry v2 (§6.4). **p5 changed D22:** Fastify sets `requestTimeout` 0 and Node checks `headersTimeout` only every 30 s, so a 3 s headers deadline let a dripping client stay 12 s+; a 500 ms check interval cut it at 3.0 s with `408`; a never-reading SSE client grew the write buffer to 1.89 MB in 6 s with no cap. **p6 changed §7/§8:** measured bytes per row; run-event retention cut from 7 days to 24 h after the run ends. **Precedents** quoted or marked (§2a): GitHub-404 and LiteLLM per-key settings not yet quoted; Agent Protocol's join streams only new output, so `Last-Event-ID` replay rests on WHATWG SSE. Pitfalls walk applied (§15a). S0 list complete (§11) |
| r3 | 2026-12-26 | Fix pass for the independent review (3 High, 6 Medium, 6 Low): release baseline 0.8.1 → Console 0.9.0 and `compat-081.sh` (H1); top-level `requestTimeout` + connection caps, probed (H2); `store: false` leaves no content anywhere (H3); stdio env exact key set (M1); honest rollback (M2); spend split + `INCLUDE (cost_usd, budgeted)` (M3); waiter caps (M4); `redactText` on stored text (M5); precedents quoted (M6); L1–L6. See "Fix pass (r3)" |
| r4 | 2026-12-26 | Fix pass for the diff check (r3): every holding route has a stated maximum and a socket timeout above it, the adapter's non-stream call holds for the agent's wall clamped to 540 s, retries attach by `Idempotency-Key` and a keyless dropped hold cancels its run (N1, p8); unstored-run gaps closed: approval args listed, `ContentOptions.skip` added to S1, native `store:false`+`background` refused, unstored waits never answer 202, unstored runs fail on restart, `metadata` not stored (N2); `STEWARD_SERVE_TRUST_PROXY` is a CIDR list with a per-peer exemption and a warning (N3, p9); `unsupported_parameter` cited from OpenAI's own answers, secondary (N4). See "Fix pass (r4)" |
| r5 | 2026-12-26 | Last fix pass (diff check r4, all Low): non-stream cap answers `incomplete_details: { reason: null }` + `steward: { stopReason: 'max_hold' }` (N5, reviewer r5); nginx's 60 s `proxy_read_timeout` named and a retry-storm warning (N6); one trust-list parser with stated bounds, proved against both matchers (N7, p10); the 409 departure from the IETF draft and Stripe stated, and waiters free their slot on disconnect instead of replacing live holders (N8). See "Fix pass (r5)" |

## 1. Decisions this plan builds on

| Id | Decision | Source |
|---|---|---|
| D1 | Agents and tools from **both** a TypeScript entry file (`steward serve ./agents.ts`, the base) and a built-in config entry used by the image when no file is given (agents by Console alias via `agentLoader`, tools from MCP servers in the config); the SDK gains an MCP client | brainstorm D1 (owner) |
| D2 | First release speaks a **native run API** (Agent Protocol-shaped: sessions, runs with wait, SSE stream, cancel, get, re-join) **and an OpenAI Responses-compatible adapter** (agent named as the model); MCP and A2A later, each on a named trigger | brainstorm D2 (owner) |
| D3 | Console **optional**. Without: loopback-only with no auth, or one static key from an env var; budgets and approvals need a Console and serve says so at startup. With: serve keys via `POST /v1/serve/authorize`, project budget, approvals, traces, agent versions | brainstorm D3 (owner) |
| C3 | Open source, installed by others: safe defaults, documented limits | Console brainstorm |
| C11 | The budget guard fails **open** when the Console is unreachable | owner |
| Serve v1 contract | Cache `active: true` ≤ 60 s, `active: false` ≤ 5 s, keyed by SHA-256 of the presented key, never log either key; do not cache 4xx/503 as about the key; on 503 keep the last known answer | `contracts/serve/v1/README.md` |
| Events v1 rule | Adding an optional field keeps `v: 1`; a rename or removal needs `v: 2`; fixtures under `contracts/events/v1/` change in the same commit | `contracts/events/README.md`, butler rules |
| Telemetry rules | Events carry no content; observers never throw; interceptors fail closed; an unknown price is `null` | `docs/telemetry.md` |
| Arc E13 | The Console server imports SDK runtime values only through `package.json` subpaths | arc plan |
| Phase 8 D21 | A migration ships a `.down.sql`; `migrate --down-to` is the recommended rollback | phase-8 plan |

## 2. Verified facts (`main` @ `4d8608c`) and probe results

Code read for this plan:
- **Bins today:** `steward-mcp`, `steward-prices`, `steward-eval` (`package.json` `bin`), each a thin `bin/*.ts` over
  `src/`. There is no `steward` bin. `bin/` is not type-checked (tsconfig covers `src/`, `test/`, `demo/`), so the
  serve bin stays thin (butler rule). (`out/p4-repo-facts.txt`)
- **Fastify is a dev dependency of the SDK** (`devDependencies.fastify ^5.12.10`; not in `dependencies`). The
  conversation API and `mountMcp` take the HOST's Fastify instance. A serve process that owns its HTTP server needs
  Fastify as a **runtime** dependency of the SDK (§16). The Console server already depends on `fastify ^5.12.10`.
- **No MCP client in the SDK:** `git grep -c sdk/client -- src bin` = 0. The dependency `@modelcontextprotocol/sdk`
  (`^1.32.3` in `package.json`) ships `client/{index,stdio,streamableHttp,sse,websocket}.js`.
  **Version (r2, corrected):** `pnpm-lock.yaml` resolves `1.32.3(zod@4.6.7)` for the root importer (lines 14–16, 514,
  2412). The 1.32.2 that r1 read was the main checkout's **stale `node_modules`** (it also lacks `@bufbuild/protobuf`,
  so Console 0.8.1 does not start from it; a fresh `--frozen-lockfile` worktree does). No plan change: S1's builder runs
  the butler "stale installs" check (delete `node_modules`, frozen install, check versions) before its gates. The
  transport takes a `fetch?: FetchLike` option (`client/streamableHttp.d.ts:81` in the installed SDK; reviewer
  confirms on 1.32.3), which S1 uses for the address guard (§12a).
- **The conversation API has no auth** (no `onRequest`/`preHandler` in `src/transport/conversation.ts`), keeps
  `activeTurns` in a **module-level** `Map` (`conversation.ts:156`, shared by every registration in the process),
  answers `{ error }` bodies without a contract, and has no SSE ("no SSE anywhere", file header). Serve does not mount
  it; it reuses `runLoop`, `ToolRegistry`, `Storage` and the telemetry hooks directly (D2).
- **Loop events:** `TurnEvent.type` ∈ `turn.start | provider.response | turn.end | turn.error | turn.delta | turn.tool`
  (`src/loop.ts:80-84`); `onDelta`, `onTool({ phase: 'call'|'result', name, invocationId, arg, result, isError })`
  (`loop.ts:111-120`). Telemetry events (`src/telemetry/events.ts`): `run.*`, `model.*`, `tool.*`, `workflow.*` with
  `EventBase { v, ts, projectId, traceId, spanId, parentSpanId?, runId, sessionId?, agent? }`. The run API's SSE events
  reuse these names (§6.2).
- **Sessions:** `SessionRow { id, parent_session_id, depth, user_id, title, status, created_at, updated_at, tokens_in,
  tokens_out }` (`src/memory/contract.ts:4-16`). `user_id` carries the caller principal (D9).
- **Durable turn engine is SQLite-only:** `event-sink.ts:10` and `execution-authority.ts:24` import `better-sqlite3`.
  `PostgresStorage` exists (`src/memory/postgres.ts`). (`out/p4-repo-facts.txt`)
- **Agent loader:** `agentLoader({ url, key, agentId, alias, fallback?, refreshMs? })` → `ready()`, `current()` (one
  deep-frozen snapshot per run), `close()`; `AgentConfig { systemPrompt, model, tools (names), params }`;
  `allowTools(tools, snapshot)` filters the app's tool list (`src/console/agents.ts:20-41, 96-107, 167`). One loader per
  agent (it is keyed by `agentId` + `alias`).
- **Approvals:** the `steward.approvals` interceptor long-polls the Console and, on the run's abort signal, sends
  `DELETE /v1/approvals/:id` and denies (`src/console/approvals.ts:1-19, 240-300`). It has **no callback** a host can use
  to learn "a call is waiting for a person": serve needs one to show `waiting_approval` (D12, additive SDK API).
- **Exporter:** `consoleExporter({ url, key, budget?, approvals?, content? })` → `observe`, `interceptors`, `budget`
  (last read state), `flush()`, `close(deadlineMs)` (`src/console/exporter.ts:42-150`).
- **Authorize route (released in 0.7.0, unchanged in 0.8.1 per L1):** caller = the serve process's own `ingest` key; body `{ key }` ≤ 1,024 bytes;
  `200 { active: true, projectId, keyId, budget }` or `{ active: false }` for every refusal; one constant-time path;
  logs the caller key id and `active` only (`console/server/src/serve/routes-v1.ts:1-104`).
- **Usage rows:** `usage (project_id, span_id, trace_id, run_id, session_id, agent_id, agent_version, provider, model_id,
  model, *_tokens, cost_usd, priced, ts, received_at)` plus **`budgeted boolean`** (phase 9: what the hard stop can stop;
  present on 0.7.0 and 0.8.1, `out/L2-db-*.txt`); indexes `usage_received (project_id, received_at)` and
  `usage_run (project_id, run_id)` (`0002_telemetry.sql:14-23`). **No key id.** The budget sums usage per project
  (`budget/spend.ts:33,53`: `spentText` = all spend, `budgetedText` = `sum(cost_usd) FILTER (WHERE budgeted)`, the
  part the hard stop counts; the API's `spentUsd` is the budgeted part and `allSpentUsd` the whole, contract README).
- **Ingest schema is loose:** "Per type a Zod 4 `looseObject`: unknown fields are kept" (`ingest/schema.ts:1-4`);
  `attrsOf` stores every non-envelope field in `spans.attrs` (`ingest/write.ts:46-47`).
- **SSRF guard:** `console/server/src/webhooks/ssrf.ts` (`net.BlockList`; IPv4 private/loopback/link-local/CGNAT/…
  refused; IPv6 only `2000::/3` minus translation/documentation ranges; parse errors never rethrown because the URL
  rides in `input`). It lives in the Console server, not in the SDK.
- **Sketch A** draws serve keys (phase 9, `sketches/console/src/reach.js`: "S2 key scope serve + one-time secret +
  revoked row"), but **not** a caller column on runs, per-key spend or a per-key budget/limit editor. Those need a
  sketch round before their UI stage (stage S0, §11).
- **Console image workflow** (`.github/workflows/console-image.yml`): amd64+arm64, push on `main` → `edge` +
  `sha-<commit>`, tag `console-v*` → `X.Y.Z`, `X.Y`; never `latest`; actions pinned by commit; one build-provenance
  attestation; SDK `v0.x` tags do not trigger it. The serve image mirrors it (§12f).

Probe results (`research/20261226-steward-serve-premises/out/`; Node 24.24.0; 24.12.0 replay is chunk 2):

| Probe | Question | Result |
|---|---|---|
| **p1** `p1-mcp-client.mts` | Can the SDK's existing MCP dependency act as a client over stdio and streamable HTTP? What do errors, timeouts and aborts look like? | Yes. Stdio connect 107 ms; `listTools` returns JSON Schema `inputSchema` (draft-07) ready for `ProviderTool`; `callTool` result `{ content: [{ type: 'text', text }] }`; a tool error is `{ isError: true, content }` (not a throw); request timeout → `McpError` code `-32001` "Request timed out"; `AbortSignal` → `McpError` "-32001: AbortError"; calling an unknown tool does **not** throw (returns a result). Streamable HTTP (stateless server, the `mountMcp` shape) lists and calls with a bearer header. Two servers both exposing `search` collide; `docs.search` fails `^[a-zA-Z0-9_-]{1,64}$`, `docs__search` passes |
| **p2** `p2-ingest-caller-field.mts` | Does the released Console accept an extra `caller` block on a v1 event, and where does it land? | Accepted; kept verbatim; lands in `spans.attrs` (`{ ms, hops, caller: { keyId } }`); **a wrong-typed `caller` (`"not-an-object"`) is also accepted**, so the Console must validate it before trusting it (D14) |
| **p3** `oai/p3-openai-responses.mjs` | What does the official `openai` JS client (7.82.1) send and expect on `/v1/responses`? | Body is the plain params object (`model`, `input` string or message array, `previous_response_id`, `instructions`, `temperature`, `tools`, `store`, `metadata`, `stream`, `conversation`); headers `Authorization: Bearer <key>`, `accept-encoding: gzip, deflate`, `x-stainless-retry-count`, **no `Idempotency-Key`**; stream iteration surfaces `response.created, response.in_progress, response.output_item.added, response.content_part.added, response.output_text.delta ×n, response.output_text.done, response.content_part.done, response.output_item.done, response.completed`; `responses.stream().finalResponse()` resolves from `response.completed` and the deltas; a 404 `{ error: { message, type: 'invalid_request_error', param: 'model', code: 'model_not_found' } }` becomes `NotFoundError` with `status/code/type/param` |
| **p4** `out/p4-repo-facts.txt` | Bins, Fastify placement, MCP SDK version, durable-engine store, conversation-API auth, SSRF guard location | As listed in the code facts above |

Live checks against released Consoles (`l-live.mjs`; logins off on loopback; outputs `out/L-live-c070.json`,
`out/L-live-c081.json`, `out/L2-db-*.txt`). Both releases answered **identically**:

| Check | 0.7.0 | 0.8.1 |
|---|---|---|
| L1 active serve key | `200 { active, projectId, keyId, budget }`, `Cache-Control: private, max-age=60` | same |
| L1 unknown key / an ingest key checked | `200 { active: false }`, `max-age=5` | same |
| L1 bad shape / 2,000-byte body / gzip | `400 SERVE_INVALID`, `413 BODY_TOO_LARGE`, `415 UNSUPPORTED_MEDIA_TYPE`, no `Cache-Control` | same |
| L1 no caller key / a serve key as caller | `401 KEY_INVALID` / `403 KEY_SCOPE` ("this key is a serve key … it cannot send data") | same |
| L2 `caller` on `run.start`, `model.end`, `run.end` via `POST /v1/events` | `200 accepted: 3`; `spans.attrs` of the run and the model span hold `caller.keyId`; the `usage` row has no key column | same |
| L3 `keyBudget` / `limits` in the answer | absent (fields: `active, projectId, keyId, budget`) | absent |
| Migrations at `/readyz` | 10 | 10 |

Two more facts from L2: the ingest ack carries the project's `budget` block (so the exporter's guard sees spend
after every batch), and a serve key can never send events (403), so the `caller` field can only come from the
project's own serve process with its ingest key.

Probes added in r2: **p5** (`oai/p5-slow-clients.mjs`): Fastify 5 defaults on Node 24.24 are `headersTimeout` 60 s,
`requestTimeout` **0**, `keepAliveTimeout` 72 s, `maxRequestsPerSocket` 0; with `headersTimeout` 3 s and Node's default
30 s `connectionsCheckingInterval`, a client dripping one header line per 500 ms was **still open at 12 s**; with a 500
ms interval it got `408` at **3.0 s**. A client that never reads an SSE stream grew the server's write buffer to
**1.89 MB in 6 s** (no cap); a 1 MiB cap destroyed the stream at 1.05 MB. **p6** (`p6-store-seed.mts`, Node 24.24 only,
§8): 300,000 runs + 400,000 events on SQLite and PostgreSQL 17.7. Node 24.12 replay of p1–p3: identical results apart
from timings (`out/*.node24.12.json`).

### 2a. Precedents checked (sources fetched 2026-12-26, excerpts in `out/precedents/`)

| Cited for | Source | Quoted line | Status |
|---|---|---|---|
| D10, OQ2 (`interrupted`, join) | Agent Protocol README, `github.com/langchain-ai/agent-protocol` | "List threads by status (idle, interrupted, errored, finished)"; join: "Only output produced after this endpoint is called will be streamed" | verified; serve's replay from `Last-Event-ID` goes **beyond** Agent Protocol and rests on WHATWG SSE |
| D18, D10 replay | WHATWG HTML §9.2 Server-sent events, `html.spec.whatwg.org/multipage/server-sent-events.html` | section "9.2.4 The `Last-Event-ID` header" | verified (section exists; the reconnection text is for the reviewer to quote) |
| D8 stdio env | MCP TypeScript SDK 1.32.3 `dist/esm/client/stdio.js` (installed) and `src/client/stdio.ts` (v1.x) | spawn uses `env: { ...getDefaultEnvironment(), ...this._serverParams.env }`; the default list is `HOME, LOGNAME, PATH, SHELL, TERM, USER` on POSIX | **r3 corrected (M1):** an explicit env does NOT replace the default list, it is merged over it (reviewer probe r1: explicit `{ PATH }` → child keys `HOME LOGNAME PATH SHELL TERM USER`; the same keys passed as `undefined` → `PATH` only; 24.24 and 24.12; a planted `STEWARD_CONSOLE_KEY` absent in both) |
| D7 tool pinning | Invariant Labs, "MCP Security Notification: Tool Poisoning Attacks" | "Rug pull: a malicious server can change the tool description after the client has already approved it"; "Clients should pin the version of the MCP server and its tools … using a hash or checksum" | verified |
| D6 naming | Claude Code MCP docs, `docs.anthropic.com/en/docs/claude-code/mcp` | "The full form is `mcp__plugin_<plugin-name>_<server-name>__<tool-name>`, where any character outside A-Z, a-z, 0-9 …" | verified (the `__` separator) |
| D11 | Stripe API, idempotent requests | "`Idempotency-Key: …`"; "Stripe automatically removes keys after they're at least 24 hours old" | verified |
| D11 | IETF `draft-ietf-httpapi-idempotency-key-header-07` (15 Oct 2025) | "an attempt to reuse an idempotency key with a different request payload, the resource SHOULD reply with a HTTP 422" | verified |
| D11 (client retries) | `openai-node` README | "Certain errors will be automatically retried 2 times by default … Connection errors …, 408 Request Timeout, 409 Conflict, 429 Rate Limit, and >=500" | verified; the README names no idempotency option (p3: no key sent) |
| D17 | RFC 5861 §4 | "when an error is encountered, a cached stale response MAY be used to satisfy the request, regardless of other freshness information" | verified |
| OQ2 | Temporal docs, Activity Definition | "Temporal recommends that Activities be idempotent … designed to be safely executed multiple times" | verified |
| D9 (404 not 403) | GitHub REST docs, "Authenticating to the REST API" (`docs.github.com/en/rest/authentication/authenticating-to-the-rest-api`, fetched 2026-12-26) | "If you try to use a REST API endpoint without a token or with a token that has insufficient permissions, you will receive a 404 Not Found or 403 Forbidden response." | **partly verified**: GitHub does answer 404 for resources a token may not see; the page does not state the reason. The choice stands on its own: a 403 tells a guesser the id exists |
| D15, OQ1 (per-key budgets, rpm, parallel) | LiteLLM docs, "Virtual Keys" (`docs.litellm.ai/docs/proxy/virtual_keys`, fetched 2026-12-26) | "Next Steps - Set Budgets, Rate Limits per Virtual Key … See Key budgets and Rate limits to set budgets and rate limits on a virtual key"; "`max_parallel_requests` … Max number of requests that can be made in parallel"; "The owner's tpm_limit and rpm_limit apply to the key whenever they are set"; key answers carry `"max_budget"` | **verified** (r3, M6) |
| §6.3 `store` and 30-day run rows | `openai` 7.82.1 type docs (`resources/responses/responses.d.ts`, installed in the probe folder) | "Whether to store the generated model response for later retrieval via API. Defaults to true when omitted. If set to true, response data will be stored for at least 30 days" | **verified** (r3, H3): `store: false` = not kept for later retrieval; 30 days for stored responses |
| §6.3 `unsupported_parameter` | OpenAI's own API answer, quoted in **secondary sources** (r4, N4): `github.com/openai/openai-python/issues/2072` (opened 2025-02-02, fetched via the GitHub API 2026-12-26) and the OpenAI community thread "O3-mini Unsupported parameter: 'temperature'" (`community.openai.com/t/o3-mini-unsupported-parameter-temperature/1140846`, 2025-03-11, search snippet) | "Unsupported parameter: 'temperature' is not supported with this model.", 'type': 'invalid_request_error', 'param': 'temperature', 'code': 'unsupported_parameter'" | **verified (secondary)**: the API reference page does not list error codes, but the live API answers this exact shape for a parameter a model does not take; serve answers the same `400 { error: { message: "Unsupported parameter: '<param>' is not supported with this agent.", type: 'invalid_request_error', param, code: 'unsupported_parameter' } }`, fixture `contracts/run-api/v1/openai/error-unsupported-parameter.json` copied from the issue's body |
| N1 holds, client behaviour | `openai-node` README (fetched 2026-12-26) and p8 | "Requests time out after 10 minutes by default"; p8: `maxRetries` 2, `timeout` 600,000 ms; a reset first attempt is retried with the same body and `x-stainless-retry-count: 1`; a client timeout is retried twice (3 requests); the `idempotencyKey` request option is **not** sent; an explicit `Idempotency-Key` header is sent on every attempt | **verified** (probe) |
| N1 `202` at the wait clamp | RFC 9110 §15.3.3 | "The 202 (Accepted) status code indicates that the request has been accepted for processing, but the processing has not been completed … without requiring that the user agent's connection to the server persist" | **verified**; with Agent Protocol's background run + poll/join (above) |
| D5 `${env:NAME}` | VS Code "Variables reference" (`code.visualstudio.com/docs/reference/variables-reference`, fetched 2026-12-26) | "You can reference environment variables with the ${env:Name} syntax. For example, ${env:USERNAME} references the USERNAME environment variable." | **verified** (r3, M6) |

Protocol facts from documents: Agent Protocol (`langchain-ai/agent-protocol`,
MIT): threads, runs (`/runs/wait`, `/runs/stream`, background runs, `GET /runs/{id}`, cancel, join stream), run
statuses incl. `interrupted`; the WHATWG HTML SSE section (`id:` lines and `Last-Event-ID` reconnection); the IETF
draft `httpapi-idempotency-key-header` and Stripe's `Idempotency-Key`; OpenAI Responses API reference (background mode,
`POST /v1/responses/{id}/cancel`, `GET /v1/responses/{id}`, `conversation`, error object).

## 3. Objective and done-when (phase level)

**Objective.** An app in any language calls a Steward agent over HTTP, with that agent's tools, the project's budget,
approvals, traces and versions when a Console is configured, and safely without one.

Done when (each item is proven by a stage's tests and, where marked, by a live check):
1. `steward serve ./agents.ts` starts a process that serves the agents a TypeScript entry file exports (S2).
2. `steward serve` with no file (the image) serves agents named by Console alias, with tools from the MCP servers in
   its config, stdio and streamable HTTP (S1, S3).
3. A caller creates a session, runs an agent in `wait`, `stream` (SSE) and `background` mode, gets, cancels and
   re-joins a run (resuming its SSE stream from `Last-Event-ID`), and never reads another caller's session (S2).
4. The official `openai` client (JS in the S3 tests; Python in a CI step that validates the adapter's fixtures with the
   pinned `openai` Python package, r5) uses an agent with
   `model: "<agent>"`, `previous_response_id`, `stream: true`, `background: true`, and gets OpenAI-shaped errors (S3).
5. Auth: no auth only on a loopback bind (a public bind without auth refuses to start); one static key; serve keys
   checked through the released `POST /v1/serve/authorize` with the contract's cache rules, fail-closed on identity
   and fail-open on budget (S2, live checks L1 against running Consoles 0.7.0 and 0.8.1).
6. Per-key rate and concurrency limits in serve; per-serve-key spend shown in the Console and a per-key monthly budget
   enforced (S2, S4, S5; OQ1).
7. A run waiting for a person shows `waiting_approval` on `GET` and an `approval.waiting` SSE event (S1, S2).
8. A restart leaves every run in a stated state (queued runs restart; running ones become `interrupted` and can be
   resumed) on both SQLite and Postgres (S2; OQ2).
9. A published, attested image `ghcr.io/mainactordev/steward-serve` for amd64 and arm64, an OpenAPI file, a thin TS
   client, `docs/serve.md`, a README docs-table row, CHANGELOG entries and a ROADMAP update (S3, S6).

## 4. Scope, stages and PR boundaries

| Stage | PR | What | Depends on | Release |
|---|---|---|---|---|
| S0 | — (sketch branch) | Sketch round in sketch A: caller (serve key) column and filter on Runs, per-key spend and the per-key budget/limits editor on the project's keys table, the run page's caller line; owner pick | plan approval | — |
| S1 | PR 1 | SDK: MCP client tool source (`mcpTools`), address guard moved to an SDK subpath, approvals `onWait`/`onSettle` callbacks, optional `caller` on events (+ fixtures) | — | in SDK 0.17.0 |
| S2 | PR 2 | SDK: `src/serve/` core — entry-file contract `defineServe`, run manager and run store (SQLite + Postgres), native run API + SSE, auth modes (none-on-loopback, static, Console serve keys), limits, `steward` bin with `serve`, `contracts/run-api/v1/` + OpenAPI | S1 | in SDK 0.17.0 |
| S3 | PR 3 | SDK: OpenAI Responses adapter (+ `/v1/models`, conversations), config entry (`steward-serve.json`, zod), the TS client subpath `./serve/client` | S2 | in SDK 0.17.0 |
| S4 | PR 4 | Console server: migration `0011_serve_callers` (usage `serve_key_id`, per-key budget and limits on `project_keys`, index with `INCLUDE (cost_usd, budgeted)`), writer fills `serve_key_id` from a validated `caller`, authorize answer gains optional `keyBudget` and `limits` blocks (v1 additive), reads (runs filter, per-key spend), `compat-081.sh` + its `check.yml` step | S1 (events fixture) | **Console 0.9.0** |
| S5 | PR 5 | Console web: the S0 pick 1:1 | S0 pick, S4 | **Console 0.9.0** |
| S6 | PR 6 | Serve image + workflow `serve-image.yml`, `docs/serve.md`, README row, CHANGELOG, ROADMAP, release SDK `v0.17.0` and the image | S1–S3 | SDK 0.17.0 + image 0.17.0 |

Order: S1 → S2 → S3 → S6 (SDK release) can ship before S4/S5; serve detects a Console without `keyBudget` (0.7.0–0.8.1, proven by L3) and
says at startup that per-key budgets are off (§17). S0 runs in parallel with S1. S4 starts after S1 merges (it needs
the events fixture with `caller`). If OQ3 picks npm publishing, stage S7 (built JS + types, `private: false`) comes
before S6's release.

## 5. Engineering decisions

| # | Decision | Precedent | Why not the cheaper option |
|---|---|---|---|
| D4 | **Entry file** exports `default defineServe({ agents, tools?, provider, storage?, mcpServers?, hooks? })`; `defineServe` is an identity function that only types the object | Vite/Vitest `defineConfig`, Mastra `new Mastra({ agents })` | a bare object export loses editor types and the startup check's error positions |
| D5 | **Config entry** is JSON (`steward-serve.json`, `--config` or `STEWARD_SERVE_CONFIG`) validated by a **zod 4** schema with `version: 1`; MCP servers in the de facto `mcpServers` shape (`command`/`args`/`env`/`cwd` or `url`/`headers`); `${env:NAME}` interpolation for secrets, only inside string values | the Console's `config.ts` (zod); Claude Desktop / Cursor / VS Code `mcp.json`; VS Code's `${env:NAME}` | YAML would add a runtime dependency and a second format; a hand parser repeats what zod already does in the repo |
| D6 | **MCP tool names** are `<server>__<tool>` (p1: dots fail the provider name rule); a name over 64 chars, a collision with a code tool or another server's tool, or a server name outside `^[a-zA-Z0-9-]{1,24}$` **refuses startup** (`SERVE_TOOL_COLLISION`, `SERVE_TOOL_NAME`) | Claude Code's `mcp__<server>__<tool>` | silently renaming or letting the later one win changes what the model calls without anyone noticing |
| D7 | **MCP tool list is fixed at startup**; a later `notifications/tools/list_changed` is logged and ignored; each tool's description+schema hash is logged at startup | Invariant Labs: "Clients should pin the version of the MCP server and its tools … using a hash or checksum" (§2a) | following live changes lets a compromised server swap a tool's meaning mid-deployment |
| D8 | **Stdio trust (r3, M1):** the command runs with no shell and a fixed `cwd`; its env is **exactly** the keys the config lists plus `PATH`: S1 passes every key of the SDK's default list it should not inherit (`HOME, LOGNAME, SHELL, TERM, USER` on POSIX; the Windows list on Windows) as `undefined`, because the SDK merges its default list under the explicit env (§2a). The serve process's own env (Console key, provider keys) is never passed. The child still runs as the serve process's OS user, so it can read whatever that user can (docs say so plainly); the image runs as a non-root user with no home secrets | MCP SDK's own `DEFAULT_INHERITED_ENV_VARS` design (an allow-list, §2a); OCI non-root images | inheriting the full env hands the Console ingest key and provider keys to every MCP child |
| D9 | **Session ownership:** each session and run stores the caller principal (`key:<keyId>` for a serve key, `static`, `local`) in `user_id`; any other principal gets **404** `NOT_FOUND`, never 403 | no precedent quoted yet (§2a); sound on its own: a 403 tells a guesser the id exists | 403 confirms the id exists to a caller who guessed it |
| D10 | **Run modes:** `wait` (answer in the body), `stream` (SSE), `background` (202 + poll/join); every run gets an id and is re-joinable while its events are retained (24 h after it ends); re-join **replays** missed events from `Last-Event-ID`, which Agent Protocol's join does not (it streams only new output, §2a) | Agent Protocol runs (`/runs/wait`, background + join); WHATWG SSE `Last-Event-ID` for the replay | wait-only breaks on proxies with 60–100 s idle timeouts for long agent runs |
| D11 | **Idempotent create:** `Idempotency-Key` header on `POST …/runs`, `POST /v1/sessions`, `POST /v1/responses`; r4 (N1): a replay of a create **still in flight attaches to it** in its own mode (a `wait`/non-stream create holds for the same run within its remaining hold; a `stream` create re-joins its events; a `background` create answers the same `202`) instead of `409 IDEMPOTENCY_IN_PROGRESS` (dropped from §13d), because the official client retries a reset or timed-out request with the same body and header (p8) and also retries `409` (README), so a `409` only burns its retries; key + caller + body hash stored 24 h; replay returns the first answer; same key with another body → `422 IDEMPOTENCY_MISMATCH`; a create still in flight → attaches (r4, above). **This departs from both precedents D11 cites (r5, N8):** the IETF draft says "If the request is retried, while the original request is still being processed, the resource SHOULD reply with an HTTP 409" (`out/precedents/EXCERPTS.md`, IETF draft-07 row), and Stripe answers 409 too. Why serve departs: the official client retries a 409 within seconds (README) and the run it would wait for can last minutes, so a 409 burns the client's two retries and ends in an error while the run finishes unseen; attaching gives the caller the one run's answer. The draft's SHOULD permits a reasoned exception; `docs/serve.md` states the difference for clients written against Stripe semantics. An attaching create takes over nothing: it is one more waiter on the run (counted in the waiter caps), and the original holder, if still connected, keeps holding. The OpenAI client sends no key but retries twice by default (p3, p8), so the docs tell adapter users to pass the header through `defaultHeaders` or per-request `headers` (the `idempotencyKey` option is not sent, p8) | Stripe `Idempotency-Key`; IETF draft `httpapi-idempotency-key-header` | without it a client retry after a dropped answer starts a second paid run with its tool side effects |
| D12 | **Approvals surface:** `ApprovalsOptions` gains optional `onWait(info)` / `onSettle(info)` (approval id, tool name, run id, span id, expiresAt, outcome); serve maps them to run state `waiting_approval` and SSE `approval.waiting`/`approval.settled`; args are not sent to the caller | A2A `input-required` task state; Agent Protocol `interrupted` + join | polling the Console from serve for state duplicates the gate and adds a second key path |
| D13 | **Run store** is a new `RunStore` contract with SQLite and Postgres implementations (`steward_serve_runs`, `steward_serve_run_events`, `steward_serve_idempotency`), the same dual-backend shape as `SqliteStorage`/`PostgresStorage`; one serve process owns a store (a lease row refuses a second process on the same store, `SERVE_STORE_LEASED`) | LangGraph Agent Server (Postgres for threads/runs; in-memory/SQLite for dev) | porting the SQLite-only durable turn engine (F7) to Postgres is a larger change whose queue/steer model serve does not use; memory-only loses every run on restart |
| D14 | **Caller on events:** optional `caller?: { keyId: string }` on `EventBase` (v1, additive), set only for serve-key callers. The Console validates it (`^[0-9a-f]{16}$` and a `serve` key of the event's project) before writing `usage.serve_key_id`; an invalid one is dropped to `attrs` only | the v1 change rule; LiteLLM's per-key spend logs | trusting the field unvalidated lets a buggy or hostile serve charge another key (p2 shows anything is accepted today) |
| D15 | **Rate and concurrency limits in serve:** token bucket per caller (runs/minute, burst) + concurrent runs per caller + concurrent runs per process + SSE streams per run/caller/process + **waiters per caller and per process (r3, M4)**; every cap is checked before any store or DB work; over → `429 RATE_LIMITED`/`SERVE_BUSY` with `Retry-After` | LiteLLM per-key `rpm_limit`/`max_parallel_requests` (quoted, §2a); the Console's own per-key `TokenBucket` and long-poll caps | relying on a reverse proxy leaves the open-source default unprotected and can't key on the serve key id |
| D16 | **Budgets:** the project budget comes from the exporter's guard (`budget: true`, same project as the serve key); per-key budget from the authorize answer's optional `keyBudget` (S4). A hard state refuses new runs at admission (`429 BUDGET_EXCEEDED`, `Retry-After` to the period end) and denies model calls inside running runs (existing deny path). Console unreachable → last known state, calls allowed (C11) | GCP/AWS budget hard caps act on new spend; OpenAI `insufficient_quota` 429 | checking only at admission lets one long run overspend by its whole budget |
| D17 | **Identity fails closed, budget fails open:** unknown key + Console unreachable → `503 AUTH_UNAVAILABLE` with `Retry-After`; a key with a cached `active: true` keeps working on 503/network errors for at most `STEWARD_SERVE_STALE_IF_ERROR_S` past its 60 s expiry (r3, L2: **default 600, range 0–3,600**; 0 = refuse as soon as the 60 s cache ends), then is refused. Worst-case revocation delay during a Console outage = 60 s + that value (default 11 min), printed at startup and in `docs/serve.md` | RFC 5861 `stale-if-error` (delta-seconds, §2a); contract "keep the last known answer meanwhile" | an unbounded stale answer keeps a revoked key alive for the whole outage |
| D18 | **SSE:** hand-written writer (as the Console's live view), `id:` = per-run sequence, `Last-Event-ID` and `?after=` resume, `: ping` every 15 s, `retry: 3000`; stream closes after the terminal event | WHATWG SSE; the Console's SSE (`references/console-pitfalls.md`) | a new SSE dependency for 60 lines the repo already wrote once |
| D19 | **Contract under `contracts/run-api/v1/`**: JSON fixtures per route/answer/event, `openapi.json` (OpenAPI 3.1, hand-written, validated in a test against the fixtures and the zod schemas), README with the change rule ("adding an optional field keeps v1") | `contracts/serve/v1`, `contracts/events/v1` | an OpenAPI generated from code drifts silently from what fixtures pin |
| D20 | **TS client** at `@mainactordev/steward/serve/client` (erasable TS, `fetch` + an SSE parser, no SDK runtime imports), typed from the contract; other languages use the OpenAPI file or any OpenAI SDK | LangGraph SDK (thin client over its API); Mastra client-js | one hand-written client per language never stays in sync |
| D21 | **One `steward` bin** with subcommands (`serve` now), run under `tsx` (the SDK ships TS: Node refuses type stripping under `node_modules`); existing `steward-*` bins unchanged | `mastra dev`, `langgraph up`, `litellm --config` | a fourth `steward-serve` bin fragments the CLI further |
| D22 | **HTTP server hardening (r3, H2; p5, p7, p7b, reviewer r2):** Fastify **top-level** `requestTimeout: 30_000` — the deadline to RECEIVE a whole request (headers + body); it does not bound the answer, so SSE and `wait` answers are unaffected (p7: a 6 s SSE answer under a 3 s `requestTimeout` delivered all 12 events) while a body drip gets `408` at the deadline (p7: 3.08 s / 3.08 s under 3 s on 24.24 / 24.12; reviewer r2: open at 20 s with `requestTimeout` 0, `408` at 12.0 s with 12 s). It must be top-level: under `http:` Fastify overrides it with its own default 0 (p7: reads back 0). `http: { headersTimeout: 10_000, connectionsCheckingInterval: 1_000 }` (p5: Node's default 30 s check let a dripping client outlive a 3 s deadline). Serve's config check refuses `headersTimeout > requestTimeout` itself (`SERVE_CONFIG_INVALID`): Node throws `ERR_OUT_OF_RANGE` only when both reach `createServer`, and silently accepts it when `requestTimeout` is set top-level (p7b). `connectionTimeout` (socket idle) 60 s, above the 15 s SSE ping. **Open-connection caps:** `server.maxConnections = 1,024` per process (`STEWARD_SERVE_MAX_CONNECTIONS`; p7: with 8, a 9th–12th socket was dropped (`drop` event ×4) and later requests still answered 200) and 64 open connections per remote address counted on `connection`/`close`, **skipped only for peers in `STEWARD_SERVE_TRUST_PROXY`** (r4, N3: a comma-separated list of IPv4/IPv6 addresses or CIDRs, matched with `net.BlockList` and passed as the same list to Fastify's `trustProxy`; `true`, `*` and hop counts are refused, p9). `bodyLimit` 1 MiB (configurable ≤ 8 MiB for images); a 30 s handler deadline on non-stream routes **except the holding routes**, which have their own stated maximum (§6.2a, r4 N1); SSE: a **1 MiB write-buffer cap** per stream (the guarantee; p5's peaks are host timing, L1); `keepAliveTimeout` 72 s; `maxRequestsPerSocket` 1,000; `trustProxy` off unless set; CORS off by default, an explicit origin allow-list when set (never `*`) | Node `server.requestTimeout`/`headersTimeout`/`maxConnections` (measured, p7); the Console's own SSE caps (`references/console-pitfalls.md`) | Fastify's defaults (`requestTimeout` 0, no connection cap) let N body drippers hold N sockets with no handler ever running |

## 6. Contracts

### 6.1 Entry file (D4)

```ts
// agents.ts — run with: steward serve ./agents.ts
import { defineServe, ToolRegistry, READ_ONLY } from '@mainactordev/steward';
const tools = new ToolRegistry(); tools.register({ name: 'lookup_order', permission: 'read', /* … */ });
export default defineServe({
  provider: /* a Provider or ModelRouter */,
  tools,                                  // code tools (ToolRegistry); optional
  mcpServers: { docs: { command: 'npx', args: ['-y', 'some-mcp-server'] } },  // optional, same shape as config
  agents: {
    support: { systemPrompt: '…', model: 'gpt-x', tools: ['lookup_order', 'docs__search'], policy: READ_ONLY,
               budget: { maxHops: 12, wallMs: 600_000 }, approvals: { tools: ['refund'] } },
    triage: { console: { agentId: 'ag_…', alias: 'prod' }, fallback: { /* AgentConfig */ } },  // Console-versioned
  },
  storage: 'sqlite:./serve.db',           // or a Storage instance, or 'postgres://…'; default sqlite in ./.steward/
});
```
- Agent names `^[a-z0-9][a-z0-9-]{0,62}$` (they are the adapter's `model`); `tools` is the allow-list over code tools +
  MCP tools; a Console agent's tool list comes from its snapshot through `allowTools` (taken once per run).
- Telemetry, exporter, budget, approvals and content come from env (`STEWARD_CONSOLE_URL`, `STEWARD_CONSOLE_KEY`) as in
  `docs/console.md`; the file may add `hooks: { interceptors, observers }`.
- The loader runs the file once at startup; a throw or an invalid shape (zod) refuses startup with the path in the
  message (`SERVE_ENTRY_INVALID`).

### 6.2 Native run API (`contracts/run-api/v1/`)

All routes under `/v1`, JSON, `Authorization: Bearer <key>` (except mode `none`). Errors are problem JSON (RFC 9457)
with a `code`, as the Console's `/v1`.

| Route | Answer |
|---|---|
| `GET /v1/agents` | `{ agents: [{ name, description?, source: 'code'|'console', version?, fallback?: true, refusedVersion? }] }`, built per request (review L5) |
| `POST /v1/sessions` `{ agent, metadata? }` | `201 { session }` (`id` `sess_<26>`) |
| `GET /v1/sessions?cursor&limit` · `GET /v1/sessions/{id}` · `DELETE /v1/sessions/{id}` | own sessions only (D9); delete refuses with a live run (`409 RUN_ACTIVE`) |
| `GET /v1/sessions/{id}/messages?cursor` | user/assistant messages (tool messages only when the agent sets `exposeToolIO`) |
| `POST /v1/sessions/{id}/runs` `{ input, mode: 'wait'|'stream'|'background', waitMs?, store?, metadata? }` | `wait` → `200 { run }` when the run ends within `waitMs` (default and maximum **55 s**, §6.2a), else `202 { run }` + `Location: /v1/runs/{id}` + `Retry-After: 1` (stored runs only: an unstored `wait` holds for the run's clamped wall and never answers `202`, §6.2a); `stream` → SSE; `background` → `202 { run }` (refused with `store: false`, N2) |
| `POST /v1/runs` `{ agent, input, mode, waitMs?, store?, metadata? }` | stateless run in a new session (Agent Protocol `/runs/wait`, `/runs/stream`); same hold and `store` rules as above |
| `GET /v1/runs/{id}` · `GET /v1/runs/{id}/wait?timeoutMs` | run object; `wait` holds `timeoutMs` (default and maximum **55 s**, r4 N1) then answers `200` with the current state. r3 (M4): waiter caps (§8) checked before the run is read; the waiter is **registered before the read**, so a finish between read and register is not missed; a waiter frees its slot the moment its connection closes, so a client retry (which comes after the old connection closed) never stacks waiters, and a still-connected parallel duplicate is an **additional** waiter within the caps (r5, N8: an older waiter is never answered early because a newer one arrived); on shutdown a parked waiter gets `503 SERVE_DRAINING` + `Retry-After` + `Connection: close` |
| `GET /v1/runs/{id}/events` (SSE; `Last-Event-ID` or `?after=`) | re-join: replays retained events after the id, then live |
| `POST /v1/runs/{id}/cancel` | `202 { run }`; idempotent on a cancelled run; `409 RUN_FINISHED` on a finished one |
| `POST /v1/runs/{id}/resume` | an `interrupted` run continues in its session from the last stored message (§12b) |
| `GET /healthz` · `GET /readyz` · `GET /v1/openapi.json` | health is unauthenticated and content-free |

`store` (r3, H3): optional boolean on `POST …/runs` and `POST /v1/runs`, default `true`, same meaning as the adapter's
`store` (§6.3, §7 "Unstored runs"). r4 (N2): `store: false` with `mode: 'background'` → `400 VALIDATION` (`store`): its
answer could never be fetched; `metadata` of an unstored run is kept in memory for the live answer only.

### 6.2a Holding routes (r4, N1)

A route that holds a request open until something happens has a stated maximum, a socket idle timeout above it and no
30 s handler deadline. p8 (24.24 and 24.12): with D22's real settings (`requestTimeout` 30 s, socket idle 60 s) a
silent 55 s hold answers 200 (55,030 / 55,009 ms); a 65 s hold answers 200 once the route raises its own socket
timeout to 75 s (65,006 / 65,005 ms); scaled, a 5 s hold under a 2 s idle timeout dies at 2 s (`UND_ERR_SOCKET`) unless
raised (then 200 at 5 s). `requestTimeout` bounds receiving the request only (p7), so it never cuts a hold.

| Route | Maximum hold | At the maximum | Socket |
|---|---|---|---|
| `POST …/runs` `mode: 'wait'` (stored) | `waitMs`, default and max 55 s | `202 { run }` + `Location` + `Retry-After: 1`; the run continues; poll `GET /v1/runs/{id}` or join its events (RFC 9110 202; Agent Protocol background + join) | global idle 60 s > 55 s |
| `GET /v1/runs/{id}/wait` | `timeoutMs`, default and max 55 s | `200` with the current state | same |
| `POST …/runs` `mode: 'wait'`, `store: false` | the run's wall, clamped to `STEWARD_SERVE_HOLD_MAX_S` (default **540 s**, range 60–3,600) | the run stops on its (clamped) wall budget and answers `200` with `status: 'failed'`, code `wall` — never `202`, because an unstored run can't be fetched later | `req.raw.setTimeout(hold + 10 s)`; TCP keep-alive every 30 s |
| `POST /v1/responses` without `stream`/`background` (adapter) | the agent's wall, clamped to `STEWARD_SERVE_HOLD_MAX_S` (540 s) | the run stops on its clamped wall and answers the Response with `status: 'incomplete'`, `incomplete_details: { reason: null }`, a vendor field `steward: { stopReason: 'max_hold' }` and the output so far (r5, N5: `reason` stays inside OpenAI's enum, so strict validation passes — reviewer r5: the Python client's `Response.model_validate` rejects `reason: 'max_hold'` with `literal_error` and accepts `reason: null` plus the extra field, keeping it; fixture `contracts/run-api/v1/openai/response-incomplete-max-hold.json`) | same |
| SSE (`stream`, `/events`) | the run's wall + 60 s | `run.end` then close | 15 s `: ping` keeps every hop's idle timer alive |

Why the adapter holds instead of answering OpenAI's background shape (`status: 'in_progress'`) past a limit: the
official client's default `responses.create()` call holds until the response is finished, and code written for it reads
`output_text` without checking `status`; an `in_progress` answer would read as an empty reply. OpenAI's own client
waits up to 10 minutes ("Requests time out after 10 minutes by default", §2a), so a 540 s cap stays under it with a
60 s margin and the client never times out and retries a held request (p8: a client timeout is retried twice). An agent
whose wall exceeds the cap is listed at startup ("non-stream adapter calls are clamped to 540 s; use stream or
background"), and `background: true` / `stream: true` are the documented paths for longer runs (OpenAI's own
background-mode guidance for long tasks is not quoted: its docs site is a JS app; the choice rests on the client's
10-minute default and p8). The keep-alive strategy: an HTTP answer can't carry bytes before its status without
committing `200`, so a non-stream hold keeps the **server's** idle timer above the hold (proved by p8) and enables TCP
keep-alive; any reverse proxy in front needs an idle (read) timeout **above the hold** — `STEWARD_SERVE_HOLD_MAX_S` + 10 s,
600 s by default — or the caller uses `stream: true`, whose pings keep every hop alive. r5 (N6): `docs/serve.md` names
the trap: **nginx's default `proxy_read_timeout` is 60 s**, so behind an untuned nginx a long non-stream call gets `504`
at ~60 s; the official client retries `>=500` twice (p8, README), so a keyless caller pays for three runs cut at ~60 s and
gets no answer. The docs show `proxy_read_timeout 600s;` (and the equivalent idle-timeout settings for a cloud load
balancer), and the startup line repeats the requirement whenever `STEWARD_SERVE_TRUST_PROXY` is set. Serve also
**detects the storm**: when a keyless holding create is cut (its connection closes before the answer) and a create from
the same caller with the same body hash (SHA-256 of the canonical body, as D11) arrives within 60 s (the client's retry
window: its backoff is seconds, p8), serve logs one warning per caller per minute: `serve: a long call from caller
<key id> was cut before its answer and retried with the same body; a proxy idle timeout below the hold (nginx defaults to
60 s) or a client timeout is the usual cause; send Idempotency-Key to avoid paying twice` (no body, no key).

**Dropped holds and retries (p8):** the official client retries a reset connection and a timeout with the same body
(`x-stainless-retry-count` 1, 2) and sends an `Idempotency-Key` header only when the caller sets one (the request
option `idempotencyKey` is not sent in 7.82.1; `defaultHeaders: { 'Idempotency-Key': … }` per request is the documented
way, p8 shows it repeated on the retry). So: (1) **with a key**, the retry attaches to the in-flight run (D11) — one run;
(2) **without a key**, a holding create whose client disconnects before the answer **cancels its run** (`caller-abort`):
the caller never received the run id, nobody can fetch it, and the retry is then the only live run. Tool side effects
already done by the cancelled run stay done; `docs/serve.md` says to send `Idempotency-Key` (or `maxRetries: 0`) for
agents with acting tools. Stored `wait` creates that already answered `202` are not tied to the connection.

`input`: a string, or `{ text, images? }` (images only when the agent's image policy allows, same `validateImages` rule
as the conversation API). Run object: `{ id, sessionId, agent, agentVersion?, status, createdAt, startedAt?, endedAt?,
answer?, error?: { code, message } (r3, L5: `message` is the fixed text of its `code`, never provider or tool text), usage?: { input, cacheRead, cacheWrite, output }, cost?: { usd, priced }, hops? }`.
Status: `queued | running | waiting_approval | succeeded | failed | cancelled | interrupted`.

SSE events (`event:` name, `data:` JSON, `id:` sequence): `run.start` · `model.start`/`model.end` (no content; usage,
cost, model) · `text.delta { delta }` · `tool.start`/`tool.end` (name, status, sizes; args/results only with
`exposeToolIO`) · `approval.waiting { approvalId, tool, expiresAt }` · `approval.settled { approvalId, outcome }` ·
`run.status { status }` · `run.end { run }` (terminal; stream closes). Names reuse `src/telemetry/events.ts` and the
loop's `turn.delta`/`turn.tool` vocabulary.

### 6.3 OpenAI Responses adapter (S3)

| OpenAI piece | Serve behaviour |
|---|---|
| `POST /v1/responses` `model` | the agent name; unknown → `404 { error: { type: 'invalid_request_error', code: 'model_not_found', param: 'model' } }` (p3: the client raises `NotFoundError`) |
| `input` | string; array of message items (`role` `user`/`assistant` history, `content` string or `input_text`/`input_image` parts); `function_call_output` items → `400 unsupported_input` (tools run server-side) |
| `previous_response_id` | the session of that response (owned by the caller, else `404 previous_response_not_found`); if it is not the session's latest response, a **fork**: a new session with the history up to it (OpenAI allows branching from any response) |
| `conversation` (`"sess_…"` or `{ id }`) | that session; `POST /v1/conversations`, `GET /v1/conversations/{id}`, `POST /v1/conversations/{id}` (metadata), `GET /v1/conversations/{id}/items` are thin aliases of sessions; a conversation's `metadata` (16 pairs, key ≤ 64, value ≤ 512) is kept on serve's sessions index |
| `stream: true` | the ten events p3 pinned, with `sequence_number`; `response.failed` / `response.incomplete` on error/cancel |
| `background: true` | a background run; `GET /v1/responses/{id}`, `POST /v1/responses/{id}/cancel`; without `background` or `stream`, the call holds per §6.2a (clamped wall, `incomplete` at the cap) |
| `store: false` | r3 (H3): an **unstored run** (§7): nothing of its content is written to the run store, the session store, the idempotency store, the Console content path or logs; only metadata (status, usage, cost, error code, timings) is kept. Its id can't be fetched later (`GET /v1/responses/{id}` → `404`, as OpenAI: "store … for later retrieval", §2a); `previous_response_id` naming it → `404 previous_response_not_found`; `store: false` with `background: true` → `400 { code: 'unsupported_parameter', param: 'store' }` (a background answer can only be fetched if stored); a stream that drops can't be re-joined (no events kept) |
| `instructions`, `tools`, `tool_choice`, `temperature`, `top_p`, `max_output_tokens`, `reasoning`, `text.format` | `400 { code: 'unsupported_parameter', param }` unless the agent opts in per parameter (`callerParams: [...]`); the agent owns its prompt and tools. S3 ruling (S3-1): `callerParams` can opt into `instructions`, `temperature`, `top_p` and `max_output_tokens` only; `tools` and `tool_choice` stay refused because a caller's function tools would need `function_call` items the client runs (excluded below), and `reasoning` and `text.format` (other than `text`) because the SDK's providers have no seam for them yet (follow-up in the S3 record) |
| `metadata`, `user`, `parallel_tool_calls`, `truncation: 'disabled'` | accepted; `metadata` stored on the run (r4, N2: **not stored** for `store: false`; echoed in the live answer only); others ignored |
| other fields (S3 ruling S3-2) | any field not in this table → `400 unsupported_parameter` naming it, as OpenAI itself rejects unknown request arguments with a 400 `invalid_request_error`; `stream_options`, `prompt_cache_key`, `safety_identifier` accepted and ignored; `service_tier` only `auto`/`default` (the Response says `default`); `include` only when empty or every value is one serve honors (none in S3), else `unsupported_parameter` with `param: include[i]`, naming the value in the message only when it is one of OpenAI's own include names |
| `usage` | `input_tokens` = uncached + cache read + cache write, `input_tokens_details.cached_tokens` = cache read, `output_tokens` |
| `GET /v1/models` | the agents as models (`owned_by: 'steward'`) |
| errors | `{ error: { message, type, param, code } }` with the HTTP status; codes mapped from §13d; r3 (L5): `message` is the fixed text of its code (provider and tool error text never echoed; it goes to the log as a code only) |

Server-run tool calls do not appear as `function_call` output items (the client would try to run them); they appear in
the native API only (to confirm at approval).

### 6.4 Config entry (D5)

```json
{ "version": 1,
  "agents": [{ "name": "support", "agentId": "ag_…", "alias": "prod" }],
  "models": { "version": 2, "defaultCombo": "default",
              "providers": [{ "id": "main", "kind": "openai", "baseUrl": "https://api.example.com/v1", "apiKeyEnv": "PROVIDER_KEY" }],
              "models": [{ "id": "fast", "provider": "main", "model": "some-model", "priority": 1, "enabled": true }],
              "combos": [{ "id": "default", "members": ["fast"], "strategy": "fallback" }] },
  "mcpServers": {
    "docs": { "command": "node", "args": ["server.js"], "env": { "DOCS_TOKEN": "${env:DOCS_TOKEN}" }, "cwd": "/srv/docs" },
    "tickets": { "url": "https://mcp.example.com/mcp", "headers": { "Authorization": "Bearer ${env:TICKETS_TOKEN}" },
                 "allowPrivateNetwork": false }
  },
  "tools": { "callTimeoutMs": 60000, "resultMaxBytes": 65536, "connectTimeoutMs": 15000 },
  "limits": { "runsPerMinute": 60, "burst": 10, "concurrentPerCaller": 4, "concurrentRuns": 32, "streamsPerRun": 4 },
  "storage": "sqlite:/data/serve.db" }
```
**Provider block (r2, corrected from r1's single-provider shape):** `providerFromConfig` takes ONE
`ExecutorConfig { kind: 'openai-compat'|'claude-cli'|'mock', baseUrl, apiKey, model, timeoutMs?, temperature? }`
(`src/profile/profile.ts:19-27, 99-109`, `src/provider/types.ts:88-95`), which fixes one model per process; serve
agents name different models (a Console agent's `model`). So the config's block is the **model router's registry v2**
(`src/provider/router.ts`: `{ version: 2, defaultCombo, providers: [{ id, kind, baseUrl, apiKeyEnv }], models: [{ id,
provider, model, priority, enabled, timeoutMs?, image?, pricing? }], combos: [{ id, members, strategy }] }`), inline
under `"models"` or by path (`"modelsPath"`), parsed by the router's own `parseRegistry`; an agent's `model` names a
model id or combo id. Provider secrets are named by `apiKeyEnv` (an env var name), never written in the file. The legacy
single-model env (`STEWARD_PROVIDER_BASE_URL`, `STEWARD_MODEL`, `STEWARD_API_KEY`, `legacyRegistry`) applies when the
block is absent. Unknown top-level
fields refuse startup (strict), so a typo never silently disables a limit.

### 6.5 Authorize answer additions (S4, v1 additive)

`{ active: true, projectId, keyId, budget, keyBudget?: { state, spentUsd, allSpentUsd, softUsd, hardUsd, periodStart, periodEnd },
limits?: { runsPerMinute?, concurrentRuns? } }`. r3 (M3): `keyBudget` follows the project block's split exactly —
`spentUsd` = the key's `budgeted` spend (what its hard limit counts), `allSpentUsd` = all its spend — and its `state`
comes from the same state function (`budget/spend.ts`) with the key's soft/hard limits. Today only Steward events carry
`caller`, so OTLP rows never have a `serve_key_id` and the two sums agree; the rule is stated so they stay right if that
changes. A serve process ignores absent blocks (Consoles 0.7.0–0.8.1, L3).

## 7. Data model

**SDK run store (S2)**, created by the store on first open, same SQL on SQLite and Postgres (types adapted):
`steward_serve_runs (id PK, session_id, agent, agent_version, caller, status, mode, input_bytes, answer, error_code,
error_message, usage_json, cost_usd, priced, created_at, started_at, ended_at, lease_owner, lease_until)`;
`steward_serve_run_events (run_id, seq, type, data_json, at, PK (run_id, seq))`; `steward_serve_idempotency (caller,
key, body_sha256, run_id|session_id, answer_json, created_at, PK (caller, key))`; `steward_serve_lease (id = 1, owner,
until)`. Retention (r2, from p6): run events **24 h after the run ends** (they exist for re-join; a finished run is read
from its row), run rows **30 days**, idempotency rows 24 h (Stripe, §2a); configurable by `STEWARD_SERVE_RETENTION_RUNS_DAYS` / `_EVENTS_HOURS` /
`_IDEMPOTENCY_HOURS` (§9; added after review round 2 found no setting); purged at startup and by an hourly job in
batches of 5,000 rows per statement (p6: 70,000 runs in 0.73 s SQLite / 0.93 s Postgres; 200,000 events batched in
0.63 s / 0.80 s), so no long lock.
Deltas are persisted coalesced (≤ 4 KiB or 250 ms per row); live subscribers get every delta.

**Redaction of stored text (r3, M5):** every text the serve store writes — `answer`, `text.delta` event data, tool
args/results in events when `exposeToolIO` is on — passes the SDK's shared `redactText(text, info, appFn)`
(`./console/redact`, "what every layer that shows or stores captured text runs first") with the app's function from
the entry file's `hooks.redact`; the run row records `redactions` (count). `error_message` is not stored: the row keeps
`error_code` and the API answers the code's fixed text (L5). The live stream sends the model's text as produced (it is
the caller's own answer at that moment); `GET` of a finished run and a re-join replay return the stored, redacted
text, documented with the count. The session transcript the loop keeps (`Storage` messages) is not redacted: it is what
the model reads on the next turn, exactly as for every other Steward host; it is protected by ownership (D9) and
retention, and `store: false` keeps none of it (below).

**Unstored runs (`store: false`, r3, H3).** Precedent: OpenAI's `store` ("Whether to store the generated model response
for later retrieval via API", §2a). Design, by store:

| Store | Stored run | Unstored run |
|---|---|---|
| run row | everything above | `id, session_id = NULL, agent, agent_version, caller, status, mode, input_bytes, error_code, usage_json, cost_usd, priced, timings, stored = 0`; `answer` NULL |
| run events | coalesced, redacted, 24 h after end | **none** written; live subscribers only (an in-memory ring per run, dropped at run end) |
| session messages | the loop's `Storage` | a per-run in-memory `SqliteStorage(':memory:')` (the SDK's own backend), closed at run end; `previous_response_id`/`conversation` history is read from the stored session if given, never written back |
| idempotency row | answer JSON | `{ id, status }` only; a replay answers the run object without `output`/`answer` |
| Console | spans, usage (no content) + content capture if on | spans, usage (no content); **content capture off for this run** via the exporter's new `ContentOptions.skip(ctx)` hook (S1, r4 N2b), which serve answers from its set of unstored run ids |
| Console approvals | approval args (redacted by `redactText`, ≤ 64 KiB) in the Console approvals store | **same**: approval args of a gated call are sent, redacted (r4, N2a). Approvals are a safety control; refusing them would make `store: false` unusable for agents with gated tools. Listed in §15 and `docs/serve.md` |
| metadata | on the run row | **not stored** (live answer only) |
| logs | codes and ids only | same |

What remains after an unstored run: usage, cost, error code, timings, agent and caller, plus the redacted args of any
approval-gated call in the Console approvals store (§15).
**Unstored runs and restart (r4, N2d):** their input and transcript exist only in memory, so on restart a `queued`,
`running` or `waiting_approval` unstored run becomes `failed` with `SERVE_RESTARTED` (not `interrupted`, not resumable);
`resumeOnRestart` skips them; `POST …/resume` answers `409 RUN_FINISHED`. Backups of the serve store
therefore never hold its content.

**Console migration `0011_serve_callers.sql` (+ `.down.sql`) (S4):** `usage.serve_key_id text NULL`; index
`usage_serve_key (project_id, serve_key_id, received_at) INCLUDE (cost_usd, budgeted) WHERE serve_key_id IS NOT NULL`
(r3, M3: both summed columns in `INCLUDE`, so the per-key spend read stays index-only; an EXPLAIN test fails on an index
without `budgeted`); `project_keys.budget_soft_usd
numeric NULL, budget_hard_usd numeric NULL, runs_per_minute int NULL, concurrent_runs int NULL` with CHECKs (≥ 0,
scope = 'serve' when set). Down: drop the columns and index (per-key settings and attributions are lost; listed in §17).

## 8. Sizing envelope

No owner sizing for serve exists: **assumed** (open item for the owner) ≤ 1,000 runs/day per process, ≤ 40 persisted
events per run (coalesced). Measured by p6 at **10×** (10,000 runs/day; 300,000 runs = 30 days; 400,000 events = one
day), rows with a 600-byte answer and 180-byte deltas:

| | SQLite bytes/row incl. indexes | PostgreSQL 17.7 bytes/row incl. indexes | 10× total at retention (SQLite / PG) | 1× total |
|---|---|---|---|---|
| run rows (30 days) | ~970 | ~1,390 | 0.29 / 0.42 GB | 29 / 42 MB |
| run events (24 h after end) | ~322 | ~430 | 0.13 / 0.17 GB | 13 / 17 MB |

Hot reads at 10× (50 runs each): a caller's runs page half-way back, keyset `(caller, created_at DESC, id DESC)`:
SQLite p50 0.023 ms, PG p50 0.124 ms, **Index Scan** on `steward_serve_runs_caller`, 54 buffers; re-join replay
`(run_id, seq > n)`: SQLite 0.012 ms, PG 0.080 ms, Index Scan on the primary key, 5 buffers. With r1's 7-day event
retention the 10× PG total would have been ~1.2 GB, hence the cut to 24 h.

**Caps (per caller AND per process):** runs/minute 60 per caller (burst 10); concurrent runs 4 per caller and 32 per
process; SSE streams 4 per run, 16 per caller, 256 per process, each with a 1 MiB write buffer (worst case 256 MiB,
bounded by the caps); **waiters** (`wait` creates and `GET …/wait`, r3 M4) 8 per caller and 512 per process, one per
(caller, run); **open connections** (r3 H2) 1,024 per process and 64 per remote address (per-address skipped only for
the peers listed in `STEWARD_SERVE_TRUST_PROXY`, N3); **holds** (r4 N1): waits ≤ 55 s, unstored and adapter
non-stream holds ≤ `STEWARD_SERVE_HOLD_MAX_S` (540 s), all counted as waiters or runs above; a request must arrive whole within 30 s (`requestTimeout`) and its headers within 10 s; session and run lists return a `total`; idempotency rows 24 h. Console side: `serve_key_id` adds
~17 B per usage row; at C8's ~100 runs/day × ~3 model calls ≈ 1.9 MB/year.

## 9. Configuration additions

Env: `STEWARD_SERVE_HOST` (default `127.0.0.1`), `STEWARD_SERVE_PORT` (default 8787), `STEWARD_SERVE_AUTH`
(`none|static|console`, default derived: `console` when `STEWARD_CONSOLE_URL` is set, else `static` when
`STEWARD_SERVE_KEY` is set, else `none`), `STEWARD_SERVE_KEY` (≥ 32 chars), `STEWARD_SERVE_CONFIG`,
`STEWARD_SERVE_STORAGE`, `STEWARD_SERVE_CORS_ORIGINS`, `STEWARD_SERVE_DRAIN_MS` (30 s), `STEWARD_SERVE_TRUST_PROXY`,
`STEWARD_SERVE_STALE_IF_ERROR_S` (600; 0–3,600; L2), `STEWARD_SERVE_MAX_CONNECTIONS` (1,024; H2),
`STEWARD_SERVE_REQUEST_TIMEOUT_MS` (30,000; must be ≥ the headers timeout 10,000; H2),
`STEWARD_SERVE_HOLD_MAX_S` (540; 60–3,600; N1), `STEWARD_SERVE_RETENTION_RUNS_DAYS` (30; 1–3,650),
`STEWARD_SERVE_RETENTION_EVENTS_HOURS` (24; 1–8,760), `STEWARD_SERVE_RETENTION_IDEMPOTENCY_HOURS` (24; 1–8,760),
`STEWARD_SERVE_SESSION_TTL_DAYS` (unset = sessions kept, like OpenAI's Conversations; 1–3,650: idle sessions deleted
through the sessions index and `Storage.deleteSession`, never one with an open or interrupted run; LangGraph Platform's
thread TTL) — the last four added after review round 2.
**`STEWARD_SERVE_TRUST_PROXY` format (r4, N3):** a comma-separated list
of IPv4/IPv6 addresses or CIDRs (`10.0.0.0/8,fd12:3456:789a::/48,127.0.0.1`); empty = no proxy trusted. `true`, `*`,
`0.0.0.0/0`, `::/0` and bare numbers (hop counts) refuse startup (`SERVE_CONFIG_INVALID`): trusting every peer lets any
client forge `X-Forwarded-For` and escape the per-address cap. **One parser (r5, N7)** reads the list and feeds both
matchers the same normalized entries. It accepts plain IP addresses and CIDRs only and refuses, each with its own
message: presets (`loopback`, `uniquelocal`, `linklocal`) and host names; zone ids (`fe80::1%eth0`: never matches a
socket peer); host bits set (`10.0.0.1/8`: both matchers would silently widen it); a prefix longer than the family
allows; an **IPv4 prefix shorter than /8** (so `0.0.0.0/1,128.0.0.0/1` can't spell "everyone"; /8 is the largest
private block, `10.0.0.0/8`); an **IPv6 prefix shorter than /32** (one provider allocation; a proxy fleet sits inside
one site's /48, and a ULA `fd00::/8` spans every site); IPv6 ranges that embed IPv4 (`::ffff:0:0/96`, `64:ff9b::/96`,
`::/96`) are judged by their IPv4 part with the /8 rule (`::ffff:0:0/96` = all of IPv4, refused; `::ffff:10.0.0.0/104` =
`10.0.0.0/8`, accepted as that). A mapped socket peer (`::ffff:10.1.2.3`) is unmapped before the `BlockList` check, as
proxy-addr does. p10 (24.24 and 24.12): 6 of 23 cases accepted, 17 refused as listed, and proxy-addr and
`net.BlockList` agree on all 16 peers (incl. 4 mapped). The list goes to Fastify's `trustProxy` (so `request.ip` comes from
`X-Forwarded-For` only on sockets from those peers; serve uses it in logs only, limits are keyed by caller key) and to a
`net.BlockList` for the per-address connection count. Startup prints the per-address cap and the trusted list. The first
socket the per-address cap closes logs one warning per peer per minute: `serve: closed a connection from <addr>: over
64 open connections per address; behind a reverse proxy, list it in STEWARD_SERVE_TRUST_PROXY` (p9).
Existing: `STEWARD_CONSOLE_URL`, `STEWARD_CONSOLE_KEY`. Startup prints one line per capability: auth mode, Console
(budget, approvals, versions: on/off and why), storage, agents, MCP servers and tool counts.

## 10. Routes and roles

Serve has no roles: a caller key sees only its own sessions and runs (D9); `none` and `static` modes are one principal
each. Console routes added in S4: `GET /api/projects/:id/usage?by=serve_key` (member read), `PATCH
/api/projects/:id/keys/:keyId` budget/limits fields (admin), runs list filter `serveKey=` (member read).

## 11. Stage S0 — sketch round (no code)

Sketch A (phase 9, `sketches/console/src/reach.js`) draws serve keys (scope `serve`, one-time secret, revoked row) but
none of the elements below. The round draws them inside sketch A's source behind a new `v10=` parameter, inert without
it, with sample data added beside phase 9's (not rewriting it). Each item names the answer that feeds it.

| # | Screen / state | Route | Fed by | Member vs admin |
|---|---|---|---|---|
| 1 | Runs list: **Caller** column (serve key label, "—" for runs without one) | `#/p/<id>/runs` | runs list answer gains `serveKey: { id, label } or null` (S4) | both read |
| 2 | Runs list: caller filter (the project's serve keys + "Any") | same | `?serveKey=` (S4) | both |
| 3 | Run page: "Caller: <key label>" line in the run header | `#/p/<id>/runs/<run>` | run answer `serveKey` (S4) | both |
| 4 | Project keys table: "Spend this month" column for serve keys (blank for ingest/evals) | project settings, keys | `GET /api/projects/:id/usage?by=serve_key` (S4) | both read |
| 5 | Serve key row: limits summary ("$20 / month · 60 runs/min · 4 at once" or "No limits") | same | key answer gains `budgetSoftUsd, budgetHardUsd, runsPerMinute, concurrentRuns` (S4) | both read |
| 6 | Edit limits dialog (serve keys only): soft and hard monthly USD, runs per minute, concurrent runs; Save / Cancel | same | `PATCH /api/projects/:id/keys/:keyId` (S4) | admin only (members see no button) |
| 7 | Dialog validation errors: soft above hard, negative, not a whole number | same | `400 VALIDATION` with field names | admin |
| 8 | Key row at its hard limit: "Hard limit reached — runs refused until <period end>" pill | same | key answer `budgetState` (S4) | both |
| 9 | Key row over soft limit: "Over soft limit" pill | same | same | both |
| 10 | Revoked serve key: spend still shown, edit disabled | same | released revoked state | both |
| 11 | Race notice: the key was revoked while the dialog was open (`409 KEY_REVOKED`) | same | S4 | admin |

Possible designer extras, built **only** with the owner's explicit yes (recommendation in brackets): a per-key spend
sparkline on the keys table [no: repeats the Usage page]; "Copy caller filter link" on a key row [no: invented
affordance]; a caller column on the Usage page [yes only if drawn within the existing Usage table grammar: it answers
"which caller spent" where spend is read].

**Decision (owner, 2026-12-26): a mix of the two drawn variants.** Variant A's project keys page (a "Spend this month"
column, the limits summary under each serve key's label, the full "Hard limit reached — runs refused until <period
end>" sentence, "Edit limits" in the row) + variant B's run header ("Caller: <key label>" under the title, the stats
stay on one row). The Runs Caller column and filter and the Edit limits dialog (incl. its `400 VALIDATION` and
`409 KEY_REVOKED` states) were the same in both and stay as drawn. Extras: the Usage "By caller" table **yes** (S5
builds it; S4's `GET /api/projects/:id/usage?by=serve_key` must take the page's range and answer runs and a no-caller
row); the per-key spend sparkline **no**; "Copy caller filter link" **no**. B's per-key side panel is dropped. The
sketch's `?v10=a` draws the pick; the decision table is in `sketches/console/README.md` (steward serve round, "Pick
(owner)") and the screens' contract in `sketches/console/screen-contract.md` §22 (with its sketch-vs-plan gaps, §22.7).

## 12. Stage sections

### 12a. S1 — SDK: MCP client, address guard, approvals callbacks, caller field (PR 1)

Files: `src/tools/mcp-client.ts` (new; `mcpTools(servers, opts) → { tools: ToolDef[], close() }`; streamable HTTP gets a
`fetch` built on `node:https` with an explicit `Agent` and the guard's pinned `lookup`, which never follows a redirect itself, a total
`AbortSignal.timeout` per request — the Console webhook sender's rules, because plain `fetch` follows redirects and
can't be pinned (`references/console-pitfalls.md`, outbound HTTP)), `src/net/address-guard.ts`
(moved from `console/server/src/webhooks/ssrf.ts`, exported as subpath `./net/address-guard`, Console re-imports it;
`toBe` identity test), `src/console/approvals.ts` (`onWait`/`onSettle`), `src/console/content.ts` (r4, N2b: `ContentOptions.skip?:
(ctx: { runId: string; sessionId?: string; agent?: AgentRef }) => boolean`, asked once per run at `run.start`; a `true`
sends no content item of that run; a throw counts as `true` (fail closed for content) and is logged once; test: two
runs, one skipped, the fake Console receives content of the other only; break: ask `skip` per item after the first is
queued, or treat a throw as `false`), `src/telemetry/events.ts` (`caller?`),
`src/telemetry/hooks.ts` (a `trace.caller` option stamping it), `contracts/events/v1/*` fixtures.
- MCP client: stdio (`StdioClientTransport`, env = listed + `PATH` with every other default-list key passed as `undefined`
  (M1, D8), `stderr: 'pipe'` → bounded log ring, never content to
  telemetry), streamable HTTP (`StreamableHTTPClientTransport`, headers from config; https required except loopback;
  address guard on every resolved address unless `allowPrivateNetwork`; link-local/metadata always refused).
  **Redirect rule (r3, L3), one rule everywhere:** the transport keeps the SDK's default `redirectPolicy: 'same-origin'`
  (never `'follow'`): MCP SDK 1.32.3 follows a redirect only within the origin (307/308, or 301–303 on a GET), with no
  added userinfo, up to its hop limit, and each hop calls the supplied `fetch` with `redirect: 'manual'`
  (`client/streamableHttp.js:103-104`, `shared/transport.js` `followWithinOrigin`); a cross-origin redirect is an
  error. Our pinned `fetch` resolves and guards every hop again, so a same-origin redirect whose host now resolves to a
  private address (DNS rebinding) is refused; per-call timeout (default 60 s, p1 `-32001`) composed with the run's abort signal (p1);
  `isError` results become tool errors (p1); result text cut at 64 KiB with a marker; non-text parts → placeholders;
  reconnect on a dead stdio child with backoff (1 s → 30 s), tools of a down server answer `TOOL_UNAVAILABLE`.
- Done when: p1's cases are unit tests against a real stdio child and a real HTTP server; a collision refuses; a
  `list_changed` notification does not change the list; the address guard refuses `169.254.169.254`, `[::ffff:a9fe:a9fe]`
  and a DNS name resolving to `10.0.0.1`; a same-origin `307` to a host that re-resolves to `10.0.0.1` is refused and a
  cross-origin `307` is an error (L3); the stdio child's env key set is asserted exactly (`PATH` + listed keys, M1);
  `onWait` fires once per gated call and `onSettle` once with the outcome; the
  fixture test passes with `caller` present and absent.
- Deliberate breaks: inherit the full env into the stdio child; drop the `undefined` overrides of the SDK default list
  (the exact-key-set test must fail: `HOME, LOGNAME, SHELL, TERM, USER` appear); set `redirectPolicy: 'follow'`; let the
  pinned `fetch` follow redirects itself; skip the guard for DNS names;
  follow `list_changed`; remove the per-call timeout; treat `isError` as success; let `onWait` throw into the run;
  stamp `caller` when no key id is known.

### 12b. S2 — SDK: serve core and native run API (PR 2)

Files: `src/serve/{define,entry,auth,limits,runs,store-sqlite,store-postgres,sse,routes,server}.ts`, `bin/steward.ts`,
`contracts/run-api/v1/{README.md,openapi.json,*.json}`, `test/serve-*.test.ts`.
- Run manager: admission (auth → limits → budget → idempotency) → store row `queued` → `running` → loop via `runLoop`
  with `telemetry` (`trace: { sessionId, name: 'serve.run', agent, caller }`), events to subscribers + store.
- Cancel: aborts the run's controller (the loop answers `caller-abort`; approvals send DELETE, released behaviour).
- Restart (OQ2 recommendation): on boot with the lease, `queued` runs start again; `running`/`waiting_approval` runs
  become `interrupted` (`SERVE_RESTARTED`), their partial transcript is in session messages; `POST …/resume` continues;
  agents with `resumeOnRestart: true` (declared idempotent tools) resume automatically. Unstored runs are the exception:
  they become `failed` `SERVE_RESTARTED` (§7, r4 N2d).
- Graceful shutdown: stop admitting (`503 SERVE_DRAINING`), wait `STEWARD_SERVE_DRAIN_MS`, abort the rest →
  `interrupted`, `exporter.close()`, MCP children closed, lease released.
- Auth modes (D3, D17): `none` refuses a non-loopback host at startup (`SERVE_OPEN_BIND`); `static` compares SHA-256 in
  constant time; `console` follows §1's contract cache, with single-flight per key hash and a 10,000-entry LRU.
- Done when: every row of §6.2 has a fixture and a test; a second caller gets 404 on every id-bearing route; re-join after
  a dropped stream receives exactly the missed events; the SQLite and Postgres stores pass the same suite
  (`STEWARD_TEST_PG`); restart marks runs as stated; `none` on `0.0.0.0` refuses; authorize caching is proven with a fake
  Console (60 s / 5 s / SHA-256 keys / no cache of 4xx/503 / stale-if-error 10 min / unknown key → 503); keys never
  appear in logs (a planted key grep over captured logs).
  S1 carry-over (S1 review N1): an unstored run (`store: false`) never shares a session with stored runs. It runs in its
  own in-memory session (§7 "Unstored runs"), so its text can never reach the Console as history in the `model.input`
  of a later, stored run (`content.skip` drops only that run's own items); test: an unstored turn with a planted marker,
  then a stored turn under the same caller-supplied session id, and the marker is absent from every Console content
  POST and from the store.
  r5 additions: a keyless 3 s (scaled) adapter hold cut by a 1 s proxy stub, followed by the client's retry with the same
  body, logs the storm warning once; a second storm within the minute logs nothing; a different body or a keyed retry
  logs nothing (N6). A parallel duplicate (same key, first connection still open) attaches as a second waiter and both
  get the final answer; a retry after the first connection closed takes the freed slot; a 9th parallel duplicate of one
  caller gets `429 SERVE_BUSY` (N8). The trust-list parser table (p10's 23 cases) passes, and proxy-addr and
  `net.BlockList` agree on every accepted entry for 16 peers incl. mapped ones (N7).
  r4 additions (N1–N3): a stored `wait` create on a scaled 3 s run with `waitMs` 1 s answers `202` + `Location` and the
  run finishes; a 60 s (scaled 6 s) `GET …/wait` with the default socket idle answers `200`; a 70 s (scaled 7 s) mock
  run through the official `openai` client's non-stream `responses.create()` answers `200` `completed` with the global
  idle timeout scaled below it (the route's raised socket timeout holds it); a run longer than the hold cap answers
  `incomplete` with `incomplete_details.reason: null` and `steward.stopReason: 'max_hold'`, the run is ended, the Node
  client parses it and the fixture passes the Python client's `Response.model_validate` (a CI step with the pinned
  `openai` Python package; r5 is the evidence) (N5); a client reset mid-hold with `Idempotency-Key` → the retry
  attaches (one run in the store, the mock provider called once); without a key → the first run is `cancelled`
  (`caller-abort`) and the retry is the only running run; an unstored `wait` never answers `202`; `store: false` +
  `background` → `400`; an unstored run's `metadata` is in no store byte (marker grep); restart with an unstored
  `running` run → `failed` `SERVE_RESTARTED`, `resume` → `409`; `ContentOptions.skip` (S1 test, used here) sends no
  content item of an unstored run; an approval-gated call in an unstored run sends its args redacted (documented, not
  a leak); with `STEWARD_SERVE_TRUST_PROXY=127.0.0.1/32` 65 sockets from 127.0.0.1 stay open, with `10.0.0.0/8` the 65th
  is closed and exactly one warning is logged; `true`, `*`, `0.0.0.0/0`, `1`, `0.0.0.0/1`, `::ffff:0:0/96`, `uniquelocal`, `10.0.0.1/8`, `fe80::1%eth0` and `fd00::/8`
  refuse startup (N7); `request.ip` takes
  `X-Forwarded-For` only from a listed peer; `net.BlockList` and Fastify's `trustProxy` agree on a table of 12 addresses.
  r3 additions: a body drip (headers at once, one body byte per 500 ms) gets `408` within `requestTimeout` + 1 s and no
  handler runs (H2); a headers drip gets `408` within the headers timeout + the 1 s check interval; an SSE answer that
  outlives `requestTimeout` is not cut; with `maxConnections` set low, sockets over the cap are dropped and a later request
  answers; 65 sockets from one address → the 65th is closed; a config with headers timeout > request timeout refuses
  startup; the SSE buffer cap is tested with a forced fill (a paused client and writes until `writableLength` passes
  1 MiB), not a timed window (L1); **unstored run** (H3): a marker planted in the input and in the mock provider's
  answer appears in the live stream and in NO byte of the SQLite file + `-wal`, no row of a `pg_dump --data-only` of the
  serve tables, no captured log line, no Console content POST, and an idempotent replay has no `answer`; redaction
  (M5): an answer containing a planted `sk-…` key is stored as the marker and `GET` returns it redacted with
  `redactions: 1`; a provider error containing a planted marker yields the code's fixed text in the run object, the
  adapter's `error.message` and the log (L5); waiters (M4): the 9th waiter of one caller and the 513th of the process
  get `429 SERVE_BUSY` before any store read (a store spy counts 0 reads), a closed waiter's slot is free at once and a
  live one is never released by a newer waiter (r5, N8), a run that finishes between register and read still releases its waiter, and a parked `GET …/wait`
  during shutdown gets `503 SERVE_DRAINING` + `Retry-After` + `Connection: close`; `STEWARD_SERVE_STALE_IF_ERROR_S=0`
  refuses at 60 s and the default at 660 s (L2).
- Deliberate breaks: return 403 instead of 404 to another caller; set `requestTimeout` 0 (the body-drip test must fail);
  set `requestTimeout` under `http:` instead of top-level (same); drop `maxConnections`; drop the per-address count;
  write the answer of an unstored run (the marker grep must fail); keep its delta events; store its idempotency answer;
  leave content capture on for it; skip `redactText` on the stored answer; store provider error text; register the waiter
  after the read; check the waiter cap after the store read; leave a parked waiter open at shutdown; (r5) answer `reason: 'max_hold'` (the strict-validation test fails); drop the
  storm warning's rate limit; let a newer waiter release a still-connected older one; accept a /1 split or a mapped
  /96 in the trust list; feed the two matchers from different parses; (r4) apply the 30 s handler deadline to a `wait` route (the 60 s wait test fails);
  leave the global idle timeout below a hold and drop the route's raised socket timeout (the 70 s adapter test fails);
  let a stored `wait` hold past 55 s; answer `202` for an unstored `wait`; answer `409` to an in-flight replay; keep a
  keyless dropped hold running; accept `store: false` with `background`; resume an unstored run after restart; store an
  unstored run's `metadata`; skip the per-address count for every peer when the list is set; accept `true` as the list; cache by the raw key; cache a 503; drop the
  stale-if-error bound; let `none` bind `0.0.0.0`; skip idempotency body-hash compare; drop `Last-Event-ID`; forget the
  per-process cap; mark `queued` runs interrupted on restart; write deltas uncoalesced (size test).

### 12c. S3 — SDK: Responses adapter, config entry, client (PR 3)

Files: `src/serve/openai/{responses,conversations,models,errors}.ts`, `src/serve/config.ts`, `src/serve/client.ts`
(subpath `./serve/client`), `test/serve-openai.test.ts` (runs the **official `openai` JS client** against the adapter:
dev dependency, §16), `contracts/run-api/v1/openai/*.json`.
- Done when: p3's flows pass against the real adapter (create, `previous_response_id` incl. fork, `conversation`,
  stream with the ten events, `responses.stream().finalResponse()`, background + cancel, `store: false` (incl. its `404`s and the `background` refusal), each refused
  parameter, `model_not_found`); the config entry starts from a JSON file with one stdio and one HTTP MCP server and a
  Console alias (fake Console); an unknown config field refuses startup; the TS client round-trips every fixture.
- Deliberate breaks: accept caller `tools`; skip the ownership check on `previous_response_id`; emit `function_call`
  items for server tools; omit `sequence_number`; map cache tokens wrongly into `input_tokens`; accept unknown config
  fields; interpolate `${env:…}` outside string values.

### 12d. S4 — Console server (PR 4)

Migration `0011`, writer (`ingest/write.ts`: `serve_key_id` from a validated `caller`), authorize answer additions,
per-key spend (`budget/spend.ts` sibling with the same `spent`/`budgeted` split, index-only scan with
`INCLUDE (cost_usd, budgeted)` pinned by an EXPLAIN test), reads. **Compat (r3, H1):** `main` has `compat-050.sh` and
`compat-060.sh`, which already read this build's latest migration from the image (`compat-050.sh:67`), so they need no
edit for 0011 (S4 runs both locally to prove it); S4 adds **`console/deploy/compat-081.sh`** and its `check.yml` step:
the 0.8.1 image boots on an empty DB and stops at 0010 → seeds a project, a serve key, a run and usage → this build
migrates to its latest (0011) and serves them → the 0.8.1 image refuses to start (`DB_NEWER_THAN_CODE`) → this build's
`migrate --down-to 0010` (dump first) → one `migrated_down` audit row listing `0011_serve_callers` → the 0.8.1 image
serves the earlier run and usage rows and `usage.serve_key_id` is gone. Done when: a `caller` naming another project's
key or an ingest key stores no `serve_key_id`; `keyBudget.spentUsd` and `allSpentUsd` match hand sums of budgeted and
all rows; `compat-081.sh` passes locally in proxy-container mode. Breaks: trust `caller` unvalidated; drop `budgeted`
from the index `INCLUDE` (the EXPLAIN test fails); sum all spend into `spentUsd`; count non-serve keys.

**S4 decisions (owner, 2026-12-26; deferred at the S0 pick, decided before the build):**
1. **Usage "By caller"** follows the page's date range and includes a "no caller" row: runs started without a serve key
   (the app's own runs, a static-key or Console-key serve), so the rows add up to the page's totals.
2. **Every change to a serve key's limits or budgets writes an audit entry** (who, what changed from → to, when), like
   key create and revoke (screen contract §22.7 gap 2: the dialog's "Every change is in the audit log" stays).
3. **A key at its hard monthly budget carries `refusedUntil`** (the start of the next budget month, UTC) in the key's
   own data (the key answer and `keyBudget`), shown later on the keys page (§22.7 gap 3: the keys page needs no second
   read for the pill's date).
4. **A $0 hard limit is allowed** and means every run with the key is refused (`BUDGET_EXCEEDED`) until it is raised;
   there is no separate pause flag: revoking stays the way to disable a key (§22.7 gap 4).

**Build notes (S4, recorded as they are decided; the Implementation record lists them as deviations):**
- `spans.serve_key_id` (+ partial index `spans_serve_key` in the runs list's order) is added beside
  `usage.serve_key_id`: the runs list's `?serveKey=` filter, the run answer's `serveKey` and the "By caller" runs count
  need a validated per-run value, and `spans.attrs.caller` holds whatever the event sent (D14 keeps invalid values
  there). Written under the same validation as `usage.serve_key_id`.
  Owner accepted (2026-12-26).
- 0011's down lists the serve keys whose limits or budget it drops before it runs (log, CLI line, the one
  `migrated_down` audit row), as 0010's down lists the serve keys it deletes.
- **The key limits edit** (`PATCH /api/projects/:id/keys/:keyId`, admin): an absent field stays, `null` clears; every
  bad field answers `400 VALIDATION` with `fields: { <name>: <rule> }` (`above_hard`, `min_0`, `min_1`,
  `whole_number`, `max`, `not_a_number`, `unknown`) and fixed text, before any SQL (the 0011 CHECK stays as the
  backstop, owner 2026-12-26); rates are whole numbers 1 … 1,000,000, money 0 … `USD_MAX` with 6 decimals. An ingest or
  evals key answers `400 VALIDATION` ("only serve keys have limits"), a revoked one `409 KEY_REVOKED`; the key row is
  locked, so a racing revoke gives one or the other, never half. Audit action `key_limits_updated` with the changed
  fields from → to (an unchanged save writes none). Every key answer (list, create, revoke, edit) carries the four
  limits, `budgetState` and `refusedUntil` (null for ingest and evals keys).
- **Per-key spend alert (owner, 2026-12-26):** one alert per serve key per threshold per budget month, through the
  project alert's machinery, with `serveKeyId` in the webhook body. Reason: the approved Edit limits dialog promises it
  ("One alert when this key's spend passes it"), and a soft limit with no alert would be a dead control.
- **The reads.** Every run row (runs list, running now, the run's trace answer, a session's runs) carries
  `serveKey: { id, label } | null`; `GET …/runs?serveKey=<key id>` filters (in the cursor's filter hash; 16 hex digits
  or `400`). `GET …/usage?by=serve_key&range=7d|30d|90d` answers `byServeKey: [{ serveKey: { id, label, revoked } |
  null, runs, calls, tokens, costUsd, unpricedCalls }]` over the Usage page's own range (app time, whole UTC days):
  keys by cost, then the no-caller row, so the rows add up to the page's totals. **Deviation (better for the keys
  page):** the keys table's "Spend this month" comes from the key answer (`spentUsd`, `allSpentUsd`: `keyBudget`'s
  numbers, read with `budgetState` in the same statement), not from `usage?by=serve_key`: the page shows exactly what
  serve enforces, by the budget month and `received_at`, with no second read (§22.7 gap 1); the usage read is the
  Usage page's "By caller".
- **Serve keys fail closed (owner ruling, 2026-12-26; replaces §6.5's "a serve process ignores absent blocks"):** an
  authorize answer without readable `keyBudget` and `limits` answers `503 SERVE_CONSOLE_INCOMPATIBLE` ("serve keys need
  Console 0.9.0 or newer"), is never cached, turns `/readyz` not ready and is logged once a minute; a key never runs
  without its budget. The startup probe can't tell (it asks about a key that is never active), so the first key check
  decides. A key's `limits` replace serve's per-caller defaults; with a per-caller value in the JSON config, the
  stricter wins (the plan named no rule; owner: the stricter one). The key's budget also acts inside running runs (a
  key guard on the last known key state), beside the project guard serve now turns on (D16's existing deny path).
- **SDK side in S4 (owner, 2026-12-26):** chunk F builds serve's admission refusal for the project budget AND the key's
  (D16 `429 BUDGET_EXCEEDED` + `Retry-After`) and applies `limits` per key; same PR, its own commits, an SDK CHANGELOG
  entry apart from the Console 0.9.0 one. Reason: an unenforced hard limit would be a dead control, and the UI journey
  depends on it.
- **Gap found in S4 (S2 scope):** the released serve (`src/serve/auth.ts`) parses only the authorize answer's `budget`
  block; D16's admission refusal (`429 BUDGET_EXCEEDED` on a hard state) and the per-key `keyBudget` / `limits` are not
  built, so a per-key hard limit set in the Console would stop nothing. S4 builds the SDK side too (chunk F): serve
  reads `keyBudget` and the project block at admission and applies `limits` per key, with the startup line for a
  Console that answers without them.

### 12e. S5 — Console web (PR 5)

The S0 pick 1:1 (sketch-vs-built pairs, e2e journeys per §18). No undrawn controls.

### 12f. S6 — image, docs, release (PR 6)

`serve/Dockerfile` (Node 24.24 base like the Console image, non-root, `tsx` runtime, config at `/etc/steward/
steward-serve.json`, data at `/data`), `.github/workflows/serve-image.yml` mirroring `console-image.yml` (pinned actions,
amd64+arm64, `edge` + `sha-` on main, `X.Y.Z`/`X.Y` on the SDK tag `vX.Y.Z`, attestation, verify-by-digest smoke test
that starts the image with a config and calls `/healthz` and one run against a mock provider). Docs: `docs/serve.md`,
README docs-table row, CHANGELOG `[Unreleased]` first, ROADMAP item 1 → Built, ACP row points at serve.

## 13d. Error codes

Serve (problem JSON / OpenAI shape in the adapter): `UNAUTHENTICATED` 401, `AUTH_UNAVAILABLE` 503, `NOT_FOUND` 404,
`VALIDATION` 400, `BODY_TOO_LARGE` 413, `UNSUPPORTED_MEDIA_TYPE` 415, `RATE_LIMITED` 429, `SERVE_BUSY` 429,
`BUDGET_EXCEEDED` 429, `IDEMPOTENCY_MISMATCH` 422, `RUN_ACTIVE` 409, `RUN_FINISHED` 409,
`SERVE_DRAINING` 503, `AGENT_UNAVAILABLE` 503 (Console agent not loaded); run errors reuse `LoopErrorCode`s plus
`SERVE_RESTARTED`, `SERVE_HOLD_MAX` (S2: an unstored `wait` whose wall serve clamped to `STEWARD_SERVE_HOLD_MAX_S` and
that stopped there, distinct from the agent's own `BUDGET_EXCEEDED`), `TOOL_UNAVAILABLE`, `KEY_REVOKED` (S4, owner
ruling: the run's serve key was revoked while it ran; the key guard's refresh found it inactive and denied the next model
call; `stopReason` `key-revoked`; a deny code kept at `beforeModelCall`); and `SERVE_TIMEOUT` 503 (S2:
a non-holding route past the D22 handler deadline). Startup: `SERVE_OPEN_BIND`, `SERVE_ENTRY_INVALID`, `SERVE_CONFIG_INVALID`,
`SERVE_TOOL_COLLISION`, `SERVE_TOOL_NAME`, `SERVE_STORE_LEASED`, `SERVE_CONSOLE_TOO_OLD` (r3: no authorize route).
Connection-level (r3, H2): `408 Request Timeout` from Node when a request does not arrive within its deadline; sockets
over the connection caps are closed without an answer. Adapter only: `unsupported_parameter` (incl. `store: false` with
`background: true`), `previous_response_not_found`, `model_not_found`; at the non-stream hold cap the adapter answers
`incomplete` with `incomplete_details.reason: null` and `steward.stopReason: 'max_hold'` (r4 N1, r5 N5). `IDEMPOTENCY_IN_PROGRESS` is dropped (an in-flight replay attaches, D11).
Review L1 (S2): `BAD_REQUEST` (400), `REQUEST_TIMEOUT` (408) and `HEADERS_TOO_LARGE` (431) for errors Node's HTTP parser raises
before a request exists, answered as the same problem JSON with `Connection: close` and never a byte of the request.

## 15. Security review

- **Keys:** serve keys and the static key are hashed (SHA-256) for cache and compare; never logged (Fastify's request
  logger redacts `authorization`; a planted-key log test per stage); the Console ingest key never reaches MCP children
  (D8: exact env key set, M1).
- **Prompt injection through MCP tools:** tool results are data in tool messages, cut at 64 KiB; tool descriptions are
  pinned at startup (D7); approvals can gate any MCP tool by its full name; docs say which tools act.
- **SSRF:** streamable-HTTP URLs come from the operator's config, so private networks are allowed only per server by
  `allowPrivateNetwork`; link-local/metadata always refused; resolution pinned per connection as the Console's webhook
  sender does; redirects only within the origin, each hop re-guarded (L3, §12a).
- **Body and stream limits:** §5 D22; SSE streams per run and per process capped; a stream ends at the run's wall + 60 s.
- **CORS:** off by default; allow-list only; `Authorization` never reflected with `*`.
- **Isolation:** D9 ownership on every id-bearing route, incl. `previous_response_id` and `conversation`.
- **Leak paths:** logs (codes and ids only); error messages (problem `detail`, the run object's `error.message` and the
  adapter's `error.message` are fixed text per code, never input, provider or tool text: L5); metrics (no key or content
  labels); the run store (stored answers and deltas pass `redactText` first, M5; retention §7); the session transcript
  (unredacted, needed for the next turn; ownership + retention); backups of the store (hold what the store holds);
  **unstored runs** (`store: false`, H3) leave only usage, cost, error code, timings, agent and caller anywhere — run
  store, session store, idempotency store, Console content, logs, backups — plus, by decision (r4, N2a), the redacted
  args of an approval-gated tool call in the Console approvals store; proven by the planted-marker test (§12b).

## 15a. Pitfalls walk (r2; `references/console-pitfalls.md` and the phase-9 review's finding classes)

| Pitfall / finding class | Applies? | Where handled |
|---|---|---|
| Plain `fetch` for outbound HTTP; proxy env bypass; URL parse errors carry tokens | yes (streamable-HTTP MCP URLs; tokens in headers or query) | §12a custom `fetch` on `node:https` + explicit `Agent`; config URLs parsed in our own `try`, a refusal names the server only |
| Request `timeout` is idle-only | yes | per-call total deadline (`AbortSignal.timeout`) plus the MCP request `timeout` (p1) |
| `AbortSignal.timeout` bounds (negative throws, ≥ 2³¹ fires at once) | yes (`waitMs`, `timeoutMs`, wall) | clamped to `[0, 2³¹−1]` in S2; a test per field |
| Idempotent create under concurrency (`ON CONFLICT DO NOTHING` + re-select misses 10–18 %) | yes (D11) | PG: `INSERT … ON CONFLICT DO UPDATE SET <no-op> RETURNING *, (xmax = 0) AS created`; SQLite: insert and read in one transaction; a 50-way race test on both stores |
| `jsonb` equality as text | yes (idempotency body compare) | compare SHA-256 of canonical JSON (sorted keys), never stored text |
| Answer parked waits at shutdown; `Connection: close` on the 503 | yes (`wait` creates, `GET …/wait`, SSE, approval waits) | §12b drain: `preClose` ends streams with `run.status` + close; every parked waiter answers `503 SERVE_DRAINING` + `Retry-After` + `Connection: close`; the test parks a `GET …/wait` and asserts both headers (r3, M4) |
| Long-poll caps per tenant then instance, before DB work; register before read | yes (r3, M4) | §6.2, §8: waiters 8 per caller / 512 per process, one per (caller, run), checked before the store read; register-before-read test |
| Check stream caps before `reply.hijack()` | yes | S2 caps checked first, refused as problem JSON with `Retry-After` |
| A graceful close vs a crash (approvals DELETE) | yes | released SDK behaviour on abort; serve's drain aborts runs, which sends the DELETE; a crash leaves the approval to expire (documented) |
| A capped list returns `total` | yes | sessions and runs lists return `total` |
| Never expose key ids on public endpoints | yes | `/healthz`, `/readyz` content-free (no key id, no Console URL) |
| `pg` returns `numeric` as string | yes (cost) | the serve store keeps `cost_usd` as `double precision`; S4 converts `numeric` explicitly |
| Budget guard: unknown state = stale; 401/403 doesn't overwrite | yes | released guard for the project budget; `keyBudget` follows the same rules (test) |
| Migration rollback honesty (`DB_NEWER_THAN_CODE`), compat scripts, `INCLUDE` on hot aggregates | yes (S4) | §12d, §17 |
| Cached-key revocation delay (phase-9 D13 class) | yes | D17: ≤ 60 s, plus a configurable stale-if-error (default 10 min, 0–60 min), worst case printed at startup and in docs (L2) |
| Request receive time unbounded (body drip) and no connection cap (r3, H2) | yes | D22: top-level `requestTimeout`, `maxConnections`, per-address count (p7) |
| A value a new path accepts that an existing path validates (phase-9 review class) | yes (`caller.keyId`) | D14: hex16 + serve key of the same project; L2 shows the released Console accepts anything |
| Size from measured bytes; caps per tenant AND install-wide (phase-9 review class) | yes | §8 (p6), caps per caller and per process |
| Unverified precedents (phase-9 review class) | yes | §2a; unquoted ones marked |

## 16. Dependencies (owner OK needed)

| Package | Where | Why | Alternative and its cost |
|---|---|---|---|
| `fastify ^5.12.10` | SDK `dependencies` (moved from dev) | serve owns its HTTP server; same major the Console runs | `node:http` by hand: re-implementing body limits, parsers, error handling (~1,000 lines) |
| `openai` (latest 7.x at build time) | SDK `devDependencies` | S3 contract tests drive the adapter with the official client | hand-written fixtures only: no proof a real client accepts the stream |
| `openai` Python package (pinned exact version: `openai==3.76.1` with `pydantic==2.14.4` on Python 3.13.18 (CI; 3.13.7 has no `actions/setup-python` build for the `ubuntu-latest` image, Ubuntu 26.04, so the first CI run failed at setup; 3.13.18 is the newest 3.13 build there), the latest openai on PyPI 2026-12-26; CI job `openai-python-fixtures`, `actions/setup-python` v7.1.0 by SHA) | a CI step only, in its own virtualenv; in no package | runs the adapter's fixtures through `Response.model_validate` (N5): the Python client validates strictly, the JS one does not | none: without it a non-standard value reaches Python callers unseen |

No other new dependency: MCP client from `@modelcontextprotocol/sdk` (present), zod (present), SSE and OpenAPI by hand.

## 17. Migration, compatibility and rollout

- SDK 0.17.0 adds `caller?` to events (v1 additive): Consoles 0.7.0 and 0.8.1 store it in `spans.attrs` and ignore it
  otherwise (L2, proven on both running releases).
- Serve against an older Console (0.7.0–0.8.1, the releases that have serve keys): serve keys, project budget, approvals
  and versions work; per-key budgets/limits are off with a startup line (no `keyBudget`, L3 on both). Before 0.7.0 there
  is no authorize route: serve's `console` auth mode refuses to start against it (`404` on the authorize probe at
  startup → `SERVE_CONSOLE_TOO_OLD`).
- **Console 0.9.0 rollback (r3, M2), the honest path:** stop 0.9.0 → run 0.9.0's `migrate --down-to 0010` (it takes a
  pre-migration dump first) → start the **0.8.1** image. The 0.8.1 image refuses to start on the migrated database
  (`DB_NEWER_THAN_CODE`) until the down has run. Lost by the down: the per-key limits and budgets on `project_keys`, the
  `serve_key_id` attributions on usage rows (per-key spend history for the period becomes unattributable; the rows and
  their cost stay), and every per-key hard stop in force stops applying; the project budget and its hard stop are
  unaffected. Alternative: restore the pre-migration dump into the 0.8.1 install — keeps nothing written since the
  upgrade (runs, usage, keys). `compat-081.sh` proves the first path in CI (§12d).
- Serve store: created on first start; a future store change ships its own migration step in the store code.

## 18. UI journeys

Admin sets a serve key's monthly hard limit → a caller's runs are refused at the limit → the run list filtered by that
key shows the refused attempts' absence and the spend; member reads per-key spend. (Completed with the S0 pick.)

## 19. Risks

| Risk | Mitigation |
|---|---|
| MCP server changes behaviour or is hostile | D7 pinning, D8 env, approvals by tool name, result cuts |
| OpenAI Responses API evolves | adapter pinned by contract fixtures; unknown params refused by name, not silently |
| Long runs behind proxies | background mode + re-join (D10) |
| Single process per store | lease (D13); multi-replica is out of scope with a trigger |

## 20. To confirm at plan approval

D4–D22 above; server-run tools hidden from the adapter's output items (§6.3); stale-if-error default 10 min,
configurable 0–60 min (D17); default limits (§6.4, §8: runs, streams, waiters, connections); request deadline 30 s and
headers 10 s (D22); port 8787; SQLite default store path; retention: run events 24 h after the run ends, run rows
30 days, idempotency rows 24 h (§7); `store: false` semantics incl. refusing it with `background: true` (§6.3, §7);
redaction of stored text with the session transcript left as is (§7); hold maxima 55 s / 540 s and the attach-or-cancel
rule for dropped holds (§6.2a); the stop-reason vendor field (N5); the 60 s storm window (N6); trust-list bounds /8 and /32
(N7); attaching instead of 409 (N8); approval args of unstored runs still sent (§7); `STEWARD_SERVE_TRUST_PROXY` format (§9); image tag train = SDK version (OQ3 decides
npm only); assumed volume (§8).

**Approved by the owner, 2026-12-26:** "go ahead. as long as we don't settle for low and that's for the best of this
project". Approved: this plan r5 with every item in this section; OQ1 (a) per-key spend, monthly budgets and
runs/min + concurrency limits per serve key; OQ2 (a) durable run records, queued runs restart, running runs become
`interrupted` and resume on request or automatically for agents with idempotent tools; OQ3 (a) publish the SDK to npm
as stage S7 before S6's release; the §16 dependencies (`fastify` to `dependencies`, `openai` JS as a dev dependency,
the pinned `openai` Python package in one CI step). The approval holds for the best option only: no stage trims scope
to save effort.

## 21. Out of scope (revival triggers)

| Item | Comes back when |
|---|---|
| MCP server face of serve (agents as MCP tools) | a caller wants an agent from an MCP client (Claude Desktop, IDEs) |
| A2A | an agent from another framework must call ours |
| Multi-replica serve on one store | one process can't carry the load |
| ACP editor connection | an editor needs a Steward agent (ROADMAP) |
| Durable turn engine on Postgres | a chat host needs queue/steer on Postgres |
| Per-key limits set from the Console beyond runs/min and concurrency | a caller needs token-rate limits |

## Owner questions

**OQ1. Per-serve-key spend and budgets in this release?** (a) **Recommended:** key id on usage, per-key monthly soft/hard
budget and runs/min + concurrency set per key in the Console (S4, S5, S0 sketch round). Precedent: LiteLLM virtual keys
with per-key budgets and limits, OpenAI project keys with spend limits. Not just the cheaper option because F1 promised
per-key budgets and a shared serve with one project budget lets one caller exhaust everyone's. Verdict (r2): **best**
(the larger option); LiteLLM per-key budgets and rate limits quoted in §2a (r3). (b) attribution only
(spend per key shown, no per-key limit): saves the key editor UI and the authorize additions (~1 server sub-chunk, the
editor dialog); cost: one runaway caller stops every caller of the project. (c) neither: saves S4/S5 and S0 entirely
(~2 PRs, ~2 × 35 min console-web CI); cost: no one can tell which caller spent what. Storage of (a): ~1.9 MB/year.

**OQ2. What happens to running runs on restart?** (a) **Recommended:** durable run records on SQLite or Postgres;
queued runs restart; running runs become `interrupted` with their partial transcript and resume on request, or
automatically for agents that declare idempotent tools. Precedent: Temporal (retries assume idempotent activities),
Agent Protocol's `interrupted` thread status (both quoted in §2a). Verdict (r2): **best, not only simpler**; (b) looks
more capable but breaks the idempotency rule Temporal states. (b) automatic resume of every run: repeats non-idempotent tool calls (a refund
twice) after a crash. (c) memory only: saves the store (~2 days of the S2 stage, two store implementations); cost: every
restart loses every run's state and re-join.

**OQ3. Publish the SDK to npm (built JS + types) before the serve release?** (a) **Recommended:** yes, stage S7 before
S6, so `npx @mainactordev/steward serve ./agents.ts` works without a git dependency or `tsx`. Precedent: Mastra and
LangGraph.js ship on npm (not quoted; their install docs are `npm install` lines). Verdict (r2): kept as an owner
question, not engineering, because it changes how the project is distributed and adds a public package to maintain.
(b) keep git-dependency + `tsx`: saves S7 (~1 PR: build step, exports map, CI publish with
provenance); cost: TS users who aren't on Node ≥ 24.12 with `tsx` can't run the entry file; only the image works for them.

## Fix pass (r5)

Diff check (r4) in the review file: ready for owner approval, four Low findings. New probe **p10**
(`oai/p10-trust-parser.mjs`, Node 24.24.0 and 24.12.0, identical). The reviewer's r5–r7 are the other evidence
(`research/20261226-steward-serve-review/out/`).

| Finding | Change | Evidence |
|---|---|---|
| N5 non-standard `incomplete` reason | §6.2a adapter row, §12b test, §13d, the r4 fix row: `incomplete_details: { reason: null }` + `steward: { stopReason: 'max_hold' }`; fixture `response-incomplete-max-hold.json`; test runs the fixture through the Python client's `Response.model_validate`; break "answer `reason: 'max_hold'`" | reviewer r5: `model_validate` rejects `max_hold` (`literal_error`), accepts `null` + the extra and keeps it |
| N6 keyless retries behind a 60 s proxy | §6.2a: docs name nginx's default `proxy_read_timeout` 60 s and show 600 s; the proxy idle timeout must exceed the hold; startup line when a proxy list is set; storm warning (same caller, same body hash, within 60 s of a cut keyless hold), one per caller per minute; §12b test and break | p8 (resets and `>=500` retried with the same body); openai-node README retry list |
| N7 trust-list parser edges | §9: one parser feeds both matchers; refuses presets, host names, zone ids, host bits set, IPv4 < /8, IPv6 < /32, embedded-IPv4 ranges judged by their IPv4 part; mapped peers unmapped first; §12b tests and breaks | p10: 6 accepted / 17 refused of 23 cases; proxy-addr and `BlockList` agree on 16 peers incl. 4 mapped; reviewer r6/r7 |
| N8 409 departure, waiter rule | D11 text: departure from the IETF draft's SHOULD 409 and Stripe stated with the reason; §6.2 waiter rule: slots free on disconnect, a live parallel duplicate is an additional waiter within the caps, never released by a newer one; §12b tests and breaks | `out/precedents/EXCERPTS.md`, IETF draft-07 row (draft-07 text quoted by the reviewer at lines 341-343) |

## Fix pass (r4)

Diff check (r3) in the review file: N1 High, N2 and N3 Medium, N4 Low. New probes, each on Node 24.24.0 and 24.12.0
(identical apart from timings): **p8** (`oai/p8-long-holds.mjs`, run with `full` for the 55 s / 65 s legs) and **p9**
(`oai/p9-trust-proxy.mjs`). Quotes added to `out/precedents/EXCERPTS.md`.

| Finding | Change | Evidence |
|---|---|---|
| N1 long holds cut | New §6.2a: stored `wait` creates and `GET …/wait` max 55 s (202 + `Location` at the clamp for creates, 200 current state for `GET …/wait`); the adapter's non-stream call and unstored `wait`s hold for the agent's wall clamped to `STEWARD_SERVE_HOLD_MAX_S` 540 s (under the client's 600 s), answering `incomplete` with the stop reason (adapter; r5 moved it to `steward.stopReason`, N5) or `failed`/`wall` at the cap; holding routes exempt from the 30 s handler deadline, socket timeout raised to hold + 10 s, TCP keep-alive; dropped holds: with `Idempotency-Key` the retry attaches (D11, `409 IDEMPOTENCY_IN_PROGRESS` dropped), without one the run is cancelled; S2 tests and breaks | p8: 55 s hold under 60 s idle → 200; 65 s hold with raised socket timeout → 200; scaled 5 s hold under 2 s idle → `UND_ERR_SOCKET` at ~2 s unless raised; client: `maxRetries` 2, `timeout` 600 s, reset → retried with the same body, timeout → 3 requests, `idempotencyKey` option not sent, header sent on every attempt; RFC 9110 §15.3.3; README "10 minutes" |
| N2a approval args | Kept (safety control), listed in §7 and §15 | `src/console/approvals.ts:203-207` |
| N2b content switch | `ContentOptions.skip(ctx)` added to S1's files with a test and breaks; §7 uses it | `src/console/content.ts:25-32` (no such option today) |
| N2c native background / 202 | Native `store: false` + `background` → `400`; an unstored `wait` holds for the clamped wall and never answers `202` | §6.2, §6.2a |
| N2d restart | Unstored `queued`/`running`/`waiting_approval` runs → `failed` `SERVE_RESTARTED`, not resumable; `resumeOnRestart` skips them | §7, §12b |
| N2 metadata | Not stored for unstored runs | §6.3, §7 |
| N3 trust proxy | `STEWARD_SERVE_TRUST_PROXY` = address/CIDR list (refuses `true`, `*`, `/0`, hop counts); per-address cap skipped only for listed peers; same list to Fastify `trustProxy`; one warning per peer per minute; startup line; tests | p9: listed `127.0.0.1/32` → 7 of 7 sockets open, `request.ip` from `X-Forwarded-For`; unlisted (`10.0.0.0/8`) or empty → 3 of 7 closed at cap 4, one warning, `request.ip` = socket peer |
| N4 `unsupported_parameter` | §2a cites OpenAI's own error body from secondary sources (labelled), fixture planned | `openai-python#2072` (GitHub API), community thread snippet |

## Fix pass (r3)

Review: `reviews/20261225T235403Z-steward-serve-plan-review.md` (r2: not ready; 3 High, 6 Medium, 6 Low). New probes
this pass: **p7** (`oai/p7-request-deadline.mjs`) and **p7b** (`oai/p7b-timeouts-order.mjs`), each on Node 24.24.0 and
24.12.0 (`out/p7*.node24.24.0.json`, `.node24.12.0.json`; identical apart from timings and close-vs-reset of the dropped
socket). Quotes fetched 2026-12-26 into `out/precedents/EXCERPTS.md`.

| Finding | Change | Evidence |
|---|---|---|
| H1 stale release baseline | Header names Console 0.8.1 and the released tags; S4/S5 ship as **0.9.0**; S4 adds `compat-081.sh` (+ `check.yml` step) with the review's sequence; existing `compat-050/060.sh` read the latest id and need no edit (S4 runs them); rollback image is 0.8.1; every `0.7.0`/`0.8.0`/`compat-070` mention given a disposition (table below) | `git tag -l 'console-v0.*'`; `console/server/package.json` 0.8.1; `console/deploy/compat-050.sh:67` (`LATEST=… tail -1`); L1–L3 on 0.7.0 and 0.8.1 |
| H2 body deadline, connection cap | D22: top-level `requestTimeout` 30 s (≥ headers 10 s, checked by serve's own config), `maxConnections` 1,024, 64 per address; §8, §9; S2 tests + breaks | p7: body drip `408` at 3.08 s under a 3 s deadline (both Nodes); a 6 s SSE answer survives a 3 s `requestTimeout` (12/12 events); `requestTimeout` under `http:` reads back 0; `maxConnections` 8 → 4 of 12 sockets dropped, later request 200. p7b: both timeouts under `http:` with headers > request → `ERR_OUT_OF_RANGE`; top-level request below headers → silently accepted. Reviewer r2: open at 20 s with 0 |
| H3 `store: false` | §7 "Unstored runs" table: no answer, no events, in-memory session, idempotency `{ id, status }`, Console content off, logs codes only; §6.2 native `store`; §6.3 `404`s and `background` refusal; §15; planted-marker test over SQLite file + WAL, `pg_dump`, logs, Console content POST | `openai` 7.82.1 type docs: "Whether to store the generated model response for later retrieval via API … stored for at least 30 days" |
| M1 stdio env | D8, §2a, §12a: default-list keys passed as `undefined`; exact key-set test; break kept and made concrete | reviewer r1 (`research/20261226-steward-serve-review/out/r1-stdio-env.node24.*.json`); SDK 1.32.3 `stdio.js` spread order |
| M2 rollback honesty | §17 rewritten: stop → `migrate --down-to 0010` (dump first) → 0.8.1; refusal until then; losses listed; dump-restore alternative | butler rule on `DB_NEWER_THAN_CODE` and compat scripts |
| M3 spend split + index | §2 `budgeted` column; §6.5 `keyBudget { spentUsd = budgeted, allSpentUsd }` with the project's state function; index `INCLUDE (cost_usd, budgeted)` + EXPLAIN pin; §12d tests/breaks | `budget/spend.ts:33,53`; `out/L2-db-c081.txt` |
| M4 waiter caps | §6.2, §8, D15, §15a: 8 per caller / 512 per process, one per (caller, run), before store reads, register-before-read; shutdown answer for a parked `GET …/wait`; S2 tests + breaks | `references/console-pitfalls.md` "Long-polls and waits" |
| M5 redaction | §7: `redactText` on stored answer, deltas, tool I/O; `error_message` not stored; session transcript decision stated; tests + breaks | `src/console/redact.ts:1-4, 195` |
| M6 unverified precedents | §2a: LiteLLM, VS Code `${env:}`, OpenAI `store` verified with quotes; GitHub 404 partly; `unsupported_parameter` stays "no precedent checked" with the reason the choice stands; OQ1 now rests on a quoted precedent | `out/precedents/EXCERPTS.md` |
| L1 SSE buffer numbers | D22 cites the 1 MiB cap as the guarantee; S2 tests a forced fill | reviewer p5 replays (1.48 MB / 2.14 MB peaks) |
| L2 stale-if-error fixed | `STEWARD_SERVE_STALE_IF_ERROR_S` (600, 0–3,600); worst case printed; test at 0 and default | D17, §9 |
| L3 redirect rule | One rule in §12a and §15: SDK default `same-origin`, each hop through the pinned `fetch` and re-guarded; tests for same-origin-to-private and cross-origin | SDK `streamableHttp.js:34,103-104`, `shared/transport.js` `followWithinOrigin` |
| L4 §20 retention | §20 lists 24 h / 30 d / 24 h and the new confirmables | §7 |
| L5 echoed error text | §6.2 run `error.message`, §6.3 adapter `message`, §15: fixed text per code; planted-marker test | §12b |
| L6 empty `pgsock/` | Not a plan change: the evidence copy must drop `pgsock/` (and `pg/`) before commit; listed for the parent in `PROGRESS.md` | review L6 |

Release-number dispositions (H1):

| Where | Text | Disposition |
|---|---|---|
| header line 10 | "released in Console 0.7.0" (serve contract) | correct history, kept |
| header "Premises" | "Console 0.7.0 released" | **fixed** → 0.8.1 + tag list |
| Status / r2 history / §2 live table / r2 self-review | L1–L3 on 0.7.0 and 0.8.1 | correct history, kept |
| §2 authorize route | "released 0.7.0" | kept, + "unchanged in 0.8.1 per L1" |
| §3 item 5 | "a running Console 0.7.0" | **fixed** → 0.7.0 and 0.8.1 |
| §4 S4, S5 | "Console 0.8.0" | **fixed** → 0.9.0 |
| §4 order, §6.5 | "(0.7.0)" as the Console without `keyBudget` | **fixed** → 0.7.0–0.8.1 (L3) |
| §12d | `compat-070.sh`, "the 0.7.0 image refuses" | **fixed** → `compat-081.sh`, 0.8.1 image |
| §17 | "Console 0.7.0 stores it", "Console 0.8.0 rollback", "the 0.7.0 image refuses" | **fixed** → 0.7.0 and 0.8.1 store it (L2); 0.9.0 rollback to 0.8.1 |
| Drafting notes (r1) | "a running 0.7.0", "Console 0.7.0 answers" | r1 history, kept (closed by L1–L3) |

## Self-review, second pass (r2)

- **Corrections by name:** MCP SDK version (stale install; lockfile 1.32.3); provider block (registry v2, not
  `ExecutorConfig`); D22 (headers check interval, socket idle 60 s above the SSE ping, SSE buffer cap); run-event
  retention 7 d → 24 h after the run ends; D9/D10 precedents (GitHub unquoted; Agent Protocol's join doesn't replay);
  S1 custom `fetch` for streamable HTTP; secrets in §6.4 by `apiKeyEnv`.
- **Live claims now proven on running releases:** authorize answers and cache headers, `caller` → `attrs`, no
  `keyBudget`/`limits`, migration count 10, serve keys can't ingest — on 0.7.0 and 0.8.1 alike.
- **Still open for the reviewer** (r4 closed `unsupported_parameter` with secondary sources; r3 closed: LiteLLM, OpenAI storage period, VS Code `${env:}`, the `fetch` option on
  1.32.3 — the reviewer confirmed it): OpenAI `unsupported_parameter` (no precedent), background cancel, WHATWG reconnection text, VS Code `${env:}`; the
  Python `openai` client live check (documented, not run); p5 and p6 on Node 24.12 (not run; p5's numbers are Node
  defaults, so the reviewer replays p5 on 24.12); a 50-way idempotency race probe on both stores (planned as an S2
  test, not probed); the `fetch` option on MCP SDK 1.32.3 (read on the stale 1.32.2 install); the sketch round itself.
- **Owner questions re-checked:** OQ1 and OQ2 recommend the larger option backed by quoted (OQ2) or to-be-quoted (OQ1)
  precedent; OQ3 stays an owner question (distribution). None moved to "To confirm".

## Drafting notes (author's own)

Self-review of r1 against the phase-9 review's finding classes and the brief:
- **Unproven "released Console accepts X" claims:** p2 ran the released schema code from source, not a running 0.7.0
  server; L1 (authorize round trip with cache headers), L2 (`caller` on a real `/v1/events` POST lands in `attrs`, usage
  unchanged) and L3 (Console 0.7.0 answers `keyBudget`-less) must run against a live release server in chunk 2.
- **Precedents not yet verified from source:** D7 (tool pinning source), D8 (`getDefaultEnvironment` behaviour of the
  installed MCP SDK), OpenAI `unsupported_parameter` and background/cancel routes, Agent Protocol `interrupted`, the
  idempotency-key option of the `openai` client. Each is either verified with URL and date in chunk 2 or marked "no
  precedent checked".
- **Version mismatch:** `@modelcontextprotocol/sdk` resolves 1.32.2 against `^1.32.3` — check the lockfile and a fresh
  frozen install before S1 relies on client APIs.
- **Node 24.12 replay** of p1–p3 not done; the SDK job runs 24.12.
- **Sizing (§8)** is an estimate; p6 (a seeded store at 10×) is chunk-2 work, as are caps per caller AND process-wide
  measured on SSE fan-out.
- **Console pitfalls cross-check** (`references/console-pitfalls.md`: long-polls and waits, shutdown leftovers, jsonb
  equality, `INCLUDE` on hot aggregates, compat scripts, path-param limits) — partly applied (D17, S4 EXPLAIN, compat
  script), not yet walked line by line.
- **Gaps I know of:** provider config field names in §6.4; the exact Fastify options per route in D22 need a slowloris
  probe; the `openai` Python client check is a documented live check, not CI; the sketch S0 screen list is a stub.
- **Drift to cheaper:** checked each OQ — every recommendation is the larger option backed by precedent; (b)/(c) costs
  are stated in PRs/CI minutes/storage.

## Evidence manifest

`research/20261226-steward-serve-premises/`: `p1-mcp-client.mts`, `p1-stdio-server.mjs` (written by p1),
`p2-ingest-caller-field.mts`, `types-shim.ts`, `oai/p3-openai-responses.mjs`, `oai/p5-slow-clients.mjs`,
`oai/p7-request-deadline.mjs`, `oai/p7b-timeouts-order.mjs`, `oai/p8-long-holds.mjs`, `oai/p9-trust-proxy.mjs`, `oai/p10-trust-parser.mjs`, `oai/package.json`, `p6-store-seed.mts`, `l-live.mjs`; outputs `out/p1…p3.node24.24.json` and `.node24.12.json`,
`out/p4-repo-facts.txt`, `out/p5-slow-clients.node24.24.json`, `out/p6-store-seed.node24.24.json`,
`out/p7-request-deadline.node24.24.0.json` and `.node24.12.0.json`, `out/p7b-timeouts-order.node24.24.0.json` and
`.node24.12.0.json`, `out/p8-long-holds.node24.*.json`, `out/p9-trust-proxy.node24.*.json`, `out/p10-trust-parser.node24.*.json`, `out/L-live-c070.json`, `out/L-live-c081.json`, `out/L2-db-c070.txt`, `out/L2-db-c081.txt`, `out/precedents/*`
(fetched source pages); `MANIFEST.sha256`.

## Implementation record — S1 (branch `wt/serve-s1`)

Built on the approved r5 plan (§12a) in four chunks. Every step went test-first (the new tests failed before the code
existed) and was committed only when vitest exited 0, with `test/boundary.test.ts` in every gate from chunk B on.

### Deviations (each accepted by the owner as better for the project)

| # | Deviation from §12a / §13d | Reason |
|---|---|---|
| 1 | New tool-span code `TOOL_TIMEOUT` for a call past its timeout, and `ABORTED` when the run's signal stops a call (§13d lists `TOOL_UNAVAILABLE` only) | An operator can tell a slow MCP server from a failing one |
| 2 | `ToolRegistry` names widened to `^[A-Za-z0-9][A-Za-z0-9_.-]*$`; `mcpTools` still enforces the provider rule `^[a-zA-Z0-9_-]{1,64}$` | MCP tools are often camelCase and D6 server names may start with a digit or capital; `<server>__<tool>` names must register |
| 3 | Pinned fetch: POST/DELETE get a total deadline (max(call, connect timeout) + 5 s) and a 16 MiB body cap; the long-lived server→client GET stream gets a headers-only deadline | A total deadline would cut the event stream every N seconds |
| 4 | Startup refusal `SERVE_MCP_CONNECT` (with `reason`: `blocked_address`, `dns`, `redirect`, `timeout`, `connect`) | §13d has no code for an unreachable server, and the tool list must be pinned at startup (D7) |
| 5 | Always refused beyond `169.254.0.0/16`: `fe80::/10` and the exact addresses `fd00:ec2::254` and `100.100.100.200` (never the whole `100.64.0.0/10`) | Those metadata endpoints sit inside ULA/CGNAT, which `allowPrivateNetwork` opens; Tailscale-style CGNAT servers keep working behind it (test: `100.100.100.100` passes with it) |
| 6 | The exact-env test ignores `__CF_USER_TEXT_ENCODING` on macOS only | macOS adds it to every new process (probe r1b shows it with env `{ PATH }` alone); Steward does not pass it |
| 7 | `mcpTools`, `pinnedFetch` and their types are exported from the package index too | Apps building their own runtime can use MCP servers as a tool source, not only serve |
| 8 | Streamable-HTTP servers (corrected by the review fix pass, H2): a server whose requests carry no session has no down state (a failed request answers `TOOL_UNAVAILABLE`, the next call tries again); a stateful server that ends our session (a `404` to a request with our session id, MCP spec, session management) goes `down`, a new session is made at once (shared by concurrent calls), the tool hashes are rechecked (D7) and the call is sent once more; while no session can be made, `status()` says `down` and the reconnect backs off as for stdio | The first wording ("stateless, the next call tries again") was false for stateful servers, which most deployed MCP HTTP servers are: they stayed `TOOL_UNAVAILABLE` until restart while `status()` said `up` |
| 9 | `ContentSkipContext` carries `traceId` beyond `{ runId, sessionId?, agent? }` | A run spawned by a skipped run has its own `run.start`; the trace id lets serve skip the whole tree |
| 10 | A non-boolean `skip` answer (e.g. a promise) counts as a throw: skip and log once | An `async` skip would otherwise be truthy-but-not-`true` and leak an unstored run's content |
| 11 | Without the exporter observer, `skip` is asked at the run's first captured hook (still once per run) | An app wiring only `interceptors` would otherwise never be asked |
| 12 | `onSettle` outcomes: approved, edited, denied, expired (incl. `APPROVAL_TOO_LATE` and the wall), cancelled, error; neither callback fires when no Console row was created; `onWait` also carries `traceId` and an ISO `expiresAt` | One closed set serve can map to `approval.settled`; no person was asked when no row exists |
| 13 | `caller` propagates to spawned children (`RunTrace.child()` and the supervisor fan-out) | A child run's spend belongs to the same serve key. Workflows and the conversation API build traces without a parent run, so serve (S2) passes `trace.caller` itself there |
| 14 | A malformed `trace.caller` is never stamped and never throws, but is counted (`stats().invalidCallers`) and logged once per telemetry instance with the reason class, never the value; `createTelemetry` gains an optional `log` | A silent drop would hide a serve wiring bug that mis-bills spend; per instance (not a module flag) keeps no hidden process state, and serve has one telemetry |

### Bugs found

- `src/orchestrate/supervisor.ts` built a spawned child's trace field by field and dropped `caller`, so an
  `agent.spawn` child's spend would not be charged to the serve key. The new `caller` fixture scenario (a parent and its
  spawned child) caught it; fixed in the same commit.
- Builder slip: the address-guard move first left `test/boundary.test.ts` red (undeclared `node:net`,
  `node:dns/promises`). Fixed in the next commit; every later gate ran the boundary test.
- Weak test: the deliberate break "follow `list_changed`" first survived, because the test judged the list before a
  re-list could land. It now counts `tools/list` requests on the fixture server (no timing); the break goes red with
  `expected '2' to be '1'`.

### Deliberate breaks (each file restored in `finally`, sha256 checked)

| # | Break | Red tests | Restored |
|---|---|---|---|
| 1 | §12a: inherit the full env into the stdio child | 2 failed / 25 | hash OK |
| 2 | §12a: drop the `undefined` overrides of the SDK default list (child got `HOME LOGNAME SHELL TERM USER`) | 2 failed / 25 | hash OK |
| 3 | §12a: follow `list_changed` | 1 failed / 25 | hash OK |
| 4 | §12a: remove the per-call timeout | 4 failed / 42 | hash OK |
| 5 | §12a: treat `isError` as success | 2 failed / 25 | hash OK |
| 6 | extra: a name collision does not refuse | 1 failed / 25 | hash OK |
| 7 | extra: no 64 KiB cut | 1 failed / 25 | hash OK |
| 8 | extra: the loop drops `ToolError` codes | 2 failed / 39 | hash OK |
| 9 | §12a L3: `redirectPolicy: 'follow'` | 2 failed / 17 | hash OK |
| 10 | §12a: the pinned fetch follows redirects itself | 2 failed / 17 | hash OK |
| 11 | §12a: skip the guard for DNS names | 4 failed / 17 | hash OK |
| 12 | deviation 5: link-local/metadata not always refused | 6 failed / 17 | hash OK |
| 13 | §12a: let `onWait` throw into the run | 1 failed / 35 | hash OK |
| 14 | §12a: stamp `caller` when no key id is known | 16 failed / 44 | hash OK |
| 15 | deviation 14: the dropped-caller log removed | 2 failed / 11 | hash OK |
| 16 | §12a: ask `skip` per item (no per-run answer kept) | 2 failed / 41 | hash OK |
| 17 | §12a: treat a `skip` throw as `false` | 1 failed / 41 | hash OK |
| 18 | deviation 10: a non-boolean answer is not a throw | 1 failed / 41 | hash OK |
| 19 | extra: `skip` asked at `run.start` but the hooks ignore it | 3 failed / 41 | hash OK |

### Verification

- SDK: `tsc --noEmit` clean; full suite (`vitest run --maxWorkers=2`): 85 files, 1036 passed, 6 skipped (5 are the
  Postgres leg of `storage-contract.test.ts` without `STEWARD_TEST_PG`, which passes 10/10 against a scratch
  PostgreSQL 17; 1 is the live-model eval, run only with `STEWARD_PROVIDER_BASE_URL`).
- Consumer: a scratch project with a plain `strict` tsconfig importing the package root and
  `@mainactordev/steward/net/address-guard` type-checks (with `allowImportingTsExtensions`, which any consumer of the
  TS-source package already needs); `tsc --ignoreConfig --strict … src` is clean.
- Console server: `tsc --noEmit` clean; `pnpm test` (both runs) against a scratch PostgreSQL 17 (`STEWARD_TEST_PG`):
  146 files, 1394 passed, plus `content-scheduler.test.ts` alone, 4 passed; nothing skipped.

### Review fix pass (independent review: changes required)

Every finding was fixed. Each fix had a test that failed first (a real stdio child, a real stateful HTTP server, real
TLS; waits on counters and log events, no sleeps). For the three test-gap findings (L3, L4 and part of L1), the new
tests passed on the old code by design, so the deliberate breaks below provide their red evidence.

| Finding | Fix | Test (red first) |
|---|---|---|
| H1 a stdio child that dies while other servers still connect stayed `up` and dead | close handler attached before `connect`; each server goes live as soon as it is listed; a connection already dead at that moment is never marked up | one server dies after `tools/list` while a second waits on a barrier (the first's mode file): `mcp.down` → `mcp.reconnected`, both `up`, the call works |
| H2 a stateful HTTP server that restarts never recovered | a `404` with our session id starts a new session (MCP spec), shared by concurrent callers; D7 hash recheck; the call is sent once more; `status()` down while it fails, backoff; the old connection closes when its last call answers | stateful HTTP fixture with `restart()`: re-init + resend, 4 concurrent calls share one session, a changed tool stays `TOOL_UNAVAILABLE` while the other serves, a server refusing sessions shows `down` then comes back |
| M1 a crash loop restarted every second | the backoff resets only after `healthyMs` (default `maxMs`, 30 s) of a live connection (`mcp.healthy`) | a child that dies after every `tools/list`: delays 20, 40, 80, 80, 80; with `healthyMs` reached each restart starts at 20 again |
| M2 `close()` left a reconnecting child running | `close()` closes and awaits the attempt in flight; a startup refusal no longer waits for the other servers' connect timeouts | `close()` during a reconnect to a child that never answers `initialize`: its pid is gone when `close()` resolves; a startup refusal kills a server still in `initialize` |
| M3 any string could become `errorCode` | `ToolError` throws unless the code matches `^[A-Z][A-Z0-9_]{0,127}$` (`TOOL_ERROR_CODE_RE`); the loop falls back to `TOOL_THREW` | 8 bad codes throw, 4 good ones pass, an overriding subclass ends `TOOL_THREW` |
| L1 `ca` replaced the root store | `extraCa` (public, documented) merged with `tls.rootCertificates` | the list holds every root plus the extra; a certificate the extra CA did not sign is refused (verification on); the HTTPS tests use `extraCa` |
| L2 docs said loopback needs the flag | docs follow the code and plan §12a ("https required except loopback"): a loopback host in the URL works without `allowPrivateNetwork`; a name that resolves to a private or loopback address needs it | (docs) |
| L3 pinned-fetch guarantees untested | tests added | POST total deadline while the body drips; GET headers-only (no headers refused, a stream outliving the request deadline read whole); body cap at and over the limit; proxy env in a child process (the global agent uses the proxy, `pinnedFetch` does not) |
| L4 `onSettle` branches untested | tests added | exporter close mid-wait → `error`; the run's wall → `expired`; `APPROVAL_TOO_LATE` → `expired`; each exactly once |
| L5 the skip answer could be evicted mid-run | pinned with the run: released at `run.end`; without the observer, kept until the run's deadline + 60 s, swept only then | `RUN_LISTS_MAX + 50` live runs, with and without the observer, a skip that would answer differently the second time |
| L6 `McpFetchRefusal`, `BackoffOptions` not exported | exported (with `caWithSystemRoots`, `DEFAULT_MAX_BODY_BYTES`, `PinnedFetch`, `TOOL_ERROR_CODE_RE`) | identity check against the index |
| L7 stderr split characters became U+FFFD | one `StringDecoder` per child | a `€` split across two stderr writes stays whole |
| N1 a skipped run's text can reach the Console as history in the next stored run of the same session | carried to S2 (below) | S2 Done-when bullet added in §12b |

#### Carried to S2

- **Unstored runs never share a session with stored runs** (review N1). `content.skip` drops only the skipped run's own
  content items. A later, non-skipped run in the same session still sends its full `model.input`, and that includes
  the skipped turn's text as history. S2 must run every unstored run (`store: false`) in its own in-memory session
  (§7 "Unstored runs") and never let it share a session with stored runs. Added to §12b's Done-when as one bullet with
  its test.
- Workflows and the conversation API do not pass `trace.caller` on their own (deviation 13); serve sets it where it
  runs them.

#### Fix-pass deliberate breaks (each file restored in `finally`, sha256 checked)

21 breaks, every one red, every restore hash OK:

| # | Break | Red tests | Restored |
|---|---|---|---|
| 1 | H1: servers go live only after all connected, dead connections marked up (the reviewed code) | 2 failed / 31 | hash OK |
| 2 | H2: a 404 with our session id is not treated as a lost session | 4 failed / 4 | hash OK |
| 3 | H2: the call that met the 404 is not sent again on the new session | 2 failed / 4 | hash OK |
| 4 | H2/D7: tool hashes not rechecked on a new session or reconnect | 2 failed / 35 | hash OK |
| 5 | H2: the old session connection is closed at once (aborts concurrent calls) | 2 failed / 4 | hash OK |
| 6 | M1: the backoff resets as soon as a connection is live (the reviewed code) | 1 failed / 31 | hash OK |
| 7 | M2: close() leaves a connection attempt in flight alone | 2 failed / 31 | hash OK |
| 8 | M2: a startup refusal waits for every other server (allSettled) | 1 failed / 31 | hash OK |
| 9 | L7: stderr decoded chunk by chunk | 1 failed / 31 | hash OK |
| 10 | L1: extraCa replaces the system roots | 1 failed / 24 | hash OK |
| 11 | L3: no response body cap | 1 failed / 24 | hash OK |
| 12 | L3: the request uses the global agent (proxy env applies) | 1 failed / 24 | hash OK |
| 13 | L3: the GET event stream gets the total request deadline | 1 failed / 24 | hash OK |
| 14 | L6: McpFetchRefusal not exported from the index | 1 failed / 24 | hash OK |
| 15 | M3: ToolError accepts any code | 8 failed / 27 | hash OK |
| 16 | M3: the loop keeps any ToolError code | 1 failed / 27 | hash OK |
| 17 | L4: exporter close mid-wait does not settle | 1 failed / 38 | hash OK |
| 18 | L4: the wall / Stop path does not settle | 2 failed / 38 | hash OK |
| 19 | L4: APPROVAL_TOO_LATE does not settle | 1 failed / 38 | hash OK |
| 20 | L4: a way out settles twice | 1 failed / 38 | hash OK |
| 21 | L5: the skip answer evicted past RUN_LISTS_MAX live runs | 2 failed / 43 | hash OK |

- Fix-pass suites: `tsc --noEmit` clean; the MCP, approvals, content, telemetry and contract files plus
  `boundary` (18 files): 341 passed; the full SDK suite (`--maxWorkers=2`): 86 files, 1071 passed, 6 skipped (the same
  two causes as above). The Console server is unchanged by the fix pass (no file under `console/` changed).

### Review diff check (last fix pass)

The reviewer's diff check confirmed all 13 findings fixed and found four new ones; all are fixed, each with a test that
failed first and a deliberate break that turns it red again.

| Finding | Fix | Test (red first) | Break |
|---|---|---|---|
| NM1 (Medium) a call waiting on an HTTP session re-init ignored the run's Stop and its own timeout (it hung for the whole re-init) | the per-call timer and the combined signal are made before any wait; both re-init waits are raced against them (`ABORTED` / `TOOL_TIMEOUT`); the shared re-init goes on for the other callers | the new session's `initialize` held by a barrier (no timing): Stop → `ABORTED` in under 1 s while still held; a call started during the held re-init with a 300 ms deadline → `TOOL_TIMEOUT` in under 1.5 s, still held; the call that started the re-init completes after release | the race removed: 2 failed / 6, hash OK |
| NL1 a server's `mcp.down`/`mcp.reconnected` could precede its `mcp.connected` | `mcp.connected` (with the pinned hashes) logged when each server is listed, before it goes live | H1 test: the first three events of the dying server are `connected`, `down`, `reconnected` | `connected` logged after every server is up: 2 failed / 31, hash OK |
| NL2 docs did not say which server a startup refusal names, nor name `mcp.session_lost` | docs: the first server to fail in time is named; a list of every MCP log event; CHANGELOG follows | (docs) | — |
| NL3 `extraCa` dropped `NODE_EXTRA_CA_CERTS` and the OS store | built on `tls.getCACertificates('default')` (bundled roots, `NODE_EXTRA_CA_CERTS`, the OS store with `--use-system-ca`), falling back to `tls.rootCertificates` | a child process with `NODE_EXTRA_CA_CERTS` reaches a server trusted only by it while an unrelated `extraCa` is set; the CA list holds every default CA plus the extra | bundled roots only: 1 failed / 25, hash OK |

- Suites after this pass: `tsc --noEmit` clean; the 18 targeted files plus `boundary`: 344 passed; the full SDK suite
  (`--maxWorkers=2`): 86 files, 1074 passed, 6 skipped (the same two causes). Re-run after the rebase onto `main`.

## Implementation record — S2 (branch `wt/serve-s2`)

Built on the approved plan (§12b, with §5–§9, §13d, §15, §17 and OQ2) in five chunks (A entry/config/auth/server, B run
store, C run manager and routes, D restart/resume, telemetry, approvals, Console agents, MCP, contract, breaks, E
docs and CI). Every step went test-first against real servers on port 0 (a real fake Console over HTTP, S1's stdio MCP
fixture, a local OpenAI-compatible endpoint, SQLite files and a scratch PostgreSQL 17), and was committed only when
vitest exited 0, with `test/boundary.test.ts` in the gates.

### Deviations (each accepted by the owner as better for the project)

| # | Deviation from the plan | Reason |
|---|---|---|
| A-1 | `pnpm-lock.yaml` changed only for the approved fastify move (6 lines), checked with `install --frozen-lockfile` | a plain `pnpm install` also rewrote unrelated `ajv-formats` peer entries |
| A-2 | Unknown `/v1/*` routes answer `401` before `404` | no route discovery without a key |
| A-3 | A presented key over 1,000 bytes is refused (`401`) without a Console call | the authorize body is ≤ 1,024 bytes; the Console's `413` is about the request, not the key |
| A-4 | `defineServe`, `AGENT_NAME_RE`, `ServeStartupError` and the entry types exported from the index | an entry file imports them from the package root |
| A-5 | Stale-if-error only for outages (network, timeout, 5xx, 429, an unreadable 200); a `401`/`403` about serve's own key → `503 SERVE_CONSOLE_AUTH`, not ready, one log line per minute | a refused ingest key is a misconfiguration or revocation; stale answers would keep revoked access alive |
| A-6 | `/readyz` not ready until the first readable authorize answer; `/healthz` stays live | no restart loop, no traffic before keys can be checked |
| A-7 | Other Console 4xx (400/404/413) → `503 AUTH_UNAVAILABLE` with no stale answer | they are about the request, not an outage |
| A-8 | A Console agent (or approvals) without `STEWARD_CONSOLE_URL`/`KEY` refuses startup | such an agent could never load |
| A-9 | CLI exit codes 0/1/2/3 (ok/refused/usage/internal); `EADDRINUSE` → `SERVE_CONFIG_INVALID`; storage precedence env > entry > default; Postgres credentials masked; a crash prints the error class and code only | scripts read exit codes; credentials and messages never reach logs |
| B-1 | One lease row per store (`steward_serve_lease`) instead of per-run lease columns (`SERVE_STORE_LEASED`) | D13 needs one process per store; a per-run lease writes on every run for nothing |
| B-2 | `steward_serve_meta.schema` with versioned additive migrations (1 → 2 → 3); a newer schema refuses startup | the rollback guard of the Console's `DB_NEWER_THAN_CODE` |
| B-3 | Idempotency rows store a generic `target_id` | `POST /v1/sessions` is idempotent too (D11) |
| B-4 | `redactions` counts answer and event replacements; a text whose app redaction throws is stored as `[REDACTION FAILED]` | redaction runs inside the store, so no writer can skip it and nothing lands unredacted |
| B-5 | `interrupted` is not terminal (resume, cancel, finish allowed); unstored runs still `queued` at restart also fail `SERVE_RESTARTED`; `dumpRows()` on the store contract | resumable per OQ2; leak tests run on both backends |
| B-6 | `engines.node: ">=24.12"` in `package.json` (CHANGELOG line) | the bin's Node gate reads one source |
| C-1 | One active run per stored session (`409 RUN_ACTIVE`) | interleaved runs corrupt the history; LangGraph's default multitask strategy is the same ("reject") |
| C-2 | The keyless-drop cancel applies to `wait` creates only | a `stream` caller holds the run id from the first event and re-joins with it |
| C-3 | Sessions remember their agent in `title` | the Storage contract has no agent field |
| C-4 | Graceful-drain abort reuses `SERVE_RESTARTED`; during the drain every `/v1` route refuses (`503 SERVE_DRAINING`, `Connection: close`) | the same meaning as restart recovery (stored runs resume); Fastify's own closing behaviour, with serve's problem body |
| C-5 | New codes `SERVE_TIMEOUT` (503, the 30 s handler deadline) and `SERVE_HOLD_MAX` (an unstored `wait` cut at the hold maximum, stopReason `hold-max`); §13d updated | §13d had no code for either; a hold cut is not a budget stop |
| D-1 | `resumeOnRestart` on an agent whose tools aren't all safe to repeat refuses startup (instead of silently not resuming); `ToolDef.idempotent` declares it; MCP tools never qualify | OQ2: never repeat a side effect; a refusal is visible, a skipped resume is not |
| D-2 | A `read` tool counts as safe to repeat | the SDK's existing "no side effect" declaration |
| D-3 | `Recovery.interruptedBefore`: runs a graceful drain interrupted are not auto-resumed at the next start | an operator stopped them on purpose |
| D-4 | `STEWARD_CONSOLE_PROJECT` required with a Console; in serve-key mode an authorize answer for another project → `503 SERVE_CONSOLE_PROJECT_MISMATCH`, `/readyz` not ready, logged once a minute | the Console rejects events of another project; spend must never be billed to the wrong one |
| D-5 | Telemetry runs without a Console too (project `local`) | model events and usage/cost reach the stream and the run row everywhere |
| D-6 | An unpriced run shows `cost: { usd: null, priced: false }` | never 0, per the event wire's cost rule |
| D-7 | Approvals `tools` predicate gets an additive third argument `ctx: { traceId }`; serve applies each agent's own list; a call it can't place on a live run is gated | a merged list would gate agents on tools they never listed |
| D-8 | `GET /v1/sessions` reads serve's own per-caller index (`steward_serve_sessions`, schema 3) | works with an app `Storage` instance, which has no per-user list |
| D-9 | `GET /v1/openapi.json` needs no auth: a static module constant, nothing from the entry file (tested with planted agent, tool, model and description names) | clients and gateways read the API without a key; it tells nothing about the deployment |
| D-10 | Per-call model params: optional `params` on `Provider.complete`, `LoopDeps.params`, `PARAMS_BY_KIND`, `checkParams`, `router.acceptedParams(model)`; serve applies a Console version's params, dropping unknown keys and invalid values (logged once per agent and key, never the value) | Console params were a dead control; the seam is additive (an old-shape provider still type-checks, tested) and in-process `agentLoader` users had no way to apply them either |
| D-11 | Each run goes to its agent's model (the router's chain, resolved at run start); startup refuses an unservable agent or fallback model (`SERVE_ENTRY_INVALID`); a Console version naming one keeps the last good version (logged once per version) | the agent's `model` was a dead control: every run used the provider's default |
| D-12 | A set `STEWARD_SERVE_CONFIG` refuses startup until the JSON config entry (S3) | it was parsed and ignored: a dead control |
| D-13 | The SDK `check` CI job gets the pinned Postgres 17 action, `STEWARD_TEST_PG` and `PG_DUMP` | the run store's Postgres leg and leak check, and the existing Storage contract's Postgres leg, run in CI instead of skipping |
| D-14 | An unstored `wait` holds at most the hold maximum plus min(10 s, hold) | a fixed 10 s slack could never be reached by a test, so the "never 202" rule was unprovable |

### Bugs found

- **Console agents ran as code agents** (no system prompt or model from the Console version). Fixed in 066413d.
- **The agent's `model` and a Console version's `params` were ignored** by every serve run (dead controls). Fixed in
  eca3497 on the additive SDK seam b24615a.
- **`AnthropicProvider` without `onDelta`** asked for JSON but parsed SSE, failing with "streamed no content"; it now
  always asks for the stream it parses (runs were unaffected: `runLoop` always passes `onDelta`). Fixed in b24615a.
- **A dropped POST hold never freed its waiter slot**: abandonment listened on the request's `close`, which a POST
  emits once its body is read; it now listens on the response. Fixed in feb47c1.
- **Idempotency race**: a replay racing the first start's row write answered a mismatch; the winner's start is now
  remembered in memory from the claim, and a refused start releases its claim. Fixed in 6f98c1c / 24c562f.
- **An entry `Storage` instance silently used the default run store**; it now needs the run store named. Fixed in
  e99f616.
- Weak tests found by surviving breaks, each fixed and re-run red: the model saw the current input twice (history +
  input); resume restarted event seqs at 1; the drain test's own `agent: false` produced `Connection: close`; MCP closed
  before the drain (an in-flight call still answered, so the test now makes a second call during the drain);
  `STEWARD_CONSOLE_PROJECT` optional (break pointed at the wrong file); an unstored wait answering `202` (D-14).
- Outside S2, not changed: `test/watch.test.ts` ("coalesces a save…", `fs.watch` with a 1 s wait) failed once in a
  full run while other suites ran beside it; it passes 3/3 alone.

### Deliberate breaks (each file restored in `finally`, sha256 checked)

194 break runs are recorded (`breaks-*.jsonl` in the stage log), every restore hash OK. 181 were red at once. The 13
others: 7 first-run survivors that each got a test (or a test fix) and went red on re-run (input sent twice, two drain
cases, resume seq collision, Console project optional, MCP closed before the drain, unstored `202`), 2 repeat entries of
those, and 4 equivalent mutants shown equivalent and replaced by a meaningful one (the route's ended-status guard
duplicating the manager's; `!row.stored` duplicating `sessionId === null`; storing the last good Console version after
it was already swapped; Fastify given the raw trust items, which proxy-addr reads the same way — the 16-peer agreement
test). Every §12b Deliberate-breaks item was run except `reason: 'max_hold'` (the S3 adapter) and "keep an unstored
run's delta events" (two independent guards: the manager skips the write and the store throws for an unstored run).

### Verification

- SDK at 4c1b7bb: `tsc --noEmit` clean; full suite (`vitest run --maxWorkers=2`, with `STEWARD_TEST_PG` on a scratch
  PostgreSQL 17 and `PG_DUMP`, so every Postgres leg ran): 108 files, 1308 passed, 1 skipped (S1 recorded this one as
  the live-model eval, run only with `STEWARD_PROVIDER_BASE_URL`), exit 0. An earlier full run during the work had the one `watch.test.ts`
  failure noted above.
- After the diff-check fixes, at 2d52153: `tsc --noEmit` clean; full suite with every Postgres leg: 112 files, 1343
  passed, 1 skipped (the live-model eval), exit 0; the consumer check passes.
- After the review fixes, at b05e4b6: `tsc --noEmit` clean; full suite again with every Postgres leg: 111 files, 1336
  passed, 1 skipped (the same live-model eval), exit 0; the consumer check below passes again.
- Consumer: a scratch ESM project (`strict`, `exactOptionalPropertyTypes`, `noUncheckedIndexedAccess`,
  `verbatimModuleSyntax`) importing the package root, with a provider written without `params`, type-checks.
- Console server: no file under `console/` changed; `tsc --noEmit` against the changed SDK sources is clean.

### Independent code review: fixes and review-driven additions

A separate reviewer probed the built server (two rounds; record in `reviews/20261225T235403Z-steward-serve-plan-review.md`,
"Code review"). Every finding was reproduced by its probe, fixed test-first (red on the probe's scenario before the
fix) and broken deliberately; one commit each:

| id | fix | commit |
|---|---|---|
| H1 | a resumed run answers its own input (schema 4: `input_message_id`, add-only); an interrupted run keeps its session busy, so a newer run can't interleave (`409 RUN_ACTIVE` until resumed or cancelled) | f811816 |
| M1 | cancel ends an `interrupted` or never-started `queued` run `cancelled` (compare-and-set on the open statuses) and frees its session | 32cd71d |
| H2 | stored texts are redacted whole (`redactAcross`: built-ins over the entire text, no window), so the stored answer, the `wait` answer, `GET`, the stored deltas joined and the session message agree; tested at 73,729 and 1,000,000 units with keys across every window edge | 235d680 |
| M2 | SSE backpressure: the replay awaits the reader; the 1 MiB cap cuts only a reader that stalls 2 s past it (or at 16 × the cap) | 87f1bde |
| L1 | client errors raised before a request exists (400, 408, 431) answer problem JSON with a code (`BAD_REQUEST`, `REQUEST_TIMEOUT`, `HEADERS_TOO_LARGE`, §13d) | dce02dd |
| L2 | a lease held by a dead pid on this host is taken over at once after `kill -9`; the refusal names holder and expiry | 4c82a35 |
| L3 | an attached idempotent replay gives its run slot back at once, so mismatching bodies under the same key answer `422`, not `429` (the reviewer's Postgres sequence is the test) | b7494e9 |
| L4 | the stale-if-error bound is inclusive like the fresh one | aaac1f2 |
| L5 | `GET /v1/agents` is built per request: a Console agent's current `version`, `fallback: true`, and `refusedVersion` when a newer version is unservable | fcd8deb |
| L6 (diff check) | restart recovery re-redacts, before listen, the stored deltas of every run it finds without an end, so a key split across two rows of a killed run is gone from the rows, the replay and a re-join | 0b13a39 |
| L7 (diff check) | the purge yields between batches (both stores), starts once the server listens (`startPurging`) and never overlaps itself; `/healthz` answers while a large purge runs | aee82d4 |
| TTL race (diff check, unit) | a create racing a session's idle-TTL delete waits for it, then finds the session kept or answers `404`; never `409`, never a run in a deleted session | 2d52153 |

Review-driven additions (round 2 found two dead or missing controls):

- **Retention settings** (84cbc78): §7 said "all configurable" but no setting existed. `STEWARD_SERVE_RETENTION_RUNS_DAYS`
  (30), `…_EVENTS_HOURS` (24), `…_IDEMPOTENCY_HOURS` (24), strict bounded whole numbers, on the startup `retention:` line.
  Found on the way: the purge ran only on its hourly timer, so a process restarted more often than hourly never purged;
  it now also purges once at boot.
- **Session idle TTL** (b05e4b6): session transcripts had no retention. `STEWARD_SERVE_SESSION_TTL_DAYS` (off by default:
  kept, as OpenAI's Conversations); when set, idle sessions are deleted through the sessions index (schema 5:
  `last_active_at`, add-only) and the new optional `Storage.deleteSession` (SQLite and Postgres), never one with a queued,
  running, waiting or interrupted run or one held by a run being admitted (LangGraph Platform's thread TTL). A TTL with
  an entry Storage that can't delete refuses startup.

Diff-check fixes: 10 break runs, all red at once, every restore hash OK (L6 2; L7 5, incl. the Postgres yield and the
bin starting the purge; the race 3). Review-fix breaks (first two rounds): 41 runs, every restore hash OK. 34 red at once; 4 timed out at the runner's 60 s cap (the CLI file)
and were re-run with the test filtered, all red; 2 survivors exposed missing tests (the expiry racing a run's admission,
and a session held by a run not yet written), each got its test and went red; 1 equivalent mutant (M2: writing straight
to Node's buffer instead of queueing keeps the same order and the same backlog count).

Found later, by the S3 diff check (probe `dd-busy`), and fixed on this branch before its push (`40e77148`). Two
`steward serve` processes started together on one fresh SQLite store usually crashed the loser with `INTERNAL:
SqliteError (SQLITE_BUSY)` (exit 3, "please report it"); Postgres already refused it cleanly. There were two causes:
- **The schema DDL ran outside the lease transaction**, as autocommit writes racing the other process.
- **A fresh file's switch to WAL needs a lock**, and SQLite answers that `SQLITE_BUSY` at once, without the busy wait.

Now the schema steps and the lease run in one `BEGIN IMMEDIATE` transaction (the busy timeout, 5 s, is set first).
Any `SQLITE_BUSY` still left while opening is refused `SERVE_STORE_LEASED` ("another process is opening this store").

The test uses two real child processes released together by a barrier: 20 times on a fresh file and 20 on an existing
store with its lease released. It was red first: 16 of 20 failed `SQLITE_BUSY`. Two more tests cover a store held past
the busy timeout and a fresh file written in rollback mode.

Breaks: 4 of 6 red. The other 2 are equivalent and kept as stated intent:
- Setting the timeout after the WAL switch changes nothing, because SQLite never busy-waits that switch.
- A deferred transaction behaves the same, because the DDL's first statement already takes the write lock.

S2's store, CLI and entry files (86 tests, with the Postgres legs), `tsc` and the consumer strict check pass.

#### Carried to S3

- The OpenAI Responses adapter (`reason: 'max_hold'` and its strict-validation break), the JSON config entry
  (`STEWARD_SERVE_CONFIG`, refused until then) and the TypeScript client.
- Code agents can't declare `params` in the entry yet (Console versions can).
- The scratch databases `b2_store1`, `b2_store2`, `b2_schema2` are for the owner to drop.

## Implementation record — S3 (branch `wt/serve-s3`)

Built in chunks A–G on top of `wt/serve-s2` (break evidence and decisions:
`research/20261226-steward-serve-premises/build-s3/`). Rulings: S3-1 (`callerParams` opts into four parameters only),
S3-2 (unknown request fields refused; `include` and `service_tier` narrowed), S3-3 (a restart cut is `incomplete` with
`steward.stopReason: 'restarted'`).

### Done-when (§12c)

- p3's flows pass against the real adapter with the official `openai` JS client: create, `previous_response_id` incl.
  the fork, `conversation`, stream with the p3 events and `sequence_number`, `responses.stream().finalResponse()`,
  background + cancel, `store: false` (its `404`s and the `background` refusal), each refused parameter,
  `model_not_found` (`test/serve-openai*.test.ts`, `test/contracts-openai.test.ts`).
- The config entry starts from a JSON file with one stdio and one HTTP MCP server and a Console alias (fake Console),
  plus a code-free agent and an SSE model endpoint, and runs both agents; an unknown config field refuses startup
  (`test/serve-config-entry.test.ts`).
- The TS client round-trips every fixture: 21/21 native fixtures through `@mainactordev/steward/serve/client`, 19/19
  OpenAI fixtures through the official client, from a replay server; one live run against a real serve app
  (`test/serve-client.test.ts`).

### Gates (at `405adb50`)

- Full SDK suite with the Postgres legs (`STEWARD_TEST_PG` on a scratch Postgres 17): 119 files, 1459 passed, 1 skipped
  (1460), exit 0, 89 s; `tsc --noEmit` clean; the consumer strict type-check (`--strict`, `NodeNext`, all of `src/`)
  clean.
- The Python validation (`contracts/run-api/v1/openai/validate_fixtures.py`, `openai==3.76.1` + `pydantic==2.14.4`)
  run locally on Python 3.13.7 and 3.10.11: 19 fixtures, 38 objects, 0 failures; the negative controls fail as they
  must.

### Deliberate breaks

107 mutation runs over the stage, every restore hash-checked: 100 red at once; 6 survived first and each got the test
that catches it, then went red (background answering at once, a keyless hang-up cancelling the run, the plain
create's wall not clamped, the adapter's failed message echoing the run's code, Postgres dropping the resumable flag,
the hold cut keeping only the last delta); 1 equivalent (an unstored continuation of the latest response already reads
the session history read-only). Every §12c break ran red: accept caller `tools`; skip the ownership check on
`previous_response_id` (and on retrieve/cancel and conversations); emit `function_call` items for server tools (stream
and Response object, against a test added in chunk G); omit `sequence_number`; map cache tokens wrongly into
`input_tokens`; accept unknown config fields; interpolate `${env:…}` outside string values; `reason: 'max_hold'`
(vitest's strict check and the Python validation both refuse it). Python-side breaks (a fixture with `reason:
'max_hold'`, usage without `cache_write_tokens`, a bogus status) each exit 1.

### Commits

| Commit | Step |
|---|---|
| `40d8bff1` | adapter core: error bodies, request parsing, the Response object, `GET /v1/models` |
| `6fb0692c` | `include` / `service_tier` narrowed; rulings S3-1, S3-2 |
| `b1b48c90`, `be0700a3` | `POST /v1/responses` (plain, background) with the official client; its breaks and the three tests they asked for |
| `b1630f4b` | the bin serves the OpenAI routes with one set of limits |
| `1fb1e951`, `0d1431c9` | `stream: true` (p3 events, `sequence_number`); the drain as an OpenAI client sees it |
| `1b6613fb` | `GET` / cancel `/v1/responses/{id}`, `store: false` 404s, stored (redacted) answers |
| `9f1a8a95` | `previous_response_id` with the owner check and forks (schema 6) |
| `1492cb66` | conversations as session aliases |
| `6e862e37` | `background` + `stream`, resumed with `starting_after` |
| `e3c976e3` | conversation `metadata` kept, `POST /v1/conversations/{id}` (schema 7) |
| `3d30d4fd` | a background stream on a live run gets each stored row as it lands |
| `fe7a35aa` | only `background` + `stream` responses stream again (schema 8) |
| `b2bbf1cc` | `usage.input_tokens_details.cache_write_tokens` |
| `42095a5f` | the hold cut answers the output so far |
| `5bb14a0e` | contract fixtures, strict vitest check, the Python CI job |
| `4271e1f4` | the JSON config entry (`--config` / `STEWARD_SERVE_CONFIG`) |
| `6a839fcb` | `params` on code agents |
| `ad3d2ac3` | the TypeScript client (`./serve/client`) |
| `ba257efc` | server-run tools are never output items (the §12c break's test) |
| `405adb50` | docs, README bullet, CHANGELOG |

### Deviations (accepted by the owner)

- **A cancelled streamed response ends with `response.incomplete`, its Response `status: 'cancelled'`.** OpenAI's
  streaming events have no cancelled terminal event (`response.completed`, `response.failed`, `response.incomplete`
  only); the event type tells a stream reader the response did not complete, and the Response it carries says why.
- **`background` with `stream`** was refused for one chunk (B) and built in chunk C, as the owner required: a background
  stream is numbered from the run's stored delta rows, so `GET /v1/responses/{id}?stream=true&starting_after=N` resumes
  exactly after the last number a client saw. Its text therefore arrives per stored row (at most 4 KiB or 250 ms each),
  not per model delta (owner ruling: accepted; OpenAI makes no promise about delta sizes, stable numbers on resume
  matter more). Only a response created with `background` and `stream` streams again on `GET` (another: `400`, param
  `stream`), as OpenAI documents it: "If the connection drops, resume the stream by passing the last event's
  sequence_number as starting_after. You can't stream a response later if it was created without streaming"
  (platform.openai.com/docs/guides/background, "Streaming a background response", fetched 2026-12-26). The flag is kept
  on the run (add-only migration, schema 8).
- **Conversation `metadata`** (owner ruling: not refused) is kept as OpenAI keeps it: up to 16 string pairs, keys of at
  most 64 characters, values of at most 512, on serve's own sessions index (add-only migration, schema 7); returned by
  `GET /v1/conversations/{id}`, replaced whole by `POST /v1/conversations/{id}` (`null` clears it).
- **The resume rule is stricter than the first ruling** ("background responses"): only a response created with
  `background` **and** `stream` streams again, because OpenAI's own wording says so (owner: OpenAI's wording wins).
- **The hold cut's partial text is also the run's stored `answer`** (the row `GET /v1/runs/{id}` and
  `GET /v1/responses/{id}` both read), so `POST`, `GET` and the native API agree.
- **The Python check pins `pydantic==2.14.4` beside `openai==3.76.1`**, so the validation is reproducible (§16 named only
  the `openai` package).
- **The JSON config entry** (decisions taken while building it): `agents` is an array (the §6.4 sketch), a Console alias
  is `{ name, agentId, alias, fallback? }` and an agent with `systemPrompt` is code-free; an entry file and a config
  together refuse startup (`--config` wins over `STEWARD_SERVE_CONFIG`); every problem in the file is
  `SERVE_CONFIG_INVALID` (also the shared agent checks, which say `SERVE_ENTRY_INVALID` for an entry file); an unset
  **or empty** `${env:…}` refuses; an inline `models` registry is checked strictly, a `modelsPath` file is the router's
  own format (v1 accepted, as `STEWARD_MODELS_FILE`); `limits` takes every `ServeLimits` option, not only the five the
  sketch shows; the startup lines gain `config: … (JSON)` and a `limits:` line (for entry files too).
- **Code agent params** refuse startup on an unknown key or a bad value (a Console version's are logged and dropped at
  run time, as before): the file's author can fix it, and a silently dropped `temperature` is a dead control.

### Bugs found

- **The adapter answered the raw text.** The Response object preferred the answer kept in memory, so a plain create and
  a stream's terminal Response handed back unredacted text while the stored answer, `GET` and the native API carried it
  redacted (against review H2's "every copy agrees"). A stored run now reads its stored answer. Fixed in chunk C's first
  commit.
- **A background stream on a live run stalled until the run ended.** A stored row's boundary is published when the row
  closes, before its write lands, so the stream read too early and then waited for the next boundary; with the model
  quiet after its first delta, nothing reached the client. The stream now waits for the closed rows' writes
  (`RunManager.storedThrough`) before reading. Found by the owner-requested test (the model held after its first delta).
- **The hold cut dropped the output so far.** §6.2a's adapter row promises it; the run ended `failed` with no answer, so
  the Response came back `incomplete` and empty. The run now keeps the text streamed so far and a hold cut stores it
  (redacted like any answer; an unstored run's in memory), so `POST`, `GET` and the native run's `answer` agree. Found
  while recording `response-incomplete-max-hold.json`.
- **A Response's usage lacked `input_tokens_details.cache_write_tokens`**, which OpenAI's types require: the pinned
  Python client (`openai==3.76.1`) refused every finished Response with usage. Found by the chunk-D Python validation.
- **Chunk D (contract and strict checks).** `test/contracts-openai.test.ts` records 19 exchanges of the official JS
  client under `contracts/run-api/v1/openai/` (models, completed, `response-incomplete-max-hold.json`, failed,
  background and its retrievals, cancel, continuation, three streams, three refusals, conversation create/response/
  items/update), checks every Response, stream event, error and conversation against the enums and required fields of
  the openai 7.x types, and pins the Python check's versions against the CI job. `validate_fixtures.py` runs them
  through `openai==3.76.1`'s own models (38 objects; a negative control must fail); run locally on Python 3.13.7 and
  3.10.11: 0 failures. It found the missing `cache_write_tokens`.

### Error code check: `unknown_parameter` (review round 1)

The reviewer suspected OpenAI answers an unknown field with `unknown_parameter`, not `unsupported_parameter`.
Confirmed from public sources (fetched 2026-12-26), so serve now answers `400 unknown_parameter`, message `Unknown
parameter: '<name>'.` (only for a plain field path; else `Unknown parameter.`), `param` the name, for an unknown field
of `POST /v1/responses` and of the conversation create and update bodies; `unsupported_parameter` stays for parameters
OpenAI defines that serve refuses (`tools`, `reasoning`, `text.format`, a non-opted `temperature`, …):

- OpenAI Responses API error bodies quoted in public issues: `{'message': "Unknown parameter: 'input[1].status'.",
  'type': 'invalid_request_error', 'param': 'input[1].status', 'code': 'unknown_parameter'}` (openai/openai-agents-python
  #1911, #1882), `Unknown parameter: 'input[1].background'` (#853), and a top-level field, `"message": "Unknown parameter:
  'verbosity'.", "param": "verbosity", "code": "unknown_parameter"` (openai/openai-node #1606).
- OpenAI's own OpenAPI document (openai/openai-openapi `master`, `openapi.yaml`): the Live error example
  `code: unknown_parameter`, `message: "Unknown parameter: 'session.voice'."`.
- `unsupported_parameter` is what OpenAI answers for a parameter it knows but a model refuses (`"Unsupported parameter:
  'max_tokens' is not supported with this model."`, `code: unsupported_parameter`, quoted in the same searches).

The range codes of review M2 come from the same kind of evidence: `"Invalid 'max_output_tokens': integer below minimum
value. Expected a value >= 16, but got 1 instead."`, `code: integer_below_min_value`, and `"Invalid 'temperature':
decimal above maximum value. Expected a value <= 2, but got 3 instead."`, `code: decimal_above_max_value` (quoted
OpenAI answers in public issues); the limits are the OpenAPI document's (`CreateResponse.max_output_tokens` minimum 16;
`ModelResponseProperties.temperature` 0–2, `top_p` 0–1). Serve's messages keep OpenAI's wording but never echo the
caller's value.

### Independent code review: fixes (two rounds)

The reviewer's table, with each finding and its probe, is in `reviews/…-steward-serve-plan-review.md`, under "Code
review — S3". Each fix has a test that failed on the probe's scenario first, one or more deliberate breaks, and its
own commit.

| Commit | Finding | Fix |
|---|---|---|
| `5a715a9f` | M1 | a cancel keeps the stored text so far as the answer, like the hold cut, on every read; fixtures `response-cancel-partial`, `response-stream-cancelled` |
| `a8bdfa97` | M2 | out-of-range caller params answer 400 with OpenAI's range codes (OpenAI's documented ranges, the provider's when narrower), never a silent drop |
| `c2ffa558` | error-code check | unknown fields answer `unknown_parameter` (evidence above); fixture `error-unknown-parameter` |
| `86cb4694` | M3 | `text.verbosity` refused `unsupported_parameter`; other `text.*` keys `unknown_parameter` |
| `62032a97` | L1 | what reached the model is recorded (schema 9, `applied_json`) and echoed by every Response |
| `698ef25d` | L2 | values filled from `${env:…}` are never printed: each is replaced by its template in every error, log and startup line |
| `8aff5cbe` | L3 | an empty JSON body is no body (cancel, resume) |
| `823e1fa5` | L4 | `__proto__`, `constructor` and `prototype` keys refused anywhere in the JSON config |
| `20bad015` | M5 | a keyed replay of an unstored answer that is gone answers 409 `idempotency_answer_unavailable` / `RUN_ANSWER_UNAVAILABLE`; the hold-cut replay is covered |
| `6441c59a`, `31ac3638` | M6 | `DELETE /v1/conversations/{id}` and `DELETE /v1/responses/{id}` in OpenAI's shapes; conversation items created and read one at a time; item delete 405; other OpenAI routes 501, wrong methods 405 with `Allow`; four new fixtures, Python-validated |
| `ee49bcfc` | L6 | picture refusals each get their own code, fixed message and exact `param` |
| `4bc0d2b9` | M4 | a picture goes only to a model that reads one (`ModelRouter.readsImages`, `Provider.image`); otherwise 400 `image_input_unsupported`; checked per run; startup line `images:` |
| `0fc2adde` | L5 | `input_image.detail`: `auto` everywhere, `low`/`high` sent to OpenAI-compatible models, refused naming the field elsewhere |

**Breaks (review fixes).** 62 breaks (71 runs counting the re-runs after a test was extended), every restore
hash-checked; evidence in `build-s3/breaks/breaks-rv3-*.jsonl`:
- **60 red; 54 at once.** The other six first stayed green and turned red once the test was extended: a second
  stored row (M1); a prefix value and a composed value (L2); the parser pinned as the code that refuses `__proto__`
  (L3); an interrupted run and items added while a response runs (M6).
- **2 not red.** L1's sixth break was equivalent, because an unstored response can't be read back, so that dead branch
  was removed. M6's in-memory live check guards a moment no test can reach (between a run's end row and the end of its
  live entry), so it is kept as a race guard.

**Additive SDK surface.** Every addition is optional, so a provider or storage that doesn't set it behaves as before:
- `Provider.image?` and `Provider.imageDetail?`;
- `ImagePart.detail?`;
- `ModelRouter.readsImages(model)` and `ModelRouter.readsImageDetail(model)`;
- `OpenAICompatProvider.imageDetail = true`;
- `RunStore.deleteRun`, in SQLite and Postgres (serve's own store).

**Deviations (review fixes).**
- **M4 on the native API.** The native run API v1 takes text only (its contract has no picture input), so the gate
  lives in `RunManager.start`, where any front end that passes pictures gets it; it is tested at the manager level.
  Console agents show `per Console version` on the `images:` line, because their model is the version's, checked per run.
- **M5 wording.** The fixed text tells the caller to retry without the key or with a new one. Both work: a new key
  starts a new run, like no key.
- **M6 items.** A conversation item can't be deleted (405, `Allow: GET`), because resume reads a run's input message
  from the transcript, so a transcript only grows. Item create (up to 20 text messages, 409 while a response runs) and
  single-item retrieve are implemented. `GET /v1/models/{model}` is added.
- **M6 unimplemented routes.** Every OpenAI route serve doesn't offer answers 501 `unsupported_endpoint` and a wrong
  method 405 `method_not_allowed`, both in OpenAI's error shape. A path neither OpenAI's nor serve's stays a plain 404.
- **L5 `detail`.** `original` is refused `unsupported_parameter` (Chat Completions has no such level). Any other value is
  `invalid_request`, naming the field.

**Bugs found while fixing (outside the review's findings).**
- **The router sent a picture to a blind member when the reader was cooling down.** Image routing filtered the
  cooldown-filtered chain, so a combo whose only reader had just failed ran the picture on a healthy blind member. Now
  readers are chosen among all enabled members (a cooling reader before a blind one), and `readsImages` ignores
  cooldown, because health is not capability. Test in `chat-images.test.ts`; breaks 2/2 red. Fixed in `4bc0d2b9`.

**Verification (after `31ac3638`).**
- **Full SDK suite with the Postgres legs** (scratch Postgres 17): 121 files, 1503 passed, 1 skipped (1504), exit 0,
  104 s.
- **Type checks:** `tsc --noEmit` is clean, and so is the consumer strict type-check (`--strict`, `NodeNext`, all of
  `src/`).
- **Python validation** (`openai==3.76.1`, `pydantic==2.14.4`): 26 fixtures, 54 objects, 0 failures.
- **TS client round-trip:** every OpenAI fixture through the official client.

### Diff check (third review pass)

11 of 12 findings were closed by the reviewer's replay. Two new findings and one note were fixed, and L5 was verified:

| Commit | Item | Fix |
|---|---|---|
| `0794dd28` | M7 | every image reader cooling: a picture turn answers 503 at once (`image_models_unavailable` / `MODEL_UNAVAILABLE`, `Retry-After` = the shortest cooldown left); nothing is sent to the cooling model; M4's no-blind-member rule kept (`ProviderCoolingError`, `ModelRouter.readersCoolingMs`) |
| `40e77148` (S2) | L7 | two processes opening one SQLite store at once: one opens, the other is refused `SERVE_STORE_LEASED`, never `SQLITE_BUSY`; fixed on `wt/serve-s2`, with S3 rebased onto it (only S3's commits; no conflicts) |
| `f3b0cea4` | L5 verified | `detail` `low`/`high` in the real OpenAI-compatible request body; an Anthropic reader refuses `low` and takes `auto` without a detail |
| `4647a251` | items cap | an items create takes a token from the caller's run-rate bucket (D15 has no separate write bucket) |

Breaks (S3 side): M7 5/5, L5 3/3, items 2/2, all red. L7's are in the S2 record: 4 of 6 red, 2 equivalent. M7 changes
M4's earlier router test: a cooling reader no longer gets the picture; the call fails with the time left instead.

Verification (after `4647a251`, on the rebased branch):
- **Full SDK suite with the Postgres legs:** 121 files, 1509 passed, 1 skipped (1510), exit 0, 96 s.
- **Type checks:** `tsc --noEmit` and the consumer strict type-check are clean.
- **Python validation:** 26 fixtures, 54 objects, 0 failures.

Deviation: the native API's `MODEL_UNAVAILABLE` mapping is in place, but native v1 input is text only, so picture turns
(and this refusal) come through the OpenAI adapter today. The manager-level refusal is tested.

### FOLLOW-UPS

- **`reasoning` via `callerParams`** — once the SDK's providers carry a reasoning-effort option per call (a provider
  seam like `params`), let an agent opt into `reasoning` and map it; until then it is refused.
- **`text.format: json_schema` / `json_object` via `callerParams`** — once the providers carry a structured-output
  option per call, let an agent opt into `text.format` and pass the schema; until then only `{ type: 'text' }` passes.
- **`include` values** — `HONORED_INCLUDES` is empty; add a value only together with the output it asks for (for example
  `message.output_text.logprobs` once a provider returns logprobs).

## Implementation record — S4 (branch `wt/serve-s4`)

Built in chunks A–H on `main` @ `53ef4273` (break evidence, chunk plan and decisions:
`research/20261226-steward-serve-premises/build-s4/`). Owner decisions 1–4 (§12d) and the rulings recorded in §12d's
build notes: `spans.serve_key_id`, the per-key alert, the SDK side (chunk F) in this PR, serve keys failing closed
without Console 0.9.0, the stricter of the key's and the config's per-caller limits.

### Done-when (§12d)

- A `caller` naming another project's key or an ingest key stores no `serve_key_id` (`console/server/test/
  ingest-serve-caller.test.ts`: ten callers in one batch, incl. revoked, unknown, malformed).
- `keyBudget.spentUsd` and `allSpentUsd` match hand sums of budgeted and all rows (`budget-key-spend.test.ts`), and the
  authorize answer carries them (`serve-authorize.test.ts` against `contracts/serve/v1/authorize.json`).
- `compat-081.sh` passes locally in proxy-container mode: **not met here.** Docker Desktop on the build host cannot
  reach any registry (its proxy `http.docker.internal` does not resolve), so neither the released 0.8.1 image nor this
  build's base image (`node:24.24.0-bookworm-slim`) could be pulled. Steps 1, 2 and 4 were rehearsed against this
  build's code and Postgres 17 with the script's own SQL and checks (OK); steps 3 and 5 need the 0.8.1 image. The
  script and its `check.yml` step are pinned by `workflows.test.ts`; CI runs it whole. compat-050/060 could not be run
  locally either (same cause).

### Gates (final, at `66ce148d`: every S4 change incl. the review round)

One run of every suite, 2026-12-26 21:20–21:25 WIB, host load average 5–18, `--maxWorkers=2`; no failures, nothing
re-run:

- SDK, full suite with the Postgres legs (`STEWARD_TEST_PG`, Postgres 17; the run-store and storage-contract Postgres
  legs confirmed run, not skipped): 124 files, 1557 passed, 1 skipped (1558), exit 0, 95 s; `tsc --noEmit` clean; the
  consumer strict type-check (`strict`, `exactOptionalPropertyTypes`, `noUncheckedIndexedAccess`,
  `verbatimModuleSyntax`; the package root and `./serve/client`) clean.
- Console server against Postgres 17: `tsc --noEmit` clean; 152 files, 1447 passed (1447), exit 0, 117 s;
  `content-scheduler` (run alone, as CI does): 4/4.
- Console web: `vue-tsc` (both projects) clean; 59 files, 507 tests passed; `vite build` OK. Playwright e2e not run
  here (no browsers on this host); CI runs it.
- Earlier, at `5632536d` under a load average of about 150: the Console server run had 13 timing/timeout failures in 7
  files, all passing on a re-run of those files; superseded by the clean run above.

### Deliberate breaks

67 mutation runs, every restore hash-checked: 63 red at once. 3 survived first and each got the test that catches it,
then went red (key alerts leaking into the project alert's delivery: the test now tells the two deliveries apart; the
incompatibility log keyed by time: the test now advances the clock inside the minute; the limits sweep at the default
rate: a test where a 1-a-minute key would get a fresh bucket early). 1 equivalent (the run's key label lookup scoped to
the project: key ids are global primary keys and the writer already checks the project). Every §12d break ran red:
trust `caller` unvalidated; drop `budgeted` from the index `INCLUDE` (the EXPLAIN test); sum all spend into `spentUsd`;
count non-serve keys.

### Commits

| Commit | Step |
|---|---|
| `4b7e0646` | approvals-waiters flake fix (the 201st poll and the expiry case) |
| `95d4a6ce` | migration 0011 + down; consumer tests moved to 0011 |
| `3fe9083d` | ingest attributes runs and usage to a validated serve-key caller |
| `5120bde1` | per-key month spend (the project split; EXPLAIN-pinned index-only reads) |
| `e232a772` | authorize answer: `keyBudget` and `limits` (contract v1 additive) |
| `663f95d8` | `PATCH …/keys/:keyId` limits edit; key answer limits, `budgetState`, `refusedUntil` |
| `9af91bc2` | per-key spend alerts (0011 amended: `serve_key_alerts`, `webhook_deliveries.serve_key_id`) |
| `e9a679fd` | reads: run `serveKey`, `?serveKey=`, `usage?by=serve_key`, key month spend |
| `49a06fc8` | SDK: serve keys fail closed without `keyBudget`/`limits` (`SERVE_CONSOLE_INCOMPATIBLE`) |
| `bc4bd596` | SDK: budget admission (`429 BUDGET_EXCEEDED`) and the key's own limits |
| `4f9da901` | SDK: the project budget guard and the key guard inside running runs |
| `48fc379f` | docs/serve.md, the SDK CHANGELOG entry, plan notes |
| `af15de66` | `compat-081.sh` and its `check.yml` step |
| `5632536d` | Console 0.9.0: versions, default image tag, docs/console.md, the Console CHANGELOG entry |
| `fa8a3687` | this record |
| `a5a44387` | SDK: a key with live runs is re-authorized before its model calls, once per TTL |
| `1a826338` | the build evidence (`build-s4/`) |
| `8861ef12` | SDK: a key revoked mid-run stops its runs (`KEY_REVOKED`) |
| `0e26bb2f` | Console web: a meaning for every span error code, incl. `KEY_REVOKED` |
| `f22fbf7d` | Console web: the meanings type-checked against the SDK's `TypedSpanCode` (new `./telemetry/codes`) |
| `e77f49db` | review L1: money with more than 6 decimals refused, never rounded |
| `1c1093a4` | review L2: a span's serve key: the first validated attribution wins |
| `c47122de` | SDK: local accounting closes the overspend window between budget answers |

### Deviations (accepted by the owner)

- `spans.serve_key_id` beside `usage.serve_key_id` (the runs filter, the run's caller and the By caller runs count need
  a validated per-run value).
- The keys page reads a key's month spend from the key answer (`spentUsd`, `allSpentUsd`: the numbers serve
  enforces), not from `usage?by=serve_key`; that read is the Usage page's "By caller".
- Migration 0011 amended (unreleased) with `serve_key_alerts` and `webhook_deliveries.serve_key_id` for the per-key
  alert; its down keeps a key alert's message in the deliveries list without period and threshold.
- The limits edit: rates capped at 1,000,000, an empty body refused (`400 VALIDATION`), a save that changes nothing
  writes no audit row; an ingest or evals key answers `400 VALIDATION`.
- Serve keys fail closed against a Console before 0.9.0 (owner ruling; replaces §6.5's "ignores absent blocks").
- The key's budget also acts inside running runs (a key guard, refreshing a key with live runs once per authorize TTL);
  serve turns on the exporter's project guard whenever it exports to a Console.
- A key revoked mid-run stops its runs at their next model call: `KEY_REVOKED` (added to §13d; owner ruling).
- (Review round, for the owner) the project budget edit now refuses more than 6 decimals instead of rounding (L1's
  rule, a behaviour change on a released route); the project's last known `hard` keeps refusing admission until a
  newer answer (local accounting keeps the newest known budget); without serve keys the local-spend guard also runs
  when the exporter's guard knows the project budget; `keyBudget` needs no `remainingUsd` (`hardUsd − spentUsd`).

### Bugs found

- (S2 scope) the released serve parsed only the authorize answer's project `budget`: D16's admission refusal, the
  per-key budget and limits, and the project guard inside runs were not built (fixed in chunk F).

### Long runs: the key is re-authorized while it has live runs (owner ruling: not a follow-up)

A key at its hard limit that keeps spending inside one long run is the overspend the limit exists to stop. While a key
has live runs, serve keeps the presented key in memory (dropped with its last run; static callers never) and the key
guard re-authorizes it before a model call when its last refresh is older than the authorize cache's TTL: through the
Console authenticator, so its cache, single flight and stale-if-error rules apply, and at most one Console call per key
per TTL, shared by every concurrent run (one refresh in flight per key; every concurrent model call waits for it). A
refreshed `hard` state stops the next model call with `BUDGET_EXCEEDED`. A failed refresh: the cached answer within the
stale window, beyond it the last known state, one try per TTL. Found while building it: a refresh answered from the
cache could overwrite a newer `hard` state another request had shown (the CLI test caught it); states now carry the
time of their authorize answer and an older one never replaces a newer one. Tests (`test/serve-key-refresh.test.ts`,
fake Console + fake clock): a long run stopped at its next model call after the flip; 10 concurrent runs → one call per
TTL over three TTLs, and all ten stopped after a flip; stale-if-error; the key kept only while it has live runs. Breaks:
9 runs, 9 red (4 after stronger tests: the shared refresh, the per-TTL try during an outage, static callers, the
guard's refresh wiring, now `keyGuardFor` so the CLI and the tests install the same guard).

**Revoked mid-run (owner ruling, decision 4: revocation is the way to disable a key, and a revoke takes effect on
in-flight use).** When the refresh answers the key inactive (revoked or unknown: the authenticator's 401), the guard
denies the run's next model call with `KEY_REVOKED` (new in §13d; a `DenyCode` kept at `beforeModelCall`, loop cause and
`stopReason` `key-revoked`), drops the presented key from memory, and keeps denying every run of that key without
further Console calls; the mark goes with the key's last run. The run ends `failed` with `KEY_REVOKED`. An outage is
never a revocation (stale-if-error as above). Built with it: the refresh is now gated on the age of the key's last
answer (refresh when it is older than the TTL, and at most one try per TTL after a failed one), as the ruling worded
it; gating on the last attempt alone let an early cache-served refresh push the next Console call a whole TTL later.
Tests (fake Console over HTTP, fake clock): flipped to revoked mid-run → both concurrent runs denied `KEY_REVOKED` on
one refresh, the key out of memory, no further Console calls, the mark gone with the last run; a 503 never revokes;
through a run whose tool is waiting: it ends `failed` `KEY_REVOKED` and the model is not asked again. Breaks: 7 runs,
7 red (1 after a stronger test: the mark outliving the key's runs).

### S4 review (0 High, 0 Medium, 2 Low) and the overspend window (owner rulings)

- **L1** money with more than 6 decimals: refused, never rounded, on the key limits edit (`max_6_decimals`) and the
  project budget edit (`BUDGET_INVALID` naming the field); before, `1e-7` became a `$0` limit (`e77f49db`).
- **L2** a span's serve key: the first validated attribution wins; a later event without `caller` or naming another
  key keeps it, and a model call's usage row takes its span's key (`1c1093a4`).
- **Overspend window** (the review measured 21 model calls, ~$315 at its price, in the ~55 s between a crossing and
  the next re-check): local accounting, as budget proxies do. `hardUsd - spentUsd` of the authorize answer is the
  remaining budget, so the contract needs no `remainingUsd`. Serve adds each finished priced model call's cost to a
  per-key counter (and a project counter, every run of the process) kept since that answer; at answer spend + local
  spend ≥ hard, the next model call is denied `BUDGET_EXCEEDED` and admission refuses `429` (`Retry-After` to the
  period end); a newer answer resets the counter, the same (cached) one never does. The project's newest known budget
  is now remembered, so its last known `hard` keeps refusing until a newer answer (deviation from the S4 admission test
  "nothing known: fail open", which now reads "nothing new: the last known state stands"; a process that never knew
  anything still fails open). Without serve keys the guard runs when the exporter's guard knows the budget.
  `budgetHooksFor` is what the CLI and the tests install. Limits: unpriced calls add nothing; another process's spend
  arrives only with the Console's answers; a call finished just before an answer and not yet exported is in neither.

### FOLLOW-UPS

- **compat-081 end to end** on a host whose Docker reaches the registries (or rely on CI's run of it).

## Implementation record — S5 (branch `wt/serve-s5`)

Built in chunks A–E on `main` @ `0a1cb4ba` (chunk plan, decisions, break lists and evidence:
`research/20261226-steward-serve-premises/build-s5/`). The S0 pick 1:1 (screen contract §22: A's keys page, B's run
header "Caller: …" line, E3 "By caller"; the Runs caller filter and the Edit limits dialog as drawn; E1 and E2 not
built), fed only by the S4 answers and their response schemas, with one owner-approved change of shape (STACK, below).

### Done-when (§12e)

- The pick's screens and every spec-sheet state are built: keys (admin, member, 375, dark), Edit limits (edit, empty,
  `400 VALIDATION`, `409 KEY_REVOKED`, saving), runs and runs filtered, the run page with and without a caller, usage.
- Sketch-vs-built pairs: 17, full page on both sides, the built side stubbed with the sketch's sample data
  (`e2e/serve-vision.spec.ts`, `VISION=1`; `e2e/fixtures/serve-screens.ts`); a literal-inventory vision pass per pair
  (§ Parity below).
- The §18 journey runs against a real Console (`e2e/serve.spec.ts`): an admin creates a serve key and sets its hard
  limit through the dialog (the real PATCH, the `key_limits_updated` audit row), the server's own `400 VALIDATION` named
  in the dialog, the hard pill and its sentence, the runs list filtered by the key, a member reading spend and limits
  without Edit limits; axe on the open dialog and the filtered list.
- No undrawn controls; without `?v10` the sketch's earlier screens are unchanged (S0's pixel proof; the sketch is not
  edited in S5).

### Deviations (accepted by the owner)

| Deviation | Reason |
|---|---|
| **STACK (owner ruling, D33 extended):** the caller is a small second line under the agent in the Agent cell (none without one, as runs without an error code); the month spend is the Status cell's last line, "Spend this month: $16.42" (none for ingest and evals keys); no Caller or Spend column | the pick's two columns pushed the runs table (1044–1092 px) and the keys table (956–1038 px) past their 1280 wrap with the 60 px Linux margin; D33 already stacks the error code under the status pill. Fit now: runs 938, project 892, runs with callers 946, keys with serve rows 951 (`e2e/fit.spec.ts`, 13 screens) |
| To fit the keys table with serve rows: the hard-limit sentence wraps before its date ("runs refused until" / "1 Jan 2027"); the stacked serve actions use a 4 px side padding | Status is floored at 180 px by the released "Revoked …" pill; these were the two serve-only widths left (probe: 959 → 951) |
| The keys-table changes apply to every project (health truncated at 110 px with its title, the line under the table); supersedes phase 9's 150 px wrapping rule for health. **Narrowed later by the owner (vision pass of the CI captures):** the note under the table shows only when the table has at least one serve key row (a revoked one counts), since it explains the spend line only serve rows carry; on a project with only ingest/evals keys it was filler. The Spend line and the 110 px health truncation are unchanged | contract §22.4 lists them unconditionally; the note's narrowing is the owner's |
| Field rules the sketch doesn't draw (`min_0`, `max`, `max_6_decimals`, `not_a_number`) get messages in the drawn wording | the server can answer them; a raw rule name is not a message |
| Limits summary: whole dollars without cents as drawn ("$20 / month"), other amounts through the shared formatter (4 decimals under $1) | the Console's established money rule wins over the sketch helper's 2-decimal case, which it never draws |
| A space between the hard pill and its sentence; the sketch's curly apostrophe in "this key’s spend" | screen readers read two words, not one run-on; the sketch's own text |
| The PATCH answer is not read (the dialog refreshes the keys query), so no answer type is written for it | nothing to feed; server answer types come only from the response schemas |
| Page URL `?serveKey=` (the sketch's hash uses `?caller=`) | the contract's route table; the server's name in the URL and the read |
| "By caller" rows in the server's order (cost, then runs), not the sketch's keys-table order | the "By agent" grammar beside it; the server owns the order |
| A failed "By caller" read shows the released problem block with Retry inside the section; the rest of the page stays | undrawn state, the released grammar |
| "By caller" on a project without serve keys shows only "No caller" (owner ruling) | §22.5 as written: it tells the user their runs carry no caller |

### Bugs found (outside the brief; each with a test that failed first and a break)

- **Server:** `GET …/runs?serveKey=` left the "Running now" group and its count unfiltered, so a key's filtered list
  showed every key's running runs (contract §22.2 says the filter narrows running and finished alike). Fixed in
  `read/runs.ts` (`814841b6`; the other filters still leave the group whole, as released).
- **Web:** the S4 server writes `key_limits_updated`, which the dialog promises ("Every change is in the audit log"),
  but the Audit page had no words for it (raw action, empty summary). Now "Changed a key's limits" with the changed
  fields from → to (`d6a5d1fb`).
- **Web, phase 7 (released):** the unfiltered runs list with a "Fallback config" version row was ~997 px, past its
  1280 wrap; the released fit check never saw it (its seed has no versions). That label now wraps to two lines in the
  runs table and the agent truncation goes 100 → 90 px (`ee7c6d65`; the serve runs screen carries phase 7's versions,
  so `fit.spec` covers it).

### Deliberate breaks

41 mutations, each restored in `finally` with its sha256 checked, `git status` clean after every round (lists and
results in `build-s5/`): 40 red at once, 1 survived first and went red after a new test.

| Round | What | Red |
|---|---|---|
| ab (keys table, dialog) | whole dollars, "(alert only)", "No limits", the hard sentence, member actions, saving lock, 400 fields, 409 race, close on save, empty = null, page wiring | 11/11 |
| c1 (server) | the running group not narrowed by the caller (params kept) | 1/1 |
| c2 (runs, run page) | filter not sent, cursor kept, " · revoked", Clear all, line title, the no-caller cell, URL not read, filtered empty | 8/8 |
| d1 (usage, audit) | range ignored, revoked mark, "No caller" muted, empty section, unpriced count, silent error, audit words, money format | 8/8 |
| e1 (STACK) | caller line dropped / shown without a caller / not read as "Caller:", padding class, spend wording, spend on non-serve keys (**survived first**: the ingest/evals cases all had `spentUsd: null`; `5fe865da` adds the case, then red), spend line dropped, date wrap | 8/8 |
| fit (built + `fit.spec`) | "Fallback config" unwrapped (988 px), agent at 100 px (956), hard sentence unwrapped (962), default action padding (959), Spend as a column again (project 966) | 5/5 |

### G5 baselines

Owner ruling: delete exactly the Linux baselines whose screens change; CI's first Linux run attaches fresh captures,
which the owner vision-checks before merge. Measured on darwin with the same server and seed: `origin/main`'s web
passes all 181 released G5 screens; every released screen captured with main's and with this branch's web and compared
pixel by pixel gives 43 screens above 0.05% (0.2–24%; untouched screens ≤ 0.003%, System 0.013% = the live stream
count), a superset of the 32 that fail G5's 2% tolerance. Those 43 Linux files are deleted (`1908f988`; list in the PR
body and `build-s5/g5-linux-baselines-deleted.json`). The 12 new `sv-*` G5 screens have no baselines. The darwin
baselines of the 43 are stale now (local-only; not re-minted, per the Linux-only rule).

### Gates

One run of every suite at `0bf9c457` (2026-12-27 00:08–00:58 WIB, `--maxWorkers=2`, one Chromium; load average 4–7
at the start, spiking to 215 from another session during the e2e run):

- Console server against Postgres 17: `tsc --noEmit` clean; 152 files, 1448/1448 (none skipped); `content-scheduler`
  alone 4/4.
- Console web: 64 files, 555/555; the package's full `typecheck` (both tsconfigs) clean; `g1.sh origin/main` 0 hits;
  `vite build` OK (`index` 222.21 kB).
- Playwright e2e (built app served by the Console, Postgres 17, one worker): chromium 1544 → 1411 passed, 128 skipped
  (exactly the five `VISION=1` pair specs), 5 failed: the usage stubs (released fixtures) reshaped the new "By caller"
  read; fixed in `0bf9c457` and re-run (G4 usage + monitor usage 46/46). live 50/50. g6: the G6 captures 135/135; G5
  on darwin fails exactly 32 screens, all among the 43 whose (stale) darwin baselines this PR's change makes old (the
  Linux ones are deleted); `fit.spec` 13/13 (in chromium).
- The SDK is untouched by S5 (`git diff --stat origin/main -- src test` is empty), so its suite was not re-run.

### Parity (sketch vs built, literal inventory)

17 pairs over the pick's spec sheets (keys 1280 light/dark, 375, member; Edit limits edit, empty, saving, 400 at 1280
light/dark and 375, 409 at 1280 and 375; runs, runs filtered; run, run without caller; usage), full page on both sides,
re-shot after STACK, the same literal-inventory question to each side. Differences found and fixed: the runs pairs drew
different rows (the e2e seed is not the sketch's run list and lacks phase 9's OTLP rows), so the runs pairs now feed
the built page the sketch's own rows (`143176b8`); the no-caller run lacked the sketch's v3 (stub). Remaining
differences are the recorded deviations only: STACK (spend and caller as lines), the hard sentence's wrap, "By caller"
order, and sample numbers outside S5 (Usage KPIs from the seed). Earlier rounds caught the keys sample (all eight of
the sketch's keys with its times, `5c595bdf`).

### Commits

- `ff6782e2` feat(console-web): serve keys on the project keys table: spend, limits, budget pill (S5)
- `afbbf3fa` feat(console-web): the Edit limits dialog for a serve key (S5)
- `814841b6` fix(console): the runs list's caller filter narrows the running group too (S5)
- `9a1fe120` feat(console-web): runs Caller column and filter, the run page's caller line (S5)
- `d6a5d1fb` fix(console-web): the Audit page words a serve key's limits change (S5)
- `353b4530` feat(console-web): Usage 'By caller' (S5)
- `5c595bdf` test(console-web): serve caller e2e: screens for G4/G5, the §18 journey, sketch-vs-built pairs (S5)
- `c54d4c75` test(console-web): the D33 fit check covers the serve screens: runs with callers, keys with serve rows (S5)
- `ee7c6d65` feat(console-web): stack the caller under the agent and the spend under the status, so both tables fit at 1280 (S5)
- `5fe865da` test(console-web): only serve keys carry a spend line, whatever another key's answer holds (S5)
- `1908f988` test(console-web): drop the 43 Linux G5 baselines whose screens S5 changes (S5)
- `143176b8` test(console-web): the runs pairs draw the sketch's own rows; the no-caller run carries the sketch's version (S5)
- `0bf9c457` test(console-web): the usage stubs leave the 'By caller' read in its own shape (S5)
- this docs commit: the S5 record, docs, CHANGELOG, contract note already in `ee7c6d65`, evidence, PR body
- `00c9bb7e` fix(console-web): the Edit limits dialog cannot close while it saves (review S5 M2)
- `152e4265` fix(console-web): after the revoke race's Close, focus lands on the row's Edit limits or the Keys heading (review S5 L1)
- `b34eb6f2` fix(console-web): the 'Runs at once' hint names 429 SERVE_BUSY, typed from the SDK (review S5 L2)
- `21b3b76a` fix(console-web): typed limits are numbers as the server reads them, exponent form included (review S5 L3)
- `5b666b9f` fix(console-web): the keys table's row actions name their key (review S5 L5)
- `e91ea5d1` fix(console-web): the hard limit's date says UTC in its title, checked in America/Los_Angeles (S5)
- `7746de70` fix(console-web): a malformed ?serveKey= is dropped with a notice; an unknown key id reads 'Unknown key …' (review S5 L4)
- `17d2e351` fix(console-web): the caller line uses the Agent cell's width and truncates in the middle (review S5 M1)

### Review fixes (independent code review: High 0, Medium 2, Low 5; table in the review file's "Code review — S5")

| id | sev | finding | fix | breaks | commit |
|---|---|---|---|---|---|
| M1 | Medium | at 1280 the stacked caller line inherited the agent's 90 px cap: `serve (production-eu)` and `-us)` both read "serve (produc…" | the line takes the Agent cell's whole width without widening it and truncates in the middle (the last 9 characters stay); the Caller select cuts labels over 26 characters the same way, the full name as the option's name and the select's title; the run page's line wraps, never truncates; fit unchanged (938 / 946) | 5/6 (the survivor, the tail's `flex-shrink: 0`, was redundant: removed; the commit message says 6/7 by mistake) | `17d2e351` |
| M2 | Medium | Escape during a save closed the Edit limits dialog and a later 400/500 was lost | AppDialog `locked` (opt-in): while saving, Escape, the backdrop and the × (disabled) do nothing and Cancel is disabled; the answer lands in the dialog | 2/2 | `00c9bb7e` |
| L1 | Low | after the 409 race's Close, focus fell to `<body>` (the opener turned disabled) | focus returns to the Keys heading (tabindex −1, as the approvals page's section heading), then to the row's Edit limits if it is still usable after the refresh | 3/3 (a first version let 2 survive: a redundant post-refresh fallback, simplified) | `152e4265` |
| L2 | Low | "Runs at once" promised `429 RATE_LIMITED`; serve answers a concurrency cap `429 SERVE_BUSY` | the hint says SERVE_BUSY, built from the SDK's new `ServeBusyCode` / `ServeRateCode` types (telemetry/codes, used by `limits.ts`, re-exported by read-schemas), so a rename fails vue-tsc; contract §22.4 corrected | 2/2 (text; the SDK renaming the code → TS2322) | `b34eb6f2` |
| L3 | Low | `1e12` was sent as a string, so the admin read "Must be a number." | typed text that is a decimal with an optional exponent and finite goes as a number (what the server reads as a JSON number); "1,000", "0x10", "Infinity", "1e999" go as typed | 2/2 | `21b3b76a` |
| L4 | Low | a malformed `?serveKey=` showed the 400 problem block with a Retry that can only fail; an unknown id showed raw | a non-key id is never sent: the URL drops it and a notice says "Caller filter removed"; an unknown well-formed id reads "Unknown key ffff…ffff" ("Key …" while the keys are not loaded) | 5/5 | `7746de70` |
| L5 | Low | every row's actions read "Edit limits" / "Revoke" | "Edit limits for {label}", "Revoke {label}" (the visible word first), on every key's Revoke | 2/2 | `5b666b9f` |
| — | owner | (not in the review) the "runs refused until" date in another browser time zone | already the UTC month start with UTC getters ("1 Jan 2027" in Los Angeles, checked); the date's title now says "…, 00:00 UTC, when the next budget month starts."; the note under the table names the month "(UTC)" | 2/2 | `e91ea5d1` |

Breaks: 24 mutations in the final lists (`build-s5/breaks-review-*.jsonl`), 23 red; the survivor (M1: the tail's
`flex-shrink: 0`) was redundant and is removed. L1's first version let 2 of 3 survive (a redundant post-refresh
fallback): simplified, re-run 3/3. One slip: `e91ea5d1`'s first version set `process.env.TZ` in a browser-typed test (vue-tsc red, vitest
green); fixed in the same commit before anything else (the commit gate now runs vue-tsc too).
Related runs after the fixes: editLimits 15, serveKeys, serveKeysTable, serveKeysTz, serveCallers 18 and the dialog,
ProjectPage and runs consumers green; SDK, server and web type checks and the consumer strict check clean; e2e
serve.spec 6/6, fit 13/13 (runs 938, project 892, runs with callers 946, keys with serve rows 951), G4 sv-/runs/project
+ runs/keys journeys 87/87, g1 0; pairs re-shot (keys, dialogs, runs): the runs pair matches the sketch row for row; in
the filtered pair (a narrower Agent column) the line reads "serve …oduction)", the end kept.
- `02b4e9fe` fix(console-web): the runs filter bar stays on one line at 1280, so 15 finished runs stay above the fold on Linux (S5)
- `6c5b110d` test(console-web): G5 serve states show what they are named for in the viewport capture (S5)
- `f1bc328d` fix(console-web): the note under the keys table only when a serve key row is there (S5, owner ruling)

### CI fixes: found by CI after the review (the PR's first run)

| id | sev | finding | fix | breaks | commit |
|---|---|---|---|---|---|
| CI1 | High (released guarantee) | CI (Linux) numeric parity at 1280 × 800: 14 finished runs above the fold, not 15 (plan §11.2 item 5). Cause measured on darwin: not the caller line (a caller row 45.4 px, an error-code row 46.4, plain 32; the seed has no callers) but the filter bar: the Agent select took its longest option's width (220 px reading "All agents"), so with the Caller select the bar needed 997 of 1016 px on darwin (19 spare, one line) and wrapped on Linux's wider fonts; with serve keys loaded it needed 1066 and wrapped on darwin too (table top 152, not 120) | the runs filter selects are as wide as their chosen option (`field-sizing: content`, still capped at 220 px; browsers without it keep the old width): the bar needs 878 px in both states, the table top is 120 again, 15 finished rows above the fold (the 15th ends at 775). New gate in `e2e/fit.spec.ts` ("§11.2 density at 1280", runs and sv-runs): the bar on one line with the 60 px Linux margin, and a caller row no taller than an error-code row; red on the previous build on darwin (19 px spare; two lines) | 3/3 | `02b4e9fe` |
| CI2 | Medium (gate gap) | G5 captures the viewport only (1280 × 800, 375 × 812): sv-usage never showed the new "By caller" table (below the fold at 1097 / 1140 px) and sv-keys at 375 showed no Status cell (the table scrolls sideways; the spend lines start at x 351) | screens gain `shows` (and `showsNarrow` for 375): a "G5 coverage" test per serve G5 state requires, for each selector, at least one element whole inside the viewport and every scrolling box around it; red on sv-keys-375, sv-usage-1280, sv-usage-375; the fixtures scroll the subject into view after render (sv-usage: "By caller" to the centre; sv-keys: the first serve row's Status cell, a no-op at 1280). 17/17 | 3/3 (the red run on the previous fixtures) | `6c5b110d` |
| CI3 | owner ruling | (owner's vision pass of the CI captures) the note under the keys table explains the spend line only serve rows carry; filler on a project with only ingest/evals keys | shown only when the table has at least one serve key row (a revoked one counts); narrows the earlier "every project" ruling; the Spend line and the 110 px health truncation unchanged | 2/2 | `f1bc328d` |

After the fixes: fit and density 15/15 (tables unchanged: runs 938, project 892, runs with callers 946, keys with
serve rows 951), runs.spec, keys.spec and G4 serve/project 94/94 in one run, serve.spec 6/6 (the `live` project did not
run in CI because `chromium` failed), G5 coverage 17/17, KeysTable consumers 45/45, vue-tsc clean, g1 0. Runs pairs and
the runs / sv-runs / sv-usage / sv-keys-375 G5 states re-shot locally for the owner's vision check.
Process miss: the L2 re-export changed a line `console/server/test/imports.test.ts` pins; that server test was not run
(the owner fixed it in `355538ce`). Rule kept: after touching a server file, run the server tests that read it.

## Implementation record — S7 (branch `wt/serve-s7`)

Built on `main` @ `d5d5d672` (after S5 and the Linux G5 re-mint merged), before S6's release as OQ3 (a) approved.
Chunk plan, decisions, break list and the smoke outputs: `research/20261226-steward-serve-premises/build-s7/`.
Nothing is published, tagged or authenticated against npm; the version stays 0.16.0.

### Done (OQ3 (a), §16)

- **Built JS + `.d.ts` for every public subpath.** `pnpm run build` = `tsc -p tsconfig.build.json` (extends the repo
  config; `rewriteRelativeImportExtensions` turns the source's `./x.ts` specifiers into `./x.js`) emits `src/` and the
  published bins into `dist/` with declarations, declaration maps and source maps. The ten subpaths (`.`,
  `telemetry/events`, `telemetry/codes`, `telemetry/hooks`, `telemetry/pricing`, `telemetry/otel-names`,
  `console/redact`, `console/eval-contract`, `net/address-guard`, `serve/client`) plus `./package.json`; bins
  `steward` (serve), `steward-eval`, `steward-prices`.
- **Manifest:** `private` removed; `files` `dist/`, `src/`, `grammars/`; `repository`, `homepage`, `bugs`, `keywords`;
  `publishConfig` with `access: public`, `provenance: true` and the built `exports` (types before default), `main`,
  `types`, `bin`; `prepack` builds; `prepublishOnly` refuses publishing the directory. `fastify ^5.12.10` stays in
  `dependencies` (moved in S2), `openai` stays dev-only; both pinned by a manifest test.
- **The tarball** (`pnpm pack`): 452 files (455 after review L2, below), 1.06 MB packed, 5.9 MB unpacked: `dist/`, `src/`, `grammars/`, README,
  LICENSE, package.json; no tests, plans, research, sketches, `console/` or `demo/`. `npm pack --dry-run` lists the
  same set plus the four `bin/*.ts` that npm always adds for the source manifest's `bin` field; that manifest is never
  published (the guard).
- **Proof as a consumer gets it** (`scripts/package-smoke.ts`, erasable TS run by plain `node`): in a throwaway project
  under `$TMPDIR`, `npm install <tarball>` (a copy, no link) plus TypeScript, `@types/node` and `tsx` from the
  registry, then:
  - the tarball holds only what ships and every `exports`/`main`/`types`/`bin` target;
  - all 10 subpaths imported as ESM from plain `node` (`telemetry/codes` is type-only: its built file is `export {}`),
    `…/src/index.ts` refused with `ERR_PACKAGE_PATH_NOT_EXPORTED`, `./package.json` readable;
  - tree-sitter from the installed package: the vendored swift grammar (found from the package root) and the
    `tree-sitter-wasms` TS grammar both parse;
  - a strict consumer type-checks against the built `.d.ts` with `skipLibCheck` off, under NodeNext and Bundler;
  - `npx steward serve agents.js` (plain JS), `npx @mainactordev/steward serve agents.ts` (erasable TS, Node's type
    stripping) and `NODE_OPTIONS='--import tsx' npx @mainactordev/steward serve agents-enum.ts` (full TS): `/healthz`
    200, `POST /v1/runs` (wait) `succeeded` with the MockProvider's answer, the TS serve client (`node client.ts`)
    lists the agent and runs it, SIGTERM exits 0, SQLite run store (the native `better-sqlite3` install); the enum
    entry without a loader is refused with `SERVE_ENTRY_INVALID`;
  - `npx steward-eval` and `npx steward-prices` start to their usage line.

  **29/29 on Node 24.12.0 (npm 11.6.2) and 24.24.0 (npm 11.21.3)** (41/41 after the review fixes, below). The README's SDK quickstart snippet, saved as
  `app.ts` in a consumer with the tarball installed, prints `Checked the clock. 2 { in: 20, out: 10 }` with plain
  `node app.ts` on both.
- **CI** (as first built; the review split it into three jobs and moved it to staged publishing, below). `publish.yml`: only a `v[0-9]+.[0-9]+.[0-9]+` tag starts it (no pull request, branch, schedule or manual run);
  `permissions: {}` at the top, the job `contents: read` + `id-token: write`, environment `npm`, never cancelled
  half-way, every action pinned by the repo's existing commits, checkout without credentials. Steps: a guard (tag
  exactly `vX.Y.Z` = `package.json` = `STEWARD_VERSION`, commit on `main`; run locally against four cases), install,
  typecheck, `pnpm pack`, the smoke test on that tarball, `npm publish <tarball> --provenance --access public` on Node
  24.12.0 (npm 11.6.2: trusted publishing by OIDC first, `NPM_TOKEN` of the `npm` environment as fallback; the token
  reaches that step only). `check.yml` gains the `package` job (Node 24.12.0 and 24.24.0: install, pack, smoke); it
  never publishes and mints no OIDC token.

### Deviations and decisions

| Decision | Reason |
|---|---|
| The repo's `exports`/`bin`/`main` stay at `src/`; `publishConfig` swaps in `dist/` when `pnpm pack` makes the tarball | pnpm's documented `publishConfig` override (its docs' example is exactly `main: src/index.ts` with a built `publishConfig.main`). The Console server, its tests, its e2e setup and its image import SDK subpaths from source through `tsx` (the image copies `src/` only); pointing the repo's `exports` at `dist/` would need a build before every Console dev or test run, or a custom condition in each of those places, and a stale `dist/` would silently shadow source edits. Git-tag users keep today's layout. Cost: `package.json` in the repo is the source manifest; the published one is what `pnpm pack` writes, pinned by `test/package-manifest.test.ts` and checked by the smoke test; publishing the directory is refused |
| `src/` ships next to `dist/` | the declaration and source maps point into it, so "go to definition" lands in TypeScript; +0.2 MB packed |
| `steward-mcp` is not published | it imports `demo/app.ts` and serves the demo corpus; it stays a repo tool |
| `@types/better-sqlite3` moves to `dependencies` (a dependency move beyond §16's list; an existing package, no new code) | the built declarations import `better-sqlite3`'s types (the SQLite sink, workflow storage, execution authority), so a strict consumer failed with TS7016 (found by the smoke test's `skipLibCheck: false` check) and with `skipLibCheck` those types turn `any`. The TypeScript handbook's publishing rule: types your declarations use go in `dependencies`. A manifest test builds the declarations and requires every package they import to be a dependency whose types install with it. Lockfile: only that 6-line importer move |
| Run-time reads find the package root by name (`src/package-root.ts`) | the bin's Node gate read `../../package.json` and the swift grammar `../../grammars/` relative to the module; from `dist/src/` both miss. Breaks s1/s2 show only the smoke test catches them (unit tests run from `src/`) |
| The published bin runs the entry with plain Node | `docs/serve.md` said the bin runs entries under `tsx`; that held for the source bin only. Erasable TypeScript loads through Node's type stripping (OQ3's `npx @mainactordev/steward serve ./agents.ts`); an `enum`, `namespace` or parameter properties need `NODE_OPTIONS='--import tsx'`; both paths and the refusal are in the smoke test and the docs |
| npm trusted publishing (OIDC) with a token fallback; environment `npm` (superseded by the review: staged publishing, an explicit bootstrap token, below) | npm's recommended release path (no long-lived token, provenance by default); a token covers the first publish if npm needs the package to exist before a trusted publisher can be set. The environment lets the owner require a reviewer before a publish |
| No `typesVersions` | `moduleResolution: node10` consumers can't read an `exports` map; TypeScript's guidance for packages with `exports` is NodeNext or Bundler, both checked by the smoke test |
| Version not bumped | proposal: the first npm release is **0.17.0**, the serve release (S6's tag), not a 0.16.x: `main` already carries S1–S3 (serve) beyond 0.16.0, and the publish guard requires the tag, `package.json` and `STEWARD_VERSION` to agree |

### Bugs the tests caught

- The bin's Node gate and the default swift grammar used fixed `../../` paths that miss in a built layout: from npm,
  `steward serve` would have failed at startup (`ENOENT …/dist/package.json`, break s1) and swift symbol indexing would
  have found no grammar (s2).
- A strict consumer of the built types failed on `better-sqlite3` (TS7016), above.
- `docs/serve.md` said the bin runs the entry under `tsx`, false for the published bin.

### Deliberate breaks (16, all red)

| id | mutation | caught by |
|---|---|---|
| b1 | `packageRootUrl` takes the first `package.json` of any name | package-root.test |
| b2 | no manifest found: returns the root instead of throwing | package-root.test |
| b3 | `publishConfig.exports['.']`: `default` before `types` | package-manifest.test |
| b4 | `files` without `grammars/` | package-manifest.test |
| b5 | `@types/better-sqlite3` dropped | package-manifest.test (declarations) |
| b6 | `prepublishOnly` no longer refuses | package-manifest.test |
| b7 | `rewriteRelativeImportExtensions` off | package-manifest.test |
| b8 | `publish.yml` also on `pull_request` | publish-workflow.test |
| b9 | `npm publish` without `--provenance` | publish-workflow.test |
| b10 | the guard's on-`main` check dropped | publish-workflow.test |
| b11 | `contents: write` in the publish job | publish-workflow.test |
| b12 | the `package` job without Node 24.12.0 | publish-workflow.test |
| b13 | `fastify` dropped from `dependencies` | package-manifest.test |
| s1 | the gate reads `../../package.json` again | the smoke test (unit tests green): `npx steward serve` fails to start |
| s2 | the swift grammar from `../../grammars/` again | the smoke test (unit tests green): no swift grammar |
| s3 | `bin/steward.ts` without its shebang | the smoke test (unit tests green): the installed bin can't run |

### Final suites (once, at the end; Node 24.24.0, scratch PostgreSQL 17, load ~6)

- SDK: `tsc --noEmit` clean; vitest 127 files, 1578 passed, 1 skipped (the live-model eval, `STEWARD_PROVIDER_BASE_URL`
  unset), Postgres legs included (`STEWARD_TEST_PG`, `PG_DUMP`); the strict consumer check of `src/`
  (`tsc --ignoreConfig --strict …`) clean.
- Console server: `tsc --noEmit` clean; 152 files, 1450 tests and the content scheduler 4/4 against Postgres. The first
  run had 3 PG-log leak tests red because I ran `CI=true` without `STEWARD_TEST_PG_LOG` (they fail by design then);
  with the cluster's log file set, those 3 files pass 65/65.
- console-web: `typecheck` (both configs) clean; `vite build` ok.
- Package smoke test: 29/29 on Node 24.12.0 and 24.24.0; the README snippet as written on both.
- Tests that read changed files as text (SDK and Console server, run in the suites above): `boundary`,
  `console-eval-contract`, `serve-cli`, `serve-client`, `subpath-pricing`, `version`, `contracts-openai`,
  `imports`, `deploy`, `config`, `workflows`.
- Console image: not built here (Docker Desktop's registry proxy fails DNS; only `node:24.12.0-bookworm-slim` is
  cached); the `console` CI job builds it. S7 doesn't change the Dockerfile; `deploy.test.ts` passes.
- One slip: commit `c7422129`'s first version carried two local paths in the smoke evidence (a `tail()` cut a path
  mid-way past the scrub); folded into the same commit before anything else, the script now prints `<work>` for its
  temp dir, and every branch commit's added lines sweep to 0.

### For S6 and the release

- The serve image (§12f names a `tsx` runtime) can now run the published package on plain Node; S6 decides.
- Before the first `v0.17.0` tag: the owner's runbook in `docs/releasing.md` (superseding the first version of this
  bullet, which named an "automation token": npm removed those in November 2025).
- The README keeps the Git-tag install line for 0.16.0 and earlier; the release's docs PR drops it.

### Review S7 — fixes (High 2, Medium 2, Low 4; all fixed on `wt/serve-s7`)

| id | fix | commit |
|---|---|---|
| L3 | `packageManager: pnpm@10.34.10`; no `pnpm/action-setup` step sets `version:` (it reads the field) | `f27fd8b3` |
| H1, H2, M1 | `publish.yml` in three jobs: `build` and `smoke-minimum` (`contents: read`) install, pack and run the smoke test on Node 24.24.0 and 24.12.0 and pass the tarball + sha256 on as an artifact; `publish` (environment `npm`, `id-token: write` only) downloads it, checks the sha256 against `build`'s job output and that nothing else is in the artifact, sets up Node 24.24.0 and runs `npm stage publish <tgz> --provenance --access public --ignore-scripts`. No checkout, install or project code in the job that can mint the OIDC token (a test asserts it on every `run:`). Trusted publishing by default; the token only when the environment's `NPM_BOOTSTRAP` is `true`, and the run prints which path ran | `441cdd4d` |
| M1, H2 | the bootstrap guard counts released versions only: staging a new package creates a public placeholder `0.0.0-stage` (npm docs), and the first guard would have refused the retry after a rejected first stage, leaving no working path; tested by running the step against a stand-in `npm` | `f58472dc` |
| M2, L1 | README setup `mkdir my-agent && cd my-agent`, `npm init -y`, `npm pkg set type=module`, `npm install @mainactordev/steward` (ESM through `"type": "module"`, the mainstream choice: one setting, `.ts` file names unchanged, matches the package's own `type`), plus a serve quickstart (entry, key, `npx @mainactordev/steward serve ./agents.ts`, curl). The smoke test reads the README's marked blocks and runs them verbatim; every consumer dir must be its own npm project before an install; a manifest test forbids a bare `npx steward` in README, docs, the Console READMEs, workflows and the smoke script | `205b6d5c` |
| L2 | `files` adds the three published bins' sources; the smoke test resolves every source of all 180 shipped maps | `b50e1342` |
| H2, L4 | `docs/releasing.md`: the workflow, npm's rules as quoted below, the owner's first-publish runbook (scope, 2FA, environment with required reviewers and a `v*` tag rule, a `v*` tag ruleset, a stage-only token, the bootstrap run, approval, closing the bootstrap with "Require two-factor authentication and disallow tokens", the trusted publisher within 2 days of the next tag); the run summary prints the staged tarball's SHASUM to compare before approving | `dc2bac85`; evidence `63f95fe1` |

**npm's docs, read 2026-12-27** (pages saved and quoted; dates are each page's "Last edited"):

- [Trusted publishing](https://docs.npmjs.com/trusted-publishers) (2026-10-06): "Trusted publishing requires npm CLI
  version 11.5.1 or later and Node version 22.14.0 or higher." "The npm CLI automatically detects OIDC environments and
  uses them for authentication before falling back to traditional tokens." Setup starts at "Navigate to your package
  settings on npmjs.com". "Allowed actions (optional): npm stage publish is always allowed. Choose whether this trusted
  publisher can also publish directly with npm publish …"; configurations "created after Sep 03, 2026 are
  automatically set to allow npm stage publish". "A newly created trusted publisher configuration must complete its
  first successful publish within 2 days." Provenance under trusted publishing is generated "by default—you don't need
  to add the --provenance flag" (public repository, public package). After setting it up: "Select 'Require two-factor
  authentication and disallow tokens'"; "For even stronger security, configure your trusted publisher with stage-only
  permissions". "Other stage subcommands (npm stage list, npm stage view, npm stage approve, npm stage reject) require
  interactive authentication and cannot use OIDC tokens."
- [`npm trust`](https://docs.npmjs.com/cli/v11/commands/npm-trust) (2026-06-02): "Package must exist: The package
  you're configuring must already exist on the npm registry."
- [Staged publishing](https://docs.npmjs.com/staged-publishing) (2026-11-10): "You can use staged publishing for both
  new and existing packages. When you stage a package that does not yet exist, npm publishes a placeholder version of
  the package with the version 0.0.0-stage. This placeholder version is publicly available, but the staged version and
  its contents are not publicly available until a maintainer approves the staged package." "Staged publishing requires
  npm CLI version 11.15.0 or later." "npm stage publish does not require 2FA"; approval does.
  [`npm stage`](https://docs.npmjs.com/cli/v11/commands/npm-stage): "Staged publishing will allow you to create a new
  package if it does not exist."; the command takes `--provenance`.
- [About access tokens](https://docs.npmjs.com/about-access-tokens) (2026-09-10): "As of November 2025, only Granular
  access tokens are supported. Legacy access tokens have been removed." "Read and write (stage only): the token cannot
  publish new package versions directly"; `npm publish` with it fails `E_STAGE_REQUIRED`. "The ability to publish new
  package versions directly with a granular access token will be removed in January 2027."
- [Generating provenance statements](https://docs.npmjs.com/generating-provenance-statements) (2026-05-04): "If you use
  trusted publishing, provenance attestations are automatically generated for your packages without requiring the
  --provenance flag."
- [Requiring 2FA for package publishing](https://docs.npmjs.com/requiring-2fa-for-package-publishing-and-settings-modification)
  (2026-08-03): with "Require two-factor authentication and disallow tokens", "granular access tokens cannot be used
  regardless of their bypass 2FA setting".

Checked locally: Node 24.24.0's npm 11.21.3 runs `npm stage publish <tgz> --dry-run --access public --ignore-scripts`
on the packed tarball (455 files, `+ @mainactordev/steward@0.16.0 (staged)`, SHASUM equal to the run summary's sha1);
Node 24.12.0's npm 11.6.2 answers `Unknown command: "stage"`.

**Where the reviewer was right, and where not quite.** (a)–(f) of H2 match the docs: legacy ("automation") tokens are
gone, so the first PR body's "automation token" was wrong; direct token publishing ends in January 2027; new trusted
publishers allow only staging unless "npm publish" is ticked; the 2-day expiry; a trusted publisher needs an existing
package; npm 11.6.2 has no `stage`. H1's analysis (the OIDC token is reachable from every step of a job with
`id-token: write`, and the environment's reviewer approves the job, not a step) holds. Three corrections:
- The review lists "whether `npm stage publish` works for a package that doesn't exist yet" as not covered: npm's
  docs say it does, with a public placeholder `0.0.0-stage`. That is what makes a stage-only token the bootstrap.
- M1's alternative ("fail when `npm view @mainactordev/steward version` succeeds") would lock out a retry: after a
  rejected first stage the placeholder exists and `npm view` succeeds, while no trusted publisher is configured yet.
  The guard counts released versions only (`f58472dc`).
- H2(c)'s "OIDC `npm publish` is refused" no longer applies: the workflow stages, which every trusted publisher may.

**Path chosen** (npm's own recommendation, and the only one that works both before and after January 2027): every
release is staged from CI and approved by a maintainer with 2FA; trusted publishing (stage only) for every release
after the first; the first one with a 7-day stage-only granular token gated by `NPM_BOOTSTRAP`, after which the token
is deleted and the package set to "Require two-factor authentication and disallow tokens". Rejected: a maintainer's
manual first `npm publish` from a laptop (no provenance, a different artifact than CI tested).

**Found while fixing:** the registry has no npm user or organization `mainactordev` today
(`GET https://registry.npmjs.org/-/org/mainactordev/package` → `{"error":"Scope not found"}`, where a real user scope
lists its packages); claiming the scope is the runbook's first step. `npx steward-eval` (docs/console.md, the
Console's evals CI snippet) has the same unscoped-name risk as L1 if the CI job didn't install the SDK; left as is
(released Console UI text), recorded as a follow-up.

**Tests.** 22 review breaks, all red (`build-s7/breaks-review.jsonl`): H1 5 (smoke, a checkout, `npm install` in the
id-token job; id-token on build; no sha check), H2 3 (Node 24.12.0, direct `npm publish`, no SHASUM in the summary),
M1 4 (token on the trusted step, unconditional bootstrap step, no existing-package refusal, the placeholder counted),
M2 5 (no `npm pkg set type=module`, no `npm init -y`, another printed line, an unknown agent in the curl, a type error
in `agents.ts`), L1 2, L2 1, L3 2. Related suites: `publish-workflow` 13/13, `package-manifest` 10/10, the Console's
`workflows` 20/20. The package smoke test, 41/41, on Node 24.12.0 and 24.24.0 at the end.

### Review S7 — diff check fixes (0 High; 3 new: Medium 1, Low 2)

| id | fix | commit |
|---|---|---|
| N1 (Medium) | `npx --no -- steward-eval post eval-results.json --junit junit.xml` in docs/console.md (CI step, Suites paragraph, journeys table), the Console's empty-evals CI snippet and its Copy command (`console/web/src/evals.ts`), `bin/steward-eval.ts`'s usage line; the README figure's CI label drops `npx`. The L1 test now bans any `npx` whose first positional is `steward` or `steward-*` without `--no` or `-p @mainactordev/steward`, across README, docs/ (incl. the figure), the Console READMEs and web source, the workflows, `bin/` and the smoke script. The smoke test runs the bins as documented and checks that `CI=true npx --no -- steward-eval` in a project without the SDK refuses and installs nothing | `ba6a9018` |
| N2 (Low) | the bootstrap check treats only npm's `E404` as "not on npm"; any other error (unreachable, 5xx, 429, 401, 403, no JSON) stops the run before the token step | `8147e519` |
| N3 (Low) | a new `npm dist-tag` step: a version below the current `latest` is staged with `--tag latest-0.Y` (pre-1.0) or `latest-X`; fails closed on a registry error; runbook line; also "approve the staged version the same day" | `5fa993b5` |

**The npx form, and why.** `npx --no -- steward-eval …`. npm's [`npm exec`](https://docs.npmjs.com/cli/v11/commands/npm-exec)
docs (last edited 2025-10-04): "If any requested packages are not present in the local project dependencies, then a
prompt is printed, which can be suppressed by providing either --yes or --no. When standard input is not a TTY or a CI
environment is detected, --yes is assumed." `--no` answers that prompt "no": npx runs the project's own bin and never
installs one. Checked: with the SDK installed (the packed tarball) it runs the bin; with a Git-tag-like install (a
source-manifest tarball, TypeScript bins) `NODE_OPTIONS='--import tsx' npx --no -- steward-eval` prints the usage
(plain Node can't strip types under `node_modules`, true of the old bare form too; now documented); in a project
without the SDK and `CI=true` it exits 1 (`E404` while `steward-eval` is unclaimed; `npx canceled due to missing
packages and no YES option` for a name that exists, checked with `cowsay`) and leaves nothing in the npx cache.
Rejected: `npx -p @mainactordev/steward steward-eval`, which downloads the package when the project lacks it, and the
package isn't on npm until 0.17.0, so it fails for today's Git-tag users.

**G5.** `ev-list-empty` (1280 and 375, light) shows the snippet. Deleted for CI to re-capture:
`console/web/e2e/__screenshots__/linux/ev-list-empty-1280-light.png` and `…/linux/ev-list-empty-375-light.png`. The
darwin pair is re-minted here (2,454 and 1,515 px changed: under G5's 2 % tolerance, so the old images would have kept
passing while showing the old command). At 375 the command line now scrolls inside the code block, as the env line
already did: `pre.code`'s `white-space: pre` wins over `.ev-snip`'s `pre-wrap` (released behaviour, left as is; the
Copy command button copies the whole line). The sketch (`sketches/console/`) keeps the old text: it is the S0 design
record, not shipped.

**N3's tag.** npm tags its own older lines `latest-6`, `latest-7` (`npm view npm dist-tags`); webpack uses `webpack-4`,
eslint `maintenance`. Pre-1.0 each minor is a release line, so `latest-0.17`; from 1.0 `latest-X`. npm-dist-tag: "Tags
that can be interpreted as valid semver ranges will be rejected … use tags that do not begin with a number or the
letter v" (so not the review's `v0.17-latest`). npm-stage: "The tag is an immutable property of the staged package."

**Tests.** Breaks 3/3 red: N1 the bare `EVAL_COMMAND` (the scan and the evalsList unit test), N2 every error treated as
E404 again, N3 a backport tagged `latest`. Related: `package-manifest` 11/11, `publish-workflow` 15/15 (N2 and N3 run
the steps' own scripts against a stand-in npm that answers in npm 11.21.3's captured formats), the Console's
`workflows` 20/20, console-web `evalsList`/`agents`/`approvals` 46/46 and typecheck, SDK `eval-cli`,
`console-evals`, `contracts-evals`, `console-eval-contract`, Console server `deploy`, `evals-compat`, `evals-gates`
37/37 (Postgres), G5 `ev-list-empty` 2/2. Live: the auth-mode step (this package → bootstrap, registry down →
`ECONNREFUSED` error, a released package → refused) and the dist-tag step against webpack's real `latest`. The package
smoke test once at the end: **43/43 on Node 24.12.0 and 24.24.0** (`build-s7/smoke-node-*.txt`).

### PR #83 CI: the package jobs hung (fix)

**Symptom** (run 52115875754, both `package` jobs): on Linux the four npm-started servers (`npm exec … agents.js`,
`npx … agents.ts`, `NODE_OPTIONS=--import tsx npx … agents-enum.ts`, the README serve block) failed "SIGTERM stops it
cleanly (exit 0) — null" about a second after the signal, the script printed 39/43 and never exited (cancelled at
40 minutes). macOS: 43/43.

**Cause.**
- *Verified from source:*
  - libnpmexec runs the bin through npm's script shell (`scriptShell` defaults to `sh`): `sh -c "'steward' serve …"`.
  - `@npmcli/run-script` (10.0.0 in npm 11.6.2, 10.0.4 in npm 11.21.3), `lib/signal-manager.js`: npm forwards SIGINT and
    SIGTERM to its direct child only (`proc.kill(signal)`).
  - `lib/run-script-pkg.js`: when that child dies of a signal, npm re-raises it on itself (`process.kill(process.pid,
    signal)`), so npm exits by SIGTERM; Node reports `exit` with code `null`, the symptom.
  - dash has replaced itself with the `-c` command since 0.5.7 ("Optimize dash -c "command" to avoid a fork", upstream
    ChangeLog), but Debian disables that: `debian/patches/0004-SHELL-Disable-sh-c-command-sh-c-exec-command-optimiza.diff`
    (`evalstring(minusc, sflag ? 0 : EV_EXIT)` → `evalstring(minusc, 0)`), present in Debian's dash 0.5.12-2, 0.5.12-12
    and 0.5.13.5-2 (sources.debian.org).
- *Verified on macOS:* macOS' `/bin/sh` (bash) and `/bin/dash` both exec the command (the tree is `npm → node`, and
  SIGTERM to npm drains serve, exit 0). With a script shell that forks like Debian's dash (`npm → sh → node`), a SIGTERM
  to npm gave `{ code: null, signal: 'SIGTERM' }` and left serve running with ppid 1, never draining; the unchanged smoke
  test under that shell reproduced CI exactly: the same 4 FAILs, 39/43, then hung until killed.
- *Not verified:* that Ubuntu noble's `dash 0.5.12-6ubuntu5` (GitHub's runners) carries patch 0004 (Launchpad refused
  the fetch; every Debian version checked has it, and the CI symptom matches it exactly). Why the script then hung,
  inferred: the orphaned servers held its stdout/stderr pipes, so its event loop never emptied.
- The PR hypothesis was right about the shell but not that npm fails to forward: npm forwards, to the shell, which dies.

**Product impact and fix.** Under Docker or Kubernetes (SIGTERM to the main process; the official `node` images are
Debian) or systemd with `KillMode=process`, `npx @mainactordev/steward serve` loses graceful shutdown: serve never sees
the signal, so no drain, no `interrupted` records (OQ2); it is killed with the container or left as an orphan. systemd's
default `KillMode=control-group` and a terminal's Ctrl-C signal the whole group and are fine. Fix: docs. docs/serve.md
"Stopping" and the README say a supervisor runs the bin itself (`./node_modules/.bin/steward serve ./agents.ts`, `exec`
in a shell entrypoint, Docker `CMD` exec form), citing the Node.js Docker image's best-practices guide ("it causes exit
signals such as `SIGTERM` and `SIGINT` to be received by the Node.js process instead of npm swallowing them") and its
`--init` advice for PID 1. No stop-on-parent-death or stop-on-stdin-close was added: I found no precedent for servers.

**Smoke test.**
- Every server starts detached as the leader of its own process group.
- The npm legs run with `scripts/package-smoke-sh` as npm's script shell. It forks like Debian's dash, so a macOS run
  sees Linux's process tree.
- The npm legs are stopped as Ctrl-C or a cgroup stop does it: SIGTERM to the whole group. The server must print
  `steward serve: stopped`, and nothing may be left after 20 s; otherwise the group is SIGKILLed.
- Two legs run the bin itself and must drain and exit 0 on a SIGTERM to their own pid: `node_modules/.bin/steward serve
  agents.js`, and the README's production block run as the supervisor's argv.
- The script kills every group it started in `finally` and exits once the summary is written; an unref'd watchdog
  kills and exits at 12 minutes.
- `timeout-minutes`: 15 on `check.yml`'s `package` job and on `publish.yml`'s `build` and `smoke-minimum`; 10 on
  `publish`.

| commit | what |
|---|---|
| `db1946f3` | the smoke test: process groups, the forking script shell, the direct-bin leg, the safety net and watchdog |
| `4ba00f39` | docs/serve.md and the README: under a supervisor, run the bin itself; the README block run by the smoke test |
| `e499e8ea` | `timeout-minutes` |

**Tests.**
- Red first:
  - The unchanged smoke test under the forking shell hung, reproducing CI.
  - The README production check failed until the block existed.
  - The timeout test failed before the limits were added.
- Breaks:
  - g1, the old leader-only signal: 4 FAILs, and the script still exits.
  - g2, g1 without the safety net: it prints 44/48 and hangs (killed at 240 s). This is CI's hang, reproduced on macOS.
  - g4, the production leg through `npm exec`: `code null signal SIGTERM`.
  - The README production block as `npx`: `code null signal SIGTERM`.
  - `check.yml`'s timeout removed: the test goes red.
  - g3, g1 without the forking shell, survives on macOS. That is expected: only the forking shell lets a Mac run
    see the Linux failure.
- Related suites: `publish-workflow` 16/16, `package-manifest` 11/11, the Console's `workflows` 20/20.
- The package smoke test once at the end: **52/52 on Node 24.12.0 and 24.24.0**, in 17–18 s each, with no processes
  left behind.

## Implementation record — S6 (branch `wt/serve-s6`)

From `main` @ `b496eeed` (S7 merged). Owner: "go ahead" for S6, the last stage: the image, the docs, the release. The
PR body and evidence are in `research/20261226-steward-serve-premises/build-s6/` (breaks, the emulation scripts, the
fake `docker`, the base-image index documents).

### Done-when (§12f)

| Item | Where |
|---|---|
| `serve/Dockerfile`: Node 24.24 base pinned by digest, non-root, config at `/etc/steward/steward-serve.json`, data at `/data` | `41cfe04b`; `test/serve-image.test.ts` |
| `serve-image.yml` mirroring `console-image.yml`: pinned actions, amd64+arm64, `edge` + `sha-` on main, `X.Y.Z`/`X.Y` on `vX.Y.Z`, attestation, verify-by-digest smoke test (`/healthz`, one run against a mock provider) plus a `docker stop` drain | `16ff1d21`, `2742b34a`; `serve/smoke.sh` (`65f58576`, `ace555fa`); `test/serve-image-workflow.test.ts` |
| Docs: `docs/serve.md`, the README docs table row, CHANGELOG `[Unreleased]` first, ROADMAP item 1 → Built, the ACP row points at serve | `f304643d` |
| Release prep: SDK 0.17.0, Console 0.9.0 dated as 0.8.x was cut, compat and rollback notes, the owner's checklist | `2ea7d72b`, `2742b34a`; `test/release.test.ts` |

### Deviations and decisions (each for the project, with its reason)

- **Built JS, not `tsx`** (§12f named a `tsx` runtime, written before OQ3 put the SDK on npm; the S7 record left it to
  S6). The image runs the packed tarball's `dist/`, which is what npm users run. A production image then ships no
  runtime transpiler and no dev dependencies. Erasable TypeScript entries still load (Node 24 strips types outside
  `node_modules`). Full TypeScript needs the user's own image.
- **Dependencies from the lockfile.** `pnpm install --frozen-lockfile --prod --ignore-scripts` on the target platform
  (pnpm's Docker recipe; the Console image does the same), not `npm install <tarball>`, which would resolve at build
  time. No install script runs: better-sqlite3 13 has none and bundles its `linux-x64` and `linux-arm64` glibc
  binaries. A test fails if a future version adds a script or drops a binary.
- **tini as PID 1**, from Debian bookworm's package, citing docker-node's best practices, "Handling Kernel Signals"
  ("Node.js was not designed to run as PID 1 … You can also include Tini directly in your Dockerfile"). Kubernetes has
  no `--init`, and the image reaps the orphans of MCP stdio servers. No `-g`: serve drains first and closes its MCP
  children itself.
- **The bin runs directly** (`node /app/dist/bin/steward.js`). No npm, npx or shell sits between tini and serve, per
  the PR #83 finding.
- **User `node` (uid 1000)**, not the Console's uid 10001, citing docker-node's best practices, "Non-root User". It has
  a home, which stdio MCP servers started with `npx -y` need for their caches.
- **Base pinned by index digest on literal `FROM` lines.** The brief said "pinned by digest like the Console image",
  but the Console image pins only the tag (`node:${NODE_VERSION}-bookworm-slim`). serve's pin is stricter, and
  Dependabot (a new `/serve` docker entry) bumps the tag and digest together. Making the Console image the same is a
  follow-up, not done here.
- **The tag filter is `v[0-9]+.[0-9]+.[0-9]+`** (the plan said `vX.Y.Z`), the same as `publish.yml`, so a
  pre-release tag starts neither workflow.
- **The image builds from the tagged source**, not from npm, so the npm stage and the image don't wait on each other.
- **The smoke test goes beyond the plan:** a no-key refusal, the `/proc` process tree, a restart on the same volume, a
  drain that lets a run in flight finish, and a 1 s drain that leaves the run `interrupted` (OQ2).

### Bugs found

- `docs/console.md`, the Console's tag table: the `X.Y.Z` row read `` `0.8.1` `` for the release `console-v0.9.0`. It
  also said SDK tags "never publish an image", which stops being true with this stage. Both fixed in the release
  commit.
- `serve/smoke.sh` (mine, before CI): `docker logs | grep -q` under `pipefail` can fail at random (SIGPIPE),
  shellcheck SC2337. Fixed with here-strings. The Console's scripts were checked and are clean.
- `docs/serve.md` suggested "a Git-tag install (0.16.0 and earlier)" for serve, but no release before 0.17.0 has
  serve. Removed.

### Verification

- Docker can't pull here ("proxyconnect … lookup http.docker.internal … connection refused", tried once). The
  Dockerfile's commands were reproduced on macOS: the context per the dockerignore, `pnpm pack`, the tarball
  unpacked, the production install moved in, and the bin started as the image does.
  - The config served a run.
  - An entry under `app/agents/` imported the package by name.
  - SIGTERM drained a run in flight (3.0 s), and a 1 s drain left a run `interrupted`.
  - `serve/smoke.sh` ran through a fake `docker` (it runs that layout as host processes): SMOKE OK, and red for a
    drain of 0, a 1 s grace (137) and an npm PID 1.
- actionlint 1.7.12 and shellcheck 0.12.0 are clean (sha256 checked against the releases).
- Tests: `serve-image` 20, `serve-image-workflow` 21, `release` 8, the Console's `workflows` 21 and `dependabot` 2.
  All were red first. 50 breaks, all red (`breaks-s6.jsonl`).
- Final suites, once at the end: on Node 24.24.0, one at a time with `--maxWorkers=4`, after the host's load
  fell below 5:
  - The SDK suite: 130 files, 1,638 passed, 1 skipped, in 49 s. Its Postgres legs ran on a scratch PostgreSQL 17.7.
  - The Console server suite: 153 files, 1,455 passed, in 84 s (`STEWARD_TEST_PG_LOG` set).
  - console-web: typecheck and build both green.
  - The package smoke test on the packed `mainactordev-steward-0.17.0.tgz`: **52/52 on Node 24.24.0 and 24.12.0**.
  - The scratch cluster was stopped and its data directory deleted; no database was dropped.
- **An interruption:** the Mac rebooted at about 00:43 during this step, with the load average at 446–737. My
  processes at the time were an idle PostgreSQL and `sleep`. The load came from other sessions on the host: several
  parallel `xcodebuild` builds of an iOS workspace (`swift-frontend` at about 50% CPU each, `timeout 4800 xcodebuild …
  -scheme Dev`, an `xcodebuild test`), a Virtualization.framework VM and an iOS simulator, about 1,600 processes, with
  about 76 MB of memory free. After the reboot the builds started again, and the suites waited until the load was
  below 5.

### For CI (not provable here)

- The two-platform build, with arm64 under QEMU.
- tini's apt install.
- The real `/proc` tree.
- `docker stop` → exit 0 within the grace.
- better-sqlite3's bundled prebuild on glibc amd64 and arm64.
- The GHCR push, the attestation, and `verify` on the digest.
- The new package `ghcr.io/mainactordev/steward-serve` starts private: the owner makes it public once (checklist step
  4).

### Release

The owner's steps are in `docs/releasing.md`, "Cutting a release". In order:

0. Once: create the `serve-image` environment (required reviewers, tag rule `v*`), besides npm's one-time setup.
1. main's runs are green.
2. Tag `console-v0.9.0`.
3. Tag `v0.17.0` on the same commit.
4. Approve the `npm` deployment.
5. Approve the staged version on npmjs.com.
6. Close the bootstrap.
7. Approve the `serve-image` deployment (after step 5: it refuses until npm has 0.17.0).
8. Make the serve package public.
9. Check as a user.
10. Create the two GitHub Releases: the Console's with `--latest=false`, the SDK's with `--latest`.

The CHANGELOG's release date (2026-12-28) is the release PR's date. Change it if the merge lands later.

### S6 review: fixes (High 0, Medium 2, Low 3; all fixed on `wt/serve-s6`)

The review is `REVIEW-S6.md` (reviewer's scratch). Each fix was test-first with a break; the breaks are in
`research/…/build-s6/breaks-s6-review.jsonl` (27, all red in the end; one survived at first and the test was
tightened, below).

| id | fix | commit |
|---|---|---|
| M1 | No job that pushes or verifies an image restores the Actions cache: `cache-mode: none` on those jobs and `no-cache: true` builds, in `serve-image.yml` **and `console-image.yml`** (it had the same exposure and publishes Console 0.9.0) | `0a396af2` |
| M2 | `serve-image.yml`: push by digest, then smoke-test that digest on both platforms on native runners, then tag; a release's tags wait for the owner and for npm | `aea634fa` |
| L2 | An SPDX SBOM per platform in the image index (BuildKit, the scanner pinned by digest), checked on pull requests and on the digest | `c89c1ac0` |
| L1 | Every docker and node call in `serve/smoke.sh` has a deadline; an image that never exits fails step 1 in about 2 s | `924b75a9` |
| L3 | CHANGELOG: `[0.17.0]` Steward and `[0.9.0]` Console as two dated headings; the old SDK history labelled `[SDK X.Y.Z]` | `c1383d72` |

**M1: the design and its precedent.**
- **Precedent:** zizmor's `cache-poisoning` audit (the tool that named the Ultralytics pattern) puts "disable caching
  entirely by setting `cache-mode: none` … release workflows should not read from the GitHub Actions cache" first.
- **Enforcement:** GitHub's workflow syntax documents `cache-mode` (documented since 2026-09-10). It is enforced with
  scoped cache tokens, so a job set to `none` can neither restore nor save a cache.
- **Defence in depth:** the BuildKit `gha` cache inputs are removed and `no-cache: true` is set, so the protection
  holds even if the key were ignored.
- **The other options:**
  - A release-only cache scope would still be written by a job that runs project code.
  - Promoting main's verified digest only helps if main's build was itself cache-safe, which this change provides.
    But the tag run would then also need main's run to exist for the commit, which the path filters don't
    guarantee. So the tag run rebuilds from scratch, like `publish.yml`.
- **Kept:** only the pull request build keeps its cache. GitHub scopes a `pull_request` run's writes to its merge
  ref, and that job holds no write permission.
- **Cost:** main and tag builds are now cold.
- **Tooling gap:** actionlint 1.7.12 doesn't know `cache-mode` yet, so that one message is ignored. The PR's own run
  proves GitHub accepts the key (an unknown key would fail the whole file, PR build included).

**M2: the design and its precedent.**
- **Push by digest:** `publish` pushes by digest only (`outputs: type=image,push-by-digest=true,name-canonical=true,
  push=true`, docker/build-push-action's recipe) and attests that digest.
- **Native verify on both platforms:** `verify` is a matrix: `linux/amd64` on `ubuntu-latest` and `linux/arm64` on
  `ubuntu-24.04-arm`. GitHub's docs list it among the standard runners for public repositories, and
  `MainActorDev/steward` is public (checked with the API). Each pulls the digest, runs the same `serve/smoke.sh` (the
  drain and the interrupted run included), checks the SBOM and runs the SQLite probe.
- **Tagging after verify:** `tag-main` (main: `edge`, `sha-<commit>`) and `release` (`X.Y.Z`, `X.Y`) need both, and
  set tags with `docker buildx imagetools create` from the single index. buildx documents this as a carbon copy, and
  each tag is checked to resolve to the digest.
- **Human gate: yes, for releases only.** `release` runs in a new `serve-image` environment with required reviewers,
  as `publish.yml`'s `npm` environment does (GitHub's deployment protection rules). It also refuses to tag until
  `npm view @mainactordev/steward@X.Y.Z version` answers that version (failing closed). A rejected npm stage therefore
  never leaves a public image tag: the runbook rejects both, and the digest stays untagged.
- **No more wait for main's run:** tag runs no longer set `sha-<commit>`, so it never moves and the wait is gone.
- **`console-image.yml` keeps its order. Follow-up, not done:** its verify runs the Compose smoke test with
  PostgreSQL and Caddy. Splitting it into a native arm64 leg plus a gated tag job is not a small change, and Console
  0.9.0, the release with migration 0011, would be its first run.

**L2.** The SBOM uses Docker's documented SBOM attestation, not a second signing action. The index digest, which
GitHub's provenance signs, covers the attestation manifests too. `image-check.py` gains `--sbom` and
`--sbom-packages`; the Console's default is unchanged.

**L1.** A bug in the first test attempt: a synchronous spawn of a hung `smoke.sh` blocked vitest itself, because a
grandchild `sleep` held the spawn open. The final test runs the script under `timeout -k 5 25`, closes the fake
`docker`'s file descriptors and kills it afterwards. The first static check missed `checks() { node …` (break l1c
survived) and was tightened to match after `{`.

**L3.** The file never had compare link references, so none were added (a test pins that). Only the four old SDK
headings changed label (`[SDK 0.8.0]`, `[SDK 0.7.0]`, `[SDK 0.5.0]`, `[SDK 0.5.0-rc]`); their text is untouched.

**The image, built and run here** (`docker pull` works on this host now; load was about 2–5):
- **Build:** one native linux/arm64 build with a dedicated `docker-container` builder (the pinned BuildKit image),
  `--load`. It took about 2 minutes and the image is 383 MB.
- **`serve/smoke.sh` on that image: SMOKE OK in 15 s:**
  - the no-key refusal;
  - the real `/proc` tree (`pid1 1000 /usr/bin/tini -- node /app/dist/bin/steward.js serve --config …`, one child
    `node … ` as uid 1000);
  - a run against the mock model, and a stop with exit 0;
  - the run still there after a restart on the same volume;
  - a drain that waited 4 s for a run in flight, and a 1 s drain that left the run `interrupted`.
- **SBOM:** an OCI-layout build with the pinned SBOM scanner: `image-check.py layout --sbom-packages
  better-sqlite3,tini` → "linux/arm64: SBOM lists better-sqlite3, tini (397 packages)". The only error was the
  expected missing amd64 of a one-platform build.
- **Probe:** `arm64 node linux/arm64 sqlite-ok`.
- **Not run here:** amd64 under emulation.
- **Cleanup:** the image, the builder with its own cache (`docker buildx rm`) and the BuildKit image I pulled were
  removed. The shared build cache was untouched (2.616 GB reclaimable before and after). No containers or volumes
  are left.

**Tests after the fixes:** `serve-image` 22, `serve-image-workflow` 31, `release` 11, the Console's `workflows` 24
and `dependabot` 2. shellcheck 0.12.0 is clean. actionlint 1.7.12 is clean except for `cache-mode`, which it doesn't
know yet.

**Owner steps changed:**
- Create the `serve-image` environment (required reviewers, tag rule `v*`) once.
- On a release, approve it after the npm stage.
- If the npm stage is rejected, reject the image too.

**For CI:**
- GitHub accepts `cache-mode`.
- A push-by-digest multi-platform build with SBOM attestations.
- `imagetools create` keeps the digest.
- The arm64 runner's smoke test.
- The `serve-image` environment gate.
