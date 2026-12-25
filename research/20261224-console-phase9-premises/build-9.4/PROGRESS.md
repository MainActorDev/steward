# Stage 9.4 build — PROGRESS

Branch `console/9.4-web-reach` (from `console/9.3-server-serve` + merged sketch branch `console/9.0-reach-sketches`, base head `cbf96ae`).
Spec: `sketches/console/screen-contract.md` §21 (variant A, extra X3 only), README "Phase 9 reach round", plan §13c + the 9.1/9.2/9.3 records.
Owner rulings on §21.11 gaps 1–15: close each in the server read side with tests (schema test, roles test for /api, grep every
reader of a new column, break entries). Sketch wording wins.

Rules: `timeout` on every blocking command; PG scratch cluster port 55432, DB/role prefix `b94_`, never DROP DATABASE, stop the
cluster at the end of each chunk; Node 24.24.0; vitest `--maxWorkers=2`; one Chromium, ≤ 2 pages; full suites only in chunk G;
commits gated on the runner's own exit status read from an output file; messages end in `(9.4)`; tsc / vue-tsc before each commit;
grep added lines for local paths and employer names; no tags, no pushes.

## Chunk plan (grouped by Done-when; ~25 min each)

### A1 — server read additions, part 1 (gaps 2, 3, 13, 14, 15)
- [x] gap 2: `otlp_daily.rejected` replaced by `rejected_invalid` + `rejected_mismatch` (0010 edited; the down file drops the
      table whole); writer counts PROJECT_MISMATCH apart; project read `rejectedToday { invalid, mismatch, projectCap, installCap }`;
      System rows `rejectedInvalid` / `rejectedMismatch` (old `rejected` gone: unreleased). Readers grepped: stats.ts, daily.ts,
      write.ts, tests a4-otlp / otlp-daily / migrate-0010; no web, docs or contracts reader.
- [x] gap 3: project read `caps.spansPerDayTotal` + `installToday`; new zod `ProjectOtlp` (strict) in read/schemas.ts.
- [x] gap 13: `SweepResult.waiting`; sweeper `lastPass()` = `{ repointed, stillWaiting }` of the last committed pass;
      System `rootSweep.lastPass` (null before the first pass, unchanged by a failed pass).
- [x] gap 14: purge row `name` (JOIN projects; the row lives until the purge ends).
- [x] gap 15: `project_purge.queued_rows` stored by the delete route (`queueProjectDelete(c, id, rows)`); System `rowsLeft` =
      greatest(0, queued − purged), `retrying` = lastError set and not `EPURGE_VACUUM_DENIED` (D3).
- [x] gap 12 (pulled forward from A2): System per-project `name` + `waitingCostUsd`; new partial index
      `usage_otlp_waiting ON usage (project_id) INCLUDE (cost_usd) WHERE run_id LIKE 'otlp:%'` (0010 + down);
      `test/otlp-waiting-plan.test.ts` EXPLAIN: Index Only Scan on it for System and S1.
- [x] tests: 15 files, 159 tests green (otlp-stats, otlp-daily, project-deleting, otlp-root-race, migrate-0010, migrate-down,
      a4-otlp, read-system, otlp-write, project-purge-cursor, project-purge-role, projects, otlp-breaks, roles-matrix,
      otlp-waiting-plan); server tsc clean; web vue-tsc (both configs) clean.

### A2 — server read additions, part 2 (gaps 1, 4+5, 6, 7, 9) — done
- [x] gap 1 (X3): `GET /api/model-prices/unpriced` (member) → `{ items: [{ model, calls, tokens, lastSeen }], total }`: usage with
      cost NULL and NOT budgeted (OTLP non-Steward scopes: the only calls a table price could price), no price row under the
      model or `provider/model`, last 30 days, projects being deleted left out, top 100 by calls (ties by name), `total` =
      qualifying models. Partial index `usage_unpriced_otlp (received_at) INCLUDE (model, provider, project_id, tokens…)
      WHERE cost_usd IS NULL AND NOT budgeted` (created after `budgeted` in 0010; the down file drops it with the column).
      `prices-unpriced.test.ts`: filters, top 100 + total, EXPLAIN Index Only Scan with 0 heap fetches on 200,000 rows;
      roles-matrix row.
- [x] gap 9: dry run adds `changes: [{ model, from, to }]` — changed models only, byte order by name, first 200; the counts stay totals.
- [x] gaps 4+5: `RunRow.source` ('steward' | 'otlp', from the root's `attrs.source`) and `serviceName` (root's `service.name`,
      OTLP runs only). `service.name` was already stored on every OTLP span by the 9.2 mapper (from the resource), so no writer
      change. Project read `otlp.serviceNames` (≤ 3, last 30 days, most recent first) for S1's hard-limit callout.
- [x] gap 6: `TraceResponse.spanTotal` (always sent), counted by the existing subtree statement (`SUBTREE_COUNTS_SQL`, no
      extra query), EXPLAIN: `spans_trace`, no Seq Scan.
- [x] gap 7: `SpanRow.otlp { droppedAttributes, truncatedValues, nestedTooDeep }` (optional: OTLP spans that lost something).
      Per-span "nested too deep" was NOT stored (only the batch count): the decoder now counts it per span
      (`DecodedSpan.attrsTooDeep`) and the mapper writes `attrs.otlp.nestedTooDeep` when > 0 (earlier rows keep their shape;
      A12 hashes unchanged). Resource-level too-deep attributes still count only in the daily counter.
- [x] web fixtures: six RunRow fixtures gain `source: 'steward', serviceName: null` (vue-tsc).
- [x] tests: server 41 files / 257 tests green (read-*, live, a6, a12-otlp, otlp-*, agents/evals reads, approvals-api, prices-*,
      project-*), + prices-unpriced, roles-matrix, allow-list, migrate-0010, migrate-down; web vue-tsc both configs clean,
      6 web unit files 47 tests green.
- [x] (chunk F) EXPLAIN gaps 1 and 6 on the full A2 year seed: done for every 9.4 read, see "Chunk F1".

### B — S1 project page OTLP section + S2 serve keys (key dialog scope radio, serve secret dialog), unit tests, vision parity
- [x] `src/otlp.ts` (state, reasons, title, callouts, copy) + `components/OtlpSection.vue`; ProjectPage places it after
      "Connect an app" (before Settings), reads `otlp` from the project answer and the budget (only when OTLP is on).
- [x] S2: KeysTable serve health cell; CreateKeyDialog three scopes (reach wording, `rc-scope`); KeyOnceDialog serve variant.
- [x] app.css reach block (sketch reach.css tokens mapped `--sp-N` → `--spacing-N`); G1 0 hits; vue-tsc both configs clean.
- [x] unit: `components/reach.test.ts` (12 tests) + released `evalsReleased2` updated to the reach scope wording; 22/22 green.
- [x] owner rulings Q1/Q2 built (`869b0e3`): `GET /api/projects/:id/otlp` (member; the project answer is `{ project }`
      again; S1 loads and fails on its own; 9.2 tests moved: otlp-stats, otlp-reads; roles-matrix row); `GET
      /api/projects/:id` for a queued project → `404 PROJECT_DELETING` + `name`, `queuedAt` (only that route; after the
      session/role check; `project-deleting-name.test.ts`: members exactly, 401 without a session, 5 other routes and a
      missing project plain `NOT_FOUND`). Web: own query, section skeleton / problem block, the deleting page.
- [x] B2 parity: `build-9.4/parity-b2/` (README with the per-leg table, json, 3 vision pairs, script). 56 legs: 0 overlaps,
      0 clipped, 0 page overflow, 0 texts below AA on the built side, min contrast equal to the sketch's on every leg; copy
      diffs only the ruled "invalid", the Key-row flex-gap artefact (D14) and a table innerText split.

### C — S3 runs list OTLP tag/source/cost, S4 trace page (header, callout, span detail, cap), S8 errors, S9 budget card, unit tests, parity
- [x] server: `RunRow.unpricedModel` (first unpriced model of the run's subtree, byte order; `min(model COLLATE "C")
      FILTER (WHERE NOT priced)` in the existing usage aggregate; folded with `firstName`) — the contract's S3 title "cost
      unknown: no price for {model}" needs a model the runs answer did not carry (closed server-side, owner rule).
      Tests: subtree fold, otlp-reads (null and two unpriced models → `llama-3.3-70b-instruct`, 2 calls).
- [x] S3: Agent cell `rc-src` (service.name, title "service.name: …") + `rc-tag` OTLP; cost null → "—" titled with the
      model; "+N" titled "cost unknown: no price for {model} (N call(s) not included)" (CostCell `plusTitle`).
- [x] S4: header Source / Spans (`spanTotal`); the OpenTelemetry note (role note; reflows left of the drawer below
      1440 px, sketch rule); the cap callout "This trace has {n} spans; the first 5,000 are shown." (replaces the released
      info callout for OTLP runs only); generic span icon (sketch rect) and `dataviz-cat-6` icon/bar; OTLP labels (model,
      `gen_ai.tool.name`, name); unpriced model cost "—" titled; span detail OTLP branch (exception callout, unpriced
      callout + admin link `/admin/prices?add={model}`, Kind / Name / Span id / Duration / Model / Input tokens / Output
      tokens / Cost, Attributes, dropped line).
- [x] unit `reachTrace.test.ts` 7 tests; 7 web files 58 tests green; vue-tsc both configs; G1 0 hits; commit `f8e3ce8`.
- [x] merged `console/9.3-server-serve` (CI compat scripts; clean, tsc + vue-tsc clean) → `97f2a25`.
- [x] C2 parity S3/S4: `parity-c2/` (32 legs; README). 
- [x] S8: error groups serve `source` ('steward' | 'otlp'; grouped by it too, so a Steward and an OTLP group with the
      same kind/name/code stay apart — a Steward-only project's groups are unchanged); an OTLP group's meaning is
      "error.type sent by an OpenTelemetry app". Server: otlp-errors 2 tests (source on span and run groups, the split).
- [x] S9: `budgetSplit()` + `BudgetSplitCard.vue` (variant A, 1:1 with the sketch: header + pill, "All spend" meter,
      "Stoppable spend (Steward apps)" meter or "no Steward app", the note); released card when `allSpentUsd` is absent
      or equals `spentUsd`. Unit `reachBudget.test.ts` 6 tests. Commit `c10fa86`.
- [x] parity S8/S9: `parity-c3/` (24 legs; README).
- Old line: parity S3/S4 (runs list 4 widths × 2 themes; trace root, unpriced span, exception span, r-deep, cap at
      1280/375), then S8 errors + S9 budget card (build, tests, parity).
### D — S5 prices page (table, add/edit/delete dialogs, import dialog + preview + errors), X3 list, S6 System sections, S7 audit rows, nav item, parity
### E — Playwright journeys J1–J4 + axe + G5/G6 baselines (darwin), dialog footer/overflow drills
### F — deliberate-break round (server + web), mutations saved to `build-9.4/mutations.json` first
### G — docs (`docs/console.md` sections), version 0.7.0 (both package.json + wherever the version lives), CHANGELOG, plan
      implementation record, `build-9.4/pr-body.md`, full suites (server, web unit, Playwright incl. visual)

## Decisions
- D1 (gap 12, open question for the owner): the sketch's System "Cost waiting" column draws money per project (`C.usd(p.waitingCost)`,
  the same figure as S1's "cost waiting: $0.0213 in 41 spans" = cost of usage rows still waiting for their root). The ruling text
  says "per-project count of today's usage rows with NULL cost from OTLP". Design wins: serve `waitingCostUsd` per project (sum of
  `cost_usd` of usage under `otlp:` placeholder runs, the S1 figure). Flagged to the owner.
- D2 (X3 list): the sketch draws a Tokens column too; served (`tokens` = input + output + cache tokens).
- D3 (gap 15): `retrying` is false for `EPURGE_VACUUM_DENIED` (that row is `needs_manual_vacuum`: it waits for an operator,
  the job does not retry it); true for any other stored error (a failed batch, `EPURGE_NOT_CLEAN`).
- D4 (gap 2): `invalid` covers ids, times, text (poison rule) and spans past 10,000 in one request; the sketch's words are
  "12 invalid ids · 6 project mismatch". Open for chunk B: label "{n} invalid ids" (sketch) vs "{n} invalid" (accurate).
- D4 RULED (parent): S1 label "{n} invalid" (correction of fact: the class also holds bad times, text, >10,000 spans);
  everything else in that line as drawn; the sketch already puts the reasons in `title` on the sub-line
  (`rc-reasons` span, `title="${reasons}"`), so the tooltip lists what "invalid" covers there — no new affordance. Record
  as a deviation in the implementation record and the PR body.
- D1 RULED (parent): gap 12 built to the sketch (dollar amount); the parent's ruling corrected.
- D3, D5 accepted by the parent.
- D6 (gap 7): per-span "nested too deep" was not stored by 9.2; stored from 9.4 on (decoder per span + `attrs.otlp.nestedTooDeep`).
  Spans stored before 9.4 never show that line (unreleased, so none exist in a release).
- D7 (gap 4): S1 gets `serviceNames` (≤ 3). Chunk B rule: one name → "{service} sends with OpenTelemetry"; none or several →
  the contract's generic wording "Apps that send with OpenTelemetry keep running" (no name invented).
- D8 (X3): "unpriced" = cost NULL and not budgeted. Steward-scope OTLP spans with `priced = false` are excluded: a table
  price never prices them (9.2 clarification 5), so "Add price" would not help.
- D9 (S1 callout order): the sketch's code order (daily limit, install-wide, Steward exporter, hard limit), not the
  contract's states-table order; "in this order; see the states" is ambiguous, the drawing decides.
- D10 (S1 hard-limit callout without one service name): body "Steward apps in this project are stopped at the hard limit
  ({hard}). Apps that send with OpenTelemetry keep running: the Console cannot stop them; their spend still counts for
  alerts." (the contract gives only the fragment). Shown when budget `state = hard` and `allSpentUsd > spentUsd` (OTLP
  spend this month).
- D11 (S1 "Rejected today" title): "{reasons}. Invalid: span or trace ids, start or end times, or text the Console refuses,
  or spans past 10,000 in one request." (only when invalid > 0); no reasons → empty sub-line.
- D12 (S2 serve health, not drawn): never checked (`lastUsedAt` null) → "—".
- D13 (S2 scope radios): `radios rc-scope` with no extra rule, as the sketch draws (its `ev-scope` top alignment is
  removed by reach.js); vision parity decides whether wrapped labels need it.
- D14 (S1 Key row): the sketch's `dd` flex gap separates "ingest" and ":" ("ingest : Create key"); the build renders
  the same words as one run ("ingest: Create key"). Sketch rendering artefact, recorded for the owner.
- Pre-existing, not 9.4: the released `.kpi-label` line-height (KPI row +3 px vs the sketch) and the released keys-table
  1280 fit (`td.c-health` max 150 px, 87e260f), which the contract keeps ("column widths at 1280 stay as before").
- D14 RULED: keep "ingest: Create key" (sketch rendering defect, like the earlier "ingest .").
- D15 (S4 note without a service name, not drawn): "From an app without the Steward SDK: no live view, budget stop or
  approvals for this run."
- D16 (S3 "+N" title): the sketch's "(1 call not included)" generalised to "(N calls not included)".
- D17 (S4 "Add a price for {model}"): links to `/admin/prices?add={model}`; S5 (chunk D) opens the add dialog from it.
- D18 (S4 span detail): only the drawn fields for OTLP spans (no Status / Started / Received / Parent / Trace id rows);
  the Details | Content tabs and the header stay as released.
- RULED: `unpricedModel` accepted (record in the implementation record as a gap §21.11 missed); "—" only for OTLP runs
  (Steward runs keep "unpriced"); D15–D18 accepted.
- D19 RULED (keep the released drawer head and tabs), D20 RULED (keep the run-name fallback) — both go in the
  implementation record.
- D21 (S8 grouping): error groups split by source (a gap §21.11 missed: the answer did not say which groups came
  through OTLP). Steward-only data unchanged.
- D22 (S9 card): the sketch's two-meter card replaces the whole released card, so in those states the hard-limit
  'calls stopped' line, the Soft/Hard limit list, the period line and the unpriced-calls callout are not shown. Built
  1:1 (design wins); for the owner.
- D21 RULED: accepted — record as another gap §21.11 missed (implementation record).
- D22 RULED: build the sketch 1:1 (a new design replaces the whole container). Condition checked on the sketch's
  `state=r-bud-hard` page (`parity-c3/sketch-r-bud-hard-1280.png`): the card reads "Spent this month · $87.52 · Over the
  hard limit · All spend $87.52 of soft limit $40.00 · Stoppable spend (Steward apps) $60.12 of hard limit $60.00 ·
  OpenTelemetry apps spent $27.40: counted for alerts, but the Console cannot stop them." No line on the page says that
  Steward model calls are stopped now; the only "stop model calls" text is the Limits form's static field help "Apps
  using the budget guard stop model calls above it." (every state). REPORTED to the owner, nothing added; waiting.
- PR BODY MUST LIST (D22, either way): with OpenTelemetry spend in the month the two-meter card no longer shows
  (1) "Model calls are stopped for apps using the budget guard, until the limit is raised or the month ends (UTC)."
  in the hard state, (2) the Soft limit / Hard limit list, (3) the period line ("December 2026 (UTC) · resets …"),
  (4) the "{n} of {m} calls this month have no price and are not counted." callout.
- [x] D done: S6 + S7 built, unit `reachSystem.test.ts` 6 tests, full web suite 58 files / 496 tests, parity-d3 (30 legs).
- D26 (S7): a price change lists cache read / cache write too when they changed ("cache read — → $0.1000"); the
  contract's line names in / out only, which would leave an empty summary for a cache-only change.
- D27 (S7, a gap §21.11 missed): the price audit rows carried no target; the sketch draws "model gpt-4o" and
  "model_prices". Closed server-side: model_price_set / _deleted → target `model` + the model; the import →
  `model_prices`. prices-routes asserts both.
- D28 (S6): a purge row with nothing left (`rowsLeft` 0, the vacuum states) shows "—" in Left; the OTLP Project cell's
  title is the project id (contract) where the sketch repeats the name.
- D29 (S6): "last run —" before the root sweep's first pass (not drawn).
- RULED: D26–D29 accepted; D27 goes in the implementation record as another gap §21.11 missed.
- E1 S6 columns: measured (sketch vs build, `[data-sys-otlp] table`): same table width at 1280/1600, the numeric columns
  4–14 px narrower in the build. Cause: the sketch's `.tbl .num` sets `font-size: var(--t-numeric-size)` (14 px) on the
  numeric HEADERS too, so its numeric th are 14 px while the label th are 12 px; the released build's `.tbl .num` keeps
  every th at the label size (12 px) on every table since phase 3. Not a 9.4 difference: changing it would restyle every
  released table. Left as is; for the owner (Q).
- [x] E2 `e2e/reach.spec.ts`: 9 serial journeys on the real receiver (OTLP/JSON with an ingest key) S1 → S2 → S3 →
  S4 → S5 (add from the trace's link, LiteLLM import) → S7 → S8 → S9 (limits + a priced OTLP call) → S6, axe on each
  screen (after animations end: a fading dialog read as low contrast). In the `live` project. 9 passed (`--project
  live --no-deps`).
- RULED: numeric headers stay 12 px everywhere (parity-d3 README).
- [x] E3a: `e2e/fixtures/reach-screens.ts` (19 stubbed reach screens) in SCREENS; 36 G5 entries (S1/S3/S4/S5/import/S6
      OTLP/S8/S9 mixed at 1280 light+dark and 375 light; the audit at 1280 only — the capture's fixed table layout
      squeezes any audit at 375, as the released audit G5 skips 375; key dialog, error span, member, empty, add, field
      errors, delete, purge, budget hard / OTLP-only at 1280 light). Darwin baselines minted (36); contact-sheet vision:
      every capture shows its screen, no skeleton or error block other than the drawn ones. G5 all: 177 passed.
- E3b re-mint (in progress): the 141 released darwin baselines all still pass at the 2 % gate. Re-captured all: 29
  identical; 54 differ only inside the sidebar box (x ≤ 230 at 1280); 58 differ outside it (kept, listed below). The 54
  are HELD (old baselines committed): the first vision pass over 3 sheets disagreed with itself (it read "Evals added"
  on screens whose Admin group shifts up as a block), so each will be re-checked on larger tiles listing the sidebar
  labels old vs new before any is replaced.
- Released screens that differ outside the sidebar (not re-minted; causes to read next chunk — expected: the project
  page's new OpenTelemetry section, the runs list / peek / trace / content rows, System's serve-key and OTLP rows,
  the ev-* screens' clock text):
  - `ag-agent-created-1280-light.png` diff box [16, 160, 1180, 618] (33125 px)
  - `ag-create-invalid-1280-light.png` diff box [16, 161, 1172, 618] (9606 px)
  - `ag-create-secret-1280-light.png` diff box [16, 161, 1172, 618] (9606 px)
  - `ag-runs-ver-1280-light.png` diff box [17, 131, 1235, 618] (12489 px)
  - `ap-system-polls-full-1280-light.png` diff box [17, 153, 1206, 727] (8226 px)
  - `ap-trace-waiting-1280-light.png` diff box [16, 293, 1241, 618] (3971 px)
  - `content-model-1280-dark.png` diff box [16, 241, 860, 618] (3754 px)
  - `content-model-1280-light.png` diff box [16, 241, 860, 618] (3731 px)
  - `content-tool-1280-dark.png` diff box [16, 241, 860, 618] (3754 px)
  - `content-tool-1280-light.png` diff box [16, 241, 860, 618] (3731 px)
  - `ev-case-1280-dark.png` diff box [17, 194, 278, 618] (541 px)
  - `ev-case-1280-light.png` diff box [17, 194, 278, 618] (542 px)
  - `ev-case-375-light.png` diff box [30, 238, 38, 249] (47 px)
  - `ev-dense-1280-light.png` diff box [17, 68, 1265, 659] (690 px)
  - `ev-dense-375-light.png` diff box [118, 112, 364, 759] (174 px)
  - `ev-gate-1280-dark.png` diff box [17, 603, 1085, 665] (538 px)
  - `ev-gate-1280-light.png` diff box [17, 603, 1085, 665] (541 px)
  - `ev-list-1280-dark.png` diff box [17, 124, 1166, 618] (575 px)
  - `ev-list-1280-light.png` diff box [17, 124, 1166, 618] (579 px)
  - `ev-list-member-1280-light.png` diff box [17, 144, 1166, 618] (586 px)
  - `ev-run-1280-dark.png` diff box [17, 48, 638, 618] (1029 px)
  - `ev-run-1280-light.png` diff box [17, 48, 638, 618] (1030 px)
  - `ev-run-375-light.png` diff box [129, 92, 290, 361] (405 px)
  - `ev-run-member-1280-light.png` diff box [17, 48, 646, 618] (1091 px)
  - `ev-run-none-1280-light.png` diff box [17, 48, 555, 618] (975 px)
  - `ev-run-pass-1280-light.png` diff box [17, 48, 646, 618] (1217 px)
  - `ev-run1k-1280-light.png` diff box [17, 48, 569, 618] (886 px)
  - `ev-run1k-375-light.png` diff box [223, 92, 293, 105] (272 px)
  - `ev-suite-1280-dark.png` diff box [17, 67, 1085, 635] (534 px)
  - `ev-suite-1280-light.png` diff box [17, 67, 1085, 636] (537 px)
  - `ev-suite-375-light.png` diff box [109, 111, 116, 120] (18 px)
  - `ev-suite-member-1280-light.png` diff box [17, 67, 1085, 657] (592 px)
  - `peek-delete-run-1280-light.png` diff box [16, 131, 1085, 800] (8586 px)
  - `project-1280-dark.png` diff box [17, 257, 1263, 790] (70175 px)
  - `project-1280-light.png` diff box [17, 257, 1263, 791] (32247 px)
  - `project-375-light.png` diff box [12, 641, 363, 807] (10930 px)
  - `project-content-1280-dark.png` diff box [8, 224, 1263, 775] (32121 px)
  - `project-content-1280-light.png` diff box [16, 224, 1242, 761] (17172 px)
  - `run-peek-featured-1280-dark.png` diff box [16, 131, 1085, 800] (16633 px)
  - `run-peek-featured-1280-light.png` diff box [16, 131, 1085, 800] (17097 px)
  - `runs-1280-dark.png` diff box [17, 131, 1243, 800] (31496 px)
  - `runs-1280-light.png` diff box [17, 131, 1243, 800] (32584 px)
  - `runs-375-light.png` diff box [209, 272, 362, 794] (295 px)
  - `runs-b-hard-banner-1280-dark.png` diff box [17, 237, 1243, 795] (27308 px)
  - `runs-b-hard-banner-1280-light.png` diff box [17, 237, 1243, 795] (28208 px)
  - `runs-b-soft-banner-1280-light.png` diff box [17, 215, 1243, 800] (28309 px)
  - `runs-ev-1280-dark.png` diff box [17, 131, 1243, 800] (31496 px)
  - `runs-ev-1280-light.png` diff box [17, 131, 1243, 800] (32584 px)
  - `runs-ev-cap-1280-light.png` diff box [17, 155, 1243, 791] (31542 px)
  - `runs-ev-on-1280-light.png` diff box [17, 155, 1243, 791] (31542 px)
  - `system-1280-dark.png` diff box [17, 153, 1206, 711] (8684 px)
  - `system-1280-light.png` diff box [17, 153, 1206, 711] (8900 px)
  - `system-b-410-1280-light.png` diff box [17, 259, 1206, 619] (8313 px)
  - `system-purge-running-1280-light.png` diff box [908, 40, 916, 57] (136 px)
  - `trace-1280-dark.png` diff box [16, 241, 906, 618] (3956 px)
  - `trace-1280-light.png` diff box [16, 241, 906, 618] (3940 px)
  - `trace-span-1280-dark.png` diff box [16, 241, 860, 618] (3754 px)
  - `trace-span-1280-light.png` diff box [16, 241, 860, 618] (3731 px)
- RULED: S1 on every project page = (a); stale baselines = (b) "stale before 0.6.0".
- E3b-2 (in progress, see remint-58.md): clock-mask patch kept OUTSIDE the tree until it lands with the re-mint (it
  turns 12 old baselines red); next: narrow the clock rule (not `\d+ ms` on key health), re-capture, vision per group,
  re-mint (a)+(b) confirmed, the 54 sidebar-only re-check; then chunk F.
- [ ] E3 (next): reach G5 screens (stubbed answers, the parity stubs) + darwin baselines; re-mint the released screens
  whose only change is the nav item, vision-checked one by one.
- (old) NEXT: chunk E (Playwright journeys, axe, darwin baselines incl. re-minting released screens for the new nav item).
- (old) NEXT (D rest): S6 System sections (OpenTelemetry ingest KPIs + decode line + per-project table + root sweep line;
  project deletes table + vacuum callout; serve key rows), S7 audit summaries, unit tests, parity; then chunk E.
- D23 (S5): "Load more" (the released AgentPage pager) appears only while the price table has a next page; the sketch
  draws one page and the count line only.
- D24 (S5 form): "Must be 1,000,000 or less." for a price over the maximum and "Enter the model name." for an empty
  model (no drawn copy; the alert's body already names the range).
- D25 (S5 import): a refusal the contract does not list shows the released problem title and detail in the same alert.
- RULED (S5 "Updated by", another gap §21.11 missed): closed server-side — `model_prices.updated_via text NOT NULL
  DEFAULT 'manual' CHECK (updated_via IN ('manual','import'))` in 0010 (the down file drops the table: nothing to add);
  applyImport writes 'import', setPrice 'manual'; the list serves `updatedVia`; the cell reads "Import ({name})".
  Readers of model_prices checked: only `src/prices/store.ts` (COLS shared by list / get / pricesFor / setPrice /
  delete; pricesFor ignores the column). migrate-0010's D16 test now allows the second server-made CHECK.
  D23–D25 and the nav icon RULED accepted. Baselines: darwin minted locally in E; Linux from the CI artifact.
- (was) Q (S5 "Updated by"): the sketch's "Import (Ana Lima)" needs the server to record that a price came from an import —
  not served, not in §21.11. Close it server-side (a column on model_prices, set by applyImport) or accept the name only?
- Released visual baselines with the sidebar change (new Admin item "Model prices") must be re-minted in chunk E.
- D19 (S4 drawer head): the sketch's OTLP span-detail override drops the drawer title, close button and Details | Content
  tabs; the build keeps the released drawer head and tabs (Content holds OTLP prompts when content is on). For the owner.
- D20 (S4 page title): the sketch's h1 is empty for an OTLP run (agent id null); the build shows the released fallback,
  the run's name. For the owner.
- Q1 RULED (b, moved not duplicated); Q2 RULED (a, limited to `GET /api/projects/:id`) — a narrowing of D19's hiding
  for the picked design: record in the implementation record.
- Q1 (was OPEN) (S1 loading / error states): the OTLP block comes in the project answer, and the page already shows its
  released page-level skeleton / problem block while that answer is pending or failed, so the section-level skeleton and
  "OpenTelemetry status is not available" block are unreachable. Options: (a) keep, record as a deviation; (b) a separate
  `GET /api/projects/:id/otlp` read so the section loads and fails on its own (as drawn).
- Q2 OPEN (S1 "project being deleted"): the sketch draws "This project is being deleted / {name} ({id}) was deleted {rel}…",
  but 9.2 (Done-when 13, clarification 11) answers a queued project's routes exactly as a missing project's 404, with no
  name or time. Options: (a) the 404 problem for a queued project carries `code: PROJECT_DELETING` + name + queuedAt
  (changes the "as for a missing project" rule); (b) don't build the state, record the deviation.
- D5 (S6 Project column): System OTLP rows also carry the project `name` (the sketch shows names, the answer had ids only).

## Commits
- `1cef160` feat(console): serve the OTLP rejection split, install total, waiting cost, root sweep counts and purge progress for the reach screens (9.4)
- `c523362` feat(console): unpriced OTLP models list and the import preview's changed models (9.4)
- `2fe09b4` feat(console): run source and service name, trace span total, per-span OTLP loss counts incl. nesting too deep (9.4)
- `e71c92c` docs: 9.4 progress — server read additions done, rulings recorded (9.4)
- `7f6e1d2` feat(console): project page OpenTelemetry section (S1) and serve keys in the keys table and dialogs (S2) (9.4)
- `ab5bb4f` docs: 9.4 progress — S1 and S2 built, parity next, two open questions (9.4)
- `869b0e3` feat(console): OpenTelemetry numbers get their own read; the project read names a project being deleted (9.4)
- `7eb87dd` docs: 9.4 S1/S2 parity evidence (56 legs) and progress (9.4)
- `8484ad6` docs: 9.4 progress — S3 and S4 built, the Key-row ruling in the parity notes (9.4)
- `97f2a25` Merge branch 'console/9.3-server-serve' into console/9.4-web-reach
- `569a2af` docs: 9.4 S3/S4 parity evidence (32 legs) and progress (9.4)
- `0c3d2b4` docs: 9.4 S6 vision pair (9.4)
- `3a8b303` feat(console): System OpenTelemetry ingest and project deletes sections, serve key rows (S6), price and serve-key audit rows with their targets (S7) (9.4)
- `d3427c0` feat(console): model prices record how they were written; Updated by reads Import ({name}) for imported prices (9.4)
- `d48efaa` fix(console): the import dialog's parts sit straight in the dialog body (its gap), S5 dialog parity evidence (9.4)
- `c00ce42` feat(console): Model prices page with the add, edit, delete and import dialogs and the unpriced models list (S5, X3) (9.4)
- `c10fa86` feat(console): OpenTelemetry error groups (S8) and the two-meter budget card (S9); error groups serve their source (9.4)
- `f8e3ce8` feat(console): OTLP runs in the runs list (S3) and the OTLP trace page (S4), runs serve their first unpriced model (9.4)

## Chunk F1 — query plans on the full year seed (one run)

`bench/reach-plans.ts`, database `b94_plans_1798159881189` (left for the operator), Node v24.24.0, seeded in 56 s:
A2 `full` (10 projects, 365 days) + the OTLP layer → **1,795,880 spans, 679,615 usage rows, 0 content
rows** (the A2 content leg is off: no 9.4 read touches `content`), 256,000 OTLP spans, 7,500 unpriced OTLP usage
rows, 20,000 spans waiting for a root, 2,501 prices, 4,015 `otlp_daily` rows; 1050 MB.
The reads ran through the shipped functions (a recording pool), then each SELECT was EXPLAINed (ANALYZE, BUFFERS).
**Gate: no Seq Scan on spans, usage or content — 0 found.** Seq Scans only on small tables: `model_prices` (2,501 rows,
26 blocks: the keyset uses `COLLATE "C"`, which the default-collation primary key can't serve; 0.5 ms), `projects`,
`project_purge`. X3's 30,178 buffer hits = the `NOT EXISTS` price probe per unpriced row (7,500 rows, 15.4 ms); bounded
by the partial index `usage_unpriced_otlp` (30 days of unpriced OTLP rows only).

| read | statement | plan nodes | buffers (hit/read) | time |
|---|---|---|---|---|
| X3 unpriced models (gap 1) | `SELECT u.model, count(*) AS calls, sum(u.input_tokens +…` | Index Only Scan usage_unpriced_otlp on usage; Seq Scan on project_purge; Bitmap Heap Scan on model_prices; Bitmap Index Scan model_prices_pkey | 30178/0 | 15.39 ms |
| S5 prices page 1 | `SELECT model, input_per_mtok::text, output_per_mtok::te…` | Seq Scan on model_prices | 26/0 | 0.47 ms |
| S5 prices page 3 (keyset) | `SELECT model, input_per_mtok::text, output_per_mtok::te…` | Seq Scan on model_prices | 26/0 | 0.48 ms |
| S5 prices count | `SELECT count(*)::text AS n FROM model_prices…` | Seq Scan on model_prices | 26/0 | 0.11 ms |
| S5 import preview (gap 9, 2,000 models) | `SELECT model, input_per_mtok::text, output_per_mtok::te…` | Seq Scan on model_prices | 26/0 | 0.27 ms |
| S1 project OTLP (gaps 2, 3, 4) | `SELECT coalesce(sum(spans) FILTER (WHERE day = $2::date…` | Index Scan otlp_daily_day on otlp_daily | 6/0 | 0.02 ms |
| S1 project OTLP (gaps 2, 3, 4) | `SELECT (SELECT count(*) FROM spans WHERE project_id = $…` | Index Only Scan spans_otlp_waiting on spans; Index Only Scan usage_otlp_waiting on usage; Index Scan otlp_daily_day on otlp_daily | 13/0 | 0.14 ms |
| S1 project OTLP (gaps 2, 3, 4) | `SELECT s.attrs->>'service.name' AS name FROM spans s WH…` | Index Scan spans_runs on spans | 1430/0 | 1.74 ms |
| S6 System OTLP (gaps 2, 12) | `WITH t AS (SELECT * FROM otlp_daily WHERE day = $1::dat…` | Seq Scan on projects; Index Scan otlp_daily_day on otlp_daily; Index Only Scan spans_otlp_waiting on spans; Index Only Scan usage_otlp_waiting on usage | 71/0 | 1.57 ms |
| S6 System OTLP (gaps 2, 12) | `SELECT coalesce(sum(spans), 0) AS n FROM otlp_daily WHE…` | Index Scan otlp_daily_day on otlp_daily | 3/0 | 0.01 ms |
| S3 runs list (gaps 4, 5) | `SELECT s.span_id, s.trace_id, s.parent_span_id, s.name,…` | Index Scan spans_runs_prod on spans; Index Scan spans_pkey on spans | 21/0 | 0.05 ms |
| S3 runs list (gaps 4, 5) | `SELECT s.span_id, s.trace_id, s.parent_span_id, s.name,…` | Index Scan spans_received on spans; Index Scan spans_pkey on spans | 1537/0 | 1.19 ms |
| S3 runs list (gaps 4, 5) | `SELECT s.run_id, count(*) FILTER (WHERE s.kind = 'model…` | Index Scan spans_trace on spans; Index Scan spans_pkey on spans | 603/0 | 2.08 ms |
| S3 runs list (gaps 4, 5) | `SELECT run_id, sum(input_tokens + cache_read_tokens + c…` | Index Scan usage_run on usage | 390/0 | 0.35 ms |
| S3 runs list (gaps 4, 5) | `SELECT DISTINCT ON (s.run_id) s.run_id, s.kind, s.name,…` | Index Scan spans_trace on spans | 603/0 | 2.8 ms |
| S3 runs list (gaps 4, 5) | `SELECT count(*) AS n FROM (SELECT 1 FROM spans s WHERE …` | Index Scan spans_runs on spans; Index Scan spans_pkey on spans | 20/0 | 0.01 ms |
| S4 trace past the cap (gap 6) | `SELECT s.span_id, s.trace_id, s.parent_span_id, s.name,…` | Index Scan spans_pkey on spans | 4/0 | 0.01 ms |
| S4 trace past the cap (gap 6) | `SELECT r.span_id, CASE WHEN p.kind IN ('run', 'tool') T…` | Index Scan spans_trace on spans; Index Scan spans_pkey on spans | 154/0 | 0.35 ms |
| S4 trace past the cap (gap 6) | `SELECT span_id, parent_span_id, run_id, kind, name, sta…` | Index Scan spans_trace on spans | 154/0 | 1.71 ms |
| S4 trace past the cap (gap 6) | `SELECT span_id, provider, model_id, model, input_tokens…` | Index Scan usage_pkey on usage | 1380/0 | 6.76 ms |
| S4 trace past the cap (gap 6) | `SELECT run_id, count(*) FILTER (WHERE kind = 'model') A…` | Index Scan spans_trace on spans | 154/0 | 1.18 ms |
| S4 trace past the cap (gap 6) | `SELECT run_id, sum(input_tokens + cache_read_tokens + c…` | Index Scan usage_run on usage | 3/0 | 0.01 ms |
| S8 errors by source | `SELECT kind, CASE s.kind WHEN 'tool' THEN coalesce(s.at…` | Index Scan spans_received on spans | 1537/0 | 0.92 ms |
| S8 errors by source | `SELECT span_id, trace_id, kind, name, error_code, start…` | Index Scan spans_received on spans | 1537/0 | 0.79 ms |
| S8 errors by source | `SELECT s.span_id, s.parent_span_id, s.run_id, s.kind, s…` | Index Scan spans_trace on spans; Index Scan spans_pkey on spans | 63/0 | 0.05 ms |
| S8 errors by source | `SELECT 'run' AS kind, name, 'ABANDONED' AS error_code, …` | Index Scan spans_received on spans | 651/0 | 0.22 ms |
| S8 errors by source | `SELECT count(*) AS n FROM (SELECT 1 FROM spans s WHERE …` | Index Scan spans_received on spans | 1537/0 | 0.56 ms |
| S9 spend (allSpentUsd) | `WITH b AS (SELECT date_trunc('month', coalesce($2::time…` | Seq Scan on projects; Index Only Scan usage_received_cost on usage | 139/0 | 1.36 ms |
| S6 purge rows (gaps 14, 15) | `SELECT q.project_id, p.name, q.queued_at, q.last_error,…` | Seq Scan on projects; Seq Scan on project_purge | 2/0 | 0.01 ms |
| S6 root sweep waiting (gap 13) | `SELECT count(*) AS n FROM spans s WHERE s.run_id LIKE '…` | Index Only Scan spans_otlp_waiting on spans; Index Only Scan project_purge_pkey on project_purge | 47/0 | 1.77 ms |

## Chunk F2 — break round, server leg (25 mutations, `mutations.json`, runner build-9.3/run-breaks.py)

Results in `breaks-results.json`: **21 red, 4 green** (git clean after: every file restored, hash-checked).
Green (a test is missing; each gets a test that fails on the mutation, then a re-run):
- `a1-purge-row-no-name`: the test's project name equals its id, so serving the id passes → rename the project in
  project-deleting.test.ts before the queue and assert that name.
- `a1-sweep-waiting-includes-purging`: no test has a project being purged with spans still waiting → add one to
  otlp-root-race (or read-system): `lastPass.stillWaiting` leaves the purged project's spans out.
- `a2-service-name-for-steward-runs`: Steward roots carry no `service.name`; add a Steward run whose attrs hold a
  `service.name` key and assert `serviceName: null` (the column is OTLP-only by contract).
- `c-error-run-groups-not-split`: failed RUNS with the same name and code from both sources are not covered (only
  span groups are) → add to otlp-errors.test.ts.
Second leg: the 4 server survivors re-run after their tests (project-deleting: a project name that is not its id;
otlp-root-race: "still waiting" leaves out a project being deleted; otlp-reads: a Steward run with a `service.name` key;
otlp-errors: run groups split by source) → 4 red. Web leg, 19 mutations → 18 red, 1 green (`b-empty-ignores-rejected`:
no case had refusals only) → reach.test.ts gains it → red. **Final: 44 mutations, 44 red** (`breaks-results.json`).

## Break entries (seed, grows per step)
- B: reasons say "invalid ids" (the sketch words) → reach.test red
- B2: PROJECT_DELETING on every project route (not only GET /:id) → project-deleting-name red
- B2: PROJECT_DELETING check before the session check (hook order) → project-deleting-name red (401 leg)
- B2: extra member (e.g. queuedRows) in the PROJECT_DELETING body → project-deleting-name red
- B2: project answer still carries `otlp` → otlp-stats red
- B2: section ignores the own read's error (no problem block) → reach.test red
- C: `unpricedModel` folded as the last name instead of the first → subtree.test red
- C: OTLP tag missing / service.name title → reachTrace red
- C: OTLP span detail falls back to the released fields → reachTrace red
- C: kindWord without 'span (OpenTelemetry)' → reachTrace red
- C: Add-price link shown to members → reachTrace red
- C: drop `source` from the error-group GROUP BY → otlp-errors red (one mixed group)
- D: drop rejectedMismatch from the Rejected sum → reachSystem red; serve row shows 0 instead of — → reachSystem red
- D: price audit without a target → prices-routes red; cache-only change summary empty → reachSystem red
- D: applyImport writes updated_via 'manual' → prices-routes red; setPrice leaves 'import' → prices-routes red
- D: "Updated by" ignores updatedVia → reachPrices red
- D: `?add=` opens the dialog for members → reachPrices red
- D: client check skipped (PUT with -2.5) → reachPrices red
- D: 404 on delete shown as an error → reachPrices red
- D: size check after upload → reachPrices red (POST made)
- C: budgetSplit for allSpentUsd == spentUsd → reachBudget red (released card replaced)
- C: hard marker 2 px / missing limit keeps its marker → reachBudget red
- B: hard-limit callout without the `allSpentUsd > spentUsd` check → reach.test red
- B: OTLP-off still renders the cards → reach.test red
- B: serve key once dialog keeps the exporter snippet → reach.test red
- B: serve row health from `healthCell` (ingest health) → reach.test red
- A1: write `rejectedInvalid: m.rejected.length` (mismatch counted as invalid) → otlp-stats, a4-otlp red
- A1: project read drops `installToday` / `spansPerDayTotal` → otlp-stats red
- A1: sweeper `lastPass` set before the pass commits (a failed pass keeps counts) → otlp-root-race red
- A1: sweep `waiting` count includes projects being purged → (needs a test: add in F if green)
- A1: purge `rowsLeft` without greatest(0, …) → project-deleting red (260,000 purged of 250,000)
- A1: `retrying` true for EPURGE_VACUUM_DENIED → project-deleting, project-purge-cursor red
- A1: queue route stores 0 rows → project-deleting red
- A1: drop index `usage_otlp_waiting` from 0010 → otlp-waiting-plan red
- A2: unpriced list includes budgeted (Steward) usage → prices-unpriced red
- A2: unpriced list ignores `provider/model` price rows → prices-unpriced red
- A2: unpriced list keeps projects being deleted → prices-unpriced red
- A2: drop `usage_unpriced_otlp` → prices-unpriced (EXPLAIN) red
- A2: preview `changes` not capped at 200 / not sorted → prices-unpriced red
- A2: `source` from any attr (always 'steward') → otlp-reads red
- A2: `serviceName` for Steward runs (no source check) → (Steward runs carry no service.name: likely green; retarget)
- A2: `spanTotal` = page length → read-trace red (5,101)
- A2: per-span tooDeep not counted (decoder passes the batch counter) → otlp-reads red
- A2: `otlp` loss field on non-OTLP spans → otlp-reads red

## Chunk G — release prep and full suites
- 0.7.0 versions, image tag, docs ("Reach screens (0.7.0)", 0.6.0 → 0.7.0 upgrade), CHANGELOG, the plan's implementation
  record, `pr-body.md`.
- Full suites: server 145 files / 1,387 tests (Node 24.24.0, PG log on), web unit 58 / 496, vue-tsc both, g1 0 hits,
  SDK check (Node 24.12.0) 81 files / 953 + 1 skipped. Playwright full run: 9 failures → fixed (8 × axe
  scrollable-region-focusable at 375 on the new tables: `v-scroll-focus` added; the shell nav test gains "Model prices");
  re-runs: chromium fixes 77 passed, g6 312 passed, live 45 passed.
- RULED: the unpriced-models read open to members, accepted (a deviation in the PR body). Pinned by the roles-matrix
  row (`member`) and prices-unpriced's member reads; the mutation route role → `admin` gives 4 failed tests.
- One clean Playwright pass (owner's request): head `df3806c`, fresh build, all projects in one invocation, tree clean
  before and after: 1,816 tests — 1,711 passed, 0 failed, 0 flaky, 105 skipped (vision pairs, `VISION` unset), 0 did not
  run (g6 312, live 45), 25.6 min.
- RULED (D22, owner): add the stop sentence. Only in "Over the hard limit", the two-meter card's note starts with the
  released card's sentence ("Model calls are stopped for apps using the budget guard, until the limit is raised or the
  month ends (UTC).") and the OpenTelemetry sentence follows; other states unchanged; the limit list, the period line and
  the unpriced-calls callout stay dropped as the sketch draws. Built: `budgetSplit().stopped` + `STOP_SENTENCE`
  (src/otlp.ts), BudgetSplitCard's note; reachBudget.test.ts: the sentence in the hard state, absent in soft / ok /
  OpenTelemetry only. Break `s9-hard-stop-sentence-dropped` → red (45/45). Re-minted darwin `rc-budget-hard-1280-light`
  only (vision: the only change is the sentence, the content below one line lower; the other rc-budget baselines kept).
  Parity `parity-d22/`: 4 legs, 0 overlaps / clipped / overflow, min contrast 5.91, the one copy diff = the ruling.
  Gates: web unit 58 files / 498 tests, vue-tsc both clean, build, G1 0, g6 312 passed, live reach.spec 9 passed.
