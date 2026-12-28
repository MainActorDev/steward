## [Unreleased] (detached send, server-owned queue, steering, push-on-append; per-source chunk budget; stop as abort, non-streamed tool narration; per-model call timeout; final answer at the wall; wave 0 telemetry)

### [Unreleased]

### [0.17.0] — 2026-12-28 — Steward 0.17.0: `steward serve` and the SDK on npm (steward serve plan `plans/20261225T235403Z-steward-serve-plan.md`, stages S1–S4, S6, S7; image `ghcr.io/mainactordev/steward-serve:0.17.0`; released with Console 0.9.0, below)
`steward serve` runs your agents behind an HTTP run API and the OpenAI Responses API, with stored runs that survive a
restart, serve keys from the Console with per-key budgets and limits, MCP tools and a TypeScript client. The SDK is on
npm for the first time (`npm install @mainactordev/steward`, built JavaScript, Node 24.12 or newer) and serve ships as
an image (`ghcr.io/mainactordev/steward-serve`, with an SBOM per platform). **Compatibility:** serve keys need Console
0.9.0 (serve answers `503 SERVE_CONSOLE_INCOMPATIBLE` against 0.7.0–0.8.1; the static key works with any Console);
0.17.0's optional `caller` on events is kept as an attribute by Consoles 0.7.0–0.8.1. 0.16.0 and earlier stay on their
Git tags; serve is new in 0.17.0.

### Added — Steward 0.17.0: `steward serve` stage S6 (the image)
- **`ghcr.io/mainactordev/steward-serve`**, for linux/amd64 and linux/arm64, from the SDK's release tags (`X.Y.Z`,
  `X.Y`), `edge` from `main`, `sha-<commit>`; never `latest`; one build-provenance attestation per digest
  (`gh attestation verify oci://ghcr.io/mainactordev/steward-serve:<version> -R MainActorDev/steward`). It runs the
  package npm users get (the packed tarball's `dist/` on Node 24.24, the lockfile's production dependencies, no
  TypeScript loader), with tini as PID 1 running serve's bin directly (no npm, npx or shell between them, so
  `docker stop` reaches serve and it drains), as the non-root user `node`. It serves the JSON config at
  `/etc/steward/steward-serve.json`, keeps its data in `/data`, listens on `0.0.0.0:8787` and so refuses to start
  without a key or a Console. An entry file that needs only this package can be mounted under `/app/agents/`.
  `serve/Dockerfile`, base images pinned by digest (Dependabot watches them).
- `.github/workflows/serve-image.yml`, as the Console's: pull requests build both platforms and smoke-test amd64
  without pushing; `main` and `vX.Y.Z` tags publish (the tag must equal `package.json` and `STEWARD_VERSION`), then a
  verify job checks the pushed digest: its platforms and tags, the attestation, the smoke test, and each platform's
  start. The smoke test (`serve/smoke.sh`): no key → refused; the process tree (tini → node, uid 1000); a run against
  a mock model with the config and a volume; `docker stop` → exit 0 and `steward serve: stopped`, the run still there
  after a restart; a run in flight that the drain lets finish; a drain cut at 1 s that leaves the run `interrupted`.
- docs/serve.md "The image": run, configuration, volume, entry files, MCP servers, stopping (a stop grace above the
  30 s drain: Docker's default 10 s cuts it short).

### Changed — Steward 0.17.0: `steward serve` stage S6
- The image's release path (S6 review): `serve-image.yml` pushes by digest only, smoke-tests that digest on amd64 and
  on arm64 (each on its own runner), and only then sets tags; a release's `X.Y.Z` and `X.Y` wait for the owner in the
  `serve-image` environment and are refused until npm has the same version. No job that publishes reads the Actions
  cache (`cache-mode: none`, `no-cache` builds). Each platform has an SPDX SBOM in the image index. Every docker and
  node call in `serve/smoke.sh` has a deadline.
- README: the Git-tag install line for 0.16.0 and earlier is gone (npm from 0.17.0; the tags stay). docs/serve.md no
  longer suggests a Git-tag install for serve (no release before 0.17.0 has it).
- ROADMAP: `steward serve` moved to Built; the deferred ACP connection points at it.
- `console/deploy/image-check.py layout` takes `--marker` and `--what` (another image's build-platform file; the
  default is unchanged). tsconfig type-checks `serve/` (the smoke test's entry file).

### Added — Steward 0.17.0: `steward serve` stage S7 (the SDK on npm)
- The SDK is publish-ready for npm as built JavaScript with type declarations: `npm install @mainactordev/steward`
  (from 0.17.0), Node 24.12 or newer, no `tsx` or bundler. `pnpm pack` builds `dist/` (`tsc`, with
  declaration and source maps; `src/` and the bins' sources ship too, so every map resolves) and the tarball's `exports`, `main`, `types` and
  `bin` point there (`publishConfig`); the repo, its tests and the Console keep using the source.
- Every subpath ships built: `.`, `telemetry/events`, `telemetry/codes`, `telemetry/hooks`, `telemetry/pricing`,
  `telemetry/otel-names`, `console/redact`, `console/eval-contract`, `net/address-guard`, `serve/client`, plus
  `./package.json`. Bins: `steward` (serve), `steward-eval`, `steward-prices`; `steward-mcp` stays a repo tool (it
  serves the demo corpus).
- The package is ESM: a new project runs `npm init -y` then `npm pkg set type=module` (npm 11's `npm init -y` writes
  `"type": "commonjs"`), as the README's quickstarts show; the smoke test runs those quickstarts verbatim.
- `npx @mainactordev/steward serve ./agents.ts` runs on plain Node (always through the scoped name: an unrelated
  package is called `steward` on npm): a JavaScript entry, or TypeScript Node can strip;
  full TypeScript (enums, namespaces, parameter properties) under `NODE_OPTIONS='--import tsx'`.
- Under a supervisor (Docker, Kubernetes, systemd with `KillMode=process`) run the bin itself,
  `./node_modules/.bin/steward serve ./agents.ts`, not `npx` or an npm script: on Debian and Ubuntu npm's `sh -c`
  stays between npm and serve, and a SIGTERM to npm never reaches serve, which then stops without draining
  (docs/serve.md, "Stopping"; the README shows the command, and the smoke test checks it drains and exits 0).
- Releases are staged on npm from a `vX.Y.Z` tag by `.github/workflows/publish.yml` and go live when a maintainer
  approves them with 2FA (`npm stage publish`, provenance). The build and the smoke tests (Node 24.24.0 and 24.12.0)
  run in jobs without the publish credential; the `publish` job (environment `npm`, the only one with `id-token:
  write`) downloads the tarball, checks its sha256 and stages it, running no project code. Auth is npm trusted
  publishing (OIDC); the first publish uses a stage-only token only when the `npm` environment's `NPM_BOOTSTRAP` is
  `true`, and the run prints which path it took. The owner's runbook: `docs/releasing.md`. Every pull request packs the SDK and runs that smoke test (`scripts/package-smoke.ts`: a
  throwaway consumer installs the tarball; every subpath imported, a strict TypeScript consumer type-checked against
  the built declarations, `steward serve` from the published bin answering a run, the README's quickstarts) on Node
  24.12.0 and 24.24.0. pnpm is pinned by `packageManager: pnpm@10.34.10`.

### Changed — Steward 0.17.0: `steward serve` stage S7
- `@types/better-sqlite3` is a runtime dependency (was dev): the published declarations use its types, so a strict
  consumer needs it.
- The package finds its own files (`engines.node` for the bin's Node gate, the vendored swift grammar) from its package
  root instead of a fixed relative path, so they resolve from the source and from the built `dist/`.

### Added — Steward 0.17.0: `steward serve` stage S4 (budgets and per-key limits; needs Console 0.9.0 for serve keys)
- Budget admission (plan D16): a new run (native create, OpenAI `POST /v1/responses`, resume) answers
  `429 BUDGET_EXCEEDED` with `Retry-After` while the caller's serve key is at its hard monthly limit (until its
  `refusedUntil`) or the project is (until its period end). The project state is the newer of the authorize answer's
  block and the exporter's budget guard, which serve now turns on when it exports to a Console (model calls inside
  running runs are denied at the project's hard limit). A key guard denies model calls of runs whose key is at its hard
  limit; while a key has live runs serve re-authorizes it before a model call at most once per 60 s (shared by its
  runs), so a long run stops soon after its key crosses the limit. A key revoked while its runs are live stops them:
  the refresh finds it inactive and each run ends `failed` with `KEY_REVOKED` at its next model call (new `DenyCode`
  kept at `beforeModelCall`, loop cause and `stopReason` `key-revoked`).
- Local accounting (S4 review: up to ~55 s of overspend between a key crossing its hard limit and the next re-check):
  serve adds the priced cost of each finished model call to a per-key (and project) counter since the Console's last
  answer; at answer spend + local spend ≥ the hard limit the next model call is denied `BUDGET_EXCEEDED` and new runs
  are refused `429` with `Retry-After` to the period end, without waiting for the authorize TTL. A newer answer resets
  the counter. Unpriced calls can't be counted. A project's last known `hard` state now keeps refusing admission until
  a newer answer (before, a request with no budget information was admitted).
- New subpath `@mainactordev/steward/telemetry/codes` (types only, no imports): `DenyCode`, `ProviderErrorCode`,
  `KnownLoopErrorCode` and their union `TypedSpanCode` (also on the package root). `DenyCode`, `LoopErrorCode` and
  `ProviderError.code` are defined from it, unchanged. The Console web type-checks its error-code meanings against it.
- A serve key's Console `limits` (`runsPerMinute`, `concurrentRuns`) replace serve's per-caller defaults for that key;
  when the JSON config entry sets the per-caller limit, the stricter applies.

### Changed — Steward 0.17.0: `steward serve` stage S4
- **Serve keys fail closed without Console 0.9.0:** an authorize answer without readable `keyBudget` and `limits`
  (Consoles 0.7.0–0.8.1) answers `503 SERVE_CONSOLE_INCOMPATIBLE` ("serve keys need Console 0.9.0 or newer"), is never
  cached, and turns `/readyz` not ready (logged once a minute). Owner ruling: a key never runs without its budget. The
  static key and `none` are unchanged.

### Added — Steward 0.17.0: `steward serve` stage S3 (OpenAI Responses adapter, JSON config entry, TS client)
- The OpenAI Responses API on the same agents (an agent's name is the `model`): `GET /v1/models`, `POST /v1/responses`
  (plain, held to `STEWARD_SERVE_HOLD_MAX_S`; `stream: true` with `sequence_number`; `background: true`),
  `GET /v1/responses/{id}` (`?stream=true&starting_after=N` for `background` + `stream` responses),
  `POST /v1/responses/{id}/cancel`, `previous_response_id` (owner-checked; an older one forks), conversations as serve
  sessions (`POST /v1/conversations`, `GET`/`POST /v1/conversations/{id}` with OpenAI's `metadata` limits,
  `DELETE /v1/conversations/{id}`, items list, create and read one), `DELETE /v1/responses/{id}`,
  `GET /v1/models/{model}`, `store: false`, `input_image` data URLs (only for a model marked `image: true`; `detail`
  `low`/`high` sent to OpenAI-compatible models). Other OpenAI routes answer `501 unsupported_endpoint`, a wrong method
  `405` with `Allow`. The agent owns its prompt, tools and
  sampling: `instructions`, `temperature`, `top_p`, `max_output_tokens` only when the agent opts in (`callerParams`);
  out-of-range values answer OpenAI's range codes; the Response echoes what reached the model; caller `tools`,
  `reasoning`, `text.verbosity` and non-text formats refused (`unsupported_parameter`), unknown fields
  `unknown_parameter`. A cancel keeps the output so far, like the hold cut. The hold cut answers `incomplete`
  with `reason: null`, the output so far and `steward.stopReason: 'max_hold'`. OpenAI-shaped errors with fixed
  messages; limits shared with the native API.
- `steward serve --config steward-serve.json` / `STEWARD_SERVE_CONFIG`: the JSON config entry (strict, `version: 1`):
  Console aliases and code-free agents, the model router's registry inline or by path, stdio and HTTP MCP servers, MCP
  tool options, limits, storage; `${env:NAME}` only inside string values. `STEWARD_SERVE_CONFIG` was refused in S2.
- `params` on code agents (entry file and JSON config), checked at startup against the agent's model: an unknown key or
  a bad value refuses startup.
- `@mainactordev/steward/serve/client`: a typed client of the native run API (erasable TS, `fetch` + an event-stream
  reader, no other imports; `ServeApiError`; Idempotency-Key and Last-Event-ID per call).
- Contract: `contracts/run-api/v1/openai/` (26 exchanges of the official `openai` client), strictly checked in vitest
  and, in the new CI job `openai-python-fixtures`, by the Python client's own models (`openai==3.76.1`).
- Run store schema 9 (add-only): `previous_response_id`, `resumable_stream` and `applied_json` on runs, `metadata_json`
  on the sessions index.
- SDK (additive, optional): `Provider.image` / `Provider.imageDetail`, `ImagePart.detail`,
  `ModelRouter.readsImages(model)` / `readsImageDetail(model)` / `readersCoolingMs(model)`, `ProviderCoolingError`. A
  picture call runs only on image readers out of cooldown, never on a blind member. When every reader is cooling it
  fails at once with the time left; serve answers `503 image_models_unavailable` / `MODEL_UNAVAILABLE` with
  `Retry-After`.
- Conversation items creates take a token from the caller's run-rate bucket.
- Native run API: `409 RUN_ANSWER_UNAVAILABLE` for an `Idempotency-Key` replay of an unstored run whose answer is gone
  (after a restart).

### Changed — Steward 0.17.0: `steward serve` stage S3
- Dev only: the official `openai` JS client (`^7.82.1`) as a devDependency (the adapter's tests and contract); the
  Python `openai` package runs in one CI job's own virtualenv, in no package.

### Added — Steward 0.17.0: `steward serve` stage S2 (serve core and the native run API)
- `steward serve ./agents.ts` (the new `steward` bin; `defineServe` types the entry file): serves the entry's code and
  Console agents over HTTP. Sessions; runs that `wait` (`202` + `Location` past 55 s for stored runs), `stream` (SSE,
  rejoin with `Last-Event-ID`) or run in the `background`; cancel; resume of interrupted runs; `GET /v1/agents`,
  `GET /v1/sessions` (per caller, cursor pages); `GET /v1/openapi.json` (static, no auth). Guide: `docs/serve.md`;
  contract: `contracts/run-api/v1/` (fixtures checked byte for byte and against the OpenAPI document).
- Auth `none` (loopback only), `static` (`STEWARD_SERVE_KEY`), `console` (Console serve keys via
  `POST /v1/serve/authorize`, cached by hash, stale-if-error bounded); each caller sees only its own sessions and runs.
- A run store in SQLite or Postgres (`STEWARD_SERVE_STORAGE` / the entry's `storage`): runs, coalesced events,
  idempotency keys (attach on retry, `422` on another body), retention (events 24 h after the end, runs 30 days),
  redaction of stored text, a lease (one process per store). Unstored runs (`store: false`) are never written.
- Hardened HTTP server: request and header deadlines, connection caps per process and per address, trusted-proxy list,
  per-caller and per-process run, waiter and stream limits, a 30 s handler deadline outside the holding routes, and a
  drain on SIGTERM (stored runs `interrupted`, never `cancelled`); restart requeues queued runs and resumes
  `resumeOnRestart` agents whose tools are all safe to repeat.
- Console: telemetry with `caller.keyId` for serve keys, model events, usage and cost on the run; Console agents per run;
  approvals per agent; MCP servers from `mcpServers`, closed after the drain.
- Retention settings (review-driven): `STEWARD_SERVE_RETENTION_RUNS_DAYS` (30), `STEWARD_SERVE_RETENTION_EVENTS_HOURS`
  (24), `STEWARD_SERVE_RETENTION_IDEMPOTENCY_HOURS` (24), purged at startup and hourly; an optional session idle TTL,
  `STEWARD_SERVE_SESSION_TTL_DAYS` (off by default: sessions are kept), never deleting a session with an open run.
- `Storage.deleteSession(id)` (optional capability, SQLite and Postgres): deletes a session, its child sessions and
  their messages and partial-turn stash in one transaction; notes and artifacts stay.

### Changed — Steward 0.17.0: `steward serve` stage S2
- `fastify` (`^5.12.10`) moved from `devDependencies` to `dependencies`: `steward serve` runs on it. Apps that already
  used the SDK's Fastify transports had to install it themselves; it now comes with the SDK.
- `package.json` now declares `engines.node: ">=24.12"` (the SDK already needed Node 24.12 or newer for type
  stripping). Consumers whose package manager enforces engines (pnpm or npm with `engine-strict`) are refused on an
  older Node at install time; others get a warning. The new `steward` bin refuses an unsupported Node at startup with
  one line (`SERVE_NODE_UNSUPPORTED`).
- Approvals: the `approvals.tools` predicate gets a third argument, `ctx: { traceId }` (the run making the call; runs
  it starts share it), so a host serving several agents applies each agent's own list. Additive: two-argument
  predicates work as before. New exported type `ApprovalToolContext`.
- Per-call model params (new, additive): `Provider.complete`'s options take an optional `params` (provider-neutral
  names: `temperature`, `top_p`, `top_k`, `max_tokens`, `presence_penalty`, `frequency_penalty`, `seed`, `stop`), and
  `runLoop` sends `LoopDeps.params` on every model call. The OpenAI-compatible and Anthropic adapters map the keys they
  accept (`PARAMS_BY_KIND`) into the request, dropping unknown keys and invalid values; per-call params override the
  OpenAI adapter's constructor `temperature` and the Anthropic adapter's `maxTokens`. The model router passes them to
  the member serving the call; `router.acceptedParams(model)` is what every member of that chain accepts.
  `MockProvider.paramsSeen` records them. A provider written without `params` still satisfies `Provider`. New exports:
  `checkParams`, `intersectSpecs`, `PARAMS_BY_KIND`, types `ModelParams`, `ParamSpec`, `ParamSpecs`, `ParamsCheck`.
  This is how a Console agent version's `params` reach the model (`runLoop(…, { params: snap.config.params })`);
  before it, the SDK had no way to apply them per run.
- `OpenAICompatProvider`, `AnthropicProvider` and `MockProvider` expose `acceptedParams` (their `PARAMS_BY_KIND`
  list). `steward serve` routes each run to its agent's `model` through a model router, refuses at startup an agent
  model the provider can't serve (`SERVE_ENTRY_INVALID`), keeps a Console agent's last good version when a new one names
  an unservable model, and applies a Console version's `params` (unknown keys and invalid values logged once per agent
  and dropped). Before, every serve run used the provider's default model and Console params were ignored.
- Fixed: `AnthropicProvider` called without `onDelta` asked for a JSON reply but parsed it as a stream, so it failed
  with "streamed no content"; it now always asks for the stream it parses (`runLoop` always passed `onDelta`, so runs
  were not affected).
- `ToolDef.idempotent?: boolean` (new, optional): a call can safely run twice with the same args. `steward serve`
  auto-resumes a run cut by a restart (`resumeOnRestart`) only when every tool of the agent is `read` or marked
  `idempotent: true`, and refuses `resumeOnRestart` at startup otherwise; MCP tools never qualify.

### Added — Steward 0.17.0: `steward serve` stage S1 (MCP tools, shared address guard, approval callbacks, content skip, caller)
- `mcpTools(servers, opts)`: MCP servers over stdio or streamable HTTP as `<server>__<tool>` tools. The tool list and
  each tool's hash are fixed at startup (`list_changed` is logged and ignored); a stdio child gets exactly `PATH` plus
  the listed env keys; HTTP requests are pinned to an address the guard checked on every hop, follow same-origin
  redirects only, and never reach link-local or metadata addresses. Per-call timeout tied to the run's deadline and
  signal, `isError` as a tool error, a 64 KiB result cut, reconnect with backoff (`TOOL_UNAVAILABLE` meanwhile; the
  backoff starts over only after `reconnect.healthyMs` of a live connection). A stateful HTTP server that ends the
  session (`404` with our session id) gets a new session (`mcp.session_lost`), with the tool hashes rechecked; a call
  waiting for it still obeys the run's Stop and its own timeout. `extraCa` adds CA certificates to what Node trusts by
  default (bundled roots, `NODE_EXTRA_CA_CERTS`, the OS store with `--use-system-ca`). `close()` also ends a reconnect
  in flight. Startup refusals: `SERVE_TOOL_NAME`, `SERVE_TOOL_COLLISION`, `SERVE_CONFIG_INVALID`, `SERVE_MCP_CONNECT`;
  the first server to fail refuses startup at once, so the one named is the first to fail in time. Log events:
  `mcp.connected` (always a server's first), `mcp.down`, `mcp.reconnect_failed`, `mcp.reconnected`, `mcp.healthy`,
  `mcp.session_lost`, `mcp.tool_changed`, `mcp.list_changed_ignored`.
- `ToolError(code, message)`: a tool's failure keeps its code on the `tool.end` span (`TOOL_UNAVAILABLE`,
  `TOOL_TIMEOUT`, …) instead of `TOOL_THREW`. The code must match `TOOL_ERROR_CODE_RE` (`^[A-Z][A-Z0-9_]{0,127}$`), or
  the constructor throws. `ToolRegistry` names may now use capitals and start with a digit.
- `@mainactordev/steward/net/address-guard`: the webhook address guard moves from the Console into the SDK, shared by
  the Console's webhook sender (which re-imports it) and the MCP client.
- Approvals: `onWait(info)` / `onSettle(info)` callbacks (ids, tool, `expiresAt`, outcome; never the args). A throwing
  callback is logged once and never reaches the run.
- Content capture: `content.skip(ctx)`, asked once per run and pinned for the whole run; `true` (or a throw, or a
  non-boolean answer) sends none of that run's content.
- Events: optional `caller: { keyId }` (schema v1, additive), stamped by `trace: { caller }` on every event of the run
  and of the runs it spawns; a malformed one is dropped, counted (`stats().invalidCallers`) and logged once with its
  reason. `createTelemetry` gains an optional `log`. New fixture `contracts/events/v1/caller`.

### Fixed — Steward 0.17.0
- `agent.spawn` children now carry their parent run's `caller` (the fan-out built the child trace field by field).

### Removed — Steward 0.17.0
- `src/acp/` (an Agent Client Protocol agent, `createAcpAgent` and a stdio transport), its test and the vendored ACP
  schema. It was never in the package exports or a `bin`, no consumer used it, and against the current ACP spec a
  client's `session/cancel` notification was ignored (the turn ran to the end and answered `end_turn`) and
  `session/load` replayed nothing. No change to the package's surface. ROADMAP lists an editor connection as deferred,
  to be built on `steward serve`.

### [0.9.0] — 2026-12-28 — Steward Console 0.9.0: serve callers — spend, budgets and limits per serve key (steward serve plan `plans/20261225T235403Z-steward-serve-plan.md` §12d–§12e; migration 0011; image `ghcr.io/mainactordev/steward-console:0.9.0`; rollback image 0.8.1; released with Steward 0.17.0, above)
The serve caller screens and the reads behind them, and the authorize answer's `keyBudget` and `limits` for
`steward serve`. **Upgrade and rollback:** migration 0011 runs at start, after a pre-migration dump. To roll back,
stop the Console, run `migrate --down-to 0010` with the 0.9.0 image, then start the 0.8.1 image; 0.8.1 refuses a
database that still holds 0011 (`DB_NEWER_THAN_CODE`). The per-key limits, alerts and attributions are lost; runs,
usage and keys stay (`docs/console.md`, "From 0.8.1 to 0.9.0").

### Added — Console 0.9.0 web (steward serve S5: the serve caller screens, plan §12e, screen contract §22)
- Project keys: a serve key's limits summary under its label, its budget state in the Status cell ("Over soft limit",
  "Hard limit reached" + "runs refused until {date}") and "Spend this month: $…" as that cell's last line; the
  health column truncates with its full text as the title; a line under the table explains the spend.
- **Edit limits** dialog (admins): monthly soft/hard limits and rates, the server's `400 VALIDATION` `fields` shown
  under each field, `409 KEY_REVOKED` (revoked meanwhile: Close only), read-only while saving.
- Runs: the caller as a line under the agent (cut in the middle when long), a **Caller** filter (`?serveKey=`, running
  runs included; a malformed value is dropped with a notice, an unknown key reads "Unknown key …"). Run page:
  "Caller: …". Usage: **By caller** (runs and cost per serve key, then "No caller").
- Audit log: "Changed a key's limits" with the changed fields from → to.
- Keys table: each row's actions are named with the key ("Edit limits for {label}", "Revoke {label}").
- SDK types for the web: `ServeRateCode`, `ServeBusyCode` in `@mainactordev/steward/telemetry/codes` (the codes
  `steward serve` answers `429` with; the Edit limits hints are typed against them).

### Changed — Console 0.9.0 web
- The runs and keys tables stay within their 1280 px wrap (D33, extended by the owner for S5): the caller and the
  month spend are second lines in existing cells, not new columns. Phase 7's "Fallback config" version wraps one word
  per line in the runs table, which pushed the unfiltered list past its wrap before; the agent name keeps its 100 px
  (names as long as `refund-agent` show whole at 1280 and 375).

### Added — Console 0.9.0 server
- Migration `0011_serve_callers` (with its down file): the serve key of each run (`spans.serve_key_id`) and usage row
  (`usage.serve_key_id`, a partial index with `INCLUDE (cost_usd, budgeted)` so the per-key spend read is index-only),
  a serve key's monthly soft/hard budget and runs-per-minute / concurrent-runs limits on `project_keys` (one CHECK on
  server-made shapes), `serve_key_alerts` and `webhook_deliveries.serve_key_id`. `migrate --down-to 0010` lists the
  serve keys whose limits it drops before it runs (log, CLI line, the one `migrated_down` audit row).
- Ingest stores an event's `caller.keyId` as the run's and usage row's serve key only when it names a serve key of the
  same project (revoked ones too); anything else stays in the span's attributes only.
- `POST /v1/serve/authorize`: an active answer carries `keyBudget` (the key's month block, the project block's split,
  `refusedUntil` while hard; a $0 hard limit is hard at any spend) and `limits` (contract v1, additive; new example
  `activeAtKeyHardLimit`). A failed read is `503 DB_UNAVAILABLE`, never an active answer without them.
- `PATCH /api/projects/:id/keys/:keyId` (admin): a serve key's budget and limits; `400 VALIDATION` with `fields`
  before any SQL, `409 KEY_REVOKED`, one `key_limits_updated` audit row with from → to. Every key answer carries the
  limits, `budgetState`, `refusedUntil` and the key's month spend.
- Per-key spend alerts: one per key per threshold per budget month, a `budget.threshold_crossed` message with
  `serveKeyId` when the budget webhook is on; the deliveries list carries `serveKeyId`.
- Reads: `serveKey` on every run row, `GET …/runs?serveKey=`, `GET …/usage?by=serve_key` (the Usage page's range, a
  "no caller" row, rows add up to the totals).
- `console/deploy/compat-081.sh` and its `check.yml` step: the 0.9.0 → 0.8.1 rollback.

### Fixed — Console 0.9.0
- `console-image.yml`: the jobs that push and verify the image no longer restore the GitHub Actions cache
  (`cache-mode: none`, `no-cache` builds; S6 review M1): a cache any job on `main` can write could otherwise reach a
  pushed, attested release image.
- Audit log order (since 0.1.0): `GET /api/audit` sorted by the row id as text, so once the log passed id 99 the
  newest rows (`100`, `101`, …) sorted below `99` and could fall off the first page, and older rows (id `9`) showed
  between newer ones. It now sorts newest first by number. Alias move history had the same text sort for moves that
  share a time (paging repeated some moves and skipped others); fixed the same way.
- The runs list's caller filter (`?serveKey=`) also narrows the "Running now" group and its count; before, a key's
  filtered list showed every key's running runs.
- A span's serve key is never cleared or replaced by a later event of the same span (review S4 L2): an end event
  without `caller`, or naming another valid key, keeps the first validated key, and a model call's usage row takes its
  span's key, so a run never drops out of `?serveKey=`, "By caller" or its key's spend.
- Money limits with more than 6 decimals are refused, never rounded (review S4 L1): a serve key's limits answer
  `400 VALIDATION` with `fields: { budgetHardUsd: 'max_6_decimals' }` (a new rule), the project budget edit `400
  BUDGET_INVALID` naming the field. Before, `1e-7` was stored as `$0` (a key's "refuse every run"; a project's hard
  limit at 0) and `0.1234567` rounded up. **Behaviour change** for `PATCH /api/projects/:id/budget`, which rounded.
- `test/approvals-waiters.test.ts`: the "201st poll" and expiry cases no longer race background queries or the clock
  (a CI flake).
- Errors page and span detail: every error code the SDK puts on a span now has a plain meaning. New: `KEY_REVOKED`
  (steward serve: the run's serve key was revoked while it ran), `ABORTED`, `APPROVAL_TOO_LATE`, `MCP_PENDING`,
  `TOOL_TIMEOUT`, `TOOL_UNAVAILABLE`, `WORKFLOW_FAILED`, `WORKFLOW_ERROR`; `BUDGET_EXCEEDED` now also names the project's
  and the serve key's monthly hard limits. The meanings table `satisfies Record<TypedSpanCode, string>` (the SDK's typed
  span codes, re-exported type-only by the server's `read-schemas`), so the web's type check fails on a typed code
  without a meaning; `errorCodes.test.ts` lists the untyped ones (the SDK's own `ToolError` codes, `TOOL_UNKNOWN`,
  `TOOL_ARGS_INVALID`, `LOOP_FAILED`, `WORKFLOW_*`, `ABANDONED`).

### [0.8.1] — 2026-12-25 — Steward Console 0.8.1: a huge spend no longer turns off the hard budget stop (no migration; image `ghcr.io/mainactordev/steward-console:0.8.1`; the SDK stays 0.16.0)

### Fixed — Console 0.8.1
- `POST /v1/events` accepts any finite `cost.usd ≥ 0`, so two `Number.MAX_VALUE` costs summed to a 309-digit `numeric`
  that every USD read turned into `Infinity`, written by JSON as `null`. The budget block went out with
  `spentUsd: null`; the SDK's budget guard refuses an unreadable block, so it allowed every model call of a project
  over its hard limit, and the usage, runs, sessions and trace reads showed those calls as unpriced. Reachable since
  Console 0.6.0 with the project's own ingest key (found in the phase-9 plan review).
- Every USD amount the Console sends (budget blocks, `/api` reads, webhook alert payloads) is now at most `USD_MAX`,
  999,999,999.999999: 15 significant digits, the most an IEEE 754 double carries exactly at the API's 6 decimals.
  Budget states still compare the exact stored `numeric`, so a larger spend reads `hard`. The test runs the real SDK
  guard against the Console: the call is denied with `BUDGET_EXCEEDED` (allowed on 0.8.0).

### [0.8.0] — 2026-12-25 — Steward Console 0.8.0 and Steward 0.16.0: the budget box on a denied model call (FOLLOW-UPS "the budget box from the sketch"; no migration; image `ghcr.io/mainactordev/steward-console:0.8.0`)
When the budget guard stops a model call, the SDK now sends the budget it decided on, and the Console's trace page
shows it in the sketch's "Denied by steward.budget" box. Apps on older SDKs keep today's callout. Upgrading needs no
migration; rolling back to 0.7.0 is an image change only. Also: the jobs runner's shutdown fix, the Console web app on
vue-router 5, and a README rewritten for the SDK and the Console.

### Fixed — Steward 0.16.0
- The SDK source type-checks under a consumer's `strict` tsconfig without `noUncheckedIndexedAccess`
  (`src/sources/tree-sitter.ts` assigned `undefined` to a symbol kind typed without it).

### Changed — dependencies and docs
- The Console web app moves to vue-router 5.7.6 (no code change: the app uses no API 5 removed), and ten minor and
  patch updates land across the workspace (MCP SDK 1.32.3, Fastify 5.12.10, ws, Vue 3.5.48, Vite 8.4.5 and others).
- The README is rewritten for the SDK and the Console, with a new overview figure (light and dark,
  `docs/assets/steward-overview*.svg`, from `steward-overview.gen.py`), which `docs/architecture.html` now shows.

### Added — Steward 0.16.0: the budget guard's deny carries the budget it decided on (FOLLOW-UPS "the budget box from the sketch"; plan `plans/20261221T152000Z-butler-console-v1-phase-5-plan.md` D22/D24)
- A `BUDGET_EXCEEDED` deny may return `budget` (`BudgetDenyNote`: `state: 'hard'`, `spentUsd`, `softUsd`, `hardUsd`,
  `periodEnd`). The decision note keeps a copy of those five fields when the kept code is `BUDGET_EXCEEDED` and they are
  well-formed (finite USD ≥ 0, limits a number or `null`, an ISO `periodEnd` of at most 64 characters); anything else
  is left out and the deny stands. `budgetDenyNote()` is that check, on the index and the
  `@mainactordev/steward/telemetry/events` subpath.
- The Console budget guard (`consoleExporter({ budget: true })`) fills it from its last known budget block at the
  moment of the deny: a newer ack updates it, a failed check (fail open) keeps it, and with no block there is no deny.
- Additive: the event schema stays `v: 1`; `contracts/events/v1/denied.jsonl` gains the note on its budget run. Every
  Console since 0.3.0 stores it as sent.

### Added — Console 0.8.0 web: the budget box on a denied model call (sketch B1 `budgets.js:160-165`, contract §18.9)
- A model call the budget guard denied opens with the sketch's box: "Denied by `steward.budget`" /
  `decision deny · code BUDGET_EXCEEDED · state hard · spent $60.02 of $60.00 hard` (money through the Console's `usd`
  formatter), from the span's first deny note when it carries SDK 0.16.0's `budget`. It replaces the released denied
  callout on that span only. Spans from older SDKs, other denials and a note the box can't draw keep the code and
  "Denied by steward.budget: <reason>". No server change and no migration: the server already serves the note as sent
  (a read test pins it).

### Fixed — Console
- Stopping the jobs runner while a tick was still reading `job_runs` returned before that tick started its job, so the
  job's row was written after `stop()` (after a graceful shutdown, or into the next test's emptied table). `stop()` now
  waits for an in-flight tick, and no tick starts after it.

### [0.7.0] — 2026-12-25 — Steward Console 0.7.0: Reach — OpenTelemetry ingest, model prices, serve keys and the budget split (plan `plans/20261224T143000Z-butler-console-v1-phase-9-plan.md`, stages 9.2–9.4; migration 0010; image `ghcr.io/mainactordev/steward-console:0.7.0`)
Apps not built on Steward send OpenTelemetry traces to `/otlp/v1/traces`; each trace is a run, and GenAI model calls are
priced from the Console's own price table (edited by admins or imported from a LiteLLM file). Budgets split: soft alerts
count all spend, the hard limit stops only Steward apps' spend, and the budget card shows both. Serve keys and
`POST /v1/serve/authorize` let a project's `steward serve` check its callers. Large projects are deleted in the
background. Pairs with Steward 0.15.0. Rollback to 0.6.0 without a restore: `migrate --down-to 0009`.

### Added — Console 0.7.0 web (stage 9.4): the Reach screens (plan `plans/20261224T143000Z-butler-console-v1-phase-9-plan.md` §13c, contract `sketches/console/screen-contract.md` §21)
- **Project page "Send traces with OpenTelemetry"** on every project: the setup block until the first span; then spans
  today against the limit, rejected spans by reason ("invalid", "project mismatch", the project's or the install-wide
  limit), spans and cost waiting for their root, and callouts (Steward's own exporter seen, a limit reached, Steward apps
  stopped at the hard limit while OpenTelemetry apps keep running).
- **Serve keys** in the key dialog (scope serve; shown once without an exporter snippet) and the keys list ("Last used").
- **OpenTelemetry runs** on the runs list (`service.name`, an OTLP tag, "—" for a cost with an unpriced call) and the trace
  page (source and span count, what OTLP cannot show, the count past 5,000 spans, the span's stored attributes and what
  was dropped, "Add a price for {model}").
- **Error groups by source**; a failed OpenTelemetry span is a group of kind `span` with its `error.type`.
- **Budget card with two meters** when the month has OpenTelemetry spend: all spend (soft limit, alerts) and stoppable
  spend of Steward apps (hard limit).
- **Admin → Model prices**: the price table, add / edit / delete, LiteLLM import with a preview, and "Unpriced models
  (30 days)".
- **System**: OpenTelemetry ingest (KPIs, the decode pool, per project, the root sweep's last pass) and project deletes in
  progress; serve keys in the key list. **Audit log** words for prices, imports, project deletes and serve keys.

### Added — Console 0.7.0 server (stage 9.4): the reads the screens need
- `GET /api/model-prices/unpriced` (OpenTelemetry model calls of the last 30 days with no price; top 100 by calls).
- Run rows: `source`, `serviceName`, `unpricedModel`; the trace: `spanTotal`; OpenTelemetry spans: `otlp` loss counts
  (`nestedTooDeep` stored per span from now on); error groups: `source`.
- Project OTLP block: rejected spans as `invalid` / `mismatch`, `caps.spansPerDayTotal`, `installToday`, `serviceNames`.
- System: per-project cost waiting and names, the root sweep's `lastPass`, purge rows with the project name, `rowsLeft`
  and `retrying`.
- Import dry run: the changed models (first 200 by name) with before → after. Prices record `updatedVia`
  (`manual` | `import`); the price audit rows name their target.
- `0010_reach` (unreleased) gains `otlp_daily.rejected_mismatch`, `project_purge.queued_rows`,
  `model_prices.updated_via` and the partial index `usage_unpriced_otlp`.
- `bench/reach-plans.ts`: the 9.4 reads' query plans on the year seed.

### Changed — Console 0.7.0 (stage 9.4)
- Version 0.7.0 (server, web, the default image in `compose.yml` and `.env.example`); docs: "Reach screens (0.7.0)" and
  the 0.6.0 → 0.7.0 upgrade and rollback in `docs/console.md`.
- The budget card of a project with OpenTelemetry spend this month is the two-meter card (it replaces the released card
  in those states); over the hard limit its note keeps the released sentence "Model calls are stopped for apps using the
  budget guard, until the limit is raised or the month ends (UTC)."

### Added — Console (stage 9.3): serve keys and `POST /v1/serve/authorize` (plan `plans/20261224T143000Z-butler-console-v1-phase-9-plan.md`)
- **Key scope `serve`**: admins create, list and revoke serve keys on the existing keys routes (audited). A serve key
  cannot send data: every `/v1` route and `/otlp` refuse it with `403 KEY_SCOPE` ("this key is a serve key: …").
- **`POST /v1/serve/authorize`**: a project's `steward serve` checks a serve key its caller presented, authenticating
  with its own `ingest` key. Answers `{ active: true, projectId, keyId, budget }` or one `{ active: false }` for every
  reason (RFC 7662 style), `Cache-Control` 60 s / 5 s; body `{ key }` up to 1,024 bytes (`400 SERVE_INVALID`,
  `413 BODY_TOO_LARGE`); `503 DB_UNAVAILABLE` when the budget cannot be read. One lookup and one constant-time compare
  for every key; neither key is logged. Tested against `contracts/serve/v1/`, whose README gains the `503` row.
- **System keys list**: every row carries `scope`; a serve key's row has `null` ingest health and its own
  `lastCheckedAt`. An active check records the serve key's last use at most once a minute.
- `bench/serve-authorize.ts`.

### Changed — Console (stage 9.3)
- A `serve` key on any `/v1` route or `/otlp` now gets the serve-key refusal text (0.6.0 had no serve keys).

### Added — Console (stage 9.2): OpenTelemetry receiver, price table, daily caps, budget split, background project delete (plan `plans/20261224T143000Z-butler-console-v1-phase-9-plan.md`)
- **`POST /otlp/v1/traces`**: OTLP/HTTP traces from apps not built on Steward (JSON and protobuf, plain or gzip; a
  project key of scope `ingest`). Each trace is a run; GenAI model calls get usage rows priced at ingest; only a fixed
  list of non-content attributes is kept; prompts follow the project's content switch; `google.rpc.Status` answers in
  the request's encoding; size limit before and after gzip; per-project and install-wide daily span caps with a
  per-project floor, answered as `partialSuccess`. Settings `STEWARD_CONSOLE_OTLP`, `…_OTLP_MAX_BYTES`,
  `…_OTLP_SPANS_PER_DAY`, `…_OTLP_SPANS_PER_DAY_TOTAL`, `…_OTLP_SPANS_PER_DAY_FLOOR`.
- **Price table** `/api/model-prices` (members read; admins edit, delete and import a LiteLLM file up to 32 MiB, parsed
  in a worker thread; audited). Prices apply to new spans only.
- **Budget split**: the soft alert counts all spend (`allSpentUsd`), the hard limit only Steward spend (`spentUsd`);
  OTLP ingest checks the alerts itself.
- **Background project delete** above 200,000 telemetry rows: the project disappears at once everywhere (lists,
  routes, System, webhooks, live view, restore), its keys are revoked, and the jobs leader deletes its rows in batches.
- **OTLP numbers** on the project read (`otlp`) and the System page (`otlp`, `projectPurge`); the root sweep on the jobs
  leader; failed OTLP spans in the error groups.
- Migration `0010_reach` (+ `.down.sql`): `model_prices`, `otlp_daily` (kept 400 days), `project_purge`,
  `projects.deleting_at`, `usage.budgeted`, key scope `serve`.
- `contracts/otlp/v1/`: payloads recorded from the official OpenTelemetry JS exporters, with the recording script.
- `bench/otlp.ts`.

### Fixed — Console (stage 9.2)
- A session id over 128 characters (up to the 256 code points ingest accepts) now opens its session page (the router's
  path-part limit is 512 UTF-16 units).
- `steward-console migrate --down-to` no longer lists `evals` keys as deleted when the `evals` step is not undone.

### Added — Steward 0.15.0: pricing and OTel-name subpaths, the LiteLLM parser, `isCostUsd` and the serve contract (plan `plans/20261224T143000Z-butler-console-v1-phase-9-plan.md`, stage 9.1)
- **Subpaths** `@mainactordev/steward/telemetry/pricing` (`costOf`, `normalizeUsage`, `pricingFor`, the LiteLLM parser
  and its limits; types `PriceTable`, `Pricing`) and `@mainactordev/steward/telemetry/otel-names` (`OTEL`, `OPERATION`),
  so the Console prices OpenTelemetry spans with the SDK's own formula. Erasable TS that plain `node` loads, the same
  objects as the package index, no run-time import outside their own files.
- **`isCostUsd`** on `@mainactordev/steward/telemetry/events` (and the index): the event wire's cost rule (a finite
  number ≥ 0) as one function, identical to the Console's `/v1/events` schema on every tested value.
- **`parseLiteLLMPrices(json)`**: a pure LiteLLM price-file parser (no registry, no `node:fs`) returning a `Map` and a
  skipped count. It refuses the names `__proto__`, `constructor`, `prototype`, LiteLLM's `sample_spec`, empty names, names with control
  characters or over 200 code points, prices that are not finite numbers ≥ 0 or are above 1,000,000 USD per million
  tokens, entries with a broken cache price, and files over 30,000 entries (`LiteLLMImportError` `IMPORT_TOO_MANY`;
  `IMPORT_INVALID` when the file is not a JSON object).
- **`contracts/serve/v1/`**: the `POST /v1/serve/authorize` contract (request, answers, the seven `active: false`
  cases) and its README with the client cache rules (positive ≤ 60 s, negative ≤ 5 s, keyed by the key's SHA-256).
- **`BudgetBlock.allSpentUsd`** (optional): all of a project's spend, sent by Console 0.7.0; left out when unreadable.
- Docs: `docs/telemetry.md` "Pricing without the barrel" and "The cost rule", `docs/console.md` "Reach (SDK 0.15.0)".

### Changed — Steward 0.15.0
- `importLiteLLMPrices` and `bin/steward-prices.ts` read the file through `parseLiteLLMPrices`: an entry it refuses is
  never matched (a refused exact name falls through to the next candidate key), an entry whose cache price is present
  but invalid is no longer matched without it, and a file over 30,000 entries throws `IMPORT_TOO_MANY`.
- No change to the loop, the exporters or the events (`contracts/events/v1` unchanged).
- `STEWARD_VERSION` and `package.json` are **0.15.0**.

### [0.6.0] — 2026-12-24 — Steward Console 0.6.0: evals and CI gates (plan `plans/20261223T132243Z-butler-console-v1-phase-8-plan.md`, stages 8.2–8.3; migration 0009; image `ghcr.io/mainactordev/steward-console:0.6.0`)
CI posts eval runs with Steward 0.14.0's `steward-eval post`; the Console stores them, judges each against its suite's
gate (pass rate, score minimums, a baseline by alias and git ref) and answers the verdict, so the CI step fails when a
run fails the gate. The Evals pages show the trend, the runs, a run's cases and a case's history; admins set and test
gates. Eval runs are hidden from Runs and Errors unless asked for. Rollback to 0.5.0 without a restore:
`steward-console migrate --down-to 0008` (docs/console.md "From 0.5.0 to 0.6.0").

#### Web (stage 8.3)
- **Evals** in the project nav, built 1:1 from the picked sketch E1 ("trend first"): the suites (gate in words, last
  verdict, pass rate, runs in 30 days; the CI snippet when there is none), a suite (gate card with who set it and when,
  the pass-rate trend as plain SVG with a text table and a daily mean/min–max mode past 500 runs, by agent version,
  the runs), a run (verdict banner, the stored reasons, the baseline, cases failing first with "newly failing" and
  Open run → the case's trace) and a case's history (strip + table). Members read; admins edit gates and delete suites.
- **Gate dialog** (admins): minimum pass rate, score minimums, baseline (alias, ref, max drop, no new failures, on
  missing baseline), **Test this gate** (the server's verdict on the last run and the 30 before it, nothing saved),
  Clear gate; every save sends `If-Match` with the ETag the page loaded (a first gate the "no gate" ETag), a `412`
  shows the other admin's rule and the next save replaces it; `GATE_INVALID` marks the field.
- **Delete suite** (admins): the preview's runs and case rows, type the name to confirm, `If-Match` on the preview's
  ETag.
- **Released screens:** Runs and Errors hide eval runs by default with **Include eval runs** ("312 eval runs hidden",
  "1,000+" past 1,000; on: "including 312 eval runs"; kept in the address as `includeEval=1`, also across Load more
  and live updates) and an empty state for a project with only eval runs; keys show their **Scope** and the create
  dialog asks for it (ingest / evals); System shows **Eval data purge** (idle, running, waiting with jobs off, retrying
  with the last error's code); the project delete preview counts eval data; the audit log words `eval_gate_changed`
  (with the change), `eval_suite_deleted` and `migrated_down`; the agent page's versions and a version page show the
  **Last eval** on main.
- **Changed (server):** eval reason texts use the design's wording ("pass rate 86% is below the minimum 90%",
  "helpfulness mean 0.79 is below 0.80", "pass rate dropped 7 pts vs the baseline (max 5)", "5 cases fail that passed
  on the baseline", the no-baseline line); the `/v1` answer, the stored run, Test this gate and `steward-eval`'s lines
  carry the same bytes.
- **Fixed:** "Test this gate" lost a baseline received in the same millisecond as the judged run (the time went through
  a JS Date); it compares in SQL now. `RunsPage.vue` carried stray text before `<script setup>` since 0.5.0; the Vue
  compiler dropped it, so the rendered page was never affected. A running run's elapsed time widened the runs table's
  Duration column by 8 px once the run passed 10 minutes (since 0.1.0), which ate the table's margin at 1280 px; it
  keeps one width now.

#### Server (stage 8.2)
- **Migration 0009** (evals): suites with a gate, immutable runs (a trigger refuses changing updates), loose case rows
  and details, a purge queue; key scope `evals`; the partial index `spans_runs_prod`. Run rows are kept; case rows follow
  the project's span retention, case details the approvals rule (≤ 30 days).
- **`POST /v1/evals`** (an `evals` key only; `ingest` keys → `403 KEY_SCOPE`, and an `evals` key can do nothing else):
  validated by the SDK's eval contract, judged by the server against the suite's gate (minimum pass rate, minimum
  scores, a baseline by alias and git ref with `maxPassRateDrop` / `noNewFailures`, `onMissingBaseline`). A retry with
  the same bytes replays the stored answer; the same `runKey` with other bytes → `422 EVAL_RUN_MISMATCH`. Caps: 100
  suites per project, 2,000 runs per UTC day (`409 EVAL_LIMIT`).
- **Eval reads** under `/api/projects/:id/evals`: suites, a suite (trend per run, daily means past 500 runs, version
  comparison), runs, a run, its cases (failing first, newly failing, trace links) and a case's history. The agent page's
  versions carry `lastEvals`.
- **Gates:** `PUT …/evals/:suite/gate` with `If-Match` (`428` without, `412 GATE_CHANGED` with the current gate, who and
  when) or `If-None-Match: *` to create; "Test this gate" judges the last run and the 30 before it with the same verdict
  function; audited (`eval_gate_changed`, `eval_suite_deleted`).
- **Deletes:** suite and project deletes queue their runs; the jobs leader purges the case rows in batches of 25 runs
  (`FOR UPDATE SKIP LOCKED`; a crash resumes). The System page shows the queue and the purge's last error (code only).
- **Changed:** the runs list, error groups and per-version last run hide eval case runs (`eval:` sessions) by default,
  with a capped count ("1,000+") and `includeEval=1`; cursors from 0.5.0 still decode.
- **`steward-console migrate --down-to 0008`:** refuses while a Console is connected (`CONSOLE_RUNNING`, unless
  `--force`), dumps first (`pre-migration.0009-0008.<stamp>.dump`, or `DUMP_REQUIRED`), removes every eval table and
  `evals` key, audits `migrated_down`; Console 0.5.0 then boots on the database.

### Added — Steward 0.14.0: eval results with trace links, the eval reporter and `steward-eval` (plan `plans/20261223T132243Z-butler-console-v1-phase-8-plan.md`, stage 8.1)
- **Harness:** `evalRetrieval`, `evalBudget` and `evalAuthoring` take `suite`, `telemetry`, `agent` and `runKey`. With
  `telemetry`, every loop case runs with a fresh `traceId` and `runId` (recorded on the case), in the session
  `eval:<runKey>`, named `eval <suite>/<case>`, with the agent on every event; without it nothing is sent and no ids are
  recorded. Cases gain `id` (default `name`) and `scores` (an authoring judge may return `{ errors, scores }`);
  `EvalResult` gains `runKey`, `startedAt`, `endedAt`. Existing fields and defaults are unchanged.
- **`writeResults(path, results, meta)`** writes `{ "stewardEvalResults": 1, "runs": [...] }`, one `POST /v1/evals`
  body per suite with git, agent (`id`, `version`, `alias`) and `traceProject`; a second write keeps the `runKey`.
  **One fit step** (`fitBody`) makes every output: identifiers checked (a secret-looking identifier is refused by path
  and class, never echoed), `metric`/`detail` redacted with the built-in classes and capped at 200/1,000 characters,
  passing cases' text dropped, failing text shortened evenly until the body is ≤ 1 MiB, else refused locally.
- **`evalReporter({ url, key })`**: one post per suite, 4 attempts on network errors, 5xx and 429 (`Retry-After`
  capped at 30 s, else jittered backoff), 10 s each, the same bytes and `runKey` every time; other 4xx are final.
  Resolves `{ ok, answer }` or `{ ok: false, code }` (`EVALS_UNSUPPORTED` for a Console without `/v1/evals`,
  `KEY_SCOPE`, `EVAL_RUN_MISMATCH`, `UNREACHABLE`, …); never throws, never logs the key, the URL or case text.
- **`steward-eval post <results.json>`** (new bin): `--url`/`STEWARD_CONSOLE_URL`, `--key-env` (default
  `STEWARD_CONSOLE_KEY`), `--json <file|->`, `--junit <file>`, `--junit-detail full|none`, `--allow-unreachable` /
  `STEWARD_EVAL_ALLOW_UNREACHABLE=1` (network errors, 5xx and 429 only). Exit codes 0 pass or no gate, 1 gate failed,
  2 no verdict, 3 internal error, 4 usage error (nothing posted), 5 no cases; several suites → the worst by
  4 > 3 > 2 > 1 > 5 > 0. The git ref comes from the CI event (GitHub by `GITHUB_EVENT_NAME`, `pull_request_target` from
  the PR number, never the base `GITHUB_REF`; GitLab by `CI_PIPELINE_SOURCE`; `STEWARD_EVAL_GIT_REF` overrides),
  `traceProject` from `STEWARD_EVAL_TRACE_PROJECT`. JUnit is written by hand (escaped, XML 1.0-illegal characters
  dropped); GitHub `::error` annotations only under `GITHUB_ACTIONS=true`, reason lines only; no output carries the key
  or the Console URL (`--json -` leaves the run URL out). The bin sets `process.exitCode`, so piped output is complete.
- Events stay `v: 1` (no event change); the eval-run body is pinned by the new `contracts/evals/v1/` fixture. Against
  Console 0.5.0 the command exits 2 (`EVALS_UNSUPPORTED`), also with `--allow-unreachable`. Details in
  `docs/console.md` "Evals and gates (SDK 0.14.0)".
- `STEWARD_VERSION` and `package.json` are **0.14.0**.

### [0.5.0] — Steward Console 0.5.0: agent versions and aliases (plan `plans/20261223T041615Z-butler-console-v1-phase-7-plan.md`, stages 7.2–7.3; migration 0008; image `ghcr.io/mainactordev/steward-console:0.5.0`)
An admin can now keep an agent's system prompt, model, tool allow-list and parameters in the Console as numbered,
immutable versions and point named aliases (`prod`, `canary`, …) at them. Apps on the Steward SDK 0.13.0 load the
version an alias points at with `agentLoader`, and every run says which version it ran. Nothing changes for apps that
do not use the loader.
- **Agents** (`/p/<project>/agents`, "Agents" under Control, shown when the server answers `versioned`): the versioned
  agents with up to three alias pills, the latest version and the last change; an empty list says how an app loads
  one. An **agent** has Versions (newest first, 50 at a time; note, aliases, who created it, the last run — "no runs
  in the last 365 d" past span retention — and the size), Aliases and History tabs (the moves newest first with their
  total; "created → v1"; a "moved back" pill on a return to an earlier version the alias held). A **version page**
  shows the system prompt verbatim (text, never rendered as Markdown or HTML), the tools and the params, with "Runs on
  this version" and **"Copy config as JSON"** (exactly the SDK's `fallback` shape).
- **Diff** of two versions computed in the browser: the prompt as a line diff (added/removed by sign, colour and for
  screen readers), the changed fields, "same config" with the hash, and "too large to compare line by line" past
  4,000,000 line pairs; the pickers reach any version (older pages, a typed number).
- **Writing (admins):** "Create version" (a first version with an agent id, from the latest, or from any version) with
  byte and character counters, the browser's own checks and the server's refusals on the field — a secret-looking
  value named by field and class, never echoed; "nothing changed"; the limits; over 64 KiB; the new row highlighted.
  "Move" shows what changes and names the move ("Move prod back to v6"); a race ends in "prod was moved to v5 by …"
  with "Now" refreshed, to confirm again. "New alias" checks the name and stops at 20 aliases. Members read
  everything, with "Admins create versions and move aliases." and no write control.
- **Runs:** a Version column (`v3`, "Fallback config" when the app used its shipped config) and, with an agent
  chosen, a version filter (`?agent=<id>&ver=<n>`); "Version 3" on the run page and in the peek, linking to the
  version. Audit: "Created an agent version" (size and hash only) and "Moved an alias".
- **Look:** links keep their underline and key/value lists use the sketch's line height across the app (two shared
  styles the sketch-vs-build review caught; every changed screenshot reviewed).
- **Migration `0008`**: `agents` (per-agent version counter), `agent_versions` (immutable: a `BEFORE UPDATE` trigger
  raises; no CHECK on content columns, so a failing write never quotes a config into the PostgreSQL log),
  `agent_aliases` (with the alias's ETag), `agent_alias_moves` (history). Kept with the project; no delete routes.
- **`GET /v1/agents/:agentId/aliases/:alias`** (project key, inside the `/v1` scope): the version an alias points at,
  strong `ETag` (`sha256("r1:" + version + ":" + config_sha256)`), `Cache-Control: private, no-cache`,
  `Vary: Authorization`; `If-None-Match` (exact, weak, lists, `*`) → `304` from one primary-key read; `HEAD`;
  `404 AGENT_NOT_FOUND` / `ALIAS_NOT_FOUND`. The SDK 0.13.0 loader reads it.
- **`/api` agent routes**: create a version (admin, CSRF, audited `agent_version_created`; D1 shape and limits checked
  before SQL; built-in secret classes refused by field path and class; `409 AGENT_VERSION_UNCHANGED`; per-project
  advisory lock, then the caps: 200 agents, 1,000 versions, 20 aliases, 256 MiB of config per project); move an alias
  with `expectedVersion` (admin, CSRF, audited `agent_alias_moved`; agents row locked first; `409 ALIAS_MOVED
  { current, by, at }`); agent page (versions newest first with `total` and E1 `lastRunAt`), version read (metadata,
  `aliasesHeldBefore`, `lastRunAt`), alias history (`movedBack`). `GET /api/projects/:id/agents` keeps `agents` and
  gains `versioned`. New codes `VERSION_NOT_FOUND`, `AGENT_VERSION_INVALID`, `AGENT_VERSION_SECRET`,
  `AGENT_VERSION_UNCHANGED`, `ALIAS_MOVED`, `AGENT_LIMIT`.
- **Runs list `agentVersion`** filter, only with `agent` (`fallback` included), in the cursor's filter hash.
- **Server-wide:** path parts up to 128 characters (`routerOptions.maxParamLength`); Fastify's own routing errors
  answer problem bodies with `requestId` (a path part over 128 → `404 NOT_FOUND`, a malformed `%`-escape →
  `400 INVALID_REQUEST`, anything else `500 INTERNAL`), with `x-request-id` and `/api` `no-store` (were plain-JSON
  `414`/`400`); a PostgreSQL deadlock (`40P01`) answers `503 DB_BUSY` with `retry-after: 2` (was `500`).
- Bench `console/server/bench/agents.ts` (§14): 1,000 conditional reads/s for 10 s with 1,000 versions on the agent.
  Upgrading from 0.4.0: take a manual `pg_dump` first when backups are off (`docs/console.md`, "From 0.4.0 to 0.5.0").

### Added — Steward 0.13.0: the Console agent loader (plan `plans/20261223T041615Z-butler-console-v1-phase-7-plan.md`, stage 7.1)
- **`agentLoader({ url, key, agentId, alias, fallback?, refreshMs? })`** reads the version an alias points at from the
  Console (Console 0.5.0, `GET /v1/agents/:agentId/aliases/:alias`, project key) and hands it out as one deep-frozen
  **snapshot**: `{ agentId, alias, version, config: { systemPrompt, model, tools, params }, agentRef, source, loadedAt }`.
  Take `current()` once per run and use both halves: the config for the run, `snap.agentRef` as `trace.agent`, so every
  event of the run carries `agent.version` (`"7"`, or `"fallback"`) and a run keeps its version when the alias moves.
  The loader does not apply the config: `allowTools(myTools, snap)` keeps the app's tools the version allows.
- **First start:** `ready()` does one 5 s read; no usable answer → the app's `fallback`, else an `AgentLoadError`
  (`UNREACHABLE`, `KEY_INVALID`, `AGENT_NOT_FOUND`, `ALIAS_NOT_FOUND`, `AGENTS_UNSUPPORTED` for a Console before 0.5.0,
  `INVALID_ANSWER`). In memory only, no cache file. **After a load** it revalidates every `refreshMs` (default 60 s,
  clamped to [15 s, 2³¹−1 ms], ±10 % jitter, `unref`'d) with `If-None-Match`; a 304 keeps the same snapshot; network
  errors, 5xx, 429 (`Retry-After`), 401/403, 404 and answers that fail the version checks keep the last version, logged
  once per class per outage, never with the key or the config. `stats()`, `close()` (stops the timer, aborts a read).
- `agentId`, `alias`, `url`, `fallback` and `refreshMs` are checked at construction (`TypeError`). Without a loader
  nothing changes: no request, no timer; the exporter never creates one (twin test). Events stay `v: 1` (the existing
  `agent: { id, version }` field); new fixture scenario `contracts/events/v1/agent-version`. Details in
  `docs/console.md` "Agent versions".
- `STEWARD_VERSION` and `package.json` are **0.13.0**.

### Added — Steward 0.12.0: hook signal and the Console approvals interceptor (plan `plans/20261222T101016Z-butler-console-v1-phase-6-plan.md`, stage 6.1)
- **`HookCtx.signal` and `HookCtx.deadlineAt`** on every hook: `deadlineAt` is the work deadline (the wall, or the wall
  minus the final-answer reserve; the wall itself for the final-answer call's hooks) and `signal` aborts on the
  caller's Stop or at `deadlineAt`, so a hook that waits ends with the run. Code that builds a `HookCtx` by hand must
  set both (a type error inside this 0.x minor).
- **The loop re-checks after `beforeToolCall`:** a tool a deciding hook allowed after a Stop or after the work deadline
  does not run; its span ends `denied` with `ABORTED` or `BUDGET_EXCEEDED`. A run without a deciding tool hook is
  unchanged.
- **A `beforeToolCall` deny keeps its code** on the tool span (`tool.end` `errorCode`, the decision note's `code`), as a
  `beforeModelCall` deny already did. `DenyCode` gains `APPROVAL_TOO_LATE` (kept at `beforeToolCall` only). Events stay
  `v: 1`; no fixture changed.
- **`consoleExporter({ …, approvals: { tools, redact?, pollWaitS? } })`** adds the deciding `steward.approvals`
  interceptor: a call to a gated tool waits for a person's answer in the Console (Console 0.4.0) through
  `POST /v1/approvals` and a long-poll `GET /v1/approvals/:id?wait=25`. Approved → the tool runs; edited → it runs with
  the edited args; denied → "denied by <approver>: <reason>"; no answer by the deadline → "approval timed out". The args
  are redacted (built-ins + your `redact`) and cut to 64 KiB before they leave the process. `expiresInMs` (at most
  30 min, 1 s before the deadline) is computed again for every retry. An approve that reaches the app after its
  deadline is discarded (`APPROVAL_TOO_LATE`) and reported back (`DELETE …?reason=too_late`). Stop cancels the approval.
  **Fails closed:** any refusal (404 from Console 0.3.0, 401, 403, 400, 409), an unreadable answer or a redaction error
  denies the call, logged once per class; network errors, 5xx and 429 are retried until the deadline. A restarted app
  does not resume a wait. `stats()` adds `approvalsRequested`, `approvalsApproved`, `approvalsDenied`,
  `approvalsEdited`, `approvalsExpired`, `approvalsCancelled`, `approvalErrors`. Off by default; without it nothing
  changes (twin test). Details in `docs/console.md` "Approvals (SDK 0.12.0)".
- `STEWARD_VERSION` and `package.json` are **0.12.0**.

### Fixed — Steward 0.12.0
- A `wallMs` of 2^31 ms or more (about 24.8 days) failed the run with `BUDGET_EXCEEDED` after about 1 ms (from 2^32 the
  wall timer threw a `RangeError`): Node's timers overflow there. Every loop and hook timer is now clamped to 2^31−1 ms,
  so a longer wall behaves as that ceiling.

### [0.4.0] — Steward Console 0.4.0: tool approvals (plan `plans/20261222T101016Z-butler-console-v1-phase-6-plan.md`, stages 6.2–6.3; migration 0007; image `ghcr.io/mainactordev/steward-console:0.4.0`)
An app can now ask a person before it runs a tool. Apps on the Steward SDK 0.12.0 with `consoleExporter({ …,
approvals: { tools } })` hold a call to a listed tool until an admin approves, denies or edits it in the Console, or
until the call's deadline. Nothing changes for apps that do not list tools.
- **Approvals page** (`/p/<project>/approvals`, "Approvals" under Control with the waiting count as a badge): the
  waiting calls soonest expiry first, with the time left on the Console's clock, how long each has waited, the run and
  the arguments' size, and "500 of N" past the list cap; "App not waiting" when the app stopped checking. A row opens
  a drawer with the arguments verbatim (text, redaction markers highlighted, "N values redacted" / "cut at 64 KiB") and,
  for admins, Approve (with a confirm that opens on Cancel), Deny (optional reason ≤ 500 with a counter) and Edit
  arguments (a JSON object; off with the reason when the arguments were redacted or cut; not JSON, not an object,
  over 64 KiB and secret-looking values refused). Races end in a notice: already decided by someone else (named),
  expired while the dialog was open, cancelled because the run stopped. Live: the list, History and badge refetch on
  the `approvals` event. Members read everything and get no decision control.
- **History** (30 days, newest first, "Load more"): Approved, Edited, Denied, Expired, Cancelled, and "Approved, too
  late" / "Edited, too late" from the answer's outcome; the note ("the run was stopped", "the app was not waiting;
  nothing ran", the reason) on one line; the decider by name with the full label on hover.
- **Runs:** a run waiting on a gated call shows "Waiting for approval: <tool>" with the time left and "Open in
  Approvals" on its page, in the peek and on the tool span (in place of "Still running"); after the decision, the
  decision and a History link.
- **System:** a Long-polls tile and an "Approval long-polls" section (per project against its cap, a warning naming
  the setting to raise). **Webhook settings** gain Events ("Budget alerts", "Approval requests"; saving events never
  rotates the secret; Save off with none ticked); the delivery log labels `approval.requested` "Approval"; the audit
  log reads `approval_decided` as "Decided a tool call".
- **Approval rows and the `/v1` routes** the SDK 0.12.0 `approvals` interceptor talks to, with the ingest key:
  `POST /v1/approvals` (one row per tool span; a resend finds it, another call on the span is `409 APPROVAL_CONFLICT`;
  expiry clamped to 1 s – 30 min on the Console's clock), `GET /v1/approvals/:id?wait=0..25` (long-poll; a decision or
  cancel answers it at once) and `DELETE /v1/approvals/:id[?reason=too_late]` (Stop; "approved, too late: not run").
  Another project's id or a malformed one is `404`.
- **Long-polls hold no database connection** and are capped before any query: one per approval (`superseded`),
  `STEWARD_CONSOLE_APPROVAL_WAITS_PER_PROJECT` (50) per project, `STEWARD_CONSOLE_APPROVAL_WAITS` (200) per instance
  (`503 APPROVAL_WAITS_FULL` + `Retry-After`); a restart answers them `503 SHUTTING_DOWN` at once. `/api/system` adds
  `longPolls { open, cap, perProjectCap, byProject }`; the approval routes stay out of the ingest metrics.
- **Inbox, history and decisions** under `/api`: `GET /api/projects/:id/approvals?state=pending|decided` (members;
  pending soonest expiry first with `appGone` and `total`, history paged with `outcome`) and
  `POST …/approvals/:approvalId/decision` (admins, CSRF; approve, deny with an optional reason, edit). One decision wins
  (`409 APPROVAL_ALREADY_DECIDED` naming who; the same admin again gets 200); a decision after the expiry is
  `409 APPROVAL_EXPIRED`; audited `approval_decided` without args or reason text.
- **Args are content:** redacted again on the Console (built-ins + project rules) before they are stored, shown as text;
  edit only when nothing was redacted or cut, and refused when the edit holds a secret-looking value
  (`APPROVAL_EDIT_SECRET`). Kept as long as the project keeps content, at most 30 days (30 days with content off). The
  deny reason also stays in the run's tool-span note, which follows span retention.
- **Live and trace:** `/api/live` sends `approvals { projects }`; the run trace's tool span carries
  `approval { id, state, outcome, decidedBy, expiresAt, decidedAppGone }` (one query per trace read; never args or the
  reason). Inbox and History rows carry `decidedAppGone`, recorded at the decision: true when no poll was parked and
  none came for 30 s, so the step never ran.
- **Webhook events:** `PUT /api/projects/:id/webhook` takes `events` (a non-empty subset of `budget`, `approval`;
  `events` alone never rotates the secret; `400 WEBHOOK_EVENTS_INVALID`). Existing webhooks keep `budget`. With
  `approval`, each new approval queues one signed `approval.requested` message (no args, an inbox link). Receivers must
  ignore unknown `type` values.
- **Upgrade from 0.3.0:** migration 0007 (empty `approvals` table, `project_webhooks.events`) runs at start after the
  automatic pre-migration dump; the Compose files changed only in the default image tag. Rollback to 0.3.0 needs the
  pre-upgrade dump (`docs/console.md` "From 0.3.0 to 0.4.0"). Bench: 200 parked polls, a decision a second and 10
  exporters — ingest ack p99 25–26 ms, decision → answer p99 16–21 ms on a laptop (`bench/approvals.ts`).

### [0.3.0] — Steward Console 0.3.0: budgets and alerts (plan `plans/20261221T152000Z-butler-console-v1-phase-5-plan.md`, stages 5.2–5.3; migration 0006; image `ghcr.io/mainactordev/steward-console:0.3.0`)
Each project can now have a monthly soft and hard spend limit. The soft limit sends one alert, and the hard limit stops
model calls in apps that run the Steward SDK 0.11.0 or newer with `consoleExporter({ …, budget: true })`. Alerts can go to
a signed webhook. Nothing changes until an admin sets a limit.
- **Budgets page** (`/p/<project>/budgets`, "Budgets" in the project nav, hidden when the server has no budget routes):
  the month-to-date meter (plain SVG bar with soft and hard ticks; under / over soft / over hard "calls stopped"; an
  info line when unpriced calls count as $0), the period in UTC with the local reset time, this month's alerts with
  their delivery, and the limits form (admins; soft ≤ hard, both > 0, inline errors). Members read everything and get
  no edit control.
- **Project banners** on every project page, from the budget's current state: soft (warning, "Dismiss for this
  month", kept per browser and period) and hard (danger, never dismissable). Raising the hard limit above spend turns
  "calls stopped" into the soft banner at once.
- **Webhook settings** on the Budgets page: add or change the URL (a refused URL names its reason class), the
  **signing secret shown once** in a dialog with Copy (gone from the page when it closes; never stored in the
  browser or the address), rotate secret, remove, "Send test webhook", the 410 "disabled" callout and the "secret key
  not set" state. Members see the host only.
- **Delivery log** (30 days): time, threshold or test, attempt n/3, status, HTTP status, error class, message id, next
  attempt; never the URL path. "Load more" pages by cursor.
- **System page "Budgets and webhooks"**: secret key set / not set / webhooks under an unknown key id, the webhook
  sender, the budget query's p99, deliveries in the last 24 h (delivered / failed, linking the failing projects),
  pending, and the failing-webhook and webhook-disabled banners. Key health gains a "Last budget check" column
  ("never" when the key never asked). A run stopped by the budget shows "Stopped by the project's hard budget" with
  `BUDGET_EXCEEDED` in its peek and trace.
- **Server:** monthly limits per project (`PATCH /api/projects/:id/budget`; `BUDGET_INVALID` for ≤ 0 or soft > hard;
  audited `budget_updated`); the period is the UTC calendar month by `received_at`, computed in the same SQL statement
  as the spend; unpriced calls count as 0 and are counted (`unpricedCalls`).
- **Every 2xx ingest answer carries `budget`** (`state`, `spentUsd`, `softUsd`, `hardUsd`, `periodStart`, `periodEnd`;
  6-decimal JSON numbers) including the batch just stored, and `GET /v1/budget` answers the same block for the SDK
  budget guard. A failed budget query still answers 200 without `budget`; the events are stored once.
- **One alert per threshold per month** (`budget_alerts`, `ON CONFLICT DO NOTHING`), also under concurrent ingests and
  after a limit edit, and a **signed webhook** per alert: Standard Webhooks v1, one `webhook-id` per message, a fresh
  timestamp and signature per attempt, 3 attempts (0, ~5 s, ~5 min), `410` turns the webhook off (audited as
  `system`). Delivery is at least once: receivers dedupe on `webhook-id`. The budget answer's alerts carry their
  newest alert delivery (`delivery`), never a test's.
- **Webhook URL guard:** https only, every resolved address checked (IPv4 private/loopback/link-local/metadata/CGNAT/
  reserved refused, mapped IPv6 checked as IPv4, other IPv6 only `2000::/3` minus NAT64/Teredo/6to4/documentation),
  the connection pinned to the checked address with its own agent (no env proxy), no redirects, a 5 s total
  deadline, re-checked at every send; `WEBHOOK_URL_REFUSED` names a reason class only.
- **The sender** runs on the jobs leader, woken at once by a crossing (≈ 10–15 ms in tests), at most one send per
  project and 16 in all; it claims, sends with no database connection held, then records (30 s lease).
- **Webhook routes:** `GET`/`PUT`/`DELETE /api/projects/:id/webhook` (the signing secret answered once; `GET` also
  answers `secretKey: 'set' | 'missing'`), `POST …/webhook/secret`, `GET …/webhook/deliveries` (30 days kept),
  `POST …/webhook/test` (one per 10 s). Members see the host only.
- **`STEWARD_CONSOLE_SECRET_KEY`** (and `…_PREVIOUS`, up to 4) seals webhook URLs and secrets (AES-256-GCM, bound to
  project, column and project creation time). Missing = webhooks off; invalid = refuse to start. New CLI
  **`steward-console secrets rotate`** (counts only; exit 0/1/2; `ROTATE_SERVER_KEY_MISMATCH` until the server runs
  the new key, recorded in `console_settings` at start; `/readyz` unchanged).
- **System and key health:** `/api/system` gains `webhooks` (secret key `set`/`missing`, sender state, in flight,
  pending, pending under an unknown key, webhooks under an unknown key, 24 h delivery counts) and `budgetQuery` (p99,
  errors), plus the `WEBHOOK_FAILING` and `WEBHOOK_DISABLED` banners; key health gains `lastBudgetCheckAt`.
- **Changed:** usage retention keeps the current UTC month for projects with a budget limit, so month-to-date spend
  cannot shrink; projects without limits keep their exact retention. The project delete preview and delete include
  `budget_alerts`, `project_webhooks` and `webhook_deliveries`. The project switcher's list is capped at about six
  rows and scrolls, so many projects no longer cover the Admin nav.
- **Upgrade:** add `STEWARD_CONSOLE_SECRET_KEY` to `console.env` first if you want webhooks (without it the Console
  starts with webhooks off). Migration 0006 runs at start after the automatic pre-migration dump; no limit is set, so
  nothing changes until an admin sets one. Apps need the Steward SDK 0.11.0 with `budget: true` to be stopped at the
  hard limit; older SDKs keep running and their spend still counts. The Compose files changed only in the default
  image tag. Rolling back to 0.2.0 needs that dump ([`docs/console.md#upgrade`](docs/console.md#upgrade), "From 0.2.0
  to 0.3.0").

### Added — Steward 0.11.0: Console budget guard and the deny code (plan `plans/20261221T152000Z-butler-console-v1-phase-5-plan.md`, stage 5.1)
- **`consoleExporter({ …, budget: true })`** reads the project's monthly budget state from every ingest answer's
  `budget` block and from `GET /v1/budget` at a run's first model call (when unknown, older than 60 s, or `hard`; 1 s
  timeout; one in flight; at most one per 10 s while `hard`). Its `steward.budget` interceptor (in
  `exporter.interceptors`) denies model calls only while the state is `hard`. `exporter.budget` shows the state, spend,
  limits, period end and last check; `stats()` adds `budgetState`, `budgetChecks`, `budgetCheckErrors`, `budgetDenied`.
  Off by default; without it nothing changes (twin test).
- **Fails open on the last known state:** network errors, timeouts, 5xx, 401 and 403 keep the last state; a state from
  a month that has ended reads as `unknown` (allow). Against Console 0.2.x (no budgets) the state is `unsupported` and
  calls go through. Details in `docs/console.md` "Budget guard".
- **Deny code:** a `beforeModelCall` deny may carry `code: 'HOOK_DENIED' | 'BUDGET_EXCEEDED'` (`DenyCode`). The loop
  keeps `BUDGET_EXCEEDED` in `model.end`, `run.end` and the `LoopError` (new cause `budget-console`). The decision note
  gains an optional `code` (schema v1, additive). An unknown code counts as no code; a deny without one is unchanged.
- `contracts/events/v1/denied.*` gains a `BUDGET_EXCEEDED` run; the other fixtures are byte-identical.
- `STEWARD_VERSION` and `package.json` are **0.11.0**.

### Fixed — Steward 0.11.0
- The conversation API treated a Console budget stop like running out of runway (partial transcript stashed, "send a
  message to continue"). It is now a failed turn with code `BUDGET_EXCEEDED` and the error "Model calls are stopped by
  the project's budget"; hop, token and wall budget stops still pause and resume as before.

### Added — Steward Console 0.2.0: run content (plan `plans/20261219T000000Z-butler-console-v1-phase-4-plan.md`, stage 4.3; image `ghcr.io/mainactordev/steward-console:0.2.0`)
What was sent to the model and what tools returned can now be stored per project and read next to the trace. It needs
the Steward SDK 0.10.0 or newer with `consoleExporter({ content: true })` in the app, and the project's switch on in the
Console; both are off by default. Older SDKs and projects left off behave as on 0.1.x.
- **Content tab** in the span drawer (Details | Content, keyboard tablist): a model span shows the messages sent in that
  call by role, numbered, with sizes and a dashed "N earlier messages … Open them" line linking to the span that holds
  them, then the reply and its tool calls; a tool span shows its arguments and result (red with an Error pill when the
  tool failed). Redacted values are highlighted and read out as "redacted api_key"; content is only ever shown as text.
  "Load more" for long transcripts; states for off, expired, deleted, not stored, error and members.
- **Failed tool spans** show the first line of the stored result under the error code and its meaning.
- **Deletes:** "Delete content" for one run (span drawer and run peek), one session (session drawer) and a whole
  project (danger zone, "Delete all content"), each with the counts first, a typed confirmation, a line saying how long
  backups keep it, and an audit record. Admins only.
- **Project page "Run content" section:** the switch (asks first), keep days (at most the run-detail days), redaction
  rules (add, edit, test against a sample, move up or down, remove; at most 50), the always-on built-ins and the app
  snippet; a banner and a "Timed out" pill when a rule keeps timing out.
- **System page:** a `REDACTION_LIMITED` banner naming the project whose content is refused, and key health's
  "Content refused (24 h)" column. The audit page names the new actions.
- **Upgrade:** migration 0005 runs at start after the automatic pre-migration dump; every project stays off until an
  admin turns it on. The Compose files changed only in the default image tag. Rolling back to 0.1.x needs that dump
  (`docs/console.md`, "From 0.1.1 to 0.2.0").

### Added — Steward Console 0.2.0 (server half): run content (plan `plans/20261219T000000Z-butler-console-v1-phase-4-plan.md`, stage 4.2; migration 0005; released with the web half in 4.3)
- **Run content storage, off by default per project.** Migration 0005 adds the `content` table, the project settings
  `contentEnabled`, `retentionContentDays` (default 30, at most the span days; `RETENTION_CONTENT_TOO_LONG`) and
  `redactionRules`, and delete records. Existing projects stay off. Content arrives in the body's own `content` array;
  every 2xx answer now carries `content: 'on' | 'off'` and `contentRejected`, so an SDK 0.10.0 exporter starts sending.
- **Redacted again on the Console:** sanitised, the SDK's built-in classes, then the project's rules (at most 50,
  `PUT /api/projects/:id/redaction-rules`, checked on their own worker: `RULE_INVALID`, `RULE_MATCHES_EMPTY`,
  `RULE_TOO_SLOW`, `TOO_MANY_RULES`), then cut to 64 KiB again. Stored once per `(span, kind, seq)`.
- **Rules run on worker threads with a deadline, a per-project budget and a queue cap**
  (`STEWARD_CONSOLE_REDACT_WORKERS` / `_DEADLINE_MS` / `_BUDGET_MS` / `_QUEUE_MS`); one project's slow rule refuses only
  its own content (`REDACTION_FAILED` / `REDACTION_BUSY` / `REDACTION_BUDGET`), never another project's; the System page
  lists the projects at fault and shows a `REDACTION_LIMITED` banner; key health shows `contentRefused24h`.
- **Read and delete:** `GET /api/projects/:id/spans/:spanId/content` (members; paged), run / session / whole-project
  content deletes with previews (admins; typed confirmation; audited). Deleted runs' content is refused
  `CONTENT_DELETED` afterwards, also for late and resent batches and for sub-runs started later.
- **Database errors are logged by SQLSTATE code only** (a value inside an error's text never reaches a log line).

### Changed — Steward Console 0.2.0 (server half)
- **Backups are kept by age, pre-migration dumps too:** after each successful dump, daily dumps older than
  `STEWARD_CONSOLE_BACKUP_KEEP` days (14) are removed (never the newest), and pre-migration dumps older than that as well
  as beyond the newest 3. A failed run removes nothing.
- **`steward-console restore` re-applies content deletes** made after the dump, read from the current database first;
  when it cannot be read, the command says the deletes were not re-applied.

### Added — Steward 0.10.0: run content capture and redaction for the Console (plan `plans/20261219T000000Z-butler-console-v1-phase-4-plan.md`, stage 4.1)
- **`consoleExporter({ …, content: true | { redact?, holdBytes?, maxContentBytes? } })`** captures what each model call
  was sent (by position, only what is new per run and per session), the model's answers, tool arguments and tool
  results, through `exporter.interceptors` (add them to `createTelemetry`). Off by default; without the option nothing
  changes (a twin test compares the two). Details in `docs/console.md` "Run content".
- **Redaction before anything leaves the app** (`src/console/redact.ts`, also `@mainactordev/steward/console/redact`):
  NUL and lone surrogates become U+FFFD; built-in classes (`private_key`, `bearer`, `api_key`, `jwt`, `credential`,
  `card` with Luhn) on a 72 KiB window with a 4 KiB margin, also inside JSON string escapes; then the app's own
  `redact` function (a throw or a non-string drops the item, never sends it raw). Each item is cut to 64 KiB
  serialised, never inside a marker.
- **Hold until the Console says so:** nothing is sent before an answer carries `content: 'on'`; `off` or an answer
  without the field (a Console older than 0.2.0) discards and stops capturing, with one log line. Content travels in
  the body's own `content` array, which Console 0.1.x ignores. New `content*` fields in `exporter.stats()`.
- **Passive interceptors** (`passive: true`): see the final value of an allowed call, are never awaited, add no
  decision note; failures go to `telemetry.stats().tapErrors`.
- `ContentEvent` / `ContentKind` / `ConsoleEvent` types (schema v1, additive; content is never a `StewardEvent`, so
  observers never see it). `SqliteTelemetrySink.stats().skipped` counts events of a type it does not know.
- `contracts/events/v1/content.{jsonl,summary.json}`: the recorded content scenario; the normaliser also renumbers
  `prefixSpanId` / `prefixRunId`. The six earlier fixtures are byte-identical.
- `STEWARD_VERSION` and `package.json` are **0.10.0**.

### Fixed — Steward Console 0.1.1: ingest hardening (plan `plans/20261219T000000Z-butler-console-v1-phase-4-plan.md`, stage 4.0b; no migration)
- **Events whose text holds a NUL or a broken surrogate are refused one by one instead of failing the whole batch on
  every retry.** PostgreSQL cannot store U+0000 or an unpaired UTF-16 surrogate; 0.1.0 answered 503 for the whole
  batch, every time, and the exporter retried it forever, so all telemetry behind one such event stalled. 0.1.1 checks
  every key and string value of every item before any SQL: a hit in a key or an identity field (`type`, `v`, the ids,
  `sessionId`, `agent.*`, `served.*`, `name`, `tool`, `invocationId`, `workflowId`, `requestedModel`, `status`,
  `errorCode`) refuses that event alone (`INVALID_EVENT`); a hit in free text (`decisions[].reason`, `stopReason`, extra
  attribute values, an unknown type's values) becomes U+FFFD and the event is stored with its usage and cost. 0.1.0
  stored seven such values silently changed to U+FFFD (a lone surrogate in `name`, `sessionId`, `agent.id`,
  `agent.version`, `status`, `errorCode` and the exporter block's `sdkVersion`); 0.1.1 refuses those events and ignores
  that exporter block, because ids and names are matched exactly.
- An event nested too deep to serialise is refused alone too (0.1.0 answered 500 for the batch, which the exporter
  also retries forever).
- `/api/system` `ingest.sanitized` (and `ingest.total.sanitized`): events stored with U+FFFD in free text.
- **Compose:** the `postgres` service runs with `log_error_verbosity=terse`, `log_min_error_statement=panic`,
  `log_parameter_max_length=0` and `log_parameter_max_length_on_error=0`, so PostgreSQL's own log quotes no stored row,
  parameter or statement; `docs/console.md` gives the same settings for an external PostgreSQL. **Upgrade note:** pin
  `0.1.1` and take the new Compose files (`git checkout console-v0.1.1`); the Postgres command change takes effect on
  `docker compose up -d`, which restarts PostgreSQL once.
- `console/server` and `console/web` are version **0.1.1**; `compose.yml`'s default image is `0.1.1`.

### Added — Steward Console 0.1.0: the published image (plan `plans/20261216T045901Z-butler-console-v1-phase-3-plan.md`, stage 3.4)
- **Image** `ghcr.io/mainactordev/steward-console` for linux/amd64 and linux/arm64, published by
  `.github/workflows/console-image.yml`: `edge` and `sha-<commit>` from `main`, `X.Y.Z` and `X.Y` from a
  `console-vX.Y.Z` tag (the tag must equal the Console packages' version); **no `latest`**. Every build has one
  build-provenance attestation (`gh attestation verify oci://ghcr.io/mainactordev/steward-console:<tag> -R
  MainActorDev/steward`) and OCI labels (source, revision, version, licence MIT). After each publish the workflow checks
  the pushed digest: exactly the two platforms, every tag on it, the attestation, the Compose smoke test on the digest,
  and each platform starting. Pull requests build both platforms and push nothing. Every action is pinned by commit;
  the QEMU and BuildKit images by digest.
- **Compose** runs the published image: `image: ${STEWARD_CONSOLE_IMAGE:-ghcr.io/mainactordev/steward-console:0.1.0}`;
  pin a verified digest in `.env`. `compose.build.yml` builds from the checkout instead (contributors); the pull
  request smoke test runs its own build through `STEWARD_CONSOLE_IMAGE=steward-console:local`.
- **Docs** (`docs/console.md`): install by version with verification, image tags, upgrade and rollback, releasing,
  and "Before go-live: A2 on the server" (`steward-console bench a2 --seed full` inside the Console's container, on a
  scratch database it drops). README: the Console install lines.
- **A2 nightly** (`.github/workflows/console-a2.yml`, 03:17 UTC): the small seed with `--slack 2` (new option: fails
  only on a miss by more than 2×), results uploaded.
- `console/server` and `console/web` are version **0.1.0**.

### Changed — dev toolchain
- Dev dependencies: TypeScript 6.0 (one TypeScript for the root, `console/server` and `demo/ui`), Vitest 5.1
  (root and `console/server`), vue-tsc 3.4 (`demo/ui`), `@types/better-sqlite3` 9.6 (same typings as 7.6.13).

### Changed — renamed Butler → Steward (breaking)
- Package `@mainactordev/butler` → `@mainactordev/steward`; version 0.9.0; `BUTLER_VERSION` → `STEWARD_VERSION`.
- Every `BUTLER_*` environment variable → `STEWARD_*` (e.g. `STEWARD_PROVIDER_BASE_URL`, `STEWARD_PROJECT_ID`).
- Every database table and index `butler_*` → `steward_*` (SQLite and Postgres). An existing Butler database is
  not upgraded in place: its old tables are ignored and new empty ones are created.
- Telemetry attribute names `butler.*` → `steward.*`; bin scripts `bin/steward-mcp.ts`, `bin/steward-prices.ts`.
- Older entries below keep the Butler names they shipped with.

### Changed — Console form-field borders (owner decision, WCAG 1.4.11)
- Text inputs, selects and search fields (Runs search, the switcher's "Find a project") now draw their boundary in a
  new `DESIGN.md` token, `border-control` (`#64748b` in light and dark), instead of sketch A's `border-default`
  (1.48:1 light, 1.41:1 dark). Every field boundary is now ≥ 3:1 against every surface it sits on or is filled with
  (≥ 4.34:1 light, ≥ 3.07:1 dark). Table, card, section and overlay dividers and buttons are unchanged; the focus
  outline is unchanged. shadcn-vue's `--input` maps to the new role.
- The e2e accessibility gate now fails any form control under 3:1 on every swept screen, state, width and theme (it
  only recorded them before, and it skipped native selects); the waiver in `docs/design-system/debt.md` is closed.
- Screenshot baselines of the 16 screens with fields re-minted for macOS; their Linux baselines are re-minted from CI.

### Added — Console monitoring screens (plan `plans/20261216T045901Z-butler-console-v1-phase-3-plan.md`, stage 3.3)
- **Runs**: the running runs pinned above the finished ones, status / agent / text filters kept in the address,
  pages of 50 (Newer / Older), a peek drawer with the run's numbers and its spans worth a look; live: a batch shows
  its run within a second, no reload.
- **Run detail**: the span tree with expand / collapse and a waterfall on one time axis (open spans grow while the
  run runs; an abandoned run stops where its events stop), "Next error" through failed and denied spans, the span's
  details (requested vs served model, attempts, tokens, cost or "unpriced"; a denial names its interceptor and
  reason), keyboard as a tree grid.
- **Sessions** with a session's runs in a drawer; **Errors** of the last 24 h, each failure counted once, with the
  code's meaning; **Usage** over 7 / 30 / 90 UTC days with the previous period, cost per day by model drawn as plain
  SVG (tokens when nothing is priced; an unpriced model is listed, not drawn), by model and by agent.
- **System**: health banners with what to do, ingest numbers, jobs with their real next run, ingest health per key,
  storage against the disk budget, unknown events.
- The nav gains Monitor and System; `/` opens the last project's Runs ("Open runs", "Go to runs").
- **Server**: the restore check's schedule reads "weekly, Sunday 04:00 UTC (…)".
- **Tests**: e2e for every new screen and drawn state, the live view across seven tabs, and screenshot baselines
  (G5) for every screen's normal state (macOS; Linux baselines come from the first CI run).

### Added — Console web app (plan `plans/20261216T045901Z-butler-console-v1-phase-3-plan.md`, stage 3.2)
- **`console/web`**: the Console's browser app, served by the Console itself at `/` (Vue 3, Tailwind 4 on the
  repo-root `DESIGN.md`, shadcn-vue copies over Reka UI), built 1:1 from the picked design sketch (variant A,
  `sketches/console/`): setup with the claim token, sign in (429 with the wait, expired session), invite and reset
  links, change password; Projects & keys (keys with ingest health, the key shown once, connect snippet, settings,
  delete with the counts it removes); Users (by name; roles, invite links, disable, reset hint, sign everyone out); Audit log.
  Members read everything; logins off is local mode with admin rights. Light and dark, 375 px up, keyboard
  throughout. One live stream per browser shared by its tabs.
- **Server**: serves `STEWARD_CONSOLE_WEB_DIR` (the image sets it) with
  `Content-Security-Policy: default-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action
  'self'`, `nosniff` and the referrer policy; hashed assets `immutable`, the HTML `no-cache`; unknown `/api`, `/v1`,
  `/otlp` and `/assets` paths stay 404 problem JSON. No build → the API only, one log line.
- **Deploy**: the image builds the app; Caddy no longer sets a CSP (the Console does); the smoke test fetches `/`
  and a hashed asset.
- **Design records**: `DESIGN.md`, `docs/design-system/` (CLI and export, waivers, composites); the phase 2 sketch
  round in `sketches/console/`.
- **CI**: a `console-web` job — typecheck, component tests, build, design drift, G1, Playwright + axe on the built
  app served by the Console.

### Added — Console read API, live view and A2 bench (plan `plans/20261216T045901Z-butler-console-v1-phase-3-plan.md`, stage 3.1)
- **Read API** (every route a member read): runs (top-level runs with their sub-runs' numbers, derived `running` /
  `abandoned`, a "running now" group, status/agent/text filters, keyset cursors with microsecond times), agents, a
  run's trace (its subtree only, up to 5,000 spans), sessions and a session, errors of the last 24 h (each failure
  counted once; `ABORTED` is not an error; a span with no code is a "(no code)" group; abandoned runs as a derived
  group), usage over 7/30/90 UTC days with empty days, and the System read (banners, ingest numbers, pool, live
  streams, storage, jobs with their real next run, key health, unknown events). Projects gain `lastEventAt` and
  `activeKeys`, keys gain `health`, and `GET /api/projects/:id/delete-preview` shows what a delete removes.
- **Live view**: `GET /api/live`, one Server-Sent Events stream per browser for every readable project; run ids are
  published after the batch commits, at most one message per second per stream; 200 streams per instance
  (`503 LIVE_STREAMS_FULL` + `Retry-After`); `bye` on shutdown and when the session is gone.
- **Problems carry `requestId`**, every answer carries `x-request-id`, `/api` answers are `cache-control: no-store`.
- **Migration 0004**: `usage_ts (project_id, ts)` and `usage_session (project_id, session_id)`.
- **Config**: `STEWARD_CONSOLE_JOBS` (`off` = no scheduled jobs on this instance), `STEWARD_CONSOLE_DISK_BUDGET_GB`.
- **A2 bench** (`steward-console bench a2`, `bench:a2`): a year of seeded data, the real server as an isolated child
  (jobs off, no backup directory, logins on), every read with a member session, ingest and 200 live streams.
- Response schemas exported as `@mainactordev/steward-console-server/read-schemas` (types for the web app).

### Added — Console jobs, backups and install (plan `plans/20261216T045901Z-butler-console-v1-plan.md`, stage 1.5)
- **Jobs** on the instance holding a PostgreSQL advisory lock: hourly retention (login records 90 days, audit log
  kept), a daily dump at 03:00 UTC with row counts from the dump's own snapshot (newest 14 kept), a weekly restore check
  into a scratch database, catch-up after a missed run, retries throttled by the last attempt.
- **Pre-migration dump** before every migration (newest 3 kept); a failed one stops the start unless
  `STEWARD_CONSOLE_SKIP_PRE_MIGRATION_DUMP=1`. `steward-console restore <file> --yes`.
- **Install**: `console/deploy/` — Dockerfile (Node 24.24.0, PostgreSQL 17 client), Compose with Caddy 2.11.9 (HTTPS)
  and PostgreSQL 17.12 (a non-superuser `CREATEDB` role for the Console, `shared_buffers=1GB`, everything
  `restart: unless-stopped`), a smoke test run in CI; runbook and privacy notes in `docs/console.md`.
- **Dependabot** for npm, the Dockerfile, the Compose images and GitHub Actions (no Postgres or Node majors). Also
  ignored: `@types/node` majors (types stay on the runtime's major, 24) and `web-tree-sitter` ≥ 0.26 (cannot load the
  tree-sitter-wasms 0.1.13 grammars or the vendored Swift grammar).
- **Console `DATABASE_URL` check** accepts an IPv6 host with pg ≥ 8.23.1, which reads `[::1]` as `::1`.
- **Config**: `STEWARD_CONSOLE_BACKUP_DIR`, `STEWARD_CONSOLE_BACKUP_KEEP`, `STEWARD_CONSOLE_SKIP_PRE_MIGRATION_DUMP`.

### Added — Console ingest (plan `plans/20261216T045901Z-butler-console-v1-plan.md`, stage 1.4)
- **`POST /v1/events`**: project-key auth, a per-key token bucket (20/s, burst 40) and the media-type check before the
  body is read; 1 MiB / 1,000-event limits (413, so the exporter splits); every item validated before any write; one
  transaction per batch; spans stored once per `(project_id, span_id)`; unknown event types and versions kept raw.
- **Per key**: `last_used_at`, the exporter's dropped/rejected counts per process, distinct rejected items, clock skew.
- **Tested end to end** with the SDK exporter through a simulated one-hour outage, duplicated requests, a 401 period and
  a 413 period (0 lost, 0 duplicated); bench: ack p99 39–145 ms locally for 200-event batches.

### Added — Console accounts, projects and keys (plan `plans/20261216T045901Z-butler-console-v1-plan.md`, stage 1.3)
- **Accounts**: first-admin claim token, invites (24 h), `steward-console admin reset <email>` (1 h), Argon2id passwords,
  `__Host-steward_session` sessions (7-day sliding), roles `admin`/`member` on every `/api` route, CSRF (Fetch Metadata
  with an `Origin` fallback), login throttling, `login_events` (90 days) and a single-writer `audit_log`.
- **Projects and project keys** (`stw_<id>_<secret>`, shown once, stored as SHA-256, revocable).
- **Config**: `STEWARD_CONSOLE_PUBLIC_URL` (required with logins on), `STEWARD_CONSOLE_TRUST_PROXY`.
- With logins off, `/api` answers only to a loopback `Host` (421 otherwise).

### Added — Console server scaffold (plan `plans/20261216T045901Z-butler-console-v1-plan.md`, stage 1.2)
- **`console/server`** (`@mainactordev/steward-console-server`, Node ≥ 24.16, workspace package): `steward-console serve`
  boots through config → loopback rule → wait for PostgreSQL → migrations → HTTP; `/healthz`, `/readyz`; problem-JSON
  errors; 1 MiB body limit; auth headers and cookies redacted from logs; every `/api` route must declare a role.
- **Migrator**: numbered SQL files in one transaction under `pg_advisory_xact_lock`; refuses a database newer than the
  build (`DB_NEWER_THAN_CODE`).
- **`DATABASE_URL` rule**: refused unless node-postgres reads it exactly as written (never echoed); TLS query
  parameters (`sslmode`, `sslrootcert`, …) allowed; `PGSSLMODE` documented.
- **CI**: a `console` job on Node 24.24.0 with PostgreSQL 17 runs the server tests (`STEWARD_TEST_PG`). The SDK job is
  unchanged.

### Added — Console exporter and v1 event contracts (plan `plans/20261216T045901Z-butler-console-v1-plan.md`, stage 1.1)
- **`consoleExporter({ url, key })`** — a telemetry observer that sends events to a Steward Console in batches
  (200 events / 512 KiB) and is the only retry layer: network errors, 408, 429 and 5xx are retried with full-jitter
  backoff (1 s → 60 s) and `Retry-After`; 401/403 keep the queue and retry every 60 s (`stats().authFailing`); 413 splits
  the batch; other 4xx drop it as `rejected`. Bounded queue (10,000, oldest dropped and counted), `flush()`,
  `close(deadline)`. Never throws into a run, never keeps the process alive. See `docs/console.md`.
- **`STEWARD_VERSION`** now lives in `src/version.ts` (still exported from the package root).
- **Subpath exports** `@mainactordev/steward/telemetry/events` and `@mainactordev/steward/telemetry/hooks`.
- **`contracts/events/v1/`** — six recorded scenarios with summaries; `test/contracts-events.test.ts` fails when what
  Steward emits changes without the fixtures (`STEWARD_UPDATE_FIXTURES=1` regenerates them). Rule: `contracts/events/README.md`.

### Added — wave 0 telemetry (plan `plans/20261215T064704Z-butler-ai-platform-plan.md`)
- **Events + hooks.** `createTelemetry({ projectId, observers, interceptors, prices })`; `runLoop` emits
  `run/model/tool` start+end events (schema v1, OTel-shaped ids, sizes and codes — never content).
  Interceptors `beforeModelCall` / `afterModelCall` / `beforeToolCall` / `afterToolCall` allow, deny or modify
  and fail closed. A denied model call is `LoopError` `HOOK_DENIED` with the new cause `hook-denied`.
- **Propagation.** Conversation turns (`chat.turn`), ACP turns (`acp.turn`), fan-out children (same trace,
  under the `agent.spawn` span; tools get `ctx.trace`), workflows (one trace per workflow run, across pauses).
- **Cost.** `ProviderResponse.served` (which model answered; the router adds the member, attempts and its
  `pricing`), cache tokens on `usage`, `ModelDef.pricing` (USD per million tokens, validated). Unknown price =
  `null`, never 0. `bin/steward-prices.ts` fills prices from a LiteLLM-format file you download.
- **Sinks.** `SqliteTelemetrySink` (spans + usage ledger; `traces`, `trace`, `usage` reads), `memorySink`,
  `otlpHttpExporter` (OTLP/HTTP JSON via fetch, no SDK; names in `src/telemetry/otel-names.ts`).
- **Demo.** Every demo turn is traced and priced in project `demo`; `BUTLER_OTLP_ENDPOINT` ships OTLP.

### Changed
- **Anthropic `promptTokens` now includes cache read + cache write tokens** (as claude-cli already counted).
  The advisory token meter shows the real context size; fan-out children, which run with a hard token cap,
  now count cached input toward it — a cache-heavy Anthropic child can stop earlier than before.
- **claude-cli MCP allowlist comes from the consumer** — `--allowedTools` no longer hard-codes one app's MCP server name (`mcp__<app>`).
  The `mcp__<name>` prefixes come from a new `mcpServers` option, else from the server names declared in
  `mcpConfigPath` (file path or inline JSON). A missing or malformed config grants no MCP tools. A config that
  names its server that way behaves exactly as before.
- **MIT licence** (`LICENSE`, `package.json` `license`). `BUTLER_VERSION` now matches the package (`0.8.0`, was
  `0.3.0`); a test pins the two together. README drops the stale test counts.

### Added
- **Final answer at the wall** (opt-in) — `LoopDeps.finalAnswer = { reserveMs, prompt }` (and
  `ConversationDeps.finalAnswer`): model calls and tools stop `reserveMs` before the wall, then the loop makes
  one last call with no tools and the host's prompt, and returns its text as the answer with
  `LoopResult.stopReason = 'budget-wall-answered'` (the chat's `TurnOutcome.stopReason` too). The prompt rides
  that call only; it is never passed to `onMessage`, so it is not stored as a user row. A model call still running
  at the work deadline is cut and the answer call takes over. No time left, a provider error or an empty answer
  ends in today's wall error (`budget-wall`), and the caller's Stop is still an abort. Without the option nothing
  changes.
- **Tools learn the deadline** — `ToolContext.deadlineAt` / the loop tool ctx's `deadlineAt` (epoch ms): when the
  tool should have returned (the wall, or the wall minus the final-answer reserve), so a tool that waits on outside
  work can stop in time. Registry tools get it through `toolFromRegistry`.
- **Pictures in chat** — a user message may carry pictures beside its text. The
  POST body takes `images: [{ data: <base64>, mimeType, name? }]`; the host sets
  `ConversationDeps.images = { maxPerMessage?, maxBytes?, mimeTypes? }` (absent =
  pictures refused with 400 `IMAGES_NOT_SUPPORTED`; a failing picture is 400
  `IMAGE_REJECTED`). Pictures ride the loop as `ProviderMessage.parts`
  (`ImagePart[]`, user turns only): OpenAI-compatible providers send them as
  `image_url` data-URL content parts, the Anthropic provider as base64 image
  blocks, claude-cli (text only) sees a `[image: name]` placeholder. A registry
  member may set `image: true` (`ModelDef.image` / `ModelDefV1.image`); a call
  that carries pictures runs only on flagged members, and when none is flagged the
  chain is unchanged (the host decides, never a silent skip). `LoopDeps.images`
  and `LoopDeps.maxImagesPerTurn` (default 6) keep the newest pictures per
  provider call; older ones become `[image omitted: name]` in the text. Rows keep
  them in a new `butler_messages.parts_json` column (`ALTER … ADD COLUMN IF NOT
  EXISTS` on `migrate()`; SQLite adds it guarded) — `content` stays the text.
  `GET /api/agent/sessions/:id` summarizes pictures as `images: [{ mimeType,
  bytes, name? }]` and never the bytes; `GET /api/agent/sessions/:id/messages/
  :messageId/images/:n` serves one picture with its mime type. Steers, queued
  messages, detached sends and hosts with an execution authority or an event sink
  refuse pictures (those paths carry text). Text-only turns are byte-identical to
  before.
- **Host-owned steering** (`ConversationDeps.takeSteering(sessionId)`) — a host that runs
  without an execution authority (e.g. Postgres storage) can steer a running turn: the transport
  asks it at each tool boundary, and each returned item joins the turn as a user message, stored
  like any loop message and sent with the next model call. The host owns the list and what happens
  to items still waiting when the turn ends. Ignored when `execution` is set. A throwing hook is
  treated as no steers.
- **Symbol ranges and parents** (`sources/tree-sitter.ts`) — tree-sitter symbols carry
  `endLine` (last line of the declaration) and `parent` (enclosing class/interface/struct, or a
  Go method's receiver type), so a consumer can cut one chunk per symbol with exact lines. Both
  are optional: the regex fallback leaves them unset. Repo symbol docs are byte-identical.
- **Go symbols** — `function_declaration`, `method_declaration`, `type_spec` (refined to
  `struct` / `interface` / `type`). Opt-in: `go` is not added to `defaultSymbolGrammars()`;
  pass `{ go: 'go' }` (pack grammar).
- **`queryMatches(source, filePath, grammars, query)`** — runs a caller-supplied tree-sitter
  query with the grammar configured for the file's extension; one entry per match with its
  captures (`name, text, line, endLine`), `#eq?` / `#match?` applied. `null` when there is no
  grammar or the query does not compile. Compiled queries are cached per grammar.

### Fixed
- **Loop messages are stored in loop order** (no execution authority, no event sink) — each
  `appendMessage` now waits for the one before it, and the turn answers only after all of them are
  written. Before, the writes were fire-and-forget: with a store slower for one row (a networked
  database), a steer could be written between a tool call and its result, and the next turn's
  history put a user message inside a tool exchange.
- `extractSymbolsTree` now frees each parse tree and parser (WASM memory on large repos).

- **Detached send (opt-in)** — `POST /api/agent/sessions/:id/messages` with `detach: true`
  (requires an execution authority; else `400 DETACH_UNSUPPORTED`) answers at once:
  `202 {startedTurnId}` when idle, `202 {queued: {queueId, disposition}}` when busy
  (`mode: 'steer' | 'queue'`). Without `detach` the route is unchanged (held response).
- **Server-owned queue** — identity-bearing `message.queued` (`queueId`, `body {commands, model}`,
  request id + principal + fingerprint), one `queue.removed {queueId, reason: claimed | deleted |
  delivered}` row per removal, `queue.updated` snapshots gain parallel `ids`.
  `DELETE /api/agent/sessions/:id/queue/:queueId` removes a pending item.
- **Claim-all drain** — when any admitted turn (held or detached) settles, or the authority
  becomes ready at boot, every pending item runs as ONE next turn. The claim, the user row
  (`content` = the items' own text, `items[]`) and `turn.started` commit in one transaction;
  the composed prompt (`[N queued messages]` + items) goes only to the model. Legacy queue rows
  without ids are never auto-run. A runaway guard refuses to claim an id twice in one process.
- **Steering** — `LoopDeps.takeSteering` is called at each tool boundary; the transport's
  `steer.deliver` command records `queue.removed (delivered)`, `steer.delivered` and a
  `user_message.recorded {via: 'steer'}` row (so later turns keep it in model history) in one commit.
- **Duplicate-submit guard** — before reservation, a detached send's `clientRequestId` is looked
  up across admitted turns and every queued item (pending or gone): same content → the existing
  `startedTurnId` / `queueId`, different content → `409 REQUEST_ID_REUSE`.
- **`EventSink.onAppend(listener)`** — committed rows pushed per session, only after the
  outermost transaction commits; rollbacks are never pushed; listener faults are isolated.
- **`ExecutionAuthority.beginShutdown()`** — closing gate: nothing new is reserved after it, so a
  turn settling during shutdown cannot start queued work. Hosts call it before aborting turns.
- **`session.notice {level, text}`** row kind; written when a detached turn's finalization keeps
  failing after bounded retries (`ConversationDeps.finalizeRetryMs`, default 1s/5s/30s; the retry
  stops at shutdown and leaves the attempt reserved for recovery).

- **`SourceConnector.maxChunks`** — per-source chunk budget for `ingest()` (default stays
  `MAX_CHUNKS_PER_SOURCE` = 10,000). `RepoSourceConfig.maxChunks` passes it through
  `repoConnector`. Symbol docs carry one chunk per symbol, so a mid-size repo passes the
  default; the walk is alphabetical, so the overflow dropped the later top-level directories
  (recorded in `skipped`, easy to miss).

### Fixed
- Tool events without an invocation id get a per-turn counter id (`tc_<turn>_n<k>`, paired FIFO
  by name) instead of the bare tool name, in the conversation transport and workflow runs.
- `TurnEventBase.seq` comment: per-session, not per-turn (the schema is `UNIQUE(session_id, seq)`).
- **A caller Stop is recorded as `turn.aborted {reason}`, not `turn.failed`**: the conversation
  transport (authority and sink paths) on an explicit abort or client disconnect.
  `ExecutionAuthority.finalizeOwned` accepts `kind: 'turn.abort'` (+ `reason`). The response
  envelope (`code: 'ABORTED'`), the ledger settle code and session accounting are unchanged.
- **Text written beside tool calls by a non-streaming provider is no longer lost**: the loop emits
  it as one delta (one text block, before the calls), the same shape a streaming provider
  produces. Streamed hops and final answers are unchanged.
- **Routed calls honour a per-model timeout**: `ModelDef.timeoutMs` (positive integer, ms) is
  passed to the provider `ModelRouter` builds (openai-compat, anthropic, claude-cli). Before, a
  routed call was always cut at the provider default (http 120 s) while the single-provider path
  could be configured. Absent = the default, unchanged. `parseRegistry` rejects 0, negatives and
  non-integers.
- **Postgres: messages appended in the same millisecond come back in insert order**:
  `sessionMessages` broke `created_at` ties by the random message id, so a tool call and its result
  could swap. `butler_messages` gains `seq` (identity; `migrate()` adds and backfills it on an
  existing table) and reads order by `created_at, seq`, the same order the sqlite driver's rowid
  gives. The postgres contract leg (`BUTLER_TEST_PG`) now migrates a fresh schema per case; it had
  never created its tables.

## [SDK 0.8.0] — 2026-10-21 (Stage 3: tree-sitter symbols + watchRoots + structured search)

### Added
- **tree-sitter WASM symbol extraction** — `extractSymbolsTree`/`symbolsFor` parse Swift /
  TypeScript / TSX / JS / Python via `web-tree-sitter` (0.25.4) + the `tree-sitter-wasms` pack.
  Grammar policy is CALLER-supplied (`SymbolGrammars`: ext → pack name or absolute .wasm path);
  `defaultSymbolGrammars()` ships butler's preset. No grammar configured → v1 TS/JS regex
  fallback; grammar load failure → empty result, never fatal.
  **Vendored `grammars/tree-sitter-swift.wasm`** (from tree-sitter-wasms@0.1.8): the pack's
  swift build ≥ 0.1.10 aborts Node ≥ 24 (`Fatal process out of memory: Zone`, V8 turboshaft
  wasm tier-up — background thread, process-fatal; `--liftoff-only` avoids it but is banned in
  NODE_OPTIONS). See grammars/README.md; re-extract when upstream fixes it.
- **Per-symbol chunks (F1)** — `NormalizedDocument.chunks?` passthrough: ingest stores
  pre-chunked docs verbatim. `repoConnector(symbols: true)` now emits one chunk per symbol with
  `heading_path "symbol: <name> (<kind>)"` (v1 concatenated all symbols into doc content,
  unretrievable by heading). Doc content stays a browsable summary.
- **`repoDocumentFor(cfg, absPath)`** (F3) — per-file normalize (file doc + symbol doc) honoring
  the same skip rules; the freshness watcher path re-ingests one changed file without paying the
  walk. `symbolDocFor` exported alongside.
- **`watchRoots(roots, opts, onBatch)`** — debounced changed-path batches, one OS watch per root
  (no polling), caller-supplied ignore policy, `healthy()`/`describe()` surface; watcher errors
  mark the root dead, never throw into the caller's loop.
- **`EsCompatRetriever.search({ query, headingPrefix?, size })`** (F2) — structured search:
  BM25 + optional heading_path prefix filter (match_phrase_prefix over the analyzed field).
  Same throw contract as `retrieve()`.
- Hermetic tests: WASM extraction per language, per-file normalize, chunks passthrough +
  idempotence, watcher batches/ignore/health (real fs events, tmp dirs), structured search
  (fake endpoint). Full suite 226 passed; `node:module` + `web-tree-sitter` added to the
  boundary allowlist.

## [SDK 0.7.0] — 2026-10-21 (Stage 2b: ES-compatible retrieval + xerj sidecar runner)

### Added
- `EsCompatRetriever` — a `Retriever` over any Elasticsearch-compatible HTTP endpoint (xerj in
  practice). BM25-only by design (Legacy-app Stage-1 evidence: parity with in-memory BM25 at ~400×
  lower latency; hybrid/semantic added nothing on the eval corpus). Hit ids carry provenance:
  `<docSha256>#<ordinal>` (chunks) / `note:<id>` (notes). Failures throw — degradation is the
  runner's decision.
- `xerjSidecar()` — optional one-call runner: locate/spawn the sidecar (loopback, pinned flags),
  health-wait, then a resumable reconcile (mget existence checks + bulk with retries) from a
  consumer-supplied corpus enumerator (butler has no list-all seam). Returns
  `{ retriever, degraded, indexedCount, stop }`; every failure is a degraded result with the
  explicit install hint — never a throw, never a silent install, nothing spawns at import.
- `chunkToEsDoc` / `noteToEsDoc` helpers mapping butler row shapes to index docs.
- Hermetic tests over a fake ES endpoint (injectable fetch + spawn): provenance mapping, throw
  contract, attach/reconcile/idempotent-skip/degraded paths.

## [SDK 0.5.0] — 2026-10-13 (R3 final)

### Added (since rc)
- Orphan recovery: turns left `running`/`requested` by a dead process are marked failed at sink construction, partial content preserved (kill -9 semantics, live-drilled).
- Queue-drain seam: a queued followUp with no active turn starts its own turn — no stranded content after crash recovery.
- S6: migration test from a real v0.4.2 DB snapshot (fixture), concurrency (interleaved streams serialize; two sessions zero cross-talk), perf sanity (append < 5ms avg).

## [SDK 0.5.0-rc] — 2026-10-13 (R3: durable chat core + ACP v1 wire)

### Added
- Durable turn engine: `butler_turns` / `butler_turn_events` (append-only, parent_id, schema_version), pure orchestrator `decide()`, `EventSink` single-transaction commit (events + projections + receipts + outbox), `EffectWorker` drain. Crash-safe, replay-deterministic, idempotent commands.
- ACP v1 wire: `createAcpAgent()` library + stdio transport (one implementation, two transports). initialize/session lifecycle, 14 session/update kinds validated against the vendored ACP schema, tool patches by toolCallId.
- Budget-never-interrupts policy (operator decision): token cost meter advisory (warns via events), context meter drives auto-compaction at 80% (originals preserved), runaway guard is the only hard cost stop. Fan-out children keep deliberate hard caps (`hardTokenCap`).
- Workflow stage turns join the durable log (optional `deps.sink`); skills replayable; run lifecycle (gates) unchanged.

### Changed
- `runLoop` token budget no longer throws for chat turns (advisory event instead); `hardTokenCap: true` restores the old contract for fan-out.

### Migration
- Existing `butler_sessions`/`butler_messages` remain readable; new turns append events. First evented turn per session writes `session.imported`.

# Changelog

## v0.4.2 (2026-10-12)

Round 2 agent work (Legacy-app `feat/agent-round2`).

### Event contract (cleanup note)

The deprecated `tool.call` / `tool.result` event pair is **gone** — removed when `turn.tool` became canonical in v0.3.4. Consumers should treat `turn.tool` (structured `{phase: 'call'|'result', name, arg, result, isError}`) and `turn.delta` as the only tool/text stream events. The workflow engine additionally forwards loop events as `workflow.<type>` (v0.4.1+), carrying `runId` + `stageId`.

### Fixes & features since v0.4.1

- **claude-cli carries conversation history in the prompt** (`5f32c7c`) — `claude -p` is stateless without `--resume`; the provider previously flattened the message list to the last user turn, so transcript rows (including cross-provider workflow-skill rows) vanished from context. History now rides the prompt text under a "Conversation so far" block.
- **Retrieval-based notes** (`9df5d6e`, `2395aaa`) — `butler_note_embeddings` side table (model, dim, vector BLOB) + `noteEmbeddings`/`saveNoteEmbedding` on the storage contract (postgres: honest no-op stubs); `TokenEmbedding` (deterministic IDF-weighted token overlap — the local, no-network embedder; `OpenAICompatEmbedding` remains the seam for real providers); `resolveProfile({embedder?, query?})` ranks scoped notes by cosine; `notesBlockFor` accepts the ranking (order + top-k) with the legacy recency top-20 as the single fallback path; the conversation transport ranks all-notes when the consumer passes an embedder.
- **Session isolation** (`94a3a16`) — `Provider.complete(opts.sessionKey)` addresses `--resume` per caller: one provider instance, many isolated claude sessions. The conversation transport keys by session id; workflow stages key by run id. Fixes cross-session context bleed.
- `TokenEmbedding` exported from the package root (`053ab4d`).

### Known limitations

- `TokenEmbedding` is lexical (no synonym matching) — a real embeddings provider via env supersedes it when available.
- claude-cli spawns per `complete()` (turn-based `-p` model). Measured CLI startup: ~0.44s — a persistent/REPL session is the recorded path if the spawn tax ever matters.
- Postgres storage does not implement note embeddings yet (typed no-ops).
