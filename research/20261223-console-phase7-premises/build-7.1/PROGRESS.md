# Stage 7.1 (SDK agent loader, Steward 0.13.0): build progress

Plan: `plans/20261223T041615Z-butler-console-v1-phase-7-plan.md` §6.1, §6.2, §6.5, §8, D11–D13, §12, §20 (OQ1 (a): no create-version API in the SDK; OQ2 (a): in-memory cache + the app's `fallback`, no cache file).
Toolchain: Node 24.12.0, `pnpm@10.34.10 install --frozen-lockfile`, tsc 6.0.3, vitest 5.1.2 (match the lockfile).

## Chunk plan

- [x] **A: loader core + tests for Done-when 1–6 (incl. 1b/1c/1d).**
  - `src/console/agents.ts`: `agentLoader()`, `AgentLoadError`, `allowTools()`, the D1 answer validator, deep-frozen snapshots, `ready()`/`current()`/`stats()`/`close()`, the refresh timer (`If-None-Match`, `Retry-After`, keep-last-on-error, log once per class).
  - `src/index.ts`: export `agentLoader`, `allowTools`, `AgentLoadError` and the public types §6.2 names.
  - `test/console-agents.test.ts`: fake Console (`node:http`, port 0) + items 1, 1b, 1c, 1d, 2, 3, 4, 5, 6.
- [x] **B: the rest of the SDK contract + docs + version.**
  - Item 7 off means off (twin runs with and without an exporter equal after normalising, no agents request; the exporter does not import the loader; importing the package arms no timer), item 8 (a child process with a loaded loader and an armed 15 s refresh exits by itself, its refresh timer `hasRef() === false`; `close()` clears the real timer; a queued callback after `close()` sends nothing; `close()` aborts a refresh in flight with no error counted, no log, nothing re-armed; `close()` during the first read rejects `ready()` even with a fallback; `ready()` after `close()` rejects; idempotent), item 9 (markers in key, prompt, model, tool, param key and value: absent from every log line of every class, the fallback switch, the default `console.warn`, `AgentLoadError` string/stack/JSON and construction `TypeError`s), item 12 (`refreshMs` clamp table, jitter at the ceiling, non-finite/non-number throw, real timer with 2³¹ does not fire within 100 ms and no `TimeoutOverflowWarning`).
  - Item 10: scenario `agent-version` in `test/contracts/record.ts` (the real `agentLoader` reads v3 from an in-process `fetchImpl`, the run uses `allowTools` and `snap.agentRef`); regenerated with `STEWARD_UPDATE_FIXTURES=1`; the files are byte-identical to the p5 premise fixture (`research/…/agent-version.{jsonl,summary.json}`). `contracts-events` coverage test now also asserts every event of that scenario carries `writer`/`"3"` and no other scenario carries a version. A6 on this branch's server (throwaway local Postgres 17): 10/10 incl. `v1/agent-version → its summary.json`; the six fixture-reading server tests + A6: 53/53.
  - Item 11: `docs/console.md` "Agent versions (SDK 0.13.0)" (five-line usage, options, snapshot, one snapshot per run / a run keeps its version, the loader does not apply the config, a spawned child agent needs its own loader, fallback + building it from "Copy config as JSON", kept-on-error, stats, shutdown, off means off, compatibility); README subsection + docs-map row; CHANGELOG `[Unreleased]` entry first under the heading.
  - Version 0.13.0 in `package.json` and `STEWARD_VERSION`.
- [x] **C: deliberate-break round + records.**
  - §12's list (17 breaks) + added ones (below); mutation list saved to `build-7.1/mutations.json` before the round; restore in `finally`, hash-check, `git status` clean.
  - Implementation record in the plan (deviations, bugs the tests caught, break list).
  - PR body in `research/20261223-console-phase7-premises/build-7.1/pr-body.md`.

## Steps

- [x] (A) PROGRESS.md written and mirrored to scratch; tests first, then code; `tsc` clean; 98/98, then 103/103 after hardening (5 new tests seen red first).
- [x] (B) item 7/8/9/12 tests + the close-during-ready fix + fixture: `test/console-agents.test.ts` 128 tests + `test/contracts-events.test.ts` 29 = 157/157; A6 10/10; fixture-reading server tests 53/53.
- [x] (B) docs, README, CHANGELOG, version.
- [x] (B) SDK suite `npx vitest run --maxWorkers=2`: 74 files, 775 passed, 6 skipped (pre-existing skips), exit 0. Root check `CI=true npx pnpm@10.34.10 check` (tsc + vitest): exit 0, 74 files, 775 passed, 6 skipped.

## Decisions (contracts the plan leaves open; one shape picked, plan sentence added)

One clarifying bullet added to plan §6.2 ("Contract details fixed by the 7.1 build") for items 1–6 and 15 below.

1. `url` = the Console base URL: http/https, optional path prefix (kept: `new URL('v1/agents/…', base + '/')`), no credentials, query or fragment; a path ending in `/v1` or `/v1/events` (the exporter URL by mistake) → `TypeError`. `key` must be a non-empty string.
2. D1 character limits (model 1–200, tool names 1–128, param keys 1–64, param strings ≤ 1,000) count code points, like the note; byte limits (prompt 32 KiB, params 4 KiB, config 64 KiB) are UTF-8 of `JSON.stringify`. U+0000 and lone surrogates refused in every string (also keys).
3. The answer's `config` must have exactly the four D1 keys (unknown key → `INVALID_ANSWER`: D1 refuses unknown keys at create, so one means a different contract, and ignoring it could run the agent unlike the admin intended). Extra envelope fields are ignored (additive Console change). `agentId`/`alias` in the answer must equal the loader's; `version` a safe integer ≥ 1.
4. Error classes: `stats().errors` has 8 classes = the plan's 6 `AgentLoadError` codes + `SERVER_ERROR` (5xx) + `RATE_LIMITED` (429); `ready()` reports those two as `UNREACHABLE` (no answer was given), keeping the plan's code list. A 404 whose problem `code` is neither `AGENT_NOT_FOUND` nor `ALIAS_NOT_FOUND` (0.4.0's catch-all, a proxy page) → `AGENTS_UNSUPPORTED`; any other unlisted status (418, a 304 to a request with no ETag) → `INVALID_ANSWER`. `AgentLoadError` carries `code`, `status` (or null), `agentId`, `alias`; its message never has the key.
5. `Retry-After` honoured on 429 and 5xx (seconds or HTTP date), capped at 1 h (a broken header must not stop refreshes for weeks); next refresh = max(jittered period, Retry-After).
6. "Log once per class" = once per class per outage: a 200/304 clears the set (a later outage logs again). Phase 6's approvals logs once per process; a loader runs for the app's lifetime, so a second outage days later deserves a line.
7. `ready()` is memoised (concurrent calls share one read; later calls return the first snapshot). A rejected `ready()` clears the memo, so the app may call it again (a new read). No timer is armed after a rejection (nothing to keep fresh).
8. A fallback start arms the refresh timer; the first valid 200 replaces the fallback (one log line). Handed-out snapshots never change.
9. A 200 with the same version and config as the current Console snapshot keeps the same object (counted in `loads`).
10. Answers over 256 KiB are refused unread (`INVALID_ANSWER`; content-length check plus a capped stream read).
11. Params copied with `Object.fromEntries` (own data properties): a `__proto__` key stays a key, never the prototype.
12. The refresh-timer seam is `createAgentLoader(opts, internals)` in `src/console/agents.ts`, not exported from the package root; `agentLoader(opts)` is the public entry. Public options mirror the exporter's (`fetchImpl`, `now`, `random`, `log`).
13. Hardening beyond the plan (both seen red first): the app's `log` is wrapped (a throwing log rejected `ready()` and left the refresh timer un-armed for good); a jitter source outside [0, 1) (NaN, 7, −1, Infinity) reads as 0.5 (NaN made the delay 0 ms: a spinning refresh loop, the phase-6 V14 class).
14. Chunk split deviation: `AgentLoadError` and the error classes were implemented (and tested for codes) in chunk A, because item 4 needs them.
15. (B) `close()` during the first read: `ready()` rejects with a "closed" `Error` even when a `fallback` exists (a closed loader hands out nothing and arms nothing); `ready()` after `close()` rejects the same way; `current()` keeps the last snapshot so running runs finish as they began. Before the fix, an aborted first read was classed `UNREACHABLE` and, with a fallback, resolved with it (and tried to arm a timer that `arm()` then skipped). Not run red: the fix and its test landed in one commit; chunk C's break round covers it.
16. (B) Fixture scenario uses the real loader with an in-process `fetchImpl` (no socket in the fixture recorder) and the same model/tool/model script and session as `tree`, so the events equal p5's premise fixture byte for byte (the one the released 0.4.0 server's A6 already passed).
17. (B) Item 8's "unref'd" is proven on the real timer (`hasRef() === false` in a child, and the child exits with the timer armed), not through `process.getActiveResourcesInfo()` (it omits unref'd timers, so it cannot tell an armed unref'd timer from none).
18. (B) Docs say "the version's page in the Console" for "Copy config as JSON" (E2, built in 7.3) instead of a navigation path 7.3 has not fixed yet; the copied JSON is exactly the `fallback` shape (§11.1 E2).

## Commits

- `c8ccc9f` feat(sdk): agent loader core (7.1; off-means-off, timer and log tests, fixture and docs in the next commits) — 98 tests.
- `f18d5e4` fix(sdk): agent loader survives a throwing log and a bad jitter source (7.1) — 103 tests.
- `f2d9b5b` test(sdk): agent loader off-means-off, timer, close, log and refreshMs tests; agent-version fixture scenario (7.1) — 128 + 29 tests.
- `7a20dcb` docs(sdk): agent versions docs, README and CHANGELOG; Steward 0.13.0 (7.1).
- `c3a27fe` test(sdk): 7.1 deliberate-break list (17 plan breaks + 8 added), saved before the round.
- `95a4a7e` test(sdk): allowTools returns a new array even when nothing is filtered (7.1 break X8 stayed green).
- next: docs(sdk): 7.1 break results, implementation record and PR body.
- Note: `pnpm install` sets +x on `bin/steward-prices.ts` and `console/server/bin/steward-console.ts` in this worktree; never stage those mode changes (`chmod 644` them back).

## Chunk C (done)

- [x] `mutations.json` saved and committed before the round (`c3a27fe`): the 17 §12 breaks (P1–P17) + 8 added (X1–X8; X5 is the break of the close-during-first-read fix, which was not seen failing first).
- [x] Round: one break at a time on a clean tree, `test/console-agents.test.ts` only (every break's target tests live there; the fixture file was not needed per break), `--maxWorkers=2`, `timeout`, restored with `git checkout -- <file>` and sha256-checked; runner and parser kept outside the repo (scratch), logs too.
  - First pass: 24/25 red; **X8 stayed green** (`allowTools` returning the caller's array when nothing is filtered: the test only covered the filtering case). Missing test written (`95a4a7e`: nothing filtered → still a new array, popping it leaves the caller's list), green on the code.
  - Full re-run on the final tests: **25/25 red**, each for the item it targets (failed test names in `break-results.json`); X5 → "close() during the first read rejects ready() (even with a fallback)…" red, confirming that fix's test.
- [x] Implementation record in the plan's §12; PR body `pr-body.md` (title line first).
- [x] Final gate: `npx tsc --noEmit` clean; `test/console-agents.test.ts` + `test/contracts-events.test.ts` green; `git status` clean.

## Carried to 7.2 (not 7.1)

1. **A6 reads the version back.** The server's `test/a6-fixtures.test.ts` compares each fixture's summary only; §6.1 says A6 ingests `agent-version` and reads `agentVersion: '3'` back on the run and its spans. 7.2's Done-when (12) already names it ("A6 with the new fixture: `agentVersion` read back"); add the assertion with the 7.2 server work.
2. **Item 2 against the real route.** 7.1 proves `If-None-Match` → 304 → same object against the fake Console; the second half of item 2 (revalidation against the real 7.2 route, the compatibility test) runs once 7.2's `GET /v1/agents/:agentId/aliases/:alias` exists.
