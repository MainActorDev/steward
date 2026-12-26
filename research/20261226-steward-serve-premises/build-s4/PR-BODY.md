# steward serve S4: Console 0.9.0 serve callers — spend, budgets and limits per serve key (+ the SDK side)

Plan: `plans/20261225T235403Z-steward-serve-plan.md` §12d (decisions 1–4, build notes) and its S4 Implementation record.

## What it does

**Console 0.9.0 (migration 0011, rollback image 0.8.1)**
- Migration `0011_serve_callers` + exact-inverse down: the serve key of each run and usage row (partial indexes; the
  per-key spend read is index-only with `INCLUDE (cost_usd, budgeted)`, pinned by an EXPLAIN test), a serve key's
  monthly soft/hard budget and rate limits, per-key alerts. `migrate --down-to 0010` lists the serve keys whose limits
  it drops (log, CLI, the one `migrated_down` audit row).
- Ingest attributes runs and usage to `caller.keyId` only when it is a serve key of the same project.
- `POST /v1/serve/authorize` answers `keyBudget` (with `refusedUntil` while hard; a $0 hard limit refuses everything)
  and `limits` — contract v1, additive.
- `PATCH /api/projects/:id/keys/:keyId` (admin): `400 VALIDATION` with `fields` before any SQL, `409 KEY_REVOKED`, one
  `key_limits_updated` audit row with from → to. Key answers carry limits, `budgetState`, `refusedUntil`, month spend.
- Per-key spend alerts (once per key per threshold per month; webhook `data.serveKeyId`).
- Reads: `serveKey` on run rows, `?serveKey=` on the runs list, `usage?by=serve_key` (page range, "no caller" row).
- `console/deploy/compat-081.sh` + its `check.yml` step (0.9.0 → 0.8.1 rollback).
- Review fixes: money limits with more than 6 decimals refused, never rounded (keys `max_6_decimals`; the project budget
  edit `BUDGET_INVALID`, a behaviour change); a span's serve key is never cleared or replaced by a later event.
- Errors page / span detail: a meaning for every span error code (incl. `KEY_REVOKED`), type-checked against the SDK.
- approvals-waiters CI flake fixed (no clock or background-query races).

**SDK (`steward serve`, next release; separate CHANGELOG entry)**
- Serve keys fail closed without Console 0.9.0: `503 SERVE_CONSOLE_INCOMPATIBLE`, `/readyz` not ready, logged once a
  minute; never cached, never runs.
- D16 budget admission: `429 BUDGET_EXCEEDED` + `Retry-After` on the key's or the project's hard state (native create,
  OpenAI create, resume); the project state is the newer of the authorize block and the exporter guard, which serve now
  turns on; a key guard denies model calls of runs whose key is at its hard limit. While a key has live runs, serve
  re-authorizes it before a model call at most once per 60 s (one Console call per key, shared by its runs; stale-if-error
  on failure), so a long run stops at its next model call after the key crosses its limit. A key revoked while its runs
  are live stops them: the refresh finds it inactive, each run ends `failed` with `KEY_REVOKED` (new in §13d, a
  `DenyCode`, `stopReason` `key-revoked`) and the key leaves memory.
- Local accounting closes the overspend window between answers: the priced cost of each finished model call counts
  against its key and the project until the next Console answer; at the hard limit the next model call is denied and
  new runs are refused `429` at once (the review measured ~55 s / 21 calls before). Unpriced calls can't be counted.
- New types-only subpath `./telemetry/codes` (`TypedSpanCode`); the Console web's error-code meanings are type-checked
  against it.
- A key's `limits` replace serve's per-caller defaults; the stricter wins when the JSON config sets them.

## Verification

- SDK full suite with Postgres legs: 122 files, 1539 passed, 1 skipped; `tsc` clean; consumer strict type-check clean.
- Console server vs Postgres 17: 1429/1442 in one run under host load ~150 (13 timing/timeout failures in 7 files);
  those 7 files re-run 110/110. `content-scheduler` 4/4. `tsc` clean. A clean full run is to be scheduled on a quiet
  host.
- Console web: `vue-tsc` clean, 58 files / 502 tests, `vite build` OK. Playwright e2e: CI (no browsers on the host).
- Breaks: 67 mutation runs, 63 red at once, 3 survivors turned red by new tests, 1 equivalent; every §12d break red.
  The long-run key refresh: 9 more, 9 red (4 after stronger tests); the revoked-key stop: 7 more, 7 red (1 after a
  stronger test). Review round: L1 3/3, L2 4/4, local accounting 10/10 (4 after stronger tests); the label table
  4/4 vue-tsc breaks and 3/3 test breaks.
- Independent review (S4): 0 High, 0 Medium, 2 Low, both fixed; the overspend window it measured closed
  (`reviews/…-steward-serve-plan-review.md`, "Code review — S4").
- Long-run key refresh (`test/serve-key-refresh.test.ts`, fake Console + fake clock): a long run stopped at its next
  model call after the Console flips the key to hard; 10 concurrent runs of one key → one authorize call per TTL;
  related serve files 10/161. Revoked mid-run (same file): both concurrent runs denied `KEY_REVOKED` on one refresh,
  a 503 never revokes, a run ends `failed` `KEY_REVOKED` with the model not asked again; related files 14/235.
- compat-081: not run end to end locally (Docker Desktop could not reach any registry); steps 1, 2, 4 rehearsed
  against this build and Postgres 17; CI runs it whole.

## Deviations (owner-accepted)

`spans.serve_key_id`; keys page spend from the key answer; 0011 amended with the alert table; limits-edit rules
(1,000,000 cap, empty body refused, no-op not audited); serve keys fail closed against < 0.9.0 (§6.5 replaced); the
key guard in runs with the per-TTL refresh; a key revoked mid-run stops its runs (`KEY_REVOKED`); the burst capped at a key's rate; Console incompatibility detected at the
first key check.

Evidence: `research/20261226-steward-serve-premises/build-s4/` (break ledger, mutations, full-suite summaries, the
compat-081 rehearsal).

## Rollout

Upgrade the Console to 0.9.0 first (migration 0011, dump first), then `steward serve` with serve keys. Rollback:
`migrate --down-to 0010` with the 0.9.0 image, then the 0.8.1 digest (docs/console.md "From 0.8.1 to 0.9.0").
