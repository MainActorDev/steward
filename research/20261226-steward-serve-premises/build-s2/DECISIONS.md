# S2 build: decisions and deviations (trimmed from the stage log)

The working log of the S2 build, trimmed to its decisions. The full list of accepted deviations, bugs and
verification numbers is the plan's "Implementation record — S2"; ids here (A-1, C-1, D-…) match it where they overlap.

## Decisions (chunk A)
- D-A0: lockfile edited by hand (fastify moved between the root importer's two blocks), then verified with
  `pnpm@10.34.10 install --frozen-lockfile`. Reason: `pnpm@10.34.10 install` also rewrote unrelated `ajv-formats` peer
  entries (4 hunks) — the butler skill's known pnpm-10 behaviour; the brief asked for no other lockfile change.

- D-A1: `SERVE_OPEN_BIND` is checked in `parseServeEnv` (it knows host + mode); `localhost`, 127/8 and ::1 count as
  loopback. Static key length is checked whenever `STEWARD_SERVE_KEY` is set (not only in static mode).
- D-A2: entry objects are strict (unknown keys refuse), `ServeStartupError` exported from the index; a load error prints
  the error class + its first line (≤ 200 chars) with the absolute path.
- D-A3: Console auth seams (`now`, `fetchImpl`, `beforeFetch`) are option fields, not exported from the index.
  Fresh means age ≤ TTL (inclusive). A stale *inactive* answer is never served: past 5 s an error answers 503.
  Presented keys > 1,000 bytes are 401 without a Console call (the contract body is ≤ 1,024). Any non-200 from the
  Console (incl. 400/413/429/500 and 401/403 about our own key) → 503 `AUTH_UNAVAILABLE` + stale-if-error; logs are
  rate-limited per reason (60 s) and carry status + code only. Startup probe: 404 → `SERVE_CONSOLE_TOO_OLD`,
  401/403 → `SERVE_CONFIG_INVALID`, unreachable → warn and start (identity stays fail-closed per request).
- Tests in A1–A3 were written first; each failed by missing module before the code existed (run logs in scratch).
  One real red during A3: the inactive TTL boundary (exactly 5 s) — fixed to inclusive.

- D-A4: server.ts was written before its test file (order slip); red evidence instead from 5 plan-listed breaks run at
  once (mutations in `mutations-a4.json`, each restored + sha256 OK): requestTimeout under `http:` 2 red, requestTimeout
  0 2 red, drop maxConnections 2 red, drop per-address count 1 red, skip per-address for every peer when a list is set
  1 red (of 13). Re-run them in D's round. `GET /v1/agents` NOT added yet (lands with C's routes; a test-only route
  stands in). Problem content-type is `application/problem+json; charset=utf-8` (Fastify adds the charset).
  Unknown `/v1/*` routes answer 401 before 404 (no route discovery without a key). `routerOptions.maxParamLength` 200
  + `frameworkErrors` (param too long → 404, bad URL → 400). `return503OnClosing: true`.
  Still to do in C: the 30 s handler deadline on non-holding routes, per-route raised socket timeout for holds, SSE
  1 MiB buffer cap.

## Deviations for the Implementation record (owner-accepted as better for the project)

| # | Deviation | Reason |
|---|---|---|
| A-1 | `pnpm-lock.yaml` edited by hand (6 lines: fastify moved between the root importer's blocks), verified with `pnpm@10.34.10 install --frozen-lockfile` | `pnpm@10.34.10 install` also rewrote unrelated `ajv-formats` peer entries; a lockfile change limited to the approved move |
| A-2 | Unknown `/v1/*` routes answer 401 before 404 | no route discovery without a key |
| A-3 | Presented keys over 1,000 bytes are refused (401) without a Console call | the contract body is ≤ 1,024 bytes; the Console would answer 413, which is about the request, not the key |
| A-4 | `defineServe`, `AGENT_NAME_RE`, `ServeStartupError` and the entry types exported from the index | an entry file imports them from the package root |
| A-5 (owner change) | Stale-if-error only for outages (network, timeout, 5xx, 429, an unreadable 200); 401/403 about serve's own key → `503 SERVE_CONSOLE_AUTH`, not ready, one log line per minute per code | a refused ingest key is a misconfiguration or a revocation, and serving stale would keep revoked access alive |
| A-6 (owner change) | `/readyz` not ready until the first readable authorize answer; `/healthz` stays live | orchestrators keep the process (no restart loop) but route no traffic before keys can be checked |
| 1 | Other 4xx from the Console (400/404/413) → `503 AUTH_UNAVAILABLE` with no stale answer | they are about the request, not an outage; stale answers are for outages only |
| 2 | A Console agent without `STEWARD_CONSOLE_URL`/`KEY` refuses startup (`SERVE_ENTRY_INVALID … a Console agent needs …`) | such an agent could never load; refusing beats serving an agent that always fails |
| 3 | CLI exit codes 0/1/2/3 (ok/refused/usage/internal); `EADDRINUSE` → `SERVE_CONFIG_INVALID`; storage precedence env > entry > default `sqlite:./.steward/serve.db`; Postgres credentials masked in the startup line; a crash ends the process with exit 3 and the error class + code only | scripts and orchestrators read the exit code; credentials never reach logs; a server in an unknown state is worse than a restart |
| 4 | One lease row per store (`steward_serve_lease`) instead of per-run `lease_owner`/`lease_until` columns | D13 needs one process per store; a per-run lease adds writes on every run for nothing |
| 5 | `steward_serve_meta.schema` = 1; a newer schema refuses startup | rollback guard (the Console's `DB_NEWER_THAN_CODE` pattern) |
| 6 | Idempotency rows store a generic `target_id` | `POST /v1/sessions` is idempotent too (D11) |
| 7 | `redactions` counts answer AND event replacements; a text whose app redaction throws is stored as `[REDACTION FAILED]` | redaction runs inside the store so no writer can skip it; the text never lands unredacted |
| 8 | `interrupted` is non-terminal (resume/cancel/finish allowed); unstored runs still `queued` at restart also fail `SERVE_RESTARTED`; `dumpRows()` on the store contract | resumable per OQ2; an unstored run's input lived in memory only; leak tests run on both backends |
| 9 | `engines.node: ">=24.12"` added to `package.json` with its own CHANGELOG line | the bin's Node gate reads one source; consumer-visible (engine-strict installs refuse older Node) |

## Accepted deviations (chunk C, sixth/seventh turns) — for the Implementation record
| # | Deviation | Reason |
|---|---|---|
| C-1 | One active run per stored session (`409 RUN_ACTIVE`) | interleaved runs corrupt the history; matches LangGraph's default multitask strategy `reject` |
| C-2 | Keyless-drop cancel only for `wait` creates | a `stream` caller already holds the run id from the first event and re-joins with it |
| C-3 | (temporary, now closed by 0210688 + 1422a8d) unstored wall stop answered the loop's BUDGET_EXCEEDED | replaced: SERVE_HOLD_MAX + stopReason `hold-max` |
| C-4 | Sessions remember their agent in `title` | the Storage contract has no agent field |
| C-5 | `GET /v1/sessions` and `POST …/resume` moved to D | list needs a per-caller Storage query; resume needed OQ2 requeue (done in D) |
| C-6 | Console telemetry in `steward serve` moved to D | owner: must land in D (S4 per-key spend depends on it) |
| C-7 | Graceful-drain abort reuses SERVE_RESTARTED | same meaning as restart recovery; stored runs resume |
| C-8 | During the drain every /v1 route refuses (not only creates) | Fastify's own closing behaviour, with serve's problem body |
| C-9 | New problem code SERVE_TIMEOUT 503 (handler deadline) | §13d had none; added there |
| C-10 | Only the code part of the stop reason in C | the field (schema column) landed in D step 2 |

## Later decisions (chunks B to E, as logged; newest first)

- Decisions: keyless-drop cancel applies to `wait` creates only (a `stream` create's first event carries the run id,
      so the caller can re-join); an unstored wall stop answers the loop's own code `BUDGET_EXCEEDED` (the plan's
      "code wall" is informal; a stop-reason field for which budget belongs with the run object in D);
      sessions remember their agent in `title`; `GET /v1/sessions` (list) and `POST …/resume` move to D (list needs a
      per-caller query on Storage, resume needs OQ2's requeue). Deviation 2 (one active run per session) matches
      LangGraph's default multitask strategy `reject` — cite in the record.
- Decisions: graceful-drain abort reuses SERVE_RESTARTED (same meaning as restart recovery: the process stopped under
  the run, stored resumes); during the drain every /v1 route refuses (not only creates), matching Fastify's own
  closing behaviour but with the problem body; the deadline answer is 503 SERVE_TIMEOUT (no §13d code existed).
- Decision: a `read` tool counts as safe to repeat (the SDK's existing "no side effect" declaration).
- Recorded: deviation D-1 the startup refusal for unsafe `resumeOnRestart` (owner: the better choice); D-2 a `read`
  tool counts as safe to repeat; D-3 `Recovery.interruptedBefore`.
- Found: S1 approvals' `tools` predicate gets `(tool, args)` only — no trace/agent — so per-agent `approvals.tools`
  can't be told apart in one process-wide exporter. Proposal: additive third arg `ctx: { traceId }` (serve maps trace
  → run → agent), else a union of every agent's list (stricter for some agents). Approvals also need the exporter, so
  the order becomes: exporter/telemetry → approvals → Console agents + MCP.
- Deviations (new): D-4 `STEWARD_CONSOLE_PROJECT` (required with a Console; the Console rejects events whose project
  is not the key's, and serve can't learn it in static mode); D-5 telemetry runs without a Console too (projectId
  `local`) so model events reach the stream and usage/cost land on the row everywhere; D-6 an unpriced run shows
  `cost: { usd: null, priced: false }` (never 0, per the event wire's cost rule).
- Bug fixed outside the brief: a Console agent previously ran as if it were a code agent (no system prompt/model).
- Deviation D-7: Console agent `params` not applied (the loop has no per-run params seam); MCP log lines carry event
  + server name only.
- In-process agentLoader users: their params were equally dead (no way to pass them to runLoop); now
  `runLoop(…, { params: snap.config.params })` (docs/console.md updated).
- Decisions C (fifth turn): stored runs append the user message at admission (a restart can requeue from the session);
  one active run per stored session (`session_busy` → 409 `RUN_ACTIVE`); a stateless stored run creates its own
  session owned by the caller; an unstored run never creates a stored session; an ended run's ring + live answer stay
  in memory 60 s (`keepEndedMs`); SSE boundaries: run.start and run.end are rows of their own; telemetry trace per run
  has a fixed `traceId` (the skip key), `name: 'serve.run'`, `agent: { id }`, `caller` only with a key id.
- Decisions C: lease 60 s / renew 20 s (a 40 s stall tolerance); a lost lease exits 1 (another process owns the store:
  this one must not keep running runs it can no longer record); SSE id-only block = `id: n` + blank line (WHATWG:
  updates the last event id without dispatching).
- Decisions B2:
  - PG tests make one fresh schema per case inside the `STEWARD_TEST_PG` database (`serve_store_*`, `serve_leak_*`)
    and never drop them (owner rule: no DROP); 99 schemas now sit in `b2_store1` — the DB waits for the parent's
    pattern cleanup. The repo's older storage-contract test drops its schemas; mine don't.
  - Every write to the serve tables (not only content writes) runs with the SET LOCAL: status changes, claims and
    recovery carry ids and caller-chosen `Idempotency-Key` text; one rule can't be forgotten. Cost: BEGIN/SET/COMMIT
    round trips on a few writes per run.
  - The leaks test raises `log_parameter_max_length_on_error` to -1 on the connection first (the default 0 would make
    the test pass on its own) and checks the connection still reads -1.
  - Coalesced rows: `seq` = last merged delta, `data.from` = first (only when > 1 delta), `at` = last delta's time; a
    single delta over the cap is its own row; byte size is UTF-8.
  - `pg_dump` comes from `PG_DUMP` or PATH.
- Decisions B1: idempotency rows name a generic `target_id` (a run or a session: `POST /v1/sessions` is idempotent
  too, D11); the plan's per-run `lease_owner`/`lease_until` columns are not built — one lease row per store
  (`steward_serve_lease`) is what D13 needs for one process per store; `steward_serve_meta` holds `schema` = 1 and a
  newer schema refuses startup (rollback guard, as the Console's `DB_NEWER_THAN_CODE`); `redactions` counts every
  replacement in the answer AND event strings (redaction runs inside the store, so no writer can skip it); a text whose
  app redaction throws is stored as `[REDACTION FAILED]` (never the text); `ContentInfo.kind` is `serve.answer` /
  `serve.event`, `spanId` empty; `interrupted` is non-terminal (resume → running clears the code; cancel/finish allowed);
  restart marks unstored `queued` runs failed too (their input is in memory only); `dumpRows()` is on the contract
  (support dumps + leak tests on both backends).
