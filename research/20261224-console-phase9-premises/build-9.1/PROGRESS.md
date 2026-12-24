# Stage 9.1 (SDK v0.15.0) — build progress

Branch `console/9.1-sdk-reach`, first commit `5b98898` (plan, review, research). Plan: §12, §6.2, §5.1 D7, D13 (+V12), §6.5 V13, OQ6.

## Setup
- [x] `npx pnpm@10.34.10 install --frozen-lockfile` (exit 0); `tsc` 6.0.3 and `vitest` 5.1.2 match the lockfile.
- Node: the stage's files run on 24.12.0 (SDK CI) and 24.24.0 via `PATH=<nvm>/v<ver>/bin:$PATH npx vitest run …`.

## Chunk plan
Chunk A (done)
- [x] A1 subpaths `./telemetry/pricing`, `./telemetry/otel-names`; `isCostUsd` on `./telemetry/events`; `test/subpath-pricing.test.ts` — `33deca5`
- [x] A2 `src/telemetry/prices-litellm.ts` `parseLiteLLMPrices` (V13) re-exported on `./telemetry/pricing`; `prices-import.ts` re-uses it; `test/prices-litellm.test.ts` — `ba0f989`
- [x] A3 `contracts/serve/v1/authorize.json` + `README.md` (D13 cache rules); `BudgetBlock.allSpentUsd?` (OQ6 c); `test/contracts-serve.test.ts`; plan §12 "Build clarifications" paragraph — `a293816`
- [x] Stage files on both Node versions: 7 files / 126 tests green on 24.12.0 and 24.24.0 (new files + telemetry-sinks, console-budget, console-eval-contract, console-redact-erasable)

Chunk B (done)
- [x] B1 docs (`docs/telemetry.md`, `docs/console.md` "Reach (SDK 0.15.0)", README docs map), CHANGELOG entry first under `[Unreleased]`, version 0.15.0 — `09e9c4c`
- [x] B2 break round: 42 mutations (`mutations.json`, runner kept outside the repo), **42/42 red** (`break-results.json`); one green at first (`same-copy-parser-in-pricing`) → test tightened in `2354891` → red on re-run. `breaks.py verify` ok and `git status` clean after the round. Break runs used the shell's default Node 24.20.0; the stage's 8 files (127 tests) re-ran green on 24.12.0 and 24.24.0 after the tightening.
- [x] B3 full `npx pnpm@10.34.10 check --maxWorkers=2` on Node 24.12.0: tsc clean; 81 files, 946 passed, 6 skipped (5 Postgres storage-contract tests without `STEWARD_TEST_PG`, 1 live-model eval test), 59.7 s
- [x] B4 plan "Implementation record (9.1)"; `pr-body.md` here
- Planned break list (kept for the record):
  - §12: export a copy instead of the same object (index.ts `costOf` wrapper); import `node:fs` from the subpath (pricing.ts); return 0 for an unknown price (`costOf`); drop the float-dust rounding (`costOf` `Math.round(usd*1e9)/1e9`)
  - isCostUsd: drop `Number.isFinite`; `>= 0` → `> -1`; accept numeric strings (`typeof` check removed)
  - parser (V13): plain-object table; accept a negative price; accept `Infinity`; no model cap; no name cap (code points); drop `__proto__`/`constructor`/`prototype` refusal; drop control-char check; drop the 1,000,000/MTok bound; drop the float-dust `perM` rounding; silently drop a broken cache price instead of refusing the entry; cap counted after reading entries (proxy read count); empty name accepted
  - prices-import: lookup in the raw file instead of the parsed table
  - otel-names subpath: add a runtime import of `./sinks/otlp.ts` to `otel-names.ts`
  - events subpath: a non-erasable construct (an `enum`) in events.ts (plain-node test)
  - budget: `allSpentUsd` kept when negative / invalid value drops the whole block
  - contract: inactive body gains a `reason`; README 5 s rule changed to 60 s

## Decisions
- **1,000,000 USD bound on a kept OTLP cost lives in the server (9.2), not in `isCostUsd`.** Plan §5.1 D7: `isCostUsd` must equal the released rule (r3-q1: 1e300 and `Number.MAX_VALUE` accepted) and `isKeptOtlpCost` is "OTLP path only, so no released behaviour changes". A test pins that `isCostUsd` has no upper bound.
- **Parser on the existing `./telemetry/pricing` subpath** (re-export from `pricing.ts`), not a third subpath: the plan names two new subpaths and the 9.2 import route needs the parser; walk test pins the graph to `pricing.ts` + `prices-litellm.ts`.
- **Parser returns `ReadonlyMap<string, Pricing>`**, not the released `PriceTable` record type: V13 requires a Map; changing `PriceTable` would break the public API (`pricingFor`, apps' tables).
- **Error codes**: `IMPORT_TOO_MANY` (plan) and `IMPORT_INVALID` (not a JSON object; the plan's S5 "not a LiteLLM file" state needed a code). Cap counted on top-level keys before any entry is read (a test proves 0 reads via a Proxy).
- **Also refused (plan left open):** empty names; prices above `PRICE_PER_MTOK_MAX` = 1,000,000 USD/MTok (the plan's PUT-route bound, exported so 9.2 imports it); a present-but-invalid cache price refuses the whole entry (dropping it would price cache tokens at the input price). `null` cache prices count as absent. `-0` stored as 0.
- **`importLiteLLMPrices` (CLI) re-uses the parser**: refused entries are never matched (a refused exact name falls through to the next candidate key); a file over 10,000 entries now throws. Matched prices are copies.
- **Contract choices (plan left open):** `active:false` carries `Cache-Control: private, max-age=5` (matches the README's 5 s rule; §6.4 only says max-age=60 in general); a body over 1,024 B → `413 BODY_TOO_LARGE`; extra body fields ignored; problem `detail` texts other than SERVE_INVALID are not contract. README sits at `contracts/serve/v1/README.md` as D13 says (other contracts keep theirs one level up).
- **`BudgetBlock.allSpentUsd?`** added in 9.1 (OQ6 text: "the 9.1 SDK type marks it optional"); read only when finite ≥ 0, otherwise left out without dropping the block (fail open). Guard behaviour unchanged.
- OTEL names unchanged: the object lists names Steward emits; the GenAI names the 9.2 mapper only reads (cache_read.input_tokens etc.) stay in the server.
- Plan §12 got a "Build clarifications (9.1 …)" paragraph recording the above for 9.2/9.3.

## Commits
- `33deca5` feat(telemetry): pricing and otel-names subpaths, isCostUsd on telemetry/events (9.1)
- `ba0f989` feat(telemetry): parseLiteLLMPrices, a pure LiteLLM price-file parser with the V13 rules (9.1)
- `a293816` feat(contracts): serve/v1 authorize contract fixture and cache rules; optional allSpentUsd in the budget block (9.1)
- `09e9c4c` docs: reach subpaths, LiteLLM parser and serve contract; Steward 0.15.0 (9.1)
- `2354891` test(telemetry): pin the pricing subpath's parser exports to the parser module's own objects (9.1 break round)
- the branch head (this file's own commit): docs: 9.1 implementation record, break results and PR body

Chunk A rulings (owner, chunk-B brief): every decision and deviation below accepted as recorded.

## Deviations from the plan's file list
- `src/console/budget.ts` changed (not in §12's list): OQ6 (c) requires the 9.1 SDK type to carry the optional `allSpentUsd`.
- Tests split into three files (`subpath-pricing`, `prices-litellm`, `contracts-serve`) instead of one `subpath-pricing.test.ts`.
- `src/index.ts` exports the new names (needed for the same-object tests).

## Bugs the tests caught while building
- The parser's own doc example of float dust was wrong (3e-6 × 1e6 is exactly 3 in JS); the test now uses 8e-7 and 1e-7. (The same wrong example is in the released `prices-import.ts` comment, which A2 removed with the old `perM`.)
- A `-0` price was stored as `-0`; now normalised to 0.
- `pnpm install` sets the executable bit on `bin/steward-prices.ts` and `console/server/bin/steward-console.ts` (mode-only diff); reset with `git checkout --` so it never lands in a commit. Re-check `git status` after any install.

## Follow-up (owner's review: the real LiteLLM file)
- Ruling: size both limits at about 4× today's real file. `LITELLM_MAX_MODELS` 10,000 → **30,000**; the 9.2 import route's `bodyLimit` 8 MiB → **32 MiB** (plan §6.5, the V13 row, the build clarifications).
- Real file (BerriAI/litellm main, 2026-12-24, fetched to the scratch folder, never committed): 7,774 entries, 6,611,078 B.
- **Found:** its `sample_spec` entry carries numeric 0 prices, so the parser kept it as a free model, and `docs/telemetry.md` wrongly said it was skipped. The parser now refuses that name (`PLACEHOLDER_NAMES`), so 5,321 are kept and 2,453 skipped. Owner to confirm.
- Fixture `test/fixtures/litellm-sample.json`: first 21 real entries (c2f5c32), replaced by a synthetic file on the owner's ruling (licence NOASSERTION): 21 invented `example-*` entries in the same layout, 13 kept / 8 skipped pinned.
- Timings (Node 24.24.0; 24.12.0 within a few ms; `JSON.parse` + parser, median of 7):
  - the real file: 10.5 ms;
  - 32 MiB of 30,000 padded real entries: 58.4 ms;
  - 32 MiB of real-sized entries (over the cap): 66.6 ms;
  - **hostile 32 MiB of tiny keys: 1.1–1.2 s median, 1.43 s max.** `Object.keys` inside the parser is 313–447 ms of that; `for…in` with an early stop costs the same.
  - So the plan states a 9.2 requirement, open for the owner's ruling: parse in a worker, or stream.
- Breaks: the 8 cap and name entries re-run, plus 2 new (`lit-placeholder`, `lit-cap-old-10000`); all red, so 44/44 in total.
- Stage files: 8 files, 129 tests green on 24.12.0 and 24.24.0.
- Full `pnpm check` on 24.12.0 after the follow-up: tsc clean; 81 files, 948 passed, 6 skipped, 58.6 s.

## Owner rulings on the follow-up
- `sample_spec` refused: accepted.
- Hostile 32 MiB body: 9.2 parses in a `worker_threads` worker (redaction-worker pattern); the < 100 ms event-loop test and the break "parse on the main thread" are 9.2 Done-when items; plan marked as ruled.
- Fixture: synthetic, nothing copied from LiteLLM. Note: the copied version still sits in the history of c2f5c32 (no amend, per the brief); rewrite before push if it must not be published.
