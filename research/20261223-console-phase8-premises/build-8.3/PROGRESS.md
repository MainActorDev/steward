# Stage 8.3 — Console web: Evals (owner pick E1) + released-screen changes + release 0.6.0

Branch `console/8.3-web-evals` (8.2 server + 8.0 sketch merged at ee45052). Commit per step, never push.
Spec: `sketches/console/screen-contract.md` §20 (E1 only), `sketches/console/src/evals.js` + `evals.css`
(`v8=e1`, `x8=test,lastverdict`), shots `sketches/console/shots/evals-e1-*.png`; plan phase 8 r4 §4 row 8.3, §11.1,
§13b, §17, §18. Extras IN: E2 (Test this gate), E8 (Last eval per version). OUT: E1, E3–E7, E9.

Rules carried into every chunk: the web always sends the real ETag (`If-Match: "<etag>"`), only the first gate sends
`If-None-Match: *`; never invent a field; vitest `--maxWorkers=2`; Playwright `--workers=1`, only touched specs until
chunk F/G; `timeout N` on every blocking command; Postgres 55432 with `b83_` databases, stopped at the end of a chunk;
grep for local paths / employer names before each commit; `git checkout` chmod'd `bin/*.ts`.

## Chunk plan (~25 min each)

- [x] **A** — this plan; shared eval response schemas in `console/server/src/read/schemas.ts` (zod, the server's
  read tests parse every eval answer with them, so the web imports types and never hand-writes copies); API client
  (`headers` option for `If-Match` / `If-None-Match`), query keys + fetchers + write calls; `evals.ts` pure helpers
  (gate summary §20.4, pass-rate / score formatting, verdict pill mapping, short run id, ref shortening, nav
  feature check); routes (4) + nav entry (Evals, feature-detected) + project-switch landing; **suites list**
  (`ProjectEvals.vue`: populated, empty + CI snippet + Copy command, loading, error, member note, deleted callout
  + toast) with unit tests.
- [x] **B** — **suite page** `EvalSuitePage.vue` E1 order: header (+ Delete suite admin, member note) → gate card
  (summary, set-by line, Edit gate / Add a gate, cannot-resolve warning) → `TrendChart.vue` (plain SVG, verdict
  shapes, dashed min line, HTML axis labels, legend, range segmented control `?range=`, version select `?ver=`,
  "Show as table" `?tbl=1` text table, one-run note, daily band mode) → By agent version table (score columns, no
  agent note) → Runs table (keyset Load more, "25 of 46", alias pill, baseline link); loading / error / 404
  SUITE_NOT_FOUND states; unit tests.
- [ ] **C** — **run page** `EvalRunPage.vue`: header (UTC title, SHA · ref · agent link · duration), verdict banner
  (fail / pass / no gate; reasons; score means; baseline line incl. none / no rule), Cases (All / Failing segmented
  `?failing=1`, Load more "50 of 200 cases", case cells incl. newly failing pill, detail deleted, Open run / run in
  another project / run not stored / no trace); 404 EVAL_RUN_NOT_FOUND; **case history** page (strip role=img +
  legend, table, one-run subtitle, emoji / slash id via `?id=`); unit tests.
- [ ] **D** — **gate dialog** `GateDialog.vue` (wide, sticky footer; edit / first gate; pass rate, score rules, baseline
  fieldset, radio; saving; field errors 400 GATE_INVALID mapped to fields; 412 GATE_CHANGED incl. first-gate race,
  next save sends their ETag; cannot resolve; clear confirmation + cleared; E2 Test this gate result callout);
  **suite delete** dialog (preview, type-to-confirm, `If-Match` = preview's gateEtag, 412, deleted → list callout +
  toast); unit tests.
- [ ] **E** — released screens: Runs list / Errors / agent version stats "Include eval runs" chip + hidden count
  (`?eval=1`, capped "1,000+"), only-eval-runs empty state; key dialog Scope radio + keys table Scope column; System
  "Eval data purge" row (idle / running / jobs off / lastError); project delete preview eval line; audit labels
  `eval_gate_changed`, `eval_suite_deleted`, `migrated_down`; E8 "Last eval" column on the agent Versions tab +
  version facts row; unit tests + existing e2e header expectations.
- [ ] **F** — e2e `evals.spec.ts` (post through the real SDK `steward-eval post`, gate fail, set a gate, trend, open a
  case's run; member view; 412 race; delete), fixtures/screens stubs in the §20.10 sample story, fit checks at 1280
  for every new dense table, dialog footer / label / alert-block checks, G5 darwin baselines for new + changed
  screens only (list which), vision check against every `shots/evals-e1-*.png`.
- [ ] **G** — deliberate-break round (plan §13b list + new ones, mutation list saved first), docs/console.md (Evals and
  CI gates UI, 0.6.0 upgrade note: backups off → manual dump first, rollback via `migrate --down-to 0008` order,
  CI runbook line), CHANGELOG `[Unreleased]` entry FIRST, version 0.6.0 server + web, implementation record
  (deviations, bugs caught, breaks), PR body (copy to research/…/build-8.3/), full gates (vue-tsc, vitest web +
  server, full e2e in background).

## Decisions

- A1: the eval answers had no response schemas (routes-api.ts / gates.ts return plain objects). Per the "close
  shortcuts at the source" rule the web does not hand-write copies: chunk A adds zod schemas for every eval answer
  to `read/schemas.ts` (shared response schemas are the one server file the UI stage edits) and makes the server
  read and gate tests parse the answers with them (evals-reads: every 200 by path; evals-gates: PUT 200/201/400/412,
  gate test, delete preview, delete 412 and 200). 26/26 green on PG 17, Node 24.24.
- A2: `api()` gains a `headers` option; `gateHeaders()` builds `If-Match: "<etag>"` from the ETag the page read, or
  `If-None-Match: *` for a first gate only (unit-tested). Never `If-Match: *`.
- A3: Evals nav = feature-detected like Budgets: shown when `GET …/evals` answers or fails for a reason other than the
  catch-all `404 no route …` (a 0.5.x server); on an evals page it shows while unknown. The shell reads the same
  query key as the list.
- A4: suites list follows the sketch's two subtitles: populated "Suites posted by CI with `steward-eval post`, last run
  first"; empty / loading / error "Test-case suites run by CI, and the gates that pass or fail them" (evals.js:113).
- A5 (addition for a case the sketch doesn't draw): a suite created by its first gate has no run yet → Last verdict,
  Pass rate and Last run read muted "—" (sketch A's empty-cell grammar).
- A6: a failed refetch over a loaded list keeps the rows (RunsPage pattern); the sketch draws no busy callout for evals,
  so none is added.
- A7: the docs link points at `docs/console.md#evals-and-ci-gates`; chunk G must create that heading ("Evals and CI
  gates", the sketch's link text) — today the doc has "Evals and gates (SDK 0.14.0)".
- A8 (trend axis): the sketch hard-codes the y floor per suite (0.8, triage 0.9). Build rule: the lowest value drawn
  (points, daily minimums, the gate minimum) floored to a 10 % step, at most 80 % → support-replies reads 100/90/80 %
  as drawn; triage (min ≈ 0.89) reads 100/90/80 % instead of the sketch's 100/95/90 % (sample-data axis; record in the
  sketch-vs-built table).
- A9: the range switch uses the web's `.seg` (UsagePage) — the sketch's `sk-seg` is the same control.
- A10: the trend's default range is 30 days, as the sketch (evals.js `range()` falls back to 30; the contract's x label
  reads "30 days ago"); the web always sends `range`, so the server's own 90-day default never applies.
- A8 RULED (owner): the y axis reproduces the sketch's axes on its data — 5 % steps when the drawn span from 100 % is
  ≤ 20 points, else 10 %; floor = lowest drawn value (points, daily minimums, gate minimum) rounded down to the step,
  at least one step under 100 %. Pinned: support-replies (lowest 0.84) → 100/90/80; triage-routing (lowest 0.903,
  from the sketch's own generator) → 100/95/90. refund-policy / retrieval-kb read 100/97.5/95 and 100/95/90 where the
  sketch shows its 80 % default (record in the sketch-vs-built table).
- A11: suite page — the agent is `versions[0].agentId` (the newest run's version group); a deep link with `?ver=` reads
  the suite twice (agent unknown on the first read); the version select lists every version of that agent (the sketch
  slices 6 — no trimming); the cannot-resolve warning uses the suite-page text of evals.js:157 ("The gate cannot
  resolve its baseline" …), the dialog keeps §20.5's text (chunk D).
- A12: the trend's "Show as table" pages `GET …/runs?range&agent&version&limit=20` with "Load more" (owner ruling G4:
  "pages through it"); its first-page error reuses the drawn title "Couldn't load this suite".
- A13: run page crumbs keep 6 characters each side (`C.mid(run.id, 6)`); the Trace cell "run not stored" is a muted
  span with the sketch's `title`, never a link; a missing `traceProject` (unreadable) reads "run not stored".
- A14: `rel()` never says "just now"; the gate-saved state ("Set just now by Ana Lima") is chunk D's to settle
  against the sketch's core `rel`.

## Sketch elements no server answer feeds — RULED and built on the 8.2 branch

G1+G2 (`baselineReceivedAt` on run rows, `baseline.receivedAt` on the run answer), G3 (`aliasVersion`), G4 (runs list
`range` / `agent` + `version` / `limit` 1–100, `total` per filter, filters in the cursor hash). 8.2 commits: 291338a
(cherry-pick of 86d2915: schemas + tests parse answers), bc2cbf5 (feat, tests red first), c485451 (docs: record, PR
body, breaks). Breaks BG1–BG6 all red by a named test (`build-8.2/break-results.json`). Merged into 8.3 at e26f941
(server tree identical to 8.2's).

## Commits (8.3)

- 86d2915 feat(console-server): response schemas for every eval answer (also on 8.2 as 291338a)
- ccd5ea9 feat(console-web): eval API client, Evals nav entry and the suites list with every state
- a98586e feat(console-web): the eval trend chart
- fc0a3ad docs: stage 8.3 chunk plan and chunk A progress
- e26f941 merge console/8.2-server-evals (G1–G4)
- cb4aeb1 feat(console-web): the trend's y axis reproduces the sketch's axes; its text table pages the filtered runs
- 84282d3 feat(console-web): the eval suite page, every state
- 77f15e9 feat(console-web): the trend table's first-page error
- ecab7d6 feat(console-web): run-page parts (title time, verdict banner, baseline line, Trace cell)
- d383fc4 feat(console-web): the eval run page, every state
- 4d9bfb5 feat(console-web): the eval case history page
- 4f27329 fix(console-web): eval run crumbs keep 6 characters each side

## Rulings, round 3 (owner) and what was built

- A8 FINAL: round labels only, the axis spans ≥ 10 points: floor = lowest drawn value rounded down to the step (5 when
  the span ≤ 20 points, else 10), capped at 90, one step lower when the middle label would not be whole (85 → 80).
  Pinned in `evalTrend.test.ts`: support-replies 100/90/80, triage-routing 100/95/90 (as drawn); refund-policy and
  retrieval-kb 100/95/90 — **sketch shortcuts** (the sketch hard-coded its default 100/90/80 axis for suites it didn't
  showcase): record both in the sketch-vs-built table (chunk F). A sweep 0–100 % checks whole labels and ≥ 10 points.
- A11 FIXED: one suite load per navigation — the version filter lives in the URL as `?agent=&ver=` (the API takes them
  together); a hand-written `?ver=` without `agent` gets the agent added from the first answer (a URL replace; the
  suite is not refetched for the filter-less read). Tests count the requests.
- A14 FIXED: `evalRel()` in `evals.ts` says "just now" under 60 s; only the gate card's "Set … by" uses it (the
  shared `rel` and the other screens' baselines are unchanged; 412 callouts keep `rel` — the sketch draws "30 s ago",
  "40 s ago", "1 min ago" there).
- Accepted: `limit` 1–100 default 25; every version in the filter; per-place wording; the trend-table error title.

## Status

- [x] A · [x] B · [x] C: run page and case history + leftovers (1,000-case run, case in another project, case crumb
  for an unknown suite) as unit tests; 375 px checked on the dev build with mocked answers (scratch script, not
  committed): no page-level horizontal overflow on list / suite / run / case / gate dialog at 375 and 1280; dense
  tables scroll inside `.table-wrap` at 375 (the released grammar, as the sketch's shots), fit at 1280; vision vs
  `evals-e1-run-normal-375-light`, `evals-e1-suite-ev-gate-375-light`: match after fix 08a835e (duration and the
  baseline run's time broke mid-value). The real e2e fit check ('table fits its wrap at 1280') comes in F.
- [x] D: `GateDialog.vue` (edit, first gate with `If-None-Match: *` and the intro, 412 edit + first-gate 412 with the
  next save on THEIR ETag — mutation-checked: forcing `*` turns 2 tests red —, 400 GATE_INVALID marking fields with the
  dialog's own checks + the server's path, Clear gate confirmation with the current gate, cannot-resolve callout, E2
  Test this gate with the result scrolled above the sticky footer, toasts "Gate saved" / "Gate cleared"),
  `gateForm.ts` (pure form logic), `DeleteSuiteDialog.vue` (preview first, type to confirm, If-Match = preview
  `gateEtag`, 412 re-reads the preview and the next confirm sends the new ETag, deleted → list callout + toast "Suite
  deleted"); sticky footer rule from evals.css:115 ported. Gate dialog at 375: footer in view; the only label over 2
  lines is the "Compare with a baseline" checkbox row (label + its hint, by design; the ≤ 2-line rule is ≥ 760 px).
- Gates at a23c3b9: vue-tsc 0; web vitest 51 files / 438 tests.

## Commits (round 3)

- c26e4ee a3d5b4a (round labels / one load / just now; C leftovers tests); DeleteSuiteDialog (b18f141); gate form
  (4bc0f0b); GateDialog (82d169e); 375 nowrap fix (08a835e); viewer prop (a23c3b9).

## Chunk E (released screens) — built

- S9 Runs + Errors "Include eval runs": `EvalToggle.vue` (chip checkbox + "312 eval runs hidden" / "1,000+ eval runs
  hidden" from `hiddenEval`), state in the URL `?includeEval=1` (shared link, Newer/Older with the cursor, the live
  refetch of page 1 — the runs query key carries it after the cursor so `useLive.touches` still reads the cursor). A
  toggle resets the cursor (the server hashes `includeEval` into it). Runs: the chip sits at the end of the filters
  (a slot in `RunFilters.vue`); "Clear all" leaves it (it is not a filter). Eval-only project: the filters stay, empty
  state "No runs in this range" / "This project has only eval runs: 312 are hidden. Tick Include eval runs above to see
  them."; a truly empty project keeps "No runs yet". Errors: the toggle row above the groups.
- S11 keys: Scope column after Key id; an active `evals` key's health cell "posts eval runs only"; create-key dialog
  scope radios (ingest default; evals "— posts eval runs only; use this in CI"), body `{ label, scope }`.
- S12 System: "Eval data purge" section last, admins only: idle / running · started / waiting (jobs off) / retrying
  (last batch failed: CODE, when).
- S8 project delete preview: eval tables leave the generic row list; "Eval data: 4 suites, 46 runs, about 9,000 case
  rows. Eval results are removed in the background…" from `rows.eval_suites`, `rows.eval_runs`, `approxEvalCases`
  (rounded to thousands as drawn; hundreds below 1,000).
- S7 audit: "Changed a gate" (gate diff in words as drawn), "Deleted an eval suite", "Rolled back the database schema";
  an `eval_suite` target reads "eval suite <name>". The last two phrasings are not drawn (sketch shows gate rows only).
- E8: "Last eval" column after Aliases on the agent page's versions table and a "Last eval" fact before Model on the
  version page (`EvalLastCell.vue`: pill + suite → run, title "suite: last run on ref, time, pct"; none → "no eval runs
  on main", as drawn — shown for every agent, also one with no suites).
- Pre-existing defect fixed on the way: `RunsPage.vue` began with stray template text before `<script setup>` since
  06445f6 (7.3), on main too.

### Stop-and-list (sketch / plan vs server answers)

- G5 "including 312 eval runs" (sketch evals.js:380, toggle on): the runs and errors answers carry `hiddenEval: null`
  when `includeEval=1`, so nothing feeds the count while included. Built: the count line shows only while hidden.
  Ruling needed: server answers the eval count also when included (e.g. `evalIncluded { count, capped }`), or drop it.
- G6 version stats "Include eval runs" + hidden count (task list): the sketch draws no toggle on the version stats, and
  the version answers carry no hidden count (only the `includeEval` parameter). Not built; ruling needed.

### Existing e2e re-run (Node 24.24, `--no-deps --workers=1`, built dist)

runs 13/13 · monitor (errors) 12/12 · keys 10/10 after the Scope column was added to its expectation (was 1 failed:
the new column) · system 6/6 · audit 6/6 · projects 9/9 · agents 8/8 · live 5/5 · fit 3/3 · a11y: stopped at 162/1001
with no failure (the sweep takes ~20 min on one worker; the full a11y sweep moves to F).
A first run without `--no-deps` also ran visual.spec (g6, darwin): 236 passed, 2 failed — runs-375-light,
ag-version-375-light — the changed screens.

### Darwin baselines to re-mint in F (changed screens only)

- runs-375-light (toggle in the filters) and ag-version-375-light (Last eval fact) — failed above.
- also expected to change though within tolerance now (verify when re-minting): runs-*-1280, errors (toggle row),
  ag-agent-* (Last eval column), ag-version-1280-*, keys/project page (Scope), system (purge section), audit rows if
  the seed gets eval actions; new evals-* captures. Linux baselines: CI only.

## Rulings round 5 and chunk F

- G5 RULED + BUILT (8.2 branch 0c224d1 feat, 3c4be24 docs; breaks BG7, BG8 red; merged 4affaf9): runs and errors
  answer `evalRuns { count, capped, included }` in both states, replacing `hiddenEval` (unreleased); the web reads
  "312 eval runs hidden" / "including 312 eval runs" (singular "1 eval run"), 4affaf9.
- G6 RULED: no toggle on version stats (the sketch draws none); the stats keep excluding eval runs; the version page's
  "Runs of this agent" link is where the toggle lives; the server keeps `includeEval` on the version routes for API
  users. **Record as a plan deviation in the 8.3 implementation record (plan §11.1 S9 named version stats).**
- PR body item (G): `RunsPage.vue` began with stray text (`filters.value.agent !== '' || …`) before `<script setup>`
  since 06445f6 (7.3, released in 0.5.0). Checked with `vue/compiler-sfc`: the parser drops top-level text, so it did
  nothing to the rendered page or the bundle (0 parse errors; script and template blocks intact). Removed in e302317.
- F finding (e2e, fixed 38dffaf): "Add a gate" sent `If-None-Match: *`, which the server answers 412 for a suite that
  exists — and every suite a page shows exists (its first run created it, with the ETag of the null gate, D25). The
  dialog now sends `If-Match` with the page's ETag in both cases; `If-None-Match: *` stays in the API client
  (`gateHeaders('first')`) but no page sends it. **Ruling asked**: keep or drop the unused 'first' path.
- F finding (a11y sweep, fixed 3c9b9f2): the agents stub answers lacked `lastEvals` (8.2 field), so the E8 cell threw
  in the G4/G5 captures; the stub now carries the sketch's E8 data. Fit check (new entries) caught the agent page
  with E8 + the phase-7 "Last run" column (spare 40 < 60) and the keys table with Scope (scrolls by 9 px when a revoked
  key widens Status): note 190 px beside E8; the health cell wraps at 150 px (every word visible).

### e2e / a11y (Node 24.24, one worker, `--no-deps`)

- `evals.spec.ts` (new, `live` project): 6/6 — real `steward-eval post` bin (exit 0, then 1 on the failed gate, key
  never printed), add a gate (If-Match), trend + text table, run banner, a case's Open run → its trace, case history
  by `?id=`, Runs toggle in the URL with "1 eval run hidden" / "including 1 eval run". axe clean on list, first-gate
  dialog, suite, run, case.
- fit.spec 11/11 (added ag-agent, ag-version, project, errors, ev-list/suite/run/case); keys 10/10.
- a11y: the full sweep found the stub defect above (ag-agent G4 console errors) and was stopped to fix it; a targeted
  sweep of the changed/new screens ran after: 92/92 (ev-list/suite/run/case/gate, ag-agent, ag-version, runs, errors,
  system, project, audit × 1600/1280/760/375 × light/dark). The full 1,001+ sweep: next chunk, in the background.

### Darwin baselines (minted on this Mac; Linux on CI only)

New: ev-list, ev-suite, ev-run, ev-case, ev-gate × (1280 light, 1280 dark, 375 light) = 15.
Re-minted (changed screens only): runs-1280-light/dark, runs-375-light, runs-b-hard-banner-1280-light/dark,
runs-b-soft-banner-1280-light, errors-1280-light/dark, system-1280-light/dark, system-b-410-1280-light,
ap-system-polls-full-1280-light, project-1280-light/dark, project-375-light, ag-agent-1280-light/dark,
ag-agent-375-light, ag-agent-member-1280-light, ag-version-1280-light/dark, ag-version-375-light,
ag-runs-ver-1280-light = 23. G5 masks `[data-chart-svg]`; the ev-gate capture unmasks the trend under the backdrop.

### Sketch vs built (E1; vision-checked captures against the evals-e1-* shots)

| Screen | Sketch shows | Built | Why |
|---|---|---|---|
| list | triage-routing Fail 90.3 %, 218 runs | same (stub data fixed) | — |
| list | Gate cell truncates ("… vs prod on …") | same | — |
| suite | by-version v7 91.2 % · 0.85 · 0.88; runs row 2 ea52d7f PR 411 Pass 94.5 % baseline 2 h ago | same (stub data fixed) | — |
| suite | y axis 100/90/80 % | same | A8 rule |
| suite (refund-policy, retrieval-kb) | default axis 100/90/80 % | 100/95/90 % | sketch shortcut (ruled): the sketch hard-coded its default axis for suites it didn't showcase |
| suite G5 | the chart | masked in G5 (time-relative) | G5 grammar (usage chart too) |
| run | crumb `er_7680ad3` | `000000…000000` | stub run ids are UUIDs (the server's ids); `mid(id, 6)` as drawn |
| run | reasons "pass rate 86% is below the minimum 90%" | same in the stub; the live server stores "pass rate 0.7 is below the gate's 0.9" (e2e) | the stored reason is the server's verdict text (8.1/8.2, the bin prints the same): **ruling asked** whether the server's reason texts should follow the sketch's wording |
| run | case rows (emoji case 2nd, varied details) | stub rows differ (same columns, pills, Trace cells incl. "run not stored") | stub data, not layout |
| case | rows 1–2 25 min · v7 · 5e0c2d9 refs/pull/412 · Fail; 2 h · v7 · ea52d7f refs/pull/411 · Pass; 27 passed | same | — |
| gate dialog | fields, Baseline row side by side, Test this gate, footer Clear · Cancel · Save | same; footer in view | — |
| agent (E8) | Version · Note · Aliases · Last eval · Created · Size; v7/v6/v5 Pass, v3 Fail, others "no eval runs on main" | same + the released phase-7 E1 "Last run" column (the E8 shot was drawn with E1 off) | both extras are in; note narrower (190 px) to fit |
| keys (S11) | Scope column; health text on one line (4 active keys) | Scope column; health wraps at 150 px | the seed's revoked key widens Status; wrapping keeps every word (fit at 1280) |
| Runs/Errors toggle | "312 eval runs hidden" / "including 312 eval runs" | same, from `evalRuns` (G5) | — |

Not yet vision-checked against their shots (next chunk): errors, system (purge row), audit, agent-version, dense
(daily mode), nogate, run-pass/none/1k, member variants, 375 px pairs of the eval screens.

## Rulings round 6 (If-None-Match, reason wording) and chunk F part 2

- Ruling 1 BUILT (9e56bc4): the unused `If-None-Match: *` client path is removed (`GatePrecondition = { etag }`); the
  web always sends `If-Match` with the ETag it loaded, the 'no gate' ETag for a first gate (RFC 9110), never `*`;
  screen contract §20 concurrency note + §20.5 heading + the first-gate 412 line updated; plan §13b implementation
  record started (this finding + the G6 deviation).
- Ruling 2 (G7) BUILT in order: 8.1 1693600 (fixture `answer.json` + the SDK tests that pin reason text; GitHub
  annotations escape `%` as `%25`, pinned), 8.2 merge + e88d730 (the one verdict function: "pass rate 86% is below the
  minimum 90%", "helpfulness mean 0.79 is below 0.80", "pass rate dropped 7 pts vs the baseline (max 5)", "5 cases
  fail that passed on the baseline" / "1 case fails …", the no-baseline line "gate cannot resolve its baseline: no
  passing run of <agent> v<n> (<alias>) on <ref> yet; on missing baseline = <pass|fail>; the first passing gated run
  on that ref becomes the baseline"; unresolvable keeps "gate cannot resolve its baseline: <why>"; shares one decimal,
  trailing .0 dropped). Undrawn, my wording: "<score>: no case carries this score (the gate needs a mean of 0.50)".
  One test pins the same bytes in the /v1 answer, the stored run, Test this gate and the CLI's printed lines. Break
  BG9 red (the fixture test + the byte-identical test).
- Finding (8.2, fixed red first, c410d2b): Test this gate passed the judged run's `received_at` through a JS Date
  (ms), so a baseline received in the same millisecond vanished (the 'tb' test flaked under CI=true); compared in SQL
  by id now; test with µs-apart times (red on the old code: baseline null); break BG10 red. 8.2 breaks: 61 entries,
  60 red by a named test + B11. Server suite 110 files / 1,178 tests green (CI=true, PG-log leg on).
- 8.3 merge 63bb8e3; web stubs already used the drawn texts, so **no darwin baseline changed**; e2e evals.spec now
  also checks Test this gate shows "pass rate 70% is below the minimum 90%" and the bin prints the same line: 6/6.
- Vision pairs (part 2): errors — layout and texts match; the G5 errors capture shows no "312 eval runs hidden"
  because the e2e seed has no eval runs (the sketch's state "Errors: eval toggle" is a state with eval runs) → next
  chunk: G5 entries runs-ev / errors-ev with a stubbed `evalRuns` (312, and the 1,000+ cap) and vision them;
  system — the purge row sits below every G5 viewport (system and ap-system-polls-full both end before it) → next
  chunk: a capture scrolled to "Eval data purge" (idle, running, jobs off, lastError) and vision it; agent version —
  facts in the drawn order (Created, Note, Aliases, Last eval "Pass support-replies", Model, Size · hash) + the
  released phase-7 "Last run" fact (E1 extra, drawn off in this shot); no toggle (G6).

### Sketch vs built — additions

| Screen | Sketch shows | Built | Why |
|---|---|---|---|
| run (live server) | "pass rate 86% is below the minimum 90%" | the server's text in the same wording (G7) | resolved |
| errors G5 | "312 eval runs hidden" | no count (seed has no eval runs) | capture gap, not layout: next chunk stubs it |
| system | Eval data purge row after Budgets and webhooks | same order (unit-tested); not yet in a capture | capture gap: next chunk |
| agent version | facts without "Last run" | + "Last run" (phase-7 E1, released) | both extras are in |

## Round 7 (missing-score wording, F rest, G docs)

- Ruling: the undrawn missing-score reason is "<score> mean: no case reports this score (minimum 0.50)". 8.1 pins no
  such text (unchanged, final at 1693600); 8.2 34c5c9e (test red first, verdict, break BG11 red: 62 breaks, 61 red by a
  named test + B11); merged into 8.3 (the web shows server text verbatim; nothing else changed).
- F: a57600e — G5 entries over the seed's own answers with only `evalRuns` / `evalPurge` replaced: runs-ev (light +
  dark), runs-ev-on ("including 312 eval runs"), runs-ev-cap ("1,000+ eval runs hidden"), runs-ev-only (the empty
  state "This project has only eval runs: 312 are hidden. Tick Include eval runs above to see them."), errors-ev,
  system-purge-idle / running / off / err (the viewport scrolled to "Eval data purge"; err also at 375), and
  ev-list/suite/run-member. 17 new darwin baselines; no existing baseline changed. Vision: every one matches its shot
  (texts, order, pills) except the data rows below. Fixed on the way: the purge line's time was an inline element
  wrapping across two lines, so G5's `time` mask covered the whole cell; it never breaks now (`white-space: nowrap`).
- G (part): 800d1ec — CHANGELOG [Unreleased] "Added — Steward Console 0.6.0 (web)" first (with the server reason
  wording change and the two fixes), docs/console.md: the reason texts in the 8.2 section, the Evals row in the web
  screens table, "### Evals and CI gates" (the anchor the Evals page links to), "From 0.5.0 to 0.6.0" with the
  rollback by `migrate --down-to 0008`, the "Eval gate in CI" runbook line (exit 1 / 2 / 4 / 5).

### Sketch vs built — additions (round 7)

| Screen | Sketch shows | Built | Why |
|---|---|---|---|
| system purge, retrying | "last batch failed: DB_BUSY, 3 min ago" | "last batch failed: 57014, 3 min ago" | the server's `lastError.code` is a SQLSTATE / Node code / `ERROR` (schema regex), never a name like DB_BUSY: data |
| system purge | the rest of the System page (ingest, jobs, …) with the sketch's numbers | the seed's numbers | data |
| system purge, retrying at 1280 | value on one line | the time wraps to a second line (code is 5 characters, the cell is narrower beside the label) | no mid-value break; layout OK |
| runs-ev* / errors-ev | the sketch's rows | the seed's rows | data |
| members | Approvals badge "4" | no badge (no pending approvals in the stub) | data |

### Fold before G's full gates (owner recipe: backup branch, rewrite, `git diff --quiet <old head>`)

Candidates (red windows seen in this build; then fold the fix into the commit that broke it). Order matters: 8.2 first,
then 8.3 replayed with `--rebase-merges` onto the new 8.2 (its merges of 8.2 must point at the rewritten commits);
never while an e2e run uses the 8.3 tree (a rebase checks out intermediate trees):
- 8.2: the merge of 8.1 (fixture in the design's wording) leaves `evals-verdict` "the contract answer" red until
  e88d730 — VERIFIED red at e88d730 (1 failed: the contract answer) → fold e88d730 into that merge.
- 8.3: 4affaf9 (merge of G5 `evalRuns`) → web vue-tsc red until 4affaf9 — VERIFIED (TS2339 `hiddenEval` in
  EvalToggle, ErrorsPage, RunsPage at 4affaf9); 63bb8e3 (merge of G7 wording) →
  e2e evals.spec red until 9e56bc4; 5e6717d (keys Scope column) → keys e2e red until 5e6717d; 81e07c4 (Last eval) →
  a11y G4 agent screens threw (stub without `lastEvals`) until 3c9b9f2 (its stub part).
- 8.1: final at 1693600 (no change).

## Round 8 (e2e failures, 8.2 fold, 0.6.0, break files)

- **Fit failure cause.** runs / run-peek-featured: **pre-existing, not 8.3.** Column widths isolated vs full run differ
  only in Duration (74 → 82 px): a running run's elapsed time ("1m 05s" → "21m 04s") grows the column once the run is
  past 10 minutes; the full run got longer with 8.3's specs, so fit ran ~21 min after the seed. 8.3 changed nothing in
  RunRowCells / RunsTable / format.ts / their CSS (`git diff ee45052..HEAD` empty for them). Fixed anyway (ships in
  0.6.0): the elapsed time keeps one width (`min-width: 3.7rem`, tabular numbers) and the agent cell gives 12 px back
  (112 → 100): natural 948 in 1014 (66 spare) whatever the time. project Keys: **8.3** (the Scope column, 67 px) + the
  full run's older times (Last used +16, Created by +22): Created by wraps between the name and its time as the sketch
  draws it ("Ana Lima" / "· 14 d ago"), the health text (incl. the warn pill) wraps at 150 px: natural 932 (82 spare;
  ≥ 66 with the full run's times). shell.spec lists Evals. bb9d108. Re-runs alone: fit + shell + projects + keys 43/43;
  G5 full: only project-1280-light/dark + project-375-light changed → re-minted, vision-checked (wraps inside their
  cells, nothing spills); the G5 mask no longer hides the Scope cell (`.mono:not([data-scope])`).
- **8.2 fold done** (backup branch `backup/8.2-pre-fold` = 34c5c9e): e88d730 (merge of 8.1) + e88d730 → e88d730 (one
  merge commit, its message carries the folded change); c410d2b → c410d2b; 34c5c9e → 34c5c9e. `git diff --quiet
  backup/8.2-pre-fold HEAD` = identical. Red first: e88d730's evals-verdict "the contract answer" failed. Each rewritten
  commit's own tests green: e88d730 server 55/55 + SDK 25/25; c410d2b 56/56 + 25/25; 34c5c9e 56/56 + 25/25 (evals-verdict,
  -v1, -gates, -compat with CI=true; contracts-evals, eval-cli). 8.2 docs carried no hashes.
- 26b6e11 chore(console): 0.6.0 (server + web versions, compose.yml / .env.example image tag, install docs; deploy and
  workflows tests red first). The CHANGELOG entries stay under [Unreleased] (owner: [Unreleased] first; the section is
  cut at release).
- c66461a: the 8.3 break files (W1–W10: plan §13b's five + If-Match '*', evalRuns text by state, keys fit with Scope,
  toggle lost on Older, evalRel in the shared formatter), red only by a named test; not run yet (never with an e2e on
  the tree).
- 4980392: plan §13b implementation record (chunks, additions, findings).
- **Full e2e #2 (bb9d108's build, one worker, 24.3 min): 1,525 passed, 1 failed, 105 skipped, 11 did not run.** The
  fit and shell failures are gone. New failure: approvals journey 1 (click on the inbox row: "<table> intercepts
  pointer events", 60 s timeout) — caused by bb9d108's `.tbl [data-elapsed]` inline-block (it also matched the
  approvals inbox's waited time): reverting that one rule → approvals 12/12. Fixed in bb9d108 (the rule is scoped to the
  runs rows, `td.c-dur`); approvals + fit + runs alone 36/36 (runs natural 948, 66 spare); vue-tsc 0, vitest 449/449.
  **bb9d108 is a fold candidate into bb9d108.** The 11 did-not-run were the approvals tests after journey 1.

## Round 9 (state pairs, CHANGELOG cut, 8.3 fold)

- 9eee367→a95123b: CHANGELOG `### [0.6.0] — 2026-12-24` (web + server sections under one release, an intro paragraph),
  an empty `### [Unreleased]` above; the Duration fix listed as a released-code fix (CHANGELOG + PR body).
- a195f0f→542c653: the remaining state pairs, stubbed from the sketch's data (evals.js:44-49): ev-dense
  (triage-routing, 640 runs, range 90: daily mean + min–max, "640 runs in 90 days: …"), ev-nogate (retrieval-kb),
  ev-run-pass (support-replies' baseline run), ev-run-none (retrieval-kb), ev-run1k (1,000 cases, "50 of 1,000"),
  ev-list-empty; 1280 light, and 375 light for dense, run1k and the empty list. 9 new darwin baselines; G4 a11y on them
  44/44. Vision: texts, order and pills match the shots; differences are data or sketch quirks (table below).
- **8.3 fold** (plumbing only, `research/…/build-8.3/fold-83.py`; backup branch `backup/8.3-pre-fold` = a195f0f):
  ab2ada8 → into the G5 merge (4affaf9); 24559e2 → into the Scope commit (5e6717d); f506326's agents stub + E8 note
  CSS → into the E8 commit (81e07c4), the agent captures in the G5-captures commit (3aad1ce) minted from that state
  (f506326's PNGs), f506326 (3c9b9f2) no longer re-mints them; b571a0b's e2e reason line → into the G7 merge
  (63bb8e3); c07698d → into the keys/Duration fix (bb9d108); the merges of 8.2 point at the folded 8.2 (c410d2b,
  34c5c9e). `git diff --quiet backup/8.3-pre-fold HEAD`: identical. First-parent commits 51 → 48.
- Red first: 650dbcd vue-tsc TS2339 `hiddenEval` (with the worktree's own server types); f94f4c2 evals.spec "Expected
  pass rate 0.7 is below the gate's 0.9 / Received pass rate 70% is below the minimum 90%" (1 failed, 2 did not run);
  8f74b98 keys e2e and 727fd0d G4 agent screens were seen red in earlier rounds; 9efceed approvals journey 1 seen red.
- Re-verified each commit whose tree the fold changed (throwaway worktrees; vue-tsc with the web's workspace link
  pointed at the worktree's own server, since a linked node_modules resolves it to the main worktree's):

| New commit | (was) | vue-tsc | unit files | e2e (one worker) |
|---|---|---|---|---|
| 4affaf9 | 650dbcd + ab2ada8 | 0 | evalsReleased, -2: 11/11 | — |
| 5e6717d | 8f74b98 + 24559e2 | 0 | evalsReleased2: 6/6 | keys 10/10 |
| 81e07c4 | 727fd0d + stub/CSS | 0 | evalsReleased2: 7/7 | a11y G4 ag-agent/ag-version 20/20 |
| 38dffaf | 4220618 | 0 | gateDialog 7/7 | evals 6/6 |
| 3aad1ce | ad64181 + agent PNGs | 0 | — | G5 ag-agent/ag-version/ev-* 25/25 |
| 3c9b9f2 | f506326 − moved parts | 0 | — | fit + keys 21/21 |
| 63bb8e3 | f94f4c2 + e2e line | 0 | — | evals 6/6 |
| 9e56bc4 | b571a0b − e2e line | 0 | gateDialog + evals 17/17 | evals 6/6 |
| bb9d108 | 9efceed + c07698d | 0 | — | fit + shell + approvals + projects 45/45 |

  The commits between the folds and their targets (4c93dc5→…, 5b7cea2→…, the docs commits) carry the original trees
  plus the folded files; the rest keep their original trees byte for byte.

Hash map (old → new), also applied in this file: 02a809b → 244dd67, 1e51ee9 → fc6af36, 24559e2 → 5e6717d, 2bdbd77 → c66461a, 3f7e522 → 34c5c9e, 4220618 → 38dffaf, 4c93dc5 → 48f9214, 4e59424 → e88d730, 5b7cea2 → 26b6e11, 650dbcd → 4affaf9, 727fd0d → 81e07c4, 8f74b98 → 5e6717d, 9eee367 → db48c6b, 9efceed → bb9d108, a195f0f → 542c653, a4d3f0d → 75650b5, a851d8d → db5ade0, aa56bd3 → e4a8ec3, ab2ada8 → 4affaf9, ad64181 → 3aad1ce, b00dc51 → 2a9a07f, b207180 → 33a89c5, b571a0b → 9e56bc4, be86046 → 800d1ec, c03ed75 → e01d964, c07698d → bb9d108, c1042cb → cbd1421, e9cae49 → c410d2b, f506326 → 3c9b9f2, f5f883a → 4980392, f63bbf1 → a57600e, f94f4c2 → 63bb8e3, fa5f48b → e88d730.

## Break round 8.3 (run-breaks.py, red only by a named test): 10/10 red

| Id | Break | Result | Named test that failed |
|---|---|---|---|
| W1 | gate and delete buttons shown to members (suite page) | red | no gate: the muted summary, "Runs are stored…", admin "Add a gate"; me |
| W2 | trend points ordered by id, not time | red | marks run oldest → newest by time (then id), whatever order or ids the |
| W3 | "run not stored" still clickable | red | cases: filter counts, newly failing, scores, detail, detail deleted, T |
| W4 | failing-first order reversed on the run page | red | cases: filter counts, newly failing, scores, detail, detail deleted, T |
| W5 | audit label missing (eval_gate_changed shown raw) | red | words, the drawn gate summaries, the suite target, deletes and the sch |
| W6 | If-Match sends * | red | 412 on edit: who, when, their gate; edits kept; the next save sends TH |
| W7 | evalRuns text ignores the state (always "hidden") | red | hidden by default with the count; ticking writes ?includeEval=1 and as |
| W8 | keys table with Scope overflows at 1280 (health cell unbounded, Created by on one line) | red | e2e/fit.spec.ts:12:3 › D33 tables fit their wrap at 1280: project |
| W9 | the toggle lost on Older / Load more | red | a shared link keeps it; Older keeps it with the cursor; the live refet |
| W10 | evalRel leaks into the shared formatter ("just now" on every screen) | red | 0–59 s → just now (absolute in title); 60 s on as rel; rel itself stil |

## Full gates on the final tree (9918ee1's tree; one after another)

server tsc 0; server suite 109 files / 1,174 tests + content-scheduler 4/4 (CI=true, PG-log leg) = 1,178; root tsc 0,
root vitest 78 files / 857 passed + 6 skipped; web vitest 53 files / 449; web vue-tsc 0; web build 0. (Run before
e2e #3 so the chunk ended at a verified point; if e2e #3 forces a change, the gates run again.)

## Round 10 (final numbers)

- Root skips explained: 857 / 6 was a run without `STEWARD_TEST_PG`; the 5 extra skips are the storage contract's
  Postgres leg (`test/storage-contract.test.ts`, "storage contract — postgres": sessions, messages ×2, notes, sources);
  with the 8.2 env (STEWARD_TEST_PG set): 78 files / 862 passed, 1 skipped (`test/eval.test.ts` live-provider eval,
  only with `STEWARD_PROVIDER_BASE_URL`).
- **Full e2e #3: 1,590 passed, 0 failed, 105 skipped, 0 did not run (25.4 min, one worker).**
- PR bodies: 8.1 bc14e38 (head numbers: 78 / 857 / 6 without PG, explained), 8.2 ac8783b (1,178 server, root 862/1),
  8.3 this commit; 8.1 merged into 8.2 (3edebc9), 8.2 into 8.3 (ff51e3b).

## Next

Nothing before push: the three branches are final (leak grep vs origin/main clean on each).

## Done-when (plan §13b)

- [~] every §11.1 E1 screen + state built (eval screens done; released-screen changes in E) · [ ] sketch-vs-built table
- [ ] Playwright on the built app · [~] trend plain SVG + text table (e2e in F) · [ ] audit labels
- [ ] docs + CHANGELOG + upgrade note · [ ] 0.6.0 versions
