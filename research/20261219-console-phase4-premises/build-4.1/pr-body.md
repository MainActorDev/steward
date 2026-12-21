feat(console): SDK run content capture and redaction — Steward 0.10.0 (phase 4, stage 4.1)

Stage 4.1 of `plans/20261219T000000Z-butler-console-v1-phase-4-plan.md` (approved r4), §11.

## What it does

An app opts in with one option; content is captured passively, redacted, capped and held until the Console confirms; without the option nothing changes.

- `consoleExporter({ …, content: true | { redact?, holdBytes?, maxContentBytes? } })` plus `exporter.interceptors` for `createTelemetry`.
- **Passive interceptors** (`passive: true`, `src/telemetry/hooks.ts`): see the final value of an allowed call, never awaited, no decision note, failures in `stats().tapErrors`.
- **Capture** (`src/console/content.ts`): model input by position on the list the provider received (per run and per session, system message compared on its own, `model.input.prefix` items), model output, tool args (serialised before the tool runs), tool results; images as placeholders; sanitise → redact → cut deferred off the call path; LRU caps 10,000 runs / 1,000 sessions.
- **Redaction** (`src/console/redact.ts`, also `@mainactordev/steward/console/redact`): sanitiser (U+0000, lone surrogates → U+FFFD), D4 built-in classes on a 72 KiB window with a 4 KiB margin, the app's function (throw / non-string → item dropped, never sent raw), 64 KiB serialised cut never inside a marker.
- **Exporter**: body `{ events, content, exporter }`; hold until an ack says `content: 'on'`; `off` / absent field (`unsupported`, Console 0.1.x) discards and stops with one log line; state re-read on every 2xx; `contentRejected` counted into `rejected`; content byte cap; overflow drops content before telemetry (L7); `content*` stats.
- `ContentEvent` / `ContentKind` / `ConsoleEvent` (schema v1, additive; never a `StewardEvent`). `SqliteTelemetrySink.stats().skipped`.
- `contracts/events/v1/content.{jsonl,summary.json}`; the six earlier fixtures are byte-identical.
- `STEWARD_VERSION` / `package.json` **0.10.0**. No new dependency; lockfile unchanged.

## Bug found by A8 and fixed here

Secrets inside JSON strings (tool-call arguments, tool args) were left in the clear when glued to an escape (`\n378282…`, `\nsk-…`, `{\"password\": \"…\"}`). `findBuiltins` now also searches a one-level unescaped view (two-character escapes only, so the M bound holds) and keeps both sets of matches. `\uXXXX` escapes are a documented limit.

## Tests

- New: `console-content` (37), `console-content-twin` (2, §3 done-when 1), `console-redact` (41), `console-redact-erasable` (1), `telemetry-passive` (7); `console-exporter` +6 (33), `contracts-events` +5 (26, incl. A8 SDK half scanning the raw posted bodies), `telemetry-sinks` +1.
- Console `a6-fixtures.test.ts` posts a fixture's content lines in the body's `content` array (0.1.1's real route ignores it).
- Root `CI=true npx pnpm@10.34.10 check` (Node 24.12.0): 68 files, 574 passed, 6 skipped (PostgreSQL storage leg, as on `main`).
- Console server check (Node 24.20.0, `STEWARD_TEST_PG`, PostgreSQL 17): 61 files, 649 passed, 0 skipped.
- `pnpm audit`: no known vulnerabilities.

## Deliberate-break round (§11.4)

36 mutations (every §11.4 item plus one for the escape fix), **all red**, each file restored and hash-checked, `git status` clean. List and results: `research/20261219-console-phase4-premises/build-4.1/{mutations,break-results}.json`; table in the plan's 4.1 implementation record.

## Deviations from §11 (details in the plan's implementation record)

1. "Cut before redacting" is caught by a new API-key-across-the-cut test, not the PEM one (a PEM key is prefix-closed, so that test cannot go red under this mutation).
2. D4 classes also run on a one-level unescaped view (the A8 fix).
3. The fixture normaliser also renumbers `prefixSpanId` / `prefixRunId`.
4. `console/server/test/a6-fixtures.test.ts` changed (not in §11.3's list) so content lines travel in `content`.
5. `content.jsonl` = the posts' telemetry events, then their content items.
6. Tests that drive the hook directly first send one event (no probe POST: Console 0.1.x answers 400 to `events: []`).
7. `contentSanitized` counts both captures of a tool result (4, the item says 2).
8. Twin: the spawn run compares answer, hops, stop reason and tokens (its tool result names random child session ids).
9. Batch size asserted ≤ 512 KiB + 512 B, as the existing T9.

## Not verified here

- The Console half (stage 4.2: storing content, Console-side redaction, `CONTENT_OFF`, A8 Console half) — this PR only proves a 0.1.1 Console stores nothing from the `content` array.
- No live provider, only `MockProvider`. No push, tag or release.
