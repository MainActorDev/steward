# Stage 9.0 (reach sketch round) — progress

Branch `console/9.0-reach-sketches` (fast-forwarded to the approved-plan commit 5b98898 before any work). Spec: plan §11, §11.1.

## Steps
- [x] Chunk A-1: shared hooks (core.js `v9`/`x9` mock keys; variant-a.js `B.pageOverride` hook + Admin nav "Model prices"; admin.js G8 later box removed; build.mjs adds reach.css/js).
- [x] Chunk A-2: `src/reach.js` + `src/reach.css`, both variants (v9=a|b) for S1–S9, extras X1–X5 behind `x9=` (default off). Smoke: `tools/smoke-reach.mjs` (28 legs, 1280 light, both variants, 0 page errors).
- [ ] Chunk A-3: first compare sheets for the key states (S1 receiving, S2 dialog, S5 populated + import preview) — NOT done in chunk A (time); first job of chunk B.
- [ ] Chunk B: trimmed drill (key states × 4 widths × 2 themes; other states 1280 light; 375 for S1, S3, one dialog) as a background process with SHOTS_ONLY/WIDTHS filters; compare tool with ONLY filter; lower-section shots (System OTLP + purge, budget card); dialog checks at 1280×800 (sticky footer, labels ≤ 2 lines, alerts between header and footer); table cell-overlap check (prices, keys with Scope, runs with OTLP tag); meters at 375 + 3:1 non-text contrast for rc-fill-otlp / rc-mk; vision literal-inventory pass; owner-facing summary.

## Decisions
- Variant A "own places": OTLP block is its own project-page section; prices are an Admin page (`#/admin/prices`); OTLP tag in the Agent cell; trace info callout; System own "OpenTelemetry ingest" section; budget card = two meters (all vs soft, stoppable vs hard).
- Variant B "folded in": "Connect an app" tabs (Steward SDK | OpenTelemetry); prices = Usage page tab (`#/p/<pid>/usage?tab=prices`, nav item hidden); OTLP tag in the Status cell; trace header pill + muted line; System OTLP numbers inside the Ingest section (details for per-project); budget card = one stacked meter with two markers + two-line legend.
- Sample data only ADDS: 3 OTLP runs spliced into support-bot's runs list (display-time, D.runs untouched), the OTLP trace swaps D.spans only while its run is open, audit/errors rows added at display time, 2 serve key rows on support-bot.

## Sample-data stand-ins (plan text vs drawn)
- Unpriced model "gpt-x" → `llama-3.3-70b-instruct` (a self-hosted model that plausibly has no price).
- Audit "Set the price of gpt-x: in 2.50 → 3.00" → gpt-4o in $2.50 → $3.00 (the prices table shows gpt-4o at $3.00).
- OQ6 numbers (soft $50 / hard $100, Steward $40, OTLP $70) → phase-5's support-bot limits soft $40 / hard $60 and Steward spend $41.28 (kept), OTLP $27.40 → all $68.68 (passes hard on all spend, still no stop). Hard state: Steward $60.12. OTLP-only: $52.10 drawn as a state of support-bot.
- "project is being deleted" and the purge queue use `nightly-evals` (an existing project) as the deleted one.
- Content note: support-bot drawn with content on (normal); `r-otlp-content-off` shows the off line.

## Commits
- fd0579d docs(sketches): reach (G8) variants A and B with extras X1-X5 behind toggles (9.0)
- 0034805 docs(sketches): reach round progress record after chunk A (9.0)
- fbcef31 docs(sketches): reach round inert without ?v9, X5 real data, drill and compare tools, vision fixes (9.0)
- (next) docs(sketches): reach compare sheets, index and live links (9.0)

## Checked so far (chunk A)
- smoke-reach: 28 legs (14 states x 2 variants, 1280 light), 0 page errors, every expected string present.
- Vision literal inventory of S1 at 1280 light, A and B: all strings as written, no overlap. Found: A's key line renders "ingest ." (space before the period: the mono span is followed by ". "), fix in chunk B.

## Chunk B (done; owner rulings: fast-forward and stand-ins accepted; "Model prices" only while v9=a; no ?v9 = earlier phases unchanged; X5 real data)
- Inert without ?v9: MOCK_KEYS v9 = '' (off); every reach wrapper, the strip controls, the Screen/State entries (a native select is as wide as its longest option), the nav item and the G8 later-box removal check `ON()`. admin.js and variant-b.html restored to 5b98898. Proof: `BASELINE=1 tools/drill-reach.mjs` + `tools/pixel-diff.py <dir> <pre-phase-9 dir>`: project, runs, system at 1280 light = 0 differing pixels against the same shots from 5b98898's variant-a.html. Against the committed phase-8 PNGs, project and runs differ only in the strip (the phase-8 pick relabel "E1 trend first (pick)", made after those shots) and the runs page's live "updated" line; system = 0.
- Drill (tools/drill-reach.mjs): full sweep 228 legs, 220 passed, 8 failed → 6 fixed (OTLP endpoint nowrap overflowed .rc-kvs at 375) and re-run on project+budgets: 82 legs, 0 failed. 2 left: runs at 375 document overflow 87 px (A) / 97 px (B) — earlier-phase defect: the same page with no ?v9 overflows 87 px (phase-7 Version column); B's status-cell tag adds 10 px. Results: drill-reach-results.json (full), drill-reach-rerun-results.json.
- Vision defects and fixes: (1) "OTLP endpoint and serve keys · Later · G8" box still drawn — content.js owns laterProjectBits; reach.js now wraps it (drill check `g8` added; red on the old build: 12 legs). (2) Import dialog showed native "No file chosen" beside "Chosen: …json" → a chosen-file row with size and "Choose another file". (3) "ingest ." → "ingest: Create key". (4) "Rejected today" reasons ellipsised at 375 → wrap. (5) All-spend fill status-warning-solid 2.91:1 on the light track → dataviz-cat-2 (4.73 light / 8.91 dark).
- Contrast (new fills, from DESIGN.md): otlp fill cat-4 vs track 4.91 / 7.63, vs card 5.38 / 5.54; stop fill accent 4.72 / 7.93; all fill cat-2 4.73 / 8.91; span bar cat-6 4.76 / 6.96; tag border-control 4.76 / 3.75. cat-4 vs accent (B's adjacent segments) 1.04: separated by a 2 px card-colour gap. Markers are text-primary and stand 5 px above and below the track (16.3 / 18.4 against the track; inside a dark fill they are under 3:1, as phase 5's ticks).
- Sheets: shots/reach/*.png (114) + README-sheets.md (index + live links); raw shots in shots/reach/raw (228 + 3 baseline).
- Recommendation confirmed: A.

## Fixes from the parent's vision pass
- S4 (A): with the detail drawer open (fixed, right, 420 px, below 1440 px) the "Sent with OpenTelemetry" callout ran under it. Sketch A has no keep-clear rule for that drawer (it covers the header action, the abandoned/running callouts and the stats of every run alike); at >= 1440 px the detail is an inline column beside the content. The OTLP note now reflows to the drawer's left while it is open (`.a-content:has(.a-trace.has-detail) .rc-note` margin-right = drawer width - gutter + gap), scoped to the phase-9 note so earlier screens keep their pixels; B's header line gets the same treatment (`.rc-hnote`, role=note). Drill check `underDrawer` (callout / role=note text boxes vs the open drawer's box) with new legs at 1600/1280/760: red on the old build (6 of 8 legs, a at 1280 and 760), green after.
- S1 copy: "OpenTelemetry apps get no live “running now” view, no hard budget stop, no approvals and no agent versions."
- S5 import: limit 32 MB (9.1 ruling), sample file 6.6 MB, too-big state 41.2 MB, too-many "max 30,000" (file lists 34,120). No other 8 MB / 10,000-models text in the sketch.
- Keys table at 1280: phase 9 caused it. The 5b98898 build already scrolls 6 px (1020 > 1014) with Revoke fully in view (right 1257 < 1264); the serve row's label "serve callers (staging)" widened Label 141 → 167 px and pushed Revoke to 1283. Labels shortened to "serve (staging)" / "serve (old)" / "serve (production)" (stand-in change): widths now equal the 5b98898 build.
- Also found: the OTLP trace header said Duration 18.4 s (the featured run's hard-coded value) while the root span and the runs list say 6.18 s; now 6.18 s.
- Re-run: SCREENS=project,trace,trace-unpriced,trace-exc,prices → 198 legs, 0 failed (drill-reach-rerun-results.json); after the duration fix trace screens again → 22 legs, 0 failed. Sheets re-made for those screens (+4 new: trace drawer at 1600 and 760).

## Known, not fixed (earlier-phase screens, unchanged by rule)
- Runs table scrolls sideways at 1280 (1199 > 1014 px) with or without ?v9; B adds 10 px.
- X5's column lands at the far right of the System key table, which already scrolls at 1280; visible after scrolling.

## Left
- Owner pick → README pick record + screen-contract addendum (not started, as asked).

## Chunk B plan (kept for the record)
1. Fix the "ingest ." spacing; add a drill (tools/drill-reach.mjs, SHOTS_ONLY/WIDTHS filters) and a compare tool (tools/compare-reach.mjs, ONLY filter) on the phase-8 pattern; run in the background with `timeout`.
2. Compare sheets: key states (S1 receiving, S2 key dialog + serve secret, S5 populated + import preview) at 1600/1280/760/375 x light/dark; every other state 1280 light; 375 for S1, S3 and one dialog; lower sections scrolled into view (System OTLP row, purge queue, budget card).
3. Dialog checks at 1280x800 (price add/edit/err, import preview, serve secret): footer reachable, sticky footer, labels <= 2 lines at >= 760, alerts between header and footer.
4. Table overlap checks (prices, keys with Scope + serve rows, runs with the OTLP tag) at every width; meters at 375; 3:1 for rc-fill-otlp vs track and vs rc-fill-stop (2 px gap drawn), rc-mk vs track.
5. Vision pass on every sheet; owner-facing summary (variants, recommendation, X1-X5 yes/no, stand-ins, sheet paths).

## Pick (owner, 2026-12-24)
- A, own places; extras: X3 yes, X1/X2/X4/X5 no. README "Phase 9 reach round" records the pick and the accepted stand-ins; screen-contract.md §21 is the 9.4 contract with server facts from the 9.2/9.3 branches and its gaps list (§21.11). Variant B stays behind ?v9=b, unchanged.
