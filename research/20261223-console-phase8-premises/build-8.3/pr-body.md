# Console 0.6.0 web: the Evals pages (sketch E1) and eval runs on the released screens (stage 8.3)

Plan: `plans/20261223T132243Z-butler-console-v1-phase-8-plan.md` §4 row 8.3, §11.1, §13b, §17, §18. Built on
`console/8.2-server-evals` (merged in) and the picked sketch `console/8.0-eval-sketches` (E1 "trend first", extras E2
"Test this gate" and E8 "Last eval per version"). The sketch is the spec: every state it draws is built; the
"sketch shows | built | why" table is in `research/20261223-console-phase8-premises/build-8.3/PROGRESS.md`.

## What changes

- **Evals** in the project nav: suites, a suite (gate card, pass-rate trend as plain SVG with a text table and a daily
  mode past 500 runs, by agent version, runs), a run (verdict banner, stored reasons, baseline, cases failing first,
  "newly failing", Open run → the case's trace, "run not stored"), a case's history. Members read; admins edit gates
  and delete suites.
- **Gate dialog** (admins): every field the sketch draws, **Test this gate** (the server's own verdict function, read
  only), Clear gate, `412` with the other admin's rule (the next save replaces it), `GATE_INVALID` on the field.
- **Delete suite** (admins): preview counts, type-to-confirm, `If-Match` on the preview's ETag.
- **Released screens:** Runs and Errors hide eval runs by default (**Include eval runs**, "312 eval runs hidden",
  "1,000+", "including 312 eval runs", `includeEval=1` in the address, kept across Load more and live updates; an
  empty state for a project with only eval runs); keys **Scope** (column + create dialog); System **Eval data purge**
  (idle / running / waiting with jobs off / retrying with the code); the project delete preview's eval line; audit
  words for `eval_gate_changed`, `eval_suite_deleted`, `migrated_down`; **Last eval** on the agent page's versions and
  a version page.
- **Server (merged from 8.2, owner rulings during 8.3):** `evalRuns { count, capped, included }` on runs and errors
  (G5); the reason texts in the design's wording, byte-identical in the `/v1` answer, the stored run, Test this gate
  and `steward-eval`'s lines (G7; the 8.1 contract fixture changed first).

## Decisions and deviations

- **Concurrency:** the web always sends `If-Match` with the ETag it loaded — for a first gate the "no gate" ETag (the
  suite exists: its first run created it; RFC 9110) — and never `*` in either header. Found by the e2e on the real
  server (`If-None-Match: *` → 412 for an existing suite); the client path is removed; the server keeps
  `If-None-Match: *` for API users. Screen contract §20 updated.
- **No toggle on the agent version stats** (owner ruling G6; plan §11.1 S9 named them): the sketch draws none. The stats
  keep excluding eval runs; the version page's "Runs of this agent" link is where the toggle lives; the server keeps
  `includeEval` on the version routes for API users.

## Fixes

- **Released 0.5.0 code:** `console/web/src/pages/RunsPage.vue` began with stray text before `<script setup>` (since
  the 7.3 stage). The Vue compiler drops top-level text, so the rendered page and the bundle were never affected; it
  is removed.
- **Released 0.5.0 code:** a running run's elapsed time widened the runs table's Duration column by 8 px once the run
  passed 10 minutes ("1m 05s" → "21m 04s"), so the table's room for Linux fonts at 1280 px fell to 55 px (the longer
  0.6.0 e2e run showed it). The elapsed time keeps one width in the runs rows, and the agent cell gives 12 px back.
- **Test this gate** (8.2 code, found by a flaky test): the judged run's time went through a JS Date (milliseconds), so
  a baseline received in the same millisecond vanished; the comparison is in SQL by the run's id now (red-first test,
  break BG10).

## Deliberate breaks

10/10 red by a named test (`research/20261223-console-phase8-premises/build-8.3/{mutations,break-results}.json`):
plan §13b's five (gate buttons for members, trend ordered by id, "run not stored" clickable, failing-first reversed,
audit label missing) and five more: If-Match sends `*`, the eval-run text ignores its state, the keys table with Scope
overflows at 1280 (Playwright fit check), the toggle lost on Older, "just now" leaking into the shared formatter.

## Tests

On the final tree (Node 24.24 server / 24.20 web, one Playwright worker):

- **Full e2e: 1,590 passed, 0 failed, 105 skipped, 0 did not run (25.4 min).** The skips are conditional (the vision
  pairs run only with `VISION=1`; G5 skips a screen without a baseline for the platform) and the same set as before
  8.3. New: `evals.spec` (the real `steward-eval` bin: post, add a gate, fail, trend, run page, Test this gate, case
  history, the Runs toggle), every E1 state in G4 (axe, 1600/1280/760/375, both themes) and G5, fit checks for the
  agent, version, project, errors and eval tables at 1280.
- **Web:** 53 files / 449 unit tests; `vue-tsc` clean; build clean.
- **Server:** `tsc` clean; 109 files / 1,174 tests + content-scheduler 4/4 = 1,178 (`CI=true`, PG-log leg).
- **Root (SDK):** `tsc` clean; 78 files / 862 passed, 1 skipped with `STEWARD_TEST_PG` set (without it the storage
  contract's 5 Postgres tests skip too: 857 / 6); the 1 is the live-provider eval (`STEWARD_PROVIDER_BASE_URL`).
- **Fold:** each commit that left its own tests red was folded into the commit that broke it (merges included); every
  rewritten commit's vue-tsc, unit files and touched e2e specs re-run green (`build-8.3/PROGRESS.md`).

Darwin G5 baselines are minted on the maintainer's Mac for the new and changed screens only; Linux baselines are minted
on CI (never by hand).
