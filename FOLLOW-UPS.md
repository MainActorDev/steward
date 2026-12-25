# Follow-ups

Known gaps that were found during a phase, judged not to block its release, and left for later. Each entry says where
it came from, what is wrong, and a proposed fix. Remove an entry in the PR that fixes it.

## Steward Console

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

### Image build: a release tag pushed with its `main` merge races the `main` build

- **Found:** Console 0.7.0 (phase 9 release). The `main` push and the `console-v0.7.0` tag push of the same commit
  started two `console-image` runs at once.
- **What:** both runs push `sha-<commit>`. The tag run finished second, so `sha-<commit>` points at the release image
  (`0.7.0`, `0.7` and `sha-<commit>` agree), and the `main` run's "Every pushed tag points at this digest" step failed
  because the tag no longer pointed at its own build. The released image is correct; the red `main` run is the only
  effect. Re-running the `main` run would move `sha-<commit>` away from the release.
- **Proposed fix:** a `concurrency` group per commit in `console-image` so the two runs take turns, with the tag run
  reusing the `main` run's digest (`docker buildx imagetools create`) instead of building again. Until then, push a
  release tag only after the `main` run of that commit has finished.
- **Size:** small, CI only.

### Test flake: `jobs-leader` "a runner that does not hold the lock runs nothing"

- **Found:** `main` CI after PR #49 (phase 6), run 51227941865; the PR's own runs passed, and the change was SDK-only.
- **What:** the test expected 0 `job_runs` rows while another leader held the jobs lock and got 1. A likely cause is a
  write from the previous test's runner that lands after this test's `TRUNCATE job_runs`.
- **Proposed fix:** give the test its own database (or wait for the previous runner's `stop()` to settle before the
  `TRUNCATE`), then run the file 50 times under load to confirm.
- **Size:** small, test only.

## Steward SDK

### Docs: what `close()` does to a waiting approval

- **Found:** Steward 0.12.0 (phase 6, stage 6.1; the owner's code review).
- **What:** closing the exporter while a gated call waits denies it with "approvals unavailable: exporter closed" and
  cancels its Console row, so no one is asked about a call that can no longer run. `docs/console.md` "Approvals
  (SDK 0.12.0)" does not say so.
- **Proposed fix:** one sentence in that section, next to Stop.
- **Size:** docs only.
