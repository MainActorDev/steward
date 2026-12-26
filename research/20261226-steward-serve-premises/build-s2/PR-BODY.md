# feat: `steward serve` S2 — serve core and the native run API

Stage S2 of `plans/20261225T235403Z-steward-serve-plan.md` (§12b). `steward serve ./agents.ts` serves an entry file's
code and Console agents over HTTP.

## What it adds

- **`steward` bin + `defineServe`**: the entry file (code agents, Console agents with `fallback`, code tools, MCP
  servers, storage, hooks), checked at startup with one-line refusals (`steward serve: <CODE>: …`, exit 1).
- **Config** from `STEWARD_SERVE_*` / `STEWARD_CONSOLE_*` with ranges; one trusted-proxy parser feeding both Fastify's
  `trustProxy` and the per-address cap.
- **Auth**: `none` (loopback only), `static`, `console` (serve keys via `POST /v1/serve/authorize`, hashed cache,
  bounded stale-if-error, `SERVE_CONSOLE_AUTH` and `SERVE_CONSOLE_PROJECT_MISMATCH`). Per-caller visibility (`404`).
- **Hardened server** (D22): top-level `requestTimeout`, header deadline, connection caps per process and address,
  keep-alive, 30 s handler deadline outside the holding routes, 1 MiB bodies.
- **Run store** in SQLite and Postgres (schema 3 with migrations, lease, recovery, hourly retention, redaction,
  idempotency with attach/`422`, coalesced events). Unstored runs are never written.
- **Run API** (§6.2): agents, sessions (+ list), session runs, stateless runs (`wait` / `stream` / `background`), get,
  `wait`, events with `Last-Event-ID`, cancel, resume; holding rules (§6.2a); limits per caller and process; drain.
- **Restart/resume** (OQ2): queued runs restart, running runs become `interrupted`, `resumeOnRestart` only for agents
  whose tools are all `read` or `idempotent: true` (MCP never); unstored runs fail `SERVE_RESTARTED`.
- **Console**: telemetry (`caller.keyId` for serve keys, content skip for unstored runs, model events, usage and cost
  on the run), Console agents per run (version, model, tools, params), approvals per agent, MCP tools closed after the
  drain.
- **Models and params**: each run on its agent's model through the model router; Console params applied per run via
  a new additive SDK seam (`Provider.complete` `opts.params`, `LoopDeps.params`, `PARAMS_BY_KIND`, `checkParams`).
- **Contract**: `contracts/run-api/v1/` (21 recorded fixtures) and the static OpenAPI 3.1 document at
  `GET /v1/openapi.json`, checked against each other.
- **CI**: Postgres 17 in the SDK `check` job (pinned like the `console` job).
- **Docs**: `docs/serve.md` (full guide), README rows, CHANGELOG.

## SDK changes visible to consumers (all additive)

`fastify` moves to `dependencies`; `engines.node >=24.12`; `ToolDef.idempotent`; approvals `tools` predicate third
argument `ctx: { traceId }`; per-call model `params`; `acceptedParams` on the OpenAI-compatible, Anthropic and mock
providers; `router.acceptedParams(model)`; fixed: `AnthropicProvider` without `onDelta`.

## Evidence

- Tests first for every step; real servers on port 0 (fake Console over HTTP, stdio MCP fixture, local model endpoint,
  SQLite files, PostgreSQL 17).
- 194 deliberate-break runs recorded, every restore sha256-checked; all §12b breaks red except the S3 adapter's
  `max_hold` (see the Implementation record for the survivors and how each was closed).
- Full SDK suite, consumer strict type-check and the Console server type-check: numbers in the plan's Implementation
  record — S2.

## Deviations and bugs

Listed in the plan's "Implementation record — S2" (A-1…D-14, six bugs fixed, one unrelated flaky test noted).

## Rollout (§17)

Ships in the next SDK release. No Console change. Operators: set `STEWARD_CONSOLE_PROJECT` with a Console, put serve
behind a proxy with an idle timeout above the holds, and use Postgres for the run store in production.

## Independent code review (two rounds)

Nine findings (High 2, Medium 2, Low 5), each reproduced by the reviewer's probe, fixed test-first with breaks, one
commit each: H1 f811816, M1 32cd71d, H2 235d680, M2 87f1bde, L1 dce02dd, L2 4c82a35, L3 b7494e9, L4 aaac1f2,
L5 fcd8deb. Review-driven additions: retention settings plus a boot purge (84cbc78) and an optional session idle TTL
with `Storage.deleteSession` (b05e4b6). Record: `reviews/20261225T235403Z-steward-serve-plan-review.md`, "Code review";
full suite after the fixes: 111 files, 1336 passed, 1 skipped (Postgres legs on).

Found later by the S3 diff check and fixed here before the push (40e77148): two processes opening one fresh SQLite
store at once crashed the loser with `INTERNAL: SQLITE_BUSY`. Now schema and lease run in one `BEGIN IMMEDIATE`
transaction, and any remaining busy answer while opening is `SERVE_STORE_LEASED`. The test runs two real processes
released together, 40 times.
