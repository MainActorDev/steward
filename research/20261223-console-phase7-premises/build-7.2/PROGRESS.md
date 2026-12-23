# Stage 7.2 (Console server) — build progress

Branch `console/7.2-server-agents`, based on `console/7.1-sdk-agents` @ `77eb7ca` (approved plan r4 + 7.1).
Spec: `plans/20261223T041615Z-butler-console-v1-phase-7-plan.md` §5 (D1–D21), §6.3–§6.5, §7, §10, §13 (Done-when
items numbered as there), §13c, §14, §15, §17, §20. Precedent: phase 6's server stage (`build-6.2/`).

Rules: Node 24.24 for the server; `--maxWorkers=2`; `timeout` on every blocking command; commits gated on
vitest's own exit status (output to a file, grep afterwards); never stage the exec-bit flips `pnpm install` makes on
`bin/steward-prices.ts` and `console/server/bin/steward-console.ts`; no local paths in committed files.

## Chunk plan

- **A — schema, alias read, server-wide changes** (Done-when 1, 2, 3, 3a, 3b, 3c, 5)
  - [x] migration `0008_agents.sql` (r3 draft DDL: no content CHECKs, D20; immutability trigger, D3; no FK on
        `created_by_user_id`) + `test/migrate-0008.test.ts`: 0008 on a 0.4.0 database with data (dump first),
        rows untouched, the 0.4.0 migration set refuses it `DB_NEWER_THAN_CODE`; the trigger refuses `UPDATE` as the
        Console's non-superuser role (`P0001`), cannot be skipped with `session_replication_role` (`42501`);
        project delete cascades through all four tables.
  - [x] `src/agents/store.ts` read side: `aliasEtag` (D8 formula with the `r1` tag), `readAliasHead` (the 304 path:
        one PK lookup on `agent_aliases`, no `config`), `readAliasVersion` (the 200 path), path patterns (D9).
  - [x] server-wide: `routerOptions.maxParamLength: 128`, `frameworkErrors` (only `FST_ERR_MAX_PARAM_LENGTH` → 404,
        `FST_ERR_BAD_URL` → 400, else 500 logged by code; sets `x-request-id` and `/api` `cache-control: no-store`
        itself); `problem.test.ts` every-answer list gains the 129-char and `%zz` URLs under `/api` and `/v1`.
  - [x] D21: `toDbProblem` maps `40P01` → `503 DB_BUSY`, `retry-after: 2`.
  - [x] `src/agents/routes-v1.ts` inside the `/v1` scope: 200 + strong ETag + `private, no-cache` + `Vary:
        Authorization`; `If-None-Match` (exact, list, weak, `*`) → 304 with the same headers, no body, no `config`
        selected (query counter); moved → 200, moved back → 304; EXPLAIN at 1,000 versions = one PK scan; HEAD;
        D9 answers (handler-checked parts, no SQL; another project's agent → 404); 401/429 via the scope.
- **B — `/api` agent routes** (Done-when 4, 6, 7, 7b, 8, 9, 9b, 13, 14)
  - `src/agents/validate.ts` (D1 shape and limits in stored units, U+0000/lone surrogates, D2 secret refusal by
    path + class, params keys by position; canonical text + `config_sha256` + bytes, D18).
  - store writes with the exact statement orders (§6.4): create = `SET LOCAL log_parameter_max_length_on_error = 0`
    → advisory lock `hashtextextended('agents:' || project_id, 0)` (code comment listing the released keys) → caps
    (200 agents, 256 MiB) → agents upsert → counter `UPDATE … RETURNING` → 1,000 cap + unchanged check → insert +
    audit; move = `SET LOCAL …` → agents row `FOR UPDATE` → alias exists → count (20) → one-statement upsert
    (`DO UPDATE … RETURNING (xmax = 0)`) or conditional `UPDATE … WHERE version = $expected` (sets `etag`) →
    history + audit. `23503` → 404.
  - `src/agents/routes-api.ts`: list, detail (keyset versions + `total`), version, create, move, alias history;
    roles (member read, admin write), CSRF; audit actions `agent_version_created`, `agent_alias_moved`
    (`accounts/audit.ts`); problem codes (§13c) added to `ProblemCode`.
  - tests: concurrency (20 creates → 1..20, refused create leaves no gap, 20 moves → 1 move/1 history/1 audit,
    quiet losers, 20 first moves at 19 aliases → 1 created + 19 `AGENT_LIMIT`, 0 `40P01`, < 1 s; two new agents at
    199; byte cap; unchanged race 1 + 19), injected audit failure leaves the alias unmoved, PG-log grep (no
    `Failing row`, no marker, raised `log_parameter_max_length_on_error`), secrets per built-in class, roles
    matrix + CSRF rows, D18 params-order case.
- **C — runs filter, deletes, carry-overs** (Done-when 10, 11, 12; 7.1 carry-overs) — **done** (see "Chunk C status")
  - runs list `agentVersion` (only with `agentId`, else 400) in the cursor's filter hash (D16); run/trace reads
    already carry `agentVersion`; project delete removes the four tables + preview counts them + 256 MiB project
    delete under 10 s; no retention class (assert the jobs touch none of the four tables); System page unchanged
    (no new tile), ingest metrics exclude `/v1/agents` (test); A6 reads `agentVersion: '3'` back on the run and its
    spans; the 7.1 loader compatibility test against the real 7.2 route (ready → 200, refresh → 304 same object,
    move → new snapshot, move back → old ETag).
  - **E1 (owner-approved at the 7.0 pick: sketch A1, E1 and E2 yes, E3–E6 no):** the agent page's versions answer
    gains `lastRunAt` per version from ONE grouped read over `spans` per page (`SELECT agent_version,
    max(started_at) … kind = 'run' AND agent_id = $2 AND agent_version = ANY($3) GROUP BY agent_version`; no write;
    `null` when no run span of that version is left inside the project's span retention), a test at 50 versions
    (one query, right values, null past retention) and breaks (one query per row; read dropped). Recorded in plan §13
    as an owner-approved addition. E2 (copy config as JSON) is web-only (7.3).
- **D — docs and bench** — **done** (see "Chunk D status"): `docs/console.md` "Agent versions" server part (operator statement logging off, the
  trigger is a guard against bugs, secret check is a guard, prompts kept forever in dumps), README/CHANGELOG
  `[Unreleased]` first, design Ledger D19 rows, §14 bench (1,000 conditional reads/s × 10 s, 304 p99 logged, no
  `DB_BUSY`), upgrade note 0.4.0 → 0.5.0 incl. a manual `pg_dump` when backups are off.
- **E — deliberate breaks + record**: `mutations.json` saved and committed first (§13's list + added ones), round
  with restore in `finally` and hash checks, `break-results.json`, implementation record in the plan's §13,
  `pr-body.md`, full server suite once.

## Decisions taken (contracts the plan leaves open) and deviations

1. **Unknown framework error code test** (item 3a, r4 W3): the app registers no constraint strategy and has no seam for
   one, so `src/http/framework-errors.ts` exports `ROUTING_OPTIONS` (`routerOptions.maxParamLength` + the
   `frameworkErrors` handler) which `buildApp` spreads into `Fastify({…})`; `test/framework-errors.test.ts` builds a bare
   Fastify with the same `ROUTING_OPTIONS` plus a failing async constraint (rv-p12's trigger) and asserts
   `500 INTERNAL`, `x-request-id`, `/api` `no-store` and one error log line carrying `code: FST_ERR_ASYNC_CONSTRAINT`.
   No test-only option was added to `AppDeps`.
2. **`/api/projects/<130 chars>/agents`** (item 3): the `/api` agent routes land in chunk B, so chunk A's
   `problem.test.ts` cases use `/api/projects/<129 chars>/runs` and `/api/projects/%zz/runs` (the same router path);
   chunk B adds the `/agents` URLs to the same list.
3. **Shapes fixed** (one sentence added to plan §6.3, "Shapes fixed by the 7.2 build"): `createdAt` is ISO 8601; an
   `If-None-Match` member matches only as a quoted entity-tag (`W/` allowed), an unquoted value never matches; a 304
   has no `content-length`/`content-type`; the alias head read and the version read are two statements without a
   transaction (safe: versions are immutable and the ETag comes from the same alias-row read as the version).
4. **Version row missing after the alias read** (only possible when the project is deleted between the two reads):
   `404 AGENT_NOT_FOUND`, not a 500.
5. **D21 test** is a unit test of `toDbProblem`/`toProblem` in chunk A; the route-level "a `40P01` raised by a stub →
   503" case and the lock-order race test ride with the move route in chunk B (item 9).
6. **ProblemCode** gains `AGENT_NOT_FOUND`, `ALIAS_NOT_FOUND` now; chunk B adds the §13c write codes.
7. **Version body (chunk B, `src/agents/validate.ts`)** — shapes fixed:
   - the body is exactly `{ config, note? }`; an unknown key in the body or in `config` → `400 AGENT_VERSION_INVALID`
     naming `body` / `config` only, **not the key** (its text is request text and could be a pasted secret, the V6
     class); `note` is absent, `null` or 1–500 code points (`""` refused);
   - every path names tools and params by position: `config.tools[i]`, `config.params[i]` (value),
     `config.params[i] (key)`; `i` is the key's index in the request object's own key order (`Object.keys` after
     `JSON.parse`; the web dialog builds its object the same way, so row n ↔ index n);
   - shape and limit errors are reported before secrets (one answer); a secret answer lists every hit as
     `path (class[, class])` joined by `; `;
   - D2 covers the note too (it is stored and shown);
   - the empty prompt is allowed (D1 sets only a maximum; the 7.1 SDK accepts it).
   - Test note: the `credential` class's `NAME=value` form matches a whole line only (`^…$`, `m`), so
     `Use this: DB_SECRET=…` mid-line is not refused — the plan's "guard, not a guarantee" (D2, rv-p9 b); the test
     plants each value on its own line in the prompt.
8. **A route the plan's file list missed** (a collision): `GET /api/projects/:id/agents` has existed since phase 3
   (`read/routes.ts`: `{ agents: string[] }`, agent ids seen in runs, read by the runs filter in the released web).
   Registering §6.4's list there failed (`Method 'GET' already declared`). Fix: the released route gains an additive
   field `versioned` (the Console's versioned agents, `listVersionedAgents` in `agents/routes-api.ts`), `agents` is
   unchanged; `read/schemas.ts` `AgentsResponse` gains `versioned`; `read-runs.test.ts`'s exact-equality case adds
   `versioned: []`. Plan §6.4 gets one sentence. Reason: replacing the field would break the released runs filter;
   an additive field keeps the contract (the repo's own rule for event fields).
9. **`/api` shapes fixed** (plan §6.4 "Shapes fixed by the 7.2 build"): versions page keyset by version number
   (`?before=&limit=`, `next`, `total`); alias history with the opaque cursor (new `CursorList` value `alias_moves`,
   filter hash over agent + alias); new code `404 VERSION_NOT_FOUND` with `latestVersion` (added to §13c: §11.1 row 11
   needs "no version 99 (latest is v7)"), also for a move to a missing version; move answers
   `200 { alias, version, moved, from }`; `ALIAS_MOVED { current, by, at }` (`current: null` when `expectedVersion`
   names a version for an alias that does not exist); `AGENT_LIMIT { cap, limit }`; `AGENT_VERSION_UNCHANGED
   { version }`. Malformed `:version` (not `^[1-9][0-9]{0,6}$`) → `VERSION_NOT_FOUND`, no SQL.
10. **Move order detail:** the target version's stored hash is read right after the agents-row `FOR UPDATE` (a plain
    read; the alias's new `etag` needs it), before "alias exists?". It takes no lock that conflicts with anything.
11. **Create path-part check:** a malformed `:agentId` on create answers `404 AGENT_NOT_FOUND` with no SQL (§6.4's
    "path parts checked like §6.3"), not `400 AGENT_VERSION_INVALID`.
12. **Audit:** `targetType` gains `'agent'` (`targetId` = agent id); details: create `{ projectId, agentId, version,
    configSha256, bytes, hasNote }`, move `{ projectId, agentId, alias, from, to }` (7.3's audit summaries read these).
13. **Kept-CHECK unit test (7b):** `createVersion` against a recording fake client: statement order is §6.4's, the
    insert binds version from the counter, the canonical text, a hex64 hash, its byte length and the actor label;
    no statement text contains request text.
14. **The race tests build their own app** with a 30-connection pool (the shared `makeApp` pool has 5, and a 20-way
    race on it would wait on the pool's 2 s limit instead of exercising the locks); `logLevel: 'info'` with a captured
    stream for the quiet-loser checks.
15. **Injected failures use test-only triggers** created in the per-file database (audit insert failure; a
    `deadlock_detected` raise for D21; a failing version insert for the raised-`log_parameter_max_length_on_error`
    case), dropped in `finally` — no code seam. The raised case first proves the PG-log leg is live (the same failing
    insert without `SET LOCAL` logs its bind value) before asserting the route's insert does not.
16. Sanity check before the break round: removing `SET LOCAL log_parameter_max_length_on_error = 0` from
    `createVersion` turns the raised-setting test red (restored, hash-checked).
17. **A test bug caught by the gate run:** the D4 case re-sent `c19` as "the newest config", but which of 20 racing
    creates gets version 20 is up to the race; it now reads version 20's config and re-sends that (3 × green after).

18. **Chunk C — fields needed by the owner-picked sketch A1** (owner's rulings; screen contract §19.13 on branch
    `console/7.0-agent-sketches`; recorded in plan §13 "Needed by the owner-picked sketch A1" and §6.4):
    `latestCreatedAt`/`latestCreatedBy` on `versioned[]` and the agent answer; the version read carries full metadata,
    `aliasesHeldBefore`, `lastRunAt`, `spanRetentionDays`; history `movedBack` (EXISTS per row); E1 `lastRunAt` on the
    versions page (one grouped spans read per page) and the version read; `spanRetentionDays` on both; byte-limit
    refusals carry `path`, `bytes`, `limit`; runs filter accepts `fallback`.
19. **Names kept from chunk B, not the contract's draft names** (7.3 maps them): the list is `versioned` (contract:
    `agents`; ruled in chunk B), the versions count is `total` (contract: `versionCount`; plan item 14 says `total`),
    the versions page is `?before=` (contract: `?cursor=`; a version number is its own keyset).
20. **Actor names:** `createdBy`, `latestCreatedBy`, `movedBy`, `by` are the stored actor labels (`Name <email>`,
    `local (logins off)`), as approvals' `decidedBy` and the audit log; the contract's samples show the name only —
    7.3 displays the label as the other pages do. (Owner may rule otherwise; changing it is a read-side map.)
21. **E1 bound:** the grouped read filters `started_at >= now() - retention_spans_days`, so a version whose last run is
    past retention reads `null` at once, not only after the retention job deleted the spans.
22. **Runs filter parameter names:** the released list's agent parameter is `agent`, so the pair is
    `?agent=&agentVersion=` (plan said `agentId`); `agentVersion` (1–128 characters, any stored string) enters the
    cursor filter hash only when set, so cursors made by a released client keep their hash (test).
23. **`projects.test.ts` pins the delete answer's row counts:** it now lists the four agent tables (the preview counts
    every table with a `project_id`, p6 c — intended).
24. **Retention test detail:** running `runRetention` at a far-future date also prunes the test's sessions; the test
    signs in again afterwards (test-only).
25. **Loader compatibility test** uses the SDK's internal `createAgentLoader` (relative import from the repo's `src/`,
    as other server tests import repo helpers) for its timer seam, over real HTTP to the listening 7.2 app:
    statuses `[200, 304, 200, 200, 304]`, the moved-back answer carries the first ETag again.

## Break entries added for chunk E (new fields; one mutation each, covering file `test/agents-reads.test.ts` unless noted)

- B-C1 `latestCreatedAt`/`latestCreatedBy` dropped from `listVersionedAgents` → the list test.
- B-C2 E1 read done once per version (a loop of single-version queries) → the "ONE grouped spans query" assertion.
- B-C3 E1 retention bound removed → v9 (31 d old, retention 30) not null.
- B-C4 E1 read not filtered by `agent_id` → v51 picks up `other-bot`'s run.
- B-C5 `aliasesHeldBefore` without the NOT EXISTS (lists the current holder) → v4 `[]` / v2 `['prod']` assertions.
- B-C6 `movedBack` compared with `from_version` of the same row / without the `(at, id) <` bound → history pages.
- B-C7 `spanRetentionDays` missing on the version read → version-10 assertion.
- B-C8 byte-limit refusal without `bytes` (or with the prompt text) → the over-size test.
- B-C9 `agentVersion` left out of `runsFilterHash` → the cursor test (another version's cursor accepted).
- B-C10 `agentVersion` always in the hash (`?? null`) → the pinned released-hash assertion (a 0.4 cursor would be refused).
- B-C11 the `agent`-required refine removed → the 400 test.
- B-C12 A6 version branch skipped / agentVersion not stored → `test/a6-fixtures.test.ts` (probe run: red).
- B-C13 loader compat: ETag recomputed per read from `updated_at` → statuses differ.

## Chunk A status

- [x] migration 0008 + `test/migrate-0008.test.ts` (7 tests)
- [x] server-wide `maxParamLength` 128 + `frameworkErrors` + D21 (`test/framework-errors.test.ts` 4,
      `test/problem.test.ts` +2 → 4)
- [x] `src/agents/store.ts` (read side) + `src/agents/routes-v1.ts` in the `/v1` scope (`test/agents-v1.test.ts` 13)
- Checked alongside (unchanged, green): `roles-matrix`, `app`, `ingest-metrics`, `allow-list`, `a4-cross-project`,
  `approvals-v1`.

## Commits

- `93db69a` feat(console): migration 0008 agent tables with the immutability trigger (7.2)
- `9b3d890` feat(console): path parts up to 128 characters, Fastify routing errors as problem bodies, deadlock as DB_BUSY (7.2)
- `ec6e404` feat(console): GET /v1/agents/:agentId/aliases/:alias with a strong ETag, 304, HEAD and Vary (7.2)
- `72f0457` feat(console): agent version body check (D1 limits, D2 secret refusal, canonical hash) (7.2) —
  `test/agents-validate.test.ts` 61
- `c8fe329` feat(console): /api agent routes — create version, move alias, detail, version, history, with the plan's lock orders (7.2)
- (chunk C) feat(console): runs filter by agent version, E1 last run per version, the reads the picked sketch needs; A6 and loader compatibility (7.2)

## Chunk B status

- [x] `src/agents/validate.ts` + `test/agents-validate.test.ts` (pure; no SQL)
- [x] store writes (create, move) with the §6.4 orders + audit actions + problem codes
- [x] `src/agents/routes-api.ts` + registration (+ `versioned` on the released list route) + roles-matrix rows
- [x] concurrency, caps, PG-log and race tests (items 4, 6, 7, 7b, 8, 9, 9b, 13, 14): `test/agents-api.test.ts` 22;
      `problem.test.ts` gains 3 `/agents` URLs; `roles-matrix.test.ts` +5 rows; `read-runs.test.ts` `versioned: []`
- Run together green: agents-api, agents-v1, agents-validate, problem, roles-matrix, read-runs, imports, allow-list.

## Chunk C status

- [x] runs `agentVersion` (with `agent` only, `fallback`, cursor hash) — `src/read/{routes,runs}.ts`
- [x] project delete + preview + 256 MiB project delete (190 ms locally) — `test/agents-reads.test.ts`
- [x] no retention class (retention job leaves the four tables), `/v1/agents` not in ingest metrics
- [x] A6 reads `agentVersion: '3'` back on the run and all 4 spans (+ the version filter finds it); probe-mutated red
- [x] 7.1 loader compatibility against the real route over HTTP
- [x] E1 `lastRunAt` + `spanRetentionDays`; sketch-A1 fields (`latestCreated*`, version metadata, `aliasesHeldBefore`,
      `movedBack`, byte-limit `bytes`/`limit`)
- Tests: `test/agents-reads.test.ts` 12; `a6-fixtures` 10; `projects` 4 (row list updated). Gate run together green:
  agents-reads, agents-api, agents-v1, agents-validate, read-runs, read-cursor, roles-matrix, a6-fixtures, problem,
  imports, projects.

## Notes for 7.3 (owner rulings after chunk C)

- **Actor names stay the stored label on the server** (`createdBy`, `latestCreatedBy`, `lastChangeBy`, `movedBy`, `by`,
  the 409's `by`: `Name <email>` / `local (logins off)`), consistent with the released approvals and audit answers.
  7.3 displays them the way the 6.3 web already displays approvers. No server change.
- **Names stay** `versioned` (list field), `total` (versions count), `?before=` (versions page); 7.3 maps the screen
  contract's draft names (`agents`, `versionCount`, `?cursor=`) to them.

## Chunk D status

- [x] `docs/console.md` "Agent versions on the Console (stage 7.2)": routes table, limits, runs filter, and the four
      warnings (secret check is a guard not a guarantee; the trigger guards against bugs, not a hostile database
      owner; prompts kept forever in dumps; keep operator statement logging off).
- [x] Upgrade note "From 0.4.0 to 0.5.0", opening with the manual `pg_dump` when backups are off; rollback and losses.
- [x] README (Console paragraph under "Agent versions", docs-map row); CHANGELOG `[Unreleased]` entry placed first.
- [x] Design Ledger: four Deviation rows (fourth table + alias ETag; no deletes, caps, trigger, no content CHECKs;
      admins-only creation, `versioned` on the existing route, sketch-A1 read fields, `VERSION_NOT_FOUND`; server-wide
      routing errors and `40P01`) + a change-log line.
- [x] §14 bench `console/server/bench/agents.ts` + bench README section; run once, Node 24.24, small A2 seed, load
      average ~6 on the laptop: `research/…/build-7.2/bench-agents.v24.24.jsonl` —
      10,000 reads sent at 1,000/s, **10,000 × 304**, 304 p50 **15.4 ms**, p99 **59.2 ms**, max 72.7 ms; ingest ack
      alone p50 18.4 / p99 **54 ms** (200 batches); under the reads p50 19.7 / p99 **71.9 ms** (4,400 batches);
      0 `DB_BUSY`, 0 non-200 acks → exit 0 (gate: ack p99 ≤ 500 ms). Database `b72_bench_1798006105703` left for the
      owner to drop.

## Chunk E status (break round)

- [x] `mutations.json` (61 entries: plan §13 breaks + chunk A–C additions; built and match-checked by
      `build-mutations.py`) committed before any break ran (`4616444`); runner `run-breaks.py` (the 6.2 runner with
      `--maxWorkers=2`), restore in `finally` + sha256 check, `break-results.json` appended per break.
- [x] Round: first pass **60/61 red**. **A9 stayed green** (`SET LOCAL log_parameter_max_length_on_error = 0` removed
      from the *move* only): the raised-setting test failed a version insert, never a move. Missing test written first
      (`agents-api.test.ts`: with the setting raised, a failing alias insert by a user whose label carries a marker
      logs no bind value), green on the code, then A9 re-run → red. **61/61 red.**
- Lock-order notes (Console pitfall "an earlier lock hides a later order"): C1 (`max()+1`) and C5 (unchanged check
  before the counter lock) are invisible while the per-project advisory lock serialises every create. C1 is red by the
  counter no longer moving (`latestVersion`); C5 is run with the advisory lock removed too, isolating the counter lock
  the plan names (red: 20 identical creates all created). C4 (agents cap before the lock) carries a 50 ms pause between
  the count and the lock, standing for load (red: 201 agents).
- `git status` clean after the round (no mutation left applied; every restore hash-checked).
- Left for E: implementation record in plan §13 (deviations = Decisions 1–25 + Chunk C rulings), `pr-body.md`, the
  full server suite once (`pnpm test` in console/server, Node 24.24, `--maxWorkers=2`), root `pnpm check`.

## Additions requested by the 7.3 web build (owner message during chunk D)

The message arrived after the break round had already run (61/61, `e45838d`), so the additions and their breaks land
as follow-ups: code + tests in one commit, the new break entries in a separate commit **before** any of them ran, then
the whole round re-run on the new code.
1. **Alias history `total`**: every move of that agent/alias (`count(*)` with the page's `WHERE` minus the keyset bound),
   the same on every page (test: 3 moves in pages of 2 → `total: 3` on both pages; another alias → its own 1).
2. **Response schemas** in `src/read/schemas.ts` for every agents answer (list `versioned` already there; agent detail,
   version row, single version, moves page, create, move, the `/v1` alias answer, and the problem extras
   `ALIAS_MOVED`, `AGENT_LIMIT`, `AGENT_VERSION_UNCHANGED`, `VERSION_NOT_FOUND`, the byte-limit `AGENT_VERSION_INVALID`),
   strict, with exported types; `test/agents-reads.test.ts` parses one of each from the real routes. 7.3 replaces any
   hand-written agent types with these (`@mainactordev/steward-console-server/read-schemas`). Recorded in plan §13.
3. **Break entries X5, X6, S1, S2** (moves total from the page length, total not scoped to the alias, an answer field
   its schema lacks, a field's type changed) committed before they ran (`cdd78f9`); then the **whole round re-run on
   the new code** with fresh baselines (every covering set green first): **65/65 red**.
   `break-results.json` keeps both passes (the first 61 + A9's re-run, then the 65-entry re-run; the latest per id
   counts). Source tree clean after the round.

Left for E: implementation record in plan §13, `pr-body.md`, the full server suite once, root `pnpm check`.

## Chunk E finish

- [x] Implementation record in plan §13 (built; decisions; 7 deviations with reasons; bugs caught; tests; bench;
      breaks 65/65).
- [x] `pr-body.md` (title line first).
- [x] Full server suite once: 98 files, 1,021 passed, 4 failed, 4 skipped → the 4 were migration pins (`/readyz`
      `migrations: 7` in `boot` ×2 and `secrets-rotate`; `pre-migration` ×2 dump name and max id), moved to 8, the
      three files re-run 23/23; content-scheduler 4/4.
- [x] Root `CI=true pnpm check` (Node 24.12): tsc clean, 74 files, 780 passed, 1 skipped.

## Fix after the 7.3 vision review (finding F5)

- `movedBack` was true for **forward** moves too (v6 → v7 when the alias held v7 earlier). Screen contract §19.6 and the
  plan mean "moved back to an EARLIER version": now `from_version IS NOT NULL AND to_version < from_version AND` the
  alias held `to_version` at an earlier move (the EXISTS kept). Test first in `test/agents-reads.test.ts` (canary:
  created → v5, → v6, → v5 back, → v6 forward to a held version, → v3 back to a never-held one → expected
  `[false, false, true, false, false]` newest first, paged by 1); red on the old SQL (the forward move read `true`),
  green after. `aliasesHeldBefore` unchanged (the web compares versions for "Move prod back to v6"). Schema doc comment,
  plan §6.4/§13 and `docs/console.md` say the same.
- Breaks: new **F5** (direction condition removed → the old behaviour) and **BC6**'s find updated to the new SQL (the
  earlier-move bound removed); both re-run on the fixed code (follow-up commit).
- Re-run: agents-reads, agents-api, agents-v1 → 49/49.
- Break results: **F5 red**, **BC6 red** (re-run on the fixed code); round now **66/66 red** (latest result per entry).
