# Budget deny box (FOLLOW-UPS: "Blocked model call: the budget box from the sketch is not built")

Branch `console/budget-deny-box`, cut from `main` f38daab (Console 0.7.0 / Steward 0.15.0); rebased on `main` a284337
(PR #70) before chunk 2. Releases: **Steward 0.16.0** and **Console 0.8.0** (owner ruling).

## Spec (sources read)

- FOLLOW-UPS.md entry; phase-5 plan rows D22 / D24 (`plans/20261221T152000Z-butler-console-v1-phase-5-plan.md`, implementation
  record table) and stage 5.3's `PROGRESS.md` (D22: span keeps the phase-3 deny callout; D24: needs `state` + spend in the
  guard's decision).
- Sketch (variant b1, state `b-stopped`): `sketches/console/src/budgets.js` `B.spanDetail` puts, first in the span
  detail body, a `callout callout-danger bu-deny` (`role="status"`, error icon 16):
  - title: `Denied by <span class="mono">steward.budget</span>`
  - line (`p.mono.small`): `decision deny · code BUDGET_EXCEEDED · state hard · spent $60.02 of $60.00 hard`
    (money through `C.usd`).
  - CSS `.bu-deny { margin-bottom: var(--sp-5) }`, `.bu-deny p { overflow-wrap: anywhere }`.
- Screen contract §18.9: "Denied model span (span status `denied`): the span detail opens with \"Denied by
  `steward.budget`\" / `decision deny · code BUDGET_EXCEEDED · state hard · spent $60.02 of $60.00 hard`, from the span's
  `attrs.decisions` (plan §6.1)."

## Chunk plan

### Chunk 1 (this chunk)
- [x] 1. Install (`pnpm@10.34.10 install --frozen-lockfile`), read sources, write this plan.
- [x] 2. SDK test-first: `Decision` deny + `DecisionNote` gain an optional `budget` field (`BudgetDenyNote`: `state`,
      `spentUsd`, `softUsd`, `hardUsd`, `periodEnd`); `intercept()` keeps it only on a kept `BUDGET_EXCEEDED` deny and
      only when well-formed; the `steward.budget` guard fills it from its last known block. Types exported from
      `src/index.ts`. Contract fixture (`denied.*`) regenerated with `STEWARD_UPDATE_FIXTURES=1` in the same commit.
      Docs: `docs/telemetry.md` (deny codes), `docs/console.md` (guard section).
- [x] 3. Server: prove the note reaches the trace read unchanged (ingest keeps unknown fields in `spans.attrs`); add a
      server test pinning it (ingest → `GET` trace → `attrs.decisions[0].budget`). Code change only if the test shows
      one is needed. Whole server suite against Postgres (`bb_` DBs) on Node 24.24.
- [x] 4. Commit each passing step; PROGRESS updated. Whole server suite green (below).

### Chunk 2
- [x] 5. Rebase on `origin/main` a284337; `tsc` + the 5 SDK files again (90 passed).
- [x] 6. Sketch check before building (Q1 condition): full-page shot of `variant-a.html?v5=b1&state=b-stopped` on the
      featured run's trace with its last model call open. Exact strings drawn, from the DOM: title
      `Denied by <span class="mono">steward.budget</span>`, line `decision deny · code BUDGET_EXCEEDED · state hard ·
      spent $60.02 of $60.00 hard`; `role="status"`, danger tone, error icon 16; ONE callout in the details. The sketch
      draws no place for the deny reason text.
- [x] 7. Web test-first: `budgetDenyBox()` in `src/budget.ts` (pure) + the box in `SpanDetail.vue` + `.bu-deny` CSS.
      Unit tests red first (3 failed), then green; `typecheck` and `g1.sh origin/main` clean.
- [x] 8. Parity (numbers per width/theme, vision pair), G5 baselines for the new state (darwin).
- [x] 9. Versions (stage precedent), docs, CHANGELOG `[Unreleased]`, FOLLOW-UPS entry removed.
- [x] 10. Break round: 15 mutations, 15 red (one after adding a test; table below).
- [x] 11. Full suites (chunk 3): SDK, server, web unit, Playwright g6 ×3 and the affected specs — all green, below.
- [x] 12. PR body `pr-body.md`.

## Decisions

- **E1 Field shape.** `DecisionNote.budget?: BudgetDenyNote` = `{ state: 'hard'; spentUsd; softUsd | null; hardUsd | null;
  periodEnd }` (types in `src/telemetry/events.ts`, exported from the index). `state` is typed `'hard'` only: the guard
  denies only at `hard`, and a note claiming `ok`/`soft` on a deny would contradict itself. No `periodStart`,
  `allSpentUsd` or `checkedAt`: the brief lists state, spend, soft/hard limits and period end, and the sketch draws state,
  spend and hard only (open question Q2 for `checkedAt`).
- **E2 Validation in the generic seam, not only in the guard.** `intercept()` copies `budget` to the note only when the
  kept code is `BUDGET_EXCEEDED` and `budgetDenyNote()` accepts it (finite USD ≥ 0 via the released `isCostUsd`, limits a
  number or null, `periodEnd` a string ≤ 64 chars that `Date.parse` reads). It copies only the five fields, so an
  interceptor can't push free text (a key, content) onto the span through this field; a malformed note is dropped and
  the deny stands (never turned into an allow or a different code). Why: events carry no content (telemetry contract),
  and the Console stores unknown fields as sent.
- **E3 `budgetDenyNote()` lives in `events.ts`** (erasable, no imports) and is exported from the index and the
  `./telemetry/events` subpath (subpath test: same object, plain-node load), so the server could reuse it later. Today
  the server needs nothing (E4).
- **E4 No server code change, no migration.** Ingest schemas are Zod `looseObject`s and `write.ts` stores every
  non-envelope field in `spans.attrs` as JSON; the trace read serves `attrs` (`z.record(z.string(), z.unknown())`). The
  new test in `read-trace.test.ts` pins ingest → trace read for the fixture's budget-denied span. Consequence: every
  released Console (0.3.0+) already stores the note; only the web needs an upgrade to draw it. No server break entry
  (no server code); chunk 2's break round mutates the SDK seam and the web.
- **E5 Fixture.** `test/contracts/record.ts` gives the recorded `steward.budget` deny a note (`spentUsd 60.018204`,
  soft 40, hard 60, `periodEnd 2026-02-01`, matching the sketch's numbers and the fixture's Jan-2026 clock).
  `denied.jsonl` changes one line (no new run, no new event), so `denied.summary.json` and the read tests' counts are
  unchanged.
- **E6 Version wording.** Docs and comments say "SDK 0.16.0" (the proposed SDK release: every additive SDK feature so
  far was a minor, 0.11.0 → 0.15.0). If the owner picks another number, grep `0.16.0` in `src/`, `docs/`, `test/`.
- **E7 Postgres.** The scratch cluster (port 55432) was already running when this chunk started, started ~3 min earlier
  by another job with its own `steward_test_*` databases in use. The server harness creates and drops its own
  `steward_test_<run>_*` databases; this chunk created no `bb_` databases by hand. The cluster is left running because
  the other job uses it (stopping it would break that job); the parent should stop it once both jobs are done.

- **E8 Box placement and replacement (Q1, owner ruling).** The box replaces the released denied callout on the denied
  model span only, and only when the span's FIRST deny note is a `BUDGET_EXCEEDED` deny with a drawable `budget`
  (`state` `hard`, `spentUsd` and `hardUsd` finite ≥ 0). Everything else keeps today's callout, pinned by a test
  (no note, a malformed note, another code, a tool span). The sketch's box on every model span in `b-stopped` is a
  drawing shortcut (`budgets.js:163` checks only `kind === 'model'`): not built.
- **E9 Code and reason in the box.** The code `BUDGET_EXCEEDED` is in the box, as drawn (`code …`, from the note). The
  reason text is not: the sketch draws no place for it. Dropped line, listed in the PR body: "Denied by steward.budget:
  the project's monthly hard budget is reached: spent X USD of the Y USD hard limit for the period A – B". What it
  adds over the box is the period (start and end); the Budgets page shows the period. Owner ruling: kept dropped (not drawn).
- **E10 Not drawn, not built.** The soft limit and the period end (sent by the SDK, not drawn in the box). Freshness of
  the numbers (when the guard last heard the Console): not drawn, not added (Q2, owner ruling: no).
- **E11 Sketch shortcuts outside the box.** In the sketch the open span keeps status `ok`, its served model, tokens,
  cost and "Final answer: yes". A real denied call never ran: the build shows status Denied, Served by `—`, no token or
  cost rows (the G5 screen stubs the span as SDK 0.16.0 sends it). Not a build change: the released details rules.
- **E12 Versions follow the stage precedent.** Stage 9.1 (`09e9c4c`) bumped `package.json` + `STEWARD_VERSION` in its
  stage PR; stage 9.4 (`7b707a5`) bumped the server and web `package.json`, the default image tag in `compose.yml`
  and `.env.example` with their deploy tests, and the install docs. Done the same here (0.16.0 / 0.8.0), plus a
  "From 0.7.0 to 0.8.0" upgrade note (no migration). The `[0.8.0]` release heading is left to the release PR, as PR #70
  did for `[0.7.0]`.
- **E13 Postgres (chunk 2).** The owner's other job had finished; this chunk used the scratch cluster alone. The e2e
  global setup creates and drops its own `steward_e2e_<ts>` database; none was created by hand.

## Open questions

- Q3 (closed, owner ruling): keep the reason line dropped; recorded in the PR body under deviations as "not drawn".

## Parity (sketch `v5=b1&state=b-stopped` vs built `bu-trace-stopped`, the box's computed numbers)

`vision/bb-measure.json`, from `e2e/budget-deny-vision.spec.ts` (VISION=1). Same on both sides in every pair:

| pair | box w×h | inset l,t | padding | margin-bottom | border | radius | background | icon | first in body | callouts | overflow |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 1600 light | 346×96 | 16,16 | 12px 16px | 12px | 1px #fca5a5 | 4px | #fef2f2 | 16×16 #b91c1c mt 2px | yes | 1 | no |
| 1280 light | 386×80 | 16,16 | 12px 16px | 12px | 1px #fca5a5 | 4px | #fef2f2 | 16×16 #b91c1c mt 2px | yes | 1 | no |
| 1280 dark | 386×80 | 16,16 | 12px 16px | 12px | 1px #b91c1c | 4px | #450a0a | 16×16 #fca5a5 mt 2px | yes | 1 | no |
| 760 light | 386×80 | 16,16 | 12px 16px | 12px | 1px #fca5a5 | 4px | #fef2f2 | 16×16 #b91c1c mt 2px | yes | 1 | no |
| 375 light | 341×96 | 16,16 | 12px 16px | 12px | 1px #fca5a5 | 4px | #fef2f2 | 16×16 #b91c1c mt 2px | yes | 1 | no |
| 375 dark | 341×96 | 16,16 | 12px 16px | 12px | 1px #b91c1c | 4px | #450a0a | 16×16 #fca5a5 mt 2px | yes | 1 | no |

Title and line text identical in all six (`Denied by steward.budget` / `decision deny · code BUDGET_EXCEEDED · state hard
· spent $60.02 of $60.00 hard`); fonts identical (system-ui 14px 700 title, ui-monospace 12px 700 hook, ui-monospace
12px 400 line) except line height 20px/16px built vs 20.006px/15.996px sketch (the token's px vs the sketch's ratio;
sub-pixel). Vision (same literal-inventory question on both 1280 light shots): one red callout, same two-line wrap of
the line; the only differences are E11's rows below the box. The sketch-side vision read misreads "$60.02" as "$0.02";
the DOM reads $60.02.

## Break round (`breaks.py` in scratch; list saved before running, restore in `finally` + hash check)

| # | mutation | covering tests | result |
|---|---|---|---|
| 1 | SDK `intercept()`: `budget` kept under any code | telemetry-deny-code | red |
| 2 | SDK `budgetDenyNote()`: every field copied | telemetry-deny-code | red |
| 3 | SDK: any `state` accepted | telemetry-deny-code | red |
| 4 | SDK: no `periodEnd` 64-character cap | telemetry-deny-code | GREEN → test added (a parseable 91-char date), then red |
| 5 | SDK: limits not checked as USD | telemetry-deny-code | red |
| 6 | SDK guard: no `budget` on its deny | console-budget | red |
| 7 | SDK guard: the hard limit sent as the spend | console-budget | red |
| 8 | web: box on any span kind | budget.test | red |
| 9 | web: box without a hard limit | budget.test, monitoring | red |
| 10 | web: raw numbers, not `usd()` | budget.test, monitoring | red |
| 11 | web: the last deny note instead of the first | budget.test | red |
| 12 | web: any deny code | budget.test | red |
| 13 | web: both callouts drawn | monitoring | red |
| 14 | web: warning tone | monitoring | red |
| 15 | web CSS: `.bu-deny` margin removed | unit green (CSS); G5 `bu-trace-stopped-375-light` red (3 % of pixels) | red |

15 of 15 red. `git status` clean after the round (apart from the added test, committed).

## Commits

After the rebase on a284337:
- `425e2b9` feat(sdk): the budget guard's deny note carries the budget it decided on
- `2d3b165` test(console): a budget-denied span serves the SDK's deny note with its budget
- `0b7f674` docs(research): chunk 1 progress
- `6d603b0` feat(console-web): the budget box on a denied model span
- `788252b` test(console-web): G5 baselines and sketch pairs
- `ba0d277` chore: Steward 0.16.0 and Console 0.8.0 — versions, default image tag, docs
- `c7f4806` test(sdk): a parseable periodEnd over the 64-character cap is dropped
- (this commit) docs: CHANGELOG, FOLLOW-UPS, PROGRESS, PR body

## Tests run

- Red first: `telemetry-deny-code` + `console-budget` → 5 failed / 26 passed (Node 24.12).
- Green (Node 24.12, `--maxWorkers=2`): `telemetry-deny-code`, `console-budget`, `subpath-pricing`, `contracts-events`,
  `conversation-budget` → 5 files, 90 passed. `tsc --noEmit` clean.
- Fixture: `STEWARD_UPDATE_FIXTURES=1 vitest run test/contracts-events.test.ts` → `denied.jsonl` one line changed.
- Server (Node 24.24, PG 17 scratch cluster): `tsc --noEmit` clean; `read-trace`, `read-errors`, `read-runs`,
  `a6-fixtures` → 4 files, 34 passed.
- Whole Console server suite (Node 24.24, `STEWARD_TEST_PG` on the scratch cluster, `--maxWorkers=2`, the package's
  two-leg `test` split): 144 files / 1,384 tests passed, then `content-scheduler` alone 1 file / 4 passed; 0 skipped
  (no `SKIPPED` describe names in either log). The PG-log leak leg printed its usual local note (no
  `STEWARD_TEST_PG_LOG`).

- Chunk 2: rebase re-check (Node 24.12) `tsc` clean, 5 SDK files 90 passed. Web unit red first 3 failed / 25 passed, then
  `budget.test` + `monitoring.test` 28 passed (Node 24.24); `typecheck` clean; `g1.sh origin/main` 0 hit lines.
  Playwright (one worker, `--no-deps`): G5 `bu-trace-stopped` ×4 minted, 4 passed; vision pairs 6 passed. After the
  break-round test: `telemetry-deny-code` 13 passed.
- SDK `pnpm check` equivalent (Node 24.12, `--maxWorkers=2`): `tsc --noEmit` clean; vitest 81 files, 955 passed, 6
  skipped (whether `main` skips the same 6 is not checked yet).

## Chunk 3: full suites (no fixes needed)

- **bin files:** `bin/steward-prices.ts` and `console/server/bin/steward-console.ts` showed as modified after each
  `pnpm install` (0 lines changed, `git diff --stat` 0: a mode change, pnpm marks bin targets executable). Both were
  `git checkout`-ed each time and never committed; the index keeps `100644`.
- **SDK** (Node 24.12, `--maxWorkers=2`): `tsc` clean; 81 files, 961 tests. With `STEWARD_TEST_PG` set: 960 passed, 1
  skipped. Without it (chunk 2): 955 passed, 6 skipped.
- **Skip comparison with `main` a284337** (a detached scratch worktree): same skipped names on both, with and without
  `STEWARD_TEST_PG`. The 6 without PG are the 5 `storage-contract` Postgres-leg tests ("SKIPPED — set STEWARD_TEST_PG")
  and the live-provider eval (`STEWARD_PROVIDER_BASE_URL` unset); with PG only the live-provider eval skips. Totals
  961 (branch) vs 954 (main): the branch's 7 new SDK tests (5 deny-code, 2 guard).
- **Server** (Node 24.24, restarted scratch cluster): `tsc` clean; 144 files, 1,386 passed (1,384 in chunk 1 + main's
  2 new tests from PR #70), then `content-scheduler` 4 passed; nothing skipped.
- **Web unit** (Node 24.24): 58 files, 502 passed. `typecheck` and `g1.sh` clean (chunk 2; no web code changed since).
- **Playwright** (fresh `vite build`, one worker): `--project=g6` (the whole G5 set + G6) three back-to-back runs, 316
  passed each (4.6 / 4.5 / 4.5 min). Affected specs with `--no-deps`: trace, monitor, fit, csp 43 passed; a11y on the
  new screens (`-g bu-trace-stopped`, every width × theme) 12 passed; budget (live project) 5 passed.
- **CI still has to produce** the Linux G5 baselines for `bu-trace-stopped-{1280-light,1280-dark,375-light}` and
  `bu-trace-stopped-old-1280-light`: CI's first run skips them with the capture attached; review and commit them.
