feat(console): agent versions and aliases on the Console server — migration 0008, ETag alias reads, version and alias routes, runs filter by version (phase 7, stage 7.2)

Stage 7.2 of `plans/20261223T041615Z-butler-console-v1-phase-7-plan.md` (approved r4), §13. Server half of Console 0.5.0; the screens come in 7.3, which releases 0.5.0 (this PR keeps the Console version unchanged). Pairs with SDK 0.13.0 (stage 7.1): its `agentLoader` reads the `/v1` route this PR adds.

## What it does

An admin stores an agent's config (system prompt, model, tool allow-list, params) as numbered versions that never change and points aliases (`prod`, `staging`) at them; an app loads "agent `support-bot`, alias `prod`" through the SDK and revalidates cheaply. Moving an alias back is the rollback.

- **Migration 0008** (expand-only, instant): `agents` (per-agent version counter), `agent_versions` (immutable: a `BEFORE UPDATE` trigger raises; **no CHECK on content columns**, so a failing write never quotes a config into the PostgreSQL log; no FK on the creator), `agent_aliases` (with the alias's ETag, set by every move), `agent_alias_moves` (history). Kept with the project; the delete preview and the delete include them.
- **`GET /v1/agents/:agentId/aliases/:alias`** inside the `/v1` scope (key auth, the key's bucket): strong `ETag` = first 32 hex of `sha256("r1:" + version + ":" + config_sha256)`, `Cache-Control: private, no-cache`, `Vary: Authorization`; `If-None-Match` (exact, weak, lists, `*`) → `304` from **one primary-key read** that never selects the config (EXPLAIN-tested at 1,000 versions); `HEAD`; `404 AGENT_NOT_FOUND` / `ALIAS_NOT_FOUND` (another project's agent too; malformed parts answer 404 with no SQL).
- **Create a version** (admin, CSRF, audited `agent_version_created` with hash and size only): the body is checked in full before any SQL (D1 limits in stored units; U+0000 and lone surrogates; the SDK's built-in secret classes refused by field path and class, a params key by position); then, in one transaction: `SET LOCAL log_parameter_max_length_on_error = 0` → per-project advisory lock → caps (200 agents, 256 MiB per project) → agents upsert → counter `UPDATE … RETURNING` → 1,000-versions cap and the "unchanged" check (canonical hash) → insert + audit. A create racing a project delete → 404.
- **Move an alias** (admin, CSRF, audited `agent_alias_moved`) with `expectedVersion`: agents row `FOR UPDATE` first → alias exists? → 20-alias cap → one-statement upsert or conditional `UPDATE` → history + audit. A stale move → `409 ALIAS_MOVED { current, by, at }`; a move to the current version → 200 with nothing written.
- **Reads** for the owner-picked sketch A1: agent page (versions newest first, `total`, `lastRunAt` per version from one grouped `spans` read bounded by span retention, `spanRetentionDays`), single version (stands alone for a deep link: metadata, aliases on it, `aliasesHeldBefore`), alias history (`movedBack`, `total`). The released `GET /api/projects/:id/agents` keeps `agents` and gains `versioned`. Strict response schemas for every agents answer in `read/schemas.ts`.
- **Runs list** `?agent=…&agentVersion=…` (`fallback` included; alone → 400), in the cursor's filter hash only when set.
- **Server-wide:** path parts up to 128 characters; Fastify's own routing errors answer problem bodies with `requestId`, `x-request-id` and `/api` `no-store` (were plain-JSON `414`/`400`; a path part over 128 → `404 NOT_FOUND`, a bad `%`-escape → `400`, anything else `500 INTERNAL`, logged by code); a PostgreSQL deadlock (`40P01`) → `503 DB_BUSY` + `retry-after: 2` (was `500`).

## How it was verified

- **Tests:** six new files, 120 tests (`migrate-0008` 7, `framework-errors` 4, `agents-v1` 13, `agents-validate` 61, `agents-api` 22, `agents-reads` 13), plus `problem`, `roles-matrix`, `read-runs`, `a6-fixtures`, `projects` extended. Highlights: 20 concurrent creates → versions 1..20 and no gap after a refusal; 20 identical creates → 1 + 19 `AGENT_VERSION_UNCHANGED`; 20 racing moves → 1 move, 1 history row, 1 audit row, 19 × `ALIAS_MOVED` naming who/when, **quiet losers** (no warn/error lines); 20 first moves at 19 aliases → 1 + 19 × `AGENT_LIMIT`, no `40P01`, under 1 s; two new agents at 199 → 1 + 1 × `AGENT_LIMIT`; the 256 MiB cap under a race; an injected audit failure rolls a move and a create back; a stubbed `40P01` → 503; the PostgreSQL log grep finds no `Failing row` and no marker, also with `log_parameter_max_length_on_error` raised for the database (the test first proves that leg logs bind values without the route's `SET LOCAL`); the trigger refuses `UPDATE` as the Console's non-superuser owner role.
- **Carry-overs from 7.1 closed:** A6 reads `agentVersion: '3'` back on the run and all 4 spans; the 7.1 SDK loader runs against this route over real HTTP: `[200, 304, 200, 200, 304]`, the moved-back answer carries the first ETag.
- **Deliberate breaks: 65/65 red** (`research/20261223-console-phase7-premises/build-7.2/{mutations,break-results}.json`). One stayed green on the first pass (the move's bind-logging guard); its missing test was written first, then it went red. The round was re-run on the final code.
- **Full server suite and root `pnpm check`:** see "Gates".

## Numbers (Mac laptop, Node 24.24, PG 17; `bench/agents.ts`, one run)

| | p50 | p99 |
|---|---|---|
| 304 alias read, 1,000/s for 10 s (10,000 × 304) | 15.4 ms | 59.2 ms |
| ingest ack alone | 18.4 ms | 54 ms |
| ingest ack under the reads (target ≤ 500 ms) | 19.7 ms | 71.9 ms |

0 `DB_BUSY`, 0 non-200 acks. Project delete at the 256 MiB cap (19,901 versions): 190 ms (limit 10 s).

## Gates

- Console server suite, once (Node 24.24, `--maxWorkers=2`, content-scheduler alone after the rest): 98 files, 1,021 passed, **4 failed** (tests pinning the newest migration: `/readyz` `migrations: 7`, the `0006-0007` pre-migration dump name and max id), 4 skipped; the pins moved to 8 and `boot`, `secrets-rotate`, `pre-migration` re-run green (23/23); content-scheduler 4/4. Every new and extended file green; `tsc --noEmit` clean.
- Root `CI=true pnpm check` (Node 24.12): tsc clean, 74 files, **780 passed**, 1 skipped.

## Compatibility

- **SDK:** 0.12 and 0.13 without a loader see nothing new. 0.13 with a loader against a 0.4.x Console gets the catch-all `404 NOT_FOUND` → `AGENTS_UNSUPPORTED` (fallback, or `ready()` rejects); against this server, full.
- **The 0.4.x web** (until 7.3 ships the screens) keeps working: `GET /api/projects/:id/agents` keeps its `agents` field (the runs filter) and only gains `versioned`; runs cursors made without `agentVersion` keep their filter hash (pinned by a test), so open runs pages and links stay valid.
- **Event schema** unchanged (`v: 1`); ingest unchanged.

## Upgrade and rollback

Upgrade from 0.4.0 (`docs/console.md`, "From 0.4.0 to 0.5.0"): **when backups are off, take a manual `pg_dump` first** (the Console then migrates without its automatic pre-migration dump); with backups on, the pre-migration dump is automatic. `0008` is instant. Rollback: a 0.4.0 server refuses a database holding `0008` (`DB_NEWER_THAN_CODE`, CI-tested), so roll back with the 0.4.0 image plus the pre-migration (or manual) dump; every agent, version, alias and move, and everything received or changed since the upgrade, is lost. Apps that already loaded a version keep it until they restart.

## Deviations (all in the plan's implementation record, 7 rows)

The plan's list route already existed (extended with `versioned`); new `404 VERSION_NOT_FOUND`; the runs filter pairs `agentVersion` with the released `agent` parameter; read fields the owner-picked sketch A1 needs; the moves `total` and response schemas the 7.3 web build asked for; `projects.test.ts`'s pinned row list names the four tables; three lock-order breaks run with isolation.

## Release order and what is not in this PR

The Console screens (agents list, agent page, version detail and diff, create and move dialogs, alias history, the run page's version) are stage 7.3, which releases **Console 0.5.0**; then **SDK v0.13.0** is released on its merge commit (Releases linking each other). No push of tags from this PR.
