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
- (see git log; this file is updated per commit)
