feat(console): budgets and alerts on the Console server — limits, ack budget block, signed webhooks, secret key rotation (phase 5, stage 5.2)

Stage 5.2 of `plans/20261221T152000Z-butler-console-v1-phase-5-plan.md` (approved r4), §13. Server half of Console 0.3.0; versions stay 0.2.0 until 5.3 releases 0.3.0 with the web screens. Pairs with SDK 0.11.0 (stage 5.1, PR #45): its `budget: true` guard reads the block this PR adds.

## What it does

An admin sets a project's monthly soft and hard limits in USD and, optionally, an HTTPS webhook. Every ingest answer now carries the project's budget state, so an SDK 0.11 app with `budget: true` stops model calls at the hard limit; crossing each limit records one alert per month and sends one signed webhook.

- **Migration 0006** (expand-only): project limits (none set; CHECKs `> 0`, soft ≤ hard), `budget_alerts`, `project_webhooks`, `webhook_deliveries`, the one-row `console_settings`, a covering index `usage (project_id, received_at) INCLUDE (cost_usd, priced)` for the budget query (D17), and `project_keys.last_budget_check_at`.
- **Budget query** (D3, D4, D13, R15): one statement computes the UTC month from PostgreSQL's clock and sums month-to-date spend by `received_at`; unpriced calls count 0 and are counted. USD comes back as numeric text and is rounded exactly to 6 decimals.
- **Ack and `GET /v1/budget`** (§6.3): every 2xx ingest answer carries `budget { state, spentUsd, softUsd, hardUsd, periodStart, periodEnd }`, including the batch just stored. A failed budget query still answers 200 without `budget`, events stored once (D15). `GET /v1/budget` answers `{ budget }` for the guard.
- **Alerts** (§8, OQ1): the ack's spend row decides; `INSERT … ON CONFLICT DO NOTHING RETURNING` gives one alert per threshold per month across concurrent ingests, restarts and limit edits; a new alert with an enabled webhook queues one delivery and wakes the sender.
- **Webhook sender** (D10, D14, N1, R5, R6): its own loop on the jobs leader, woken in-process (~1 s poll otherwise); claim (short transaction, 30 s lease) → send with no DB connection held → record `WHERE status = 'sending' AND attempt = n`. At most one send per project, 16 in all. Standard Webhooks v1 signing: one `webhook-id` per message, fresh timestamp and signature per attempt. Attempts at 0, ~5 s, ~5 min (±20 %); 429/5xx/timeouts retry; 410 disables the webhook (audited, actor `system`). At-least-once: receivers dedupe on `webhook-id`.
- **Address guard** (D9, R2, R8, R9, R10, R11): https only; every resolved address must be public (`net.BlockList`; `::ffff:` unmapped and checked as IPv4; other IPv6 only `2000::/3` minus NAT64/Teredo/6to4/documentation); the connection is pinned to the checked address with an explicit `https.Agent({ keepAlive: false })` (no env proxy), no redirects, `AbortSignal.timeout(5000)` total, re-checked at every send. URL errors answer a reason class only, never the URL.
- **Secret box** (D7, N2, R14): webhook URLs and signing secrets are AES-256-GCM boxes `v1.<kid>.<iv>.<ct>.<tag>` with AAD = project + column + project `created_at` as epoch microseconds from one SQL fragment, shared by server and CLI.
- **`STEWARD_CONSOLE_SECRET_KEY`** (+ `_PREVIOUS`, up to 4; D8, D12, N4, N5): missing = webhooks off (budgets and the SDK stop still work); invalid = refuse to start, never echoed. The server records its key id in `console_settings` at start; `/readyz` is unchanged. **`steward-console secrets rotate`** re-seals boxes under the current key in one transaction, counts only, exit 0/1/2, `ROTATE_SERVER_KEY_MISMATCH` until the server runs the new key.
- **Routes** (§10, §13c; roles matrix extended): budget GET (member) / PATCH (admin, `BUDGET_INVALID`, audited old/new); webhook GET (host only) / PUT (secret once, `WEBHOOK_URL_REFUSED`, `SECRET_KEY_MISSING`) / DELETE; `POST …/webhook/secret` (once); deliveries list (paged); `POST …/webhook/test` (owner OQ2 = yes; one per 10 s; never an alert row).
- **Retention** (D16, N3): projects **with a limit** keep the current UTC month of `usage`; others keep their exact cutoff. Deliveries 30 days. Delete preview and delete cover the three new tables.
- **System and key health** (§8b): `webhooks` (secret key `set`/`missing`, sender `running`/`off`/`no_key`, in flight, cap, pending, pending under an unknown key id), `budgetQuery` (p99, errors); key health `lastBudgetCheckAt`, written by `GET /v1/budget` only, at most once a minute.
- **Docs**: `docs/console.md` "Budgets and webhooks" (with a 10-line verifier), the secret key and rotation order, "From 0.2.0 to 0.3.0", runbook rows; `console.env.example`, server README; CHANGELOG `[Unreleased]` server-half entry.

## How it was verified

- Console server (Node 24.20, PostgreSQL 17, `STEWARD_TEST_PG` and `STEWARD_TEST_PG_LOG` set): `tsc --noEmit` clean; both commands of the `test` script — see "Gates" below.
- Done-when 1–24 of §13 each have a named test (map in the plan's implementation record): migration on a 0.2.0-shaped database with data; ack includes the batch; 10 concurrent crossings → one alert and one delivery; A13 address list plus mixed answers, DNS change after check, redirect and TLS name; spec test vector and an independent verifier; retries with an injected clock and a restart mid-schedule; 410 and 400; isolation with 15 and 17 hanging receivers; proxy env in a child process with a live control; drip receiver; the lease re-send after a killed leader with the same `webhook-id`; jobs off → `pending`; leak tests (planted token through refusals, DNS and TLS failures; answers, server log, audit, delivery rows, PG log; a plain `pg_dump`); rotate through the real bin, twice, idempotent, unknown key exit 1, mismatch exit 2, CLI in another session time zone; a pre-rotation dump opening after two rotations with the `_PREVIOUS` list.
- **Deliberate breaks:** 43 entries (§13's list, the bugs found, and R1 from the code review), **42/43 red** with a resumable runner (restore + hash check after each). B22 (lost wake) stays green: a one-microtask window no test can hit deterministically, bounded in production by the 1 s poll (≤ 1 s, inside DW 18's 2 s).

- **Code review before the PR:** one fix. A webhook whose stored box does not open (or whose webhook was removed meanwhile) was recorded `gone` and then disabled the webhook with a system audit row, as if the receiver had answered 410. Only the receiver's own 410 disables it now. Test written first (red); break R1 (red).

## Numbers (Mac laptop, Node 24.20, PG 17.12; load average 2.31 / 2.64 / 2.88 during the bench)

| What | Result |
|---|---|
| §14 bench: ack p99, 10 exporters × 20 batches of 200 events, project with 93,000 usage rows this month (A2 small seed) | **72.2 ms** (p50 36.9 ms; target ≤ 500 ms); every ack had `budget` |
| Budget query p99 (D17: logged, not gated) | **33.2 ms** over 200 samples, 0 errors |
| DW 12: healthy delivery with 15 / 17 hanging receivers | 20–21 ms / 5,044–5,046 ms (one deadline) |
| DW 18: first attempt after the crossing ingest | 11–14 ms |
| DW 24: DB_BUSY / pool-wait p99 without vs with 16 hanging receivers | 0 / 4.4–5.9 ms vs 0 / 0.02–0.03 ms; no idle-in-transaction sender |

## Gates

| Gate | Result |
|---|---|
| Root `CI=true npx pnpm@10.34.10 check` (Node 24.12) | tsc clean; 70 files, **602 passed, 1 skipped** |
| Console server `tsc --noEmit` (Node 24.20) | clean |
| Console server `vitest run --exclude test/content-scheduler.test.ts` (PG 17, `STEWARD_TEST_PG_LOG` set) | 83 files, **834 passed, 1 failed** (`content-redact-worker`: a phase-4 timing assertion under load average ~3); that file alone right after: **17 passed** |
| Console server `vitest run test/content-scheduler.test.ts` | **3 passed, 1 failed** on the same run (phase-4 warm p99 194 ms vs < 100 ms under load); alone right after: **4 passed** (warm p99 15–30 ms) |
| Console web `vue-tsc --noEmit` (both configs) | clean |
| Console web `vitest run` | 18 files, **163 passed** |

The two timing failures are phase-4 redaction-pool latency checks this PR does not touch; the C3 full run (838 passed, 0 failed) and the re-runs pass. CI on the runner is the deciding run.

## Deviations (all in the plan's implementation record, 18 rows)

- `lastBudgetCheckAt` is written only on `GET /v1/budget` (a refinement of §8b: acks reach every exporter, guard or not).
- `GET /v1/budget` answers 503 on a query failure (the ack keeps D15's 200 without `budget`).
- `error_class` adds `connect`; 429 is `http_4xx` but retried; guard refusals at send time are `refused`, unopenable or removed webhooks `failed`/`gone`.
- Deliveries under an unknown key id are never claimed and are counted on the System row.
- DW 24's idle-in-transaction check counts > 500 ms on `webhook_deliveries` only (the claim's sub-ms gaps are not a held send; the break that holds the send's transaction is red).
- The new System and key-health fields are optional in the shared schema until 5.3.
- The bench ran on the A2 small seed plus the 93,000-row project, in-process.

## Upgrade and rollback

0.2.0 → 0.3.0 runs migration `0006` after the automatic pre-migration dump (`pre-migration.0005-0006.*`). The covering index build takes about 1 s per million `usage` rows. Set `STEWARD_CONSOLE_SECRET_KEY` first to have webhooks. Rollback (D18): a 0.2.0 server refuses a database with `0006` (`DB_NEWER_THAN_CODE`); restore the pre-migration dump with the 0.2.0 image, losing budget limits, alerts, webhooks, deliveries and everything received since the upgrade. SDK 0.11 apps keep working against 0.2.0 (no `budget` block → fail open).

## Not in this PR

The web screens (budget page, webhook settings, one-time secret dialog, delivery log, banners) and the 0.3.0 release are stage 5.3.
