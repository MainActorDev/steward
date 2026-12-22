# Stage 5.3 build progress (web budget)

Resume point for builder chunks. Branch `console/5.3-web-budget`. Started 2026-12-22.

## Chunk plan
- A (done): API client + types for the budget routes; nav "Budgets" (feature-detected); ProjectBudget page + BudgetBar (meter, period line, alerts this period, limits form); route; unit tests; sketch-vs-built table.
- B: webhook block (none / set / disabled 410 / secret key not set), Add/Change URL dialog, SecretOnceDialog, rotate + remove confirms, Send test webhook (extra yes), DeliveryLog with Load more. Server: add `delivery` to `GET /api/projects/:id/budget` alerts (D3).
- C: project banners (soft with "Dismiss for this month" per browser, hard), System page rows + banners, key-health "Last budget check" column; make the optional 5.2 schema fields required.
- D: e2e/Playwright (journeys §18 1–6, CSP 0, secret only in dialog), a11y, G5 baselines, sketch comparison shots + table completion.
- E: break round. F: docs (runbook rotate key, webhooks), CHANGELOG, implementation record, PR body.

## Chunk A status
- [x] install
- [x] client + types (`fetchBudget`, `patchBudget`, `keys.budget`; `BudgetResponse` etc. hand-written in `api/types.ts` from `webhooks/routes.ts` + `budget/spend.ts`: the server exports no schema for them)
- [x] nav + route (`/p/:projectId/budgets`, name `budgets`)
- [x] page + BudgetBar
- [x] tests (vue-tsc 0 errors; web vitest 20 files / 185 tests green)

## Chunk B status
- [x] B1 server: alerts[].delivery (+ webhook GET `secretKey`), schemas, test, mutations.json S1–S3
- [x] B2 web: webhook block, URL dialog, SecretOnceDialog, rotate/remove confirms, Send test, DeliveryLog
- [x] B3 tests (`webhook.test.ts`) + table rows 6–10 + web break entries W1–W4 (not run; chunk E)

## Chunk C status
- [x] C1 server: System `webhooks.unknownKeyWebhooks`, `webhooks.deliveries24h`, banners `WEBHOOK_FAILING` / `WEBHOOK_DISABLED`; 5.2 optional fields required (`webhooks`, `budgetQuery`, `lastBudgetCheckAt`); D17 ruling; S4–S5
- [x] C2 web System rows + banners, key-health "Last budget check"
- [x] C3 project banners (soft + dismiss, hard)
- [x] C4 run page / peek gap (row 11): peek callout + trace banner; span detail already showed the deny (D22)
- break entries W5–W7 (not run; chunk E)

## Decisions / deviations
- D1 Feature detection: the shell runs the current project's budget query (the same key the page uses); Budgets shows once it answers, or fails with anything but the server catch-all `404 NOT_FOUND "no route …"` (a Console without the routes). Hidden while unknown. The web has no version endpoint, so the route itself is the probe. Chunk C's banners can read the same query.
- D2 Plan 13b says `BudgetBar.vue` is plain SVG; the sketch draws spans with inline widths. The build draws an SVG (track, fill, ticks with a 2 px surface halo as a wider rect behind each tick) with the sketch's geometry (12 px bar, ticks 4 px above/below, scale 1.25 × the highest limit). Legend keys stay HTML spans as in the sketch.
- D3 Alerts "Webhook" column: contract §18.2 lists `alerts[].delivery`, but the 5.2 server sends `{ threshold, limitUsd, spentUsd, crossedAt }` only. The web type has `delivery?: DeliveryStatus | null`: a pill when present, "no webhook" when null, "—" when absent. Chunk B adds it server-side (latest `webhook_deliveries` row by `project_id, alert_period, threshold`), then the "—" branch can go.
- D4 Only a soft limit set: the sketch's `aria-valuemax` is the hard limit (null then); the build uses the soft limit and says "of the $X soft limit" in `aria-valuetext`.
- D5 "Month just started" (contract row 4): shown when spend is 0, calls are 0 and the period started less than 24 h ago (the sketch has only a mock state).
- D6 Limits form: a non-numeric entry gets "Limits are greater than $0." (the contract has only the two lines); `$` and thousands commas are accepted. Enter submits the form (the sketch's button is `type=button` in a mock form).
- D7 A server `400 BUDGET_INVALID` shows on the soft field (its detail is fixed text); any other failure shows the shared `FormAlert` with `status CODE`, fields kept.
- D8 `testMount.mountApp` gained a `pattern` option so a page can read route params in a unit test.
- D9 (B1, closes D3) `GET /api/projects/:id/budget` alerts carry `delivery: { status, attempt, httpStatus, errorClass } | null` (the newest `webhook_deliveries` row for project + period + threshold, `budget.test` excluded); the web type is required now, the "—" branch is gone.
- D10 (B1) `GET /api/projects/:id/webhook` also answers `secretKey: 'set' | 'missing'`: the "secret key not set" state needs it, and only `/api/system` said so before. Never the key or its id.
- D11 (B1) `BudgetResponse`, `WebhookResponse`, `DeliveriesResponse` are zod schemas in the server's `read/schemas.ts` (the web imports their types; `webhook-api.test.ts` parses the answers), replacing chunk A's hand-written web types.
- D12 (B2) A refused URL shows the contract line plus "Reason: <class>" from the problem's `detail` (5.2 deviation 12); an unknown class reads `unknown`, so a detail can never put an address on screen.
- D13 (B2) Send test on a webhook disabled by 410: contract §18.6 says the test is sent, but the 5.2 server answers `409 WEBHOOK_DISABLED`. The server wins: the button stays (as drawn) and the toast says no test was sent and to use Change URL. Other answers: 202 toast "Test webhook queued (budget.test); see Deliveries" + log re-read; 429 "One test per 10 seconds per project. Try again in N s." (`Retry-After`); 409 `SECRET_KEY_MISSING`; 404.
- D14 (B2) `409 WEBHOOK_KEY_UNKNOWN` on Rotate shows a form alert in the confirm dialog: "This webhook was saved under a secret key this Console no longer has." / "Use Change URL and save the URL again; a new signing secret is shown once." (the contract has no copy for it).
- D15 (B2) "Load more" shows only while the server returns a `next` cursor (the sketch draws it under any non-empty log); a later page's failure shows a problem block under the table.
- D16 (B2) "Last delivery" with no delivery yet reads "—" (the sketch always has one). The 410 time is the webhook's `updatedAt` (the disable writes it; there is no separate `disabledAt`).
- D17 (B2, revised in C per the owner's ruling) Sketch A draws Cancel as `btn-ghost` in all 16 of its other dialogs (admin.js, content.js); only budgets.js draws `btn-secondary` (3 dialogs). B1 is the outlier, so every budget dialog keeps the app's ghost Cancel (the URL dialog was switched from secondary to ghost). No `ConfirmDialog` change. The secret box reuses the in-house `.secret` with the sketch's 6 px gap (`.bu-secret`).
- D18 (B2) The URL field is cleared after a save and the URL lives only in the dialog's input; members never mount the dialogs (`v-if="isAdmin"`), so no secret or URL path can reach their DOM.
- D19 (C1) System server additions: `webhooks.unknownKeyWebhooks` (webhooks under a key id this instance lacks; 0 without a key), `webhooks.deliveries24h { delivered, failed, failedProjects }` (by `coalesce(finished_at, created_at)`; failed includes refused), banners `WEBHOOK_FAILING` (an enabled webhook's newest 3 finished deliveries all `failed`) and `WEBHOOK_DISABLED` (disabled with reason `gone`), detail `{ projects }`. `budgetQuery` is always sent (zeros without metrics).
- D20 (C2) System copy where the sketch's sample can't be backed by data: the failing banner body is "Alerts are still recorded on the project's budget." (the sketch's "Its receiver timed out 3 times in a row" names a cause the banner does not carry); Pending's sub line is "waiting to send" or "N under an unknown key id" (the sketch's "next attempt within 5 min" is not computed); sender `off` reads "jobs off on this instance — no webhooks are sent from here" (the server knows only its own instance, the sketch says "every instance"); `no_key` reads "off — the secret key is not set". The section is last on the page, as the sketch appends it.
- D21 (C2) "Last budget check" is built only on System's "Ingest health per key", where the sketch and contract §18.10 draw it; the project page's keys list is not drawn with it, so it is not built there (the brief asked for both; the mockup wins).
- D22 (C4) Row 11: the run peek gains the danger callout "Stopped by the project's hard budget" / `BUDGET_EXCEEDED · steward.budget denied the next model call` (after the details, before the content box, as the sketch places it) and the trace gains the banner with "See the budget". The denied model span already shows a callout with the code and "Denied by steward.budget: <reason>" (phase 3); the sketch's extra "Denied by steward.budget" box with state and spend is not built: the span carries the guard's reason text, not structured state/spend fields.
- D23 (C3, revised in D per the owner's ruling) The project banner sits at the top of `main` on every `/p/:projectId/…` page (as the sketch's shell), fed by the shell's budget query (D1); it renders only once that query is for the page's project. It follows the answer's CURRENT `state`: `hard` → the hard banner (never dismissible), `soft` → the soft banner (dismissible per period), anything else → none; alert rows only supply text. Raised hard limit → soft banner; lowered limit → its banner at once. Tests written red first (2 red), then the fix; break W8. Notes added to screen-contract §18.8 and plan §8b.
- D24 (D, follow-up) The denied span's state/spend line (D22) needs the SDK guard to put `state` and `spentUsd` in its decision note; a possible SDK follow-up, not 5.3.

## Sketch shows | built | why
| Row | Sketch shows (B1, budgets.js / budgets.css) | Built | Why / note |
|---|---|---|---|
| 1 | Nav "Budgets" under Control, default + active; no dot (declined) | `nav.ts` entry enabled with `feature: 'budgets'`, `matches: ['budgets']` (→ `aria-current`); no dot | hidden while the API has no budget routes (plan 13b break), D1 |
| 2 | Header "Budgets" + sub "Month-to-date spend from priced model calls · UTC month"; member note for members | same (`PageHeader`, `MemberNote`) | — |
| 2 | Limits (admin): two USD fields (`input-suffix` USD), hints, "Save limits", help line | same; inputs take the `.field input` rule (`border-control`) | D6 |
| 2 | Validation soft > hard on the soft field; ≤ 0 | same copy, `aria-invalid` + `aria-describedby` to the message | client check before PATCH; server 400 mapped too (D7) |
| 2 | Saved: "✓ Saved" status line | same, `role=status`; goes on the next edit | — |
| 2 | Member: read-only values ("not set" or amount), no inputs or buttons | same (`kvs`) | — |
| 2 | No limits: one-line explanation | in the meter card, as the sketch | — |
| 3 | Meter: "Spent this month" (large), state pill, bar + ticks, legend Spent · Soft · Hard, limits, period, unpriced callout | `BudgetBar.vue` | SVG bar (D2) |
| 3 | No budget: spend + "No budget set" pill, no bar or legend | same | — |
| 3 | Under soft / over soft (warn) / over hard (danger, full bar, "calls stopped" line) | same; the light soft fill takes `status-warning-text` (the sketch's contrast fix) | — |
| 3 | Unpriced share: info callout "N of M calls this month have no price and are not counted." | same, `role=status` | — |
| 3 | Loading: 3-line skeleton in the meter box; error: problem block | same; the blocks under the meter are hidden in both | — |
| 4 | Period line "December 2026 (UTC) · resets 1 Jan 2027, 00:00 UTC (07:00 your time)" | same; the local time from the browser's zone | — |
| 4 | Month just started: "… · the month just started: spend is back to $0.00" | same | rule in D5 |
| 5 | Alerts this period: empty line; table newest first (Threshold pill · Limit · Spend at crossing · Crossed · Webhook) | same (the server answers oldest first; sorted in the web); Webhook = the alert's delivery pill, or "no webhook" | D9 |
| 6 | Webhook none: admin line + "Add webhook"; member "No webhook." | same (`WebhookSettings.vue`) | — |
| 6 | Webhook set: Receiver `https://<host>/…` + Enabled, Last delivery pill + time, Signing; actions Change URL · Rotate secret · Send test webhook · Remove | same, admin only | D16 |
| 6 | Disabled by 410: danger callout with the time, admin "Use Change URL …" line; Disabled pill | same | D16 |
| 6 | Secret key not set: warning callout, admin hint naming STEWARD_CONSOLE_SECRET_KEY + disabled "Add webhook"; member line; Deliveries hidden | same | needs `secretKey` (D10) |
| 7 | Add / Change URL dialog: Receiver URL, hint; refused inline (WEBHOOK_URL_REFUSED); saving ("Saving…", disabled, aria-busy) | same | reason class shown (D12) |
| 8 | Secret once: warning, `whsec_…` with Copy secret, "I copied it"; after close the secret is gone | `SecretOnceDialog.vue`; value cleared from state on close; never stored or in the URL | — |
| 9 | Rotate signing secret? confirm (Cancel · Rotate secret, danger) → new secret once | same; `409 WEBHOOK_KEY_UNKNOWN` asks to save the URL again | D14, D17 |
| — | Remove webhook? confirm | same | — |
| — | Send test webhook (owner extra) → toast | same; 429/409 in plain English | D13: contract §18.6 ("the test is sent" on a 410-disabled webhook) is superseded by the server's `409 WEBHOOK_DISABLED`; note added to screen-contract §18.6 |
| 7–9 | Dialog Cancel `btn-secondary` (budgets.js only) | ghost Cancel, as sketch A's 16 other dialogs | D17 |
| 10 | Deliveries · kept 30 days: Time · Threshold (Soft/Hard/Test) · Attempt n/3 · Status (+ "next in …") · HTTP · Error · Message id; empty "No deliveries yet."; Load more | `DeliveryLog.vue`; never host or path | D15 |
| 11 | Run peek: "Stopped by the project's hard budget" callout; trace banner + "See the budget"; denied span "Denied by steward.budget" box | peek callout + trace banner built; span: the existing deny callout | D22 |
| 12 | Project banners: soft (warning, "Open Budgets", "Dismiss for this month"), hard (danger, admin "Change limits", never dismissible) on every project page | `ProjectBudgetBanner.vue` in the shell; dismissal in `localStorage` per project and period | D23 |
| 13 | System "Budgets and webhooks": Secret key, Webhook sender, Budget query; Delivered / Failed (links) / Pending; failing and 410 banners | built from `/api/system` (server additions D19) | D20 |
| 13 | Key health "Last budget check" (extra) | last column of System's key health; "never" when null | D21 |
| 13 | System key-missing: "Webhook sender: running" | "off — the secret key is not set" (`sender: 'no_key'`) | data-backed: the server's sender is off without a key; owner accepted in E2's vision pass (same class as D20) |
| — | Project switcher (sketch A shell): list of all projects | list capped at about 6 rows (200 px) and scrolls | E2: with many projects the 280 px list let the popover cover the Admin nav (axe target-size in a full e2e run) |

**Vision pass (owner, E1/E2):** full-height pairs in `build-5.3/vision/` (14). No defects: the meter, alerts, limits, webhook block, delivery log, 410 callout, secret dialog, edit error, banners and System section match 1:1; the only text difference (System key-missing sender) is data-backed and accepted.

Not yet done for these rows: the vision comparison against `shots/a5-b1-budget-*` (chunk D, needs the built app served by a Console).

## Chunk D status
- [x] D23 fixed per the owner's ruling (tests red first: 2), commit `fix(console): project budget banners follow the current budget state …`
- [x] `e2e/budget.spec.ts`: journeys §18 1–6 on the built app (5 tests, `nightly-evals`), secret DOM lifecycle, URL path never shown, members 403 on PATCH/PUT/DELETE/rotate/test. The logins-on e2e Console has `STEWARD_CONSOLE_SECRET_KEY` (jobs off: nothing is sent; delivery outcomes written by SQL as the sender would). Webhook save uses `https://example.com/…` (public DNS needed at save time; the address guard refuses loopback receivers, so no local receiver).
- [x] G5: 14 new darwin baselines (budget-normal 1280 light/dark + 375, budget-member, b-none, b-key-missing, b-410 light/dark, runs-b-soft-banner, runs-b-hard-banner light/dark, system-b-410) + system-1280 light/dark re-minted (the new "Budgets and webhooks" section, secret key set). Whole G5 set 3 back-to-back runs: 63/63, 63/63, 63/63. Linux `system-1280-*` baselines deleted so CI re-captures them; the new screens skip-with-attachment on Linux until CI's first run.
- [x] G4 (axe + contrast + control borders, the existing a11y sweep) on the 9 new screens: 84/84.
- [x] Vision pairs: `build-5.3/vision/<sketch shot name>.sketch.png` + `.built.png`, 16 pairs (all `a5-b1-*` budget/banner/system shots except edit-error, reveal, peek/trace stopped and the system key/jobs states, which need interaction or seeded runs: listed below). The parent runs the vision pass.
- Nav hidden on a server without the budget routes: not cheap in this setup (both e2e Consoles run the current server); covered by unit tests (`budget.test.ts` feature check, `nav.test.ts`).
- Stubbed G5/G6 screens: the budget, webhook and deliveries answers for `support-bot` are `page.route` stubs shaped like budgets.js's sample data, so captures match the sketch's states and never depend on the clock or other specs' writes.
- Full e2e suite, first run: cut by the 590 s command cap before the end, 7 failures. 5 were budget.spec's writes leaking into other specs (a second WEBHOOK_DISABLED banner, nightly-evals lists): budget.spec now runs in the `live` project, after everything else (playwright.config.ts). 2 were stale header expectations from chunk C's "Last budget check" column (system.spec, project-content.spec): fixed; those 3 specs pass 22/22. **Not done: a complete full-suite run** (needs > 10 min: run it in the background with a readiness check in chunk E).

### Vision pairs (sketch | built)
| Pair | Contract row |
|---|---|
| a5-b1-budget-normal-{1600,1280,760,375}-{light,dark} | 2, 3, 4, 5, 6, 10, 12 (soft banner on Budgets) |
| a5-b1-budget-member-1280-light | 2 (member), 6 (member) |
| a5-b1-budget-b-none-1280-light | 2 (no limits), 3 (no budget) |
| a5-b1-budget-b-hard-1280-light | 3 (over hard), 5 (soft + hard), 10 (retrying) |
| a5-b1-budget-b-410-1280-light | 6 (disabled by 410), 10 (refused) |
| a5-b1-budget-b-key-missing-1280-light | 6 (secret key not set) |
| a5-b1-runs-b-soft-banner-1280-light / runs-b-hard-banner | 12 |
| a5-b1-system-b-410-1280-light | 13 |
| not paired yet: budget-b-edit-error, budget-b-reveal, peek-b-stopped, trace-b-stopped, system-b-key-missing / key-unknown / jobs-off / system-fail | 2, 8, 11, 13: e2e and unit tests cover them; shots next round |

*Superseded in E1:* the owner's vision pass found these pairs viewport-only (800 px) and b-410 compared different states; see "Chunk E1 status" for the full-page pairs that replace them.

## Chunk E1 status
- [x] Break round: `build-5.3/run-breaks.py` (resumable: `.inflight.json` restore on start, sha256 check after every restore, results appended per entry to `break-results.json`; vitest in the entry's package). Entries S1–S5, W1–W8 plus W9 "nav shows Budgets while the API answers 404" (unit level: the feature check treats a 404 as present) and W10 (the nav entry without its feature gate). §13b's six named breaks map to W1, W2+W3, W7, W5, W4, W9+W10. **15/15 red**, none green.
- [x] Vision pairs re-shot full height on both sides, in the same state: `e2e/vision.spec.ts` (runs only with `VISION=1`; skipped otherwise) opens the sketch's `variant-a.html` in the state and the built app with the stubs, grows the viewport to the content's full height (document or the tallest scroller) and shoots `fullPage`. Stubs changed to match the sketch: b-410 is soft spend (was hard), key-missing has no deliveries, System numbers from budgets.js (7 delivered, p99 4 ms, 0 of 16 in flight). The G5 baselines that use those stubs were re-minted.
- Stub deviations kept on purpose: System b-410 shows "Failed (24 h) 1" where the sketch draws 0 (the server counts a 410 refusal as failed, 5.3 C1); the deliveries' error class reads `http_5xx` where the sketch writes `http_status` (the server's class names).
- Not paired: peek-b-stopped / trace-b-stopped (the run views read the seeded runs, so a stubbed BUDGET_EXCEEDED run needs run, trace and content stubs; unit tests in `budgetBanners.test.ts` cover the callout), system-b-key-unknown and system-b-system-fail (not asked; easy to add to PAIRS).
- [x] Pairs written (14, full height, `<pair>.sketch.png` + `<pair>.built.png` in `build-5.3/vision/`): budget-normal-1280-light, budget-normal-1280-dark, budget-member-1280-light, budget-b-410-1280-light, budget-b-key-missing-1280-light, budget-b-none-1280-light, budget-b-hard-1280-light, budget-b-reveal-1280-light, budget-b-edit-error-1280-light, runs-b-soft-banner-1280-light, runs-b-hard-banner-1280-light, system-b-410-1280-light, system-b-key-missing-1280-light, system-b-jobs-off-1280-light. Heights match within ~120 px per pair (both full content).
- [x] G5: budget-b-410 light/dark, budget-b-key-missing, system-b-410 re-minted for the sketch-matched stubs; whole G5 set 63/63 on runs 1 and 3 and the commit gate; run 2 never reached the tests (global setup's rules self-test answered `RULE_TOO_SLOW` under load: an existing setup flake, not G5).
- [x] Full e2e suite, one complete background run (CI config, `live` last): **1016 passed, 3 failed, 10 did not run** (the `live` project, skipped because its dependency failed), 16.4 min. The 3 reds: G4 runs-b-hard-banner 375 light (Playwright artifact error "file data stream has unexpected number of bytes" at `ctx.close()`, no assertion failed) and G4 switcher-open 375 light/dark (axe target-size on the Admin "Users" link under the open switcher popover; the popover lists every project, and earlier specs add projects, so it grows over the link). Re-run: those 4 G4 tests pass alone (4/4); the `live` project alone (live + budget specs) 10/10. **Open:** switcher-open's G4 is order-dependent on the project count; not caused by 5.3 code but worth a fix in E2 (cap the popover's height or seed-independent capture).

## Chunk E2 status
- [x] Switcher fix (app): the list cap 280 px → 200 px (about 6 rows, scrolls). `e2e/switcher.spec.ts` stubs 34 projects: list scrolls, popover ends above the Admin "Users" link, ArrowDown reaches the last project in view, axe clean, at 375 and 1280: red first (popover bottom 477 > Users 410), then 2/2. G4 switcher-open 4/4 and the whole G5 set 63/63 afterwards with no baseline change (no switcher capture in G5), so nothing re-minted. Commit `fix(console): cap the project switcher's list …`.
- [x] Release 0.3.0: both Console packages, `compose.yml` default image and comments, `.env.example`, `deploy.test.ts` and `workflows.test.ts` pins; CHANGELOG single `[0.3.0] — Steward Console 0.3.0: budgets and alerts` section (level 3 under `[Unreleased]`, as the Console sections in this file; server half folded in) with upgrade notes and the `docs/console.md#upgrade` link; docs web half, install/image-tag lines at 0.3.0, runbook "Webhook check" at the Budgets page (rotate key and webhook rows already from 5.2).
- [x] Implementation record (plan, "Stage 5.3") and `build-5.3/pr-body.md`.
- [x] Final gates (outputs in the session's scratch logs):
  - root `CI=true npx pnpm@10.34.10 check` (Node 24.12): exit 0, 70 files, 597 passed, 6 skipped;
  - Console server `tsc --noEmit` clean; `vitest run --exclude test/content-scheduler.test.ts` 83 files, **838 passed**; `vitest run test/content-scheduler.test.ts` **4 passed** (Node 24.20, PG 17, `STEWARD_TEST_PG_LOG` set);
  - web `vue-tsc --noEmit` clean, `tsc -p tsconfig.node.json` clean, unit 22 files **209 passed**;
  - e2e touched since E1: `switcher.spec.ts` 2/2, G4 switcher-open 4/4, G5 63/63;
  - added lines since `main` grepped for local paths and employer names: 0 hits.
