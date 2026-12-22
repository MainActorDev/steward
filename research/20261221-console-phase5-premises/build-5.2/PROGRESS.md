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

## Chunk B (alerts, sender, guard, signing, test route)

Steps:
- [x] B1 code: `budget/alerts.ts`, `webhooks/{sign,ssrf,send,store,routes}.ts`, `jobs/webhooks.ts`, wiring (`ackBudget` → alerts → wake; sender started on the jobs leader in `startJobs`; `main.ts` builds it only with a key) — commit `6961420`
- [x] B2 role-matrix row + boot migration count — `d1c8696`
- [x] B3 `webhook-send.test.ts` (DW 4 address + send parts, 6, 16, redirect, TLS name, pin) — `bcb5355`
- [x] B4 `webhook-sender.test.ts` (DW 3, 7, 17) — `c641635`
- [ ] B5 NOT DONE (time): DW 12 (15/17 hanging receivers), 15 (proxy env child process), 18 (first attempt < 2 s after ingest with a started sender; jobs off → pending + status), 23 (leak test: unparsable token URL, DNS and TLS failures; grep logs, answers, audit, deliveries), 24 (16 hanging + ingest pool-wait/DB_BUSY numbers, `idle in transaction` check, leader killed mid-send → re-sent after lease, same id). Also the test route's own tests (202, 429 within 10 s, audit host only, no alert row, 404/409).

Decisions (chunk B):
- `error_class` adds `connect` (connection refused/reset) to §15's fixed list; it retries like a timeout. A box that does not open, or a missing/disabled webhook at send time, records `failed` + `gone` (never sent).
- A guard refusal at send time records status `refused` (no retry).
- 429 is `http_4xx` but retryable (D10).
- `::ffff:` mapped addresses are unmapped first (`unmapIpv4`, exact `::ffff:0:0/96` only) and checked against the IPv4 list, so `::ffff:8.8.8.8` is allowed and `::ffff:127.0.0.1` refused; every other IPv6 must be in `2000::/3` minus the translation/doc ranges.
- The sender's clock is injectable (`now`) and used for due checks, leases and `next_attempt_at`; alert deliveries are inserted with SQL `now()`.
- Record statement: `WHERE id = $1 AND status = 'sending' AND attempt = $n` (the attempt guard also stops a re-claimed row's late first result).
- Deliveries whose webhook is under a key id this instance does not hold are never claimed (stay `pending`; chunk C's System row shows them).
- Audit: new `SYSTEM_ACTOR` (`kind: 'system'`, label `system`); actions added for §13c (`budget_updated`, `webhook_set`, `webhook_removed`, `webhook_disabled`, `webhook_tested`, `webhook_secret_rotated`, `secrets_rotated`).
- Test route: 202 `{ deliveryId, host }`; 409 `SECRET_KEY_MISSING` without a key; 404 without a webhook; 409 `WEBHOOK_DISABLED` when disabled; the 10 s limit is in memory per instance.
- Sender status for the System row: `app` has no decoration yet; `WebhookSender.running()`/`inFlight()` exist for chunk C.

Chunk B gate (Node 24.20, PG 17.12): `tsc --noEmit` clean; 18 files (webhook-*, budget-ack, roles-matrix, boot, audit, ingest-*, a6, content-ingest, allow-list): **352 passed, 0 failed, 0 skipped**. Break list: `mutations.json` (chunk-B entries, not run).

## Chunk C1 (open chunk-B Done-when tests)

Steps:
- [x] `specVerify` moved to `test/helpers/verify.ts`; `senderStatus()` (System-row data: running/off/no_key, in flight, cap, pending, pending under an unknown key id) and `app.webhookSender`
- [x] DW 18 + test-route tests (`webhook-route.test.ts`) — found and fixed two sender bugs: a row inserted with PG `now()` (µs) was not due on the JS clock in the same millisecond (waited for the poll; ~1 in 5 runs), and a wake landing after the claim loop's last check was lost. Commit `353c02f`.
- [x] DW 12 (`webhook-isolation.test.ts`) — `036dd53`
- [x] DW 15 (`webhook-proxy.test.ts` + `helpers/proxy-child.ts`, child process with the env set before start) — `325143b`
- [x] DW 24 (`webhook-pool.test.ts`) — `e02e306`, `ee87db1`
- [ ] DW 23 leak test NOT DONE (time). Plan: plant a token in an unparsable URL (`checkWebhookUrl` + C2's PUT answer), a DNS-failing and a TLS-failing URL through the test route + sender with a captured app log (`logStream`); grep answers, captured log, `audit_log`, every `webhook_deliveries` column, and the PG log (`pg.log` of the scratch cluster; pass its path via an env var such as `STEWARD_TEST_PG_LOG`, so CI states the leg it cannot run).

Measured (Node 24.20, PG 17.12, this Mac):
- DW 12: 15 hanging → healthy left after 20–21 ms; 17 hanging → after 5,044–5,046 ms (one 5 s deadline).
- DW 18: first attempt 11–14 ms after the crossing ingest (sender poll set to 60 s, so only the wake can meet it).
- DW 15: recorder saw nothing from the pinned send (1 lookup, 200); the default-agent control produced `CONNECT hook.test:<port>` (env live).
- DW 24 (4 exporters × 20 batches of 200 events, A2 concurrency): without webhooks DB_BUSY 0, pool-wait p99 4.4–5.9 ms; with 16 hanging receivers in flight DB_BUSY 0, pool-wait p99 0.02–0.03 ms; idle-in-transaction on `webhook_deliveries` for > 500 ms: 0. Probe count is small (8–11 per run): the probe also queries `pg_stat_activity`; read the p99 as a sanity check, not a bench (§14's bench is C2).
- Decision: the idle-in-transaction check counts only connections idle in a transaction on `webhook_deliveries` for > 500 ms; the claim's own multi-statement transaction shows a sub-ms gap under load, which is not a held send.

Gate C1: `tsc --noEmit` clean; 19 files (webhook-*, budget-ack, roles-matrix, ingest-*, a6, content-ingest): **298 passed, 0 failed, 0 skipped**. `mutations.json`: B6/B13/B17/B18/B19 now runnable (B19 has a find/replace), B21 (JS-clock due check) and B22 (lost wake) added; every `find` matches once.

## Chunk C2 (/api routes, leak test, retention, delete preview, System and key health)

Steps:
- [x] DW 23 leak test, DW 8 delivery retention (30 days by `created_at`), DW 14 delete preview + cascade, /api routes (§10) with audit actions (§13c), roles-matrix rows (DW 9 for the new routes) — `bc519b8`
- [x] System rows (`webhooks`: secret key `set`/`missing`, sender `running`/`off`/`no_key`, in flight, cap, pending, pending under an unknown key id; `budgetQuery`: p99, samples, errors) and key-health `lastBudgetCheckAt` — `bfbb1df`

Decisions / deviations (C2):
- Accepted from C1, recorded here: the DW 24 idle-in-transaction check counts only connections idle in a transaction on `webhook_deliveries` for > 500 ms (the claim's own sub-ms gaps under load are not a held send); break B19 holds the transaction for the whole send, so it stays red-able.
- Limits use `PATCH /api/projects/:id/budget` as plan §10 says (the C2 brief said PUT); `{ softUsd?, hardUsd? }`, null clears, stored with at most 6 decimals.
- `WEBHOOK_URL_REFUSED` carries the reason class in `detail` (`the webhook URL was refused: <reason>`): `HttpProblem` has no extension fields. The save-time check uses the same guard and resolver as the sender (`AppDeps.webhookSend` is the test seam).
- `GET …/webhook` answers host, enabled, disabled reason, `keyKnown`, created/updated, last delivery; never the URL path or secret, for any role. The secret is answered only by PUT and `POST …/webhook/secret`.
- `POST …/webhook/secret` on a webhook under an unknown key answers `409 WEBHOOK_KEY_UNKNOWN` (save the URL again).
- Deliveries list: newest first, `limit` ≤ 100 (default 50), cursor `before=<created_at µs>_<id>`.
- `lastBudgetCheckAt` is written by `GET /v1/budget` only, not by acks: every ack carries `budget`, so acks would mark SDK 0.10 exporters (which ignore it) as running the guard, and §8b's point is "which app processes use the guard". At most one write per key per minute, never fails the check.
- `SystemResponse.webhooks`, `SystemResponse.budgetQuery` and `KeyHealth.lastBudgetCheckAt` are optional in the shared schema so the web's fixtures keep compiling; the server always sends them. 5.3 can make them required.
- DW 23's PG-log leg reads `STEWARD_TEST_PG_LOG` (bytes appended since the test started) after a forced FK failure on `project_webhooks`; without the variable it prints a NOTE and skips that leg only.

Gate C2 (Node 24.20, PG 17.12, `STEWARD_TEST_PG_LOG` set): server `tsc --noEmit` clean; web `vue-tsc --noEmit` clean (web unit tests not run); 31 files (system-budget, read-*, key-health, keys, ingest-*, webhook-*, budget-ack, roles-matrix, projects, retention*): **352 passed, 0 failed, 0 skipped**. DW 23: PG log checked (470 new bytes), token absent. `mutations.json`: C2–C11 added (32 entries; every `find` matches once).

Not done in C2: nothing from the C2 list. Left for C3 as briefed: `secrets rotate` + `console_settings` key id written at start (DW 5, 21, 22), leak checks incl. the pre-rotation dump restore (DW 10), bench (DW 11).

## Chunk C3 (secrets rotate, leak checks, bench)

Steps:
- [x] `src/webhooks/rotate.ts` (`recordKeyId` at start in `main.ts`, `rotateSecrets`), `steward-console secrets rotate` in `src/cli.ts` (bin unchanged), `test/secrets-rotate.test.ts` through the real bin (`execFile`) — `c6c9081`
- [x] `bench/budget.ts` (§14) and a PATH-portable pg_dump in the rotate test — `1880bf5`

Done-when covered by `secrets-rotate.test.ts`:
- DW 5: re-seal round trip; unknown key id → exit 1 with counts; rotate twice idempotent (`0 re-sealed, 1 already…`); boxes the CLI re-seals open in the server, and a box the server seals is left alone by rotate and opens; the CLI runs with `PGTZ=Asia/Jakarta` on a project whose `created_at` has microseconds (byte-equal AAD through the shared `WEBHOOK_ROW_SQL`/`createdUsSql`/`webhookAad`).
- DW 21 (box parts in chunk A) plus the CLI leg above.
- DW 22: `ROTATE_SERVER_KEY_MISMATCH` (exit 2) until the server recorded the same key; `recordKeyId` warns "instances disagree on the secret key" when the recorded id is neither its current nor in its `_PREVIOUS` list; `/readyz` answers exactly `{ status: 'ready', migrations: 6 }` (0.2.0 shape); two rotations (k1 → k2 → k3) and a custom-format dump from before the first restores and opens with `k3` + `_PREVIOUS=k2,k1`, does not open with `k2` alone listed, and with only `k3` reads as unknown key (`pendingUnknownKey: 1`, webhook GET `keyKnown: false`), no crash.
- DW 10: a plain `pg_dump` holds sealed boxes (`v1.<kid>…`) and none of: the three keys (base64 and hex), the webhook secret (with and without `whsec_`), the URL path token, the ingest key; the captured server log (trace level, through PUT webhook, ingest, `GET /v1/budget`) and the PG log (`STEWARD_TEST_PG_LOG`) neither.

Bench (DW 11), `node --import tsx bench/budget.ts --seed small`, Node 24.20, PG 17.12 embedded, this Mac, load average 2.31 / 2.64 / 2.88 (`uptime` before and after):
- seed: A2 small + project `big` with 93,000 `usage` rows this month (100,500 after the run), limits set; seeded in 2.1 s;
- 10 concurrent exporters × 20 batches of 200 events (200 acks, in-process `inject`): ack p50 36.9 ms, **p99 72.2 ms** (target ≤ 500 ms), max 72.7 ms; acks without `budget`: 0;
- budget query (D17, logged not gated): **p99 33.2 ms** over 200 samples, 0 errors.
- The bench leaves database `p5bench_1797872558371` for the parent to drop (children may not DROP DATABASE).

Decisions / deviations (C3):
- §8b refinement, for the implementation record: `lastBudgetCheckAt` is written only on `GET /v1/budget` (C2), accepted by the parent.
- Bench uses the A2 **small** seed (the full seed was not run in the time box) and in-process `inject` instead of TCP: it measures the route, the pool and the budget query, not socket overhead. The 93,000-row project (p4's shape) is the part the budget query depends on.
- `secrets rotate` exit codes: 0 all under the current key, 1 any box under an unknown key id, 2 key-id mismatch / no key / bad config. Counts only on stdout; key ids never printed.
- `recordKeyId` runs at every start when a key is set; with no key the row is left as is.
- Rotate's audit row: `secrets_rotated`, actor `cli`, `{ resealed, current, unknown }`.
- Break list D6 (server not recording its key id at start) has no covering test yet: the rotate test calls `recordKeyId` directly; a boot-with-key assertion is needed (chunk D). D10 (`/readyz` key id) needs a find/replace in D.

## Next (after chunk C2; superseded by C3 above)

1. `secrets rotate` CLI and the server writing `console_settings.current_key_id` at start (DW 5, 21, 22); `ROTATE_SERVER_KEY_MISMATCH`; `/readyz` unchanged.
2. DW 10 leak checks (logs, answers, audit, metrics, `pg_dump`, the pre-rotation dump restore with only the new key → System row `pendingUnknownKey`/`keyKnown: false`).
3. DW 11 bench (§14).

## Next (after chunk C1; superseded by C2 above)

1. DW 23 leak test (above).
2. C2 scope: `secrets rotate` + `console_settings` key id, /api budget and webhook routes (PUT answers `WEBHOOK_URL_REFUSED` reason class), delete preview, key health, System API rows (`senderStatus`, `budgetMetrics`), leak checks, bench.

## Next (after chunk B; superseded by C1 above)

1. Finish chunk B's open Done-when tests first: 12, 15, 18, 23, 24 and the test-route tests (B5 above). Helpers exist: `test/helpers/receiver.ts` (local TLS receiver with `/hang`, `/drip`, `/s/<code>`, `/seq/<name>`, stub resolver, loopback allow seam) and `specVerify` (export it from a helper instead of `webhook-send.test.ts`, which re-runs that file's tests when imported).
2. Then chunk C's own scope (rotate CLI + console_settings key id, /api routes, delete preview, key health, leak checks, bench).

## Gate C3 (full console server suite)

`tsc --noEmit` clean. The package's `test` script, run as its two commands (`vitest run --exclude test/content-scheduler.test.ts && vitest run test/content-scheduler.test.ts`; `pnpm run test` itself aborted under pnpm 11 without a TTY, `ERR_PNPM_ABORTED_REMOVE_MODULES_DIR_NO_TTY`, the known pnpm 10/11 split), with `STEWARD_TEST_PG` and `STEWARD_TEST_PG_LOG` set, Node 24.20: **83 files, 834 passed** (66.8 s) **+ content-scheduler 4 passed** (31.0 s) = **838 passed, 0 failed, 0 skipped**. `mutations.json`: D1–D10 added (42 entries; every `find` matches once; D10 has a note instead).

## Next (chunk D: break round)

Run `mutations.json` B1–B22, C2–C11, D1–D10 per the butler skill's break-round rules (NO_COLOR, count failed files, ~3× timeouts, restore in `finally` + hash check). First give D6 a covering test (a boot with `STEWARD_CONSOLE_SECRET_KEY` set writes `console_settings`) and D10 a find/replace.

## Chunk D (break round)

Steps:
- [x] D6 covered: `boot.test.ts` starts the real bin with `STEWARD_CONSOLE_SECRET_KEY` and reads `console_settings.current_key_id` (no `recordKeyId` call in the test); `/readyz` body and boot log never hold the key or its id. D10 given a find/replace (key id added to `readiness()`). — `4400569`
- [x] `run-breaks.py` (resumable: `.inflight.json` restores a mutation left by a killed run; per-entry `timeout` = max(60 s, 3 × the clean run of the same files, cached in `break-baselines.json`); results appended to `break-results.json` after each entry) — `e56bf23`
- [x] Round 1: all 42 entries, 39 red. Greens: B2, B22, D2.
- [x] B2 (alert insert without `ON CONFLICT`): the primary key still allows one alert, so counts stayed right; the losers raised unique violations, caught and logged as `budget alert evaluation failed`. Test strengthened: the 10-concurrent-ingest test asserts no such warning. Re-run: **red** (3 failed tests). — `907f4c2`
- [x] D2 (`_PREVIOUS` read as a single key): the dump test built `SecretKeys` directly, so config parsing was never on the path. Added a CLI `secrets rotate` on the restored pre-rotation dump with `_PREVIOUS=k2,k1` (must re-seal the k1 box) and listed `webhook-box.test.ts` (it checks both previous ids parse). Re-run: **red** (2 failed tests, 2 files). — `907f4c2`
- [x] B22 (lost wake after the claim loop): green 6 of 6 runs (1 in round 1 + 5 repeats). Recorded as not observable by these tests: the window is one microtask between the loop's last `again` check and `finally`, and the C1 flake it was suspected of was the clock bug (B21, red). In production the 1 s poll bounds a lost wake to ≤ 1 s, inside DW 18's 2 s. Kept in the list as documentation; no test change.

Result: **41 / 42 red** (latest result per entry; B22 green with the reason above). Every mutation was restored with a hash check; `git status` clean after the round. The round is complete.

## Chunk E (docs, implementation record, PR body, final gates)

- [x] `docs/console.md` "Budgets and webhooks (stage 5.2)", "From 0.2.0 to 0.3.0", runbook rows; `console.env.example`, compose comment, server README variables; CHANGELOG `[Unreleased]` server-half entry — `e6d02da`
- [x] Plan implementation record "Stage 5.2" (18 deviations, bugs caught, breaks, numbers, §13 changes); `pr-body.md`
- [x] Final gates (outputs kept outside the repo):
  - root `CI=true npx pnpm@10.34.10 check`, Node 24.12: tsc clean, 70 files, 602 passed, 1 skipped;
  - server `tsc --noEmit` clean; `vitest run --exclude content-scheduler`: 834 passed, 1 failed (`content-redact-worker`, phase-4 timing under load ~3; alone after: 17 passed); `content-scheduler`: 3 passed, 1 failed (warm p99 194 ms vs 100; alone after: 4 passed);
  - web `vue-tsc --noEmit` (both configs) clean; web `vitest run`: 18 files, 163 passed.
- [x] Leak grep: every added line of the 28 commits since the local `origin/main` (850f482) plus the working tree, for local absolute paths, the user name, the agent cache directory and the employer name: **0 hits**.
