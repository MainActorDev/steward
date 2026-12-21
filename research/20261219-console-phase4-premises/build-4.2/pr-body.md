feat(console): run content on the Console server — storage, redaction pool, read and delete (phase 4, stage 4.2)

Stage 4.2 of `plans/20261219T000000Z-butler-console-v1-phase-4-plan.md` (approved r4), §12. Server half of Console 0.2.0; versions stay 0.1.1 until 4.3 releases 0.2.0 with the web screens.

## What it does

The Console stores run content only for projects that turned it on, redacts it again with the project's rules without risking the event loop, serves it to members by span, and lets admins set rules and retention and delete content.

- **Migration 0005**: `content` table; project settings `contentEnabled` (off; existing projects stay off), `retentionContentDays` (default `min(30, span days)`, D7 CHECK, `RETENTION_CONTENT_TOO_LONG`), `redactionRules`; run, session and project delete records; rejection codes; blame counters; retention classes.
- **Ingest**: content in the body's own `content` array; sanitise → SDK built-in classes → project rules → 64 KiB re-cut; stored once per `(span, kind, seq)`; every 2xx ack carries `content: 'on' | 'off'` and `contentRejected`. Codes `CONTENT_OFF` (counted per distinct item), `CONTENT_UNSUPPORTED`, `CONTENT_DELETED`, `REDACTION_FAILED`, `REDACTION_BUSY`, `REDACTION_BUDGET`.
- **Redaction pool** (K12): worker threads, per-project queues, one running batch per project, clean projects first with a reserved worker, deadline counted from a batch's start, per-project budget per rolling minute, queue cap; rule saves on a separate rule-check worker. Settings `STEWARD_CONSOLE_REDACT_WORKERS` / `_DEADLINE_MS` / `_BUDGET_MS` / `_QUEUE_MS`. `REDACTION_BUSY` is blamed on the projects holding the workers, never on the one that waited.
- **System page and key health** (K23): the `redaction` view lists failing projects and the ones causing waits; a `REDACTION_LIMITED` banner names them until their rules are saved; key health shows `contentRefused24h`.
- **Rules**: `PUT /api/projects/:id/redaction-rules` (admins; ≤ 50; `RULE_INVALID`, `RULE_MATCHES_EMPTY`, `RULE_TOO_SLOW`, `TOO_MANY_RULES`; audited; members see patterns).
- **Read**: `GET /api/projects/:id/spans/:spanId/content` with states `shown` / `off` / `none` / `expired` / `deleted` / `purged`, paged (200 items or 1 MiB).
- **Deletes** with previews, typed confirmation and audit: per run (with every sub-run), per session, per project (owner Q1). Deleted runs' content stays refused for resent and late batches and for sub-runs started later (fixed-point inheritance over a batch's run spans; `FOR SHARE` re-read of the switch).
- **Database errors logged by SQLSTATE code only** (K20): a value inside an error text never reaches a log line.
- **Backups** (D19, K24): daily and pre-migration dumps pruned by age (`STEWARD_CONSOLE_BACKUP_KEEP`, 14) after a successful dump only, the newest daily never; `steward-console restore` re-applies content deletes made after the dump, read from the current database, and says so when it cannot.
- **Bench**: A2 content leg (content reads, 40 % content ingest, two isolation projects, retention, worker ms per MiB).
- **Docs**: `docs/console.md` "On the Console (0.2.0)" and the content API, CHANGELOG, design T13 and §Privacy "Copies", ADR-0006 amendment, the plan's implementation record.

## Tests

New: `migrate-0005`, `content-ingest`, `content-redact-worker`, `content-scheduler` (one, two and three bad projects against two workers), `content-rules`, `content-read`, `content-delete`, `a8-content` (planted values through both layers: 0 hits in tables, logs, responses and a data-only dump), `backup-prune`, `restore`. Extended: A3/A7 (allow-list, roles matrix, 421 on the new routes), A4, A6, A11 retention, ingest and log-redaction tests, key health, projects, config, backup, the SDK exporter compatibility case.

Build host (embedded PostgreSQL 17, Node 24.20.0), before the last fix commit: 71 files, 736 of 738 passed, 0 skipped; the two failures were timing cases of `content-scheduler.test.ts`, run while the host's load average was 300–900. CI is the gate for these.

Smoke (12.2-3): `console/deploy/smoke.sh` now claims the instance, signs in, creates a project with content on and a key, posts one run with one content item holding a planted fake `sk-ant-` key, and reads it back from the span's content route: the text must be `use [REDACTED:api_key] here` and the planted value must not appear. Verified locally against a non-Docker server (the step's lines run verbatim with `SMOKE_BASE` and `SMOKE_CLAIM_TOKEN`): it passes, and with a value the built-ins don't catch it fails. The run against the built image is CI's.

## Deliberate-break round (§12.4)

58 mutations, 58 red, every file restored and hash-checked, `git status` clean after. Three were green at first; the tests were strengthened (insert rows one per key, first kept, sorted; grandchild-first ids; deterministic BUSY blame with a sleep worker; a rule save never waits for the redaction pool). "Rules on the main thread" is red by a hang: the evil rule blocks the event loop and the run stops at the 900 s limit (exit 124). The list and the results: `research/20261219-console-phase4-premises/build-4.2/`.

## Deviations from §12 (details in the plan's implementation record)

1. K12 worker test uses a 450 ms queue cap, not 100 ms: N2 requires the cap to be at least deadline + 250.
2. 0005 also adds `projects.redaction_rules_saved_at` (the banner counts refusals after the last save) and `content.prefix` (K16 prefix).
3. A batch holding `run.start` / `run.end` also takes `FOR SHARE` on the project row (late child vs concurrent delete); other telemetry-only batches unchanged.
4. Tombstones have a `scope` column (`run`, `session`, `project`, `inherited`) so reads tell `deleted` from `purged`.
5. The project content purge (Q1) and the `purged` state are built here; the screen is 4.3.
6. The restore test checks "the new run's content is still there" with a dump taken after the delete and the new run.
7. Concurrent ingests of the same runs take a sorted per-run advisory lock when the project has tombstones.
8. The worker reports the running rule through a `SharedArrayBuffer`, so a stuck regex still names its rule.

## Not verified here

- Latency targets could not be judged on the build host (load average 300–900): the scheduler test's warm p99 < 100 ms (12.2-3a) and the §14 A2 targets (12.2-13). Measured there with one, two and three bad projects: clean projects kept 100 % of their content (0 refused), warm p99 120–187 ms with a queue wait of at most 62 ms, so most of the excess lies outside the redaction pool. The A2 run on that host misses several targets, including routes this stage does not touch, and measured 57.8 worker ms per MiB against K12's 6–13 ms estimate. CI and a quiet machine decide.
