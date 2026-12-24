# Stage 9.3 build progress (Console server: serve scope + `POST /v1/serve/authorize`)

Branch `console/9.3-server-serve`, cut from `console/9.2-server-otlp` at `f34d8fa`. No push, no PR, no rebase.
Spec: plan §13b, §6.4, §5 D13/D14 + §5.1 D13 (wins), §10, §15, §3 item 8; contract `contracts/serve/v1/README.md` +
`authorize.json` (9.1, byte for byte); 9.1/9.2 build clarifications (0010 already has `serve` in the CHECK;
`usage.budgeted` + `allSpentUsd` exist; soft = all spend, hard = budgeted spend).

Postgres: scratch cluster on 55432, databases/roles `b93_…`, never DROP. Node 24.24.0. vitest `--maxWorkers=2`,
targeted files; full server suite only in chunk E.

## Chunk plan (grouped by Done-when; ~25 min each)

### A — serve keys exist (§3 item 8, first half; §6.5 "key create accepts `scope: 'serve'`"; §10)
- [x] A1 read: `projects/keys.ts`, `projects/routes.ts`, `ingest/key-auth.ts`, `ingest/hooks.ts`, budget route, every
      reader/writer of `project_keys.scope` / `KEY_SCOPES` (grep rule), roles-matrix / allow-list tests.
- [x] A2 `KEY_SCOPES` gains `serve`; key create/list/revoke on the existing `/api/projects/:id/keys` routes accept and
      show it (admin only, audited as today); old clients (no scope → `ingest`) unchanged; unknown scope still 400.
- [x] A3 D14 refusal text: a `serve` key on any other `/v1` route (`/v1/events`, `/v1/budget`, `/v1/approvals*`,
      `/v1/agents/…`, `/v1/evals*`) and on `/otlp` → `403 KEY_SCOPE` "this key is a serve key: give it to callers of
      steward serve; it cannot send data" (`/otlp` as `Status { code: 7 }`).
- [x] A4 every other reader of scope (System keys list, key health, migrate-down listing) handles `serve`.
- [x] A5 tests (keys, scope refusal per route) + commit.

### B — `POST /v1/serve/authorize` (§6.4, D13, §5.1 D13, contract)
- [x] B1 `src/serve/routes-v1.ts`: caller auth = `ingest` key (released hook, `keyScope`), caller's bucket; body
      `{ key: string }` ≤ 1,024 B (route `bodyLimit` → `413 BODY_TOO_LARGE`), shape → `400 SERVE_INVALID`, extra fields
      ignored.
- [x] B2 one path for every checked key: parse → one PK lookup (malformed → an id no key can have) → one constant-time
      compare (row hash or dummy hash) → one combined boolean (found ∧ hash ∧ not revoked ∧ scope `serve` ∧ same
      project). `200 { active: false }` with `Cache-Control: private, max-age=5`; active → `{ active, projectId, keyId,
      budget }` with `max-age=60`, `budget` from the same code as `GET /v1/budget` (incl. `allSpentUsd`).
- [x] B3 last-use stamping of the serve key (throttled once a minute, the released rule); log line = caller key id +
      `active` only; never either key.
- [x] B4 contract test: every server answer validated against `authorize.json` (status, headers, body keys/values),
      all seven `inactiveWhen` cases → identical body bytes; `invalidBodies` → 400; > 1,024 B → 413; caller 401/403/429.
- [x] B5 spy test: one query + one compare per case (the p11 rule), including malformed.

### C — isolation, roles, leaks, bench
- [x] C1 A4-style: project A's caller can never learn about B's serve keys (B's key → `active:false`, same bytes).
- [x] C2 roles matrix / A7 allow-list rows: `POST /v1/serve/authorize` (key, ingest caller); serve key create admin-only.
- [x] C3 leaks: planted checked key and caller key never in server log, PG log settings, metrics, response bodies.
- [x] C4 revocation shows within the documented cache time (server answers `active:false` at once after revoke).
- [x] C5 bench: authorize p50/p99 on the full seed (cached-by-client vs uncached server path — state both; EXPLAIN the
      lookup and the budget read on a seeded DB).

### D — break round
- [x] D1 `build-9.3/mutations.json` written first (§13b seed list + one per new rule), runner with `finally` restore +
      SHA-256 check, red on failed tests OR failed files, timeout ≈ 3× normal (= red by hang).
- [x] D2 run, fix greens with tests, re-run; results `build-9.3/breaks-results.json`.

### E — docs and close
- [x] E1 `docs/console.md` serve section; CHANGELOG `[Unreleased]` FIRST entry.
- [x] E2 plan §13b implementation record (built, clarifications, deviations, bugs, breaks).
- [x] E3 `build-9.3/pr-body.md`; full server suite (one run, background + poll); path/employer grep of added lines.

Chunk A ran ahead into B: B1–B5 are committed (e54eb2f), and C1 (A4-style isolation) and C4 (revocation answered at
once) are covered by `serve-authorize.test.ts`. **Next chunk (B' + C):** roles-matrix / A7 rows for the authorize
route; PG-log leak leg (planted keys, `STEWARD_TEST_PG_LOG`); bench `bench/serve-authorize.ts` on the full seed
(p50/p99 for active and inactive, EXPLAIN of the key lookup and the month-to-date spend read); then D (breaks), E (docs).

## Owner rulings (after chunk A)

- Decisions 1–8 below (deviations 1–5 of the chunk-A report) accepted.
- R1: contract README gains a `503 DB_UNAVAILABLE` row (retry after `Retry-After`, do not cache, keep the last known
  answer within the fail-open stance); `authorize.json` unchanged; a test that the README's answer table lists every
  status the route can send (chunk E).
- R2: System keys list: `scope` on every row; serve rows send `null` in the ingest-health fields and their own
  "last checked" from `last_used_at`; ingest/evals rows exactly as released; pinned by the System schema test.
- Bench target: §14 has no authorize row, so **p99 ≤ 50 ms uncached on the full seed** (the owner's number).

## Chunk B'/C status

Done: System keys `scope` (R2, 0e474ee); the key-route table test (every registered `/v1` + `/otlp` route refuses a
serve key with the D14 text; the route → caller-scope table pinned, so a new key route fails until listed) — the A7
`roles-matrix` covers `/api` only and the allow-list test already sends the authorize route 401 without a key; the
PG-log leg (5037244; ran locally against the cluster's log, and under `CI=true` without the variable it fails, as the
released legs do). **Next: C5 bench** `bench/serve-authorize.ts` — target p99 ≤ 50 ms uncached on the full seed (owner's
number; §14 has no authorize row): `b93_bench_<stamp>`, A2 `full` seed + the 5.2 bench's 93,000-row month for one
project (10 % `budgeted = false`), real app on a port, real sockets; legs cold (first requests after start) and warm,
active and inactive, concurrency 1 and 10; EXPLAIN (ANALYZE, BUFFERS) of the key lookup and `SPEND_SQL`; the server
keeps no cache by design, so "cached" is the caller's local hit (no Console call) and is stated, not measured. Then
D (breaks), E (docs incl. the README 503 row + the README-vs-route status test, plan record, PR body, full suite).

## Owner rulings (after chunk B'/C)

- Decision 10 (the `console/web` keep-compiling change) accepted: record it as a deviation in the plan's record and
  name it in the PR body.
- "No active keys." for a serve-only project accepted for now (9.3 and 9.4 ship together as 0.7.0).
- The bench plan accepted as written (caller-side cache stated, not measured).

## 9.4 hand-off

- System must draw serve rows (`scope: 'serve'`, null ingest health, `lastCheckedAt`); a serve-only project must not
  read "No active keys." (today's `isIngestKey` filter leaves that state).
- The keys table's S2 "last checked" for a serve key is `lastUsedAt` on `/api/projects/:id/keys` (stamped by
  authorize at most once a minute).

## Chunk C5 (bench) finding

- First small-seed run (before any fix), target p99 ≤ 50 ms: inactive warm c1 0.34 ms / c10 4.1 ms; **active warm c1
  19.8 ms, c10 49.2 ms, cold c10 56.9 ms (red)**. EXPLAIN: the key lookup is an Index Scan on `project_keys_pkey`
  (3 buffers, 0.005 ms); the cost is `SPEND_SQL` — 21 ms, **Bitmap Heap Scan on `usage` via `usage_session`**, 1,595
  buffers for 93,000 rows this month.
- Cause (measured, same database): the released 0.6.0 query (no `budgeted` sum) is an **Index Only Scan on
  `usage_received_cost`**, 8.3 ms. 9.2's budget split added `sum(cost_usd) FILTER (WHERE budgeted)`; `budgeted` is not
  in that index's INCLUDE list, so the plan left the index-only scan. A 9.2 regression on every `/v1/events` ack's
  budget and `GET /v1/budget` too, not only authorize.
- Fix (moved by the owner to 9.2 as `8690027`; this branch was rebased onto it): 0010 (unreleased, edited in place) rebuilds `usage_received_cost` with `INCLUDE (cost_usd, priced,
  budgeted)`; the down file recreates 0006's after dropping the column (the schema-identity test stays green). Same
  database with the new index: Index Only Scan, 0 heap fetches, 7.9–10.1 ms. Rebuild cost at upgrade: 0.63–0.70 s per
  1.1 M `usage` rows (≈ 2.3 s at a 10× year of OTLP usage, 3.65 M rows), writes to `usage` blocked meanwhile; index
  size unchanged (5.3 MB at 102 k rows). Test first: `budget-spend-plan.test.ts` failed on the old index (bitmap heap
  scan) and passes now; `migrate-0010` pins the new indexdef.

- **Bench after the fix, full seed** (1,539,880 spans, 617,615 usage, `big` 93,000 this month, 2,003 keys; Node
  24.24.0; 500 requests per warm leg; real sockets), 3 runs, every answer right, load average 2.5–3.8. p99 in ms
  (target 50): cold active c10 **38.1 / 49.0 / 40.1**; warm active c1 8.9 / 10.3 / 11.0; warm active c10 21.7 / 21.9 /
  22.4; warm inactive c1 0.28 / 0.74 / 0.29; warm inactive c10 4.2 / 4.9 / 3.3. EXPLAIN: key lookup Index Scan on
  `project_keys_pkey` (3 shared hits, 0.006 ms); `SPEND_SQL` for `big` Index Only Scan on `usage_received_cost`, 3,011
  shared hits, 0 reads, 8.6–8.8 ms. The cold leg (the first 50 requests after start, 10 at once) also opens the
  pool's 10 connections; its p99 margin is the thinnest (49.0 ms in run 2). Caller-side cache: not measured (a local
  map hit in `steward serve`, no Console call). Results: `build-9.3/bench-results.json` (+ the pre-fix small run).
- **Break round prepared:** `build-9.3/mutations.json` (30: §13b's seed list + one per new rule, incl. the index fix
  and the web filter) and `build-9.3/run-breaks.py` (per-mutation `cwd`, `finally` restore + SHA-256 check, red on
  failed tests or files, 240 s = red by hang). Not run yet.

## Owner rulings (after the bench)

- The 0010 index change accepted and moved to 9.2 (`8690027`); 9.3's record says "found by the 9.3 bench, fixed in
  9.2"; §17's "no index build" sentence fixed in chunk E; one line about it in `build-9.2/pr-body.md` (a docs commit
  on this branch, carried to 9.2 by the owner).
- The cold leg's 49.0 ms accepted as met; the record says the cold leg includes opening the connection pool.
- `b93_bench_*` databases stay until an owner-started turn.

## Break round (D)

**32/32 red** (`build-9.3/breaks-results.json`; runner `run-breaks.py`, each restored in a `finally` with a
SHA-256 check, red on failed tests or files; `git status` clean of source changes afterwards). The first pass of 30
left one green: `budget-read-not-counted` (dropping `deps.metrics.record(0, false)` from the shared
`readBudgetBlock`; no released test counted a failed `GET /v1/budget` either). Fixed with an assertion in the authorize
503 test that System's budget-query error count rises; re-run red. Two more for the README drift test (README without
the 415 row / without the 503 row), both red.

## Chunk E progress

- Done (uncommitted at the time of writing, committed with this file): contract README `415` and `503` rows, `500`
  sentence and the no-cache line; the drift test (`serve-authorize.test.ts`: the statuses the file saw the route send =
  the README table's, = 200/400/401/403/413/415/429/503); a key-lookup database error test (503, never an answer about
  the key); `docs/console.md` "Serve keys on the Console (stage 9.3)"; CHANGELOG `[Unreleased]` entry first; plan §17
  corrected (two index builds at upgrade); 9.2 PR body line (a970940, carried by the owner to 9.2 as 1f96090 and dropped here on the rebase). SDK `contracts-serve` still 17/17.
- Last chunk: plan §13b implementation record; `build-9.3/pr-body.md`; server full suite on Node 24.24.0 141 files /
  1,370 tests green, none skipped, `tsc` clean; web `vue-tsc` both configs clean, unit 53 files / 450 tests green, G1
  0 hits; added-lines check of every branch commit (no local paths, no employer name).

## Owner rulings (after the break round)

- The 503 row's wording (`DB_UNAVAILABLE` or `DB_BUSY`), the 415 row and the `500` sentence accepted; the four
  deviations of the chunk report accepted. The branch now sits on `1f96090` (9.2 with the PR-body line).

## Decisions

1. **Route scopes exclude `serve` by type.** `KEY_SCOPES = ['ingest', 'evals', 'serve']`; routes name a
   `RouteKeyScope = Exclude<KeyScope, 'serve'>` in `config.keyScope` and `authenticateKey`, so no route can ever be
   declared to take a serve key.
2. **D14 text whatever the route's scope.** A serve key on any `/v1` route (incl. `/v1/evals` and the authorize
   route's caller slot) and on `/otlp` gets `403 KEY_SCOPE` "this key is a serve key: give it to callers of steward
   serve; it cannot send data"; the `ingest`/`evals` texts stay the released ones. A revoked serve key is a plain `401`
   (revocation is checked before scope, the released order).
3. **Body parsing.** The authorize route sits in a child scope with its own `application/json` parser
   (`parseAs: 'string'`, `bodyLimit: 1024`); a parse failure is `400 SERVE_INVALID` with the contract's fixed text
   (V8's JSON.parse message can quote the key); the `/v1` error handler maps any other Fastify `FST_ERR_CTP_*` 400 on
   `/v1/serve/` to the same answer. `key` must be an own property (a `__proto__` member is not read).
4. **One path.** `checkServeKey`: parse → one PK lookup (a malformed key looks up `no-such-key-id!!`, never 16 hex)
   → one constant-time compare against the row's hash or the released `DUMMY_HASH` (now exported from
   `key-auth.ts`) → five booleans computed, then combined. Test seams `db` and `compare` let the test count both.
5. **Writes.** Nothing is written for an inactive key. An active check stamps the SERVE key's `last_used_at` at most
   once a minute (the released `last_budget_check_at` throttle), which is S2's "last checked" for a serve key. The
   CALLER key is not stamped: its `last_budget_check_at` means "this app runs the budget guard" (pitfall: a signal
   only feature users write), and `last_used_at` stays the ingest signal.
6. **Budget.** `readBudgetBlock` extracted from `GET /v1/budget` (behaviour unchanged) and used by both routes, so the
   `budget` block is the same code. When the spend read fails, authorize answers `503 DB_UNAVAILABLE` +
   `Retry-After: 1` like `GET /v1/budget`; never an active answer without `budget` (the contract's active body has it).
   Open: the contract README's answer table has no 503 row (question to the parent).
7. **Contract test semantics** (`serve-authorize.test.ts` `expectContract`, used on every answer): status; each
   contract header (the content-type by media type); `inactive` byte for byte; `active` with the same keys in the same
   order, released budget types and the seeded split values (40 / 110 / 50 / 100, `soft`); problem bodies: every
   contract field equal, extras only `requestId` (= `x-request-id`) and a released `detail` (the contract's notes).
9. **System keys rows (R2).** A discriminated union on `scope`: ingest/evals rows are the released row + `scope`;
   serve rows have `null` in all eight ingest-health fields and `lastCheckedAt` (= `last_used_at`); `lastUsedAt` stays
   on every row (the released field, truthful for serve keys too). Zod's `.strict()` refuses a serve row with any
   number/object in a health field and an ingest row with `null` health or `lastCheckedAt`.
10. **Web kept compiling (deviation, needs a ruling).** The released `KeyHealthTable` reads `contentRefused24h` etc.
   unguarded, so a null serve row would throw on the System page. Minimal change: `isIngestKey` / `IngestKeyRow` in
   `web/src/keyHealth.ts`; the System page passes ingest and evals rows only (the released screen is unchanged; it
   never had serve keys); two web test fixtures gain `scope: 'ingest'`; a web unit test pins the filter. 9.4 draws
   serve rows from the sketch. `vue-tsc` (both configs) clean; touched web tests green.
8. **`evals-key-scope.test.ts`** used `scope: 'serve'` as its "unknown scope → 400" example; it now uses `otlp`
   (serve is valid from 9.3). Not a released-route regression: the route accepts one more value, refuses the rest.

## Commits

- 259d0e9 feat(console): serve key scope; a serve key is refused 403 KEY_SCOPE on every /v1 route and /otlp with the D14 text (9.3)
- e54eb2f feat(console): POST /v1/serve/authorize: RFC 7662-style answer for serve keys, one path per checked key, budget from GET /v1/budget's code, contract test against authorize.json (9.3)
- 0620847 docs: 9.3 build plan and chunk A progress (9.3)
- 0e474ee feat(console): System keys list carries scope; serve keys send null ingest health and their own lastCheckedAt; the released health table takes ingest and evals rows (9.3)
- 5037244 test(console): every key route refuses a serve key (route table pinned); no key secret or malformed key text reaches a fully logged PostgreSQL (9.3)
- f5b0447 docs: 9.3 chunk B'/C progress and the owner's rulings (9.3)
- (2e770b1, the 0010 index fix, moved to `console/9.2-server-otlp` as 8690027 by the owner; this branch rebased onto it, backup `backup/9.3-pre-rebase`)
- 364370c test(console): authorize bench on the full seed (p99 ≤ 50 ms, 3 runs), its results, and the break-round mutation list (9.3)
- (a970940, the 9.2 PR-body line, carried by the owner to `console/9.2-server-otlp` as 1f96090; dropped here on the second rebase)
- c350896 docs(console): serve keys section, CHANGELOG, contract README 415/503 rows with a drift test, plan §17 index builds, break round 32/32 (9.3)
