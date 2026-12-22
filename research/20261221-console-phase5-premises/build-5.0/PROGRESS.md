# Stage 5.0 progress (budgets sketch round)

## Steps
- [x] 1. Read phase-4 method + plan §11/§11.1/§8b/§6.3/§7/§10
- [x] 2. src/budgets.js + budgets.css (B1, B2, states, extras), build
- [x] 3. tools/drill-budgets.mjs + results; tools/compare-budgets.mjs + shots
- [x] 4. Vision check (hard-limit sheet: no clipping beyond the fold)
- [x] 5. README 'Phase 5 budgets round'
- [ ] Left: axe/contrast pass on the new bar; screen-contract §18 waits for the pick; 1600 px shots

## Decisions
- Layout question: Budgets page under Control (B1) vs section on project admin page (B2).
- Run-stopped state reuses the featured run (state b-stopped) rather than adding a run to data.js.

## Commits
- sketch(console): phase 5 budgets round, variants B1 and B2
- sketch(console): budgets drill and compare sheets
- docs(console): README phase 5 section

## Round 2 (owner vision fixes)
- [x] F1 currency: C.usd (sketch A's cost formatter) on meter, alerts, banner, deny line; 6 decimals stay wire-only (title attr)
- [x] F2 meter: markers on the bar + legend row (Spent · Soft · Hard); the axis labels are gone
- [x] F3 over-hard: scale = 1.25 × highest limit (hard marker at 80 %); spend > hard draws a full danger bar
- [x] F4 tables: already in sketch A's .table-wrap (overflow-x auto); added console/web's v-scroll-focus (tabindex=0 only when it scrolls) + focus ring
- [x] F5 axe (56 runs) + meter contrast; light soft fill → warning-text step (2.91 → 4.41), tick halo (dark 1.96 → 3.89); heading order fixed; 1600 shots
- [x] F6 re-shot (48 shots, 9 sheets incl. 1600), vision re-check of normal-1280, hard-1280, normal-375: no clipping/overlap; 375 tables scroll in .table-wrap (tabindex=0); README numbers updated

## Round 3 (webhook section)
- [x] Test delivery rows only with the "Send test" extra on, labelled Test
- [x] 410 state: banner, card and log row share one moment (38 min ago, absolute UTC on hover)
- [x] 410 recovery wording points at Change URL (card and System banner)
- [x] Drill re-run: 432 sweeps, 0 failures; page heights now 1,086 (B1) / 2,802 (B2) at 1280
