# Telemetry — events, hooks, cost (wave 0)

Every agent run can report what happened (the run, its model calls, its tool
calls), what each model call cost, and which project it belongs to. Hooks let
your app observe or intercept each model call and tool call. Nothing changes
for an app that doesn't turn it on.

Plan: `plans/20261215T064704Z-butler-ai-platform-plan.md`.

## Turn it on

```ts
import { createTelemetry, SqliteTelemetrySink, otlpHttpExporter, registerConversationApi } from '@mainactordev/steward';

const store = new SqliteTelemetrySink('./app.db');            // may be the same file as SqliteStorage
const otlp = otlpHttpExporter({ endpoint: 'http://localhost:4318' }); // optional: Langfuse, Phoenix, any OTLP collector

const telemetry = createTelemetry({
  projectId: 'my-chatbot',                                     // ^[a-z0-9][a-z0-9_-]{0,63}$ — checked here, at start
  observers: [store.observe, otlp.observe],
  prices: { 'gpt-4o-mini': { inputPerMTok: 0.15, outputPerMTok: 0.6 } }, // for providers used without the router
});

await registerConversationApi(app, { ...yourConversationDeps, telemetry }); // or runLoop(…, { telemetry, trace })
```

Where it is wired: `runLoop` (`telemetry`, `trace`), the conversation API
(`ConversationDeps.telemetry` — runs named `chat.turn`), the durable turn worker
(`EffectWorker`, runs named `acp.turn`), fan-out (`SupervisorDeps.telemetry` — children join the parent
trace under the `agent.spawn` tool span), workflows (`WorkflowDeps.telemetry`
— one `workflow.run` span per call; the trace id comes from the workflow run
id, so a paused and resumed run stays in one trace).

## Events (schema v1)

Plain JSON. Envelope: `v, ts, projectId, traceId (32 hex), spanId (16 hex),
parentSpanId?, runId, sessionId?, agent?, caller?`. Types: `run.start/end`,
`model.start/end`, `tool.start/end`, `workflow.start/end`. Each `*.end` repeats
`name` and carries `ms`, so a span can be built from the end event alone.

**`caller` (next release, schema v1 additive).** `trace: { caller: { keyId } }` stamps
`caller: { keyId }` on every event of the run and of the runs it starts (`agent.spawn`
children). Only a well-formed key id (16 lowercase hex, `CALLER_KEY_ID_RE`) is stamped; any
other value is dropped, counted in `telemetry.stats().invalidCallers` and logged once per
telemetry with the reason (never the value), through `createTelemetry({ log })` (default
`console.warn`). `steward serve` sets it for callers that use a serve key, so the Console can
charge usage to the key; the Console validates it before trusting it. Fixture:
`contracts/events/v1/caller.jsonl`.

**No content.** Events carry sizes (tool `argBytes`, `resultBytes`), error
codes and token counts — never message text, tool arguments or tool results.
Transcripts stay in `steward_messages`, linked by `sessionId`.

## Cost

- Providers now say what served a call: `ProviderResponse.served`
  (`model`, `kind`; the router adds `modelId`, `provider`, `attempts` and that
  member's `pricing`). On a fallback, the member that answered is the one
  priced.
- Usage: `cacheReadTokens` / `cacheWriteTokens` are parts of `promptTokens`.
  Events normalise to `{ input (uncached), cacheRead, cacheWrite, output }`.
- Prices are USD per million tokens: `ModelDef.pricing` in the registry, or
  `telemetry.prices[model]` for direct providers. Cache prices default to the
  input price.
- No price → `cost: { usd: null, priced: false }` — unknown, never 0.
- `bin/steward-prices.ts --from <litellm prices json> --registry models.json [--write] [--overwrite]`
  fills registry prices from a LiteLLM-format file you download. Steward ships
  no price data. Since 0.15.0 the file is read by `parseLiteLLMPrices` (below),
  so entries it refuses are never matched, and a file with more than 30,000
  entries is refused.

### Pricing without the barrel (SDK 0.15.0)

`@mainactordev/steward/telemetry/pricing` exports `costOf`, `normalizeUsage`,
`pricingFor`, the `PriceTable` and `Pricing` types and the LiteLLM parser,
without loading the package index (the loop, providers and the SQLite sink).
`@mainactordev/steward/telemetry/otel-names` exports `OTEL` and `OPERATION`.
Both are erasable TypeScript, so plain `node` loads them, and they hand out the
same objects as the package index. The Steward Console prices OpenTelemetry
spans with this `costOf` (same formula, same rounding to 1e-9 USD).

`parseLiteLLMPrices(json)` takes a parsed LiteLLM price file
(`model_prices_and_context_window.json`) and returns
`{ table: ReadonlyMap<string, Pricing>, skipped }`. It needs no registry and
reads no file. The file is treated as untrusted:

| Rule | What happens |
|---|---|
| Result | a `Map`, never a plain object (a `"__proto__"` key cannot change a prototype) |
| Names `__proto__`, `constructor`, `prototype`, empty names, control characters, more than 200 code points | entry skipped |
| A price that is not a finite number ≥ 0 (`1e400` in the file parses to `Infinity`), or above `PRICE_PER_MTOK_MAX` (1,000,000 USD per million tokens) | entry skipped |
| A cache price that is present but invalid | the whole entry is skipped (dropping only the cache price would bill cache tokens at the input price) |
| LiteLLM's documentation entry `sample_spec` (its prices are 0, so it would become a free model) | entry skipped |
| No usable input and output price (image, audio and per-second models, alias entries) | entry skipped |
| More than 30,000 entries (about 4× the real file: 7,774 entries, 6.3 MiB in December 2026) | `LiteLLMImportError` `IMPORT_TOO_MANY`, before any entry is read |
| Not a JSON object | `LiteLLMImportError` `IMPORT_INVALID` |

Per-token prices are converted to per-million without float dust
(`8e-7` → `0.8`). Error messages never quote a name or a value from the file.

### The cost rule: `isCostUsd` (SDK 0.15.0)

`isCostUsd(v)` (on `@mainactordev/steward/telemetry/events` and the index) is
the rule for a known `cost.usd` on the event wire: a finite number ≥ 0. It is
exactly what the Console's `/v1/events` schema accepts: `-0`, `5e-324` and
`1e300` pass; negative numbers, `NaN`, `±Infinity` and numeric strings do not.
It has no upper bound: a caller that needs one (the Console's OpenTelemetry
receiver caps a cost it keeps from a span) adds it on top.

## Hooks

Observers read events; a throwing observer is counted
(`telemetry.stats().observerErrors`) and never breaks the run.

Interceptors decide, in registration order (`modify` feeds the next; the first
`deny` stops):

| Hook | `deny` | `modify` |
|---|---|---|
| `beforeModelCall` | `LoopError` `HOOK_DENIED`, cause `hook-denied` | changes what is SENT on this call; the transcript keeps the original |
| `afterModelCall` | `LoopError` `HOOK_DENIED` (the span keeps the spent tokens) | replaces the message before it enters the transcript (streamed deltas already went out) |
| `beforeToolCall` | the tool does not run; the model sees `error: refused by <hook>: <reason>` | new arguments |
| `afterToolCall` | the tool ran; the model sees `error: result withheld by <hook>: <reason>` | new result |

Fail closed: a throw, an unknown action (a future `suspend`) or a malformed
`modify` value is a deny. Every decision is noted on the span.

**Deny codes.** A deny may name a `code` (`DenyCode`). At `beforeModelCall`
`BUDGET_EXCEEDED` and `KEY_REVOKED` (steward serve's key guard; cause
`key-revoked`) are kept in `model.end`, `run.end` and the `LoopError`; at
`beforeToolCall` (SDK 0.12.0) `BUDGET_EXCEEDED` and `APPROVAL_TOO_LATE` are kept
on the tool span (`tool.end` `errorCode` and the decision note). Any other code,
or a code at another hook point, counts as `HOOK_DENIED`.

A deny whose kept code is `BUDGET_EXCEEDED` may also return `budget`
(`BudgetDenyNote`, SDK 0.16.0): `{ state: 'hard', spentUsd, softUsd, hardUsd,
periodEnd }`, the budget the deny was decided on. The Console budget guard
sends its last known block. The note keeps a copy of those five fields only
when they are well-formed (finite USD ≥ 0, limits a number or `null`, an ISO
`periodEnd`); anything else is left out and the deny stands. `budgetDenyNote()`
(also on the `./telemetry/events` subpath) is that check. Under any other code
`budget` is dropped. The OTLP sink's `steward.hook.decisions` attribute carries
it inside the notes' JSON.

**Hook context (SDK 0.12.0).** Every hook gets `ctx.signal` and
`ctx.deadlineAt` (epoch ms). `deadlineAt` is the time the work must be done by:
the wall, or the wall minus the final-answer reserve (the value tools get);
the hooks of the final-answer call get the wall itself. `signal` aborts when
the caller stops the run or `deadlineAt` passes, so a hook that waits (an
approval, a policy lookup) ends with the run instead of holding it past its
wall. If a deciding `beforeToolCall` hook allows after a Stop or after the
work deadline, the loop does not run the tool: the span ends `denied` with
`ABORTED` or `BUDGET_EXCEEDED`. Code that builds a `HookCtx` by hand must now
set both fields. Every loop timer is clamped to Node's longest timer,
2^31−1 ms (about 24.8 days); a longer `wallMs` behaves as that ceiling instead
of failing after 1 ms as it did before 0.12.0.

**Passive interceptors** (`passive: true`) decide nothing. After every
deciding interceptor has run, and only when the call was allowed, each
passive one gets the final value (what was really sent, the arguments the
tool really receives). It is never awaited, its answer is ignored, it adds
no decision note, and a throw or a rejected promise is counted in
`telemetry.stats().tapErrors`, never a deny. Registration order does not
matter for them. The Console exporter's content capture is one
(`docs/console.md`, "Run content").

**No content in events.** Events carry sizes, codes and tokens, never
prompts, answers, tool arguments or results, and observers (the SQLite sink,
the OTLP exporter, `memorySink`, your own) never see content. Run content is
a separate item type (`ContentEvent`) that only the Console exporter builds
and sends, in its own body array; it never goes through `telemetry.emit`.
A store that meets an event type it does not know counts it as `skipped`
(`SqliteTelemetrySink.stats().skipped`) and writes nothing.

## The local store (`SqliteTelemetrySink`)

Tables `steward_spans` and `steward_usage` (idempotent migrations). Reads:

- `traces({ projectId, limit?, before? })` — newest root spans with the
  trace's model calls, tokens, cost (`null` when nothing was priced) and
  unpriced-call count.
- `trace(traceId)` — every span of a trace as a tree. A span whose end never
  arrived stays `open`.
- `usage({ projectId, from?, to?, groupBy: 'day' | 'model' | 'agent' })`.

## OTLP

`otlpHttpExporter` posts OTLP/HTTP JSON to `${endpoint}/v1/traces` with fetch
(no SDK). Attribute names live only in `src/telemetry/otel-names.ts`, because
the GenAI conventions are still "Development" stability; cost and cache
tokens ride under `steward.*`. Queue bounded (drop-oldest, counted); a down
collector is counted, never thrown. Verified against a local fake receiver,
not yet against Langfuse or Phoenix.

## Limits (wave 0)

- No content capture in traces (comes with redaction, wave 1).
- Streamed deltas are not intercepted.
- No Postgres telemetry sink yet.
- `agent.version` is reserved for wave 2 (versioned agents).
