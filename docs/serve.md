# steward serve

`steward serve ./agents.ts` serves the agents an entry file exports over HTTP (or `steward serve --config
steward-serve.json`, the agents a JSON file names): sessions, runs that wait, stream or run in the background, their
events, cancel and resume, through the native run API (`/v1/…`) or the OpenAI Responses API (any OpenAI SDK). Runs and
their events are stored (SQLite by default, or Postgres), so a client can rejoin a stream and a restart doesn't lose a
run.

This page covers the entry file and the JSON config entry, configuration, auth, the native run API, the
OpenAI-compatible API, the TypeScript client (`@mainactordev/steward/serve/client`) and the operational rules.

## Quick start

```ts
// agents.ts
import { defineServe, createModelRouter, ToolRegistry } from '@mainactordev/steward';

const { provider } = createModelRouter({ registryPath: './models.json' });
const tools = new ToolRegistry().register({
  name: 'lookup_order', description: 'Find an order by id', permission: 'read',
  parameters: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
  execute: async ({ id }) => JSON.stringify(await orders.get(String(id))),
});

export default defineServe({
  provider,
  tools,
  agents: {
    support: { systemPrompt: 'You help customers with their orders.', model: 'fast', tools: ['lookup_order'], description: 'Order help' },
  },
});
```

```sh
npm init -y && npm pkg set type=module      # the package is ESM; npm 11's npm init -y writes "type": "commonjs"
npm install @mainactordev/steward
STEWARD_SERVE_KEY=$(openssl rand -hex 32) npx @mainactordev/steward serve ./agents.ts
# steward serve 0.17.0: listening on http://127.0.0.1:8787
# auth: static
# …

curl -s localhost:8787/v1/runs -H "authorization: Bearer $STEWARD_SERVE_KEY" -H 'content-type: application/json' \
  -d '{"agent":"support","input":"Where is order 42?","mode":"wait"}'
```

`steward serve` needs Node 24.12 or newer (it refuses an older one with `SERVE_NODE_UNSUPPORTED`). Run the bin through
the scoped name, `npx @mainactordev/steward serve` (or `npm exec -- steward serve` inside the project): npx given the
unscoped name `steward` can download an unrelated package of that name. The bin runs on plain Node, so the entry file can be JavaScript or TypeScript that Node can strip
(type annotations, `import type`, `satisfies`); an entry with an `enum`, a `namespace` or parameter properties needs a
TypeScript loader: `NODE_OPTIONS='--import tsx' npx @mainactordev/steward serve ./agents.ts` (without one, startup
refuses it with `SERVE_ENTRY_INVALID`: "TypeScript enum is not supported in strip-only mode"). In a container, run
the image ([below](#the-image)). The startup lines name the auth mode, the Console, the
agents, the MCP servers, the storage (Postgres credentials masked) and the trusted proxies; never a key.

## The entry file

The default export is `defineServe({ … })` (a typed identity function). A missing default export, an unknown key or a
bad value refuses startup with `SERVE_ENTRY_INVALID` and the path of the first problem.

| Key | |
|---|---|
| `provider` | the model provider. A model router (`createModelRouter`) serves every enabled model and combo of its registry; any other provider serves only its own `model` |
| `agents` | by name (`^[a-z0-9][a-z0-9-]{0,62}$`): a **code agent** `{ systemPrompt, model, tools?, params?, … }` or a **Console agent** `{ console: { agentId, alias }, fallback?, … }` |
| `tools` | a `ToolRegistry` of code tools; an agent's `tools` is its allow-list over these and the MCP tools |
| `mcpServers` | MCP servers by name (stdio or streamable HTTP, as `mcpTools` takes them); their tools are `<server>__<tool>` |
| `storage` | `sqlite:<path>` or `postgres://…` for sessions and runs; or a `Storage` instance for sessions (then name the run store with `runStore` or `STEWARD_SERVE_STORAGE`). Default SQLite under `./.steward/` |
| `runStore` | the run store when `storage` is a `Storage` instance |
| `hooks` | `interceptors`, `observers`, and `redact` (your redaction, run after the built-in patterns on every text serve stores) |

Every agent also takes `description` (shown by `GET /v1/agents`), `policy` (default read-only), `budget` (per run;
unset fields take the loop's defaults), `approvals: { tools }` (needs a Console), `exposeToolIO` (tool args and
results in the events; default off), `resumeOnRestart` (below) and `callerParams` (the OpenAI request parameters a
caller may set: `instructions`, `temperature`, `top_p`, `max_output_tokens`; default none).

Startup also refuses an agent model the provider can't serve, approvals or a Console agent without a Console,
`resumeOnRestart` on an agent whose tools aren't all safe to repeat, an MCP server that can't connect
(`SERVE_MCP_CONNECT`, naming it), and two tools with the same name (`SERVE_TOOL_COLLISION`).

## The JSON config entry

For a deployment with no code of its own (Console agents, agents written as data, MCP tools), name a JSON file instead
of an entry file: `steward serve --config steward-serve.json` (or `STEWARD_SERVE_CONFIG`; `--config` wins; an entry
file and a config together refuse startup).

```json
{ "version": 1,
  "agents": [
    { "name": "support", "agentId": "ag_7f3c", "alias": "prod" },
    { "name": "triage", "systemPrompt": "Sort the ticket.", "model": "fast", "tools": ["tickets__lookup"], "params": { "temperature": 0.2 } }
  ],
  "models": { "version": 2, "defaultCombo": "default",
              "providers": [{ "id": "main", "kind": "openai", "baseUrl": "https://api.example.com/v1", "apiKeyEnv": "PROVIDER_KEY" }],
              "models": [{ "id": "fast", "provider": "main", "model": "some-model", "priority": 1, "enabled": true }],
              "combos": [{ "id": "default", "members": ["fast"], "strategy": "fallback" }] },
  "mcpServers": {
    "docs": { "command": "node", "args": ["server.js"], "env": { "DOCS_TOKEN": "${env:DOCS_TOKEN}" } },
    "tickets": { "url": "https://mcp.example.com/mcp", "headers": { "Authorization": "Bearer ${env:TICKETS_TOKEN}" } }
  },
  "tools": { "callTimeoutMs": 60000, "resultMaxBytes": 65536, "connectTimeoutMs": 15000 },
  "limits": { "runsPerMinute": 60, "burst": 10, "concurrentPerCaller": 4, "concurrentRuns": 32, "streamsPerRun": 4 },
  "storage": "sqlite:/data/serve.db" }
```

| Key | |
|---|---|
| `version` | `1` |
| `agents` | an array: a **Console alias** `{ name, agentId, alias, fallback? }` or a **code-free agent** `{ name, systemPrompt, model, tools?, params? }`; both take the shared settings of the entry file (`description`, `policy` as `{ name, allows }`, `budget`, `approvals`, `exposeToolIO`, `resumeOnRestart`, `callerParams`) |
| `models` | the model router's registry v2, inline (checked strictly), or `modelsPath`: a registry file (the router's own format, relative to the config). Neither: the legacy single-model env (`STEWARD_PROVIDER_BASE_URL`, `STEWARD_MODEL`, `STEWARD_API_KEY`). Provider keys are env var names (`apiKeyEnv`), never values |
| `mcpServers` | stdio `{ command, args?, env?, cwd?, permission?, callTimeoutMs? }` or HTTP `{ url, headers?, allowPrivateNetwork?, permission?, callTimeoutMs? }` |
| `tools` | MCP tool options: `callTimeoutMs`, `resultMaxBytes`, `connectTimeoutMs` |
| `limits` | over the defaults: `runsPerMinute`, `burst`, `concurrentPerCaller`, `concurrentRuns`, `waitersPerCaller`, `waitersPerProcess`, `streamsPerRun`, `streamsPerCaller`, `streamsPerProcess`; a serve key's own Console limits replace the per-caller defaults, and the stricter wins when this sets them (see "Budgets and per-key limits") |
| `storage` | `sqlite:<path>` or `postgres://…` (`STEWARD_SERVE_STORAGE` wins) |

The file is strict: an unknown field anywhere refuses startup with `SERVE_CONFIG_INVALID` and its path
(`steward-serve.json: limits: unknown key(s) burts`), so a typo never silently drops a limit. **`${env:NAME}`** (VS
Code's syntax) is replaced only inside string values, after the JSON is parsed: a value can't change the file's
structure, keys are never replaced, and a number written as `"${env:N}"` stays a string the schema refuses. An unset or
empty variable refuses startup, naming the field and the variable, never a value. The startup lines name the file
(`config: … (JSON)`) and the limits in force.

## Configuration

All configuration is environment variables; a bad value refuses startup with `SERVE_CONFIG_INVALID` naming the
variable.

| Variable | Default | |
|---|---|---|
| `STEWARD_SERVE_HOST` | `127.0.0.1` | bind address. Without auth only a loopback address is accepted (`SERVE_OPEN_BIND`) |
| `STEWARD_SERVE_PORT` | `8787` | `0` picks a free port (printed on the startup line) |
| `STEWARD_SERVE_AUTH` | from the others | `none`, `static` or `console`; default `console` when `STEWARD_CONSOLE_URL` is set, else `static` when `STEWARD_SERVE_KEY` is set, else `none` |
| `STEWARD_SERVE_KEY` | — | the static key, at least 32 characters |
| `STEWARD_CONSOLE_URL`, `STEWARD_CONSOLE_KEY`, `STEWARD_CONSOLE_PROJECT` | — | the Console, this server's project key, and that key's project id (the project is required with the other two) |
| `STEWARD_SERVE_STORAGE` | entry `storage` | `sqlite:<path>` or `postgres://…` for the run store (and sessions, unless the entry passes a `Storage`) |
| `STEWARD_SERVE_TRUST_PROXY` | empty | the proxies you run: a comma-separated list of IPv4/IPv6 addresses or CIDRs (below) |
| `STEWARD_SERVE_CORS_ORIGINS` | empty (CORS off) | an explicit origin allow-list; `*` is refused |
| `STEWARD_SERVE_HOLD_MAX_S` | `540` (60–3600) | the longest an unstored `wait` holds a request open |
| `STEWARD_SERVE_RETENTION_RUNS_DAYS` | `30` (1–3650) | run rows are deleted this many days after creation |
| `STEWARD_SERVE_RETENTION_EVENTS_HOURS` | `24` (1–8760) | a run's events (for re-join) are deleted this many hours after it ends |
| `STEWARD_SERVE_RETENTION_IDEMPOTENCY_HOURS` | `24` (1–8760) | an `Idempotency-Key` is forgotten this many hours after its first request |
| `STEWARD_SERVE_SESSION_TTL_DAYS` | unset (1–3650) | unset: sessions are kept until deleted; set: a session idle this many days is deleted (see Retention) |
| `STEWARD_SERVE_DRAIN_MS` | `30000` (0–600000) | how long a stop lets running runs finish |
| `STEWARD_SERVE_REQUEST_TIMEOUT_MS` | `30000` | the deadline to receive a whole request (headers and body) |
| `STEWARD_SERVE_MAX_CONNECTIONS` | `1024` | open connections per process |
| `STEWARD_SERVE_STALE_IF_ERROR_S` | `600` (0–3600) | Console auth: how long a known-good key keeps working while the Console can't be reached |

`STEWARD_SERVE_CONFIG` (or `--config`) names a JSON config entry instead of an entry file (see "The JSON config
entry" above); both at once refuse startup.

## Auth

- **`none`**: one local caller, loopback bind only. For development.
- **`static`**: `Authorization: Bearer <STEWARD_SERVE_KEY>`; one caller.
- **`console`**: serve keys made in the Console. Each key is checked with the Console's `POST /v1/serve/authorize`; an
  active answer is cached 60 s, an inactive one 5 s (by the key's SHA-256, never the key). While the Console can't be
  reached, a key that was active keeps working for `STEWARD_SERVE_STALE_IF_ERROR_S`; any other key gets
  `503 AUTH_UNAVAILABLE`. If the Console refuses this server's own key, requests get `503 SERVE_CONSOLE_AUTH`; if it
  answers for another project than `STEWARD_CONSOLE_PROJECT`, `503 SERVE_CONSOLE_PROJECT_MISMATCH` and `/readyz` is
  not ready. Each serve key is its own caller.
- **Serve keys need Console 0.9.0 or newer.** The authorize answer carries each key's own monthly budget (`keyBudget`)
  and limits (`limits`); serve never runs a key without them. An answer from an older Console (0.7.0–0.8.1) or one
  without readable blocks is not cached and answers `503 SERVE_CONSOLE_INCOMPATIBLE`; `/readyz` is not ready and the
  log says so once a minute until the Console is upgraded. The static key and `none` work with any Console.

## Budgets and per-key limits

- **Hard budgets refuse new runs.** A run create (native, OpenAI `POST /v1/responses`, or `resume`) answers
  `429 BUDGET_EXCEEDED` while the caller's serve key is at its hard monthly limit (`Retry-After` until the start of
  the next budget month, the key's `refusedUntil`) or the project is (until the period ends); both: the later one. A
  `$0` hard limit on a key refuses every run with it. The refusal comes before the rate limits: it uses no rate token.
- **The project budget** is the newer of the authorize answer's `budget` (at most 60 s old) and the Console exporter's
  budget guard, which serve turns on whenever it exports to a Console (also with the static key). The guard also denies
  model calls inside running runs while the project is at its hard limit (the run fails `BUDGET_EXCEEDED`).
- **The key's budget inside running runs:** while a key has live runs, serve keeps the key in memory (never logged;
  dropped with its last run) and re-authorizes it before a model call once its last answer is older than the authorize
  cache's 60 s: one Console call per key per 60 s, shared by all its runs. A run whose key turns out to be at its hard
  limit (from that refresh or from any newer request) is denied its next model call, until the refused month ends, so a
  long run stops at most about 60 s after the Console saw the key cross its limit. An older cached answer never undoes a
  newer hard state. When the refresh fails, the stale-if-error rules apply: the cached answer within
  `STEWARD_SERVE_STALE_IF_ERROR_S`, beyond it the last known state.
- **Local accounting closes the gap between answers.** The authorize answer carries the key's hard limit and the spend
  it counts. Serve adds the priced cost of every finished model call of the key's runs to a counter kept since that
  answer; once the answer's spend plus that counter reaches the hard limit, the key's runs are denied their next model
  call (`BUDGET_EXCEEDED`) and new runs are refused (`429`, `Retry-After` to the end of the month) at once, without
  waiting up to 60 s for the next answer. A newer answer replaces the counter (it counts what the Console received).
  The project's hard limit works the same way, from the newer of the authorize answer's `budget` and the exporter's
  budget guard, counting every run of this process (with or without serve keys, when serve exports to a Console).
  **Unpriced calls can't be counted** (a model without a price in your `prices`): they add nothing locally, as they
  add $0 in the Console. Other processes' spend reaches this one only through the Console's answers, and a call that
  finished just before an answer but was not yet exported is not in that answer's spend.
- **A key revoked while its runs are live stops them.** When that refresh finds the key inactive (revoked in the
  Console), each of its runs is denied its next model call and ends `failed` with `KEY_REVOKED` (`stopReason`
  `key-revoked`); serve drops the key from memory at once. This takes effect within about 60 s of the revoke. An
  unreachable Console never counts as a revoke.
- When the Console can't be reached, the last known state stands (fail open on budgets, closed on identity), as for the
  SDK's budget guard.
- **Per-key limits.** A key's `runsPerMinute` and `concurrentRuns` (set in the Console's Edit limits dialog) replace
  serve's per-caller `runsPerMinute` and `concurrentPerCaller` for that key; with a key's rate, the burst is at most
  that rate. When the JSON config entry sets the per-caller limit itself, **the stricter of the two applies** (the
  operator's cap for the process, the Console admin's cap for the key). The process-wide caps (`concurrentRuns`,
  waiters, streams) always apply. A change in the Console reaches serve within 60 s.

A caller sees only its own sessions and runs: another caller's id is `404`, never `403`. Keys and content are never
logged.

## The run API

Every route but `/healthz`, `/readyz` and `/v1/openapi.json` needs auth. Errors are `application/problem+json`
`{ type, title, status, code, detail }` with a fixed text per code. The recorded request/response pairs under
`contracts/run-api/v1/` are the contract; the OpenAPI document is checked against them.

| Route | |
|---|---|
| `GET /v1/agents` | the agents: name, description, `source` (`code` or `console`); for a Console agent, per request, the `version` runs use now (`"fallback"` plus `fallback: true` while serving the app's fallback) and `refusedVersion` when a newer version names a model the provider can't serve |
| `POST /v1/sessions` · `GET /v1/sessions` · `GET`/`DELETE /v1/sessions/{id}` | the caller's sessions; the list is newest first, `?limit=` (default 20, max 100) and `?cursor=` |
| `GET /v1/sessions/{id}/messages` | the session's user and assistant messages |
| `POST /v1/sessions/{id}/runs` | a turn in the session |
| `POST /v1/runs` | a run in a new session (`store: false`: no session, nothing stored) |
| `GET /v1/runs/{id}` · `GET /v1/runs/{id}/wait?timeoutMs=` | the run; `wait` holds until it ends or `timeoutMs` (max 55 s) |
| `GET /v1/runs/{id}/events` | stored events after `Last-Event-ID` (or `?after=`), then live |
| `POST /v1/runs/{id}/cancel` · `POST /v1/runs/{id}/resume` | cancel (idempotent); continue an interrupted run |
| `GET /v1/openapi.json` | the API's OpenAPI 3.1 document (no auth; static, nothing from the entry file) |

A run body is `{ agent, input, mode, waitMs?, store?, metadata? }`:

- **`wait`** answers `200` with the ended run. A stored run still going at `waitMs` (default and max 55 s) answers
  `202` with `Location: /v1/runs/{id}/wait` and `Retry-After`. An unstored run can't be fetched later, so its `wait`
  holds up to `STEWARD_SERVE_HOLD_MAX_S` (its wall is clamped to it) and always answers `200`.
- **`stream`** answers `text/event-stream`: `run.start`, `text.delta`, `tool.start`/`tool.end`, `model.start`/
  `model.end`, `approval.waiting`/`approval.settled`, `run.status`, `run.end`. Event ids mark stored boundaries; a client
  that drops reconnects to `GET /v1/runs/{id}/events` with `Last-Event-ID`. A comment ping every 15 s keeps proxies
  open; a stream ends at the run's wall plus 60 s.
- **`background`** answers `202` with the run; poll it, `wait` on it or join its events. Not with `store: false`.

One run at a time per stored session (`409 RUN_ACTIVE`, the same default as LangGraph's "reject" strategy).

**Idempotency.** Send `Idempotency-Key` on a create: a retry with the same key and body attaches to the first run
(same id, same answer) instead of starting another; the same key with another body is `422 IDEMPOTENCY_MISMATCH`.
Keys are per caller and kept 24 h. A `wait` whose client drops before the answer cancels its run when it had no key;
with a key the run goes on, so the retry attaches.

**Limits** (fixed in S2). Per caller: 60 runs a minute (burst 10), 4 running, 8 waiters, 16 streams; per process: 32
running runs, 512 waiters, 256 streams, 4 streams per run. Over a limit: `429 RATE_LIMITED` or `429 SERVE_BUSY` with
`Retry-After`, before anything is read or stored. Bodies over 1 MiB are `413`.

**Unstored runs** (`store: false`) run in their own in-memory session, never in a stored one. Their input, answer,
events and metadata are never written, and their Console events carry no content. A restart ends them `failed` with
`SERVE_RESTARTED`.

**Retention.** Once the server listens, then hourly (never two purges at once; a large purge yields between its
batches of 5,000 rows, so requests are answered meanwhile): a run's events 24 h after it ends, runs after 30 days, idempotency keys after
24 h — each set with its `STEWARD_SERVE_RETENTION_*` variable and named on the startup `retention:` line. Stored text
goes through the built-in redaction and your `hooks.redact` first.

**Sessions** are kept until deleted by default, as OpenAI's Conversations are: a session's transcript (its messages in
the session Storage) does not expire with its runs. Set `STEWARD_SERVE_SESSION_TTL_DAYS` to delete sessions idle that
long (idle: no run started or ended in it; a session never used ages from its creation), as LangGraph Platform's thread
TTL does. The purge (once the server listens, then hourly) deletes the transcript through the Storage's `deleteSession` (the session,
its child sessions, their messages) and drops it from `GET /v1/sessions`; it never deletes a session with a run that is
queued, running, waiting for approval or `interrupted`, nor one a run is using right now. A run admitted while its
session is being deleted gets `404`. Run rows keep their own retention, so `GET /v1/runs/{id}` still answers until they
age out. Notes and artifacts are not transcript and stay. `DELETE /v1/sessions/{id}` hides a session at once; with a TTL
its transcript goes once it is idle past it. An entry `storage` without `deleteSession` and a TTL set refuses startup
(`SERVE_CONFIG_INVALID`) rather than keep sessions silently.

## Proxies and timeouts

Put serve behind a proxy whose idle timeout is above the holds: 60 s for `wait` and streams (pings every 15 s), and
`STEWARD_SERVE_HOLD_MAX_S` plus 10 s for unstored waits. nginx's default 60 s is close to a 55 s `wait`; serve logs a
warning (once per caller per minute) when it sees the same body retried after a cut.

`STEWARD_SERVE_TRUST_PROXY` lists the proxies you run (`10.0.0.0/8,fd12:3456:789a::/48,127.0.0.1`). Only those peers
may set `X-Forwarded-For`, and only they skip the 64-connections-per-address cap. `true`, `*`, hop counts, host names,
zone ids, host bits set, IPv4 shorter than /8, IPv6 shorter than /32 and embedded-IPv4 ranges wider than an IPv4 /8 are
refused; IPv4-mapped peers are matched as IPv4.

Server limits: a whole request must arrive within `STEWARD_SERVE_REQUEST_TIMEOUT_MS` (a slow body gets `408`), headers
within 10 s; non-holding routes answer within 30 s (`503 SERVE_TIMEOUT`); idle sockets close after 60 s, keep-alive
72 s, 1,000 requests per socket.

## Stopping

On SIGTERM or SIGINT serve stops accepting work (`503 SERVE_DRAINING` with `Retry-After` and `Connection: close`),
answers parked waiters, tells streams (`run.status { draining: true }`), and lets running runs finish for
`STEWARD_SERVE_DRAIN_MS`. Runs still going then are stopped: stored ones become `interrupted` (resumable), unstored ones
`failed` with `SERVE_RESTARTED`; none ends `cancelled`. MCP servers close after the drain, so a run finishing during it
can still call them. One process per store: a second `steward serve` on the same store refuses with
`SERVE_STORE_LEASED`, naming the holder (`host:pid`) and when its lease ends (60 s after its last renewal). A holder
killed with `kill -9` on the same host is taken over at once (its pid is gone); a holder on another host is waited out.

**Under a supervisor, run the bin itself, not `npx` or an npm script.** Docker, Kubernetes and systemd with `KillMode=process`
(systemd's default signals the whole unit) send SIGTERM to the main process only. `npx`, `npm exec` and `npm start` run serve as
`sh -c '…'`, and on Debian and Ubuntu (the official `node` images, GitHub's Linux runners) that shell stays between npm
and serve (Debian's dash forks the `-c` command; macOS' `sh` replaces itself with it). npm passes the SIGTERM to its own
child only, the shell dies of it, npm exits, and serve never sees the signal: under Docker or Kubernetes it is then
killed without draining when the container's main process is gone; elsewhere it keeps running as an orphan. So the
supervisor starts the bin directly:

```sh
./node_modules/.bin/steward serve ./agents.ts                       # the service's command (systemd ExecStart, Procfile, …)
exec ./node_modules/.bin/steward serve ./agents.ts                  # last line of a shell entrypoint
```

```dockerfile
CMD ["./node_modules/.bin/steward", "serve", "./agents.ts"]
```

The Node.js Docker image's guide says the same of `npm start`
([docker-node best practices, "CMD"](https://github.com/nodejs/docker-node/blob/main/docs/BestPractices.md#cmd)): running
node directly "causes exit signals such as `SIGTERM` and `SIGINT` to be received by the Node.js process instead of npm
swallowing them". As the main process of a container, add Docker's `--init` (Compose: `init: true`), as the same guide
recommends for PID 1. In a terminal `npx @mainactordev/steward serve` is fine: Ctrl-C signals the whole foreground
process group, serve included. The package smoke test runs the command above and checks it drains and exits 0 on
SIGTERM.

## The image

`ghcr.io/mainactordev/steward-serve` runs serve in a container, for linux/amd64 and linux/arm64, from 0.17.0. It
carries the SDK of the same version: the package npm users get (its built `dist/` on Node 24.24, the production
dependencies of the repository's lockfile, no TypeScript loader), [tini](https://github.com/krallin/tini) as PID 1
running serve's bin directly, as the non-root user `node` (uid 1000). It serves the JSON config entry at
`/etc/steward/steward-serve.json`, listens on `0.0.0.0:8787` (so it needs a key or a Console: without one it refuses to
start with `SERVE_OPEN_BIND`) and keeps its data in `/data`.

| Tag | Points at | Moves |
|---|---|---|
| `X.Y.Z` | the release `vX.Y.Z` (the SDK's tag), tagged once both platforms passed the smoke test and npm has `X.Y.Z` | no |
| `X.Y` | the newest `X.Y.*` release | yes |
| `edge` | the newest `main` | yes |
| `sha-<commit>` | that commit's build on `main` | no |

There is no `latest`: pin a version, and for immutability its digest. Every image carries an SPDX SBOM per platform
(BuildKit's, inside the image index: `docker buildx imagetools inspect ghcr.io/mainactordev/steward-serve:0.17.0
--format '{{ json (index .SBOM "linux/amd64").SPDX }}'`) and a build-provenance attestation from this repository's
workflow, whose subject, the index digest, covers the SBOMs too:

```sh
gh attestation verify oci://ghcr.io/mainactordev/steward-serve:0.17.0 -R MainActorDev/steward
```

**Run it** with a JSON config (above; its `storage` on the volume) and a named volume for `/data`:

```json
{ "version": 1,
  "agents": [{ "name": "support", "systemPrompt": "You help customers with their orders.", "model": "fast" }],
  "models": { "version": 2, "defaultCombo": "default",
              "providers": [{ "id": "main", "kind": "openai", "baseUrl": "https://api.example.com/v1", "apiKeyEnv": "PROVIDER_KEY" }],
              "models": [{ "id": "fast", "provider": "main", "model": "some-model", "priority": 1, "enabled": true }],
              "combos": [{ "id": "default", "members": ["fast"], "strategy": "fallback" }] },
  "storage": "sqlite:/data/serve.db" }
```

```sh
export STEWARD_SERVE_KEY=$(openssl rand -hex 32) PROVIDER_KEY=…
docker volume create steward-serve-data
docker run -d --name steward-serve --stop-timeout 45 -p 127.0.0.1:8787:8787 \
  -e STEWARD_SERVE_KEY -e PROVIDER_KEY \
  -v "$PWD/steward-serve.json:/etc/steward/steward-serve.json:ro" \
  -v steward-serve-data:/data \
  ghcr.io/mainactordev/steward-serve:0.17.0
curl -s localhost:8787/healthz
```

Or with Compose:

```yaml
services:
  serve:
    image: ghcr.io/mainactordev/steward-serve:0.17.0
    ports: ["127.0.0.1:8787:8787"]
    environment:
      STEWARD_SERVE_KEY: ${STEWARD_SERVE_KEY}
      PROVIDER_KEY: ${PROVIDER_KEY}
    volumes:
      - ./steward-serve.json:/etc/steward/steward-serve.json:ro
      - steward-serve-data:/data
    stop_grace_period: 45s
    restart: unless-stopped
volumes:
  steward-serve-data: {}
```

- **Configuration** is the environment variables above (`STEWARD_SERVE_HOST` and `STEWARD_SERVE_PORT` are preset to
  `0.0.0.0` and `8787`), and the Console's (`STEWARD_CONSOLE_URL`, `STEWARD_CONSOLE_KEY`, `STEWARD_CONSOLE_PROJECT`)
  for serve keys. A provider key is named in the config by `apiKeyEnv` and passed with `-e`.
- **Storage.** `/data` is the working directory and belongs to uid 1000: a named volume inherits that; a bind-mounted
  directory must be writable by uid 1000 (`chown 1000:1000 ./data`). For Postgres set the config's `storage` (or
  `STEWARD_SERVE_STORAGE`) to its URL. One container per store: a second one on the same volume or database refuses
  with `SERVE_STORE_LEASED`.
- **An entry file** that imports nothing but `@mainactordev/steward` and Node's built-ins can run from the image too:
  mount it under `/app/agents/` (`/app` is the package root, so the import resolves) and name it as the command, e.g.
  `docker run … -v "$PWD/agents.ts:/app/agents/agents.ts:ro" ghcr.io/mainactordev/steward-serve:0.17.0 serve /app/agents/agents.ts`.
  JavaScript or TypeScript Node can strip (see the quick start). An entry with dependencies of its own belongs in your
  own image: install your project, start the bin itself (`CMD ["./node_modules/.bin/steward", "serve", "./agents.ts"]`,
  above) and run it with `--init`.
- **MCP servers** over stdio run inside the container: their command must exist there (`node` does; `npx -y …`
  downloads its package into `node`'s home, which goes with the container). An MCP server over HTTP needs nothing in the image.

**Stopping.** `docker stop` sends SIGTERM to tini, which passes it to serve (nothing else sits between them), and
serve drains as above: it stops taking work, lets running runs finish for `STEWARD_SERVE_DRAIN_MS` (30 s), stores the
rest `interrupted` and exits 0. Docker waits only 10 s by default before it kills the container, which cuts the drain
short (exit code 137; the runs still going become `interrupted` at the next start). Give it the drain plus margin:
`docker run --stop-timeout 45` or `docker stop -t 45`, Compose `stop_grace_period: 45s`, Kubernetes
`terminationGracePeriodSeconds: 45`; raise these with `STEWARD_SERVE_DRAIN_MS`. tini signals serve only (not its
process group), so MCP servers over stdio keep working through the drain and serve closes them afterwards; tini also
reaps any process they leave behind. The image's smoke test (`serve/smoke.sh`, on every pull request and on each
published digest) checks the process tree, a drain that lets a run finish (exit 0, `steward serve: stopped`) and a
drain cut at 1 s that leaves the run `interrupted` and resumable after a restart.

## Console

With `STEWARD_CONSOLE_URL`, `STEWARD_CONSOLE_KEY` (the project's ingest key) and `STEWARD_CONSOLE_PROJECT` (that key's
project id; the Console rejects events of another project, so serve refuses to start without it), every run sends its
telemetry to the Console. A run called with a Console serve key carries `caller.keyId` on all its events (spend per
key); a run called with the static key or without auth carries none. Content capture follows the project's setting,
except for unstored runs (`store: false`): their events go, their content never does. The run's stream shows
`model.start` / `model.end` (model, hop, status, usage, cost; no content), and the run object carries `usage` and
`cost` summed over every model call of the run (`priced: false` and `usd: null` when any call had no price).

**Console agents** (`{ console: { agentId, alias } }`) load their version from the Console and refresh it in the
background. Each run takes the version current at its start and keeps it (`agentVersion` on the run): the version's
prompt, model, tool allow-list and params; policy, budget and approvals come from the entry. A `fallback` serves until
the first load succeeds. With neither, a run is `503 AGENT_UNAVAILABLE` with `Retry-After: 5`.

**Approvals.** An agent's `approvals.tools` calls wait for a person's decision in the Console: the run is
`waiting_approval` and the stream shows `approval.waiting` / `approval.settled`. Each agent's own list applies; a call
serve can't place on a live run is gated.

## Models and params

Each run goes to **its agent's model**. With a model router (`createModelRouter`) as the entry's `provider`, an agent's
`model` is any enabled model or combo id of the registry, and each run takes the router's chain for that id when it
starts. Any other provider is one model and serves only its own `model`. An agent (or a Console agent's `fallback`)
whose model the provider can't serve makes `steward serve` refuse to start:

```
steward serve: SERVE_ENTRY_INVALID: agents.ts: agents.support: model "gpt-x": the provider serves only "mock-model" (use a model router for several models)
```

A Console agent's version is checked at each run start: a version naming a model the provider can't serve never runs.
Serve keeps using the last good version and logs once per version
(`serve.agent_version_unservable agent=… version=… model=… kept=…`); with no good version yet, the run is refused
`503 AGENT_UNAVAILABLE`.

A Console version's `params` reach every model call of the run. Serve checks them against what the provider sends for
the agent's model (`router.acceptedParams(model)`, or the adapter's `acceptedParams`): OpenAI-compatible `temperature`
(0–2), `top_p`, `max_tokens`, `presence_penalty` and `frequency_penalty` (−2–2), `seed`, `stop`; Anthropic
`temperature` (0–1), `top_p`, `top_k`, `max_tokens`, `stop`; a combo takes what all its members take. A key the
provider doesn't take, or a value of the wrong type or out of range, is dropped and logged once per agent and key —
the key, never the value: `serve.agent_param_dropped agent=writer key=top_k reason=unknown`. A `null` value is unset.

A **code agent** takes `params` too (`{ systemPrompt, model, params: { temperature: 0.2 } }`, in the entry file or the
JSON config). They are checked at startup against the same list, and a key the model doesn't take or a bad value
refuses startup instead of being dropped, because the file's author can fix it:

```
steward serve: SERVE_ENTRY_INVALID: agents.ts: agents.support.params.tone: not a parameter model "fast" takes
```

On the OpenAI adapter, a parameter the agent opts into with `callerParams` overrides the agent's own for that call.

## The OpenAI-compatible API

The same agents answer the OpenAI Responses API, so any OpenAI SDK works against serve (`baseURL: http://…/v1`, the
serve key as the API key). An agent's name is the `model`.

| Route | |
|---|---|
| `GET /v1/models` | the agents, as models (`owned_by: "steward"`) |
| `POST /v1/responses` | a run. Plain: holds until the answer (the agent's wall, clamped to `STEWARD_SERVE_HOLD_MAX_S`). `stream: true`: the Responses events with `sequence_number`. `background: true`: answers `queued` at once |
| `GET /v1/responses/{id}` | a stored response; `?stream=true&starting_after=N` streams a `background` + `stream` response again from event `N` |
| `POST /v1/responses/{id}/cancel` | cancels a background response |
| `DELETE /v1/responses/{id}` | deletes a finished response (its run, events and idempotency keys; the conversation keeps its items, as OpenAI does); `409 response_in_progress` while it runs or is interrupted |
| `POST /v1/conversations`, `GET`/`POST`/`DELETE /v1/conversations/{id}`, `GET`/`POST /v1/conversations/{id}/items`, `GET /v1/conversations/{id}/items/{item}` | conversations are serve sessions: create with up to 20 items, read, update `metadata`, delete (the transcript too; `409 conversation_locked` while a response runs or waits to resume there), list items (`limit`, `after`, `order`), add up to 20 items, read one. An item can't be deleted (`405`, `Allow: GET`): a run's input message is what resume reads, so a transcript only grows. Each items create takes one token from the caller's run-rate bucket (`runsPerMinute` / `burst`, shared with run and response creates; there is no separate write bucket), so `429 rate_limit_exceeded` with `Retry-After` past it |
| `GET /v1/models/{model}` | one agent as a model |

Every other OpenAI route (`/v1/chat/completions`, `/v1/embeddings`, `/v1/files`, `/v1/responses/{id}/input_items`, …)
answers `501 unsupported_endpoint`, and a method an adapter route doesn't take `405 method_not_allowed` with `Allow`:
never the `404` an existing resource could be mistaken for.

- **Input**: a string, or message items (`user` / `assistant`, a string or `input_text` parts; `input_image` as a
  base64 `data:` URL, up to 8 per turn). The last item is the turn; the ones before it are history. A picture serve
  can't take is refused with its own code and the exact `param` (`input[0].content[1].image_url`):
  `image_format_unsupported` (PNG, JPEG, GIF and WebP only), `invalid_image_data` (not valid base64),
  `image_url_unsupported` (a remote URL or file id: serve never fetches one), `too_many_images` (over 8),
  `image_in_history_unsupported` (pictures ride the last user message only). A picture goes only to a model that
  reads one: a registry model marked `image: true` (in a combo, the members so marked that are out of cooldown; never a
  blind member), or a provider whose `image` is `true`. When every such member is cooling down after failures, a picture
  turn answers `503 image_models_unavailable` (native: `MODEL_UNAVAILABLE`) at once, with `Retry-After` set to the
  shortest cooldown left, and nothing is sent to the cooling model. A text turn still skips the cooling member as before. Any other model answers `400 image_input_unsupported` with the picture
  as `param`. This is checked per run, so a Console version that switches the model takes effect at once; the
  startup line `images:` shows each agent's support (`per Console version` for Console agents).
  `input_image.detail`: `auto` (the default) is accepted everywhere; `low` and `high` reach an OpenAI-compatible
  model as `image_url.detail` and are refused (`unsupported_parameter`, `param` naming the field) where any reader of
  the run's model can't take them (Anthropic, Claude CLI); `original` has no Chat Completions equivalent and is
  refused the same way.
- **The agent owns its prompt, tools and sampling.** `instructions`, `temperature`, `top_p` and `max_output_tokens`
  are refused (`400 unsupported_parameter`, naming it) unless the agent lists them in `callerParams`; `tools`,
  `tool_choice`, `reasoning`, a non-text `text.format` and `text.verbosity` are always refused, and so are `function_call_output` items
  (`unsupported_input`): tools run on the server and never appear as output items. Any other field is refused as OpenAI
  refuses one it doesn't know (`400 unknown_parameter`, naming it), so a parameter you rely on is never dropped
  silently. Accepted and ignored: `user`, `parallel_tool_calls`,
  `truncation: "disabled"`, `stream_options`, `service_tier` (`auto`/`default`), `prompt_cache_key`,
  `safety_identifier`, `include` (none honoured yet).
- **Continuity**: `previous_response_id` continues that response's conversation (your own responses only, else `404
  previous_response_not_found`); naming an older response than the latest forks a new conversation with the history up
  to it. `conversation` (`"sess_…"` or `{ id }`) runs in a conversation. A conversation keeps `metadata` as OpenAI
  does: up to 16 string pairs, keys of at most 64 characters, values of at most 512.
- **`store: false`**: an unstored run: nothing is kept, `GET`, cancel and `previous_response_id` answer `404`, and
  `background` is refused.
- **Resuming a stream**: only a response created with `background: true` **and** `stream: true` can be streamed again,
  as OpenAI documents for background responses ("resume the stream by passing the last event's sequence_number as
  starting_after. You can't stream a response later if it was created without streaming"). Its events are numbered from
  the run's stored rows, so a resumed read gets the same numbers: its text arrives per stored row (up to 4 KiB or
  250 ms of text each), not per model delta.
- **The hold cut**: a plain create still running at `STEWARD_SERVE_HOLD_MAX_S` answers `status: "incomplete"`,
  `incomplete_details: { reason: null }`, the output so far and a vendor field `steward: { stopReason: "max_hold" }`
  (`reason` stays inside OpenAI's enum, so strict clients such as the Python SDK accept it). A run cut by a restart is
  `incomplete` with `steward.stopReason: "restarted"`. A cancelled streamed response ends with `response.incomplete`
  carrying `status: "cancelled"` (OpenAI's stream has no cancelled event).
- **Errors** are OpenAI-shaped (`{ error: { message, type, param, code } }`) with a fixed message per code:
  `model_not_found`, `previous_response_not_found`, `conversation_not_found`, `not_found` (404); `unknown_parameter`,
  `unsupported_parameter`, `unsupported_input`, `invalid_request`, and OpenAI's range codes (`decimal_above_max_value`,
  `decimal_below_min_value`, `integer_above_max_value`, `integer_below_min_value`) (400); `invalid_api_key` (401); `idempotency_mismatch` (422);
  `conversation_locked`, `response_finished`, `idempotency_answer_unavailable` (a keyed `store: false` replay whose
  answer is gone, e.g. after a restart) (409); `rate_limit_exceeded`, `server_busy`, `budget_exceeded` (429);
  `model_unavailable`, `image_models_unavailable` (with `Retry-After`), `server_shutting_down`, `auth_unavailable`, `server_timeout` (503); `server_error` (500).
- **Limits** are shared with the native API: a caller's runs, waiters and streams count the same through either.

The adapter's contract is recorded from the official client in `contracts/run-api/v1/openai/` and checked in CI with
the Python client's own models (`openai==3.76.1`).

## The TypeScript client

`@mainactordev/steward/serve/client` is a small typed client for the native run API: `fetch` plus an event-stream
reader, no other imports, so it also runs in a browser bundle or plain `node`.

```ts
import { serveClient, ServeApiError } from '@mainactordev/steward/serve/client';

const steward = serveClient({ baseUrl: 'http://127.0.0.1:8787', apiKey: process.env.STEWARD_SERVE_KEY });
const { run, httpStatus, location } = await steward.createRun({ agent: 'support', input: 'Where is my order?', mode: 'wait' }, { idempotencyKey: 'order-42' });
for await (const e of steward.streamRun({ agent: 'support', input: 'hi' })) {
  if (e.event === 'text.delta') process.stdout.write((e.data as { delta: string }).delta);
}
// after a dropped stream: steward.runEvents(runId, { lastEventId })
```

Methods: `listAgents`, `createSession`, `getSession`, `listSessions`, `deleteSession`, `sessionMessages`, `createRun`,
`runInSession`, `streamRun`, `streamInSession`, `getRun`, `waitRun`, `cancelRun`, `resumeRun`, `runEvents`, `openapi`.
A run answer carries `httpStatus` (`202`: still going, with `location` to wait on); an error status throws
`ServeApiError` with `status`, `code`, the problem body and `retryAfterS`. Every fixture of `contracts/run-api/v1/`
round-trips through it in the tests. For the OpenAI routes, use any OpenAI SDK.

## Restart and resume

Runs are stored (unless a request sets `store: false`), so a restart does not lose them:

- A stored run that was still **queued** starts again when the process comes back.
- A stored run that was **running** (or waiting for an approval) becomes `interrupted` with the code
  `SERVE_RESTARTED`. A graceful stop (SIGTERM) does the same for runs still going after `STEWARD_SERVE_DRAIN_MS`.
  An interrupted run never ends `cancelled`.
- `POST /v1/runs/{id}/resume` continues an interrupted run in its session: the run answers the session's last user
  message again. If its answer was already stored before the stop, the run ends with that answer and the model is not
  called.
- An **unstored** run (`store: false`) can't be resumed: its input lived in memory only. It ends `failed` with
  `SERVE_RESTARTED`, and `resume` answers `409 RUN_FINISHED`.

### Resuming on its own: `resumeOnRestart`

An agent can set `resumeOnRestart: true` to resume its interrupted runs at startup without a `resume` call. Resuming
runs the cut turn again, so a tool the turn already called may be called a second time. Serve therefore accepts
`resumeOnRestart` only when **every tool of the agent is safe to repeat**:

- a code tool with `permission: 'read'`, or
- a code tool marked `idempotent: true` in its `ToolDef` (a second call with the same args changes nothing more, for
  example an upsert keyed by the args).

**MCP tools never qualify**: serve can't know what an MCP server's tool does, and an MCP server's own hints are not a
guarantee. An agent with an MCP tool, or a `draft`/`act` code tool without `idempotent: true`, that sets
`resumeOnRestart` makes `steward serve` refuse to start:

```
steward serve: SERVE_ENTRY_INVALID: agents.ts: agents.support: resumeOnRestart needs every tool to be safe to repeat; "refund" (act) is not marked idempotent: true
```

Such agents can still be resumed by hand with `POST /v1/runs/{id}/resume`, after checking what the cut run already did.

### Why a run stopped: `stopReason`

Every run that stopped says why in `stopReason` (also in the `run.end` event): `answered`, `answered-at-wall`,
`budget-hop`, `budget-wall`, `budget-token`, `budget-console`, `provider`, `tool-invalid`, `hook-denied`, `key-revoked`
(the run's serve key was revoked; error code `KEY_REVOKED`), `hold-max`
(an unstored `wait` reached `STEWARD_SERVE_HOLD_MAX_S`; error code `SERVE_HOLD_MAX`), `cancelled`, `restarted` or
`internal`.

## Error codes

| Code | Status | |
|---|---|---|
| `UNAUTHENTICATED` | 401 | no key or an unknown one |
| `NOT_FOUND` | 404 | no such route, or a session or run of another caller |
| `VALIDATION` | 400 | a bad body or query |
| `BODY_TOO_LARGE` · `UNSUPPORTED_MEDIA_TYPE` | 413 · 415 | |
| `IDEMPOTENCY_MISMATCH` | 422 | the key was used with another body |
| `RUN_ACTIVE` · `RUN_FINISHED` | 409 | the session has a run going · the run already ended |
| `MODEL_UNAVAILABLE` | 503 | every model of the agent that reads images is cooling down after failures; `Retry-After` is the shortest cooldown left (reached by picture turns, which come through the OpenAI adapter today) |
| `RUN_ANSWER_UNAVAILABLE` | 409 | an `Idempotency-Key` replay of an unstored run whose answer this process no longer holds (after a restart): retry without the key |
| `RATE_LIMITED` · `SERVE_BUSY` · `BUDGET_EXCEEDED` | 429 | with `Retry-After` |
| `AUTH_UNAVAILABLE` · `SERVE_CONSOLE_AUTH` · `SERVE_CONSOLE_PROJECT_MISMATCH` | 503 | Console auth can't answer · refuses this server · answers for another project |
| `SERVE_CONSOLE_INCOMPATIBLE` | 503 | serve keys need Console 0.9.0 or newer (the key's budget and limits); `Retry-After: 30` |
| `AGENT_UNAVAILABLE` | 503 | a Console agent with no servable version yet (`Retry-After: 5`) |
| `SERVE_DRAINING` · `SERVE_TIMEOUT` | 503 | stopping · a non-holding route over 30 s |
| `INTERNAL` | 500 | |

On the run (not the response): `SERVE_RESTARTED`, `SERVE_HOLD_MAX`, `KEY_REVOKED`, and the loop's codes (`BUDGET_EXCEEDED`,
`PROVIDER_*`, `HOOK_DENIED`, …). Startup refusals print one line, `steward serve: <CODE>: <detail>`, and exit 1:
`SERVE_CONFIG_INVALID` (also every problem in a JSON config entry), `SERVE_OPEN_BIND`, `SERVE_ENTRY_INVALID`, `SERVE_MCP_CONNECT`, `SERVE_TOOL_NAME`,
`SERVE_TOOL_COLLISION`, `SERVE_STORE_LEASED`, `SERVE_NODE_UNSUPPORTED`.
