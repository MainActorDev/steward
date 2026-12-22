# Stage 6.1 build progress (SDK hook signal + approvals interceptor, v0.12.0)

Plan: `plans/20261222T101016Z-butler-console-v1-phase-6-plan.md` §12 (done-when 1–13, files, deliberate breaks), D1, D2,
D6, D7, D9, D10, D11, D17, D19, §6.1–§6.3, §8; probes p1, p6, p7. Stage 5.1's implementation record (phase-5 plan) is the
model for the docs chunk.
Branch `console/6.1-sdk-approvals`; first commit 0fb4b9c = the approved plan docs. Not pushed. SDK gates on Node 24.12.0.

## Chunk A — hook context, loop checks, wall ceiling (done-when 1, 2, 12, 13)
- [ ] A1. `test/loop-wall-ceiling.test.ts` FIRST (V14, done-when 13): `wallMs = 2^31` with a 100 ms provider answers;
      `wallMs = 2^32` answers (released: `RangeError` from `AbortSignal.timeout`); a final-answer call with ~2^31 ms
      left answers. Committed red, gated on vitest's own non-zero exit (`! npx vitest run …`), red output saved here.
- [ ] A2. `clampMs(x) = max(0, min(floor(x), 2^31-1))` (NaN → 0) in `src/telemetry/hooks.ts`; the loop's two wall
      signals (`loop.ts` hop signal, final-answer signal) use it → A1 green.
- [ ] A3. `HookCtx.signal` + `HookCtx.deadlineAt` (§6.1, D1): built per hook call as
      `any(caller, AbortSignal.timeout(clampMs(deadlineAt - now)))`; `deadlineAt = workAt` for normal hops and tool
      hooks, `wallAt` for the final-answer call's hooks. D2: after `beforeToolCall` allows, the loop skips the tool when
      the caller aborted (span `denied` / `ABORTED`) or `now >= workAt` (span `denied` / `BUDGET_EXCEEDED`).
      Tests `test/telemetry-hook-signal.test.ts`: every hook point (incl. passive taps) gets both fields; p1 A/B as tests
      (≤ wall + 50 ms, ≤ 350 ms); a hook that ignores the signal and allows late → tool not run (Stop and wall);
      clamp unit cases; p7 C as a test with the real budget guard (done-when 12). Hand-built `HookCtx` in tests updated.
- [ ] A4. Gates: `tsc`, the new files + touched suites, then the full `npx vitest run`.

## Chunk B — approvals interceptor + client (done-when 3–9)
- [ ] B1. `intercept()` keeps a deny's `code` at `beforeToolCall` too (D19); `DenyCode` gains `APPROVAL_TOO_LATE`; the
      loop's tool span carries the code (`tool.end` `errorCode`).
- [ ] B2. `src/console/approvals.ts`: `steward.approvals` interceptor (§6.2): gated by `tools` list or predicate; args
      through `redactText(…, { kind: 'approval.args', … }, appRedact)` + 64 KiB cut, a redaction error denies and
      never sends raw args (D9); `POST /v1/approvals` with `expiresInMs = min(30 min, deadlineAt − now − 1 s)`
      recomputed per attempt, ≤ 0 → deny `approval timed out`, no request (D6); retries network/5xx/429 with backoff
      250 ms → 4 s + jitter, honouring `Retry-After`; long-poll `GET /v1/approvals/:id?wait=25` with
      `any(ctx.signal, timeout(26 s))`; `pending`/`superseded` → poll again; post-answer deadline check (D17) → deny
      `APPROVAL_TOO_LATE` + `DELETE …?reason=too_late` (1 s, not awaited past it; D19); map approved → allow, edited →
      modify, denied → deny "denied by <label>: <reason>", expired → "approval timed out", cancelled → "approval
      cancelled"; Stop → `DELETE` (1 s) + deny `aborted`; wall → deny "approval timed out"; 400/401/403/404 → deny
      "approvals unavailable: <status>", logged once per class, never the key. Stats counters (§6.2).
- [ ] B3. Exporter option `approvals: { tools, redact?, pollWaitS? }` adds the interceptor to `exp.interceptors`
      (after app interceptors); `src/index.ts` exports.
- [ ] B4. `test/console-approvals.test.ts` against a fake Console (`node:http`, port 0): approve / deny / edit (A9 SDK
      half), expiry (local deadline, server `expired`, 30-min cap, from `workAt`, recomputed per POST with two
      1.5 s-delayed POSTs, ≤ 0 → no request), D17 SDK fence (p6 case 2) + too-late report + span `APPROVAL_TOO_LATE`,
      Stop → DELETE + `ABORTED` ≤ 1 s, Console down / 503 / 429 → polling until expiry, 404/401 fail closed + one log
      line, redaction error, off-means-off twin, non-gated tool untouched, restart (a new process's run posts a new
      span id; nothing resumed, D11).

## Chunk C — fixtures, docs, record, breaks, PG, PR body (done-when 10, 11)
- [ ] C1. A6 fixtures: `npx vitest run test/contracts-events.test.ts` unchanged (no new event/field; if anything moves,
      `STEWARD_UPDATE_FIXTURES=1` in the same commit and the whole console server suite against PG).
- [ ] C2. Docs: `docs/console.md` "Approvals (SDK 0.12.0)" (raise `wallMs` for slow approvers, the `wallMs` ceiling
      2^31−1 ms ≈ 24.8 days, a restarted app does not resume a wait, args retention D20), `HookCtx` fields; CHANGELOG
      `[Unreleased]` entry FIRST under the heading; version 0.12.0.
- [ ] C3. Plan implementation record (deviations table with reasons, bugs the tests caught, break list).
- [ ] C4. Break round: `build-6.1/mutations.json` (the §12 list, each anchor matched once) + resumable runner modelled on
      `research/20261221-console-phase5-premises/build-5.2/run-breaks.py` (restore in `finally`, hash check, red on
      failed tests OR failed files, timeout = red by hang) → `break-results.json`, all red.
- [ ] C5. Full console server suite against the scratch PG cluster (DB prefix `b61_`, never dropped, cluster stopped).
- [ ] C6. `pnpm check`; `build-6.1/pr-body.md`; grep added lines for local paths / employer names; `git status` clean.

## Decisions
(filled as steps land)

## Commits
- 0fb4b9c docs: phase 6 plan (approvals inbox) r4, review and premises; approved by the owner
