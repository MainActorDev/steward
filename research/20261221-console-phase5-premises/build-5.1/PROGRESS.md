# Stage 5.1 build progress (SDK budget guard + deny code, v0.11.0)

Plan: `plans/20261221T152000Z-butler-console-v1-phase-5-plan.md` §12 (contracts §6.1, §6.2, §6.5; D1, D2, D5, D15; R7, R18).
Branch `console/5.1-sdk-budget` off `origin/main` 2207b45. First commit bd1999c = plan docs. Not pushed.

## Chunk 1 steps
- [x] 1. Deny code (§6.1): `DenyCode` union, `intercept()` keeps the first deny's code, `DecisionNote.code`, loop maps `BUDGET_EXCEEDED` → `model.end`/`run.end`/`LoopError` (cause `budget-console`); `test/telemetry-deny-code.test.ts` (6); `denied` fixture scenario gains a `BUDGET_EXCEEDED` run, fixtures regenerated — 2271417
- [x] 2. Budget guard (§6.2): `src/console/budget.ts`, exporter `budget: true`, `exp.budget`, `steward.budget` interceptor, stats fields; `test/console-budget.test.ts` (15: Console 0.2 pin, R7 hard/unreachable, ack transitions, fail open ok/hard, R18 GET 401/403, POST 401, 1 s timeout, past periodEnd, 10 s spacing + one in flight, one GET per run, D15, off-means-off x2, A10 SDK half) — 60ca1e3
- [x] 3. Gates on Node 24.12: `npx tsc --noEmit` exit 0; `npx vitest run`: 70 files passed, 595 tests passed, 6 skipped (601), 17 s
- [x] 4. `build-5.1/mutations.json`: the 13 §12 deliberate breaks, each anchor checked to match once; NOT run

## Chunk 2 (done)
- [x] Owner decisions applied: conversation.ts fix (red first) + GET shape `{ budget }` only + §6.3 sentence — 055717f; per-run GET test strengthened — see commit list
- [x] Break round: 15/15 red (first pass m8 green → test fixed, rerun) — break-results.json
- [x] docs/console.md "Budget guard", CHANGELOG 0.11.0, version 0.11.0 — 485ba12
- [x] Plan implementation record + pr-body.md
- [x] Gates: `pnpm check` 70 files, 597 passed, 6 skipped; A6 on PG17/Node 24.20: 9 passed; PG stopped; mode-only changes restored with `git checkout --`
- Left: push, PR, CI (parent).

## Decisions
- D-a. A deny `code` is kept only at `beforeModelCall` (D1); at the other points the note carries no `code` and the error stays `HOOK_DENIED`, so a note never disagrees with its span's `errorCode`.
- D-b. An unknown `code` is dropped (note has no `code`, outcome `HOOK_DENIED`): same bytes as no code. An explicit `HOOK_DENIED` is written on the note.
- D-c. `GET /v1/budget` 404 → `unsupported` always (a definitive "no such route", Console 0.2). An ack without `budget` → `unsupported` only before the first budget answer (D15).
- D-d. `GET` body: accepts the bare block or `{ budget: block }` (§6.3 says "the same block"; 5.2 picks the shape). A malformed block counts as absent (an error for a GET).
- D-e. "First model call of a run" = first `beforeModelCall` seen for a `runId` (a capped set of 1,024 run ids). `hard` past `periodEnd` reads as `unknown` for every state with a period, not only `hard`.
- D-f. Twin test: with `budget` on and the Console allowing, `model.end` gains the guard's own `{hook:'steward.budget',action:'allow'}` note (every deciding interceptor adds one). The twin asserts equal `LoopResult` (zero `wallMs`), equal events after removing exactly that note, and body bytes differing by exactly that note. A separate test pins "without `budget`": no GET, no interceptor, body keys `events, exporter`, state `disabled`.
- D-g. Not changed (outside §12's file list): `src/transport/conversation.ts` treats any `LoopError` `BUDGET_EXCEEDED` as "ran out of runway" (stash + resumable session). A Console budget deny (cause `budget-console`) therefore shows that runway text. Flagged for the parent/owner; a one-line cause check would fix it.
- D-h. 404 GETs count in `budgetChecks`, not `budgetCheckErrors`.

## Commits
- 2271417 feat(telemetry): deny code on beforeModelCall, BUDGET_EXCEEDED kept in model.end, run.end and LoopError (5.1)
- 60ca1e3 feat(console): budget guard in the SDK exporter, fails open on the last known state (5.1)
- (this file + mutations.json) docs(console): 5.1 build progress and deliberate-break list

## Note
`bin/steward-prices.ts` and `console/server/bin/steward-console.ts` show a mode change (644 → 755) in the worktree that predates this build; left uncommitted.
