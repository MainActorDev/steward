# S4 — Console 0.9.0 server side of `steward serve` (branch `wt/serve-s4`, from main 53ef4273)

Plan: `plans/20261225T235403Z-steward-serve-plan.md` §12d (+ §6.5, §7 migration 0011, §10 routes, §11/§22 screen
contract rows 1–11 + E3, §17 rollout, D14/D16). Console 0.8.1 is released → this ships as 0.9.0, rollback image 0.8.1,
new `console/deploy/compat-081.sh`.

Rules: tests first; after each change run ONLY the touched test files + direct consumers; full suites (SDK + Console
server on Postgres + touched console-web checks) once at the end of S4. Node 24.24 first on PATH,
TMPDIR=scratch serve-s4/tmp, vitest single files `--maxWorkers=2`, `timeout` on every blocking command. Postgres:
scratch cluster `serve-s4/pg` on 55435, maintenance DB `b4_maint` (the server harness creates/drops its own
`steward_test_<run>_*` clones); never DROP by hand; stop the cluster at the end of each chunk. Breaks per rule
(`run-breaks.py`, per-mutation `cwd`/`timeout`). One commit per step; leak sweep per commit.

## Owner decisions for S4 (2026-12-26, record in the plan's S4 decisions)
1. Usage "by caller" follows the page's date range and includes a "no caller" row (Console-key and static-key runs).
2. Every change to a serve key's limits or budgets writes an audit entry (who, from → to, when), like key create/revoke.
3. A key at its hard monthly budget carries `refusedUntil` (start of next budget month, UTC) in the key's own data.
4. A $0 hard limit is allowed: every run refused (BUDGET) until raised; no pause flag (revoke disables a key).

## Chunk plan (~25 min each, grouped by §12d Done-when)

- [x] **A0** approvals-waiters flake (separate commit, early): 4b7e0646.
- [x] **A** (95d4a6ce) migration `0011_serve_callers` (+ `.down.sql`): `usage.serve_key_id`, index `usage_serve_key (project_id,
  serve_key_id, received_at) INCLUDE (cost_usd, budgeted) WHERE serve_key_id IS NOT NULL`, `project_keys`
  budget_soft_usd / budget_hard_usd numeric, runs_per_minute / concurrent_runs int, CHECKs (server-made shapes only:
  ≥ 0 / ≥ 1, set only on scope 'serve'); tests: migrate-0011 (up shape, CHECKs, down inverse, data kept/lost per §17),
  migrate-down's real set (0011 listed first), `/readyz` `migrations: 11`, pre-migration dump name; 0011's down lists
  the keys whose limits it drops (log + the one `migrated_down` audit row), like 0010's serve-key list; plan S4
  decisions section. Breaks: CHECK scope rule; down leaves the column.
- [x] **B** (3fe9083d, 5120bde1) writer (D14): `serve_key_id` from a validated `caller.keyId` (hex16 + a `serve` key of the event's project,
  revoked allowed? decide: a revoked key's runs still attributed, since the run started while live); ingest key / other
  project / malformed → NULL (attrs keep it as today). Per-key spend function (`budget/spend.ts` sibling: one statement,
  same period clock, `spent`/`budgeted` split, state via `stateOf`, `refusedUntil` = periodEnd when hard) + EXPLAIN test
  (index-only on `usage_serve_key`, `budgeted` in INCLUDE). Tests: hand sums of budgeted and all rows. Breaks: trust
  `caller` unvalidated; drop `budgeted` from the INCLUDE (EXPLAIN red); sum all spend into `spentUsd`; count non-serve keys.
- [x] **C** (e232a772) authorize additions (§6.5): `keyBudget { state, spentUsd, allSpentUsd, softUsd, hardUsd, periodStart,
  periodEnd, refusedUntil? }` + `limits { runsPerMinute?, concurrentRuns? }` (only when set), contract fixture
  `contracts/serve/v1/authorize.json` + README (additive v1), $0 hard = hard at spend 0. Tests + breaks.
- [x] **D** (663f95d8, 9af91bc2) Console API: key answer gains `budgetSoftUsd, budgetHardUsd, runsPerMinute, concurrentRuns, budgetState,
  spentUsd?, refusedUntil` (serve keys); `PATCH /api/projects/:id/keys/:keyId` (admin; `400 VALIDATION` with field
  names: soft > hard, money < 0, rate < 1 or fraction; non-serve key → 400; revoked → `409 KEY_REVOKED`; unknown → 404;
  CSRF; one audit row `key.limits_updated` { from, to } in the same transaction, none when nothing changed);
  per-key soft/hard alert (the dialog hint "One alert when this key's spend passes it": decide in D — budget_alerts per
  key, webhook body with `serveKeyId`) — see open question below.
- [x] **E** (e9a679fd) reads: `GET /api/projects/:id/usage?by=serve_key&from&to` (member; runs + cost per key in range, revoked
  flagged, a `serveKey: null` row; rows add up to the page's Cost KPI), runs list `serveKey: { id, label } | null` +
  `?serveKey=` filter (unknown params still ignored), run answer `serveKey`; response schemas (`read-schemas` export) +
  console-web typecheck. Breaks per field.
- [x] **F** (49a06fc8, bc4bd596, 4f9da901, 48fc379f) SDK side (gap found in A: S2 parses only `budget`; D16 admission refusal and per-key `keyBudget`/`limits` are
  not built): serve reads `keyBudget` (hard → `429 BUDGET_EXCEEDED`, `Retry-After` to `refusedUntil`/periodEnd; same
  fail-open/stale rules as the project block) and the project `budget` hard state at admission (D16), `limits` override
  the per-caller bucket/concurrency for that key; startup line when the Console answers no `keyBudget` (0.7.0–0.8.1).
  Tests against a fake Console over real HTTP + one against the real Console app in-process if cheap.
- [x] **G** (af15de66; local end-to-end blocked: Docker registry access) compat: `console/deploy/compat-081.sh` (+ `check.yml` step + workflows pin test); compat-050/060 read the
  latest id already. Docker engine is off on this Mac: running the scripts locally needs the owner's OK (ask; CI covers).
- [x] **H** (5632536d, fa8a3687; full suites run) version 0.9.0 (both Console package.json, compose, .env example, deploy/workflow test pins, docs tags),
  `docs/console.md` (serve keys: limits, spend, upgrade 0.8.1 → 0.9.0 + rollback), `docs/serve.md` (per-key budgets),
  CHANGELOG, break round leftovers, full suites once (SDK, Console server on PG, console-web typecheck/unit), plan S4
  Implementation record, review table placeholder, PR body (scratch + `research/…/build-s4/`).

## Open questions / rulings
- Per-key soft alert: the drawn hint promises "One alert when this key's spend passes it" (screen contract §22.4);
  §12d names no alert. Under "best option", build it in D with the project alert's machinery (one alert per key per
  threshold per period, webhook `budget.threshold_crossed` + `serveKeyId`), unless the owner rules otherwise.

## Decisions taken
- (A0) flake mechanism: the test app runs jobs; any background query in the 201st poll's window counted. Assert on
  what the queries named instead. Expiry case: 25 s wait, 10 s bound.

- (A) `spans.serve_key_id` + `spans_serve_key` added beside usage's (runs filter / run caller / By caller runs need a
  validated per-run value); 0011 down lists keys whose limits it drops (`droppedKeyLimits`, CLI, audit).
- (A) CHECKs kept as the plan says (server-made numeric shapes; the route validates first, so they never fire from a
  request: D's route tests must prove 400 before SQL).
- (A) Plan §12d gained the owner's four decisions + build notes + the S2-scope gap (chunk F).

- Owner rulings 2026-12-26: F stays in S4 (own commits, separate SDK CHANGELOG entry, incl. project-budget admission
  refusal D16 429 BUDGET_EXCEEDED + Retry-After); per-key alert built (once per key/threshold/month, serveKeyId);
  Docker Desktop OK for G only (quit after if it wasn't running); spans.serve_key_id accepted; CHECK kept.
- (D) PATCH key limits: 400 VALIDATION + fields{name: rule} before SQL; ingest/evals key 400 VALIDATION; revoked 409
  KEY_REVOKED; audit key_limits_updated (changed fields only). Key answer: 4 limits, budgetState, refusedUntil.
- (D) per-key alerts: serve_key_alerts table + webhook_deliveries.serve_key_id (0011 amended, unreleased); writer
  returns serveKeysWithUsage → ack evaluates those keys only; project alert join skips key deliveries.
- (E) RunRow.serveKey everywhere; ?serveKey= filter in hash; usage?by=serve_key over page range + no-caller row;
  key answer spentUsd/allSpentUsd (deviation from §22.4: spend from the key answer, not usage?by).

## Breaks
- flake 2/2, A 5/5, B1 4/4, B2 5/5, C 4/4, D1 7/7, D2 6/6 (+1 strengthened d2b), E 6/7 + 1 equivalent.

## Next step
- F (SDK): serve admission refusal on project or key hard state (429 BUDGET_EXCEEDED, Retry-After to periodEnd /
  refusedUntil), per-key limits (runsPerMinute, concurrentRuns) from `limits`, startup line for a Console without
  keyBudget. Start: read src/serve/auth.ts (authorize client + cache) and the admission path in src/serve/runs.ts;
  first red test: a fake Console answering keyBudget.state hard → POST /v1/runs 429 BUDGET_EXCEEDED with Retry-After.

## Commits
- 4b7e0646 test(console): approvals-waiters flake fix
- 95d4a6ce feat(console): migration 0011_serve_callers (S4)
- 3fe9083d feat(console): ingest attributes runs and usage to a validated serve-key caller (S4)
- 5120bde1 feat(console): per-serve-key month-to-date spend (S4)
- e232a772 feat(console): authorize answer carries keyBudget and limits (S4)
- 663f95d8 feat(console): serve key limits edit + key answer limits/budgetState/refusedUntil (S4)
- 9af91bc2 feat(console): per-serve-key spend alerts (S4)
- e9a679fd feat(console): serve-caller reads (S4)
- 49a06fc8 feat(serve): serve keys fail closed without keyBudget/limits (S4)
- bc4bd596 feat(serve): budget admission + the key's own limits (S4)
- 4f9da901 feat(serve): project guard + key guard inside running runs (S4)
- 48fc379f docs(serve): budgets, per-key limits, Console 0.9.0 requirement (S4)
- af15de66 ci(console): compat-081.sh + check.yml step (S4)
- 5632536d chore(console): 0.9.0 versions, image tag, docs, CHANGELOG (S4)
- fa8a3687 docs(plan): S4 implementation record (S4)
- a5a44387 feat(serve): re-authorize a key with live runs before its model calls, once per TTL (S4)
- 8861ef12 feat(serve): a serve key revoked mid-run stops its runs: KEY_REVOKED (S4)
- 0e26bb2f fix(console-web): a meaning for every span error code, incl. KEY_REVOKED (S4)
- f22fbf7d feat(console-web): error-code meanings type-checked against the SDK's typed span codes (S4)
- e77f49db fix(console): money limits with more than 6 decimals are refused, never rounded (S4 review L1)
- 1c1093a4 fix(console): a span's serve key is never cleared or replaced by a later event (S4 review L2)
- c47122de feat(serve): local accounting closes the overspend window between budget answers (S4 review)
- 66ce148d docs: scrub local paths and company names from the tracked tree
- final full suites at 66ce148d: SDK 1557|1 skip, Console 1447, sched 4, web 507, all type checks and the build clean
