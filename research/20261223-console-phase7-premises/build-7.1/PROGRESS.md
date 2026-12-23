# Stage 7.1 (SDK agent loader, Steward 0.13.0): build progress

Plan: `plans/20261223T041615Z-butler-console-v1-phase-7-plan.md` §6.1, §6.2, §6.5, §8, D11–D13, §12, §20 (OQ1 (a): no create-version API in the SDK; OQ2 (a): in-memory cache + the app's `fallback`, no cache file).
Toolchain: Node 24.12.0, `pnpm@10.34.10 install --frozen-lockfile`, tsc 6.0.3, vitest 5.1.2 (match the lockfile).

## Chunk plan

- [x] **A: loader core + tests for Done-when 1–6 (incl. 1b/1c/1d).**
  - `src/console/agents.ts`: `agentLoader()`, `AgentLoadError`, `allowTools()`, the D1 answer validator, deep-frozen snapshots, `ready()`/`current()`/`stats()`/`close()`, the refresh timer (`If-None-Match`, `Retry-After`, keep-last-on-error, log once per class).
  - `src/index.ts`: export `agentLoader`, `allowTools`, `AgentLoadError` and the public types §6.2 names.
  - `test/console-agents.test.ts`: fake Console (`node:http`, port 0) + items 1, 1b, 1c, 1d, 2, 3, 4, 5, 6.
- [ ] **B: the rest of the SDK contract + docs + version.**
  - Tests for the error classes in `stats().errors` and `AgentLoadError` (codes, `status`, no key in the message), item 7 off means off (twin runs equal, no request without a loader, the exporter never creates a loader), item 8 timer `unref`'d (child process exits) + `close()` stops the timer and aborts an in-flight read, item 9 key and config never in log lines, item 12 `refreshMs` clamp + non-finite throws.
  - Item 10: fixture scenario `contracts/events/v1/agent-version.{jsonl,summary.json}` in the generator, `STEWARD_UPDATE_FIXTURES=1 npx vitest run test/contracts-events.test.ts` in the same commit; A6 check.
  - Item 11: `docs/console.md` "Agent versions (SDK 0.13.0)"; README section/docs-map row; CHANGELOG `[Unreleased]` entry FIRST under the heading.
  - Version bump 0.13.0 in `package.json` and `STEWARD_VERSION`.
- [ ] **C: deliberate-break round + records.**
  - §12's list (17 breaks) + any added; mutation list saved to `build-7.1/mutations.json` before the round; restore in `finally`, hash-check, `git status` clean.
  - Implementation record in the plan (deviations, bugs the tests caught, break list).
  - PR body in `research/20261223-console-phase7-premises/build-7.1/pr-body.md`.

## Steps (chunk A)

- [x] PROGRESS.md (this file) written and mirrored to scratch.
- [x] Tests first (`test/console-agents.test.ts`), then `src/console/agents.ts`, exports.
- [x] `npx tsc --noEmit` clean + `npx vitest run test/console-agents.test.ts --maxWorkers=2`: 98/98 passed; committed. Hardening commit: 103/103 (5 new tests seen red before the fix).

## Decisions (contracts the plan leaves open; one shape picked, plan sentence added)

One clarifying bullet added to plan §6.2 ("Contract details fixed by the 7.1 build") for items 1–6 below.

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
14. Chunk split deviation: `AgentLoadError` and the error classes are implemented (and tested for codes) in chunk A, because item 4 needs them; chunk B keeps the dedicated tests listed there (no key in messages across every class, close/timer, logs, off means off, clamp).

## Commits

- `c8ccc9f` feat(sdk): agent loader core (7.1; off-means-off, timer and log tests, fixture and docs in the next commits) — 98 tests.
- next: fix(sdk): agent loader survives a throwing log and a bad jitter source (7.1) — 103 tests.
- Note: `pnpm install` sets +x on `bin/steward-prices.ts` and `console/server/bin/steward-console.ts` in this worktree; never stage those mode changes (`chmod 644` them back).

## Left

- Chunk B and C as listed above. Code already has `close()` (clears the timer, aborts the read), the `unref`'d real timer and the `refreshMs` clamp/`TypeError`; chunk B adds their tests (item 8 needs a child process that exits with a live loader; item 12 needs the clamp test through the real timer path, e.g. `refreshMs: 2 ** 31` arms ≤ 2³¹−1 ms).
