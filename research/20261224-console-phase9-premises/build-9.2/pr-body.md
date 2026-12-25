## Steward Console 0.7.0 (unreleased): OpenTelemetry receiver, price table, daily caps, budget split, background project delete (phase 9, stage 9.2)

Plan: `plans/20261224T143000Z-butler-console-v1-phase-9-plan.md` §13 (stage 9.2), with §5/§5.1 decisions, §6.3 `/otlp`, §6.5 `/api` routes, §7 migration 0010, §9 settings, §14 bench and §15 security. The plan's 9.2 implementation record (after §13) lists every build clarification and deviation the owner accepted. The build log, probes, bench output and break list are in `research/20261224-console-phase9-premises/build-9.2/`.

This branch sits on stage 9.1 (`console/9.1-sdk-reach`, SDK 0.15.0), which it needs for the SDK subpaths `telemetry/pricing`, `telemetry/otel-names` and `telemetry/events` (`isCostUsd`). The Console server version stays as it is until stage 9.4.

### What changes
- **`POST /otlp/v1/traces`**: OTLP/HTTP traces from apps that are not built on Steward, sent with a project key of scope `ingest`.
  - **Formats:** JSON and protobuf (the `@bufbuild/protobuf` runtime and generated files checked in under `src/otlp/proto/`), plain or gzip. The size limit applies before and after gzip.
  - **Runs:** each trace becomes a run. A child that arrives before its root waits under a placeholder and moves under the root when it arrives, under a per-project advisory lock. A 10-minute root sweep on the jobs leader cleans up after a crash.
  - **Cost:** GenAI model calls get usage rows, priced at ingest from the price table. A model the table doesn't know is stored with cost unknown, never 0. Spans from Steward's own exporter keep Steward's cost.
  - **What is kept:** only a fixed list of non-content attributes. Prompts follow the project's content switch.
  - **Decoding off the request thread:** decode and mapping run in a fixed pool of 2 persistent worker threads (1 on a one-core machine), each with a heap limit of max(256 MB, 2 × the measured legitimate peak for the size limit): 256 MB at the 4 MiB default, 640 MB at 64 MiB. A body that decodes to more answers `413` and its worker is replaced; at most 16 batches wait, and beyond that the answer is `503` with `Retry-After: 5`. System counts both.
  - **Answers:** `google.rpc.Status` bodies in the request's encoding; `partialSuccess` for invalid ids and times, refused text, a project mismatch, and the daily caps.
- **Daily span caps:** per project and per install, with a per-project floor. Counters live in `otlp_daily`, which is kept 400 days.
- **Price table:** `/api/model-prices`. Members can read; admins can set, delete and import. A LiteLLM import file can be up to 32 MiB and is parsed in a worker thread. Every change is audited.
- **Budget split:** the soft alert counts all spend (`allSpentUsd`); the hard limit counts only Steward spend (`spentUsd`). OTLP ingest checks the alerts itself.
- **Background project delete** (D19), for projects above 200,000 telemetry rows:
  - At once: the project disappears from every list and route, its keys are revoked, its queued webhook messages are dropped, and live views drop it.
  - Then the jobs leader deletes its rows in sweeps of 1,024-heap-block batches. The cursor is saved with each batch, so a restart resumes.
  - Sweeps repeat until one deletes no rows and saw no write to the project during it. Statement-level triggers on spans, usage and content mark writes to a project being purged. There are at most 5 sweeps per job run; after that the error `EPURGE_NOT_CLEAN` is stored and the next run retries.
  - A purge of more than 2,000,000 rows then waits for a vacuum of the three tables that finished after the clean sweep started; System shows it as "waiting for database cleanup", and the id stays reserved. After an hour the purge runs `VACUUM (ANALYZE)` itself, and checks that it worked: if the Console's role may not vacuum those tables, the purge stores `EPURGE_VACUUM_DENIED` and System shows `needs_manual_vacuum` (run `VACUUM` as the tables' owner). As deployed, the Console's role owns them. Only then is the project row deleted and the id freed.
- **Reads:**
  - the project read and the System page get OTLP numbers;
  - failed OTLP spans show in the error groups;
  - System lists projects that are being deleted.
- **Migration `0010_reach`** (+ `.down.sql`):
  - new tables: `model_prices`, `otlp_daily`, `project_purge` (with the cursor, sweep and vacuum-wait columns, and the write-marking triggers);
  - new columns: `projects.deleting_at`, `usage.budgeted`;
  - key scope `serve`;
  - the partial index `spans_otlp_waiting`.
  - `usage_received_cost` rebuilt with `budgeted` in its INCLUDE list (`8690027`, found by the 9.3 bench): the budget split's `FILTER (WHERE budgeted)` had pushed the month-to-date spend read (every ack, `GET /v1/budget`) off its index-only scan, 21 ms against 8 ms for 93,000 rows this month; the rebuild takes 0.63–0.70 s per 1.1 M `usage` rows at upgrade, and the down step restores 0006's index.
- **`/v1/events`:** the cost field uses the SDK's `isCostUsd`. The refusal text and the JSON Schema are unchanged.
- **Fixes in released files:**
  - a session id of 129–256 characters now opens its session page (the router's path-part limit is now 512 UTF-16 units);
  - `migrate --down-to` no longer reports `evals` keys as deleted when the `evals` step is not undone.
- **Docs and changelog:** `docs/console.md` has a new section, "OpenTelemetry traces on the Console", and the CHANGELOG has a `[Unreleased]` entry.

### Verification
- **Server full suite on Node 24.24.0:** 138 files, 1,341 tests, all green; `tsc` clean. **SDK `pnpm check` on Node 24.12.0:** green.
- **Tests that turn the plan's probes into checks:**
  - the forced root race, 200 interleavings, 0 orphans;
  - the same spans through `/v1/events` and `/otlp` in both orders;
  - A4 cross-project, A8 leak scans (including `pg_dump` and the server log), A12 fixtures recorded from the official OpenTelemetry JS exporters;
  - the price import's event-loop delay under a hostile 32 MiB body (max 12.3 ms);
  - the budget split, the stale-statistics re-point, and the purge's cursor, sweeps, sweep cap and vacuum wait (also under the deployed role and a role that may not vacuum);
  - the decode pool: a 64 MB protobuf body of arrays nested 31 deep (it ran the process out of memory before) and twelve 3 MB ones at once each answer `413` while the request thread's event-loop delay p99 stays under 15 ms; a full queue answers `503`.
- **Deliberate breaks: 88/88 red** (`build-9.2/mutations.json`, runner `run-breaks.py`).
  - Each break was restored in a `finally` with a SHA-256 check, and counted red on failed tests or failed files; a timeout counts as red by hang.
  - The first round left 10 green. Two were equivalent mutants and were retargeted; the other eight got new tests.
- **Bench (`bench/otlp.ts`, plan §14, the A2 year seed, a developer Mac). Every gate is met:**
  - **Warm ingest:** ack p99 469, 459, 469, 465, 478 ms over five runs, and 463 ms with decoding in the worker pool (target ≤ 500 ms). Before the re-point fix it was 4,722 ms.
  - **Cold ingest** (reported, not gated): 298–532 ms.
  - **Reads:** p95 at most 33 ms (target ≤ 300 ms).
  - **No failures:** 0 deadlocks, 0 5xx, 0 orphans in every run.
  - **Purge of a 10× project-year** (36.5 M spans and 3.65 M usage rows): batch p99 101 ms and max 229 ms (target ≤ 1 s), 113 s in total. The bench runs one `VACUUM (ANALYZE)` (48.6 s) in place of autovacuum.
  - **The lock hold** that remains, about 93 ms p50 per 512-span batch, is the cost of out-of-order roots. The plan's §14 has the split by statement.
  - **The purge's write-marking triggers** on the `/v1/events` writer (`bench/ingest.ts`, 4 runs each): ack p99 26.7 ms with them vs 26.9 ms without; throughput 10,229 vs 10,308 events/s.

### Deviations (accepted by the owner)
Listed with their reasons in the plan's 9.2 implementation record. In short:
- **Fixes in released files** (`framework-errors`, `migrate-down`), each with its changed tests listed.
- **Additions:** a floor setting (`STEWARD_CONSOLE_OTLP_SPANS_PER_DAY_FLOOR`); the `otlp_daily.sanitized` counter; the purge cursor, sweep and vacuum-wait columns and the write-marking triggers in the unreleased 0010; the purge's own `VACUUM (ANALYZE)` after an hour of waiting, with `EPURGE_VACUUM_DENIED` when it can't; the decode worker pool (its worker loads through `tsx`, because the generated protobuf files declare TypeScript enums); bench diagnosis options, `bench/purge-cascade.ts`, `bench/otlp-decode-block.ts`, `bench/otlp-decode-file.ts`, `bench/otlp-legit-heap.ts`, and the `BENCH_DB_URL` / `BENCH_PURGE_TRIGGERS` options of `bench/ingest.ts`.
- **Released tests that follow 0010:** `web` (a `/otlp` 404 is now an OTLP Status) and `migrate-0005`.

### Not in this PR
The serve scope and `/v1/serve/authorize` (stage 9.3), the web UI (9.4), the version bump and the release.
