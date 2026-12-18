# Review — Steward Console phase 3 stage plan (self-review, r1 → r2)

- Plan: `plans/20261216T045901Z-butler-console-v1-phase-3-plan.md`
- Kind: automatic self-review by the plan's author, by a fresh read of the whole file against the code (`25f55c9`), the toolchain (`b7d555c`), the probe outputs (`research/20261218-console-phase3-premises/out/`) and the sketch files (`sketches/console/` on `console/2-sketches`). Not an independent review; the owner's read is still required.
- Date: 2026-12-18.

## Method
1. Every number in the plan and the evidence README re-read from the probe output files (not from memory).
2. Every `file:line` citation opened.
3. Every sketch line citation opened.
4. Every tool or command the plan tells a stage to run checked to exist with that name (`impeccable detect`, the G1 script's arguments, `@storybook/addon-vitest` peers).
5. Consistency: done-when items ↔ tests ↔ deliberate breaks; routes ↔ A7 table; dependencies ↔ §14.

## Findings and fixes

| # | Severity | Finding | Fix (r2) |
|---|---|---|---|
| 1 | high | Several probe numbers in the plan and the evidence README did not match the output files (for example usage 30 d "6.36 / 7.02" where the file says 6.55 / 20.41; 90 d "33.15" vs 32.98; sessions usage 1.08 vs 1.09; running now 0.29 vs 0.25; trace usage 0.36 vs 0.37) | Evidence README table rebuilt row by row from `read-queries.baseline.md` and `read-queries.with-0004.md`, with query ids; plan §2, §9.5 and §13 corrected; "≤ 37 ms" → "≤ 35 ms" (highest p95 34.92) and "≤ 11 ms" → "≤ 12 ms" (delete preview 11.84) |
| 2 | medium | "61 TS2379 errors" — the file holds 59 TS2379 + 2 TS2769 in the copied components (+1 in the probe's own page) | wording fixed in plan and README |
| 3 | medium | A hijacked SSE reply sends none of the headers set before the hijack, so the session-touch `Set-Cookie` (`src/app.ts:142`) and `x-request-id` would be lost on the live route | P9: copy them into `writeHead` |
| 4 | medium | P18 had `theme.css` hold the light/dark literal values, so the G1 literal scan (one token-file argument) would flag it | `theme.mjs` writes only `var()` references to the export; the G1 command uses the script's real arguments (`<app-root> <token-file relative to it>`), the script is copied into `console/web/scripts/` (it is not in the repo today) and CI installs ripgrep |
| 5 | medium | "Running now (N)" had no total when more than 50 runs are open | `runningTotal` added to the runs response |
| 6 | low | New problem codes need the `ProblemCode` union (`problem.ts:11`) | named in §9.3 files |
| 7 | low | Wrong citations: `write.ts:59-79`/`:73` (real 58-68/66), `events.ts:31` (32), `blocks.js:55` for the search (63), the session drawer order (`blocks.js:222`), the "vs previous 30 d" label (`core.js:63`, not `blocks.js`), a field name `a.retryOf` the sketch does not use | corrected |
| 8 | low | §2 said a spawned child's parent is the tool span; the SDK default for a child started outside a tool is the parent run span (`hooks.ts:211`) | both shapes stated; P2's subtree rule already handles both |
| 9 | low | Done-when asked the web build to pass on Node 24.12.0 while the package declares `engines >=24.16` | dropped; the web package is outside the root SDK check (root `vitest`/`tsc` include only `src`, `test`, `demo`) |
| 10 | low | `impeccable` CLI asks to send telemetry | G4 runs `impeccable telemetry off` first |
| 11 | low | Stage 3.3 had no docs item | §11.6 added |
| 12 | low | "the probe built both indexes with no measurable pause" was not measured | replaced by a timing recorded in `test/migrate-0004.test.ts` and the PR body |
| 13 | low | A unit test asserting "no Seq Scan" on the runs query would be flaky (a small test database is seq-scanned whatever the SQL) | removed; A2 is the guard for P3 |

Checked and found correct: the SSE mutation results (8 / 1 / 1 failures; `no-flush-headers` all pass; `no-no-transform` zstd and no event), the CSP results (`csp.strict.txt` 0 violations; reka `Select` = one `style-src-elem` inline violation), cursor precision (0 of 200,000; ms cursor skips `b`), sheet A's lowest text contrast 4.84 light / 6.89 dark, the sketch drill numbers (15 / 11 / 9 rows; 0 of 1,816 overflow), 40 `orphaned-tokens` warnings, `@storybook/addon-vitest@11.0.7` peers (`vitest ^4 || ^5`), `DB_UNAVAILABLE` already exists, the A2 targets match the design's A2 row, the smoke test ports (18080/18443), all `src/app.ts` line citations.

## Open (not fixable by the author)
- The owner's answers to plan §17 (D1–D5) and the dependency OK (§14).
- Unverified until built: the GHCR publish, attestation and verify (no push from planning); Storybook 11 was not installed (peer ranges only); every A2 number is laptop-only until the owner's server run.
