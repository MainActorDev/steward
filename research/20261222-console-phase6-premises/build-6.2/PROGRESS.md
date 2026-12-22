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

- [ ] A1 migration 0007 + `migrate-0007.test.ts` on a 0.3.0-shaped database with the A2 small seed; the 0006-limited
      migrator (0.3.0's set) refuses the migrated database `DB_NEWER_THAN_CODE`; existing webhooks read `{budget}`;
      CHECKs; older migration tests' expectations moved — DW 1
- [ ] A2 `src/approvals/store.ts` (+ `approvals-store.test.ts`): upsert (50 concurrent → 0 empty, one id), clamp,
      lazy expiry, cancel, too-late — DW 2 (idempotency), 6 (clamp), 16 (store)
- [ ] A3 `src/approvals/routes-v1.ts` + `DELETE` exemption + wiring (+ `approvals-v1.test.ts`): scope (401/429/bodyless
      DELETE), 201/200/409/400/413, redaction through the scheduler (built-ins + project rule; BUSY → 503), args stored
      only after the scheduler, cross-project and malformed id 404, `reason` enum — DW 2, 7, 8, 16, 21 (`/v1` parts)
- [ ] A4 end-of-chunk gates, PROGRESS update

## Decisions (chunk A)

(filled in as the steps land)

## Commits

(filled in as the steps land)
