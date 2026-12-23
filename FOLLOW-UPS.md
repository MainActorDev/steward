# Follow-ups

Known gaps that were found during a phase, judged not to block its release, and left for later. Each entry says where
it came from, what is wrong, and a proposed fix. Remove an entry in the PR that fixes it.

## Steward Console

### System page: the key-health table is too wide at 1280 px on Linux

- **Found:** Console 0.3.0 (phase 5, stage 5.3), in CI's Linux screenshot `console/web/e2e/__screenshots__/linux/system-1280-dark.png`.
- **What:** 0.3.0 added a "Last budget check" column to the System page's "Ingest health per key" table. With Linux's
  wider fonts the table no longer fits at 1280 px: it scrolls sideways and the last header reads "Last budget chec…".
  On macOS (`…/darwin/system-1280-dark.png`) it fits. Nothing is lost (the table scrolls), but at desktop width it
  should fit without scrolling.
- **Proposed fix:** let the column headers wrap onto two lines (or shorten the longest ones, as sketch A's other dense
  tables do), then re-mint the System G5 baselines on both platforms. Check sketch A's System page at 1280 px first,
  so the fix matches the drawing.
- **Size:** small, web only.

### Blocked model call: the budget box from the sketch is not built

- **Found:** Console 0.3.0 (phase 5, stage 5.3; deviations D22 and D24 in
  `plans/20261221T152000Z-butler-console-v1-phase-5-plan.md`).
- **What:** the 5.0 sketch (variant b1) draws a box in a denied model span's details with the budget state, the spend
  and the limits at the time of the stop. The SDK's budget guard sends only a reason text with its deny decision, so
  the Console has nothing to fill the box with. Today the span shows the code `BUDGET_EXCEEDED` and "Denied by
  steward.budget: <reason>", and the run shows "Stopped by the project's hard budget".
- **Proposed fix:**
  1. SDK: the `steward.budget` interceptor adds the state, spend, soft and hard limits and period end to its deny
     decision (an additive, optional field: the event schema stays v1; update the `contracts/events/v1` fixtures).
  2. Console web: draw the sketch's box when those fields are present, and keep today's text when they are not
     (older SDKs).
- **Size:** small SDK change plus a small web change; one SDK release and one Console release.

### Test flake: `jobs-leader` "a runner that does not hold the lock runs nothing"

- **Found:** `main` CI after PR #49 (phase 6), run 51227941865; the PR's own runs passed, and the change was SDK-only.
- **What:** the test expected 0 `job_runs` rows while another leader held the jobs lock and got 1. A likely cause is a
  write from the previous test's runner that lands after this test's `TRUNCATE job_runs`.
- **Proposed fix:** give the test its own database (or wait for the previous runner's `stop()` to settle before the
  `TRUNCATE`), then run the file 50 times under load to confirm.
- **Size:** small, test only.

### Test flake: `content-scheduler` warm p99 under CI load

- **Found:** phase 4; seen again on PRs #46, #47 and #51 (warm p99 109–147 ms against the 100 ms limit). It always
  passes on a re-run and alone (15–30 ms).
- **What:** a wall-clock latency bound measured on a shared CI runner while other test files run.
- **Proposed fix:** measure it in its own vitest run (the server's `test` script already runs it separately; make CI's
  `console` job do the same), or gate on a ratio against a baseline taken in the same run.
- **Size:** small, CI and test only.

## Steward SDK

### Docs: what `close()` does to a waiting approval

- **Found:** Steward 0.12.0 (phase 6, stage 6.1; the owner's code review).
- **What:** closing the exporter while a gated call waits denies it with "approvals unavailable: exporter closed" and
  cancels its Console row, so no one is asked about a call that can no longer run. `docs/console.md` "Approvals
  (SDK 0.12.0)" does not say so.
- **Proposed fix:** one sentence in that section, next to Stop.
- **Size:** docs only.
