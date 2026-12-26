# steward serve

`steward serve ./agents.ts` serves the agents an entry file exports over HTTP: sessions, runs that wait, stream or
run in the background, their events, cancel and resume. Runs and their events are stored (SQLite by default, or
Postgres), so a client can rejoin a stream and a restart doesn't lose a run.

This page covers stage S2 of the serve plan: the entry file, configuration, auth, the native run API (`/v1/…`) and the
operational rules. The OpenAI Responses adapter, the JSON config entry and the TypeScript client come in S3.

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
STEWARD_SERVE_KEY=$(openssl rand -hex 32) npx steward serve ./agents.ts
# steward serve 0.16.0: listening on http://127.0.0.1:8787
# auth: static
# …

curl -s localhost:8787/v1/runs -H "authorization: Bearer $STEWARD_SERVE_KEY" -H 'content-type: application/json' \
  -d '{"agent":"support","input":"Where is order 42?","mode":"wait"}'
```

`steward serve` needs Node 24.12 or newer (it refuses an older one with `SERVE_NODE_UNSUPPORTED`). The `steward` bin
runs the entry file under `tsx`, so it can be TypeScript. The startup lines name the auth mode, the Console, the
agents, the MCP servers, the storage (Postgres credentials masked) and the trusted proxies; never a key.

## The entry file

The default export is `defineServe({ … })` (a typed identity function). A missing default export, an unknown key or a
bad value refuses startup with `SERVE_ENTRY_INVALID` and the path of the first problem.

| Key | |
|---|---|
| `provider` | the model provider. A model router (`createModelRouter`) serves every enabled model and combo of its registry; any other provider serves only its own `model` |
| `agents` | by name (`^[a-z0-9][a-z0-9-]{0,62}$`): a **code agent** `{ systemPrompt, model, tools?, … }` or a **Console agent** `{ console: { agentId, alias }, fallback?, … }` |
| `tools` | a `ToolRegistry` of code tools; an agent's `tools` is its allow-list over these and the MCP tools |
| `mcpServers` | MCP servers by name (stdio or streamable HTTP, as `mcpTools` takes them); their tools are `<server>__<tool>` |
| `storage` | `sqlite:<path>` or `postgres://…` for sessions and runs; or a `Storage` instance for sessions (then name the run store with `runStore` or `STEWARD_SERVE_STORAGE`). Default SQLite under `./.steward/` |
| `runStore` | the run store when `storage` is a `Storage` instance |
| `hooks` | `interceptors`, `observers`, and `redact` (your redaction, run after the built-in patterns on every text serve stores) |

Every agent also takes `description` (shown by `GET /v1/agents`), `policy` (default read-only), `budget` (per run;
unset fields take the loop's defaults), `approvals: { tools }` (needs a Console), `exposeToolIO` (tool args and
results in the events; default off) and `resumeOnRestart` (below).

Startup also refuses an agent model the provider can't serve, approvals or a Console agent without a Console,
`resumeOnRestart` on an agent whose tools aren't all safe to repeat, an MCP server that can't connect
(`SERVE_MCP_CONNECT`, naming it), and two tools with the same name (`SERVE_TOOL_COLLISION`).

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
entry" below); both at once refuse startup.

## Auth

- **`none`**: one local caller, loopback bind only. For development.
- **`static`**: `Authorization: Bearer <STEWARD_SERVE_KEY>`; one caller.
- **`console`**: serve keys made in the Console. Each key is checked with the Console's `POST /v1/serve/authorize`; an
  active answer is cached 60 s, an inactive one 5 s (by the key's SHA-256, never the key). While the Console can't be
  reached, a key that was active keeps working for `STEWARD_SERVE_STALE_IF_ERROR_S`; any other key gets
  `503 AUTH_UNAVAILABLE`. If the Console refuses this server's own key, requests get `503 SERVE_CONSOLE_AUTH`; if it
  answers for another project than `STEWARD_CONSOLE_PROJECT`, `503 SERVE_CONSOLE_PROJECT_MISMATCH` and `/readyz` is
  not ready. Each serve key is its own caller.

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
`budget-hop`, `budget-wall`, `budget-token`, `budget-console`, `provider`, `tool-invalid`, `hook-denied`, `hold-max`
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
| `RATE_LIMITED` · `SERVE_BUSY` · `BUDGET_EXCEEDED` | 429 | with `Retry-After` |
| `AUTH_UNAVAILABLE` · `SERVE_CONSOLE_AUTH` · `SERVE_CONSOLE_PROJECT_MISMATCH` | 503 | Console auth can't answer · refuses this server · answers for another project |
| `AGENT_UNAVAILABLE` | 503 | a Console agent with no servable version yet (`Retry-After: 5`) |
| `SERVE_DRAINING` · `SERVE_TIMEOUT` | 503 | stopping · a non-holding route over 30 s |
| `INTERNAL` | 500 | |

On the run (not the response): `SERVE_RESTARTED`, `SERVE_HOLD_MAX`, and the loop's codes (`BUDGET_EXCEEDED`,
`PROVIDER_*`, `HOOK_DENIED`, …). Startup refusals print one line, `steward serve: <CODE>: <detail>`, and exit 1:
`SERVE_CONFIG_INVALID`, `SERVE_OPEN_BIND`, `SERVE_ENTRY_INVALID`, `SERVE_MCP_CONNECT`, `SERVE_TOOL_NAME`,
`SERVE_TOOL_COLLISION`, `SERVE_STORE_LEASED`, `SERVE_NODE_UNSUPPORTED`.
