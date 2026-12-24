feat(console): eval runs with server-side gates, eval reads, gates, async purge and `migrate --down-to` — Console server 0.6.0 (phase 8, stage 8.2)

Stage 8.2 of `plans/20261223T132243Z-butler-console-v1-phase-8-plan.md` (approved r4), §13. Server half of Console 0.6.0; the screens come in 8.3, which releases `console-v0.6.0` and then SDK `v0.14.0`. Builds on 8.1 (`console/8.1-sdk-evals`, merged in for the `console/eval-contract` subpath the server validates with).

## What it does

- **Migration 0009** (expand-only): `eval_suites` (gate + ETag + who/when), `eval_runs` (immutable for the Console's role: a trigger refuses changing updates; kept forever), loose `eval_results` / `eval_case_details` (no FK; span retention / the approvals rule), `eval_purge_runs`; key scope `evals`; the partial index `spans_runs_prod`. `0009_evals.down.sql` is its exact inverse (schema diff empty, CI-tested).
- **`POST /v1/evals`** (inside `/v1`: key auth, the key's bucket; an `evals` key only, and it can do nothing else): the SDK's eval contract validates; one transaction in D17 order (`SET LOCAL log_parameter_max_length_on_error = 0`, the `evals:` project lock, `runKey` replay by the raw bytes' sha256 or `422 EVAL_RUN_MISMATCH`, caps `409 EVAL_LIMIT`, suite upsert, the baseline read before the insert, inserts). The verdict is the server's: one pure `computeVerdict` (D5/D6/D26); the run stores its gate snapshot.
- **Reads** for the picked sketch: suites (`runs30d`, `total`), suite (gate who/when, trend per run or daily buckets past 500, version comparison), runs, run, cases (failing first, `newlyFailing`, `runStored` by one grouped read, the trace-project rule), case history by `?id=`; the agent page's versions carry `lastEvals` (E8: newest run of that version on the gate's baseline ref, any verdict, never PR refs).
- **Reason texts in the design's wording** (ruling G7): "pass rate 86% is below the minimum 90%", "helpfulness mean 0.79 is below 0.80", "pass rate dropped 7 pts vs the baseline (max 5)", "5 cases fail that passed on the baseline", the no-baseline line as drawn; a score no case reports: "helpfulness mean: no case reports this score (minimum 0.80)"; the 8.1 contract fixture changed first; the /v1 answer, the stored run, Test this gate and the CLI print the same bytes (one test).
- **Fix (found by a flaky test):** Test this gate compares the judged run's time in SQL by its id; it went through a JS Date before (milliseconds), so a baseline received in the same millisecond vanished.
- **Eval runs hidden** by default on the runs list, error groups and per-version last run (the `spans_runs_prod` predicate text), with `includeEval=1`; runs and errors answer `evalRuns { count, capped, included }` in both states (capped at 1,000: "1,000+"; owner ruling G5); 0.5.0 cursors still decode.
- **Gates:** `PUT …/gate` (If-Match / `428` / `412 GATE_CHANGED` with the current gate, who and when; `If-None-Match: *` creates), `GATE_INVALID` names D5 fields only; **Test this gate** judges the last run and the 30 before it with the same verdict function, read-only. Audited `eval_gate_changed`, `eval_suite_deleted`.
- **Deletes:** suite (preview `{ runs, approxCases }`, If-Match) and project deletes queue runs; the jobs leader purges 25 runs per transaction (`FOR UPDATE SKIP LOCKED`, crash-resume). System `evalPurge { runs, approxCases, startedAt, waiting, lastError }`.
- **`steward-console migrate --down-to 0008`**: `CONSOLE_RUNNING` while a Console is connected (the presence connection 0.6.0 holds; `--force`), dump first (`pre-migration.0009-0008.<stamp>.dump` or `DUMP_REQUIRED`), audited `migrated_down`.
- **Owner-approved sketch additions (from the 8.3 build):** run rows carry `baselineReceivedAt` and the run answer's `baseline` its `receivedAt`; the run answer returns `aliasVersion`; `GET …/runs` takes `range`, `agent` + `version` and `limit` (1–100) with `total` per filter and the filters in the cursor (the trend's text table pages there). Every eval answer has a response schema in `read/schemas.ts`, parsed by the read and gate tests.

## How it was verified

- **Tests:** new `migrate-0009`, `migrate-down`, `evals-key-scope`, `evals-verdict`, `evals-validate`, `evals-v1` (contract fixture byte for byte, 20-way replay race, cap races, the p10/p10r3/p10r4 scenarios by name, Host-header URL, the PG-log leg), `evals-compat` (the real `steward-eval` child process), `evals-reads`, `evals-hidden`, `evals-e8` (EXPLAIN at a year), `evals-gates` (two admins → 200 + 412, a gate save among posts → whole snapshots, a suite delete among posts → no orphans, purge crash/SKIP LOCKED/leader hand-over, lastError, leak checks incl. the PG log).
- **Deliberate breaks: 61/62 red by a named test**, B11 red in global setup (`research/20261223-console-phase8-premises/build-8.2/{mutations,break-results}.json`; BG1–BG11 cover the 8.3 sketch additions and rulings G5, G7). Findings fixed red-first (B18b) or rewritten as real mutants (B02b, B10a).
- **CI:** the Console job restarts the action's Postgres with a log file and sets `STEWARD_TEST_PG_LOG` (a missing log fails the leak legs under CI); `console/deploy/compat-050.sh` runs the released 0.5.0 image: refusal on 0009 (item 1), then after `migrate --down-to 0008` it boots and serves the earlier data (item 22).

## Numbers (Mac laptop, Node 24.24, PG 17; `bench/evals.ts`, results in `build-8.2/bench-8.2.v24.24.txt`)

| | target | result |
|---|---|---|
| ingest ack p99 under 30 × 1,000-case posts | ≤ 500 ms | 63 ms (post p99 83 ms) |
| project delete request, 1× / 10× | < 10 s | 103 ms / 869 ms |
| purge batch max, 1× / 10× | ≤ 0.73 s (p13) | 193 ms / 171 ms |
| runs page 1 / error groups / version list / version detail, late shape 10× | p95 ≤ 300 ms | 28.5 / 47.8 / 22.6 / 11.4 ms |
| E8 version list / detail, 730,000 runs | p95 ≤ 300 ms | 14.5 / 6.8 ms |

## Gates

At the branch head (after the fold of the 8.1 merge; Node 24.24, `CI=true` with the PG-log leg): server `tsc` clean; server suite 109 files / 1,174 tests + content-scheduler 4/4 = 1,178; root `tsc` clean + 78 files / 862 passed, 1 skipped (the live-provider eval; with `STEWARD_TEST_PG` set, so the storage contract's Postgres leg runs); web `vue-tsc` clean.

## Notes for 8.3

The web always sends the real gate ETag (never `If-Match: *`); the runs/errors "N eval runs hidden" toggle maps to `includeEval=1`.
