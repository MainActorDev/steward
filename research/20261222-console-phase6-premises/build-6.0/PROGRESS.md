# Stage 6.0 sketch round — progress

Started 18:35 WIB, resumed 21:08. Branch `console/6.0-approval-sketches` (from 0fb4b9c). No PG started (sketch only).

## Steps
- [x] 1. Read plan §11/§11.1/§6/§10/§18, README Stage 5.0, budgets.js/css, core.js hooks, drill/compare-budgets
- [x] 2. `src/approvals.js` + `approvals.css`, hooks in core.js (`v6`, `x6` mock keys), variant-a.js (`B.approvalsPage`), build.mjs — a7d0f5a
- [x] 3. `tools/drill-approvals.mjs` — a7d0f5a
- [x] 3b. Drill re-run in the background from the main checkout's console/web (PW_CORE / AXE from its node_modules/.pnpm), trimmed: full sweep at 1280 and 375 light, inbox key states (list, row opened, approve) at every width × theme; ~3 min. 220 sweeps, 0 failures after fixes; 116 drill shots + 6 extras shots (`tools/shoot-approvals-extras.mjs`).
- [x] 4. `tools/compare-approvals.mjs` (REC=a1): 61 sheets `shots/a6-compare-*`.
- [x] 5. Vision check. Fixed: sr-only countdown text overflow in A2 at 375; env var overflow in System's callout at 375; args `pre` not wrapping (`pre.code` beat `.ap-pre`); tool column too wide at 375 / A2 opened row as wide as the scrolling table; A2 `ap-approve` now opens the row (was a plain list). Left: at 375 the "App not waiting" row elides its tool name.
- [x] 6. README "Phase 6 approvals round" section (measured table, recommendation A1 + reverse condition, extras E1 yes / E2–E4 no, sheet table, pick blank).
- [x] 7. Grep + commit; git status clean.
- [x] Fix pass (owner's review): History Note ran under the Run id at 1280 (`.tbl td` nowrap beat `.ap-note`). Notes now `.trunc` + `title` (300 / 220 / 180 px), Run td min 104 px. Drill gained a row-overlap check (painted cell text, clipped by overflow-hiding ancestors; 56 failing legs on the old build at 1280, 0 after); extras shooter runs the same check. Re-run with SHOTS_ONLY=inbox, inbox sheets rebuilt with ONLY=inbox (39).

## Key compare sheets (sketches/console/shots/)
- Inbox list: a6-compare-inbox-normal-{1600,1280,760,375}-{light,dark}.png
- Row opened: a6-compare-inbox-ap-x-1-{1280,375}-light.png; redacted/cut/gone: …-ap-x-redacted|cut|gone-1280-light.png
- Approve: a6-compare-inbox-ap-approve-{1280,375}-light.png, …-ap-approving-…, …-ap-approve-done-…
- Deny/edit: …-ap-deny-…, …-ap-edit-…, …-ap-edit-secret-… (1280 light)
- Races: …-ap-race-…, …-ap-expired-open-…, …-ap-cancelled-…, …-ap-gone-decided-…
- Empty/loading/error/busy, member: …-empty-…, …-loading-…, …-error-…, …-ap-busy-…, …-member-normal-…
- Extras on: a6-compare-inbox-extras-1280-light.png, …-inbox-extras-x-1-…, a6-compare-runs-extras-1280-light.png
- Run page/peek: a6-compare-trace-ap-waiting-1280-light.png, …-trace-ap-r-toolate-…, a6-compare-peek-ap-waiting-1280-light.png
- System: a6-compare-system-ap-polls-full-{1280,375}-light.png; events: a6-compare-events-normal|ap-ev-none-1280-light.png

## Not drawn
- §11.1 row 11: an `approval.requested` row labelled "Approval" in the Budgets delivery log.

## Decisions
- A1 = list + right drawer (run-peek grammar), Approve → confirm dialog. A2 = rows expand in place (trace twisty grammar), Approve one click + inline result. Deny/Edit are dialogs in both.
- Waiting list and History stacked on one page (no tabs), soonest expiry first; history newest first + Load more.
- Webhook event checkboxes injected into the Budgets page's Webhook block (both variants identical).
- System: "Approval long-polls" section with per-project table; existing Long-polls KPI now reads the same total.
- Run page: send_email span of the featured run carries the approval outcome in tree + detail + banner; peek shows the same callout.
- Extras x6 default off: badge (E1), lastcheck (E2, now core 3a → recommend no), bulk (E3), notify (E4).
- Recommendation A1 (confirm before a side-effect tool; GitHub "Review pending deployments"); reverses if clearing many low-risk calls in a row.

## Commits
- a7d0f5a docs(sketch): approvals inbox variants A1/A2 drawn in sketch A (stage 6.0; …follow)
- 5ef6118 docs(sketch): stage 6.0 drill shots, compare sheets and README section
- (this) fix(sketch): history notes truncate, row-overlap check in the drill
