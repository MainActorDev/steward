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
