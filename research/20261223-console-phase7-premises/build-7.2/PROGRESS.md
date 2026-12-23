# Stage 7.2 (Console server) — build progress

Branch `console/7.2-server-agents`, based on `console/7.1-sdk-agents` @ `77eb7ca` (approved plan r4 + 7.1).
Spec: `plans/20261223T041615Z-butler-console-v1-phase-7-plan.md` §5 (D1–D21), §6.3–§6.5, §7, §10, §13 (Done-when
items numbered as there), §13c, §14, §15, §17, §20. Precedent: phase 6's server stage (`build-6.2/`).

Rules: Node 24.24 for the server; `--maxWorkers=2`; `timeout` on every blocking command; commits gated on
vitest's own exit status (output to a file, grep afterwards); never stage the exec-bit flips `pnpm install` makes on
`bin/steward-prices.ts` and `console/server/bin/steward-console.ts`; no local paths in committed files.

## Chunk plan

- **A — schema, alias read, server-wide changes** (Done-when 1, 2, 3, 3a, 3b, 3c, 5)
  - [ ] migration `0008_agents.sql` (r3 draft DDL: no content CHECKs, D20; immutability trigger, D3; no FK on
        `created_by_user_id`) + `test/migrate-0008.test.ts`: 0008 on a 0.4.0 database with data (dump first),
        rows untouched, the 0.4.0 migration set refuses it `DB_NEWER_THAN_CODE`; the trigger refuses `UPDATE` as the
        Console's non-superuser role (`P0001`), cannot be skipped with `session_replication_role` (`42501`);
        project delete cascades through all four tables.
  - [ ] `src/agents/store.ts` read side: `aliasEtag` (D8 formula with the `r1` tag), `readAliasHead` (the 304 path:
        one PK lookup on `agent_aliases`, no `config`), `readAliasVersion` (the 200 path), path patterns (D9).
  - [ ] server-wide: `routerOptions.maxParamLength: 128`, `frameworkErrors` (only `FST_ERR_MAX_PARAM_LENGTH` → 404,
        `FST_ERR_BAD_URL` → 400, else 500 logged by code; sets `x-request-id` and `/api` `cache-control: no-store`
        itself); `problem.test.ts` every-answer list gains the 129-char and `%zz` URLs under `/api` and `/v1`.
  - [ ] D21: `toDbProblem` maps `40P01` → `503 DB_BUSY`, `retry-after: 2`.
  - [ ] `src/agents/routes-v1.ts` inside the `/v1` scope: 200 + strong ETag + `private, no-cache` + `Vary:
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
- **C — runs filter, deletes, carry-overs** (Done-when 10, 11, 12; 7.1 carry-overs)
  - runs list `agentVersion` (only with `agentId`, else 400) in the cursor's filter hash (D16); run/trace reads
    already carry `agentVersion`; project delete removes the four tables + preview counts them + 256 MiB project
    delete under 10 s; no retention class (assert the jobs touch none of the four tables); System page unchanged
    (no new tile), ingest metrics exclude `/v1/agents` (test); A6 reads `agentVersion: '3'` back on the run and its
    spans; the 7.1 loader compatibility test against the real 7.2 route (ready → 200, refresh → 304 same object,
    move → new snapshot, move back → old ETag).
- **D — docs and bench**: `docs/console.md` "Agent versions" server part (operator statement logging off, the
  trigger is a guard against bugs, secret check is a guard, prompts kept forever in dumps), README/CHANGELOG
  `[Unreleased]` first, design Ledger D19 rows, §14 bench (1,000 conditional reads/s × 10 s, 304 p99 logged, no
  `DB_BUSY`), upgrade note 0.4.0 → 0.5.0 incl. a manual `pg_dump` when backups are off.
- **E — deliberate breaks + record**: `mutations.json` saved and committed first (§13's list + added ones), round
  with restore in `finally` and hash checks, `break-results.json`, implementation record in the plan's §13,
  `pr-body.md`, full server suite once.

## Decisions taken (contracts the plan leaves open) and deviations

(none yet)

## Commits

(none yet)
