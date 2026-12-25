# Budget deny box (FOLLOW-UPS: "Blocked model call: the budget box from the sketch is not built")

Branch `console/budget-deny-box`, cut from `main` f38daab (Console 0.7.0 / Steward 0.15.0).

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

### Chunk 2 (later, same child)
- Web: span detail draws the box 1:1 when the deny note has a well-formed `budget`; today's text otherwise (older SDKs).
  Unit tests; `typecheck`; `g1.sh`.
- Parity vs sketch state `b-stopped` (numbers per width/theme + a vision pair); G5 baselines for the new state.
- Break round (mutation list saved here first), CHANGELOG `[Unreleased]` for SDK + Console, remove the FOLLOW-UPS
  entry, PR body `research/20261225-budget-deny-box/pr-body.md`, full suites (SDK `pnpm check` 24.12; server 24.24 +
  PG; web unit + typecheck + g1; Playwright g6 + affected specs). Release-number proposal with precedent.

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

## Open questions

- Q1 (chunk 2, sketch reading — first look done): `budgets.js:160-165` inserts the `bu-deny` box at the top of the
  detail body for ANY model span while state is `b-stopped` (a sketch shortcut: only the denied span should get it), and
  the base `blocks.js:175` callout draws only when the span has `error_code`; the sketch's featured-run model spans have
  none, so the drawn state shows ONE box. In the build the denied span carries `BUDGET_EXCEEDED`, so the phase-3 warning
  callout would draw too. Plan for chunk 2: when the note has a well-formed `budget`, the `bu-deny` box replaces the
  generic denied callout (the box already says `code BUDGET_EXCEEDED`); otherwise today's callout. Confirm with a
  `fullPage` shot of `variant-a.html?state=b-stopped&v5=b1` on the run's trace with the model span open, and record
  the "only the denied span" rule as a sketch shortcut.
- Q2 `checkedAt` (when the guard last heard the Console) would let the box say how fresh the numbers are; the sketch
  doesn't draw it, so not added. Owner's call if wanted later.

## Commits

- `082395e` feat(sdk): the budget guard's deny note carries the budget it decided on
- `c7f1868` test(console): a budget-denied span serves the SDK's deny note with its budget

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

## Chunk 2 starts here

First unchecked work: the web box (see "Chunk 2" above and Q1). Re-check `git status` and this file first.
