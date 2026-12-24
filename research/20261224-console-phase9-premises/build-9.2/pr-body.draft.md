## Steward Console 0.7.0 (unreleased): OpenTelemetry receiver, price table, daily caps, budget split, background project delete (phase 9, stage 9.2)

Plan: `plans/20261224T143000Z-butler-console-v1-phase-9-plan.md` §13 (stage 9.2), with §5/§5.1 decisions, §6.3 `/otlp`, §6.5 `/api` routes, §7 migration 0010, §9 settings, §14 bench and §15 security. The plan's 9.2 implementation record (after §13) lists every build clarification and deviation the owner accepted. The build log, probes, bench output and break list are in `research/20261224-console-phase9-premises/build-9.2/`.

This branch sits on stage 9.1 (`console/9.1-sdk-reach`, SDK 0.15.0), which it needs for the SDK subpaths `telemetry/pricing`, `telemetry/otel-names` and `telemetry/events` (`isCostUsd`). The Console server version stays as it is until stage 9.4.

### What changes
- **`POST /otlp/v1/traces`**: OTLP/HTTP traces from apps that are not built on Steward, sent with a project key of scope `ingest`.
  - **Formats:** JSON and protobuf (the `@bufbuild/protobuf` runtime and generated files checked in under `src/otlp/proto/`), plain or gzip. The size limit applies before and after gzip.
  - **Runs:** each trace becomes a run. A child that arrives before its root waits under a placeholder and moves under the root when it arrives, under a per-project advisory lock. A 10-minute root sweep on the jobs leader cleans up after a crash.
  - **Cost:** GenAI model calls get usage rows, priced at ingest from the price table. A model the table doesn't know is stored with cost unknown, never 0. Spans from Steward's own exporter keep Steward's cost.
  - **What is kept:** only a fixed list of non-content attributes. Prompts follow the project's content switch.
  - **Answers:** `google.rpc.Status` bodies in the request's encoding; `partialSuccess` for invalid ids and times, refused text, a project mismatch, and the daily caps.
- **Daily span caps:** per project and per install, with a per-project floor. Counters live in `otlp_daily`, which is kept 400 days.
- **Price table:** `/api/model-prices`. Members can read; admins can set, delete and import. A LiteLLM import file can be up to 32 MiB and is parsed in a worker thread. Every change is audited.
- **Budget split:** the soft alert counts all spend (`allSpentUsd`); the hard limit counts only Steward spend (`spentUsd`). OTLP ingest checks the alerts itself.
- **Background project delete** (D19), for projects above 200,000 telemetry rows:
  - At once: the project disappears from every list and route, its keys are revoked, its queued webhook messages are dropped, and live views drop it.
  - Then the jobs leader deletes its rows in sweeps of 1,024-heap-block batches. The cursor is saved with each batch, so a restart resumes.
  - Sweeps repeat until one deletes no rows and saw no write to the project during it; only then is the id freed. There are at most 5 sweeps per job run; after that the error `PURGE_NOT_CLEAN` is stored and the next run retries.
- **Reads:**
  - the project read and the System page get OTLP numbers;
  - failed OTLP spans show in the error groups;
  - System lists projects that are being deleted.
- **Migration `0010_reach`** (+ `.down.sql`):
  - new tables: `model_prices`, `otlp_daily`, `project_purge` (with the cursor and sweep columns and the write-marking triggers);
  - new columns: `projects.deleting_at`, `usage.budgeted`;
  - key scope `serve`;
  - the partial index `spans_otlp_waiting`.
- **`/v1/events`:** the cost field uses the SDK's `isCostUsd`. The refusal text and the JSON Schema are unchanged.
- **Fixes in released files:**
  - a session id of 129–256 characters now opens its session page (the router's path-part limit is now 512 UTF-16 units);
  - `migrate --down-to` no longer reports `evals` keys as deleted when the `evals` step is not undone.
- **Docs and changelog:** `docs/console.md` has a new section, "OpenTelemetry traces on the Console", and the CHANGELOG has a `[Unreleased]` entry.

### Verification
- **Server full suite on Node 24.24.0:** 136 files, 1,331 tests, all green; `tsc` clean. **SDK `pnpm check` on Node 24.12.0:** green.
- **Tests that turn the plan's probes into checks:**
  - the forced root race, 200 interleavings, 0 orphans;
  - the same spans through `/v1/events` and `/otlp` in both orders;
  - A4 cross-project, A8 leak scans (including `pg_dump` and the server log), A12 fixtures recorded from the official OpenTelemetry JS exporters;
  - the price import's event-loop delay under a hostile 32 MiB body (max 12.3 ms);
  - the budget split, the stale-statistics re-point, and the purge cursor and sweeps.
- **Deliberate breaks: 77/77 red** (`build-9.2/mutations.json`, runner `run-breaks.py`).
  - Each break was restored in a `finally` with a SHA-256 check, and counted red on failed tests or failed files; a timeout counts as red by hang.
  - The first round left 10 green. Two were equivalent mutants and were retargeted; the other eight got new tests.
- **Bench (`bench/otlp.ts`, plan §14):** {{BENCH}}

### Deviations (accepted by the owner)
Listed with their reasons in the plan's 9.2 implementation record. In short:
- **Fixes in released files** (`framework-errors`, `migrate-down`), each with its changed tests listed.
- **Additions:** a floor setting (`STEWARD_CONSOLE_OTLP_SPANS_PER_DAY_FLOOR`); the `otlp_daily.sanitized` counter; the purge cursor, sweep columns and write-marking triggers in the unreleased 0010; bench diagnosis options.
- **Released tests that follow 0010:** `web` (a `/otlp` 404 is now an OTLP Status) and `migrate-0005`.

### Not in this PR
The serve scope and `/v1/serve/authorize` (stage 9.3), the web UI (9.4), the version bump and the release.
