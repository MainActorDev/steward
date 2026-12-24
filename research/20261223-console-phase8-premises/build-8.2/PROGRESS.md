# Stage 8.2 — Console server (evals) — PROGRESS

Branch `console/8.2-server-evals` (from 8.1 head 963cca6). Plan: `plans/20261223T132243Z-butler-console-v1-phase-8-plan.md` r4 §13 (items 1–28).
Copy kept at `research/20261223-console-phase8-premises/build-8.2/PROGRESS.md` (in the worktree).
Rules: Node 24.24; vitest `--maxWorkers=2`, targeted files only until chunk G; `timeout N` on every blocking command;
DBs prefixed `b82_` (never dropped by the builder); stop Postgres at the end of each chunk; commit per step gated on
vitest's own exit status (output to a file, grep afterwards); never stage bin/*.ts mode changes.

## Chunk plan (~25 min each, grouped by §13 Done-when items)

- **A — schema + down step + key scope** (items 1, 5, 11, 17, 22, 23, 24)
  - A1 migration `0009_evals.sql` (from draft r4) + `0009_evals.down.sql`; E8 index `eval_runs_versions` widened to
    `(project_id, suite, agent_id, agent_version, git_ref, received_at DESC)` (owner-approved addition 2);
    `listMigrations` skips `*.down.sql`; migration pins moved 8 → 9 (readyz `migrations: N`, pre-migration dump name);
    `migrate-0009.test.ts` (CHECK widened, trigger refuses changing UPDATE / no-op passes, ETag default, loose case tables).
  - A2 `steward-console migrate --down-to <id>` (`src/db/migrate-down.ts` + cli): `MIGRATION_NO_DOWN`, presence guard
    `CONSOLE_RUNNING` (presence client `application_name='steward-console presence'` + `pg_advisory_lock_shared`; also any
    `steward-console%` session) + `--force`, dump via `dumpTo()` named `pre-migration.0009-0008.<stamp>.dump`
    (`--dump-to <dir>` / `--no-dump`), down files in one tx under MIGRATION_LOCK_KEY, `evals` keys listed in log + audit
    row `migrated_down`; schema round trip test (pg_dump --schema-only 0008 vs 0009-up-then-down identical).
  - A3 presence client opened at boot in `main.ts` (kept for the process lifetime, closed on drain).
  - A4 `evals` key scope: key create body `scope: 'ingest'|'evals'`; every released `/v1` route refuses an `evals` key
    `403 KEY_SCOPE` (events, budget, approvals, agents); keys list shows scope.
- **B — POST /v1/evals** (items 2, 3, 4, 6, 7, 8, 13, 15, 16; additions 9, 10)
  - `src/evals/validate.ts` (D1 limits, U+0000/surrogates, secrets D9 `EVAL_SECRET` with path+class, free-text redaction,
    `path` on problems), `src/evals/verdict.ts` (ONE pure verdict function: D5 rules, D26 baseline, reasons + plurals,
    wire names `maxPassRateDrop`, `onMissingBaseline`), `src/evals/store.ts` (D17 order: SET LOCAL
    log_parameter_max_length_on_error=0 → `evals:`+project advisory lock → run_key replay/422 on raw-body sha256 →
    caps (100 suites, 2,000 runs/UTC day) → suite upsert → gate + alias → version + baseline reads → run/results/details
    inserts → last_run_at), `src/evals/routes-v1.ts` (`evals` scope only; `ingest` key → 403 KEY_SCOPE), answer shape per
    `contracts/evals/v1/answer.json`; post.json accepted byte for byte; 20-way race, caps race, p10/p10r3/p10r4 scenarios as
    named tests; PG-log grep (marker + `Failing row` + DETAIL) per eval table.
- **C — /api reads** (items 9 reads, 14, 20, 21, 25, 27; additions 2, 3, 4, 5-read, 7, 8, 11)
  - suites list (`runs30d`, `total`), suite (gate, `gateEtag`, `gateUpdatedAt`, `gateUpdatedBy`, trend with D29 bucket
    shape > 500 runs → daily means, version comparison, `runs30d`, `total`), runs (keyset + `total`), run, cases (failing
    first, `newlyFailing` per case, `runStored` one grouped read, `traceProject` link rule), case history by `?id=`
    (`agentVersion`, `gitSha`, `gitRef` per run), E8 `lastEval` per version in agent version list/detail answers
    (newest run of that version on the suite gate's baseline ref, default `refs/heads/main`, any verdict; EXPLAIN at year
    scale); hidden eval filter on runs list / error groups / version stats with `spans_runs_prod` + capped `1,000+`
    hidden count within the page's range (also on Errors); `includeEval` hashed only when set; 0.5.0 cursor decodes.
- **D — gate writes + deletes + purge** (items 9 writes, 10, 12, 18, 19, 26, 28; additions 1, 5, 6)
  - gate `PUT` (`If-Match` → 428/412 with current gate + ETag + who + when; `If-None-Match: *` create), audit
    `eval_gate_changed`; "Test this gate" route (admin + CSRF, read-only, same pure verdict function, last run +
    would-pass/would-fail counts over the 30 runs before it); suite delete (`If-Match`, `eval_suite_deleted`) + delete
    preview `{ runs, approxCases }`; project delete queues runs in `eval_purge_runs`; `projectRowCounts` skips case
    tables, `sum(cases)`; async purge job (25 runs per tx) on the jobs leader; System `evalPurge { runs, approxCases,
    startedAt }` + jobs-off note; retention class (details on approvals rule, case rows on span retention).
- **E — races, leaks, bench** (items 6, 7, 8, 18, 25; §14): log/metrics/audit leak greps; bench at 1× and 10× (post of
  1,000 cases under ingest load, project delete request + purge, runs list/errors/version stats late shape).
- **F — break round** (every §13 break + r3/r4 breaks + additions' breaks; mutations saved to scratch first).
- **G — docs + full gates**: `docs/console.md`, migrations README, CHANGELOG `[Unreleased]` entry FIRST under the
  heading, plan §13 implementation record (deviations, owner-approved additions, bugs caught, breaks), PR body, full
  `pnpm check` + Console packages `check`, web typecheck, grep for local paths.

## Decisions (deviations recorded for the implementation record)

1. E8 index: instead of adding a 4th index beside `eval_runs_versions (project_id, suite, agent_id, agent_version)`,
   that index is widened to `(project_id, suite, agent_id, agent_version, git_ref, received_at DESC)`: its prefix
   serves D11's version comparison and the full key serves E8's "newest run of a version on a ref, any verdict"
   (one index instead of two overlapping ones; standard practice — a composite index serves its leading columns).

2. The down file does NOT delete its `schema_migrations` row; the command does (`migrate-down.ts`), the mirror of
   `migrate()` inserting it — the migrator owns that table. (Draft r4.down had the DELETE inside the file.)
3. Down-command check order: target (`BAD_TARGET`) → applied migrations vs down files (`MIGRATION_NO_DOWN`) →
   dump location (`DUMP_REQUIRED`, a usage error) → `CONSOLE_RUNNING` guard (exclusive `pg_try_advisory_lock` on the presence key, kept for the
   command's connection, + `pg_stat_activity` `steward-console%` sessions other than its own) → dump → tx.
4. The down command never prunes dumps: the upgrade's own `pre-migration.0008-0009.*` dump (the fallback) must
   survive a down; the released prune rule covers `pre-migration.0009-0008.*` at the next backup/upgrade.
5. Presence: `src/db/presence.ts`, key `0x53545052` ('STPR'), `application_name = 'steward-console presence'`, opened
   in `serve` right after the pool (before the pre-migration dump and migrate), re-opened every 5 s if the
   connection drops, closed on drain and on boot failure.
6. `KeyScope = 'ingest' | 'evals'` (`projects/keys.ts`); `/v1` routes name their scope in `config.keyScope`
   (default `ingest`). An `evals` key on a released route gets the released text "this key may not be used for
   ingest"; an `ingest` key on an `evals` route gets "this key may not post eval runs; create a key of scope evals".
   `key_created` audit detail gains `scope`.
7. Verdict reasons follow the 8.1 contract `answer.json` text ("pass rate 0.5 is below the gate's 0.9", "1 case
   passes on refs/heads/main and fails here: …"); a pass verdict may carry the note "no baseline: no passing run on
   <ref> for <alias> (v<n>)" (plan done-when 4: "pass with the reason"); a `minScores` name no case carries fails with
   its own reason (a condition on a missing metric fails, as SonarQube's "no value" conditions do not pass silently);
   `newlyFailing` is computed always when a baseline is found (owner addition 3 feeds the cases answer from it).
8. Gate ETag = md5 of the canonical gate JSON (keys sorted at every level); `null` → md5('null') = the column default.

## Notes for later chunks

- `execute_code` is BLOCKED in these unattended turns: the break round (F) must run as a Python/node script started
  through `terminal` (save `mutations.json` first, restore in `finally`, hash-check).
- pg_dump 17 must be first on PATH for `migrate-down.test.ts` (locally Homebrew's postgresql@17 bin; the
  test reads PATH, no absolute path committed). pg_dump 17.6+ prints a random `\restrict` line; the schema diff strips it.
- Until chunk D: `projectRowCounts` counts the new eval tables with `count(*)` (D10 wants `sum(cases)` and skipping
  the case tables) and a project delete leaves loose case rows behind (no purge queue yet). Check
  `projects.test.ts` / delete-preview expectations in chunk D (they list tables with a `project_id` column).
- Server validation is its own (`src/evals/validate.ts`): the server may import only the SDK's SUBPATH exports
  (E13, `test/imports.test.ts`; `src/console/evals.ts` pulls `src/eval.ts` → the loop), so the D1 patterns are
  restated and a test pins them equal to the SDK's. Decision 9: `git.sha` is stored lower-case.
- B3 next: `src/evals/store.ts` + `routes-v1.ts` (route config `{ keyScope: 'evals' }`, `bodyLimit` 1 MiB, raw body
  bytes for sha256 — needs a content-type parser that keeps the Buffer for this route), the answer per
  `contracts/evals/v1/answer.json` incl. `gateSetAt` (from the stored snapshot), `url` under
  `STEWARD_CONSOLE_PUBLIC_URL` (`/p/<project>/evals/<suite>/runs/<id>`), problem codes in `http/problem.ts`.

## Steps / commits

- [x] A1 `8a82915` feat(console): migration 0009 evals schema and its down file (8.2) — tests: migrate-0009 (new),
      pre-migration, migrate-0008, migrate, boot, secrets-rotate: 6 files, 50 passed.
- [x] A2+A3 `260b4c2` feat(console): migrate --down-to with the presence guard and the pre-down dump (8.2) —
      migrate-down.test.ts (9 tests: NO_DOWN, DUMP_REQUIRED/DUMP_FAILED, presence → CONSOLE_RUNNING, idle pool →
      CONSOLE_RUNNING, --force full p11 flow + audit + 0.5.0 set accepts, schema round trip identical, BAD_TARGET + CLI
      exit codes, real `serve` bin holds presence, presence re-opens) + migrate-0009, audit, boot: 4 files, 40 passed.
- [x] A4 `8d78997` feat(console): evals key scope for CI eval posts (8.2) — evals-key-scope.test.ts (3) + keys,
      ingest-keys, agents-v1, approvals-v1, roles-matrix, audit: 7 files, 101 passed.
- [x] B1 `df9c219` feat(console): the pure eval gate verdict function (8.2) — evals-verdict.test.ts 11 passed.
- [x] B2 `78361bf` feat(console): POST /v1/evals body validation (8.2) — evals-validate.test.ts 8 passed (contract
      post.json accepted; 1,000/1,001 cases; poison; EVAL_SECRET path+class without value; unknown fields by position;
      free text sanitised/redacted/capped; D1 patterns pinned equal to the SDK's).
- [x] D-early `63338dc` feat(console): project delete preview counts eval cases by sum(cases) (8.2) —
      `projectRowCounts` skips eval_results/eval_case_details/eval_purge_runs; preview gains required
      `approxEvalCases` (schema + web vue-tsc green); projects/migrate-0009/agents-reads/webhook-api/roles-matrix:
      5 files, 96 passed. (Commit 8a82915 left projects.test's row list stale until 63338dc — its own touched tests
      pass; before the push consider folding the projects.test line into 8a82915, skill rule "every pushed commit".)
- [ ] B3 `src/evals/store.ts` (D17 order, baseline resolution, replay/mismatch, caps) + routes-v1 + app wiring + tests
      (20-way race, caps race, p10/p10r3/p10r4 named scenarios, PG-log grep, contract post.json byte for byte)
- [ ] C, D, E, F, G as in the chunk plan

Databases: tests create `steward_test_*` (helper-named, dropped by the tests); no `b82_*` database created in chunk A.

## Owner rulings on chunk A (for the chunk-G record)

- Accepted: deviations 1 (E8 index widened), 2 (the down command removes the schema_migrations row), 3 (no prune in
  the down command), 5 (an unknown `minScores` name fails loudly — a misconfigured gate must never pass silently;
  a pass verdict carries the "no baseline: …" note), 6 (`git.sha` lower-case; `key_created` audit carries scope).
- NOT accepted as final: deviation 4 (validation restated in the server). The 8.1 child moves the pure eval-body
  checks into an SDK module with no loop imports behind a subpath the server may import (E13). When the owner says it
  landed: at the start of a later chunk merge `console/8.1-sdk-evals`, switch `src/evals/validate.ts` to that import,
  delete the restated copy and the pattern-pin test, keep a test that the server refuses exactly what the SDK refuses
  on the p5 worst cases. Until then build against the restated copy.
- Chunk G: fold the `projects.test.ts` fix from 63338dc into 8a82915 (tmp branch at 8a82915, checkout the file from
  63338dc, amend, cherry-pick the rest, `git diff --quiet` against the old head, move the branch).
- Chunk F: break round as a terminal-run script (execute_code blocked): mutations.json first, restore in `finally`,
  hash-check after.

## Chunk B (rest) — started

- [x] B3 `c42a4e2` feat(console): POST /v1/evals with server-side gate verdicts (8.2) — `src/evals/store.ts`
      (D17 order; replay/422 on raw-body sha256; caps 100 suites / 2,000 runs per UTC day → 409 EVAL_LIMIT with
      `cap` + `limit`; `resolveBaseline` read before the insert; `verdict_detail` snapshot {gate, gateEtag, gateSetAt,
      reasons, baseline, aliasVersion, newlyFailing}; 23503 on the suite insert → 404), `src/evals/routes-v1.ts`
      (child scope of /v1: buffer JSON parser keeps the raw bytes, non-JSON → 400 EVAL_INVALID fixed text,
      `config.keyScope: 'evals'`, 1 MiB), problem codes, app wiring + `evalHooks` test seam, index
      `eval_runs_received`. evals-v1.test.ts 22 tests (contract byte for byte + replay, 422 on other bytes, scope
      403/401/400/413/415/429, 20-way replay race 1 + 19 no 503, suite-cap race 2 + 18, per-day race 2 + 18, p10-1..10,
      p10r3 A–H, p10r4 Q/T/R + "0 non-branch baselines", PG log raised: DETAIL lines for results/details/run-key/FK,
      no marker, no Failing row).
- [x] B4 `dddc291` test(console): steward-eval against the real /v1/evals route and its leak paths (8.2) — the 8.1 bin
      as a child process: exit 1 / 0 / 0 / 2 (A14), key + URL never printed; D9 leak greps (answers, logs, tables,
      audit), ingest metrics untouched. Wide regression: 11 files, 140 passed.

### Chunk B decisions (for the chunk-G record)

10. `eval_runs_received (project_id, received_at)` added to 0009 (unreleased, edited in place): the per-UTC-day cap
    counts a project's runs across suites; `eval_runs_suite_time` leads with `suite` and cannot serve it.
11. `url` is always a string: `config.publicUrl` always has a value (derived for logins off), so the plan's "null when
    unset" cannot occur; same rule as the approvals inbox link. Run page path `/p/<project>/evals/<suite>/runs/<id>`
    (screen contract §20).
12. The answer's `baseline` carries `ref` in addition to the 8.1 contract fields (the SDK reader ignores extra fields;
    the run page draws "vs prod (v7) on refs/heads/main").
13. A baseline run whose case rows retention already removed counts as missing (OQ3: "it then counts as missing").
14. Case details are stored for any case that sends `metric`/`detail` (the SDK drops passing cases' text; another
    harness may not), redacted server-side.
15. `gateSetAt` = the suite's `gate_updated_at` at post time, from the run's snapshot; null without a gate.
16. The PG-log test needs `STEWARD_TEST_PG_LOG` (as the 7.2 agents test); without it the leg prints a NOTE and passes
    — CI must set it (check in chunk G that the Console job does).

### Next chunk (C) starts with
1. Merge `console/8.1-sdk-evals` (96a1639: subpath `@mainactordev/steward/console/eval-contract`), switch
   `src/evals/validate.ts` to `checkRunBody`/patterns from it (map EvalLocalError → 400 EVAL_INVALID/EVAL_SECRET with
   path), delete the restated copy and the pin test, add a test: the server refuses exactly what the SDK refuses on
   p5's worst cases (and accepts what it accepts).
2. Then the /api reads (C list above).

## Owner rulings on chunk B
- Decisions 10–15 accepted. 11: a test proves `url` uses the configured public URL, never Host / X-Forwarded-Host
  (done in chunk C, 6ed56e2). 16 accepted on condition: in chunk G confirm the Console CI job sets
  STEWARD_TEST_PG_LOG (and the pg log path it needs) so the PG-log leak tests run on CI; wire it if not.

## Chunk C — done
- [x] `413a4db` merge console/8.1-sdk-evals @ 96a1639 (subpath `@mainactordev/steward/console/eval-contract`).
- [x] `81145de` refactor(console): validate eval posts with the SDK's eval-contract subpath — restated copy + pin test
      deleted; parity test: p5 worst-case body (1,000 cases, 128-emoji ids, 8 scores, envelope at its limits) accepted by
      both, 26 variants refused by both with the same code class and path. Deviation 4 resolved.
- [x] `6ed56e2` test: the run url ignores Host / X-Forwarded-Host (ruling 11).
- [x] `c5f343e` feat(console): /api eval reads — suites, suite (trend `mode: 'runs' | 'daily'`, ≤ 500 points then UTC-day
      buckets {day, runs, meanPassRate, minPassRate, maxPassRate, pass, fail, none}), runs (25/page keyset + total), run,
      cases (50/page failing first; newlyFailing; runStored one grouped read; traceProject rule; detailDeleted;
      detailRetentionDays), case history (?id=, last 30, agentVersion/gitSha/gitRef). roles-matrix rows added.
      evals-reads.test.ts 8 tests.
- [x] `a82b3ae` feat(console): E8 `lastEvals` per version on the agent versions list rows and the version detail (per
      suite: newest run on the gate's baseline ref, any verdict; PR / no-ref never). EXPLAIN at 73,000 runs, 50-version
      page × 5 suites: execution 1.08 ms, planning 0.05 ms, 1,002 shared hits, 0 reads, 250 rows; 20 warm p50 1.39 ms,
      max 3.30 ms; plan uses eval_runs_versions, no seq scan on eval_runs. Web `agentsSample.ts` gains `lastEvals: []`.
- [x] `a8c4da9` feat(console): hide eval runs by default on runs, errors and version stats — `notEval()` = the
      spans_runs_prod predicate text; `hiddenEval { count, capped }` (cap 1,000) on runs (page's range: oldest row →
      newest row, page 1 → now; empty page → unbounded) and errors (the 24 h window); `includeEval=1` on runs, errors,
      agent detail and version detail; runsFilterHash adds includeEval only when set; a 0.5.0 cursor decodes (test
      uses the tag's hash function verbatim). evals-hidden.test.ts 7 tests; plan test names spans_runs_prod.
- Regression: 15 files 159 passed; 9 files 129 passed; web vue-tsc clean.

### Chunk C decisions (for the chunk-G record)
17. Suite answer `trend` shape: `{ range, runs, mode: 'runs' | 'daily', points: [...], buckets: [...] }` (addition 11).
18. Cases keyset is (pass, case_id COLLATE "C"); cursor list `eval_cases` with t = '0' | '1'; `eval_runs` list for runs.
19. `hiddenEval` is `{ count, capped }` | null (null when includeEval=1); the hidden count keeps the request's other
    filters (status/agent/version/q) so it counts exactly what the eval filter hid.
20. E8 field name `lastEvals` (array per suite: {suite, ref, runId, verdict, passRate, receivedAt}), suites by name.
21. Version detail route now parses its query strictly (`includeEval` only); before it ignored the query.
22. Errors hide eval spans of every kind (model/tool/run/abandoned) by the span's session_id (every span carries it).
23. The released web shows the default (eval hidden) lists until 8.3 adds the toggle.

### Next chunk (D)
Gate PUT (If-Match/If-None-Match: *, 428/412 with current gate + ETag + who + when, GATE_INVALID, D5 wire names,
audit eval_gate_changed, CSRF), "Test this gate" (POST …/gate/test, admin + CSRF, read-only, same computeVerdict, last
run + would-pass/would-fail over the 30 before it), suite delete (If-Match, eval_suite_deleted, queue in
eval_purge_runs) + delete preview { runs, approxCases }, project delete queues runs, async purge job (25 runs/tx) on
the jobs leader, System evalPurge { runs, approxCases, startedAt } + jobs-off note, retention classes (details:
approvals rule; case rows: span retention), item 28 (re-created project with a purge pending shows 0).

## Owner rulings on chunk C
- 17, 18, 19, 20, 22 accepted. 21 NOT accepted → fixed in `b58f2e9`: the version detail route stays lenient (reads
  `includeEval` only, ignores any other parameter; test: `?utm_source=…&x=` and `?tab=config` → 200).
- 23 accepted as a non-issue for releases: the server and the web ship in one image, so 0.6.0 ships the filter and its
  toggle together; no released web ever runs against a filtering server.

## Chunk D — done
- [x] `b58f2e9` fix(console): keep the version detail route lenient about unknown query parameters.
- [x] `9803966` feat(console): eval gates, Test this gate, suite and project deletes, the async purge —
      `src/evals/gates.ts` (gate PUT, POST …/gate/test, GET …/delete-preview, DELETE …/evals/:suite),
      `src/jobs/eval-purge.ts` (purgeBatch: 25 runs/tx, FOR UPDATE SKIP LOCKED, crash → rollback → resume;
      createEvalPurger loop started/stopped with the jobs lead in `runner.ts`, poll 30 s, pause 50 ms),
      `deleteProject` takes the `evals:` lock and queues the project's runs, retention classes `eval_case_details`
      (approvals rule) and `eval_results` (span retention), System `evalPurge { runs, approxCases, startedAt, waiting }`,
      audit `eval_gate_changed` / `eval_suite_deleted` (targetType `eval_suite`), `resolveBaseline(…, before)`.
      evals-gates.test.ts 14 tests incl. the three owner races; roles-matrix 4 new rows (67 pass); web
      longPolls.test fixture gains `evalPurge`; web vue-tsc clean. Regression 10 files 85 passed (incl. jobs-leader).

### Chunk D decisions (for the chunk-G record)
24. Gate PUT body is `{ gate: <gate> | null }`; the answer `{ suite, gate, gateEtag, gateUpdatedAt, gateUpdatedBy }`
    with an `ETag` header; 201 on create. `If-Match: *` matches an existing suite (RFC 9110 §13.1.1).
25. An unchanged save (same canonical gate → same ETag) returns 200 and writes neither the row nor an audit row.
26. `412 GATE_CHANGED` carries `current: { gate, gateEtag, gateUpdatedAt, gateUpdatedBy }`; If-Match on a suite that
    no longer exists → 412 with `current` all null; no precondition at all → 428.
27. GATE_INVALID carries `path` (`gate.baseline.ref` …); a gate needs at least one rule; `baseline.ref` must start with
    `refs/` (≤ 200, no whitespace/controls); minScores 1–8 names by the contract's score-name pattern.
28. Test this gate: `POST …/gate/test { gate }` → `{ gate, lastRun: { runId, receivedAt, storedVerdict, verdict,
    reasons, baseline } | null, previous: { runs, wouldPass, wouldFail } }`; one REPEATABLE READ READ ONLY snapshot;
    each run judged with the alias's CURRENT version and the newest run STORED as passing on the gate's ref that was
    received before it (a recorded-only suite has no passing runs, so baseline rules report "no baseline").
29. Suite delete answer `{ deleted, runs, approxCases }`; preview `{ suite, runs, approxCases, gateEtag }` (the ETag so
    the dialog can send If-Match); preview is admin-only (§10).
30. Purge `startedAt` = the oldest queued delete (`min(queued_at)`), meaningful across leader restarts; `waiting:
    'jobs_off'` when this instance runs no jobs and work is queued.
31. The purge is its own loop on the leader (like the webhook sender), not a job tick; no `job_runs` rows.

### Next chunk (E)
Races/leaks/bench: purger started by `startJobs` on the leader (integration), the gate-write PG-log leg (item 26),
server-log + audit leak grep on the gate/delete routes, bench at 1× and 10× per §14 (1,000-case post under ingest
load → post p99 + ingest ack p99; project delete request + purge at the envelope and 10× (p13 shape); runs list /
error groups / version stats in the p17 late shape at 10×; E8 at 10×), lock-order notes. Then F (break round), G.

## Owner rulings on chunk D
- 24 accepted (RFC 9110 `If-Match: *`). **Note for 8.3: the web always sends the real ETag, never `*`.**
- 25, 26 (412 on a deleted suite is RFC-correct), 27, 29, 30 accepted.
- 28 accepted as is: the preview says exactly what the next post would say. Recorded choice: a suite with no passing
  run on the gate's ref reports `no baseline: no passing run yet on <ref> for <alias> (v<n>); the first passing gated
  run on that ref becomes the baseline` (onMissingBaseline applies) — the same text in the post and Test this gate.
- 31 accepted on condition → done in `95a86d7`: System `evalPurge.lastError { at, code }` (SQLSTATE / Node code /
  `ERROR`, never message text), cleared by the next batch that commits (an empty pass included), test with an injected
  failing batch. Like the webhook sender's state it is this instance's (the leader's) state.

## Chunk E — progress
- [x] `95a86d7` lastError + reason text + leader integration test (startJobs runs the purger on the leader only; the
      follower purges after taking over). main.ts makes one purger, hands it to the app (System) and startJobs.
- [x] `f4106ea` leak checks: GATE_INVALID path from D5 field names only, fixed texts for unknown fields / refused score
      names (zod's message lists key names); server log + audit after gate save / Test / delete / purge carry no case
      text; PG-log leg (STEWARD_TEST_PG_LOG) for failing gate create, update and suite delete: no gate content, no
      bind parameters. evals-gates 18 tests.
- [ ] bench/evals.ts run once (A post under ingest, B delete+purge 1×/10×, C late shape 10×, D E8 10×) → results in
      research/…/build-8.2/bench-8.2.v24.24.json.
- [x] bench/evals.ts, results `build-8.2/bench-8.2.v24.24.txt` (three invocations recorded: 1 = A, B; 2 = discarded,
      a wrong route path in the script; 3 = C, D). Every gated target met; nothing tuned.

### Bench 8.2 (Node 24.24.0, PG 17, the owner's Mac)
| case | plan target | result |
|---|---|---|
| A ingest ack p99 under 30 sequential 1,000-case posts (10 exporters × 200-event batches) | ≤ 500 ms, all 200 | **63 ms** (alone 117.8 ms first-touch), 0 non-200 |
| A post p99 (1,000 cases, 91.6 KB, gated suite with baseline + noNewFailures) | logged | p50 43.7 ms, **p99 83.2 ms**, 30 × 201 |
| B project delete request, 1× (7,300 runs, 1.46 M case rows + 146 k details) | < 10 s statement limit (p13: 0.04 s) | **103 ms**, 200 |
| B purge 1× | batch ≤ p13's 0.73 s (reference) | 292 batches, p99 117 ms, max 193 ms, 20.6 s wall |
| B project delete request, 10× (73,000 runs, 14.6 M case rows + 1.46 M details) | < 10 s (p13: 0.45 s) | **869 ms**, 200 |
| B purge 10× | batch ≤ 0.73 s (reference) | 2,920 batches, p99 55 ms, max 171 ms, 225.8 s wall |
| C runs page 1, eval hidden, late shape 10× (3 M run spans, newest 2.9 M eval) | p95 ≤ 300 ms | **p95 28.5 ms**, 50 rows, hidden 1,000+ |
| C error groups 24 h, late shape 10× (10,000 eval model errors) | p95 ≤ 300 ms | **p95 47.8 ms**, 0 groups, hidden 1,000+ |
| C agent page version list (last run per version), late 10× | p95 ≤ 300 ms | **p95 22.6 ms** |
| C version detail, late 10× | p95 ≤ 300 ms | **p95 11.4 ms** |
| D E8 agent page version list with lastEvals, 730,000 runs | p95 ≤ 300 ms | **p95 14.5 ms**, 5 lastEvals on row 1 |
| D E8 version detail with lastEvals, 730,000 runs | p95 ≤ 300 ms | **p95 6.8 ms** |
Notes: the 10× delete request (0.87 s) is about twice p13's 0.45 s reference (the request also takes the evals: lock,
queues 73,000 rows and cascades 73,000 eval_runs rows); still 11× under the 10 s limit. Databases left for the operator:
b82_bench_1798045634833 (2.6 GB), b82_bench_1798046196448 (1.5 GB), b82_bench_1798046328316 (1.5 GB).

### Next chunk (F, then G)
F: break round as a terminal script (mutations.json first, restore in finally, hash-check): per Done-when item, one
deliberate break that a named test must catch (lock order, replay hash, caps, baseline-before-insert, gate snapshot,
If-Match, SKIP LOCKED, include-eval hash, spans_runs_prod predicate, lastError clear, GATE_INVALID echo, …).
G: docs (console.md, api.md, CHANGELOG [Unreleased] first under the heading), Console CI sets STEWARD_TEST_PG_LOG (+ the
pg log path) so the PG-log legs run; fold the projects.test.ts fix into 8a82915; 0.5.0 CI checks (items 1, 22);
implementation record, PR body, full gates.

## Owner rulings on chunk E
- Accepted. New decision 32 accepted: refused gate fields get fixed texts built from D5 field names only — the
  validation library's message can echo a pasted secret as a key name. Added to the plan's §15 (Refusal texts).
- Bench numbers accepted as recorded (three-run history). b82_bench_* databases stay for the owner to drop.

## Chunk F — break round (done)
- `build-8.2/build-mutations.py` → `mutations.json` (51 entries), `run-breaks.py` (the 7.2 runner + a dry check of every
  find, and red only when an EXPECTED NAMED test fails), `break-results.json` (55 results, latest per entry), baselines.
- 50/51 red by a named test. B11 (the migrator applies `.down.sql` files) fails every run in global setup
  (`BAD_MIGRATION_FILE`, the server refuses to boot) — red, but by setup, not by a named test; B11b (the set stops at
  0008) is red by name.
- Findings: B18b (case rows deleted inside the project delete request) was red only by an unrelated test → the project
  delete test now asserts the case rows stay until the purge (red-first: B18b re-run red by name). B02b and B10a ran as
  equivalent mutants (avvio parents a register made during a plugin load to that plugin; a renamed retention class still
  ran) → rewritten, both red by name. BA4 (no SKIP LOCKED) matched after widening the expected name (vitest truncates
  long names).
- One unrelated failure seen once under B18b: "baselines are judged as of each run" — watch for a flake in the full run.

## Chunk G — progress
- [x] CI: check.yml restarts the action's Postgres with `--log "$RUNNER_TEMP/postgres.log"` and passes
      STEWARD_TEST_PG_LOG; under CI a missing log fails the two PG-log legs. Proven locally: CI=true without the log →
      exit 1 ("CI must run the PG-log leg"); CI=true with it → both legs ran and passed.
- [x] History fold: backup branch `backup/8.2-pre-fold`; 8a82915 amended with a projects.test.ts that matches ITS rows
      (the 63338dc test alone did not pass there: it needs 63338dc's source), 63338dc then takes its own test;
      `git rebase --rebase-merges`; `git diff --quiet backup/8.2-pre-fold HEAD` → identical tree, 672 commits both,
      the 8.1 merge re-made with the same second parent (96a1639).
- [x] Docs (docs/console.md "Evals on the Console (stage 8.2)"), CHANGELOG [Unreleased] entry first, plan §15 rule.
- [x] 0.5.0 CI check (items 1, 22): `console/deploy/compat-050.sh` in the console job after the image build. NOT run
      locally (the Docker daemon is not running on this Mac; starting Docker Desktop next to the test runs was not worth
      the memory) — first proof is the PR's CI run. `bash -n` clean.
- [x] Implementation record (plan, before §13b); `build-8.2/pr-body.md`. docs/api.md is the SDK API (8.1 covered the
      eval exports); the Console routes are in docs/console.md.
- [x] Full gates (after the fold, on 153f663): server tsc 0; server suite 109 files / 1,171 passed; content-scheduler
      4/4; root tsc 0; root vitest 78 files / 862 passed, 1 skipped. No flake seen (the B18b-run oddity did not recur).

### Left for the owner's turn / before the PR
- Review the diff; push; open the PR with `build-8.2/pr-body.md`; watch CI (the compat-050 job and the PG-log legs run
  there for the first time); merge per the standing permission. Delete `backup/8.2-pre-fold` after the merge.
- Drop b82_bench_1798045634833, b82_bench_1798046196448, b82_bench_1798046328316.
