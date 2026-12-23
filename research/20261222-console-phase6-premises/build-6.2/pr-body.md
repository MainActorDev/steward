feat(console): approvals on the Console server — approval rows, long-poll with caps, decisions, inbox, webhook events (phase 6, stage 6.2)

Stage 6.2 of `plans/20261222T101016Z-butler-console-v1-phase-6-plan.md` (approved r4), §13. Server half of Console 0.4.0; versions stay 0.3.0 until 6.3 releases 0.4.0 with the inbox screens. Pairs with SDK 0.12.0 (stage 6.1): its `consoleExporter({ approvals })` interceptor talks to the `/v1` routes this PR adds.

## What it does

An app's gated tool call waits for a person. The SDK posts an approval and long-polls it; an admin approves, denies (optional reason) or edits the args; the poll answers at once and the tool runs or not.

- **Migration 0007** (expand-only): `approvals` (unique `(project_id, span_id)`, state and outcome CHECKs, `args_sha256`, indexes for the inbox, history and retention) and `project_webhooks.events` (`{budget}` for every existing webhook; CHECK: a non-empty subset of `budget`, `approval`).
- **`/v1` routes** (§6.3), inside the `/v1` scope (key auth, the key's rate bucket, the media-type hook with a bodyless-`DELETE` exemption): `POST /v1/approvals` (D5 idempotent on the span: `INSERT … ON CONFLICT DO UPDATE … RETURNING (xmax = 0)`; another call on the span → `409 APPROVAL_CONFLICT`; expiry clamped to 1 s – 30 min in SQL on the database clock), `GET /v1/approvals/:id?wait=0..25`, `DELETE /v1/approvals/:id[?reason=too_late]` (Stop; the too-late report sets `outcome` on an approved/edited row only; any other `reason` → 400). Another project's id or a malformed one → 404.
- **Args are content** (D9, OQ1 a): the SDK-redacted args are redacted again on the scheduler (built-ins + project rules, content on or off) before the row is stored; a refusal → 503 with the scheduler's code, nothing stored.
- **Long-poll without a database connection** (D3, D4, D18, p2, p8): an in-memory waiter registry keyed by (project, id); caps checked before any query (per project 50, then instance 200, both `STEWARD_CONSOLE_APPROVAL_WAITS*`; a per-project cap above the instance cap refuses to start); one waiter per id (the older poll answers `superseded`); registered before the first read; a decision or cancel wakes it after the commit; a closed client frees its slot and writes nothing; `preClose` answers every parked poll `503 SHUTTING_DOWN` + `Retry-After`.
- **App gone** (D11, V6): no parked waiter and no poll for 30 s (`last_polled_at`, written at most every 10 s).
- **Decisions, inbox, history** (§6.4, D7, D8, D17): `POST /api/projects/:id/approvals/:approvalId/decision` (admins, CSRF): one conditional `UPDATE … WHERE state = 'pending' AND expires_at > now()` and the `approval_decided` audit row (no args, no reason text) in one transaction; one winner, `409 APPROVAL_ALREADY_DECIDED` naming who, the same admin again → 200; after the expiry → `409 APPROVAL_EXPIRED`. Edits only when nothing was redacted or cut; an edit holding a secret → `APPROVAL_EDIT_SECRET`; U+0000 or a lone surrogate → `400 APPROVAL_INVALID` naming the field, no SQL. Inbox (members): pending, soonest expiry first, ≤ 500 rows with `total`, each with `appGone`; history newest first, paged, with `outcome` and unread expired rows.
- **Live and trace** (D12, V11, V12, W4): `/api/live` sends `approvals { projects: { <id>: true } }` only to streams that may read the project; the run trace's tool span carries `approval { id, state, outcome }` from one query per trace read.
- **Webhook events** (OQ2 c, W1): `PUT /api/projects/:id/webhook` `{ url?, events? }` (`events` alone never rotates the secret; `400 WEBHOOK_EVENTS_INVALID` before SQL); the alert writer sends budget alerts only to webhooks with `budget`; a new approval queues one signed `approval.requested` message (no args; id, tool, project, run, `expiresAt`, inbox link) in the create statement, only for an enabled webhook with `approval`. "Send test" always sends.
- **Retention** (D20, V2): approval rows go when they ended longer ago than the project's content retention, at most 30 days (30 with content off). The delete preview and the delete include `approvals`.
- **System** (§6.4): `/api/system` `longPolls { open, cap, perProjectCap, byProject }`; the approval routes stay out of the ingest metrics.
- **Docs**: `docs/console.md` "Approvals on the Console (stage 6.2)" (routes, roles, caps, retention, the deny reason that also lives in the run's tool-span note under span retention, webhook events with the exact body and "ignore unknown `type` values"), "From 0.3.0 to 0.4.0"; server README and `console.env.example` (caps); `bench/README.md`; CHANGELOG `[Unreleased]` server-half entry; the design's Ledger records D5 (span id, not a request id) and D20.

## How it was verified

- Console server (Node 24.24, PostgreSQL 17, `STEWARD_TEST_PG` and `STEWARD_TEST_PG_LOG` set): `tsc --noEmit` clean; both commands of the `test` script; see "Gates".
- Done-when 1–21 of §13 each have a named test, among them: 20 × 50 concurrent creates with 0 empty answers; 200 parked polls with pool `waitingCount` 0 and the 201st refused before any query; one project's 50 polls not blocking another's; a wake < 100 ms and the D18 race; `app.close()` with 50 parked in < 1 s; 20 concurrent decisions → 1 winner and 1 audit row; the decision `UPDATE`'s own expiry fence (the row expires between the read and the `UPDATE`); planted values absent from rows, answers, logs, audit and the PG log; p9 case c for retention; one approvals query for a 200-span trace; p10 on the real `evaluateAlerts`; a 4 s-gap poll stream that never reads `appGone`.
- **A9, Console half** (`a9-approvals.test.ts`): the 6.1 SDK from this branch — a real `runLoop` with `consoleExporter({ approvals })` — against the real server on a port: approve (trace shows `approved`), deny with a reason, edit, an approve that reaches the app after its deadline (not run; history `approved` + `outcome: too_late`, "approved, too late: not run"), Stop (`ABORTED`, row `cancelled`), and a 0.3.0-shaped Console (404 → denied `approvals unavailable: 404`, one log line).
- **Deliberate breaks:** 54 entries (§13's list, the chunk spot lists, R1 from the owner's code review, R2–R3 from the first CI run: a poll parking after the close began, and the shutdown 503 keeping the socket alive), **54/54 red** with a resumable runner (restore + hash check after each). Four first-pass greens became tests before the PR: the `UPDATE` expiry fence, concurrent creates queuing one webhook message, the audit row inside the transaction (a trigger that refuses the audit insert), and expiry on the database clock (an app clock skewed by an hour).

## Numbers (Mac laptop, Node 24.24, PG 17; `bench/approvals.ts`, two runs)

| What | Result |
|---|---|
| §14: ingest ack p99 with 200 parked polls, 1 decision/s, 10 exporters × 200-event batches | **26.0 / 24.8 ms** (p50 14.9 / 14.4 ms; target ≤ 500 ms) |
| Pool wait p99 (a probe every 50 ms) | 0.1 ms |
| Decision → poll answer p50 / p99 (real socket, logged) | 12.8 / 16.2 ms and 13.8 / 20.8 ms (p2 model 6–9 ms in-process) |
| Safety | 200 parked at start, 0 `DB_BUSY`, 0 non-200 acks, 0 refusals after parking, 15/15 decided polls answered `approved` |

## Gates

| Gate | Result |
|---|---|
| Root `CI=true npx pnpm@10.34.10 check` (Node 24.12) | tsc clean; 73 files, **644 passed, 6 skipped** (the `STEWARD_TEST_PG`-gated tests) |
| Console server `tsc --noEmit` (Node 24.24) | clean |
| Console server `vitest run --exclude test/content-scheduler.test.ts` (PG 17, `STEWARD_TEST_PG` + `STEWARD_TEST_PG_LOG` set) | 92 files, **898 passed, 0 failed, 0 skipped** |
| Console server `vitest run test/content-scheduler.test.ts` | **3 passed, 1 failed** in that run (the phase-4 "warm p99 < 100 ms" check: 109 ms at load average ~3.4); alone right after: **4 passed** (warm p99 21–29 ms) |
| Console web `vue-tsc --noEmit` (both configs) | clean |
| Console web `vitest run` | 22 files, **209 passed** |
| Local-path grep on lines added since `origin/main` | 0 matches |

The one timing failure is a phase-4 redaction-pool latency check this PR does not touch (the same check failed under load in the 5.2 PR body). After the full run one test gained its PostgreSQL-log leg (`approvals-v1`, re-run green: 10 passed). CI on the runner is the deciding run.

## Deviations (all in the plan's implementation record, 14 rows)

- `args_sha256` column: a resend is matched on the SDK's args hash, not the redacted text.
- `decided_at` = when the row ended (decision, cancel, lazy expiry); history includes unread expired rows.
- The per-project cap is checked before the instance cap (`scope: project` when both are full).
- Oversize args `413 APPROVAL_INVALID`; scheduler refusals 503 with the scheduler's code; malformed ids 404 from the handler.
- `PUT …/webhook` `{ url?, events? }`: a checkbox save never rotates the secret.
- The `approval.requested` delivery is inserted in the same statement as the approval.
- The inbox carries `total` (one page of ≤ 500).
- The new response fields (`longPolls`, webhook `events`, trace `approval`) are optional in the shared schema until 6.3.

## Upgrade and rollback

0.3.0 → 0.4.0 runs migration `0007` after the automatic pre-migration dump (`pre-migration.0006-0007.*`); the table is empty and existing webhooks keep `budget` only. Rollback: a 0.3.0 server refuses a database with `0007` (`DB_NEWER_THAN_CODE`); restore the pre-upgrade dump with the 0.3.0 image, losing every approval, the webhook event choices and everything received since the upgrade. SDK 0.12 apps with `approvals` then deny every gated call (`approvals unavailable: 404`); other tools run.

## Not in this PR

The inbox and history screens, the nav count badge, the webhook event checkboxes, the System long-poll tile and the 0.4.0 release are stage 6.3. **6.3 must serve `/p/:projectId/approvals`**: the `approval.requested` message's `inboxUrl` points there.
