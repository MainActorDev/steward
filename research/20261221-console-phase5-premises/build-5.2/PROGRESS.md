# Stage 5.2 build progress (Console server: budgets and alerts)

Branch `console/5.2-server-budget`, built on `console/5.1-sdk-budget`. Not pushed.

## Chunk plan

- **A:** migration 0006 + console_settings + secret box + budget query + ack block + GET /v1/budget + D16 retention change, with Done-when tests 1, 2, 13, 19, 20 and the box parts of 5/21.
- **B:** alert evaluation + webhook sender (claim/send/record), SSRF guard, signing, retries, jobs-off behaviour, test-webhook route; Done-when 3, 4, 6, 7, 12, 15, 16, 17, 18, 23, 24.
- **C:** `secrets rotate` CLI + console_settings key id, /api routes + roles matrix, delete preview, key-health 'last budget check' column, leak checks, bench; Done-when 5, 8, 9, 10, 11, 14, 21, 22.
- **D:** break round.
- **E:** docs, plan implementation record, PR body.

## Chunk A steps

- [x] A1 migration 0006 (+ `migrate-0006.test.ts` on a 0.2.0-shaped database with the A2 small seed) — DW 1
- [x] A2 config: `STEWARD_CONSOLE_SECRET_KEY` / `_PREVIOUS` (list ≤ 4); invalid key refuses start without echo; missing = `config.secrets` absent (webhooks off)
- [x] A3 secret box `src/webhooks/box.ts` (seal/open, `webhookAad()`, `createdUsSql()`, `keyId`, `SecretKeys`) — box parts of DW 5/21 (`webhook-box.test.ts`)
- [x] A4 budget query `src/budget/spend.ts` (spend + period in one statement, pinned-clock param, exact `usd()` 6-dp rounding, exact `gte`) — DW 20
- [x] A5 ack block + `GET /v1/budget` + D15 (`src/budget/routes.ts`, `budget-ack.test.ts`) — DW 2, 13
- [x] A6 retention floor for usage (`USAGE_CUTOFF` in `jobs/retention.ts`, `retention-budget.test.ts`) — DW 19
- [x] A7 end-of-chunk gates (below)

## Decisions (chunk A)

- 0006 also adds `project_keys.last_budget_check_at` (R13 extra; chunk C builds key health on it) so the stage has one expand-only migration. If the owner said no to that extra, chunk C drops it before the PR.
- `webhook_deliveries` gains `body jsonb NOT NULL` (D6: stored once, re-signed per attempt) and `url_host text` (D11: delivery rows keep the host, never the path); §7's column list did not spell them out.
- `Config.secrets?: SecretKeys` is optional (absent = webhooks off), so existing `Config` literals in tests compile unchanged. `SecretKeys` keeps the bytes in private fields and prints `[secret keys]` for `JSON.stringify` and `util.inspect`.
- Key format: 32 bytes in standard base64 (`openssl rand -base64 32`); `_PREVIOUS` without a current key refuses to start.
- `readSpend(db, projectId, at?)`: `at` pins PostgreSQL's clock for the R15 test (`coalesce($2, now())`); production passes nothing, so period and spend share `now()` in one statement. Spend comparisons (`state`) use exact numeric-text comparison, not floats.
- `GET /v1/budget`: the ingest content-type/encoding hook now skips GET/HEAD (no body). A failed query there answers 503 `DB_UNAVAILABLE` (no events to protect; the SDK counts it as a check error and fails open). The ack keeps D15: 200 without `budget`.
- `budget_query_errors` and the query p99 live in `BudgetQueryMetrics` (`app.budgetMetrics`); not yet on the System API (chunk C, §8b).
- Pre-5.2 whole-ack assertions in 6 test files now go through `ack()` (test/helpers/ingest.ts), which checks the `budget` block and strips it.
- `migrate-0005.test.ts` now stops at 0005; `pre-migration.test.ts` expects `0005-0006` and max id 5→6.

## Commits

- `dfac84a` feat(console): migration 0006 budgets, alerts, webhooks, console_settings and the covering index (5.2)
- `a1072f9` feat(console): secret box with project, column and created_at AAD, and STEWARD_CONSOLE_SECRET_KEY config (5.2)
- `9a4d5a0` feat(console): budget block in the ingest ack and GET /v1/budget, spend and period in one statement (5.2)
- `fc2a74b` feat(console): keep the current UTC month of usage for projects with a budget limit (5.2)

## Gate numbers (end of chunk A, Node 24.20, PG 17.12 embedded)

- `tsc --noEmit` (console/server): clean.
- 33 files (migrate*, pre-migration, restore, webhook-box, config, budget-ack, retention*, ingest-*, read-*, a4, a6, content-ingest, content-redact-worker, allow-list, app, web): **395 passed, 2 failed, 0 skipped**.
- The 2 failures are pre-existing on the 5.1 base `32b15e8` (same 2 fail there in a detached worktree): `read-errors` (7 error groups vs 6) and `read-runs` (31 runs vs 30). Cause: 5.1 added a `BUDGET_EXCEEDED` run to `contracts/events/v1/denied.jsonl`, which the Console read fixtures count. **Chunk B must fix these expectations first** (test-only).

## Next (chunk B starts here)

1. Fix the 2 read-fixture expectations above.
2. `src/budget/alerts.ts`: after commit, reuse `readSpend` (period from the same statement), `INSERT INTO budget_alerts … ON CONFLICT DO NOTHING RETURNING`, a pending delivery when an enabled webhook exists; hook it into `ingest/route.ts` next to `ackBudget` (one query, not two).
3. Webhook sender (claim/send/record), SSRF guard, signing, retries, jobs-off, test route.
