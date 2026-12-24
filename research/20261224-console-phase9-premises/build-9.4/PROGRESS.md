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

### A2 — server read additions, part 2 (gaps 1, 4+5, 6, 7, 9, 12)
- [ ] gap 1 (X3): `GET /api/model-prices/unpriced` (member): usage rows with NULL cost, not budgeted (OTLP non-Steward), no price
      row, last 30 days, grouped by model: calls, tokens, lastSeen; top 100 by calls; partial index in 0010; EXPLAIN on a seeded DB;
      roles-matrix + A7 allow-list rows.
- [ ] gaps 4+5: `RunRow.source` ('steward' | 'otlp') + `serviceName` (root span attrs `service.name`; check the writer stores it, else
      store it on the root span under the allow-list); S1 project read `serviceNames` (most recent, bounded) if the sketch draws one.
- [ ] gap 6: `TraceResponse.spanTotal` when truncated (index-backed count; EXPLAIN on the full seed).
- [ ] gap 7: span detail `dropped` / `tooDeep` counts from `spans.attrs.otlp` (served on SpanRow).
- [ ] gap 9: import dry run `changes: [{ model, from, to }]` first 200 by name + totals.
- [ ] tests + break entries listed → commit(s).

### B — S1 project page OTLP section + S2 serve keys (key dialog scope radio, serve secret dialog), unit tests, vision parity
### C — S3 runs list OTLP tag/source/cost, S4 trace page (header, callout, span detail, cap), S8 errors, S9 budget card, unit tests, parity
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
- D5 (S6 Project column): System OTLP rows also carry the project `name` (the sketch shows names, the answer had ids only).

## Commits

## Break entries (seed, grows per step)
- A1: write `rejectedInvalid: m.rejected.length` (mismatch counted as invalid) → otlp-stats, a4-otlp red
- A1: project read drops `installToday` / `spansPerDayTotal` → otlp-stats red
- A1: sweeper `lastPass` set before the pass commits (a failed pass keeps counts) → otlp-root-race red
- A1: sweep `waiting` count includes projects being purged → (needs a test: add in F if green)
- A1: purge `rowsLeft` without greatest(0, …) → project-deleting red (260,000 purged of 250,000)
- A1: `retrying` true for EPURGE_VACUUM_DENIED → project-deleting, project-purge-cursor red
- A1: queue route stores 0 rows → project-deleting red
- A1: drop index `usage_otlp_waiting` from 0010 → otlp-waiting-plan red
