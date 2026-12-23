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
