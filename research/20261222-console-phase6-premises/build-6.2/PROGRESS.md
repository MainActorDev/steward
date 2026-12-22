# Stage 6.2 build progress (Console server: approvals)

Branch `console/6.2-server-approvals`, built on `console/6.1-sdk-approvals` @ `534f7ae` (plan r4 + the finished 6.1
SDK). Not pushed. Plan: `plans/20261222T101016Z-butler-console-v1-phase-6-plan.md` §13 (Done-when 1–21), D3–D20,
§6.3–§6.4, §7, §9, §10, §13c, §14, §19, §20. Model for chunking, break round and PR body:
`research/20261221-console-phase5-premises/build-5.2/`.

Gates: Node v24.24.0, the scratch PG 17.12 cluster (`STEWARD_TEST_PG=postgres://postgres@127.0.0.1:55432/postgres`;
test databases are the harness's `steward_test_<run>_*`, dropped by its teardown); every commit gated on
`tsc --noEmit -p console/server && vitest run <files> > out.log 2>&1 && git commit`.

## Chunk plan

- **A — migration, store, `/v1` routes.** Migration `0007_approvals.sql` (the `approvals` table, its two partial
  indexes, `project_webhooks.events` with the non-empty CHECK); `src/approvals/store.ts` (create upsert D5 with the
  expiry clamped in SQL D6, read with the lazy expiry write D10, cancel, too-late report D19); `src/approvals/routes-v1.ts`
  registered inside the `/v1` scope (`POST`, `GET ?wait=` answering at once until chunk B parks it, `DELETE`
  `[?reason=too_late]`), the media-type hook's `DELETE` exemption, args through the redaction scheduler before the
  insert, malformed id → 404, `last_polled_at` (≤ once per 10 s). DW 1, 2 (create/scope/idempotency/conflict parts),
  6 (clamp part), 7 (scheduler, store-after-scheduler parts), 8 (`/v1` cross-project and malformed-id parts), 16
  (store and `/v1` parts), 21 (enum and cross-project parts).
- **B — waiter registry and the long-poll.** `src/approvals/waiters.ts`: keyed by (project, approval id); caps checked
  before any DB work in the D4 order (one waiter per key → `superseded`, per-project cap, instance cap; 503
  `APPROVAL_WAITS_FULL` + `Retry-After: 2` + `scope`); caps from config (`STEWARD_CONSOLE_APPROVAL_WAITS` 200,
  `_PER_PROJECT` 50, `ConfigError` when per-project > instance); register before the first read (D18); wake after
  commit; `close` removes the waiter and skips the final re-read (no `last_polled_at` for a dead client); `preClose`
  answers parked polls `503 SHUTTING_DOWN`; `appGone()` = no parked waiter AND `last_polled_at` older than 30 s. DW 3,
  4, 12, 15, 20 (+ 2's "201st → 503 before any query").
- **C — `/api` and the read side.** `src/approvals/routes-api.ts`: inbox (`state=pending|decided`, keyset cursor with
  an upper bound, server `now`, `appGone`, `editable`), decision route (D7 one conditional `UPDATE` + audit in one
  transaction, idempotent repeat, 409s; server fence D17; edit rules D8 incl. the V8 poison refusal and the secret
  refusal through the built-ins), roles (member 403, admin, local), CSRF (V10), audit action `approval_decided` (D14),
  the SSE `approvals` event through the publisher honouring `readable()` (D12, V11) wired to the store's change
  callback (create, decision, cancel, expiry write, too-late report), the trace read's `approval` field with ONE
  `ANY($2)` query (W4, query-counting pool wrapper), `read/schemas.ts`. DW 5, 6, 7, 8, 10, 16, 17, 21 (SSE part).
- **D — webhook events.** `PUT /api/projects/:id/webhook` gains `events` (validated before SQL: non-empty subset of
  `{budget, approval}` → else 400), the alert writer's join gains `AND 'budget' = ANY(w.events)` (p10), the test button
  keeps sending, `approval.requested` delivery (no args) queued in the approval-create transaction only for a webhook
  with `approval` ticked, sender woken; nothing sent with jobs off. DW 18, 19.
- **E — the rest and the stage close.** Retention class `approvals` by D20 (`retention.ts`), project delete preview
  counts approvals, `/api/system` `longPolls { open, cap, perProjectCap, byProject }`, approval routes absent from the
  ingest metrics, bench §14 (200 parked polls + 1 decision/s, ack p99 ≤ 500 ms), A9 server half with the 6.1 SDK
  (`consoleExporter({ approvals })` against the real app), docs (`docs/console.md` Approvals server section incl. D20's
  retention line and the owner-review note below, design Ledger D5 deviation, migrations README row, CHANGELOG
  `[Unreleased]` first), the plan's 6.2 implementation record, the break round (`mutations.json`, `run-breaks.py`, every
  mutation red), full gates (`tsc`, the whole server suite on PG, root `pnpm check`), PR body. DW 9, 11, 13, 14 + the
  break list. May split into E1 (retention/system/bench/A9) and E2 (breaks, docs, record, PR body).

### Owner-review note (carry into D20's docs line and the implementation record)

The SDK's deny reason ("denied by <label>: <reason>") is also stored as the tool span's decision note, which follows
the RUN's retention, not D20's approval-row retention. Accepted as designed (plan §11.1 row 9 shows the note on the run
page); `docs/console.md`'s retention line says so plainly.

## Chunk A steps

- [x] A1 migration 0007 + `migrate-0007.test.ts` on a 0.3.0-shaped database (A2 small seed + a phase-5 webhook, alert
      and delivery): dump `pre-migration.0006-0007.*` first, rows untouched, webhook reads `{budget}`, index defs, the
      0001–0006 migration set refuses the migrated database `DB_NEWER_THAN_CODE` naming 0007, state/outcome/events CHECKs,
      cascade on project delete; older expectations moved (`boot`, `secrets-rotate`, `pre-migration`, `projects`
      delete preview now lists `approvals: 0`) — DW 1 (+ the preview part of 9)
- [x] A2 `src/approvals/store.ts` + `approvals-store.test.ts` (8 tests): 20 × 50 concurrent creates → 0 empty, one id
      and one `created` per round; clamp 45 min → 1,800 s, 0 → 1 s, MAX_SAFE_INTEGER → 1,800 s; lazy expiry written once;
      `last_polled_at` ≤ once per 10 s and never with `touch: false`; cancel; too-late; other project → null — DW 2, 6,
      16 (store parts)
- [x] A3 `src/approvals/routes-v1.ts` + `DELETE` exemption + wiring + `approvals-v1.test.ts` (9 tests): 401 on all
      three, 415 POST without JSON, bodyless DELETE 200, bucket 429 + Retry-After, 201/200/409, field names only, bad JSON
      → 400 `APPROVAL_INVALID`, 413, poisoned `tool`/`sessionId` → 400, args sanitised, planted values of every
      built-in class + a project rule absent from `approvals.args` with content OFF, row stored only after the
      scheduler answers, BUSY/FAILED → 503 + `Retry-After: 2` and no row, `expired` on read, decision block, `wait`
      0..25, cross-project and malformed ids 404 on GET/DELETE, `reason` enum (5 bad forms → 400, pending stays),
      too-late from another project 404 — DW 2, 7, 8, 16, 21 (`/v1` parts)
- [x] A4 gates: `tsc` clean; 11 files (approvals-v1, approvals-store, ingest-route, ingest-keys, ingest-metrics,
      budget-ack, a4-cross-project, roles-matrix, allow-list, app, problem) **121 passed, 0 failed, 0 skipped**; earlier
      run of the migration set (migrate-0007/0006/0005, migrate, pre-migration, boot, secrets-rotate, projects,
      restore-check, restore, backup, webhook-api) green after the expectation moves. Spot breaks (run again in the
      E round): no `DELETE` exemption, no uuid check, `reason` falling through, `DO UPDATE … WHERE false` (≈ the
      `DO NOTHING` form), clamp removed → **5/5 red**.

## Decisions (chunk A)

- **`approvals.args_sha256 bytea NOT NULL`** (not in §7's column list): SHA-256 of the args text as the SDK sent it
  (after U+FFFD sanitising, before the Console's pass). D5's `409 APPROVAL_CONFLICT` compares tool + run id + this
  hash, so a resend is recognised without re-running redaction (a project rule changed between the two posts cannot
  turn a lost-answer resend into a 409), and a resend costs no scheduler time. Record as a deviation in E.
- **`decided_at` = when the row reached a final state:** a decision (chunk C), a cancel (`now()`), or the lazy expiry
  write (`= expires_at`). So `coalesce(decided_at, expires_at)` (D20) is unchanged and cancelled/expired rows sit in
  the history index; chunk C's history query must still include pending rows past their expiry that nobody read yet
  (`state = 'pending' AND expires_at <= now()`), since those have `decided_at` NULL until touched.
- **`args_redactions` = SDK count + Console count** in one column; `editable` (chunk C) = `args_redactions = 0 AND NOT
  args_truncated`. `args_bytes` = bytes of the stored text.
- **Args over 64 KiB → `413` with code `APPROVAL_INVALID`** (§6.3 gives the status, §13c the code for oversize
  fields). Malformed JSON on `/v1/approvals` → `400 APPROVAL_INVALID` (the `/v1` error handler said `INVALID_BATCH`,
  which is ingest's word).
- **Scheduler refusals → `503` with the scheduler's own code** (`REDACTION_BUSY`, `REDACTION_FAILED`,
  `REDACTION_BUDGET`) and `Retry-After: 2`; `REDACTION_FAILED` sets the project's `redaction_failed_at`/rule and BUSY
  is counted in the blame table, exactly as content ingest does. Log line: project + code only.
- **Body schema strips unknown fields** (`z.object`), bounds: `spanId`/`runId` hex16, `traceId` hex32 (the ingest
  schema's), `sessionId` 1..256, `tool` 1..256, `expiresInMs` integer ≥ 0 (negative → 400; the SDK never sends ≤ 0).
  `sessionId` and `tool` are matched fields: U+0000/lone surrogate → 400 naming the field; `args` is sanitised.
- **Malformed id → 404 in the handler** (regex before any SQL), not a Fastify params schema (which would answer 400).
- **`GET ?wait=`** accepts `0..25` (digits only; anything else → 400 `APPROVAL_INVALID`); chunk A answers at once,
  chunk B parks. Every GET is a poll and writes `last_polled_at` (≤ once per 10 s); the store's `touch: false` exists
  for chunk B's final re-read after a client closed (D18).
- **`DELETE ?reason=too_late` on a pending row** answers `200 { state: 'pending' }` and changes nothing (plan: "any
  other state unchanged"); the repeat report on a reported row answers 200, `changed: false`.
- **`onChange(projectId)`** hook on the `/v1` routes (create, cancel, expiry written on read, report): not wired yet;
  chunk C connects it to the live publisher's `approvals` event (D12).
- Test databases are the harness's `steward_test_<run>_*` (global-setup drops them at the end of each run); no `b62_`
  database was created in chunk A.

## Commits

- `e2f5643` docs(console): 6.2 chunk plan and progress file
- `145ca4a` feat(console): migration 0007 approvals table and per-webhook events column (6.2)
- `90968c9` feat(console): approvals store: idempotent create, expiry clamped in SQL, lazy expiry, cancel and too-late report (6.2)
- `dfff1bd` feat(console): /v1/approvals create, read and cancel/too-late report inside the /v1 scope, args redacted before the insert (6.2)

## Next (chunk B, first step)

B1: `src/approvals/waiters.ts` — a registry keyed `${projectId}\u0000${approvalId}` with `park(project, id, waitMs)`,
`wake(project, id)`, instance + per-project counts, `answerAll('shutdown')`; caps from `config.ts`
(`STEWARD_CONSOLE_APPROVAL_WAITS` 200, `_PER_PROJECT` 50, `ConfigError` when per-project > instance). Then wire the
`GET` handler: cap checks before `readApproval` (D4 order), register before the first read (D18), `close` →
remove + `touch: false`, `preClose` answer. Tests first in `approvals-waiters.test.ts` (p8 cases as tests).
