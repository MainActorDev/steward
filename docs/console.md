# Steward Console — the SDK side

The Steward Console is a self-hosted server that stores and shows what your Steward apps do (runs, traces, cost) for several projects and several people. Its design is `docs/design/20261216T092837Z-steward-console.md`; the build plan is `plans/20261216T045901Z-butler-console-v1-plan.md`.

This page covers what lives in the Steward package, and the Console server as far as it is built (stages 1.2 and 1.3: scaffold, accounts, projects and keys).

## Send your events to a Console

```ts
import { createTelemetry, consoleExporter } from '@mainactordev/steward';

const exporter = consoleExporter({
  url: 'https://console.example.com/v1/events',   // the full ingest URL, path included
  key: process.env.STEWARD_CONSOLE_KEY!,          // stw_<keyId>_<secret>, created per project in the Console
});

const telemetry = createTelemetry({ projectId: 'my-chatbot', observers: [exporter.observe] });
// runLoop(…, { telemetry }), registerConversationApi(app, { …, telemetry }), workflows, fan-out — as in docs/telemetry.md

process.on('SIGTERM', async () => { await exporter.close(); process.exit(0); });
```

The exporter is an ordinary telemetry observer, so it can sit next to the SQLite sink and the OTLP exporter. It sends every start and end event (the Console's live view needs the starts). The Console takes the project from the key, never from the event: the `projectId` you give `createTelemetry` must be the key's project, or the Console rejects those events.

## Options

| Option | Default | Meaning |
|---|---|---|
| `url` | required | Full ingest URL (`…/v1/events`). Checked at construction: an invalid or non-http(s) URL throws a `TypeError` at app start. |
| `key` | required | The project key, sent as `Authorization: Bearer <key>`. Never written to a log line. |
| `batchSize` | 200 | Events per POST. |
| `batchBytes` | 512 KiB | Serialised events per POST, so a batch stays under the Console's 1 MiB body limit. |
| `flushMs` | 1000 | How long a partial batch waits before it is sent. A full batch goes at once. |
| `maxQueue` | 10,000 | Events kept in memory. Past it the oldest event (not in the POST in flight) is dropped and counted. |
| `timeoutMs` | 5000 | Per POST. A request that takes longer counts as a network error. |
| `content` | off | `true` or `{ redact?, holdBytes?, maxContentBytes?, skip? }`: capture run content (see "Run content"). Code only, never an environment variable. |
| `budget` | off | `true`: read the project's budget and stop model calls over the hard limit (see "Budget guard"). Code only. |
| `approvals` | off | `{ tools, redact?, pollWaitS?, onWait?, onSettle? }`: ask a person in the Console before the listed tools run (see "Approvals"). Code only. |
| `fetchImpl`, `sleep`, `now`, `random`, `log` | `fetch`, timers, `Date.now`, `Math.random`, `console.warn` | Test seams. |

## What each answer means

The exporter is the only retry layer between your app and the Console (the Console and its proxy do not retry). One POST is in flight at a time; a failed batch stays at the head of the queue.

| Console answer | What the exporter does |
|---|---|
| 2xx | Delivered. Items listed in the body's `rejected` array are counted as `rejected`, the rest as `sent`. |
| network error, timeout, 408, 429, 5xx (incl. the proxy's 502 while the Console restarts) | Retry the same batch after a full-jitter backoff: a random delay up to 1 s, 2 s, 4 s … capped at 60 s. A `Retry-After` header (seconds or an HTTP date, capped at 300 s) replaces the random delay. |
| 401 / 403 (key revoked or rotated) | Keep every event, retry every 60 s, set `stats().authFailing`, write at most one log line a minute. Delivery resumes as soon as the key works again. |
| 413 | Split the batch in half and retry. A one-event batch that is still too large is dropped and counted as `rejected`. |
| any other 4xx (404, 400 …) | The batch is malformed or the URL is wrong: drop it, count it as `rejected`, write one log line. |

The Console stores events idempotently (a span is keyed by project and span id), so a batch resent after a lost answer changes nothing.

## Stats

`exporter.stats()` returns:

| Field | Meaning |
|---|---|
| `queued` | Events in memory, including the batch in flight. |
| `sent` | Events the Console accepted. |
| `dropped` | Events lost on this side: queue overflow, an event that could not be serialised, events still queued when `close()` gave up. |
| `rejected` | Events the Console refused (malformed batch, per-item rejection, a single event over the size limit). |
| `batches` | POSTs answered 2xx. |
| `retries` | Failed attempts that are retried, auth failures included. |
| `splits` | 413 splits. |
| `authFailing` | The last answer was 401/403. |
| `lastStatus` | HTTP status of the last attempt; `0` = network error or timeout; `null` = nothing sent yet. |
| `contentState` | `disabled` (no `content` option), `unknown` (holding until the first answer), `on`, `off`, `unsupported`. |
| `contentHeld`, `contentQueued`, `contentQueuedBytes` | Content items waiting for the first answer; content items (and bytes) in the queue, not counted in `queued`. |
| `contentSent`, `contentRejected`, `contentDropped` | Content items accepted, refused by the Console (also in `rejected`), lost on this side (hold or queue overflow, still queued at `close()`). |
| `contentErrors`, `contentSanitized`, `contentSkipped`, `contentBatches` | Items dropped because your `redact` failed or capture failed; characters replaced by U+FFFD; items discarded because the Console said `off` / `unsupported`; content-only POSTs. |
| `budgetState`, `budgetChecks`, `budgetCheckErrors`, `budgetDenied` | See "Budget guard". |
| `approvalsRequested`, `approvalsApproved`, `approvalsDenied`, `approvalsEdited`, `approvalsExpired`, `approvalsCancelled`, `approvalErrors` | See "Approvals". |

Without the `content` option every `content*` field stays zero (`contentState: 'disabled'`); without `budget` and `approvals` their fields stay at `disabled` / zero.

Each POST also tells the Console the exporter's own `dropped` and `rejected` counts, the Steward version and a random per-process `instanceId`, so the Console can show losses per key.

## Shutdown

- `flush()` sends what is queued and resolves when it is delivered, or after an attempt fails (the exporter then keeps retrying in the background).
- `close(deadlineMs = 5000)` stops accepting events, sends what is queued (with one last attempt even in the middle of a backoff), and waits at most `deadlineMs`. Whatever is still queued then is counted as `dropped`.
- Every timer is unref'd: the exporter never keeps your process alive. Events still in memory when the process exits without `close()` (or crashes) are lost. At 10,000 events the queue holds about half a day to two days of traffic at roughly 100 runs a day.

The exporter follows the observer contract of `docs/telemetry.md`: it never throws into a run, and a run with it attached returns exactly what a run without it returns.

## Run content

Off by default. With it, a member can later open a model or tool span in the Console and read what went in and what came out. Two switches must both be on: the app's `content` option, and the project's content setting in the Console (Console 0.2.0 and later; an older Console never stores content).

```ts
const exporter = consoleExporter({
  url, key,
  content: { redact: (text) => text.replaceAll(/cust-\d{6}/g, '[customer]') }, // or `content: true`
});
const telemetry = createTelemetry({
  projectId: 'my-chatbot',
  observers: [exporter.observe],
  interceptors: [...yourInterceptors, ...exporter.interceptors],   // the capture is a passive interceptor
});
```

**What is captured** (one item per message or value, each `{ v: 1, type: 'content', kind, seq, role?, text, toolCalls?, toolCallId?, error?, bytes, truncated, redactions, sanitized }` plus the span's ids):

- `model.input`: what was **sent** to the model on that call, after your own interceptors changed it, **by position** in the list the provider received (`seq` = the index). Only what is new is stored: per run, and at a run's first call per session, the list is compared with the last captured one; a `system` message at position 0 is compared on its own (a system prompt that carries the time is stored again alone), and every message from the first position that differs is stored. When leading messages were not stored again, one `model.input.prefix` item (`prefixCount`, `prefixSpanId`, `prefixRunId`) names the call that holds them. A run without `sessionId` stores its first call in full. An item that never reached the Console (dropped, refused) makes the capture forget the run's and the session's list, so the next call stores everything again.
- `model.output`: the model's answer (text and tool calls).
- `tool.args`: the arguments the tool received, serialised before the tool runs (a tool that changes its arguments object does not change what is stored).
- `tool.result`: the tool's result (`error: true` when the tool failed).
- Images become `[image: <name>]` placeholders; picture bytes never leave the app. Denied calls are not captured, nor tools run inside the `claude-cli` provider.

The hooks only take a snapshot; sanitising, redaction and cutting run on the next turn of the event loop, so the provider call never waits for them. `flush()` and `close()` finish that work first.

**Redaction, in this order** (none of it can be turned off; the Console runs the built-ins again and then the project's own rules):

1. Sanitise: U+0000 and unpaired surrogates become U+FFFD (`sanitized` counts them).
2. Built-in classes, replaced by `[REDACTED:<class>]`: `private_key` (PEM, also a key cut before its END line), `bearer` (`Bearer` / `Basic` headers), `api_key` (known prefixes: OpenAI and Anthropic `sk-`, Stripe, AWS `AKIA`/`ASIA`, GitHub, Slack, Google `AIza`, GitLab, npm, Hugging Face, Steward `stw_`), `jwt`, `credential` (quoted `password` / `secret` / `api_key` / `token` assignments and `SOME_SECRET=value` lines, values of 6–1,024 characters), `card` (13–19 digits with a card-network prefix and a valid Luhn check). Text that holds a backslash is also searched with one level of string escapes (`\n`, `\"`, `\\` …) undone, so a value inside JSON tool arguments is found too.
3. Your `redact(text, info)` function, on the already-redacted text (`info` names the kind, run, span, role or tool). If it throws or returns anything but a string, the item is dropped and counted in `contentErrors`: it is never sent unredacted.

**Known limits.** About 1 in 10 random 16-digit numbers that start with 4 passes the Luhn check and is redacted as a possible card. Misses: secrets without a known shape (use your `redact` function or a project rule); a secret split across two messages or two tool calls; credential values longer than 1,024 characters; a value only your function (or a project rule) matches that the 64 KiB cut splits (the cut prefers whitespace, which makes this rarer, not impossible); `\uXXXX` escapes are not undone.

**Size.** Built-ins run on the first 73,728 characters (the window W); a longer text keeps only its first W − 4,096 characters plus markers that start there, so no fragment of a value that crosses the window edge is kept. Then each serialised item is cut to at most 65,536 bytes (`text` first, then tool-call arguments, longest first), never inside a marker and never between the two halves of an emoji; `truncated` says so and `bytes` keeps the original size.

**Hold until the Console answers.** Nothing is sent before an answer says the project stores content. Until the first answer, items wait in memory (`holdBytes`, default 4 MiB; past it the oldest is dropped and counted). Every 2xx answer carries `content: 'on' | 'off'`, and the exporter re-reads it each time: `on` sends the held items in order; `off` discards them and stops capturing (your `redact` function is not called again until an answer says `on`); no field at all (a Console older than 0.2.0) means `unsupported`: nothing is captured or sent, and one log line says so. Content shares the exporter's queue with events but has its own cap (`maxContentBytes`, default 8 MiB); any overflow drops the oldest content item first and an event only when no content item is queued. Content goes in the body's own array, `{ events, content, exporter }`, which a Console older than 0.2.0 ignores; a content-only POST has `events: []`.

| SDK | Console | Result |
|---|---|---|
| ≤ 0.9.0 (no content) | 0.1.x or 0.2.0 | unchanged |
| 0.10.0, `content` not set | any | unchanged: no interceptor, the body has no `content` array |
| 0.10.0, `content` set | 0.1.x | the first answer has no `content` field → `unsupported`: nothing sent, one log line |
| 0.10.0, `content` set, state `on` | 0.2.0 rolled back to 0.1.x | the next batch's `content` array is ignored (nothing stored); its answer sets `unsupported` |
| 0.10.0, `content` set | 0.2.0, project content off | `off`: nothing captured after the first answer; anything in flight refused `CONTENT_OFF` |
| 0.10.0, `content` set | 0.2.0, project content on | stored, redacted by the SDK and again by the Console |

The off switch is exact: a run with `content` set and a run without it give the same results, the same telemetry events and the same posted events (`test/console-content-twin.test.ts`).

**Skip a run's content (next release).** `content.skip(ctx)` is asked once per run, at its `run.start` (or at its first captured call when the exporter does not observe events), with `{ runId, traceId, sessionId?, agent? }`. `true` sends no content item of that run; its events still go. A throw, or any answer other than `true`/`false` (an `async` function returns a promise), counts as `true` and is logged once: when in doubt, nothing is sent. A run started by a skipped run (`agent.spawn`) has its own `run.start`; skip it by `traceId`. `steward serve` uses this for runs a caller asked not to store.

### On the Console (0.2.0)

**The switch and retention.** Each project has `contentEnabled` (off by default; existing projects stay off after the upgrade) and `retentionContentDays` (default 30, or the project's span days when those are fewer; never more than the span days: a `PATCH` that would break this, either way, answers 400 `RETENTION_CONTENT_TOO_LONG`). Admins change both with `PATCH /api/projects/<id>`; each change is audited. The hourly retention job deletes content older than its project's content days, counted from when the Console **received** it (an app clock that is off cannot keep content longer).

**What the Console does with each item.** Content travels in the body's `content` array (never inside `events`: a `type: 'content'` item there is refused `CONTENT_UNSUPPORTED`). For a project with content on, the Console sanitises it again (U+0000 and lone surrogates become U+FFFD), runs the same built-in classes as the SDK, then the project's own rules, cuts the item to 64 KiB again if markers made it longer (`truncated`), and stores it once per `(span, kind, seq)`; a resent batch changes nothing. Every 2xx answer carries `content: 'on' | 'off'` and `contentRejected: [{ index, code }]` (indexes into `content`); the batch's events are stored whatever happens to its content. Content codes, counted per key like other refusals and shown in key health (`contentRefused24h`):

| Code | Meaning |
|---|---|
| `CONTENT_OFF` | the project's content is off (counted once per distinct item, however often it is resent) |
| `CONTENT_UNSUPPORTED` | an unknown content version, or content inside `events` |
| `CONTENT_DELETED` | the item's run (or its session, or the project's content) was deleted; see below |
| `REDACTION_FAILED` | a project rule did not finish in time on this batch, or the worker crashed; the rule is named on the System page |
| `REDACTION_BUSY` | no redaction worker became free in time because another project's slow rules held them |
| `REDACTION_BUDGET` | this project used its redaction time for the last minute |
| `TOO_LARGE`, `INVALID_EVENT`, `PROJECT_MISMATCH` | as for events |

**Project rules.** `PUT /api/projects/<id>/redaction-rules` (admins) with `{ rules: [{ name, pattern, flags }] }`, at most 50. `name` is lower case (`a-z0-9_-`, up to 64 characters, unique), `pattern` a JavaScript regular expression of 1–512 characters, `flags` `''` or `'i'`; a match becomes `[REDACTED:rule:<name>]`. Saving checks each rule on a separate rule-check worker against a self-test set: `RULE_INVALID` (does not compile), `RULE_MATCHES_EMPTY`, `RULE_TOO_SLOW` (took too long on the self-test set; a slow rule being saved never delays ingest), `TOO_MANY_RULES`. The save is audited with the old and new lists, and clears the project's redaction failure. Members see the rules (patterns included) in `GET /api/projects`: a rule is a pattern, not a secret; do not put secret values in a rule.

**Slow rules never stall other projects.** Rules run on a small pool of worker threads, never on the Console's event loop. Settings: `STEWARD_CONSOLE_REDACT_WORKERS` (1–4, default 2), `STEWARD_CONSOLE_REDACT_DEADLINE_MS` (default 1,500: per batch, counted from its start in a worker; a batch over it is stopped, its content refused `REDACTION_FAILED` naming the rule that was running, and the worker replaced), `STEWARD_CONSOLE_REDACT_BUDGET_MS` (default 15,000: worker time per project per rolling minute; over it, `REDACTION_BUDGET`) and `STEWARD_CONSOLE_REDACT_QUEUE_MS` (default 2,000, at least the deadline + 250: the longest a batch waits for a worker; over it, `REDACTION_BUSY`). Each project runs one batch at a time; a free worker goes first to the oldest batch of a project with no recent failure, and projects with a recent failure share at most all workers but one, so a well-behaved project always finds a worker. When a project's content is refused `REDACTION_BUSY`, the blame goes to the failing projects holding the workers, never to the project that waited. The System page (`/api/system`, `redaction`) lists the failing projects and the ones causing waits, with their counts, and a `REDACTION_LIMITED` banner names them until an admin saves their rules; it never names a project that only waited. Its events per minute and key health now count content items too.

**What members see.** `GET /api/projects/<id>/spans/<spanId>/content` answers one state: `shown` (also when content was turned off afterwards: what is stored stays readable until it expires or is deleted), `off`, `none` (on, but nothing arrived for this span), `expired`, `deleted` (by a run or session delete: when and by whom) or `purged` (the project's content was deleted). Items come in `kind, seq` order, at most 200 items or 1 MiB of text per page; `next` is the cursor for the next page (`?cursor=`); the text is exactly what was stored. Reading content is not audited.

**Deletes** (admins; each names its counts first through a preview members may open, needs the id typed as `confirm`, and is audited):

- **A run:** `DELETE /api/projects/<id>/runs/<runId>/content` deletes the content of the run and of every sub-run under it, not the spans.
- **A session:** `DELETE /api/projects/<id>/sessions/<sessionId>/content` deletes the content of every run of the session that had started by then.
- **The whole project:** `DELETE /api/projects/<id>/content` deletes all of the project's content.

A deleted run's content is refused `CONTENT_DELETED` from then on, also when an exporter resends an older batch, when content arrives late, and for sub-runs that start afterwards under a deleted run (however deep, in whatever order a batch holds them). Content of a run of a deleted session is refused when the run started at or before the delete; a new run of the session is stored. After a project delete, content re-sent for the project's earlier runs is refused; new runs are stored. These delete records are kept as long as the project keeps content, at least 30 days (by when the delete was made), then removed by the hourly retention job.

**Backups.** Daily and pre-migration dumps hold content as it was when they were taken, deleted content included. While backups run, both kinds are kept at most `STEWARD_CONSOLE_BACKUP_KEEP` days (14 by default): after each **successful** dump, older ones are removed (the newest daily dump never; if backups stop, the last good dump is kept until they resume), so deleted content can live that many more days in backups. The off-server copy follows your own retention. `steward-console restore` re-applies content deletes made after the dump, read from the current database before it is replaced; when that database cannot be read (a lost disk), the restore says so and those deletes are not re-applied.

## Budget guard (SDK 0.11.0)

A project can have a monthly soft and hard limit in USD on the Console (Console 0.3.0). With `budget: true` the exporter reads the project's budget state, and its `steward.budget` interceptor stops model calls while the project is over its **hard** limit:

```ts
const exporter = consoleExporter({ url, key, budget: true });
const telemetry = createTelemetry({ projectId: 'my-app', observers: [exporter.observe], interceptors: [...exporter.interceptors] });
```

A stopped call ends the run with `LoopError` code `BUDGET_EXCEEDED` and cause `budget-console` (the hop, token and wall budgets use `budget-hop`, `budget-token` and `budget-wall`). `model.end` has `status: 'denied'`, `errorCode: 'BUDGET_EXCEEDED'` and a decision note with `code: 'BUDGET_EXCEEDED'`; `run.end` has `errorCode: 'BUDGET_EXCEEDED'`. Since SDK 0.16.0 the note also carries `budget`: the state, the spend and the limits the guard decided on, from its last known budget block at the moment of the deny (`{ state: 'hard', spentUsd, softUsd, hardUsd, periodEnd }`, USD as numbers, a limit `null` when unset). The Console draws them in the denied span's details; spans from older SDKs show the reason text instead. The conversation API settles such a turn as a failed turn with code `BUDGET_EXCEEDED` and the error "Model calls are stopped by the project's budget". It is not treated as running out of runway: nothing is stashed to resume from. The deny reason names the limit and the period, never the key.

**Where the state comes from.** Every 2xx answer to the exporter's POST carries a `budget` block (`state`, `spentUsd`, `softUsd`, `hardUsd`, `periodStart`, `periodEnd`), so the state is at most one flush old. At the first model call of a run the guard also asks `GET /v1/budget` (same key, 1 s timeout) when the state is `unknown` (a process that has not heard from the Console yet), older than 60 s, or `hard`. Only one such request is in flight at a time, and while the state is `hard` at most one is sent per 10 s, so an app that keeps starting runs while blocked does not use up its key's rate limit. The period is the calendar month in UTC.

**States** (`exporter.budget.state`, also `stats().budgetState`):

| State | Meaning | Model calls |
|---|---|---|
| `disabled` | No `budget` option. | allowed |
| `unknown` | No answer yet, or the period of the last answer has ended. | allowed |
| `none` | The project has no limits. | allowed |
| `ok` / `soft` | Under the soft limit / over the soft limit, under the hard limit. | allowed |
| `hard` | At or over the hard limit. | **denied** |
| `unsupported` | The Console has no budgets (0.2.x: no `budget` block, `GET /v1/budget` answers 404). | allowed |

`exporter.budget` also shows `spentUsd`, `softUsd`, `hardUsd`, `periodEnd` and `checkedAt` (epoch ms of the last answer). `stats()` adds `budgetChecks` (GETs made), `budgetCheckErrors` (GETs that failed) and `budgetDenied` (calls stopped). The exporter logs one line when the state changes, never one per call.

**Fails open on the last known state.** When the Console cannot be reached (network error, timeout, 5xx), the guard keeps the last state it heard: `ok` keeps allowing and `hard` keeps denying. One exception is a `hard` state from a month that has ended: it reads as `unknown` and calls go through until the Console answers, so an offline Console never blocks a new month. A process that has never heard from the Console allows calls. **401 and 403 also leave the state unchanged:** after a key is revoked or the project is deleted, a last known `hard` keeps blocking until the period ends, and a last known `ok` keeps allowing. `stats().authFailing` tells you why. Once the Console has sent a budget block, an answer without one (the Console could not compute the spend) keeps the last state. A `GET /v1/budget` answer must be `{ "budget": { … } }`; anything else counts as a failed check.

**Compatibility.**

| SDK \ Console | 0.2.x | 0.3.0 |
|---|---|---|
| 0.10 | as before | the `budget` block in the answer is ignored; no stop |
| 0.11 without `budget` | as before (no GET, same body) | same; the block is ignored |
| 0.11 with `budget` | state `unsupported` (logged once), calls allowed; the 404 GET is repeated at most once per 60 s, at a run's start | full guard |

Console 0.2.x also stores `BUDGET_EXCEEDED` spans and the decision note's `code` as sent. Every Console keeps the note's `budget` (SDK 0.16.0) as sent too: unknown event fields are stored, so no Console upgrade is needed to receive it.

Without `budget`, the exporter, its body and its interceptors are exactly what they were in 0.10.0 (a twin test compares the two).

## Approvals (SDK 0.12.0)

Some tools should not run until a person says yes: sending an email, paying, deleting. With `approvals` the exporter adds the deciding interceptor `steward.approvals`: a call to a listed tool waits for an admin's answer in the Console's approvals inbox (Console 0.4.0), and the tool runs only when it is approved in time.

```ts
const exporter = consoleExporter({
  url, key,
  approvals: { tools: ['send_email', 'refund'] },          // or (tool, args) => boolean
});
const telemetry = createTelemetry({
  projectId: 'my-app',
  observers: [exporter.observe],
  interceptors: [...myPolicies, ...exporter.interceptors], // put it LAST: your own policies deny before a person is asked
});
await runLoop(system, user, { provider, tools, telemetry, budget: { wallMs: 30 * 60_000 } }); // see "How long a call can wait"
```

| Option | Default | Meaning |
|---|---|---|
| `tools` | required | Tool names, or `(tool, args) => boolean` (it gets a copy of the args; a throw denies the call). Other tools are untouched: no request, no wait. |
| `redact` | none | Your own redaction of the args shown to the approver, after the built-ins (the same contract as `content.redact`). |
| `pollWaitS` | 25 | Seconds each long-poll asks the Console to hold (0–25). |

A bad option throws a `TypeError` when the exporter is created.

**What the approver sees.** The args as JSON text after the built-in redaction (bearer tokens, API keys, JWTs, private keys, credentials, card numbers) and your `redact`, cut to 64 KiB. Nothing is sent when redaction fails: the call is denied. The Console runs its own redaction rules over the text again. An approver can approve, deny with a reason, or edit the args (only when nothing in them was redacted or cut: an edit of `[REDACTED:bearer]` would send the marker to the tool).

**What the model sees.**

| Outcome | The tool | Observation (`error: refused by steward.approvals: …`) | Tool span |
|---|---|---|---|
| approved | runs with the original args | (the tool's result) | `ok` |
| edited | runs with the edited args | (the tool's result) | `ok`, decision `modify` |
| denied | does not run | `denied by <approver>: <reason>` | `denied`, `HOOK_DENIED` |
| no answer in time, or the Console says `expired` | does not run | `approval timed out` | `denied`, `HOOK_DENIED` |
| an answer that arrives after the deadline | does not run | `approval timed out` | `denied`, `APPROVAL_TOO_LATE` |
| the run is stopped while waiting | does not run | `aborted` (the run ends `ABORTED`) | `denied`, `HOOK_DENIED` |
| cancelled in the Console | does not run | `approval cancelled` | `denied`, `HOOK_DENIED` |
| the Console refuses (no approvals routes, bad key, …) | does not run | `approvals unavailable: <status>` | `denied`, `HOOK_DENIED` |

**Fails closed.** This is the opposite of the budget guard on purpose: a gated tool never runs without a person. 400, 401, 403, 404, 409 and any other refusal, an unreadable answer, an unknown state, a failing `redact` or `tools` function, and `exporter.close()` during a wait all deny the call. Each class is logged once per exporter, never with the key. Network errors, 5xx (the Console restarting or its waits full) and 429 are retried, honouring `Retry-After`, with a backoff from 250 ms to 4 s, until the call's deadline.

**How long a call can wait.** The deadline is the run's work deadline (`ctx.deadlineAt`: the wall, or the wall minus the final-answer reserve). The SDK asks the Console to expire the approval 1 s before it (`expiresInMs`, at most 30 minutes, computed again for every retry), and the Console judges expiry on its own clock. An approve that reaches the app after the deadline is not used: the tool does not run, the span says `APPROVAL_TOO_LATE`, and the SDK tells the Console (`DELETE /v1/approvals/:id?reason=too_late`), so the inbox shows "approved, too late: not run". When the deadline ends a wait, the SDK sends the same report without waiting for it, in case an approve was on its way (the Console ignores it for a row that was not approved). With the default 10-minute `wallMs` a call can wait at most what is left of those 10 minutes: **raise `wallMs` for slow approvers** (and keep `maxHops`/`maxTokens` as they are). `wallMs` is capped at 2^31−1 ms (about 24.8 days), Node's longest timer.

**Stop and restarts.** Stopping a run (its `AbortSignal`) ends the wait at once: the SDK cancels the approval (`DELETE /v1/approvals/:id`, at most 1 s) and the tool does not run. Closing the exporter (`exporter.close()`, a graceful shutdown) while a call waits does the same: the SDK cancels the approval, so no one is asked about a call that can no longer run, and denies the call with `approvals unavailable: exporter closed`. **A restarted app does not resume a wait.** Runs live in memory: a process that dies while waiting leaves its approval pending until it expires (the inbox marks it "app gone"); a decision on it is recorded but runs nothing. The restarted app's run has new run and span ids and asks again with a new approval.

**How long args are kept.** The Console keeps an approval's args, edited args and reason as run content: as long as the project keeps content, at most 30 days after the decision (or expiry), and 30 days when the project's content storage is off. The deny reason is also in the run itself (the tool span's decision note, "denied by <approver>: <reason>"), which follows the project's span retention ("Approvals on the Console" below).

**Knowing a call waits (next release).** `onWait(info)` is called once when a gated call starts waiting for a person (the Console has the row): `{ approvalId, tool, runId, spanId, traceId, sessionId?, expiresAt }` (ISO, the SDK's clock), never the args. `onSettle(info)` is called once when that wait ends, with the same ids and `outcome`: `approved`, `edited`, `denied`, `expired` (every timeout, `APPROVAL_TOO_LATE` included), `cancelled` (Stop, or cancelled in the Console) or `error` (a refusal, an unreadable answer, the exporter closing). Neither is called when no row was created (no person was asked). A callback that throws or returns a rejected promise is logged once per callback and never reaches the run. `steward serve` uses them for its `waiting_approval` run state and its `approval.waiting` / `approval.settled` stream events.

**Stats.** `approvalsRequested` (approvals the Console accepted), `approvalsApproved`, `approvalsDenied`, `approvalsEdited`, `approvalsExpired` (every timeout, too-late answers included), `approvalsCancelled` (Stop or cancelled in the Console), `approvalErrors` (calls denied because approvals were unavailable or failed).

**Compatibility.**

| SDK \ Console | 0.3.0 | 0.4.0 |
|---|---|---|
| 0.11 | as before | as before (no approvals) |
| 0.12 without `approvals` | as before | as before |
| 0.12 with `approvals` | every gated call is denied `approvals unavailable: 404` (logged once); other tools run | full |

Without `approvals` the exporter adds no interceptor and a run is the same as without it (a twin test compares the two). The approvals requests are independent of the event queue: an approval never waits behind a batch.

## Agent versions

Needs SDK 0.13.0 and Console 0.5.0. An admin keeps an agent's system prompt, model, tool allow-list and parameters in the Console as numbered, immutable **versions**, and points named **aliases** (`prod`, `canary`, …) at them. The app reads the version an alias points at with `agentLoader`, and stamps it on every event of the run, so the Console's runs list and traces say which version ran.

```ts
import { agentLoader, allowTools, runLoop } from '@mainactordev/steward';

const prod = agentLoader({ url: 'https://console.example.com', key: process.env.STEWARD_CONSOLE_KEY!, agentId: 'support-bot', alias: 'prod', fallback });
await prod.ready();                                   // at app start: the first version, or the fallback, or an AgentLoadError
const snap = prod.current()!;                         // per run: take ONE snapshot …
await runLoop(snap.config.systemPrompt, message, { provider, telemetry, tools: allowTools(myTools, snap), trace: { agent: snap.agentRef } });
process.on('SIGTERM', async () => { await prod.close(); /* … */ });
```

| Option | Default | Meaning |
|---|---|---|
| `url` | required | The Console **base** URL (`https://console.example.com`, a path prefix allowed), not the exporter's `/v1/events` URL. A URL ending in `/v1` or `/v1/events`, a query, a fragment or credentials in it throw a `TypeError`. |
| `key` | required | A project key (the same kind as the exporter's). Never written to a log line. |
| `agentId` | required | `^[a-z0-9][a-z0-9._-]{0,127}$`; anything else throws a `TypeError` at construction (a typo fails at start, not as "not found"). |
| `alias` | required | `^[a-z][a-z0-9-]{0,31}$`; same check. |
| `fallback` | none | `{ systemPrompt, model, tools, params }` used when the first read gets no usable answer (below). Checked against the version limits at construction. |
| `refreshMs` | 60,000 | How often the alias is read again, ±10 % jitter. Clamped to [15,000, 2³¹−1]; `NaN` or `Infinity` throw a `TypeError`. |
| `fetchImpl`, `now`, `random`, `log` | `fetch`, `Date.now`, `Math.random`, `console.warn` | Test seams. |

**A snapshot.** `ready()` and `current()` return one deep-frozen object: `{ agentId, alias, version, config, agentRef, source, loadedAt }`. `version` is the version number as a decimal string (`"7"`) or `"fallback"`; `agentRef` is `{ id: agentId, version }` of that same config; `source` is `console` or `fallback`. The snapshot, its `config`, `config.tools`, `config.params` and `agentRef` are all frozen: `snap.config.tools.push('x')` throws instead of widening the allow-list of every later run. `current()` is `null` before `ready()` has resolved.

**One snapshot per run; a run keeps its version.** Take `current()` once when a run starts and use both halves of that one object: the prompt, model, tools and params from `snap.config`, the stamp from `snap.agentRef`. A refresh replaces the loader's snapshot with a new object; a snapshot already handed out never changes. So a run started on version 7 uses v7's prompt and its events say `"7"` to the end, even when an admin moves the alias to 8 halfway through; the next run gets 8. Do not call `current()` again inside a run (for example per model call): the second call can return a newer version than the prompt the run started with.

**The loader does not apply the config.** It only reads it. Your code passes `snap.config.systemPrompt` to `runLoop`, picks the model named by `snap.config.model` (for example from your model router), filters your tools with `allowTools(myTools, snap)` (it keeps the tools whose names are in `config.tools`, in your order; a name in the version that your app does not have is ignored) and passes `snap.config.params` (flat: strings, numbers, booleans, `null`) to `runLoop` as `params`. `runLoop` sends
them on every model call, and each adapter maps the ones it accepts into its request: OpenAI-compatible `temperature`
(0–2), `top_p`, `max_tokens`, `presence_penalty`, `frequency_penalty` (−2–2), `seed`, `stop`; Anthropic `temperature`
(0–1), `top_p`, `top_k`, `max_tokens`, `stop` (sent as `stop_sequences`); the Claude CLI none. A key the adapter doesn't
take, or a value of the wrong type or out of range, is not sent; `checkParams(PARAMS_BY_KIND.openai, params)` (or
`router.acceptedParams(model)` for a model router) tells you which keys would be dropped, so you can log them. A `null`
value means unset. Other params are yours to read for whatever they mean to your app. A tool is never added from the Console: the allow-list can only narrow what your code provides.

**A spawned child agent needs its own loader.** `agent.spawn` children and other agents your app runs are separate agents in the Console: each has its own `agentId`. Give each one its own `agentLoader`, take its snapshot where the app spawns it, and pass that snapshot's `agentRef` as the child's `TraceContext.agent`; a child does not inherit the parent's version.

**The fallback.** On the first start `ready()` does one read (5 s). If it gets no usable answer (the Console is down or answers 5xx or 429, the key is refused, the agent or alias does not exist, the Console has no agents routes, or the answer fails the version checks) it resolves with the `fallback`, stamped version `"fallback"`, logs one line and keeps trying every `refreshMs`; the first good answer replaces it. Without a `fallback` it rejects with an `AgentLoadError` whose `code` is `UNREACHABLE`, `KEY_INVALID`, `AGENT_NOT_FOUND`, `ALIAS_NOT_FOUND`, `AGENTS_UNSUPPORTED` (a Console before 0.5.0) or `INVALID_ANSWER`, and whose `status` is the HTTP status (or `null`); call `ready()` again to retry. The loader keeps everything in memory: there is no cache file, so a restart with the Console down uses the fallback again.

To build the fallback, open the version's page in the Console and use **Copy config as JSON**: it copies exactly `{ "systemPrompt": …, "model": …, "tools": […], "params": {…} }`, the shape `fallback` takes. Save it in your repository (for example `agents/support-bot.fallback.json`, loaded with `import fallback from './agents/support-bot.fallback.json' with { type: 'json' }`) and pass it as `fallback`; copy it again when you move `prod` to a version you want as the safe default. A fallback that does not pass the version checks (an unknown key, a duplicate tool, a nested param, over a limit) throws a `TypeError` at construction, so a bad file fails at start.

**After a load the version is kept.** The loader asks again every `refreshMs` with `If-None-Match`; a `304` keeps the same snapshot object. A valid new answer replaces it. Anything else keeps the last snapshot: a network error or timeout, 5xx, 429 (the next read waits for `Retry-After`, at most an hour), 401/403, a 404 (the alias or agent was removed, or the Console was rolled back to 0.4.0), and an answer that fails the version checks. Each class is logged once per outage (a good answer starts a new one), never with the key or the config.

**Stats.** `stats()` returns `loads` (valid 200 answers), `notModified` (304s), `errors` by class (`UNREACHABLE`, `SERVER_ERROR`, `RATE_LIMITED`, `KEY_INVALID`, `AGENT_NOT_FOUND`, `ALIAS_NOT_FOUND`, `AGENTS_UNSUPPORTED`, `INVALID_ANSWER`), `lastOkAt` and `source` (`none`, `console` or `fallback`).

**Shutdown.** The refresh timer is `unref`'d, so a loader never keeps a process alive. `close()` stops the timer and aborts a read in flight; `ready()` after it rejects, and `current()` keeps returning the last snapshot, so runs that already started finish as they began.

**Off means off.** Without a loader nothing is read and no timer runs; `consoleExporter` never creates one. A run without `trace.agent` (or with `{ id }` only) is the same as in 0.12.

**Compatibility.**

| SDK \ Console | 0.4.0 | 0.5.0 |
|---|---|---|
| 0.12 | as before | as before (no loader; events unchanged) |
| 0.13 without a loader | as before | as before |
| 0.13 with a loader | `ready()` uses the fallback (or rejects `AGENTS_UNSUPPORTED`); events carry `"fallback"` | full |

Events do not change: the version rides in the existing `agent: { id, version }` field (schema `v: 1`), which Console 0.4.0 already stores as the run's agent version.

## Evals and gates (SDK 0.14.0)

Needs SDK 0.14.0 and Console 0.6.0. The eval harness (`evalRetrieval`, `evalBudget`, `evalAuthoring`) runs in CI against your agent; each case's loop run can be recorded as a trace, the results are written to a file, and the `steward-eval` command posts them to the Console, which judges them against the suite's **gate** (set by an admin in the Console) and answers with the verdict. The CI step's exit code is that verdict.

```ts
import { evalAuthoring, writeResults, createTelemetry, consoleExporter } from '@mainactordev/steward';

const exporter = consoleExporter({ url: 'https://console.example.com/v1/events', key: process.env.STEWARD_TRACES_KEY! });
const telemetry = createTelemetry({ projectId: 'support-evals', observers: [exporter.observe] });
const snap = prod.current();                                   // phase-7 agent snapshot (optional)
const r = await evalAuthoring({ suite: 'support-authoring', cases, telemetry, ...(snap ? { agent: snap.agentRef } : {}) });
await writeResults('eval-results.json', [r], { git: { sha: process.env.GITHUB_SHA! }, ...(snap ? { agent: { ...snap.agentRef, alias: 'prod' } } : {}) });
await exporter.close();                                        // flush the case traces before the process ends
```

```yaml
# CI step (GitHub Actions); STEWARD_CONSOLE_KEY is a project key of scope "evals"
- run: npx --no -- steward-eval post eval-results.json --junit junit.xml
  env:
    STEWARD_CONSOLE_URL: https://console.example.com
    STEWARD_CONSOLE_KEY: ${{ secrets.STEWARD_EVALS_KEY }}
```

Run it from the project that depends on `@mainactordev/steward` (after its install step). `--no` makes npx use the
project's own `steward-eval` and never download one: in CI npx otherwise installs a missing package without asking
(npm's `npm exec` docs: "When standard input is not a TTY or a CI environment is detected, `--yes` is assumed"), and
the name `steward-eval` on its own is not ours on npm, so npx given that bare name in a job without the SDK would run a
stranger's package with `STEWARD_CONSOLE_KEY` in its environment. Without the SDK installed the step fails instead
(`E404` while the name is free, `npx canceled due to missing packages` once someone owns it). With a Git-tag install (0.16.0 and earlier, TypeScript source) run it under
tsx: `NODE_OPTIONS='--import tsx' npx --no -- steward-eval post …`.

**What the harness records.** Every case gains `id` (default: its `name`; 1–128 characters, unique in the suite), optional `scores` (up to 8, names `^[a-z0-9][a-z0-9._-]{0,31}$`, values in [0, 1]; an authoring judge returns `{ errors, scores }` instead of the error list to set them) and, when you pass `telemetry`, `traceId` and `runId`. Each harness call takes:

| Option | Default | Meaning |
|---|---|---|
| `suite` | `retrieval` / `budget` / `authoring` | The suite name (`^[a-z0-9][a-z0-9._-]{0,127}$`). Two suites of one family in one app need different names. |
| `telemetry` | none | Your telemetry. With it, every loop case runs with a fresh `traceId` and `runId`, in the session `eval:<runKey>`, named `eval <suite>/<case id>`, so the Console's run page and sessions view show it. **Without it no trace ids are recorded and no events are sent.** `evalRetrieval` runs no loop, so its cases never carry a trace. |
| `agent` | none | The agent the cases run as (`snap.agentRef`); stamped on every case event. |
| `runKey` | a new UUID | The eval run's idempotency key (`^[A-Za-z0-9._:-]{8,64}$`). Pass the same key to every call that makes up one suite's run, so their case sessions group together. |

**The results file.** `writeResults(path, results, meta)` writes `{ "stewardEvalResults": 1, "runs": [ … ] }`: one eval run per suite (results with the same suite name are merged into one run; case ids must stay unique), with `meta.git` (`sha`, optional `ref`), `meta.agent` (`id`, `version`, `alias`; the gate's baseline rule needs it), optional `meta.traceProject`, and the harness's start and end times. Writing the same results again keeps each suite's `runKey`, so a re-post of the file is a replay, not a second run. Every output is made by **one fit step** (`fitBody`): the file, the post, JUnit, `--json` and the summary all hold the same text:
- identifiers (suite, case ids, git ref, agent fields, score names) are checked against the limits above; U+0000, a lone surrogate or a value that looks like a secret (the built-in classes) is refused locally, named by its path (`cases[17].id`) and class, never by its value;
- `metric` and `detail` are **redacted** with the built-in classes (`[REDACTED:<class>]`), U+0000 and lone surrogates become U+FFFD, and they are cut to 200 and 1,000 characters;
- passing cases lose their `metric` and `detail`; if the run is still over the 1 MiB body limit, failing cases' text is shortened evenly (marked "…") until it fits; a run that is over the limit with no text left is refused locally (`EVAL_TOO_LARGE`; split the suite). 1,000 cases always fit without text.

**`steward-eval post <results.json>`.**

| Flag / variable | Meaning |
|---|---|
| `--url` / `STEWARD_CONSOLE_URL` | The Console **base** URL. A malformed URL fails with `invalid STEWARD_CONSOLE_URL` (the value is never printed). |
| `--key-env <NAME>` / `STEWARD_CONSOLE_KEY` | The variable holding the key (default `STEWARD_CONSOLE_KEY`). Use a key of scope **evals**: it can post eval runs and nothing else. |
| `--json <file\|->` | The answer plus local counts (cases, failing ids, bytes, whether text was shortened). `-` writes to stdout and leaves out the run's URL. |
| `--junit <file>` | JUnit XML: one `testsuite` per eval suite, one `testcase` per case, a `failure` with the metric and the redacted detail, `properties` with the trace and run ids. Characters XML 1.0 forbids are dropped. |
| `--junit-detail full\|none` | `none` leaves the detail text out of the JUnit file. |
| `--allow-unreachable` / `STEWARD_EVAL_ALLOW_UNREACHABLE=1` | Exit 0 instead of 2 when the Console cannot be reached (network error, timeout, 5xx, 429 after the retries). Nothing else: a Console without `/v1/evals`, a refused key or a refused run still exit 2. Set it as an org-level CI variable to ride out a Console outage. |
| `STEWARD_EVAL_GIT_REF` | The run's git ref, when the CI rule below gives none or the wrong one. |
| `STEWARD_EVAL_TRACE_PROJECT` | Sets the run's `traceProject` (below) when the file has none. |

| Exit | Meaning |
|---|---|
| 0 | gate passed, or the suite has no gate (recorded only) |
| 1 | gate failed |
| 2 | no verdict: the Console was unreachable (see `--allow-unreachable`), refused the key or the run, has no `/v1/evals` (Console 0.5.0 or older: `EVALS_UNSUPPORTED`), or the `runKey` was already posted with a different body (`EVAL_RUN_MISMATCH`) |
| 3 | internal error (`INTERNAL_ERROR`; please report it). A crash never reads as a failed gate. |
| 4 | usage error, unreadable or invalid results file, duplicate case ids, a secret in an identifier, a run too large; **nothing is posted** |
| 5 | no cases |

A file with several suites posts one run per suite; the exit code is the worst by the order **4 > 3 > 2 > 1 > 5 > 0**. The post is retried up to 4 times (10 s each) on network errors, 5xx and 429 (`Retry-After` honoured, capped at 30 s), always with the same bytes and `runKey`; other 4xx answers are final. A connection lost while the answer is being read counts as a network error (the retry gets the Console's replay). Redirects are not followed: a 3xx is refused (exit 2) with a hint to set the Console's final base URL, so the key is only ever sent to the configured address. Text the Console sends back (reasons, ids) is printed on one line each, with control characters replaced, so it cannot start a workflow-command line in the CI log.

**A replay keeps the first verdict.** Re-running a failed CI job re-posts the same file: the Console answers the verdict it stored the first time (`replayed`), even if an admin changed the gate since. To judge against the new gate, run the evals again.

**The git ref.** A gate with a baseline rule compares with the newest passing run on the gate's ref (default `refs/heads/main`). When the results file has no ref, `steward-eval` takes it from the CI environment, by event:

| CI | Event / pipeline source | Ref |
|---|---|---|
| GitHub | `push`, `schedule`, `workflow_dispatch` | `GITHUB_REF` |
| GitHub | `pull_request`, `pull_request_target` | `refs/pull/<n>/merge`, `n` from the event file's `pull_request.number` |
| GitHub | `workflow_run`, `issue_comment`, `merge_group`, any other | none |
| GitLab | `merge_request_event` | `refs/merge-requests/<iid>/head` |
| GitLab | `push`, `schedule`, `web` | `refs/tags/<tag>` or `refs/heads/<branch>` |
| GitLab | any other | none |

`STEWARD_EVAL_GIT_REF` overrides all of them. A run with no ref is judged but never becomes a baseline. The commit sha comes from `GITHUB_SHA` / `CI_COMMIT_SHA` when the file has no `git`.

**`pull_request_target` warning.** Under `pull_request_target` GitHub sets `GITHUB_REF` to the **base** branch (`refs/heads/main`) while the code under test is the pull request's. `steward-eval` never uses `GITHUB_REF` there (it reads the PR number), so a fork's PR run can never become a main baseline; do not set `STEWARD_EVAL_GIT_REF` to `GITHUB_REF` in such a workflow. The same holds for `workflow_run` and `issue_comment`: they run on the default branch's ref.

**Public repositories.** CI logs of a public repository are public. `steward-eval` never prints the key or the Console URL (the run's URL appears only in a `--json` file, not on stdout); case text appears only redacted and only in the files you ask for. GitHub annotations (`::error title=Eval gate failed::…`, printed only when `GITHUB_ACTIONS=true`) carry the gate's reason lines: numbers and case ids. Case ids and suite names are visible in the log, so do not put customer data in them. Store the key as a secret, and prefer an `evals`-scope key.

**Eval traces cost money in their project.** Case traces sent through your exporter are runs like any other: they count toward that project's spend, budget alerts and **hard budget**. The Console hides `eval:` sessions from the runs list, error groups and per-version stats by default ("Include eval runs" shows them), but the budget counts them. Send eval traces to a **dedicated project** (an exporter with that project's key, as in the example) and name it in `traceProject` (or `STEWARD_EVAL_TRACE_PROJECT`), so the eval run page links each case to its run there.

**Calling the reporter from code.** `evalReporter({ url, key })` gives `report(results, meta)` (one post per suite, one outcome each) and `postRun(body)`. They never throw into the app: each resolves `{ ok: true, answer }` or `{ ok: false, code, message }` with the codes above, and log lines never carry the key, the URL or case text.

**Compatibility.**

| SDK \ Console | 0.5.0 | 0.6.0 |
|---|---|---|
| 0.13 | as before | as before (no reporter; events unchanged) |
| 0.14 without the reporter | as before | as before |
| 0.14 `steward-eval` / reporter | `EVALS_UNSUPPORTED`, exit 2 (also with `--allow-unreachable`); a body over 1 MiB is never sent | full |
| 0.14 with an `ingest` key | as above | `KEY_SCOPE`, exit 2: create a key of scope evals |

Events do not change (schema `v: 1`): the harness uses the existing `trace` fields. The eval-run body is pinned by `contracts/evals/v1/`. **After a rollback to Console 0.5.0** every eval-gated CI job exits 2 until 0.6.0 is back: disable the eval step or mark it `continue-on-error` meanwhile.

## Event contracts

A deployed Console must keep accepting events from apps on older Steward versions. The wire format of each schema version is pinned by recorded fixtures in `contracts/events/v<N>/`; the rule for changing an event is in `contracts/events/README.md`. In short: a change to what Steward emits must regenerate the fixtures in the same commit (`STEWARD_UPDATE_FIXTURES=1 npx vitest run test/contracts-events.test.ts`); adding a field keeps the version, renaming or removing one needs a new version.

## Subpath exports

The next release adds `@mainactordev/steward/net/address-guard`: the outbound address guard (`addressAllowed`, `checkWebhookUrl`, `resolveChecked`, `GuardError`, …) that the Console's webhook sender and the SDK's MCP client share. It loads under plain Node and imports only `node:net` and `node:dns/promises`.

`@mainactordev/steward/telemetry/events`, `@mainactordev/steward/telemetry/hooks` and `@mainactordev/steward/console/redact` (the shared redaction contract, which plain Node type stripping can load) expose the event types, `TELEMETRY_SCHEMA_VERSION` and `PROJECT_ID_RE` without loading the package barrel (which pulls in the SQLite sink and its native driver). The Console server imports through these. SDK 0.14.0 added `@mainactordev/steward/console/eval-contract`, and 0.15.0 adds `…/telemetry/pricing` and `…/telemetry/otel-names` (see "Reach (SDK 0.15.0)").

## Reach (SDK 0.15.0)

SDK 0.15.0 prepares Console 0.7.0's reach features (OpenTelemetry traces from apps not built on Steward, and serve keys). It changes nothing in the loop, the exporters or the events (schema `v: 1`, `contracts/events/v1` unchanged); apps that upgrade see no difference.

**Subpaths.** The Console server reaches the SDK only through `package.json` subpaths. New in 0.15.0:

| Subpath | Exports | Used by |
|---|---|---|
| `@mainactordev/steward/telemetry/pricing` | `costOf`, `normalizeUsage`, `pricingFor`, `parseLiteLLMPrices`, `LiteLLMImportError`, `LITELLM_MAX_MODELS`, `LITELLM_MODEL_NAME_MAX`, `PRICE_PER_MTOK_MAX`; types `PriceTable`, `Pricing`, `LiteLLMPrices`, `LiteLLMImportCode` | the Console prices OpenTelemetry model spans with `costOf` and imports LiteLLM files with the parser |
| `@mainactordev/steward/telemetry/otel-names` | `OTEL`, `OPERATION` | the OpenTelemetry receiver reads Steward's own attribute names from the table the exporter writes them with |
| `@mainactordev/steward/telemetry/events` (existing) | adds `isCostUsd` | the Console's cost rule for `/v1/events` and for a cost kept from a Steward span |

Each subpath is erasable TypeScript that plain `node` loads, gives the same objects as the package index, and at run time imports nothing outside its own files (no loop, provider, sink, `node:` builtin or package). Tests: `test/subpath-pricing.test.ts`.

**LiteLLM price files.** `parseLiteLLMPrices(json)` reads a parsed LiteLLM file into a `Map` of prices per million tokens and counts what it refuses; the rules are in `docs/telemetry.md` "Pricing without the barrel". The Console's price import (`POST /api/model-prices/import`, Console 0.7.0) and `bin/steward-prices.ts` both use it, so a file gives the same prices in both. A file over 30,000 entries (about 4× today's real file) is refused as a whole (`IMPORT_TOO_MANY`), a file that is not a JSON object as `IMPORT_INVALID`.

**Serve contract.** `contracts/serve/v1/authorize.json` and its README pin `POST /v1/serve/authorize`, the call a future `steward serve` makes to check a caller's **serve key**: the caller authenticates with its own `ingest` key, the body is `{ key }`, and the answer is `{ active: true, projectId, keyId, budget }` or one `{ active: false }` for every reason, as in OAuth token introspection (RFC 7662). The README holds the cache rules a client follows: positive answers at most 60 s, `active: false` at most 5 s, cached by the SHA-256 of the key, never the key; a revoked serve key can keep working for up to 60 s. There is no SDK client yet: `steward serve` gets its own design first.

**Budget block.** `BudgetBlock` gains the optional `allSpentUsd` (Console 0.7.0): the spend of all the project's apps, OpenTelemetry apps included, which the soft alert counts; `spentUsd` stays the spend the hard limit counts (Steward apps, which the guard can stop). An older Console never sends it; an unreadable value is left out and the block stays usable. The guard's behaviour does not change: only `hard` denies.

| SDK \ Console | 0.6.0 | 0.7.0 |
|---|---|---|
| 0.14 | as before | as before (`allSpentUsd` is ignored) |
| 0.15 | as before (no `allSpentUsd`) | as before, `allSpentUsd` read |

## The Console server (stages 1.2–1.5, 3.1, 3.2)

`console/server` (`@mainactordev/steward-console-server`) boots, refuses unsafe configurations, migrates PostgreSQL 17
under a lock, answers `/healthz` and `/readyz`, has accounts, roles, projects and project keys (stage 1.3) and stores
events sent to `POST /v1/events` (stage 1.4), runs its own backups, restore checks and retention, and installs with Docker Compose (stage 1.5,
below); stage 3.1 adds the read API and the live view the screens use, stage 3.2 the web app (below). Configuration, routes and the test setup are in
`console/server/README.md`.

- **Logins off means loopback only.** With `STEWARD_CONSOLE_LOGINS=off` (the default) the Console refuses to start on
  anything but `127.0.0.0/8` or `::1`.
- **`DATABASE_URL` must be read exactly as written.** node-postgres reads a raw password such as `p@ss&word:/x` as a
  different host, silently; the Console refuses such a URL at start without printing it. Percent-encode `@ : / ? # %`
  in the password, or generate a hex one (`openssl rand -hex 32`).
- **External PostgreSQL with TLS.** Add `?sslmode=verify-full&sslrootcert=/path/ca.pem` to `DATABASE_URL` (allowed query
  parameters: `sslmode`, `sslrootcert`, `sslcert`, `sslkey`, `uselibpqcompat`), or set `PGSSLMODE` and `PGSSLROOTCERT`
  in the Console's environment: node-postgres reads `PGSSLMODE` when the URL has no `sslmode`, and `pg_dump`/`pg_restore`
  (backups, stage 1.5) read both. node-postgres treats `sslmode=require` as `verify-full`; add `uselibpqcompat=true`
  for libpq's meaning. The Compose file's external-Postgres block (stage 1.5) repeats this.
- **Health.** `/healthz` answers while the process runs (use it for the container health check); `/readyz` only when
  PostgreSQL answers and every migration is applied (503 problem with `Retry-After` otherwise; use it for uptime checks).
- **Accounts (logins on).** The first start prints a one-time claim token (`STEWARD CONSOLE CLAIM TOKEN: …`) for
  `/setup`; admins then invite users (links valid 24 h) and reset passwords with `steward-console admin reset <email>`
  (1 h). Members read everything and change only their own password. Set `STEWARD_CONSOLE_PUBLIC_URL` to the address
  users open; scripts calling the API send `Origin: <that URL>` and JSON bodies.
- **Project keys** for the exporter (`consoleExporter({ key })`) are created per project by an admin and shown once.
- **Ingest.** Every span is stored once per project however often a batch is resent; items the Console refuses come
  back by index and are counted per key; a key that is revoked, or whose project was deleted, gets 401 and the exporter
  keeps its queue (`stats().authFailing`). More than 20 batches per second per key get 429. An app clock more than
  5 minutes off the Console's flags the key.
- **A NUL or a broken surrogate never blocks ingest** (0.1.1). PostgreSQL cannot store U+0000 or an unpaired UTF-16
  surrogate (half of an emoji cut by a `slice`), so every item is checked before anything is written. When one sits in
  a key (anywhere in the event) or in an identity field — `type`, `v`, `traceId`, `spanId`, `parentSpanId`, `runId`,
  `projectId`, `sessionId`, anything under `agent` or `served`, `name`, `tool`, `invocationId`, `workflowId`,
  `requestedModel`, `status`, `errorCode` — that event alone is refused `INVALID_EVENT` (counted per key; the rest of
  the batch is stored): those values are matched exactly, so changing them could merge two different ids or names.
  Anywhere else (free text: an interceptor's `decisions[].reason`, `stopReason`, extra attribute values, an unknown
  event type's values) each such character becomes U+FFFD (`�`) and the event is stored with its usage and cost; the
  System page's `ingest.sanitized` counts these events. A poisoned exporter block is ignored like a malformed one.
  Before 0.1.1 one such event failed its whole batch with 503 on every retry, so the app's telemetry stopped behind it.

## Read API (stage 3.1)

What the Console's screens read (plan `plans/20261216T045901Z-butler-console-v1-phase-3-plan.md` §9.5–9.6). Every
route is `GET`, needs a session (any member; logins off: the local admin), answers JSON with
`cache-control: no-store`, and every answer carries `x-request-id`. Refusals are problem JSON (RFC 9457) with a
`requestId` member equal to that header: `400 INVALID_REQUEST` (a query parameter fails its check: `limit` outside
1–100, an unknown `status`, `range` not `7d`/`30d`/`90d`, `q` over 128 characters, an unknown parameter),
`400 INVALID_CURSOR`, `401`, `404 NOT_FOUND` (an unknown project on every `/api/projects/:id/*` route; an unknown run or
session), `503 DB_UNAVAILABLE`.

Times are ISO 8601 UTC with milliseconds. Money is a number with at most 6 decimals, or `null` when nothing in it is
priced (never 0), next to an `unpricedCalls` count. Since 0.8.1 no amount is above 999,999,999.999999 USD, the most a
JSON number carries exactly at 6 decimals: a larger sum (an app reporting absurd costs) is sent as that amount. Lists sort by the app's time (`started_at`); "running",
"abandoned" and the errors window use the Console's receive time (an app with a wrong clock still shows its runs
where its own clock puts them, but is never called abandoned for it).

**Run status**: stored `ok`, `error`, `aborted` (or any newer status an SDK sends); a run still open is `running` when
the Console received it in the last 24 h, else `abandoned`.

**Top-level runs**: a run is a row of its own unless its parent span is stored and is a run or tool span. So a
spawned sub-agent folds into its parent's row (its numbers are part of the parent's), while a run under your app's own
tracing span (`TraceContext`), a workflow stage, or a child whose parent tool span the exporter dropped, is a row. When
a missing parent tool span arrives later, the child leaves the list and folds into its parent.

| Route | Query | Answer |
|---|---|---|
| `/api/projects` | — | `{ projects: [{ id, name, retentionSpansDays, retentionUsageDays, createdAt, updatedAt, lastEventAt, activeKeys }] }` |
| `/api/projects/:id/keys` | — | `{ keys: [{ id, projectId, label, scope, createdBy, createdAt, lastUsedAt, revokedAt, health }] }` (key health below) |
| `/api/projects/:id/delete-preview` | — | `{ rows: { <table>: <rows the delete removes> }, keys: [{ id, label }] }` |
| `/api/projects/:id/runs` | `status` (comma list of `ok`, `error`, `aborted`, `abandoned`), `agent`, `q` (case-insensitive part of a run, session or agent id), `cursor`, `limit` (1–100, 50) | `{ runs: RunRow[], running: RunRow[] \| null, runningTotal, next, prev }`: finished top-level runs newest first (abandoned included, running never); on the first page only, `running` holds the running top-level runs (at most 50, newest first, not narrowed by the filters) and `runningTotal` all of them |
| `/api/projects/:id/agents` | — | `{ agents: string[] }` (distinct agent ids of the project's runs, at most 200) |
| `/api/projects/:id/runs/:runId/trace` | — | `{ run: RunRow, spans: SpanRow[], truncated }`: the run and every run under it, oldest span first, at most 5,000 spans (`truncated`); the header numbers always cover the whole subtree. A run older than the project's span retention is 404 (its usage still counts on the usage page) |
| `/api/projects/:id/sessions` | `cursor`, `limit` | `{ sessions: SessionRow[], runsWithoutSession, next, prev }` newest activity first; `runsWithoutSession` on the first page only |
| `/api/projects/:id/sessions/:sessionId` | — (URL-encode the id) | `{ session: SessionRow, runs: RunRow[], truncated }`: every run of the session oldest first (at most 500), each with its own numbers and `parentRunId`, so sub-runs can be indented |
| `/api/projects/:id/errors` | — | `{ from, to, groups: ErrorGroup[], truncated }`: the last 24 h, at most 100 groups by count |
| `/api/projects/:id/usage` | `range` = `7d`, `30d` (default), `90d` | `{ range, from, to, totals, previous, days, byModel, byAgent }` |
| `/api/system` | — | `{ checkedAt, banners, ingest, pool, live, storage, jobs, keys, unknownEvents }` |
| `/api/live` | — | the live stream (below) |

- **RunRow**: `runId, traceId, parentSpanId, name, parentRunId, status, errorCode, agentId, agentVersion, sessionId,
  startedAt, endedAt, receivedAt, durationMs, hops, modelCalls, toolCalls, tokens, costUsd, unpricedCalls, current`. In
  the runs list and the trace header the numbers cover the run and every run under it; in a session's list each run's
  own. `current` (running runs only): the newest started step `{ kind, name, label, startedAt }`, `label` the served
  (else requested) model or the tool.
- **SpanRow**: `spanId, parentSpanId, runId, kind, name, status, errorCode, startedAt, endedAt, receivedAt, agentId,
  agentVersion, sessionId, attrs` (the event's other fields as sent) and `usage` (model spans: provider, model, the four
  token counts, `costUsd`, `priced`). An open span shows its run's status.
- **SessionRow**: `sessionId, runs, firstStartedAt, lastStartedAt, agents, errors, tokens, costUsd, unpricedCalls`.
  `runs` and `errors` count every run with that session id, sub-runs included, so a session can say "3 runs" next to
  one row in the runs list; tokens and cost are the session's model calls.
- **ErrorGroup**: `kind, name, errorCode, count, runs, firstSeen, lastSeen, sampleRunId, sampleSpanId, derived`. Each
  failure is counted once, at the span that failed: failed or denied model and tool spans grouped by kind, name (the
  tool, or the served model) and code, a span that sent no code in its own `errorCode: null` group ("(no code)"); a
  failed run or workflow only when nothing under it carries the same code (a run stopped by a budget, say); `ABORTED`
  is the run's `aborted` status, not an error; plus a derived `ABANDONED` group (`derived: true`) for runs that became
  abandoned in the window.
- **Usage**: N whole UTC days ending today, by the app's time; `days` has exactly N entries (empty days included), each
  `{ day, byModel: [{ model, calls, tokens, costUsd, unpricedCalls }] }`; `totals`, `byModel` and `byAgent` carry
  `calls, inputTokens, cacheReadTokens, cacheWriteTokens, outputTokens, tokens, costUsd, unpricedCalls, unpricedTokens`;
  `previous` is the N days before.
- **System**: `banners` (`BACKUP_FAILED`, `BACKUP_STALE` (no good dump in 24 h), `RESTORE_CHECK_FAILED`,
  `RETENTION_MISSED` (the last two runs failed), `DISK_HIGH` (≥ 80 %), `BACKUPS_OFF`); `ingest` (this instance, last
  5 minutes, every `/v1/events` answer including refusals: `eventsPerMin, requests, errorRate, p95AckMs`,
  `sanitized` (0.1.1: events stored with U+FFFD in place of a NUL or a broken surrogate in free text), `capped` when
  more than 50,000 requests cut the window, and `total` since start, with `sanitized` too); `pool` and `live` (this instance);
  `storage` (database bytes and, with backups on, the backup volume's use, or `STEWARD_CONSOLE_DISK_BUDGET_GB` when
  set); `jobs` (schedule, last run, last good run, and `nextAt` from the scheduler's own rule: a failing backup shows
  its retry within the hour); `keys` (active keys with health); `unknownEvents` (last 30 days by project, type and
  schema version).
- **Key health**: `dropped` (what the exporter processes seen in the last 30 days report as dropped), `rejected`
  (items the Console refused), `skewMs` and `skewSeenAt` (the app clock's offset, either sign), `skewFlagged` (more than
  5 minutes off and seen in the last 24 h), `sdkVersion` (the newest exporter).

**Cursors.** `next` and `prev` are opaque; pass one back as `cursor` with the same filters. A cursor with other
filters, from another list, or garbled is `400 INVALID_CURSOR`: start again from the first page. Pages are keyset
pages, so a run whose end arrives between two loads can show on two consecutive pages (never on none); de-duplicate
by id. Times inside a cursor keep microseconds.

### Live view

`GET /api/live` is one Server-Sent Events stream per browser for every project the session can read. Read it with
`fetch()` (not `EventSource`, which hides refusals and reconnects by itself even after `bye`):

```
← 200 content-type: text/event-stream; charset=utf-8, cache-control: no-store, no-transform
id: 9cd7fe13-1
event: hello
data: {"bootId":"9cd7fe13","heartbeatMs":25000}

: ping                                   (every 25 s)

id: 9cd7fe13-2
event: runs
data: {"projects":{"support-bot":["4f1c…","a9e0…"],"kb-assistant":null}}

event: bye
data: {"reason":"shutdown"}              (or "signed-out")
```

- `runs`: the run ids each project's newly stored events touched; at most one message per second per stream (the
  first after a quiet second at once); `null` for a project means "more than 100 runs changed: refetch its lists".
  Events are sent only after the batch is committed; a batch that failed to store sends nothing.
- On `hello` (also after a reconnect) refetch what is on screen: nothing is replayed (`Last-Event-ID` is ignored).
- With logins on, the session is re-checked at each heartbeat; a signed-out, expired or disabled session gets
  `bye` `signed-out` and the stream ends. A database error at that check keeps the stream.
- Refusals before the stream starts are problem JSON: `401`, `421` (logins off, foreign `Host`), and
  `503 LIVE_STREAMS_FULL` with `Retry-After: 10` when the instance already holds 200 streams. A server shutting down
  ends every stream with `bye` `shutdown`; back off (2, 4, 8 … 60 s) and reconnect.

### Bench (A2)

`steward-console bench a2 --seed small|full` (or `pnpm --filter @mainactordev/steward-console-server bench:a2 …`)
seeds a scratch database (`full`: a year of 10 projects, ~1.5 M spans) and measures every read above, the ingest route
and 200 live streams against the real server started as a child process, signed in as a seeded member. The child never
inherits the environment: it runs with jobs off, no backup directory, logins on, on a free port of 127.0.0.1, so the
bench is safe to run inside the Console's container. It refuses a database holding any project whose id does not start
with `bench-`. Details and targets: `console/server/bench/README.md`.

### Content API (stage 4.2)

| Route | Role | Answer |
|---|---|---|
| `GET /api/projects/:id/spans/:spanId/content?cursor=` | member | `{ state, contentEnabled, retentionContentDays, prefix, deleted, items, next }` (states above); unknown span or another project's → 404 |
| `GET /api/projects/:id/runs/:runId/content/delete-preview` | member | `{ runs, items, bytes }` that the run delete would remove |
| `GET /api/projects/:id/sessions/:sessionId/content/delete-preview` | member | the same for the session |
| `GET /api/projects/:id/content/delete-preview` | member | the same for the whole project |
| `DELETE /api/projects/:id/runs/:runId/content` | admin | body `{ confirm: <runId> }`; the counts removed; audit `content_deleted` |
| `DELETE /api/projects/:id/sessions/:sessionId/content` | admin | body `{ confirm: <sessionId> }`; audit `content_deleted` |
| `DELETE /api/projects/:id/content` | admin | body `{ confirm: <project id> }`; audit `content_purged` |
| `PUT /api/projects/:id/redaction-rules` | admin | body `{ rules }`; 400 `RULE_INVALID` / `RULE_MATCHES_EMPTY` / `RULE_TOO_SLOW` / `TOO_MANY_RULES` |

New fields: projects carry `contentEnabled`, `retentionContentDays`, `redactionRules`, `redactionFailedAt`, `redactionFailedRule` (`GET /api/projects`; the first two also in `PATCH`, `retentionContentDays` also in `POST`; a new project starts with content off); `/api/system` carries `redaction` and the `REDACTION_LIMITED` banner; key health carries `contentRefused24h`; `POST /v1/events` answers `contentRejected` and `content`. Writes need the same CSRF headers as every other write.

### Budgets and webhooks (stage 5.2)

**Limits.** Each project can have a monthly **soft** and **hard** limit in USD (`PATCH /api/projects/:id/budget`, admins; `{ softUsd, hardUsd }`, `null` clears one; at most 6 decimals, never rounded (Console 0.9.0: more → `400 BUDGET_INVALID` naming the field; before, it was rounded, and a limit under half a micro-dollar became $0); ≤ 0 or soft > hard → `400 BUDGET_INVALID`; audited `budget_updated` with the old and new limits). The period is the **calendar month in UTC**, counted by when the Console received each call (`received_at`), and computed by PostgreSQL in the same statement as the spend, so a call at 23:59:59.999 UTC on the 31st belongs to that month whatever the server's time zone. **Unpriced calls** (a model with no price in the app's `prices`) count as 0 USD; the budget answer shows how many there were (`unpricedCalls`), so a low spend with many unpriced calls is visibly incomplete.

**Soft vs hard.** Crossing either limit (spend ≥ limit) records one alert per threshold per month and, with a webhook, sends one message. Only the **hard** limit stops anything, and only in apps that ask for it: Steward SDK 0.11.0 or newer with `consoleExporter({ …, budget: true })` ("Budget guard" above). Apps on older SDKs keep running and their spend still counts. The guard **fails open**: when the Console cannot be reached, calls go through on the last known state (a `hard` state from a past month is not kept).

**What every ingest answer carries.** Each 2xx answer to `POST /v1/events` has `budget: { state, spentUsd, softUsd, hardUsd, periodStart, periodEnd }` (`state` is `none` without limits, else `ok`, `soft` or `hard`; USD as JSON numbers rounded to 6 decimals, at most 999,999,999.999999; the state compares the exact stored sum, so a larger spend still reads `hard`). The spend **includes the batch just stored**. If the budget query fails after the batch was stored, the answer is still 200, without `budget`, and the events are stored once. `GET /v1/budget` (the same ingest key) answers `{ budget: { … } }` in the same shape, or `503 DB_UNAVAILABLE`.

**Webhooks.** One HTTPS URL per project (`PUT /api/projects/:id/webhook` `{ url }`, admins). The answer holds the **signing secret once** (`whsec_…`); it is never shown again (replace it with `POST /api/projects/:id/webhook/secret`, also answered once). The URL and the secret are stored encrypted (`STEWARD_CONSOLE_SECRET_KEY`, below); members and the audit log see the host only, never the path or the query. Without the key, saving answers `409 SECRET_KEY_MISSING`.

- **Address rules.** `https` only, no user:password in the URL, no redirects followed. The name is resolved when you save it and again at every send, and every answer must be a public address: IPv4 private, loopback, link-local (incl. 169.254.169.254), CGNAT, documentation, multicast and reserved ranges are refused, IPv4-mapped IPv6 is checked as IPv4, and other IPv6 must be global unicast (`2000::/3`, not NAT64, Teredo, 6to4 or documentation). The connection goes to the checked address (no second lookup), ignores `HTTPS_PROXY`, and must finish within 5 s. A refused URL answers `400 WEBHOOK_URL_REFUSED` naming the reason class only (`unparsable`, `not_https`, `blocked_address`, `dns`).
- **Messages.** `POST` with a JSON body `{ type: 'budget.threshold_crossed', timestamp, data: { projectId, threshold, period, spentUsd, limitUsd, unpricedCalls } }` (the test button sends `type: 'budget.test'`), signed as **Standard Webhooks** v1: headers `webhook-id`, `webhook-timestamp` (seconds), `webhook-signature: v1,<base64 HMAC-SHA256>`.
- **Delivery is at least once.** The same message can arrive twice (for example when the Console restarts mid-send): **dedupe on `webhook-id`**, which stays the same across attempts; the timestamp and signature are fresh at each attempt. Attempts: at once, after ~5 s, after ~5 min (±20 %). `429`, `5xx`, timeouts and connection errors retry; other `4xx`, `3xx`, TLS errors and refused addresses do not. **`410 Gone` turns the webhook off** (audited `webhook_disabled`, actor `system`); save it again to turn it back on.
- **Test.** `POST /api/projects/:id/webhook/test` (admins; "Send test webhook") queues one `budget.test` message through the same checks and log, never an alert; one per 10 s per project (`429` otherwise).
- **Log.** `GET /api/projects/:id/webhook/deliveries?limit=&before=` (members) lists attempts, status, HTTP status and an error class (`dns`, `blocked_address`, `tls`, `timeout`, `connect`, `http_4xx`, `http_5xx`, `redirect`, `gone`); receiver answers are never stored. Kept 30 days.
- **Who sends.** Only the instance that runs the scheduled jobs sends (`STEWARD_CONSOLE_JOBS`), woken at once by a crossing and otherwise every second, at most one send in flight per project and 16 in all. With jobs off on every instance, messages stay `pending` and the System page says so.

A receiver in Node, from the spec (verify, check the time, dedupe):

```js
import { createHmac, timingSafeEqual } from 'node:crypto';
const seen = new Set(); // use your database in production
export function verify(secret, headers, rawBody) {
  const id = headers['webhook-id'], ts = headers['webhook-timestamp'];
  if (!id || !ts || Math.abs(Date.now() / 1000 - Number(ts)) > 300) return false;
  const want = createHmac('sha256', Buffer.from(secret.slice(6), 'base64')).update(`${id}.${ts}.${rawBody}`).digest();
  const ok = (headers['webhook-signature'] ?? '').split(' ').some((s) => { const b = Buffer.from(s.split(',')[1] ?? '', 'base64'); return b.length === want.length && timingSafeEqual(b, want); });
  if (!ok || seen.has(id)) return false; seen.add(id); return true;
}
```

**`STEWARD_CONSOLE_SECRET_KEY`.** 32 random bytes in base64 (`openssl rand -base64 32`), in `console.env`. Keep it off the backup volume: dumps hold only sealed boxes, and without the key a restore keeps budgets but loses webhooks. **Missing → webhooks are off**: the Console starts, budgets and the SDK stop still work, saving a webhook answers `409 SECRET_KEY_MISSING`, and the System page says "secret key missing". An invalid key refuses to start (the error names the variable, never the value). `STEWARD_CONSOLE_SECRET_KEY_PREVIOUS` is a comma-separated list of up to 4 older keys that can still open boxes. **Rotation order:**

1. Put the old key first in `STEWARD_CONSOLE_SECRET_KEY_PREVIOUS` (keep any older ones after it) and the new key in `STEWARD_CONSOLE_SECRET_KEY`.
2. Restart every Console instance (each records its current key id in the database at start; `/readyz` never shows it).
3. `docker compose exec console steward-console secrets rotate`: re-seals every webhook under the new key in one transaction and prints counts only. Exit **0**: all under the current key; **1**: some are sealed under a key the environment does not hold (add it to `…_PREVIOUS` or save those webhooks again); **2**: `ROTATE_SERVER_KEY_MISMATCH` (the running server records a different key: do step 2 first), no key, or bad configuration. Running it again changes nothing.
4. Keep each old key in `…_PREVIOUS` until every dump older than its rotation is pruned (`STEWARD_CONSOLE_BACKUP_KEEP` days; pre-migration dumps by count), or a restore of such a dump comes back with webhooks under an unknown key (shown on the System page and the webhook as "key unknown", never a crash).

**Retention.** For a project with a **limit set**, usage retention never deletes the current UTC month's calls, so month-to-date spend cannot shrink and restart a stopped app; projects without limits keep their exact usage retention. Webhook deliveries are kept 30 days; alerts are kept.

**System and key health.** `/api/system` carries `webhooks: { secretKey: 'set' | 'missing', sender: 'running' | 'off' | 'no_key', inFlight, cap, pending, pendingUnknownKey }` and `budgetQuery: { p99Ms, samples, errors }` (this instance, last 5 min). Key health (System page and the project's keys) carries `lastBudgetCheckAt`: the last `GET /v1/budget` by that key (written at most once a minute), which tells you which app processes run the budget guard. Acks do not set it: every ack carries `budget`, also to apps that ignore it.

| Route | Role | Answer |
|---|---|---|
| `GET /v1/budget` | ingest key | `{ budget }` (above) |
| `GET /api/projects/:id/budget` | member | `{ budget, calls, unpricedCalls, alerts }` (this month) |
| `PATCH /api/projects/:id/budget` | admin | `{ softUsd, hardUsd }`; audit `budget_updated` |
| `GET /api/projects/:id/webhook` | member | `{ webhook: null \| { host, enabled, disabledReason, keyKnown, events, createdAt, updatedAt, lastDelivery } }` |
| `PUT /api/projects/:id/webhook` | admin | `{ url?, events? }` → `{ host, secret, events }` (secret once) or, with `events` alone, `{ host, events }` (no new secret); audit `webhook_set` (host, events) |
| `DELETE /api/projects/:id/webhook` | admin | 204; audit `webhook_removed` |
| `POST /api/projects/:id/webhook/secret` | admin | `{ secret }` (once); audit `webhook_secret_rotated` |
| `GET /api/projects/:id/webhook/deliveries` | member | `{ deliveries, next }` |
| `POST /api/projects/:id/webhook/test` | admin | 202 `{ deliveryId, host }`; audit `webhook_tested` |

The project delete preview and the delete include `budget_alerts`, `project_webhooks` and `webhook_deliveries`.

### Approvals on the Console (stage 6.2)

The server half of "Approvals (SDK 0.12.0)" above. An app's gated tool call becomes one **approval** row (keyed by the
tool span: a resent request finds its row); an admin approves, denies (optional reason, ≤ 500 characters) or edits the
args; the app's waiting long-poll gets the answer.

| Route | Auth / role | Answer |
|---|---|---|
| `POST /v1/approvals` | ingest key | `201 { id, state: 'pending', expiresAt }`, `200` for a resend of the same call, `409 APPROVAL_CONFLICT` for another call on the same span, `400 APPROVAL_INVALID` (field names only), `413 APPROVAL_INVALID` args over 64 KiB, `503 REDACTION_BUSY` / `REDACTION_FAILED` (the SDK retries) |
| `GET /v1/approvals/:id?wait=0..25` | ingest key | `{ id, state, expiresAt, decision?: { by, reason?, editedArgs? } }`; `{ …, superseded: true }` when a newer poll for the id took over; `503 APPROVAL_WAITS_FULL` (`scope: project \| instance`) or `503 SHUTTING_DOWN`, each with `Retry-After` |
| `DELETE /v1/approvals/:id[?reason=too_late]` | ingest key | `{ state }`: cancels a pending row (Stop); `reason=too_late` marks an approved/edited row "too late: not run" (any other `reason` → `400`) |
| `GET /api/projects/:id/approvals?state=pending\|decided&cursor=&limit=` | member | `{ now, total, next, approvals }`: pending soonest expiry first (at most 500, `total` = all), each with `appGone`; decided newest first, paged |
| `POST /api/projects/:id/approvals/:approvalId/decision` | admin (+ CSRF) | `{ decision: 'approve' \| 'deny' \| 'edit', reason?, args? }` → the row; `409 APPROVAL_ALREADY_DECIDED` (with who) / `APPROVAL_EXPIRED` / `APPROVAL_CANCELLED`; `400 APPROVAL_EDIT_NOT_ALLOWED` / `APPROVAL_EDIT_SECRET` / `APPROVAL_INVALID`; audit `approval_decided` (tool, decision, run id, whether edited or with a reason; never args or reason text) |

- **The project comes from the key**, never the body; another project's approval id, or a malformed one, is `404`. The
  `/v1` routes share the key's rate bucket with ingest.
- **Expiry on the Console's clock:** `expiresInMs` is clamped to 1 s – 30 min; a decision after the expiry is refused
  (`409 APPROVAL_EXPIRED`) and the poll answers `expired`. Two admins deciding at once: one wins, the other gets `409`
  naming who decided; the same admin clicking twice gets `200`.
- **Args are content.** The Console redacts the SDK-redacted args again (built-ins + the project's rules, whether or not
  content storage is on) before storing them, and shows them as text (never parsed: a marker can leave invalid JSON).
  **Edit** is offered only when nothing was redacted or cut; an edit is refused if it holds a value that looks like a
  secret, U+0000 or a broken surrogate.
- **Waiting polls hold no database connection.** Caps, checked before any query: one poll per approval (a newer one
  answers the older `superseded`), **`STEWARD_CONSOLE_APPROVAL_WAITS_PER_PROJECT`** (default 50) per project, then
  **`STEWARD_CONSOLE_APPROVAL_WAITS`** (default 200) per instance (the per-project cap may not exceed it; a bad value
  refuses to start). The System page's `longPolls { open, cap, perProjectCap, byProject }` shows how close you are;
  raise the caps when a 503 `APPROVAL_WAITS_FULL` shows up in app logs. A restart answers every parked poll
  `503 SHUTTING_DOWN` at once (the SDK polls again).
- **"App gone":** a pending row whose app is not waiting here and has not polled for 30 s (the app stopped or crashed;
  it will not use a decision). A decision is still accepted and recorded.
- **Live:** `/api/live` sends `approvals { projects: { <id>: true } }` (project ids only) after a create, decision,
  cancel, expiry or too-late report, at most once a second per stream; the inbox refetches on it. The run trace's tool
  span carries `approval: { id, state, outcome, decidedBy, expiresAt, decidedAppGone }` (never args or the reason).
  Inbox and History rows carry `decidedAppGone`: true when the decision came while the app was not waiting (no parked
  poll and none for 30 s), so the step never ran.
- **Retention.** An approval row — its args, edited args and reason — is deleted when it has been over for longer than
  the project's content retention, **at most 30 days, and 30 days when content storage is off**, counted from the
  decision, cancel or expiry. **The deny reason also lives on in the run:** the SDK puts "denied by <approver>:
  <reason>" into the tool span's decision note, and spans follow the project's **span** retention (by default a year),
  not the approval's. Write reasons accordingly. Approval rows are in the daily dumps for up to the dump keep after
  deletion, as content is.
- **Webhook events.** Each project webhook has `events` (`PUT …/webhook` `{ events: ['budget', 'approval'] }`, a
  non-empty subset; sending `events` alone changes only the selection, never the secret). Existing webhooks keep
  `['budget']`. A webhook without `budget` gets no alert messages (the alert row is still recorded); "Send test" always
  sends. With `approval` ticked, every new approval queues one message (no args):

  ```json
  { "type": "approval.requested", "timestamp": "2027-05-01T12:00:00.000Z",
    "data": { "projectId": "pa", "approvalId": "<uuid>", "tool": "send_email", "runId": "<16 hex>",
              "expiresAt": "2027-05-01T12:10:00.000Z", "inboxUrl": "https://console.example.com/p/pa/approvals" } }
  ```

  It is signed and delivered like the budget messages (at least once, dedupe on `webhook-id`). **Receivers must ignore
  `type` values they do not know**; more types may come.
- The project delete preview and the delete include `approvals`.

### Agent versions on the Console (stage 7.2)

The server half of "Agent versions" above (the web half is under "Web app", Agents). An admin stores an agent's config (system prompt, model, tool
allow-list, params) as numbered **versions** that never change, and points **aliases** (`prod`, `staging`, any
`^[a-z][a-z0-9-]{0,31}$`) at them; the SDK loader reads one alias with the project key. Moving an alias back is the
rollback. Members see everything; creating versions and moving aliases are admin actions, both audited.

| Route | Auth / role | Answer |
|---|---|---|
| `GET /v1/agents/:agentId/aliases/:alias` (and `HEAD`) | ingest key | `200 { agentId, alias, version, config, createdAt }` with a strong `ETag`, `Cache-Control: private, no-cache`, `Vary: Authorization`; `304` (no body, same three headers) when `If-None-Match` matches (exact, weak, a list or `*`); `404 AGENT_NOT_FOUND` / `ALIAS_NOT_FOUND` (also another project's agent, or a malformed id or alias); the key's rate bucket is shared with ingest |
| `GET /api/projects/:id/agents` | member | the released `{ agents }` (agent ids seen in runs) plus `versioned`: each versioned agent with its aliases, latest version and last change, last change first |
| `GET /api/projects/:id/agents/:agentId?before=&limit=` | member | the agent, its aliases, a page of versions newest first (`lastRunAt` per version), `total`, `next`, `spanRetentionDays` |
| `GET /api/projects/:id/agents/:agentId/versions/:version` | member | one version: config and metadata, aliases on it now, `aliasesHeldBefore`, `lastRunAt`; `404 VERSION_NOT_FOUND` with `latestVersion` |
| `POST /api/projects/:id/agents/:agentId/versions` | admin (+ CSRF) | `{ config, note? }` → `201 { version }` (creates the agent on its first version); `400 AGENT_VERSION_INVALID` (field path; size refusals add `bytes` and `limit`) / `AGENT_VERSION_SECRET` (path and class); `409 AGENT_VERSION_UNCHANGED` (same as the newest) / `AGENT_LIMIT` (`cap`, `limit`); audit `agent_version_created` (hash and size, never the config or the note) |
| `PUT /api/projects/:id/agents/:agentId/aliases/:alias` | admin (+ CSRF) | `{ version, expectedVersion }` (`null` for a new alias) → `200 { alias, version, moved, from }` (`moved: false` when it already points there); `409 ALIAS_MOVED { current, by, at }` when someone moved it since you looked; `409 AGENT_LIMIT` at 20 aliases; audit `agent_alias_moved` |
| `GET /api/projects/:id/agents/:agentId/aliases/:alias/moves?cursor=` | member | the alias history, newest first, `movedBack` per move (back to an earlier version the alias held before) |

- **Limits** (not configurable): 200 agents per project, 1,000 versions per agent, 20 aliases per agent, 256 MiB of
  version config per project; a version's prompt ≤ 32 KiB, model ≤ 200 characters, ≤ 128 tools, flat params ≤ 4 KiB,
  the whole config ≤ 64 KiB, note ≤ 500 characters. Versions and aliases are kept as long as the project; there are no
  delete routes. The project delete preview and the delete include the four agent tables.
- **The runs list** takes `agentVersion` together with `agent` (`?agent=support-bot&agentVersion=7`; `fallback` for runs
  that started on the app's shipped config); `agentVersion` alone is a `400`.
- **Secrets in a version are refused, not stored.** A config whose prompt, model, tool names, params or note match one
  of the SDK's built-in secret classes (API keys, bearer tokens, JWTs, private keys, credential assignments, card
  numbers) is refused with the field path and the class, never the value. **This is a guard, not a guarantee:** only the
  built-in classes are found (a `NAME=value` credential is found on a line of its own, not in the middle of a
  sentence). Keep secrets in the app's own configuration.
- **Versions cannot be changed, by design and in the database.** A trigger refuses any `UPDATE` of `agent_versions`, so
  a bug cannot rewrite a version that ran. It guards against code mistakes, **not against a hostile database owner**,
  who can disable the trigger: it is not a tamper-evident log.
- **Prompts are kept forever,** with the project: they are in every daily dump for as long as the dumps are kept, and
  they leave only with the project (and the dumps that held it). Prompts can hold business text; treat the dumps
  accordingly.
- **Keep operator statement logging off in production.** The Console keeps version configs out of the PostgreSQL log
  on errors (no CHECK on content columns; every agent write sets `log_parameter_max_length_on_error = 0` for its
  transaction). But `log_statement = 'all'` or `log_min_duration_statement` (superuser settings) log every statement's
  parameters, configs and run content alike; leave them off, or treat that log like the database.
- **Caching:** apps revalidate (60 s by default); a `304` is one primary-key read. The reads are not counted in the
  System page's ingest numbers.

### Evals on the Console (stage 8.2)

Console 0.6.0 stores the runs `steward-eval` posts and judges them against each suite's gate on the server, so a CI
job's exit code follows the gate you set on the Console.

| Route | Who | What |
|---|---|---|
| `POST /v1/evals` | key of scope `evals` | one run (≤ 1,000 cases, ≤ 1 MiB); `201` created, `200` replay of the same bytes, `422 EVAL_RUN_MISMATCH`, `409 EVAL_LIMIT` (100 suites, 2,000 runs per UTC day), `400 EVAL_INVALID` / `EVAL_SECRET` (path + class, never the value) |
| `GET /api/projects/:id/evals` | member | suites: gate, last run, `runs30d`, `total` |
| `GET /api/projects/:id/evals/:suite` | member | the suite: gate (`gateEtag`, `gateUpdatedAt`, `gateUpdatedBy`), trend (`mode: 'runs'`, or `'daily'` buckets past 500 runs), version comparison |
| `GET …/evals/:suite/runs`, `…/runs/:run`, `…/runs/:run/cases`, `…/cases?id=` | member | runs (25 a page), a run (stored verdict, reasons, gate snapshot, baseline), cases (failing first, `newlyFailing`, `runStored`), a case's last 30 runs |
| `PUT …/evals/:suite/gate` | admin | `{ "gate": … \| null }` with `If-Match: "<gateEtag>"` (`428` without, `412 GATE_CHANGED` with the current gate), or `If-None-Match: *` to create a suite; `400 GATE_INVALID` names the field |
| `POST …/evals/:suite/gate/test` | admin | "Test this gate": the verdict and reasons for the last run, and how many of the 30 before it would pass or fail |
| `GET …/evals/:suite/delete-preview`, `DELETE …/evals/:suite` | admin | `{ runs, approxCases }`; the delete needs `If-Match` |

- **Gate** (wire names): `minPassRate`, `minScores` (1–8 names), `baseline: { alias, ref (default refs/heads/main),
  maxPassRateDrop, noNewFailures }`, `onMissingBaseline: 'pass' | 'fail'`. The baseline is the newest run **stored as
  passing** on `ref` for the alias's current version. Changing a gate never rewrites a stored verdict.
- **Reasons** (the same bytes in the `/v1` answer, the stored run, "Test this gate" and the lines `steward-eval` prints):
  "pass rate 86% is below the minimum 90%", "helpfulness mean 0.79 is below 0.80", "helpfulness mean: no case reports
  this score (minimum 0.80)", "pass rate dropped 7 pts vs the baseline (max 5)", "5 cases fail that passed on the
  baseline" ("1 case fails …"), "gate cannot resolve its baseline: no passing run of support-bot v7 (prod) on
  refs/heads/main yet; on missing baseline = pass; the first passing gated run on that ref becomes the baseline", and
  "gate cannot resolve its baseline: <why>" (no agent id on the run, an unknown agent or alias: a fail whatever
  `onMissingBaseline` says). Shares print with one decimal, a trailing .0 dropped.
- **Eval runs hidden:** the runs list, error groups and the agent page's last run per version leave out eval case runs
  (`eval:<runKey>` sessions) and say how many they hid ("1,000+" past 1,000); `includeEval=1` shows them.
- **Deletes and the purge:** deleting a suite or a project queues its runs; the jobs leader removes the case rows in
  the background (25 runs per transaction). The System page shows the queue, since when, and the purge's last error
  (a code); with `STEWARD_CONSOLE_JOBS=off` on every instance nothing purges.
- **Retention:** run rows are kept; case rows follow the project's span retention; case details (judge text) follow the
  approvals rule (the content retention, at most 30 days).
- **Rolling back to 0.5.0:** stop every Console, then `steward-console migrate --down-to 0008` (it refuses with
  `CONSOLE_RUNNING` while one is connected, and dumps first to `pre-migration.0009-0008.<stamp>.dump`; `--no-dump` or
  `--dump-to <dir>` when no backup dir is set). Every eval suite, run, case and `evals` key is removed.

### OpenTelemetry traces on the Console (stage 9.2)

Console 0.7.0 receives traces from apps that are not built on Steward, over OTLP/HTTP: `POST <publicUrl>/otlp/v1/traces`,
JSON or protobuf, plain or gzip. Point any OpenTelemetry SDK or Collector at it with a project key of scope `ingest`:

```sh
OTEL_EXPORTER_OTLP_ENDPOINT=https://console.example.com/otlp
OTEL_EXPORTER_OTLP_HEADERS=Authorization=Bearer%20stw_<keyId>_<secret>
OTEL_METRICS_EXPORTER=none
OTEL_LOGS_EXPORTER=none
```

**What is stored.** Each trace becomes a run: a span without a parent is the run, every other span of the trace goes
under it (a child that arrives before its root waits and moves under it when the root comes; spans whose parent never
arrives go under the trace's root with the smallest span id). GenAI model calls (`gen_ai.operation.name` `chat`,
`text_completion`, `generate_content`, `embeddings`) become model spans with a usage row, `execute_tool` a tool span,
everything else a generic span; a span with status `ERROR` is an error (its `error.type`, else `OTLP_ERROR`) and shows
in the error groups. Only a fixed list of non-content attributes is kept (GenAI request settings, response ids and
finish reasons, `http.request.method`, `http.response.status_code`, `server.address`, `error.type`, `service.name`, …);
URLs, queries, headers, exception messages and every unknown attribute are dropped and only counted. The status
message is never read. Session ids come from `session.id` or `gen_ai.conversation.id` (an `eval:` id from an app that
is not Steward is stored as `otlp:eval:…`, so it never hides the run from the production lists); agents from
`gen_ai.agent.id` or `gen_ai.agent.name`, without a version.

**Prompts and answers** (`gen_ai.input.messages`, `gen_ai.output.messages`, `gen_ai.system_instructions`, …) are never
kept as attributes. With the project's content switch on they are stored as run content, redacted by the Console's
rules only (the app has no Steward SDK to redact first) and kept 30 days; with it off they are dropped and counted.

**Cost.** Model calls are priced at ingest from the Console's price table (`/api/model-prices`, below) with the SDK's
own formula; a model the table does not know is stored with cost unknown (never 0). Spans from Steward's own OTLP
exporter (scope `steward`) keep the cost Steward sent when it is a valid number up to 1,000,000 USD, else the table
price is used and counted; a Steward call Steward left unpriced stays unpriced. A price change applies to new spans
only. Steward apps should use `consoleExporter` instead: the project page says so when it sees Steward's own spans.

**What OTLP apps do not get.** No "running now" (OTLP sends finished spans), no hard budget stop (the Console cannot
stop an app it does not run — their spend counts toward the soft alert, not the hard limit), no approvals, no agent
versions.

**Answers** (always a `google.rpc.Status` body in the request's encoding): `200` (with `partialSuccess` when some spans
were refused: invalid ids or times, text with U+0000, another project's `steward.project.id`, a daily cap), `400` (not
decodable), `401`/`403` (no key, or a key of another scope), `413` (over the size limit, before or after gzip), `415`,
`429` (the per-key request rate), `503` + `Retry-After: 5` (the database is unavailable). `/otlp/v1/metrics` and
`/otlp/v1/logs` answer `404`.

**Settings.**

| Setting | Default | Meaning |
|---|---|---|
| `STEWARD_CONSOLE_OTLP` | `on` | `off`: every `/otlp` path answers `404` |
| `STEWARD_CONSOLE_OTLP_MAX_BYTES` | 4,194,304 | body limit (1–64 MiB), applied before and after gzip; also sizes the decode workers' memory (below) |
| `STEWARD_CONSOLE_OTLP_SPANS_PER_DAY` | 20,000 | spans per project per UTC day; over it, `partialSuccess` (0 = off) |
| `STEWARD_CONSOLE_OTLP_SPANS_PER_DAY_TOTAL` | 50,000 | spans per install per UTC day (0 = off) |
| `STEWARD_CONSOLE_OTLP_SPANS_PER_DAY_FLOOR` | 2,000 | every project's first spans of the day that the install-wide cap never refuses |

**Decoding and memory.** Bodies are decoded off the request thread, in 2 worker threads (1 on a one-core machine),
one batch each at a time; up to 16 more batches wait, and beyond that the Console answers `503` with `Retry-After: 5`.
Each worker may use at most max(256 MB, 2 × the heap a legitimate batch of the size limit needs): 256 MB at the 4 MiB
default, 640 MB at 64 MiB (measured: a legitimate 4 MiB protobuf batch peaks at 103 MB, a 64 MiB one at 320 MB). A
body that decodes to more answers `413` ("the body decodes to more than this Console accepts"); the worker is replaced
and the Console keeps running. Plan for up to about 640 MB of decode memory at the default limit and 2.3 GB at 64 MiB
(the workers plus 16 queued bodies), on top of the Console itself. System's OTLP row counts queue-full refusals and
bodies that ran a worker out of memory.

**Where to look.** The project read (`GET /api/projects/:id`, `otlp`) gives the endpoint, today's spans, refusals by
class, prompts dropped, text replaced with U+FFFD, spans waiting for their root and whether Steward's own exporter was
seen. The System page (`otlp`) gives the caps, today's install total, per project today's numbers (cap hits, cost
fallbacks, U+FFFD replacements, spans waiting for a root) and the root sweep's last run (a jobs-leader loop every 10
minutes that re-points rows a crash left waiting). Daily counters are kept 400 days.

**Price table.** `GET /api/model-prices` (member; `?after=&limit=`), `PUT /api/model-prices/:model` (admin;
`{ inputPerMTok, outputPerMTok, cacheReadPerMTok?, cacheWritePerMTok? }`, 0–1,000,000 USD per million tokens),
`DELETE /api/model-prices/:model` (admin), `POST /api/model-prices/import` (admin; a LiteLLM
`model_prices_and_context_window.json` up to 32 MiB, parsed in a worker thread; `?dryRun=1` previews
`{ added, changed, unchanged, skipped }`; apply writes only the added and changed models). Every change is audited.

**Budgets with OTLP spend.** `spentUsd` in the budget block stays the spend the hard limit counts (Steward apps); the
new `allSpentUsd` is all spend, which the soft alert counts. OTLP ingest checks the alerts itself (at most once a
minute per project).

**Large project deletes.** A project with more than 200,000 spans, usage and content rows is deleted in the
background: at once it disappears from every list and route (404), its keys are revoked, its queued webhook messages
are dropped and an open live view reconnects without it; the jobs leader then deletes its rows in sweeps of 1,024-block
batches (8 MiB of a table each; a restart resumes from the saved cursor), repeated until one sweep finds nothing and
saw no write to the project. After 5 sweeps that were not clean, System shows the error `EPURGE_NOT_CLEAN` and the
next job run (every 30 seconds) starts again. A purge of more than 2,000,000 rows then waits for PostgreSQL's vacuum of
spans, usage and content (autovacuum runs it anyway; after an hour the Console runs `VACUUM (ANALYZE)` itself), so
the final delete plans on fresh statistics; System shows it as "waiting for database cleanup". Only then is the id
free. The Console's own VACUUM works when its role owns the database or the tables (as the Compose setup and the
`CREATE ROLE` above arrange). If it may not vacuum them, System shows `needs_manual_vacuum` with the error
`EPURGE_VACUUM_DENIED`: run `VACUUM (ANALYZE) spans, usage, content;` as the tables' owner, and the next job run frees
the id.
The System page lists it as being deleted until then, and its id cannot be reused before (`409 PROJECT_DELETING`).

**PostgreSQL logging.** The Console never lets PostgreSQL log statement parameters on an error. If you turn on
statement logging (`log_statement`, `log_min_duration_statement`), also set `log_parameter_max_length = 0` (a
superuser setting), or successful statements are logged with their parameters. This applies to both ingest writers,
`/v1/events` and `/otlp`: span attributes, session ids and names would reach the log (content is redacted before it
reaches a statement).

### Serve keys on the Console (stage 9.3)

A **serve key** is a project key of scope `serve` that a future `steward serve` hands out to the apps and people who
call it. It cannot send anything: every `/v1` route and `/otlp` refuse it with `403 KEY_SCOPE` ("this key is a serve
key: give it to callers of steward serve; it cannot send data"), and `/api` ignores keys altogether. Admins create,
list and revoke serve keys on the same routes as other keys (`POST /api/projects/:id/keys { label, scope: "serve" }`;
shown once, audited); members may not create them.

**A serve key's limits (0.9.0).** Admins set a serve key's monthly budget and rates with
`PATCH /api/projects/:id/keys/:keyId { budgetSoftUsd?, budgetHardUsd?, runsPerMinute?, concurrentRuns? }`: an absent
field stays, `null` clears it. Money is 0 … 999,999,999.999999 USD with at most 6 decimals (a **$0 hard limit refuses
every run** with the key until it is raised; revoking stays the way to disable a key); rates are whole numbers
1 … 1,000,000. A bad field answers `400 VALIDATION` with `fields: { <name>: <rule> }` (`above_hard`, `min_0`, `min_1`,
`whole_number`, `max`, `max_6_decimals`, `not_a_number`, `unknown`) and nothing is saved; an ingest or evals key `400 VALIDATION` ("only
serve keys have limits"); a revoked key `409 KEY_REVOKED`. Each change writes one `key_limits_updated` audit row with
the changed fields from → to (a save that changes nothing writes none). Every key answer (list, create, revoke, edit)
carries `budgetSoftUsd`, `budgetHardUsd`, `runsPerMinute`, `concurrentRuns` (null = none; always null for ingest and
evals keys), `budgetState` (`none`, `ok`, `soft`, `hard`; null for ingest and evals keys), `refusedUntil` (the start of
the next budget month while the key is at its hard limit) and the key's month spend `spentUsd` / `allSpentUsd`.

**Spend per key.** Events a `steward serve` sends for a serve-key caller carry `caller.keyId`; ingest stores it as the
run's and the usage row's serve key only when it names a serve key of the same project (revoked ones too), otherwise it
stays in the span's attributes only. The first validated key of a span stays: a later event of the span without
`caller`, or naming another key, keeps it, and a model call's usage row takes its span's key. A key's month spend counts those usage rows, split like the project's
(`spentUsd` = what its hard limit counts, `allSpentUsd` = all of it). Each crossing of a key's soft or hard limit
records **one alert per key per threshold per budget month** and, with the budget webhook on, sends one
`budget.threshold_crossed` message whose `data` also carries `serveKeyId`; the project's own alerts and their
deliveries never mix with a key's (the deliveries list carries `serveKeyId`).

**Reads.** Every run row (runs list, running now, a run's trace, a session's runs) carries `serveKey: { id, label }`
or `null`; `GET /api/projects/:id/runs?serveKey=<key id>` lists one key's runs, its running group included (the other filters leave that group whole). `GET /api/projects/:id/usage?by=serve_key`
(same `range` as the Usage page) answers `{ range, from, to, byServeKey: [{ serveKey: { id, label, revoked } | null,
runs, calls, tokens, costUsd, unpricedCalls }] }`: one row per key with spend or runs in the range, then the "no
caller" row (`serveKey: null`), so the rows add up to the page's totals.

**Checking a serve key.** The project's `steward serve` process calls `POST /v1/serve/authorize` with its **own**
`ingest` key in `Authorization` and the serve key its caller presented in the body:

```sh
curl -sS https://console.example.com/v1/serve/authorize \
  -H 'authorization: Bearer stw_<ingest keyId>_<secret>' -H 'content-type: application/json' \
  -d '{"key":"stw_<serve keyId>_<secret>"}'
```

| Answer | When |
|---|---|
| `200 { active: true, projectId, keyId, budget, keyBudget, limits }`, `Cache-Control: private, max-age=60` | a live serve key of the caller's project; `budget` is the block `GET /v1/budget` answers (with `allSpentUsd`); from 0.9.0 `keyBudget` is the key's own month block (with `refusedUntil` while hard) and `limits` the rates set on it (`{}` = none). `steward serve` refuses serve keys from a Console without them |
| `200 { active: false }`, `Cache-Control: private, max-age=5` | anything else: unknown, wrong secret, malformed, revoked, an `ingest` or `evals` key, another project's serve key. One body for every reason, as in OAuth token introspection (RFC 7662) |
| `400 SERVE_INVALID` | the body is not `{ key: string }` (other fields are ignored) |
| `413 BODY_TOO_LARGE` | the body is over 1,024 bytes |
| `401 KEY_INVALID`, `403 KEY_SCOPE`, `429 RATE_LIMITED` | about the caller's own key (missing or revoked; a serve or evals key; its request rate) |
| `503 DB_UNAVAILABLE` + `Retry-After: 1` | the budget (the project's or the key's) could not be read; retry, and keep the last known answer meanwhile |

The full contract, with the cache rules a client follows, is `contracts/serve/v1/` (`authorize.json` and its README);
the route is tested against it. In short: cache an active answer at most 60 s and an inactive one at most 5 s, keyed by
the SHA-256 of the presented key; so **a revoked serve key keeps working for up to 60 s** at a `steward serve` that
cached it (the Console itself answers `active: false` at once). The budget inside a cached answer can be up to 60 s old,
the same fail-open stance as the SDK's budget guard.

Every checked key takes the same path (one lookup by key id, one constant-time compare, whatever the key is), so the
answer time says nothing about why a key is inactive. The Console logs one line per check with the **caller's** key id
and `active`, never either key; a key's secret never reaches a SQL statement. An active check records the serve key's
last use at most once a minute: the keys list's `lastUsedAt` and the System page's `lastCheckedAt` for that key. A
serve key has no ingest health, so its System row sends `null` there. Measured on the A2 year seed plus a project with
93,000 usage rows this month (`bench/serve-authorize.ts`, Node 24.24): p99 under 50 ms in every leg, about 9–11 ms
for one caller and 22 ms for ten at once when the key is active (the budget read), under 5 ms when it is not; the first
requests after a start, which also open the database connections, stayed under 50 ms.

## Web app (stages 3.2, 3.3)

The Console serves its own web app (`console/web`, Vue 3 on the repo-root `DESIGN.md`) at `/`: open the public URL
(logins on) or `http://127.0.0.1:7430` (logins off). It is built 1:1 from the picked design sketch (variant A,
`sketches/console/`); the design records are in `docs/design-system/`.

| Screen | Path | Who |
|---|---|---|
| Create the first admin (paste the claim token) | `/setup` | anyone, until an admin exists |
| Sign in ("Forgot your password?" shows the CLI line) | `/login` | anyone |
| Set a password to join / Choose a new password | `/invite#token=…`, `/reset#token=…` (the token stays in the fragment and is removed from the address bar) | the link's holder |
| Projects & keys: projects, a project's keys with ingest health, the connect snippet, settings, delete with the counts it removes | `/admin/projects`, `/admin/projects/<id>` | members read; admins change |
| Users: roles, invites, disable, reset hint, sign everyone out | `/admin/users` | members read; admins change |
| Audit log (newest first, 50 per page, Older) | `/admin/audit` | members |
| Runs: "Running now" pinned above the finished runs, status / agent / text filters (in the address), Newer / Older pages of 50, a row opens the peek drawer with "Spans worth a look" | `/p/<project>/runs`, `?run=<id>` | members |
| Run detail: the span tree (expand / collapse, the waterfall on one time axis), "Next error", the span's details (a panel from 1440 px, a drawer below); running and abandoned banners | `/p/<project>/runs/<runId>`, `?span=<id>` | members |
| Sessions (newest activity first) and a session's runs in a drawer | `/p/<project>/sessions`, `/p/<project>/sessions/<id>` | members |
| Errors of the last 24 h: each failed span counted once, grouped by where and code, the code's meaning ("unknown code" for one the SDK does not define), "Newest run" opens the failing span | `/p/<project>/errors` | members |
| Usage over 7 / 30 / 90 UTC days: cost, tokens, model calls and unpriced calls against the previous period, cost per day stacked by model (tokens per day when nothing is priced; an unpriced model is listed "(unpriced, not drawn)"), by model and by agent | `/p/<project>/usage?range=30d` | members |
| System: banners (backup failed or stale, restore check failed, retention missed, disk high, backups off), ingest numbers, jobs with their next run, ingest health per key, storage, unknown events | `/admin/system` | members |
| Budgets (0.3.0): the month's meter, period and alerts, the limits, the webhook and its delivery log | `/p/<project>/budgets` | members read; admins change |
| Approvals (0.4.0): the waiting tool calls, a drawer per call with the decisions, History | `/p/<project>/approvals`, `?ap=<id>` | members read; admins decide |
| Evals (0.6.0): the suites posted by CI; a suite's gate, pass-rate trend (or its text table), versions and runs; a run's verdict, reasons and cases; a case's history; the gate dialog with "Test this gate"; suite delete | `/p/<project>/evals`, `/p/<project>/evals/<suite>`, `…/runs/<runId>`, `…/cases?id=<case>` | members read; admins edit gates and delete suites |
| Agents (0.5.0): the versioned agents; an agent's Versions, Aliases and History tabs; a version page and the diff between two versions | `/p/<project>/agents`, `/p/<project>/agents/<agentId>?tab=versions\|aliases\|history&alias=<alias>`, `/p/<project>/agents/<agentId>/versions/<n>?compare=<m>` | members read; admins create versions and move aliases |

- **Budgets (0.3.0).** "Budgets" sits in the project nav; on a server without the budget routes (a 0.2.x Console)
  the request answers 404 and the entry stays hidden. The page shows the **meter**: month-to-date spend on a bar with
  the soft and hard ticks, "Under the soft limit", "Over the soft limit" (warning) or "Over the hard limit" (danger, with "Model calls are
  stopped for apps using the budget guard, until the limit is raised or the month ends"), and an info line when unpriced calls counted as $0. Under it: the period in UTC with the local
  time the month resets, **alerts this period** (soft and hard, the time crossed and the delivery's state) and the
  **limits** form (admins: soft and hard in USD, both above 0 and soft not above hard, checked before saving; members
  see the values only).
- **Banners.** Every project page shows the budget's **current** state: soft → a warning banner with "Dismiss for this
  month" (kept in this browser for this UTC month, so it comes back next month); hard → a danger banner, "Model calls
  are stopped", never dismissable, with "Change limits" for admins. Raising the hard limit above spend turns it into
  the soft banner at the next load; lowering a limit below spend shows its banner at once.
- **Webhook settings.** Admins add or change the HTTPS URL in a dialog (a refused URL names its reason, such as
  `not_https` or `blocked_address`). The **signing secret is shown once** in its own dialog with Copy and a warning;
  closing it removes it from the page, and it is never kept in the browser's storage or the address. Rotate secret
  (confirm, then the new secret once), Remove (confirm) and "Send test webhook" (one per 10 s). The card shows the
  host only, enabled or "disabled: the receiver answered 410" (save the URL again), and "secret key not set" with Add
  disabled when `STEWARD_CONSOLE_SECRET_KEY` is missing. Members see the host and the log, never the URL path or a
  secret.
- **Delivery log.** The last 30 days: time, soft / hard / test, attempt n of 3, status (Delivered, Retrying with the
  next attempt time, Failed after 3, Refused 410), HTTP status, error class and the message id; never the URL path.
  "Load more" for older rows.
- **System page.** A "Budgets and webhooks" section: the secret key (set, not set, or webhooks under an unknown key id
  with the rotate command), the webhook sender (running, off on this instance, or off because the key is missing), the
  budget query's p99 over 5 min, deliveries in the last 24 h (delivered, failed with the failing projects) and pending.
  A webhook whose last 3 deliveries failed and one disabled by a 410 show danger banners naming the project. Key
  health (System and the project's keys) gains **"Last budget check"**: the last `GET /v1/budget` by that key, "never"
  when the app does not run the budget guard. A run stopped by the guard reads "Stopped by the project's hard budget"
  with `BUDGET_EXCEEDED` in its peek and trace. Since 0.8.0 its denied model call opens with "Denied by
  `steward.budget`" / `decision deny · code BUDGET_EXCEEDED · state hard · spent $60.02 of $60.00 hard`: the spend and
  hard limit the guard knew when it denied (apps on SDK 0.16.0). Calls denied by an older SDK keep the code and
  "Denied by steward.budget: <reason>".
- **Approvals (0.4.0).** "Approvals" sits under Control with the number of waiting calls as a badge (the inbox's
  `total`; no badge at 0). The page lists **Waiting** calls, soonest expiry first: tool, the time left (m:ss on the
  Console's clock, warning-toned under a minute), how long it has waited, the run and the arguments' size or "N
  redacted" / "cut at 64 KiB"; past 500 the heading reads "500 of N". "App not waiting" marks a call whose app stopped
  checking 30 s ago: a decision is recorded but probably not used. A row opens a **drawer**: Approve, Deny and Edit
  arguments (admins), the facts, and the arguments **verbatim** as the app sent them (text, never parsed;
  `[REDACTED:…]` markers highlighted; "N values redacted" or "cut at 64 KiB (N shown)" under it). The list follows the
  live stream (`approvals`) and `/p/<project>/approvals` is the link a webhook's `inboxUrl` opens.
- **Decisions.** **Approve** asks once more ("Approve <tool>?", the time left, Cancel · Approve; it opens on Cancel so
  Enter never approves by accident). **Deny** takes an optional reason (≤ 500 characters, with a counter); the model
  reads "denied by <you>: <reason>". **Edit arguments** opens the stored arguments as a JSON object to change: refused
  before sending when it is not JSON, not an object or over 64 KiB, and by the server when it holds a value that looks
  like a secret (`APPROVAL_EDIT_SECRET`); it is off, with the reason, when the arguments were redacted or cut. Races
  end in a notice: "Already approved by <name>" (another admin was first), "<tool> expired while the dialog was open"
  (the countdown reached 0:00 or the server said so), "<tool> was cancelled: the run was stopped". A double click sends
  one request.
- **History** (newest first, kept up to 30 days): tool, result, by, when, note and run, with "Load more". Results:
  Approved, Edited, Denied, Expired, Cancelled, and **"Approved, too late" / "Edited, too late"** when the answer
  reached the app after its deadline (note "not run: …"). An approval given while the app was not waiting reads "the
  app was not waiting; nothing ran". "By" shows the decider's name, the full label ("Name <email>") on hover; notes stay
  on one line, the full text on hover.
- **Runs.** A run waiting on a gated call shows "Waiting for approval: <tool>" with the time left and "Open in
  Approvals" (on the run page, in the peek and on the tool span); once decided, the decision ("Denied by Ana Lima:
  “reason”", "Approved by …, too late: not run", "The app was not waiting, so <tool> did not run.") with a link to
  History.
- **System.** The Ingest tiles gain **Long-polls** (open / instance cap), and an **"Approval long-polls"** section lists
  the projects with waiting polls against the per-project cap, with a warning naming
  `STEWARD_CONSOLE_APPROVAL_WAITS_PER_PROJECT` for a project at its cap.
- **Webhook events.** The webhook card on the Budgets page has **Events**: "Budget alerts" and "Approval requests" (a
  webhook from 0.3.0 loads with only Budget alerts). Saving events sends the selection only: the secret is not
  rotated and not shown. With neither ticked Save is off ("Pick at least one event, or remove the webhook."). The
  delivery log labels an `approval.requested` message "Approval".
- **Agents (0.5.0).** "Agents" sits under Control; on a server without agent versions (a 0.4.x Console, whose agents
  answer has no `versioned` list) the entry stays hidden. The **list** shows each versioned agent with up to three
  alias pills (`prod → v7`, each opening that version), its latest version and its last change ("2 h ago · Ana
  Lima"), last change first; with none, how an app loads one (`agentLoader({ agentId, alias })`). An **agent** has
  three tabs, kept in the address: **Versions** (newest first, 50 at a time with "Load more"; note, the aliases on
  each, who created it, **Last run** — "last run 3 min ago" or "no runs in the last 365 d", the project's span
  retention — and the config size), **Aliases** (version, who moved it when, "History") and **History** (an alias's
  moves newest first with their total; "created → v1" for the first, a "moved back" pill for a return to an earlier
  version). A **version page** shows who created it, the note, aliases, model, size and the hash's first 8 characters,
  the last run, the **system prompt verbatim** (text in a box that wraps; never rendered as Markdown or HTML), the tool
  allow-list and the params. "Runs on this version" opens the runs list filtered to it, and **"Copy config as JSON"**
  (everyone) copies `{ systemPrompt, model, tools, params }`, exactly the shape the SDK takes as `fallback`.
- **Diff.** "Compare with…" (or `?compare=<m>`) shows the system prompt as a line diff computed in the browser (each
  added or removed line marked by sign and colour and announced to screen readers, "3 lines added · 2 removed") and
  the changed fields (model, tools `+`/`−`, params added, removed or `old → new`). Two versions with the same config
  say so with the hash; prompts that differ in more than 4,000,000 line pairs read "Too large to compare line by line"
  with links to both versions. The two version pickers list the loaded versions, load older ones ("Older versions…")
  and take a typed number, so any version can be compared.
- **Writing (admins).** **"Create version"** (the list: a first version with an Agent id; an agent: prefilled from the
  latest; a version: "Create version from this") counts the prompt's UTF-8 bytes (32,768 at most) and the note's
  characters (500) as you type, takes tools one per line and params as key + JSON value rows, checks the JSON in the
  browser, and shows the server's refusals with the field marked: a value that is not flat, **a value that looks like a
  secret** (named by field and class, never echoed), "nothing changed" (the same as the newest version), a limit, or
  a config over 64 KiB. The new version is highlighted. **"Move"** on an alias shows what changes (prompt lines added
  and removed, then the fields), links the full diff, and names the move ("Move prod back to v6" when prod held v6
  before); if someone else moved the alias meanwhile, nothing changes and the dialog says who moved it where and when,
  with "Now" refreshed, to confirm again. **"New alias"** checks the name (`^[a-z][a-z0-9-]{0,31}$`) and stops at 20
  aliases per agent. Members see everything with "Admins create versions and move aliases." and no write button.
- **Runs.** The runs list has a **Version** column after Agent (`v3`; "Fallback config" in italics when the app could
  not reach the Console at start and used its shipped config; any other text as sent) and, once an agent is chosen, a
  **version filter** (the six newest, "Fallback config"; `?agent=<id>&ver=<n>` in the address). The run page and the
  peek show "Version 3", linking to the version.
- **Audit.** "Created an agent version" (`support-bot v8, 4.1 KB (shop project)`: the size and hash only, never the
  config or the note) and "Moved an alias" (`prod v7 → v6 (shop project)`).
- **Roles.** Members see every admin page read-only with "Members can view this page. An admin makes changes." and
  no admin button. **Logins off** is local mode with admin rights: no sign-in, no Users (it says why), the user menu
  holds the theme and a note instead of the account items.
- **Shell.** A 232 px sidebar from 1024 px; below that a 48 px top bar and the same sidebar as a drawer. The project
  switcher names the project the page is about (else the last one, remembered per browser); the user menu has Change password, Dark/Light theme (kept per
  browser, else the system's) and Sign out. The nav: Monitor (Runs, Sessions, Errors, Usage), Control (Approvals,
  Budgets) and Admin (Projects & keys, Users, Audit log, System); `/` opens the last project's Runs (Projects when there
  is no project yet).
- **Keyboard.** Every control is reachable with Tab and shows a 2 px focus outline. Dialogs take focus to their first
  field, keep it inside, close with Esc and return it. Menus: Enter or ↓ opens, ↑/↓ move, Esc closes. The project
  switcher: type to filter, ↑/↓, Enter. Table rows that open a page or a drawer take Enter; Esc closes the drawer
  and returns focus to the row. The span tree is one Tab stop: ↑/↓ move, → expands or enters the row's cells, ←
  collapses or goes to the parent, Home/End, Enter shows the span. Wide tables, code blocks and a long page take
  focus when they scroll, so the arrow keys scroll them.
- **Times and numbers.** Lists show app time (the event's `ts`); "abandoned" (no end 24 h after the run's first
  event reached the Console) and the Errors window use the Console's receive time. A run row's numbers are its whole
  subtree (sub-runs included). A cost with no price reads "unpriced", never $0; a partly priced one adds "+ N
  unpriced". Usage days are UTC; a day without calls is an empty day on the chart.
- **Live.** All tabs of a browser share one live stream (`GET /api/live`, one Web Lock `steward-live` elects the
  reading tab, a `BroadcastChannel` hands events to the others; closing that tab hands the stream over). A batch
  refetches only what shows the projects it names: page 1 of Runs (any filters) and its running group, an open run
  whose trace holds a named run, Sessions page 1, Errors, Usage, the project's keys, Projects and System; older pages
  stay as they are. The line under the title reads "Live · updated N s ago"; after the stream ends it reads "Live
  updates paused. Reconnecting in N s" counting down to the real next attempt (2, 4, 8 … 60 s) with Reconnect. A 401 or a
  revoked session sends every tab to sign-in; a full server (503) is retried after `Retry-After`.
- **Expired session.** Any call that answers 401 opens sign-in with "You were signed out" and returns to the page
  after signing in.
- **Headers.** The HTML and its assets carry `Content-Security-Policy: default-src 'self'; base-uri 'none'; object-src
  'none'; frame-ancestors 'none'; form-action 'self'`, `X-Content-Type-Options: nosniff` and `Referrer-Policy:
  strict-origin-when-cross-origin` from the Console itself (Caddy no longer sets a CSP). `/assets/*` (hashed names)
  are cached for a year (`immutable`), the HTML is `no-cache`. Unknown `/api`, `/v1`, `/otlp` and `/assets` paths stay
  404 problem JSON.
- **Where the files are.** The image builds the app and sets `STEWARD_CONSOLE_WEB_DIR=/app/console/web/dist`; from a
  checkout the Console serves `console/web/dist` after `pnpm --filter @mainactordev/steward-console-web build`.
  Without a build it serves the API only and logs one line. Development: `console/web/README.md`.

### Evals and CI gates

Console 0.6.0's Evals pages (built 1:1 from the picked sketch E1, "trend first"):

- **Suites** (`/p/<project>/evals`): suite, gate in words, last verdict, pass rate, runs in 30 days, last run. With no
  suite yet, the page shows the CI snippet: create a key of scope **evals** (Projects & keys → Create key → Scope
  "evals"), store it as `STEWARD_CONSOLE_KEY` in CI with `STEWARD_CONSOLE_URL`, and run `npx --no -- steward-eval post
  eval-results.json` (from the project that depends on the SDK; `--no`: never download) after the evals; the step exits 1 when a run fails the gate (with the reasons as annotations
  under GitHub Actions), 0 when it passes or the suite has no gate.
- **A suite:** the gate card (the rule in words, who set it and when, "the CI step fails when a run fails the gate"),
  the **pass rate per run** chart (30 / 90 / 365 days, one agent version, the gate's minimum as a dashed line; past
  500 runs in the range it shows the daily mean and min–max; "Show as table" gives the same points as a table), **By
  agent version** and the **Runs** (25 a page, Load more).
- **A run:** the verdict banner ("Failed the gate · 86% (172 of 200 cases)"), the stored reasons, the baseline it was
  compared with, and the cases (failing first, "newly failing" on cases that passed on the baseline, Open run → the case's
  trace; "run not stored" when the trace is gone). **A case:** its last 30 runs as a strip and a table.
- **Gate dialog** (admins): minimum pass rate, minimum score means, the baseline (alias, git ref, max pass-rate drop,
  no new failures, what happens when no baseline run exists), **Test this gate** (the server's verdict on the last run
  and the 30 before it; nothing is saved), Clear gate. A save sends `If-Match` with the gate's ETag the page loaded (a
  first gate too: the suite exists, its first run created it); when someone else saved meanwhile the dialog shows
  their rule and the next save replaces it.
- **Delete suite** (admins): the runs and case rows it removes; type the suite name to confirm. Runs disappear at
  once; case rows are purged in the background (System → Eval data purge).
- **Elsewhere:** Runs and Errors hide eval runs by default ("312 eval runs hidden", "1,000+" past 1,000) with an
  **Include eval runs** box (kept in the address as `includeEval=1`; on: "including 312 eval runs"); a project with
  only eval runs says so in the empty state. The agent page's versions and a version page show the **Last eval** on
  main per suite. Keys show their **Scope** (ingest or evals). The project delete preview counts eval data. The
  audit log words: "Changed a gate" (with the change), "Deleted an eval suite", "Rolled back the database schema"
  (for `migrated_down`).

### Reach screens (0.7.0)

Console 0.7.0's screens for OpenTelemetry apps, serve keys and model prices (built 1:1 from the picked sketch, variant
A, with the "Unpriced models" list):

- **Project page → Send traces with OpenTelemetry** (every project, below "Connect an app"): the endpoint, which key to
  use, whether prompts are stored, and the variables to set. With no span yet it is the setup block ("No OpenTelemetry
  span received yet…"). Once spans arrive: spans today against the daily limit, rejected spans by reason ("{n} invalid",
  "{n} project mismatch", over the project's or the install-wide limit), spans and cost still waiting for their root,
  and callouts: the Steward exporter seen ("use consoleExporter instead"), the daily limit reached, and a project whose
  Steward apps are stopped at the hard limit while its OpenTelemetry apps keep running. "OpenTelemetry is off on this
  Console" when `STEWARD_CONSOLE_OTLP=off`.
- **Keys:** the create dialog has three scopes (ingest, evals, serve); a serve key is shown once with what it is for and
  no exporter snippet; its row shows "Last used" instead of ingest health.
- **Runs:** an OpenTelemetry run shows its `service.name` and an **OTLP** tag; its cost is "—" when a call had no price
  (the tooltip names the model), and "+N" says how many calls are not included. Steward runs keep "unpriced".
- **Trace page:** Source and Spans in the header; "Sent with OpenTelemetry" (what OTLP cannot show: no live view, no
  budget stop, no approvals); past 5,000 spans the page says how many the trace has. An OpenTelemetry span's detail
  shows its stored attributes, how many were dropped or cut, the exception, and for an unpriced call "Cost unknown: no
  price for {model}" with **Add a price for {model}** (admins).
- **Errors:** a failed OpenTelemetry span is its own group (kind span, its `error.type`); Steward and OpenTelemetry
  groups with the same name and code stay apart.
- **Budgets:** a project with OpenTelemetry spend shows two meters: **All spend** (against the soft limit: alerts) and
  **Stoppable spend (Steward apps)** (against the hard limit: the stop); over the hard limit the card says that model
  calls are stopped for apps using the budget guard. A project with only OpenTelemetry apps says the hard limit has no
  effect.
- **Admin → Model prices** (`/admin/prices`; members read): the price per million tokens by model (100 a page, Load
  more), who changed it ("Import ({name})" for an import); admins add, edit, delete and **Import** a LiteLLM file (up
  to 32 MB; a preview lists added, changed, unchanged and skipped models, the changed ones with before → after, then
  Apply). **Unpriced models (30 days)**: OpenTelemetry model calls that got no price and still have none, by calls.
  Prices apply to new spans only.
- **System:** **OpenTelemetry ingest** (spans today against the install-wide limit, the per-project limit and floor,
  rejected, waiting for a root, cost fallbacks, the decode pool; per project: spans, rejected, cost waiting, the limit
  hit; the root sweep's last pass "re-pointed N spans, M still waiting") and **Project deletes in progress** (the
  project's name, about how many rows are left, "retrying" after a failed batch, "needs a manual VACUUM").
- **Audit log:** "Set a model price", "Deleted a model price", "Imported model prices", "Queued a project delete",
  "Finished a project delete", and serve keys ("· scope serve").

### Serve caller screens (0.9.0)

Console 0.9.0's screens for `steward serve` callers (built from the picked sketch: A's keys page, B's run header, the
"By caller" table; members read everything and change nothing):

- **Project page → Keys:** a serve key's row shows its limits under the label ("$20 / month", "60 runs/min · 4 at
  once", "(alert only)" for a soft limit alone, "No limits"), its state in the Status cell ("Over soft limit", or
  "Hard limit reached" with "runs refused until 1 Jan 2027") and, as that cell's last line, "Spend this month:
  $16.42" (revoked keys too: their spend stays counted). Ingest health truncates with the full text as its title, and
  a line under the table says what the spend counts. Admins get **Edit limits** above Revoke (disabled on a revoked
  key).
- **Edit limits** (admins): the soft and hard monthly limits in USD and the rates (runs per minute, runs at once), an
  empty field for no limit. The server checks the values and the dialog shows its answer under each field ("The soft
  limit must not be above the hard limit.", "Must be 1 or more.", "Must be a whole number.", …); a key revoked while
  the dialog was open shows "This key was revoked while the dialog was open." with Close only. A saved change reaches
  `steward serve` within 60 s and is in the audit log ("Changed a key's limits", the fields from → to).
- **Runs:** a run started with a serve key shows the key's label as a small line under the agent (a long label is cut
  in the middle so its end stays visible); a **Caller** select
  ("Any caller", the project's serve keys, revoked ones marked "· revoked") filters the list, running runs included,
  and lives in the URL (`?serveKey=<key id>`; a value that is not a key id is dropped with a notice, an unknown key
  reads "Unknown key …").
- **Run page:** "Caller: **serve (production)**" under the title, or "Caller: none (the app ran it itself)".
- **Usage → By caller:** runs and cost per serve key over the page's range (a revoked key keeps its row, marked
  "revoked"), then "No caller" for runs without one; the rows add up to the page's cost.

The runs and keys tables keep their 1280 px fit (the table-fit rule D33): the caller and the spend are second lines in
existing cells, not columns, and phase 7's "Fallback config" version wraps to two lines in the runs table.

## Install (Docker Compose)

One server with Docker (linux/amd64 or linux/arm64), ports 80 and 443 reachable, and a DNS name pointing at it. The
Compose files live in `console/deploy/`: Caddy (HTTPS, certificate by itself), the Console, PostgreSQL 17. The
Console runs the published image `ghcr.io/mainactordev/steward-console`, pinned to a version; nothing is built on
the server.

```bash
git clone --depth 1 --branch console-v0.9.0 https://github.com/MainActorDev/steward && cd steward/console/deploy
cp .env.example .env                 # DOMAIN=console.example.com
sed -i "s/^STEWARD_DB_PASSWORD=.*/STEWARD_DB_PASSWORD=$(openssl rand -hex 32)/" .env
sed -i "s/^POSTGRES_SUPERUSER_PASSWORD=.*/POSTGRES_SUPERUSER_PASSWORD=$(openssl rand -hex 32)/" .env
cp console.env.example console.env   # optional settings; all commented out
gh attestation verify oci://ghcr.io/mainactordev/steward-console:0.9.0 -R MainActorDev/steward
docker compose pull
docker compose up -d
docker compose logs console | grep 'CLAIM TOKEN'
```

- **Verify before you run it.** `gh attestation verify` (GitHub CLI 2.49 or newer, network needed) checks the image's
  build-provenance attestation: it was built by this repository's `console-image` workflow on GitHub's runners from a
  commit of `MainActorDev/steward`, and signed through Sigstore. It prints `Loaded digest sha256:…`: that is the image
  you verified.
- **Pin the digest** you verified, so a moved tag can never change what runs: in `.env`,
  `STEWARD_CONSOLE_IMAGE=ghcr.io/mainactordev/steward-console:0.9.0@sha256:<digest>` (Docker uses the digest; the tag
  is only a label). Without the variable Compose runs `ghcr.io/mainactordev/steward-console:0.9.0`, the version this
  checkout's `compose.yml` names. Verify a digest directly with
  `gh attestation verify oci://ghcr.io/mainactordev/steward-console@sha256:<digest> -R MainActorDev/steward`.
- **Build from source instead** (contributors, local changes):
  `docker compose -f compose.yml -f compose.build.yml up -d --build` builds `steward-console:local` from this checkout.
- **Passwords are hex** (`openssl rand -hex 32`): they go into `DATABASE_URL` unencoded. The Console's database role
  `steward_console` has `LOGIN CREATEDB` and is **not** a superuser; the image's superuser password is used by nobody.
- **Every service restarts by itself** (`restart: unless-stopped`), also after a reboot. Logs rotate (10 MB × 5).
- **External PostgreSQL**: see the commented block at the end of `compose.yml` (the `CREATE ROLE`, and TLS:
  `?sslmode=…` in `DATABASE_URL` reaches `pg_dump` as `PGSSLMODE`; or set `PGSSLMODE`/`PGSSLROOTCERT` in
  `console.env`). The image's `pg_dump` is PostgreSQL 17, so the server must be 17 or older.
- **PostgreSQL's own log** must not quote stored values (0.1.1). The Compose `postgres` service runs with these four
  settings; give an external PostgreSQL the same, as a superuser (`ALTER SYSTEM SET log_error_verbosity = 'terse'`
  and so on, then `SELECT pg_reload_conf();`, or in `postgresql.conf` or your provider's parameter group):

  ```
  log_error_verbosity = terse                 # no DETAIL / CONTEXT lines (a failed row, the JSON around a bad byte)
  log_min_error_statement = panic             # no STATEMENT line after an error
  log_parameter_max_length = 0                # no bind parameters in statement logs
  log_parameter_max_length_on_error = 0       # no bind parameters in error logs
  ```

  Keep statement and duration logging off (`log_statement = none`, `log_min_duration_statement = -1`, the defaults).
  An error's own first line still names the problem; a failed type conversion would quote its input there, which the
  Console's checks before every write prevent.

### First admin, projects and keys

Open `https://<DOMAIN>/setup`, paste the claim token, create your account; then **Projects & keys → Create project**
and **Create key** (the key is shown once), and **Users → Add user** for an invite link.

The same with `curl` (scripts): state-changing calls need JSON and an `Origin` equal to the public URL; the session is
a cookie, so keep a cookie jar.

```bash
C=https://console.example.com
J="-H content-type:application/json -H origin:$C -b jar -c jar"
curl -s $J $C/api/auth/setup -d '{"token":"<claim token>","email":"you@example.com","name":"You","password":"<12+ characters>"}'
curl -s $J $C/api/auth/login -d '{"email":"you@example.com","password":"<password>"}'
curl -s $J $C/api/projects -d '{"id":"my-chatbot","name":"My chatbot"}'
curl -s $J $C/api/projects/my-chatbot/keys -d '{"label":"production"}'   # the "secret" is shown once
curl -s $J $C/api/users -d '{"email":"colleague@example.com","name":"Colleague"}'   # returns an invite link (24 h)
```

Then in the app: `consoleExporter({ url: 'https://console.example.com/v1/events', key: '<the secret>' })`.

### Image tags

`ghcr.io/mainactordev/steward-console`, for **linux/amd64 and linux/arm64** (one multi-platform index; Docker pulls
the one for your server). Every published build carries one build-provenance attestation and the OCI labels
`org.opencontainers.image.source`, `.revision` (the commit), `.version` and `.licenses=MIT`.

| Tag | Points at | Moves? | Use it for |
|---|---|---|---|
| `0.9.0` (`X.Y.Z`) | the release `console-v0.9.0` | no | installs: this is what `compose.yml` names |
| `0.9` (`X.Y`) | the newest `0.9.x` release | yes, on each patch release | following patches on purpose |
| `edge` | the newest build of `main` | yes, on every Console change merged | trying unreleased work; never production |
| `sha-<full commit>` | the build of that commit | only if that commit is built again (a release tag on a `main` commit) | tracing an image to its source |
| `<tag>@sha256:<digest>` | exactly one build | never | production pins (verify it first) |

There is **no `latest` tag**: an install names the version it runs. Pull requests build both platforms but push
nothing. Tags of the Steward SDK (`vX.Y.Z`) never publish this image (they publish npm and the `steward serve` image,
[`docs/serve.md`, "The image"](serve.md#the-image)); Console releases are tagged `console-vX.Y.Z`.

### Upgrade

1. Read the release's CHANGELOG entry (`console-vX.Y.Z`); a note there says when the Compose files changed.
2. Verify the new image and note its digest:
   `gh attestation verify oci://ghcr.io/mainactordev/steward-console:X.Y.Z -R MainActorDev/steward`.
3. Point `.env` at it: `STEWARD_CONSOLE_IMAGE=ghcr.io/mainactordev/steward-console:X.Y.Z@sha256:<digest>` (when the
   Compose files changed: `git fetch --tags && git checkout console-vX.Y.Z` first, and keep your `.env` and
   `console.env`).
4. `docker compose pull && docker compose up -d`. At start the Console takes an automatic **pre-migration dump**
   (`pre-migration.<from>-<to>.<stamp>.dump` in the `backups` volume) before it migrates; if that dump fails it refuses
   to start (fix the backup volume, or set `STEWARD_CONSOLE_SKIP_PRE_MIGRATION_DUMP=1` for one start).
5. Check `https://<DOMAIN>/readyz` and the System page.

**From 0.1.0 to 0.1.1** (no migration): the Compose files changed (the `postgres` service's log settings), so take
both. `git fetch --tags && git checkout console-v0.1.1` (keep your `.env` and `console.env`), verify the image and
pin it in `.env`: `STEWARD_CONSOLE_IMAGE=ghcr.io/mainactordev/steward-console:0.1.1@sha256:<digest>` (or remove the
variable: `compose.yml` now names `0.1.1`), then `docker compose pull && docker compose up -d`. That restarts the
Console and also recreates the `postgres` container with the new command, so the log settings take effect; the data
stays in the `pgdata` volume. Expect a short pause of ingest while PostgreSQL restarts (exporters retry). With an
external PostgreSQL, set the four log settings above yourself. Rollback: the 0.1.0 digest and `docker compose up -d`.

**From 0.1.1 to 0.2.0** (migration `0005`; the Compose files changed only in the default image tag): verify the image
and pin it in `.env`: `STEWARD_CONSOLE_IMAGE=ghcr.io/mainactordev/steward-console:0.2.0@sha256:<digest>` (or
`git fetch --tags && git checkout console-v0.2.0` and remove the variable: `compose.yml` names `0.2.0`), then
`docker compose pull && docker compose up -d`. At start the Console takes the automatic pre-migration dump, then `0005`
adds the content table and the project settings. **Every project stays off**: nothing is stored until an admin turns
"Store run content" on for the project (Project page, "Run content") and the app runs the Steward SDK 0.10.0 or newer
with `content: true`. Coming from 0.1.0, take 0.1.1's Compose change above too. Rollback: a 0.1.x server refuses a
database that holds `0005` (`DB_NEWER_THAN_CODE`), so follow "Rollback" below with that pre-migration dump, within
`STEWARD_CONSOLE_BACKUP_KEEP` days (14 by default; from 0.2.0 pre-migration dumps are pruned by age too). Apps can stay
on SDK 0.10.0 meanwhile: a 0.1.x Console ignores the body's `content` array and never answers `content: "on"`, so the
exporter stops sending content after the first answer and nothing is stored.

**From 0.2.0 to 0.3.0** (migration `0006`): first add `STEWARD_CONSOLE_SECRET_KEY` to `console.env` if you want
webhooks ("Budgets and webhooks" above; without it the Console starts with webhooks off). Then pin the image as
above and `docker compose pull && docker compose up -d`. At start the Console takes the automatic pre-migration dump,
then `0006` adds the project limits (none set), the alert, webhook, delivery and settings tables, a covering index on
`usage` for the budget query (about 1 s per million `usage` rows on a laptop; ingest waits for it) and the key-health
column. Nothing changes until an admin sets a limit; apps need Steward SDK 0.11.0 with `budget: true` to be stopped
at the hard limit. Rollback: a 0.2.0 server refuses a database that holds `0006` (`DB_NEWER_THAN_CODE`), so follow
"Rollback" below with the `pre-migration.0005-0006.*` dump. You lose the budget limits, alerts, webhooks and
deliveries, and everything received since the upgrade; 0.2.0 is deliberately not made to tolerate `0006`. Apps on
SDK 0.11.0 keep working against 0.2.0: they see no `budget` block and fail open.

**From 0.3.0 to 0.4.0** (migration `0007`): pin the image as above and `docker compose pull && docker compose up -d`.
At start the Console takes the automatic pre-migration dump, then `0007` adds the empty `approvals` table and the
webhook column `events` (every existing webhook keeps budget alerts only; approval requests are off until an admin
ticks them). Nothing changes until an app runs Steward SDK 0.12.0 with `approvals` ("Approvals" above). Optional: the
long-poll caps `STEWARD_CONSOLE_APPROVAL_WAITS` / `…_PER_PROJECT` ("Approvals on the Console" below). **Rollback
needs the pre-upgrade dump:** a 0.3.0 server refuses a database that holds `0007` (`DB_NEWER_THAN_CODE`), so follow
"Rollback" below with the `pre-migration.0006-0007.*` dump (take a manual `pg_dump` too before upgrading). You lose
every approval (pending and history), the webhook event choices and everything received since the upgrade; pending
approvals end as denials in their apps. With 0.3.0 back, apps on SDK 0.12.0 with `approvals` deny every gated call
(`approvals unavailable: 404`) until the Console is upgraded again; other tools run.

**From 0.4.0 to 0.5.0** (migration `0008`). **First, when backups are off** (`STEWARD_CONSOLE_BACKUP_DIR` unset), take
a manual dump before you upgrade — the Console then migrates without its automatic pre-migration dump, and without a
dump there is no rollback:
`docker compose exec -T postgres pg_dump -U steward -Fc steward > steward-before-0.5.0.dump` (with an external
PostgreSQL, the same `pg_dump -Fc` against its URL). Then pin the image as above and
`docker compose pull && docker compose up -d`. With backups on, the Console takes the automatic pre-migration dump,
then `0008` adds four empty tables (`agents`, `agent_versions`, `agent_aliases`, `agent_alias_moves`), the trigger
that keeps versions unchanged and one index; it is instant. Nothing changes until an admin creates a version and an
app runs Steward SDK 0.13.0 with `agentLoader` ("Agent versions" above). **Rollback needs the pre-upgrade dump:** a
0.4.0 server refuses a database that holds `0008` (`DB_NEWER_THAN_CODE`), so follow "Rollback" below with the
`pre-migration.0007-0008.*` dump (or your manual dump). You lose every agent, version, alias and move, and everything
received or changed since the upgrade (telemetry, content, approvals, budget alerts, webhook deliveries, audit rows,
users, keys, settings). With 0.4.0 back, apps on SDK 0.13.0 that already loaded a version keep it until they restart;
a restart then uses the app's `fallback`, or fails at `ready()` without one (`AGENTS_UNSUPPORTED`).

**From 0.5.0 to 0.6.0** (migration `0009`). As for 0.5.0, when backups are off take a manual dump first. Pin the
image and `docker compose pull && docker compose up -d`; the Console takes the automatic pre-migration dump, then
`0009` adds the eval tables (empty), the key scope column (every existing key stays `ingest`) and the partial index
`spans_runs_prod`. Nothing changes until an admin creates an **evals** key and CI posts with Steward 0.14.0's
`steward-eval post` ("Evals and CI gates" above). Eval runs are hidden from Runs, Errors and the version stats by
default. **Rollback without a restore:** stop every Console (`docker compose stop console`), then with the **0.6.0** image
`docker compose run --rm console steward-console migrate --down-to 0008` (it refuses while a Console is connected,
`CONSOLE_RUNNING`; it dumps first to `pre-migration.0009-0008.<stamp>.dump`, or `--dump-to <dir>` / `--no-dump`), then
set the 0.5.0 digest and `docker compose up -d`. Every eval suite, run, case and `evals` key is removed (audited
`migrated_down`); everything else stays. CI then gets `EVALS_UNSUPPORTED` from `steward-eval` (exit 2).

**From 0.6.0 to 0.7.0** (migration `0010`). As before, when backups are off take a manual dump first. Pin the image
and `docker compose pull && docker compose up -d`; the Console takes the automatic pre-migration dump, then `0010` adds
the price table, the OTLP daily counters and the project purge queue, the key scope `serve`, `usage.budgeted` and
`projects.deleting_at`. It also builds four indexes, each reading its table once while writes to it wait:
`usage_received_cost` (rebuilt with `budgeted`; about 0.7–1.7 s per 1 M `usage` rows) and the partial
`spans_otlp_waiting`, `usage_otlp_waiting` and `usage_unpriced_otlp`, which start empty (about 0.05 s per 1 M rows
each). Nothing
changes for Steward apps. OpenTelemetry apps can send to `<publicUrl>/otlp` at once (`STEWARD_CONSOLE_OTLP=off` turns
the endpoint off). **Rollback without a restore:** wait for any queued project delete to finish (System → Project
deletes in progress), stop every Console, then with the **0.7.0** image `docker compose run --rm console steward-console
migrate --down-to 0009` (it refuses while a Console is connected and dumps first), set the 0.6.0 digest and
`docker compose up -d`. **Lost:** the price table, `serve` keys (listed before they are deleted) and the OTLP daily
counters. **Kept:** every OpenTelemetry span, usage row (at the cost it was priced at) and content item. After the
rollback OpenTelemetry apps get 404 (plain or protobuf) or 400 (gzip) and drop their batches; OpenTelemetry spend then
counts toward 0.6.0's hard limit too, so compare the budget card's two meters before you roll back. A queued project
delete is finished by the down step first (about 4 s per 1 M rows).

**From 0.7.0 to 0.8.0** (no migration). Pin the image and `docker compose pull && docker compose up -d`. The only
change is in the web app: a model call the budget guard denied shows the guard's budget box (state, spend and hard
limit at the moment of the deny) when the app runs SDK 0.16.0. Every Console since 0.3.0 already stores those fields,
so spans denied before the upgrade show the box too. **Rollback:** set the 0.7.0 digest and `docker compose up -d`;
nothing is lost, and those spans show the earlier "Denied by steward.budget: <reason>" callout again.

**From 0.8.0 to 0.8.1** (no migration). Pin the image and `docker compose pull && docker compose up -d`. A fix: a
project whose month-to-date spend went past what a JSON number holds (an app reporting a cost near `Number.MAX_VALUE`
twice) answered its budget with `spentUsd: null`, the SDK's guard ignored that answer and allowed every model call,
and its usage, runs, sessions and trace pages showed those calls as unpriced. Every USD amount the Console sends is
now at most 999,999,999.999999, so the hard stop holds. **Rollback:** set the 0.8.0 digest and `docker compose up -d`.

**From 0.8.1 to 0.9.0** (migration 0011, a pre-migration dump first). Pin the image and `docker compose pull &&
docker compose up -d`. 0011 adds the serve key of each run and usage row (empty for everything before), a serve key's
monthly budget and rate limits, and its spend alerts; building the two partial indexes reads `usage` and `spans` once.
New: a serve key's limits and month spend on the keys list, the `PATCH …/keys/:keyId` edit, the runs filter and the
"By caller" read, and the authorize answer's `keyBudget` and `limits`. `steward serve` with serve keys needs 0.9.0 (it
refuses serve keys, `503 SERVE_CONSOLE_INCOMPATIBLE`, against 0.7.0–0.8.1). **Rollback without a restore:** stop every
Console, then with the **0.9.0** image `docker compose run --rm console steward-console migrate --down-to 0010` (it
refuses while a Console is connected, dumps first, and lists the serve keys whose limits it drops), set the 0.8.1
digest and `docker compose up -d` (0.8.1 refuses a database that still holds `0011`, `DB_NEWER_THAN_CODE`, so the down
must come first; `console/deploy/compat-081.sh` runs this path in CI). **Lost:** per-key budgets and limits, per-key alerts, and the serve key of each run
and usage row. **Kept:** every run, usage row (and its cost), serve key and its spend in the project's totals; the
spans keep the `caller` each event sent. A key alert's webhook message stays in the deliveries list without its period
and threshold. After the rollback `steward serve` answers serve keys `503 SERVE_CONSOLE_INCOMPATIBLE` until the
Console is 0.9.0 again (the static key keeps working).

**Rollback.** There is no downgrade migration before 0.6.0 (0.6.0 → 0.5.0: the down command above). When the upgrade ran no migration (no new pre-migration dump), set
`STEWARD_CONSOLE_IMAGE` back to the previous version's digest and `docker compose up -d`. When a migration ran: set
the previous digest, `docker compose stop console`,
`docker compose run --rm console steward-console restore /backups/pre-migration.<from>-<to>.<stamp>.dump --yes`, then
`docker compose start console`. Events received after the upgrade are lost by the restore; the apps' exporters resend
only what they still hold in memory.

### Before go-live: A2 on the server

The A2 bench measures the Console on **your** server with a year of synthetic data (10 projects, ~1.5 M spans): every
read the screens use, the ingest route and 200 live streams. Run it once before go-live and after any upgrade that
migrates, in a quiet hour (it loads the CPU and the database for a few minutes):

```bash
docker compose exec console sh -c 'STEWARD_BENCH_PG="$DATABASE_URL" steward-console bench a2 --seed full --out /tmp/a2'
docker compose exec console cat /tmp/a2/a2.json > a2.json     # the markdown table is printed above; keep the JSON
```

- It creates its own scratch database `steward_a2_<random>` with the Console's role (which may `CREATE DATABASE`),
  seeds it (~1 GB on the Postgres volume while it runs), and **drops it at the end**; the `steward` database is only
  used to connect.
- Its server child gets an explicit environment (jobs off, no backup directory, logins on, a free port of
  `127.0.0.1`), so it cannot write or prune the production dumps in `/backups` and starts no job; it refuses a
  database holding any project whose id does not start with `bench-`.
- Targets: runs page p95 ≤ 300 ms, trace p95 ≤ 500 ms, every other read p95 ≤ 300 ms, ingest ack p99 ≤ 500 ms, live
  publish-to-receive p95 ≤ 1 s with 200 streams, 0 errors; exit code 1 when one is missed. A laptop measured every read
  under 70 ms p95 (plan `plans/20261216T045901Z-butler-console-v1-phase-3-plan.md` §18, stage 3.1). CI runs the small
  seed nightly with the limits doubled (`.github/workflows/console-a2.yml`), as a regression signal only.

### Releasing (maintainers)

1. On a branch: set the version in `console/server/package.json`, `console/web/package.json` and the default image in
   `console/deploy/compose.yml` (`test/workflows.test.ts` fails when they differ), and add the CHANGELOG entry. Merge.
2. Wait for the `console-image` run of that merge on `main` to be green (it publishes `edge` and `sha-<commit>`).
3. Tag the merge commit and push the tag: `git tag console-vX.Y.Z <commit> && git push origin console-vX.Y.Z`. The
   workflow checks that the tag equals both packages' version, publishes `X.Y.Z` and `X.Y` (and moves
   `sha-<commit>` to this build), attests the digest, then verifies it: both platforms in the index and nothing else,
   every tag on the digest, `gh attestation verify`, the Compose smoke test on the digest, each platform starting.
4. **First release only:** a new GHCR package is private. Make it public once (the package's settings on GitHub →
   Change visibility); the workflow cannot, and its own checks pull with its token, so they do not notice.
5. From a machine logged out of GHCR (`docker logout ghcr.io`):
   `docker buildx imagetools inspect ghcr.io/mainactordev/steward-console:X.Y.Z` lists `linux/amd64` and
   `linux/arm64`, `docker pull` works anonymously, and `gh attestation verify` exits 0. Put the digest in the release
   notes.

## Runbook

| Task | How |
|---|---|
| **Backups** | Automatic: a dump every day at 03:00 UTC (and at the next start when the last good one is over 24 h old) in the `backups` volume, `steward-console.<YYYYMMDD>.dump`, at most 14 days kept (`STEWARD_CONSOLE_BACKUP_KEEP`; the newest is never removed). Before every migration an extra `pre-migration.<from>-<to>.<stamp>.dump` (newest 3, and none older than the same number of days). Old dumps are removed only after a successful dump. Dumps hold run content, deleted content included ("Run content" above). Every Sunday 04:00 UTC the newest dump is restored into a scratch database and its row counts compared (the restore check). Runs are in `job_runs`. |
| **Copy backups off the server** | The volume is on the same disk: copy it elsewhere, encrypted, with your own tool, e.g. `docker compose cp console:/backups ./console-backups`, then `age`/`gpg` and `rsync`/`rclone`; delete the local copy afterwards. |
| **Restore a dump** | `docker compose stop console`, then `docker compose run --rm console steward-console restore /backups/<file>.dump --yes` (replaces every table; prints the row counts and the content deletes it re-applied), then `docker compose start console`. |
| **Upgrade** | Verify the new version, set `STEWARD_CONSOLE_IMAGE` in `.env` to its digest, `docker compose pull && docker compose up -d` ("Upgrade" above). Migrations run at start, after the automatic pre-migration dump. Rollback: the previous digest, plus a restore of the pre-migration dump when a migration ran. |
| **A2 on the server** | Before go-live and after an upgrade that migrates: "Before go-live: A2 on the server" above. |
| **Rotate the database password** | `docker compose exec postgres psql -U postgres -c "ALTER ROLE steward_console PASSWORD '<new hex>'"`, put it in `.env` as `STEWARD_DB_PASSWORD`, `docker compose up -d console`. |
| **Rotate the secret key (webhooks)** | New key: `openssl rand -base64 32`. In `console.env`: the new key as `STEWARD_CONSOLE_SECRET_KEY`, the old one first in `STEWARD_CONSOLE_SECRET_KEY_PREVIOUS`; `docker compose up -d console`; then `docker compose exec console steward-console secrets rotate` (exit 0 = done; "Budgets and webhooks" above for 1 and 2). Keep the old key listed until the dumps older than the rotation are pruned. |
| **Webhook check** | Project → Budgets → "Send test webhook" (API: `POST /api/projects/<id>/webhook/test`); the delivery log on the same page shows the result. A webhook that answered `410` is off until its URL is saved again (Change URL). |
| **Rotate a project key** | Projects & keys → the project → Create key, deploy it to the app, then Revoke the old one (API: `POST /api/projects/<id>/keys/<keyId>/revoke`). |
| **Eval gate in CI** | Key of scope evals (Projects & keys → Create key → Scope "evals"), `STEWARD_CONSOLE_URL` + `STEWARD_CONSOLE_KEY` as CI secrets, `npx --no -- steward-eval post eval-results.json` after the evals (in the project that depends on the SDK; `--no` never downloads): exit 1 = a run failed its gate (reasons printed), 2 = no verdict (`KEY_SCOPE`, `EVALS_UNSUPPORTED`, unreachable), 4 = usage or an invalid results file, 5 = no cases. Set or test the gate on the suite's page. |
| **Sign out everyone** | Users → Sign everyone out (API: `POST /api/sessions/revoke-all` as an admin). |
| **Reset a password (also an admin's)** | `docker compose exec console steward-console admin reset <email>` prints a link valid for 1 hour. |
| **Certificate** | Caddy renews by itself; watch the expiry with an external uptime check on `https://<DOMAIN>/readyz` (it also tells you when the database is down). |

## Privacy notes

What the Console stores about people: Console accounts (name, email, role, password hash), the audit log (actor names
and emails with every change, kept forever), **sign-in records** (`login_events`: time, outcome, the email as typed,
the client IP, the user when the email matched; kept **90 days**, then deleted by the hourly retention job), and
sessions (until they expire). Telemetry carries no message text, tool arguments or results (sizes and codes only);
run content (Console 0.2.0, "Run content" above) does, only for projects that turned it on, redacted twice, kept
`retentionContentDays` (30 by default) and deletable per run, session or project.
Retention per project: spans 365 days by default, usage forever unless set; rejected and unknown events 30 days;
job runs 90 days. Backups hold everything the database holds: while backups run, dumps are kept at most `STEWARD_CONSOLE_BACKUP_KEEP`
days (14), so deleted content can live that many more days in them; the off-server copy follows your own retention.
