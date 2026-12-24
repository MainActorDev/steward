## Steward Console 0.7.0 (unreleased): serve keys and `POST /v1/serve/authorize` (phase 9, stage 9.3)

Plan: `plans/20261224T143000Z-butler-console-v1-phase-9-plan.md` §13b (stage 9.3), with §6.4 (the authorize contract), §5 D13/D14 and §5.1 D13 (the cache rules), §10 routes and roles, and §15 security. The wire contract is `contracts/serve/v1/` (`authorize.json` and its README, shipped with SDK 0.15.0 in stage 9.1); the route is tested against it.

This branch sits on stage 9.2 (`console/9.2-server-otlp`), which ships migration `0010_reach` (its key-scope CHECK already allows `serve`, and `usage.budgeted` / `allSpentUsd` feed the budget block). 9.3 adds no migration. Merge order: 9.1 → 9.2 → 9.3 → 9.4; 9.3 and 9.4 are released together as Console 0.7.0.

### What changes
- **Key scope `serve`.** Admins create, list and revoke serve keys on the existing keys routes (`POST /api/projects/:id/keys { label, scope: "serve" }`, shown once, audited as today); members may not. A serve key cannot send anything: every `/v1` route and `/otlp` refuse it with `403 KEY_SCOPE` "this key is a serve key: give it to callers of steward serve; it cannot send data" (`/otlp` as `Status { code: 7 }`). `/api` ignores keys. The `ingest` and `evals` refusal texts are unchanged. In code, a route can no longer be declared to take a serve key (`RouteKeyScope`).
- **`POST /v1/serve/authorize`** (OAuth 2.0 token introspection, RFC 7662). A project's future `steward serve` process authenticates with its own `ingest` key and sends the serve key one of its callers presented: `{ "key": "stw_…" }`.
  - `200 { active: true, projectId, keyId, budget }` with `Cache-Control: private, max-age=60` when the key is a live serve key of the caller's project; `budget` is the block `GET /v1/budget` answers, read by the same function (`readBudgetBlock`, extracted with no behaviour change).
  - `200 { active: false }` with `max-age=5` for every other case (unknown id, wrong secret, malformed, revoked, an `ingest` or `evals` key, another project's serve key): one body, no reason.
  - `400 SERVE_INVALID` (not `{ key: string }`; other fields are ignored), `413 BODY_TOO_LARGE` (over 1,024 bytes), `415`, the caller's `401` / `403` / `429` as on every `/v1` route, and `503 DB_UNAVAILABLE` (or `DB_BUSY`) + `Retry-After` when the key or the budget cannot be read. Never an active answer without a budget.
  - Every checked key takes the same path: one lookup by key id (a malformed key looks up an id no key can have), one constant-time compare, one combined result. A key's secret never reaches SQL; the log line carries the caller's key id and `active`, never either key.
  - An active check records the serve key's last use at most once a minute (the keys list's `lastUsedAt`); nothing is written for an inactive key, and the caller's key is not stamped.
- **System keys list.** Every row carries `scope`. Ingest and evals rows are otherwise exactly as released; a serve key's row sends `null` in the ingest-health fields and its own `lastCheckedAt`.
- **Contract README** (`contracts/serve/v1/README.md`): new rows for `503` (retry after `Retry-After`, do not cache, keep the last known answer within the fail-open stance) and `415`, and a sentence on `500`. `authorize.json` is unchanged. A drift test keeps the README's answer table equal to the statuses the tests see the route send.
- **Web (minimal, released screen unchanged).** The released System key-health table reads health fields that are `null` for serve keys, so the System page now passes it ingest and evals rows only (`isIngestKey` in `web/src/keyHealth.ts`). Stage 9.4 draws serve rows.
- **Docs and changelog.** `docs/console.md` has a new section, "Serve keys on the Console (stage 9.3)"; the CHANGELOG has an `[Unreleased]` entry. Plan §17 now says the 0.7.0 upgrade builds two indexes (see the 9.2 fix below).
- **Bench:** `bench/serve-authorize.ts`.

### Found here, fixed in 9.2
The authorize bench's EXPLAIN showed that 9.2's budget split (`sum(cost_usd) FILTER (WHERE budgeted)`) had taken the month-to-date spend read off its index-only scan: 21 ms (a bitmap heap scan) against 8.3 ms for 93,000 usage rows this month in one project. The same read feeds every `/v1/events` ack's budget and `GET /v1/budget`. Migration 0010 now rebuilds `usage_received_cost` with `budgeted` in its INCLUDE list (index-only again, 0 heap fetches, 7.9–10 ms; 0.63–0.70 s per 1.1 M `usage` rows at upgrade; the down step restores the 0006 index). That commit lives on the 9.2 branch; this branch carries its tests' companions only.

### Verification
- **Server full suite on Node 24.24.0:** 141 files, 1,370 tests, all green, none skipped (the package's `test` split, `--maxWorkers=2`, with `STEWARD_TEST_PG` and `STEWARD_TEST_PG_LOG` set); `tsc --noEmit` clean.
- **Web:** `vue-tsc` on `tsconfig.json` and `tsconfig.node.json` clean; unit tests 53 files, 450 tests green; the G1 token gate 0 hits. The SDK's `contracts-serve` test (it reads the contract README) 17/17.
- **Contract:** every authorize answer in the tests is validated against `authorize.json` (status, the contract's headers, `inactive` byte for byte, `active` keys in order with the seeded budget values, problem bodies field by field). The seven `inactiveWhen` cases and eight more malformed keys give one identical body.
- **One path:** a spy test counts one query and one compare per case in nine cases (a clock cannot show this: the planning probe's timing spread was round-trip noise).
- **Isolation and roles:** a project's caller never sees another project's serve key as active; every registered key route (read from Fastify's route table, so a new one fails until listed) refuses a serve key with the serve-key text; the A3 allow-list answers 401 to authorize without a key.
- **PostgreSQL log:** with every statement and its parameters logged, no key secret and no malformed key's text reach the log (with a live-log control). The leg fails under `CI=true` when `STEWARD_TEST_PG_LOG` is not set.
- **Bench** (`bench/serve-authorize.ts`; the plan's §14 has no authorize row, so the owner set **p99 ≤ 50 ms uncached on the full seed**). The A2 year seed (1,539,880 spans, 617,615 usage rows) plus a project with 93,000 usage rows this month and 2,003 keys; real sockets; 3 runs, every answer right. p99 in ms: cold active with 10 at once 38.1 / 49.0 / 40.1 (includes opening the connection pool); warm active 8.9–11.0 alone and 21.7–22.4 with 10 at once; warm inactive under 1 ms alone and under 5 ms with 10 at once. The server keeps no cache; the caller-side cache is a local hit with no Console call.
- **Deliberate breaks: 32/32 red** (`research/20261224-console-phase9-premises/build-9.3/mutations.json`, runner `run-breaks.py`, results `breaks-results.json`). Each was restored in a `finally` with a SHA-256 check and counted red on failed tests or failed files. The first pass left one green (a failed budget read was not counted on System by any test); a test was added and it is red now.

### Deviations (accepted by the owner)
Listed with their reasons in the plan's 9.3 implementation record. In short:
1. `console/web` changed to keep the released System screen and `vue-tsc` green (above).
2. The `usage_received_cost` rebuild: found by this stage's bench, fixed on the 9.2 branch.
3. The contract README lists `415` and `500` too, because the drift test needs every status the route sends.
4. Two test-only edits in released tests: `evals-key-scope` uses `otlp` as its unknown scope (`serve` is valid now), and the shared budget read's error count is now asserted.

### Compatibility and rollback
- No migration in this stage. A `serve` key presented to a released route was already refused with `403 KEY_SCOPE` on 0.6.0 (only the text changes); no released route refuses anything it accepted before.
- Older clients of `/api/system` read the same fields on ingest and evals rows; `scope` is new on every row.
- Rollback is 9.2's: `steward-console migrate --down-to 0009` deletes serve keys (listed first) and restores the 0006 index.

### For stage 9.4
- System must draw serve rows; a serve-only project must not read "No active keys.".
- The keys table's "last checked" for a serve key is `lastUsedAt` on `GET /api/projects/:id/keys`.
