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
- [ ] C2 roles matrix / A7 allow-list rows: `POST /v1/serve/authorize` (key, ingest caller); serve key create admin-only.
- [ ] C3 leaks: planted checked key and caller key never in server log, PG log settings, metrics, response bodies.
- [x] C4 revocation shows within the documented cache time (server answers `active:false` at once after revoke).
- [ ] C5 bench: authorize p50/p99 on the full seed (cached-by-client vs uncached server path — state both; EXPLAIN the
      lookup and the budget read on a seeded DB).

### D — break round
- [ ] D1 `build-9.3/mutations.json` written first (§13b seed list + one per new rule), runner with `finally` restore +
      SHA-256 check, red on failed tests OR failed files, timeout ≈ 3× normal (= red by hang).
- [ ] D2 run, fix greens with tests, re-run; results `build-9.3/breaks-results.json`.

### E — docs and close
- [ ] E1 `docs/console.md` serve section; CHANGELOG `[Unreleased]` FIRST entry.
- [ ] E2 plan §13b implementation record (built, clarifications, deviations, bugs, breaks).
- [ ] E3 `build-9.3/pr-body.md`; full server suite (one run, background + poll); path/employer grep of added lines.

Chunk A ran ahead into B: B1–B5 are committed (f51d03a), and C1 (A4-style isolation) and C4 (revocation answered at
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
8. **`evals-key-scope.test.ts`** used `scope: 'serve'` as its "unknown scope → 400" example; it now uses `otlp`
   (serve is valid from 9.3). Not a released-route regression: the route accepts one more value, refuses the rest.

## Commits

- 1532abe feat(console): serve key scope; a serve key is refused 403 KEY_SCOPE on every /v1 route and /otlp with the D14 text (9.3)
- f51d03a feat(console): POST /v1/serve/authorize: RFC 7662-style answer for serve keys, one path per checked key, budget from GET /v1/budget's code, contract test against authorize.json (9.3)
- (this file) docs: 9.3 build plan and chunk A progress (9.3)
