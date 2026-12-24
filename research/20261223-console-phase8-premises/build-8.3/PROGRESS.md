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
- [ ] **B** — **suite page** `EvalSuitePage.vue` E1 order: header (+ Delete suite admin, member note) → gate card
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

## Sketch elements no server answer feeds (stop-and-list; chunk B/C need a ruling)

- G1 Suite page Runs table, **Baseline** column ("relative link to the baseline run"): the runs answer carries
  `baselineRunId` only, not the baseline run's `receivedAt`. Fix: add `baselineReceivedAt` (LEFT JOIN on the
  baseline id) to the run rows of `GET …/runs` and `GET …/runs/:runId` (+ test, break).
- G2 Run page **baseline line** "vs prod (v7) on refs/heads/main, run <absolute time, link> · 93%": the `baseline`
  block has runId/alias/version/ref/passRate but no time. Same fix as G1 (or a second read of the baseline run).
- G3 Run page "No baseline: no passing run of `support-bot` v7 (prod) on `refs/heads/main` yet.": needs the alias's
  version at post time — stored as `verdict_detail.aliasVersion` but not answered. Fix: add `aliasVersion` to the
  run answer.
- G4 Trend **"Show as table"** in daily mode (> 500 runs in range, `?tbl=1`): the trend answer has buckets only, and
  `GET …/runs` takes no range / agent / version filter, so "20 of 640 runs" can't be fed. Fix options: the trend
  answer adds the newest 20 runs of the range (`recent`) in both modes, or the runs route takes `range/agent/version`.

## Commits

- 86d2915 feat(console-server): response schemas for every eval answer; the read and gate tests parse them (8.3)
- ccd5ea9 feat(console-web): eval API client, Evals nav entry and the suites list with every state (8.3)
- a98586e feat(console-web): the eval trend chart, plain SVG with verdict shapes, daily band and text table (8.3)

## Chunk A status

Done: plan, schemas + server tests, client/types/queries/headers, `evals.ts` helpers, nav + shell feature check +
project-switch landing, route `evals`, CSS port (all E1 rules except the dialogs' sticky footer), suites list (all
states) + tests, trend geometry `evalTrend.ts` + `TrendChart.vue` + tests (chunk B head start).
Routes `eval-suite`, `eval-run`, `eval-case` are NOT registered yet (their pages come in B/C; the list's links hit
the not-found page until then — nothing is pushed).
Gates at the last commit: vue-tsc 0; web vitest 42 files / 394 tests green before the trend commit, + 9 trend tests;
server evals-reads + evals-gates 26/26 on PG.

## Next (chunk B)

1. Parent rulings on G1–G4; if server fields are added: schema + server test + break entry first.
2. `EvalSuitePage.vue` (crumbs, header + subtitle `N runs · last … · agent <link>` where the agent is
   `versions[0].agentId` (the newest run's group), Delete suite (admin, opens chunk D's dialog), member note; gate
   card with Edit gate / Add a gate and the cannot-resolve warning — text from evals.js:157 (suite page) vs §20.5
   (dialog); TrendChart wired to `?range/?ver/?tbl`; By agent version (score columns = union of `scoreMeans` keys;
   no-agent note); Runs table with Load more + "25 of 46 · newest first"; loading (3-line skeleton + 8-row table),
   error "Couldn't load this suite", 404 SUITE_NOT_FOUND empty state); register `eval-suite`; tests.

## Done-when (plan §13b)

- [ ] every §11.1 E1 screen + state built and gated · [ ] sketch-vs-built table · [ ] Playwright on the built app
- [ ] trend plain SVG + text table · [ ] audit labels · [ ] docs + CHANGELOG + upgrade note · [ ] 0.6.0 versions
