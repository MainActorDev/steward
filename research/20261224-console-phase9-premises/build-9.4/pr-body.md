## Steward Console 0.7.0: the Reach screens, the server reads they need, and the release prep (phase 9, stage 9.4)

Plan: `plans/20261224T143000Z-butler-console-v1-phase-9-plan.md` §13c (stage 9.4). Screen spec: the picked sketch,
`sketches/console/screen-contract.md` §21 "Reach (G8) — phase 9 addendum" (variant A, plus the extra X3 "Unpriced
models"; X1, X2, X4 and X5 were not picked). Step log, decisions and every ruling:
`research/20261224-console-phase9-premises/build-9.4/PROGRESS.md`.

This branch sits on stage 9.3 (`console/9.3-server-serve`, PR #66), which sits on 9.2 (PR #65). Merge order: 9.2 → 9.3 →
9.4. It adds no migration of its own: its schema changes are edits to the unreleased `0010_reach` (and its down file).
**No tag is made here.** After the merge: tag `console-v0.7.0` first, then SDK `v0.15.0`, with the Releases linking
each other (plan §13 release order).

### What this PR does, in one paragraph
Console 0.7.0 accepts traces from apps that are not built on Steward (OpenTelemetry, stage 9.2) and has serve keys
(stage 9.3). This stage builds the web screens for both, 1:1 from the picked sketch: the project page's "Send traces
with OpenTelemetry" section, the serve scope in the key dialog, OpenTelemetry runs on the runs list and trace page, error
groups by source, a two-meter budget card, a Model prices admin page with a LiteLLM import and the list of unpriced
models, System's OpenTelemetry and project-delete sections, and the audit words. Where the sketch draws data the API did
not serve, the gap was closed on the server with tests (the owner's rule: never hide missing data with a stand-in).

### What changes

**Web (`console/web`), screens S1–S9 of contract §21**
- **S1, project page:** "Send traces with OpenTelemetry" on every project page below "Connect an app": the setup block
  when no span has arrived yet; once spans arrive, spans today against the limit, rejected spans by reason, spans and cost
  waiting for their root, and the callouts (Steward exporter seen, daily limit reached, install-wide limit, Steward apps
  stopped at the hard limit while OpenTelemetry apps keep running). "OpenTelemetry is off on this Console" when it is off.
- **S2, keys:** a third scope, **serve**, in the create dialog; the shown-once dialog for a serve key explains what it is
  for and has no exporter snippet; a serve key's row shows "Last used" instead of ingest health.
- **S3, runs list:** an OpenTelemetry run shows its `service.name` and an **OTLP** tag; its cost is "—" when a call had no
  price (the tooltip names the model); "+N" says how many calls are not counted. Steward runs are unchanged ("unpriced").
- **S4, trace page:** Source and Spans in the header; "Sent with OpenTelemetry" (no live view, budget stop or approvals);
  past 5,000 spans, how many the trace has; an OpenTelemetry span's detail shows its stored attributes, what was dropped or
  cut, the exception, and "Cost unknown: no price for {model}" with **Add a price for {model}** (admins).
- **S5, Admin → Model prices** (`/admin/prices`, new nav item): the price table (100 a page, Load more), add / edit / delete
  (admins), **Import** a LiteLLM file (32 MB client check, a dry-run preview with the changed models before → after, then
  Apply), and **Unpriced models (30 days)** (extra X3).
- **S6, System:** **OpenTelemetry ingest** (five KPIs, the decode pool line, a per-project table, the root sweep's last
  pass) and **Project deletes in progress** (name, rows left, retrying, needs a manual VACUUM); serve keys in the key list.
- **S7, audit log:** words and summaries for price changes, imports, queued and finished project deletes, serve keys.
- **S8, errors:** a failed OpenTelemetry span is a group of kind `span` with its `error.type`; groups are split by source.
- **S9, budgets:** with OpenTelemetry spend this month, the card shows two meters, **All spend** (soft limit: alerts) and
  **Stoppable spend (Steward apps)** (hard limit: the stop). Over the hard limit, the note starts with the released
  card's stop sentence (owner ruling, D22 under Deviations).

**Server reads that close the sketch-vs-API gaps** (contract §21.11; each with schema tests, roles tests on new `/api`
routes, a check of every existing reader of a new column, and deliberate breaks)
1. `GET /api/model-prices/unpriced` (members read, like the price list): OpenTelemetry model calls of the last 30 days with no cost and no price row,
   by model, top 100 by calls, with calls, tokens and last seen; read through a new partial index `usage_unpriced_otlp`.
2. `otlp_daily` counts rejected spans in two classes, **invalid** and **project mismatch** (`0010` edited, with its down
   file and the migrate test).
3. The project's OTLP block serves `caps.spansPerDayTotal` and today's install total (the install-limit callout).
4. + 5. `RunRow.source` (`steward` | `otlp`) and `serviceName` (the root's resource `service.name`, OpenTelemetry runs only;
   already stored by 9.2's mapper, so no writer change); the project read serves up to 3 recent `serviceNames`.
6. `TraceResponse.spanTotal`: the trace's span count past the 5,000 cap (the existing subtree statement counts it).
7. `SpanRow.otlp { droppedAttributes, truncatedValues, nestedTooDeep }` on OpenTelemetry spans that lost something.
9. The import dry run returns the changed models (first 200 by name) with before → after; the counts stay totals.
12. System serves each project's **cost waiting** (dollars, as the sketch draws).
13. The root sweeper keeps its last pass ("re-pointed N spans, M still waiting") and System serves it.
14. + 15. A purge row serves the (hidden) project's name, `rowsLeft` = max(0, queued − purged) from a new
    `project_purge.queued_rows` (stored at queue time), and `retrying` (a stored error other than the vacuum wait).
(Items 8, 10 and 11 were copy, built as the contract writes it.)

**Release prep (0.7.0):** `console/server` and `console/web` at `0.7.0`; the default image in `compose.yml` and
`.env.example`; `docs/console.md`: "Reach screens (0.7.0)", the 0.6.0 → 0.7.0 upgrade and rollback, the install and
image-tag sections at 0.7.0; `CHANGELOG.md` entries for 9.4.

### Gaps §21.11 missed (found while building; closed on the server the same way)
1. **`unpricedModel` on a run row:** S3's tooltip names the model with no price; the run answer had no model name. Served
   as the first unpriced model of the run's subtree (byte order).
2. **Error groups by source (D21):** the errors answer did not say which groups came through OpenTelemetry; each group now
   carries `source`, and a Steward and an OpenTelemetry group with the same name and code stay apart.
3. **The price audit rows' target (D27):** they carried none; the sketch draws "model gpt-4o" and "model_prices". The set
   and delete rows now target the model, the import targets `model_prices`.
4. **"Updated by: Import ({name})" on S5:** nothing recorded whether a price came from an import. New column
   `model_prices.updated_via` (`manual` | `import`, CHECK) in `0010`; the only reader is `src/prices/store.ts`.
5. **The project name on System's OpenTelemetry rows (D5):** the answer had ids only; the sketch shows names.
6. **Per-span "nested too deep" (D6):** 9.2 counted it per batch only. The decoder now counts it per span and the mapper
   stores `attrs.otlp.nestedTooDeep` (spans stored before this build never show that line; none exist in a release).

### Deviations (each ruled on during the build; reasons in PROGRESS.md "Decisions")
- **D22, the budget card (owner ruling).** With OpenTelemetry spend in the month, the two-meter card replaces the whole
  released card (built 1:1; a new design replaces the whole container). The owner ruled to bring back the released stop
  sentence: **only in the "Over the hard limit" state**, the note starts with "Model calls are stopped for apps using
  the budget guard, until the limit is raised or the month ends (UTC)." and the OpenTelemetry sentence follows in the
  same note (the sketch's note has only the OpenTelemetry sentence). The other three lines of the released card **stay
  dropped**, as the sketch draws: the Soft limit / Hard limit list, the period line ("December 2026 (UTC) · resets …")
  and the "{n} of {m} calls this month have no price and are not counted." callout. A project with no OpenTelemetry
  spend keeps the released card. Pinned by unit tests (the sentence in the hard state, absent in the others) and a break
  entry; the hard-state darwin baseline `rc-budget-hard-1280-light` was re-minted after a vision check (the only change
  is the sentence, with the content below one line lower); parity `build-9.4/parity-d22/`.
- **D4** S1 says "{n} invalid", not the sketch's "{n} invalid ids": the class also holds bad times, text and spans past
  10,000 in one request; the tooltip lists what it covers.
- **Gap 1's read is open to members**, not admins only (the ruling said "admin read"): members see the Model prices
  page read-only, X3 list included, as the sketch draws for them; it serves model names and counts, no project data.
  Accepted by the owner. Pinned: the roles-matrix row is `member` (the test compares it with the registered route's role)
  and `prices-unpriced.test.ts` reads it with a member session; switching the route to `admin` turns 4 tests red.
- **D1** System's "Cost waiting" is a dollar amount per project (as drawn), not a count.
- **D3** `retrying` is false for the vacuum wait (`EPURGE_VACUUM_DENIED`): that row waits for an operator.
- **D7, D10** S1's hard-limit callout names the service only when there is exactly one; otherwise the contract's generic
  wording. **D9** the callouts follow the sketch's code order. **D11** the "Rejected today" tooltip text. **D12** a serve
  key never used shows "—". **D14** "ingest: Create key" (the sketch's spacing is a rendering defect).
- **D15** S4's note without a service name: "From an app without the Steward SDK: no live view, budget stop or approvals
  for this run." **D16** "+N" reads "(N calls not included)". **D17** "Add a price" links to `/admin/prices?add={model}`,
  which opens the add dialog. **D18** an OpenTelemetry span's detail shows only the drawn fields. **D19** the released
  drawer header and Details | Content tabs stay (the sketch only redrew the body). **D20** the page title keeps the
  run-name fallback.
- "—" for an unknown cost only on OpenTelemetry runs; Steward runs keep "unpriced" (released screens unchanged).
- **D23** S5 shows "Load more" only while there is a next page. **D24** form errors "Must be 1,000,000 or less." and
  "Enter the model name." (not drawn). **D25** an import refusal the contract does not list shows the server's title and
  detail. The nav item uses the `ChartColumn` icon (`DollarSign` is Budgets').
- **D26** a price change's audit summary lists cache read / write too when they changed. **D28** a purge row with nothing
  left shows "—"; the OpenTelemetry Project cell's tooltip is the project id. **D29** "last run —" before the first sweep.
- **Table headers stay 12 px** on every table (the sketch's 14 px numeric headers are a stylesheet side effect; released
  tables have used 12 px since phase 3).
- **S1 on every project page**, including projects with no OpenTelemetry data (variant A's setup path; owner ruling).
- **Query-plan bench:** the A2 seed has no OpenTelemetry data, so `bench/reach-plans.ts` adds an OpenTelemetry layer; two
  System statements are EXPLAINed as copies of the shipped SQL (the System read needs all its dependencies). Both accepted.

### Released screenshots re-minted (darwin)
113 of the 141 released darwin baselines were re-minted after group vision checks (`build-9.4/remint-58.md`), and 36 new
9.4 baselines were added (177 in all). No released screen changed unintentionally:
- 54 differ only in the sidebar: **Model prices** (new) and, on baselines minted before 0.6.0, **Evals** (released in 0.6.0);
- 5 project screens show the new S1 section (intended 9.4 content);
- 28 had clock text outside the masks (eval times, the System p95, a backup file's date, "Revoked <date>"): the G5 capture
  now masks clock-like text on those screens only;
- 26 were stale before 0.6.0 (the runs list's narrower agent column, the grey "+1" in the span tree, the agents "Last
  eval" column — all already in 0.6.0).
Linux baselines come from the CI artifact after a vision check, as in phase 8.

### Verification
- **Server full suite** on Node 24.24.0 (`--maxWorkers=2`, `STEWARD_TEST_PG` and `STEWARD_TEST_PG_LOG` set, PostgreSQL 17):
  **145 files, 1,387 tests, all green, none skipped**; `tsc --noEmit` clean.
- **Web:** `vue-tsc` on `tsconfig.json` and `tsconfig.node.json` clean; unit tests **58 files, 496 tests** green; `vite build`
  green; G1 token gate (`scripts/g1.sh`) **0 hit lines**.
- **Playwright** (built app served by the Console, seeded PostgreSQL 17, macOS, 2 workers), all projects: the full run
  (1,816 tests, 24.7 min) found **9 failures**, all fixed in this PR:
  - 8 × G4 axe `scrollable-region-focusable` at 375 px on the new tables (prices, unpriced, import preview, System
    OpenTelemetry and purge tables): their wrappers lacked the released `v-scroll-focus` directive (focusable only while
    they overflow). Added; the 77 G4 reach tests and the nav test re-run green.
  - the shell's nav test listed the released Admin items; it now expects "Model prices".
  - After the fix: `chromium` failures re-run green; `g6` (G5 + G6, darwin) alone **312 passed**; `live` (journeys incl.
    `reach.spec.ts` with axe) alone **45 passed**. The `live` project did not run in the full run because it depends on
    `chromium`, so it was run on its own. 105 tests are skipped by design: the vision-pair specs run only with `VISION`
    set (`vision`, `agents-vision`, `approvals-vision`).
- **Playwright, one clean pass after the last fix** (head `df3806c`, a fresh `vite build`, all projects in one
  invocation, no code change during the run, the tree clean before and after; gated on Playwright's own output):
  **1,816 tests: 1,711 passed, 0 failed, 0 flaky, 105 skipped, 0 did not run** (25.6 min). `g6` (G5 + G6, darwin) 312,
  `live` 45, the rest `chromium`. The 105 skipped are the vision-pair specs, which run only with `VISION` set
  (`agents-vision` 50, `approvals-vision` 41, `vision` 14).
- **After the D22 change** (the stop sentence): web unit suite 58 files, 498 tests green; `vue-tsc` on both configs clean;
  `vite build` green; G1 0 hit lines; `g6` 312 passed (with the re-minted hard-state baseline); `live` `reach.spec.ts`
  9 passed.
- **SDK:** root `CI=true npx pnpm@10.34.10 check` on Node 24.12.0: **81 files, 953 passed, 1 skipped** (the PostgreSQL
  storage-contract leg, as on `main`).
- **Query plans** (`bench/reach-plans.ts`, one run on the A2 full year seed plus an OpenTelemetry layer: 1,795,880 spans,
  679,615 usage rows, 1,050 MB): every 9.4 read EXPLAINed (ANALYZE, BUFFERS) through the shipped functions; **no Seq
  Scan on spans, usage or content**. Slowest: the unpriced-models list, 15.4 ms (index-only on `usage_unpriced_otlp`).
  Table: `build-9.4/PROGRESS.md` "Chunk F1"; raw: `build-9.4/plans-results.json`.
- **Deliberate breaks: 45/45 red** (25 server, 20 web; `build-9.4/mutations.json` from `make-mutations.py`, runner
  `build-9.3/run-breaks.py`, results `build-9.4/breaks-results.json`; each restored in a `finally` with a SHA-256 check).
  The first round's 5 survivors each got a test that fails on its mutation; the 45th is the D22 stop sentence.
- **Vision parity** against the sketch, chunk by chunk (and `parity-d22` for the D22 ruling) (overlaps, clipped cells, contrast and copy, with numbers per leg;
  the widths and themes of each screen are listed in each folder): `build-9.4/parity-b2`, `parity-c2`, `parity-c3`,
  `parity-d1`, `parity-d3`.

### Not in this PR
- Tags and releases (`console-v0.7.0`, SDK `v0.15.0`): after the merge.
- The `FOLLOW-UPS.md` entry (r4, R6) lands with the 0.7.0 release follow-up PR (plan §17).
