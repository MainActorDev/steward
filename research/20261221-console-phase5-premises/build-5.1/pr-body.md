## Steward 0.11.0: Console budget guard and the deny code (Console phase 5, stage 5.1)

Plan: `plans/20261221T152000Z-butler-console-v1-phase-5-plan.md` §6.1, §6.2, §12 (approved by the owner, r4). Its "Implementation record" has the deviations table.

### What changes
- **Deny code (§6.1).** A `beforeModelCall` deny may carry `code: 'HOOK_DENIED' | 'BUDGET_EXCEEDED'`. `BUDGET_EXCEEDED` is kept in `model.end`, `run.end`, the decision note and the `LoopError` (new cause `budget-console`). A deny without a code is byte-for-byte as before (the p5 baseline).
- **Budget guard (§6.2).** `consoleExporter({ budget: true })` reads the `budget` block from every ingest answer and from `GET /v1/budget` at a run's first model call (when `unknown`, older than 60 s, or `hard`; 1 s timeout; one in flight; at most one per 10 s while `hard`). The `steward.budget` interceptor denies only while `hard`.
  - It fails open on the last known state, and 401/403 leave that state unchanged too (R18).
  - A month that has ended reads as `unknown`.
  - Against Console 0.2.x the state is `unsupported` and calls go through.
  - `exporter.budget` and four new `stats()` fields show the state.
- **Fix:** the conversation API no longer treats a Console budget stop as running out of runway. It is a failed turn with code `BUDGET_EXCEEDED` and the error "Model calls are stopped by the project's budget".
- `contracts/events/v1/denied.*` gains a `BUDGET_EXCEEDED` run (additive, `v: 1`).
- `docs/console.md` has a new "Budget guard" section. CHANGELOG updated; version **0.11.0**.

### Compatibility
- Without `budget`, the SDK behaves exactly as 0.10.0: no GET, same body, no interceptor (tested).
- Console 0.2.x (released) has no `GET /v1/budget` and no ack block, so the guard reads `unsupported` and allows (tested). It stores `decisions[].code` and `BUDGET_EXCEEDED` as sent (probes p6/p6b).
- The ack block and the `GET /v1/budget` route arrive with Console 0.3.0 (stage 5.2). Release order: `console-v0.3.0`, then `v0.11.0`.

### Verification
- `CI=true npx pnpm@10.34.10 check` (Node 24.12): tsc clean; 70 files, 597 passed, 6 skipped.
- Console server A6 fixture test with Postgres 17 (Node 24.20): 9 passed, none skipped (the `denied` fixture changed).
- Deliberate-break round: **15/15 red**, covering the 13 §12 breaks plus the conversation fix and the GET shape (`research/20261221-console-phase5-premises/build-5.1/break-results.json`). The first pass found one green break (a GET on every call), which the strengthened per-run test now catches.

### Deviations (accepted by the owner)
The twin test compares events with the guard's own allow note removed. The code is kept at `beforeModelCall` only, and unknown codes are dropped. A 404 GET means `unsupported`. Any state past `periodEnd` reads as `unknown`. The GET accepts only `{ budget: … }` (§6.3 clarified). `conversation.ts` was fixed although it was not in the plan's file list.
