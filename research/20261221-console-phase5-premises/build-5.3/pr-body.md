feat(console): budgets and alerts in the Console web — Budgets page, banners, webhook settings, one-time secret, delivery log, System section; release 0.3.0 (phase 5, stage 5.3)

Stage 5.3 of `plans/20261221T152000Z-butler-console-v1-phase-5-plan.md` (approved r4), §13b. Web half of Console 0.3.0 on top of the server half (stage 5.2, PR #46); this PR sets both Console packages and the default image to **0.3.0**. Built 1:1 from the owner-picked sketch **B1** (Budgets as its own page; `sketches/console/`, shots `a5-b1-*`).

## What it does

An admin opens a project's **Budgets** page, sets a monthly soft and hard limit, and optionally a signed webhook. Every project page then shows the budget's current state as a banner, and the System page shows how webhooks are doing.

- **Nav** (§10): "Budgets" under the project, hidden when the server has no budget routes (the budget request is the probe: a catch-all 404 hides it; D1).
- **Budgets page** (screen-contract rows 2–5): the meter (`BudgetBar.vue`, plain SVG with the sketch's geometry: under / over soft / over hard with "Model calls are stopped…", an info line for unpriced calls, skeleton, problem block), the period in UTC with the local reset time ("the month just started"), alerts this period with their delivery, and the limits form (soft ≤ hard, both > 0, inline errors, Saved; members read only).
- **Banners** (row 12, §8b): on every project page, from the answer's **current** `state` (owner ruling D23): soft = warning with "Dismiss for this month" (per browser and UTC month), hard = danger, never dismissable, "Change limits" for admins. A raised hard limit turns "calls stopped" into the soft banner; a lowered one shows its banner at once.
- **Webhook settings** (rows 6–9): none / set (host only) / disabled by 410 / secret key not set; Add or Change URL (a refused URL names its reason class), **the signing secret shown once** (`SecretOnceDialog.vue`: Copy, warning, cleared from state and DOM on close, never in storage or the URL), Rotate (then the new secret once; `409 WEBHOOK_KEY_UNKNOWN` asks to save the URL again), Remove, "Send test webhook" (429/409 in plain English).
- **Delivery log** (row 10): time, soft/hard/test, attempt n/3, status with the next attempt, HTTP status, error class, message id; never the URL path; cursor "Load more".
- **System** (row 13): "Budgets and webhooks" (secret key set / not set / unknown key id, sender, budget query p99, 24 h delivered/failed with links, pending), the failing-webhook and webhook-disabled banners; key health "Last budget check" ("never" when null). A run stopped by the budget shows `BUDGET_EXCEEDED` with "Stopped by the project's hard budget" in its peek and trace (row 11).
- **Server additions** the screens needed: alerts carry their newest alert `delivery` (D9, never a test's); webhook GET answers `secretKey` (D10); zod read schemas shared with the web (D11); System `unknownKeyWebhooks`, `deliveries24h`, `WEBHOOK_FAILING` / `WEBHOOK_DISABLED`; 5.2's optional System/key-health fields are now required.
- **Fix:** the project switcher's list is capped at about 6 rows and scrolls, so many projects no longer cover the Admin nav (found by the full e2e run; `e2e/switcher.spec.ts`).
- **Release:** versions 0.3.0 (server, web, `compose.yml`, `.env.example`, the version tests); CHANGELOG `[0.3.0] — Steward Console 0.3.0: budgets and alerts` with upgrade notes; `docs/console.md` web half (Budgets, banners, webhooks, one-time secret, delivery log, System, "Last budget check"), install and image-tag lines at 0.3.0, runbook "Webhook check" points at the Budgets page (rotate-secret-key and webhook rows came with 5.2).

## How it was verified

- **Unit (web):** 22 files, 209 tests: every contract state of the meter, period, alerts, limits, webhook block, secret lifecycle, delivery log, banners (incl. the raised- and lowered-limit cases, written red first), System rows, key-health column, run callouts, nav feature check.
- **e2e on the built app served by the Console** (`STEWARD_CONSOLE_WEB_DIR=dist`, Chromium): `budget.spec.ts` covers journeys §18 1–6 on a real server: limits → meter; webhook saved → secret once, only in its dialog, gone after close, never in `localStorage`/`sessionStorage`/URL; the URL path never on screen; soft and hard crossings → banners and alert rows; hard raised → soft banner, dismissed for the month; 410 → callout, Refused row, System banner; members have no edit control and get **403 on PATCH / PUT / DELETE / rotate / test**. Every test asserts 0 CSP violations. Jobs are off on the e2e Console, so nothing is sent; delivery outcomes are written by SQL as the sender records them. The webhook URL uses `example.com` (public DNS at save time): the address guard refuses loopback receivers.
- **One complete run of the whole e2e suite** (CI config, `live` last and alone): 1016 passed, 3 failed, 10 not run (the `live` project behind the failure). The 3: one Playwright artifact error at context close (no assertion), and the switcher overlap fixed here; afterwards the affected specs and the `live` project passed alone.
- **G5:** 14 new darwin baselines for the budget screens (stubbed answers shaped like the sketch's sample data), System re-minted for its new section; the whole G5 set **63/63** on back-to-back runs. **CI's first run is expected to skip the new G5 shots on Linux with the captures attached** (no Linux baselines yet; `system-1280-*` Linux baselines were removed so CI re-captures them).
- **G4 (axe, contrast, control borders)** on the new screens: 84/84.
- **Vision:** 14 full-height sketch/built pairs in `research/20261221-console-phase5-premises/build-5.3/vision/` (`e2e/vision.spec.ts`, `VISION=1`); the parent's vision pass found no defects.
- **Deliberate breaks:** `build-5.3/run-breaks.py` (resumable; restore + hash check after each), S1–S5 (server) and W1–W10 (web: §13b's six named breaks, "banner from alert rows instead of current state", nav shown on a 404): **15/15 red**; plus W11 from the code review: **16/16**.
- **Code review before the PR:** one fix. The one-time secret was gone from the page after its dialog closed, but stayed in memory in the query library's mutation result (kept up to 5 min). It now never enters that result. Test written first (red), break W11 (red).

## Gates

See the implementation record's 5.3 section and `build-5.3/PROGRESS.md` "Chunk E2 status" for the final numbers (root `check`, Console server `tsc` and both `vitest` commands on PG 17 with `STEWARD_TEST_PG_LOG`, web `vue-tsc` and unit, the e2e specs touched since E1).

## Deviations (all in the plan's implementation record and PROGRESS.md, D1–D24 plus E1/E2)

- D13: a test on a 410-disabled webhook answers `409 WEBHOOK_DISABLED` (server wins over contract §18.6; note added there).
- D17: ghost Cancel in the budget dialogs, as sketch A's other 16 dialogs (b1 drew secondary).
- D20: System copy is data-backed (sender "off on this instance", key-missing sender "off — the secret key is not set").
- D21: "Last budget check" on System's key health only, as the mockup.
- D22/D24: the denied span keeps the existing deny callout; a state/spend line needs the SDK guard to put them in its decision (possible SDK follow-up).
- D23: banners follow the current `state`, not the alert rows (owner ruling; notes in §18.8 and plan §8b).
- E2: the switcher list cap went from 280 px to 200 px.

## Upgrade and rollback

0.2.0 → 0.3.0 runs migration `0006` after the automatic pre-migration dump. Add `STEWARD_CONSOLE_SECRET_KEY` first to have webhooks (without it they are off and the page says so). Apps need the Steward SDK 0.11.0 with `budget: true` to be stopped at the hard limit. Rollback needs the `pre-migration.0005-0006.*` dump (`docs/console.md#upgrade`).

## After merge

Tag `console-v0.3.0` on the merge commit once `console-image` is green on `main` (`docs/console.md` "Releasing"); Linux G5 baselines from CI's first run.
