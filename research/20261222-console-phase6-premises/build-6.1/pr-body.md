## Steward 0.12.0: hook signal and the Console approvals interceptor (Console phase 6, stage 6.1)

Plan: `plans/20261222T101016Z-butler-console-v1-phase-6-plan.md` §6.1, §6.2, §8, §12 (approved by the owner, r4). Its "Implementation record" has the deviations table.

### What changes
- **Hook context (§6.1, D1).** Every hook gets `ctx.signal` and `ctx.deadlineAt`. `deadlineAt` is the work deadline (the wall, or the wall minus the final-answer reserve); the final-answer call's hooks get the wall itself. `signal` aborts on the caller's Stop or at `deadlineAt`, so a hook that waits ends with the run (p1: 3,004 ms → ≤ wall + 50 ms; Stop at 300 ms → ≤ 350 ms).
- **Post-hook check (D2).** A tool that a deciding `beforeToolCall` hook allowed after a Stop or after the work deadline does not run; its span ends `denied` with `ABORTED` or `BUDGET_EXCEEDED`. A run without a deciding tool hook is unchanged (tested).
- **Deny code at `beforeToolCall` (D19).** A tool-call deny keeps its code on the tool span. `DenyCode` gains `APPROVAL_TOO_LATE`, which is kept at `beforeToolCall` only.
- **Approvals interceptor (§6.2).** `consoleExporter({ approvals: { tools, redact?, pollWaitS? } })` adds `steward.approvals`. A gated call posts `/v1/approvals` and long-polls for a person's answer:
  - The outcomes: approved runs the tool; edited runs it with the edited args; denied gives "denied by <approver>: <reason>"; no answer by the deadline gives "approval timed out".
  - Args are redacted (the built-ins plus the app's `redact`) and cut to 64 KiB before they leave the process. A redaction error denies the call and sends nothing.
  - `expiresInMs` (at most 30 min, 1 s before the deadline) is recomputed on every POST attempt. When it reaches ≤ 0, the call is denied and nothing is sent.
  - The SDK re-checks its own deadline after every answer (D17). A late approve is discarded (`APPROVAL_TOO_LATE`) and reported back with `DELETE …?reason=too_late`. The report is also sent, without waiting for it, when the wall cuts a wait.
  - Stop cancels the approval (`DELETE`, 1 s).
  - It fails closed (D9): any refusal (404 from Console 0.3.0, 400, 401, 403, 409), an unreadable answer or an unknown state denies the call, with one log line per class and never the key. Network errors, 5xx and 429 are retried (backoff 250 ms → 4 s, honouring `Retry-After`) until the deadline.
  - A restarted app does not resume a wait (D11).
  - `stats()` gains seven approval counters.
- **Fix (V14, released bug):** a `wallMs` of 2^31 ms or more failed the run after about 1 ms (from 2^32 it threw). Every loop and hook timer is now clamped to 2^31−1 ms (`clampMs`).
- `docs/console.md` has a new section, "Approvals (SDK 0.12.0)". `docs/telemetry.md` covers the hook context and deny codes. CHANGELOG updated; version **0.12.0**.

### Compatibility
- Without `approvals`, the SDK behaves exactly as 0.11.0: no interceptor, no request, an equal run (twin test).
- Events stay `v: 1` and no fixture changed (`contracts-events` passes unchanged). The only new wire value is `APPROVAL_TOO_LATE` in the existing `tool.end.errorCode` / `decisions[].code`, which Console 0.3.0 stores as sent.
- Console 0.3.0 (released) answers 404 on `/v1/approvals` (p5), so every gated call is denied `approvals unavailable: 404`, logged once. Other tools run. The routes arrive with Console 0.4.0 (stages 6.2–6.3); release order is `console-v0.4.0`, then `v0.12.0`.
- `HookCtx` gained two required fields, so code that builds one by hand gets a type error (0.x minor; noted in the CHANGELOG).

### Verification
- `CI=true npx pnpm@10.34.10 check` (Node 24.12): tsc clean; 73 files, 644 passed, 6 skipped (the `STEWARD_TEST_PG`-gated tests).
- Console server suite with Postgres 17 (Node 24.24, both commands of its `test` script): 83 files, 838 passed, then `content-scheduler` 4 passed; none skipped; server `tsc` clean. No fixture changed, so nothing there moved.
- `test/loop-wall-ceiling.test.ts` was committed red first (4/4 failed on the released loop, V14), then fixed.
- `test/console-approvals.test.ts`: 27 cases against a real `node:http` fake Console covering approve/deny/edit, every expiry path, the D17 fence and the too-late report, Stop, retries, fail closed, off means off, and restart.
- Deliberate-break round: **26/26 red** (`research/20261222-console-phase6-premises/build-6.1/break-results.json`, resumable runner `run-breaks.py`). It covers the 20 §12 breaks plus 5 for this stage's own decisions (poll network error, final-answer wall clamp, wall-path report, the tool-point code set, `APPROVAL_TOO_LATE` refused at model calls). None stayed green.

### Deviations (accepted by the owner)
- Deny codes are kept per hook point, and a tool-point `BUDGET_EXCEEDED` is now kept too.
- Stop and the wall are plain denies with no approval code.
- The D17 fence test uses a signal without the wall timer (the p6 prototype's shape). A second test pins the real-signal path.
- The too-late report is also sent on the wall path.
- A 409 on POST denies (D9's list gains 409).
- Backoff uses equal jitter, and a 250 ms pause follows a fast `pending` answer.
- Stats are always present.
- Only the option and stats types are exported.
- Args are cut by UTF-8 bytes.
- The "expiry from `wallAt`" break was retargeted to the loop's tool-hook deadline.
