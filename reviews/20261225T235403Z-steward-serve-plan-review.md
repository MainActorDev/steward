# Review — `steward serve` build plan (G8 serve process), Draft r2 — independent

- Plan reviewed: `plans/20261225T235403Z-steward-serve-plan.md` **Draft r2** (untracked, 666 lines). The verdict applies to that snapshot only.
- Reviewer: an independent pass (not the author), using the Console pitfalls list (outbound HTTP, long-polls and waits, migrations and compat scripts, leak paths) and the phase-9 review's finding classes. Ground truth: `main` @ `4d8608c` (SDK 0.16.0, Console **0.8.1**; tags `console-v0.8.0` and `console-v0.8.1` exist).
- Replays and new probes: `research/20261226-steward-serve-review/` (scripts, `out/`, own `MANIFEST.sha256`). Node **24.24.0** and **24.12.0**; PostgreSQL 17.7 local cluster; two running release servers from fresh `--frozen-lockfile` worktrees (logins off, 127.0.0.1, jobs off): **0.7.0** (tag `console-v0.7.0`, DB `rv1_c070`) and **0.8.1** (`main` @ `4d8608c`, DB `rv1_c081`). The MCP SDK in the fresh install is **1.32.3**; Fastify 5.12.10.
- The author's `MANIFEST.sha256` verifies (29 files, all OK). An empty `pgsock/` directory sits in the evidence folder outside the manifest (L6).

## Verdict: **not ready — fix 3 High, then a diff check** (3 High, 6 Medium, 6 Low)

Every author probe that I replayed reproduces (table below), and the live claims L1–L3 hold on both running releases. What the replays found that the plan does not cover:

1. **The plan's release numbering is stale.** It treats 0.7.0 as the newest Console ("Console 0.7.0 released", S4/S5 "Console 0.8.0", `compat-070.sh`, rollback to "the 0.7.0 image"), but 0.8.0 and 0.8.1 are released. S4 ships as 0.9.0, its compat script must start from 0.8.1, and the rollback image is 0.8.1 (H1).
2. **D22's slow-client hardening misses the body.** With D22's settings (`requestTimeout` 0), a client that sends headers at once and drips the body one byte per 2 s is **still open at 20 s** and the handler (where the plan's "30 s handler deadline" lives) never runs. Fastify's top-level `requestTimeout: 12_000` cuts it with `408` at 12.0 s; the same value under `http:` is overridden by Fastify (the server reports 0) (H2).
3. **D8's stdio env claim is false on the installed MCP SDK.** `StdioClientTransport` merges `getDefaultEnvironment()` under the explicit env, so a child given `{ PATH }` gets `HOME, LOGNAME, PATH, SHELL, TERM, USER`. Passing those keys as `undefined` removes them (probe r1). The Console key does not leak (it is not on the list), so this is a wrong claim and a wrong deliberate break, not a key leak (M1).

## Findings

| Id | Sev | Finding | Evidence | Required fix |
|---|---|---|---|---|
| H1 | High | **Stale release baseline.** Header and §2 say "Console 0.7.0 released"; §4 gives S4/S5 the release "Console 0.8.0"; §12d names `compat-070.sh`; §17 rolls back to "the 0.7.0 image". Console 0.8.0 and 0.8.1 are already tagged and `main` is 0.8.1. A builder following the plan bumps to a version that exists, writes a compat script from a release two versions back, and the rollback text names an image that is not the one being upgraded from. | `git tag -l 'console-v0.*'` → `…0.7.0, 0.8.0, 0.8.1`; `console/server/package.json` `"version": "0.8.1"`; existing scripts `console/deploy/compat-050.sh`, `compat-060.sh` (none for 0.7.0/0.8.x); live `/readyz` on both 0.7.0 and 0.8.1 → `migrations: 10` (`out/L-live-c070.json`, `out/L-live-c081.json`) | Rebase the plan on 0.8.1: S4/S5 release **Console 0.9.0**; S4 adds `compat-081.sh` (0.8.1 boots → this build migrates to 0011 → 0.8.1 refuses with `DB_NEWER_THAN_CODE` → `migrate --down-to 0010` (dump first) → one `migrated_down` row listing `0011_serve_callers` → 0.8.1 serves the earlier run and usage rows, `usage.serve_key_id` gone); keep 0.7.0 only where the claim is "serve against an older Console" (§17) and state it was proven on both. |
| H2 | High | **D22 leaves the request body unbounded in time.** D22 keeps Fastify's `requestTimeout` 0 and puts the deadline in a "30 s handler deadline", but the body is read before the handler runs. A body drip faster than the 60 s socket-idle timeout holds a connection forever; with no per-IP or per-process connection cap in §8 (caps are on runs and streams, which are only reached after auth and parsing), N drippers hold N sockets. D22 also writes the timeouts under `http: { … }`, where Fastify overrides `requestTimeout` with its own top-level option, and Node refuses `headersTimeout` > a non-zero `requestTimeout` at `createServer` (`ERR_OUT_OF_RANGE`). | `out/r2-body-drip.node24.24.0.json` and `.node24.12.0.json`: "D22 as planned (requestTimeout 0)" → `closedAfterMs: null, "still open at 20 s", handlerRan: false, serverRequestTimeout: 0`; top-level `requestTimeout: 12_000` → `408` at 12,021 ms / 12,012 ms. First run of r2 with `http.requestTimeout 5_000` + `headersTimeout 10_000` threw `RangeError [ERR_OUT_OF_RANGE] … headersTimeout … must be <= requestTimeout` on both Nodes | D22: set Fastify's **top-level** `requestTimeout` (e.g. 30 s, ≥ `headersTimeout`; it bounds receiving the request only, so SSE and `wait` answers are unaffected) and say why; add a process-wide open-connection cap (`server.maxConnections` or a counter) with the number; S2 Done-when gains a body-drip test (`408` within the deadline) and a deliberate break "requestTimeout 0". |
| H3 | High | **`store: false` is not honoured by the data model.** §6.3 says `store: false` deletes the session when the run ends, but §7 keeps the run row (`answer`, `error_message`, `usage_json`) 30 days, run events (`text.delta` = answer text) 24 h, and the idempotency row's `answer_json` 24 h. OpenAI's `store: false` means the response is not kept for later retrieval; a caller who sets it to avoid storage still has the full answer in the serve store and its backups. Nothing in §15's leak paths covers it. | Plan §6.3 line `store: false` row; §7 tables and retention; §15 "the run store (answers stored; documented)" | For `store: false` runs: no `answer`/delta text persisted beyond the live stream (events kept as sizes only, run row keeps status/usage/cost), the idempotency replay answers `{ id, status }` without content, and a test greps the store for a planted answer marker after such a run. State in §15 what remains (usage, cost, error code). |
| M1 | Medium | **D8 / §2a: "env it lists plus `PATH` only" and "serve always passes an explicit env, so the default list never applies" are false.** The SDK spreads `getDefaultEnvironment()` first; a child also gets `HOME, LOGNAME, SHELL, TERM, USER` (HOME exposes the serve user's dotfiles' paths; the child can read them anyway with the same OS user, which the docs must say). The deliberate break "drop the PATH-only rule" cannot be written against the transport as planned. | `node_modules/@modelcontextprotocol/sdk/dist/esm/client/stdio.js` 1.32.3: `env: { ...getDefaultEnvironment(), ...this._serverParams.env }`; `out/r1-stdio-env.node24.24.0.json`: explicit `{PATH}` → keys `HOME, LOGNAME, PATH, SHELL, TERM, USER`; with those set to `undefined` → `PATH` only; same on 24.12; planted `STEWARD_CONSOLE_KEY` absent in both legs | Correct D8 and §2a's precedent status; S1 passes the default-list keys as `undefined` (or sets `HOME` to the fixed `cwd`) and its test asserts the child's exact key set; keep the break. |
| M2 | Medium | **Rollback text (§17) is not the honest rollback.** It omits the pre-migration dump, does not say the old image refuses to start until the down runs, and lists only "per-key settings and `serve_key_id` attributions" as lost. Usage rows written after the upgrade stay (good), but per-key spend history for the period becomes unattributable and any per-key hard stop in force stops applying after rollback. | §17; butler rule on `DB_NEWER_THAN_CODE`; compat scripts read the latest id (`compat-060.sh:68`) | Rewrite §17 as: stop 0.9.0 → `migrate --down-to 0010` (it takes a dump first) → start the 0.8.1 image; list losses (per-key limits, attributions, per-key stops lapse; project budget unaffected) and the alternative restore from the pre-migration dump (loses all data written since). |
| M3 | Medium | **Per-key budget ignores the phase-9 spend split.** Since 0.8.x the project budget reports `spent` (all spend) and `budgeted` (`usage.budgeted`, what the hard stop can stop). §6.5/§7 define `keyBudget.spentUsd` from `serve_key_id` sums without saying which; OTLP rows never carry a serve key, so the numbers agree today, but the plan should state the rule (alerts on all, hard stop on `budgeted`) and size the index with `INCLUDE (cost_usd, budgeted)`. §2's `usage` column list also omits `budgeted`. | Live 0.8.1 `information_schema.columns` for `usage` includes `budgeted` (`out/L2-db-c081.txt`; also present on 0.7.0); `console/server/src/budget/spend.ts:33,53` | State the split for `keyBudget` (same as the project budget); index `usage_serve_key (project_id, serve_key_id, received_at) INCLUDE (cost_usd, budgeted)` with the EXPLAIN pin; fix §2's column list. |
| M4 | Medium | **`wait` routes have no waiter caps.** §8 caps runs and SSE streams per caller and per process, but `GET /v1/runs/{id}/wait` (≤ 60 s) and `POST … mode: wait` park requests with no per-caller or per-process cap, no "one waiter per (caller, run)" rule, and the shutdown answer is only described for `wait` creates. Pitfalls "Long-polls and waits": caps before any DB work, per tenant then instance. | §6.2, §8, §15a row "Answer parked waits at shutdown" | Add caps (waiters per caller, per process; `429 SERVE_BUSY` + `Retry-After` checked before DB work), register-before-read, and a shutdown test that a parked `GET …/wait` gets `503 SERVE_DRAINING` + `Connection: close`. |
| M5 | Medium | **Run store content is stored unredacted.** Answers, deltas and `error_message` (provider error text can quote the prompt) go into the store and its backups with no pass through the SDK's shared `redactText` (`./console/redact`), while the Console's own content path always redacts first. | `src/console/redact.ts:1-4` ("what every layer that shows or stores captured text runs first"); plan §7, §15 | Run stored text through `redactText` (with the app's function from the entry file's hooks), or state the decision and its precedent; `error_message` stored as code + fixed text only. |
| M6 | Medium | **Unverified precedents still carry recommendations.** OQ1 (recommended option) and D15 rest on LiteLLM per-key budgets/`rpm_limit`/`max_parallel_requests`, which §2a marks "no precedent checked"; D9 (404 not 403), §6.3 `unsupported_parameter` and D5 `${env:NAME}` are also unquoted. I did not fetch them either. | §2a rows 10–13 | Author quotes each from the current source with URL and date, or keeps "no precedent checked" and names a checked substitute (e.g. OpenAI project keys' spend limits) for OQ1 before the owner sees it. |
| L1 | Low | p5's SSE buffer numbers are host-timing results, not bounds: my 24.24 run peaked at 1.48 MB uncapped and never reached the 1 MiB cap in 6 s (no drop); 24.12 peaked 2.14 MB and dropped at 1.05 MB. The cap decision stands; the plan should not quote 1.89 MB as a rate. | `out/p5-slow-clients.node24.24.0.json`, `.node24.12.0.json` | Cite the cap as the guarantee; test the drop with a forced fill, not a timed window. |
| L2 | Low | D17's 10-minute stale-if-error keeps a revoked key working up to ~11 min during a Console outage; sound (RFC 5861) but fixed. | D17 | Make it a config value with 10 min default; docs give the worst-case revocation delay. |
| L3 | Low | Streamable HTTP: MCP SDK 1.32.3 follows **same-origin** redirects by default (`followWithinOrigin`), which still calls the supplied `fetch` (so the guard runs); the plan says "redirects refused" in §12a and "no cross-origin redirects" in §15. | `client/streamableHttp.js:34,103-104` | Pick one rule (same-origin allowed through the guarded `fetch`) and write it in both places; test a same-origin redirect to a private address is refused by the guard. |
| L4 | Low | §20 still lists "retention 7/30 days" though r2 moved events to 24 h. | §7 vs §20 | Update §20. |
| L5 | Low | OpenAI-adapter error bodies: §15 says problem `detail` never echoes input, but the adapter's `error.message` and the run object's `error.message` can carry provider text. | §6.3 errors row, §6.2 run object | Same rule for adapter `message` and run `error.message` (fixed text per code); planted-marker test. |
| L6 | Low | Evidence folder holds an empty `pgsock/` directory outside the manifest. | `research/20261226-steward-serve-premises/pgsock/` (0 B) | Remove it before committing the evidence. |

## Best, or only simpler?

| Item | Plan's choice | Judgement | Note |
|---|---|---|---|
| OQ1 per-key budgets + limits | (a) full | **Best** | Matches F1's promise; LiteLLM quote still missing (M6). Not bloat: one shared project budget lets one caller starve others. |
| OQ2 restart behaviour | (a) durable store, `interrupted`, opt-in auto-resume | **Best** | Temporal quote verified by the author; (b) repeats side effects. |
| OQ3 npm publish | owner question | Correctly an owner question | Distribution change, not engineering. |
| D7 pin tool list at startup | pin | **Best** | Invariant Labs quote verified. |
| D8 stdio env | explicit env | Best in intent, **wrong as written** | M1. |
| D11 Idempotency-Key | Stripe/IETF semantics | **Best** | |
| D13 own run store (SQLite + PG) vs porting the durable engine | own store | **Best for scope** | Porting F7 serves no stated requirement; memory-only loses runs. |
| D16 hard stop at admission AND in-run | both | **Best** | Admission-only would overspend. |
| D17 stale-if-error 10 min | bounded stale | **Best** (L2: make configurable) | |
| D22 HTTP hardening | partial | **Only simpler than needed** | H2: body deadline and a connection cap missing. |
| §7 retention 24 h events / 30 d runs | measured | Best | But `store: false` must override it (H3). |
| `fastify` to SDK runtime deps | move | Acceptable | The SDK already pulls the MCP SDK's HTTP stack; a hand `node:http` server is the riskier option. |
| OpenAI adapter refusing caller `tools`/`instructions` by name | refuse unless opted in | **Best** | Silent ignore would be the cheap, wrong option. |
| S0 sketch round | caller column, filter, run line, per-key spend, limits editor | **Correctly scoped** | Sketch A's `reach.js` draws scope/secret/revoked and the project "Spent this month" card only; no caller or per-key elements. |
| Over-engineering check | — | None found that serves no requirement | `resumeOnRestart` and `?after=` are small and tied to D10/OQ2. |

## Replayed probes

| Probe | 24.24.0 | 24.12.0 | Matches the plan? |
|---|---|---|---|
| p1 MCP client (stdio, HTTP, timeout `-32001`, abort, unknown tool, naming) | all fields equal to the author's (timings aside) | same | yes |
| p3 official `openai` 7.82.1 against stub | 7 result groups equal | same | yes |
| p5 Fastify defaults, header drip, SSE buffer | defaults equal; drip open at 12.1 s / `408` at 3.0 s with 500 ms check; SSE no-cap peak 1.48 MB, 1 MiB cap not reached | defaults equal; 12.0 s / 3.0 s; peak 2.14 MB, cap dropped at 1.05 MB | yes, except L1 |
| L1 authorize on running 0.7.0 and 0.8.1 | `200 active` `private, max-age=60`; unknown and ingest key `max-age=5`; 400/413/415/401/403 with no `Cache-Control` | — | yes |
| L2 `caller` on `/v1/events` | `200`; `spans.attrs.caller.keyId` on run and model spans; one `usage` row, no key column | — | yes |
| L3 `keyBudget`/`limits` | absent on both | — | yes |
| Key leak in Console log during L1/L2 | 0 secret-shaped strings in either server log | — | — |
| r1 (new) stdio child env | `HOME LOGNAME PATH SHELL TERM USER` with explicit `{PATH}` | same | **no** (M1) |
| r2 (new) body drip under D22 | open at 20 s; 408 at 12.0 s with top-level `requestTimeout` | same | **gap** (H2) |
| MCP SDK version / `fetch` option | lockfile install 1.32.3; `fetch?: FetchLike` at `client/streamableHttp.d.ts:81` | — | yes |

## Not checked

- p2 (schema from source) and p6 (10× store seed): not replayed; L2 covers p2's claim on running servers. p6's bytes/row and purge timings stand on the author's numbers only.
- A 50-way idempotency race on either store (the plan defers it to an S2 test).
- Precedent quotes for LiteLLM, GitHub 404, OpenAI `unsupported_parameter` / 30-day storage, VS Code `${env:}` (M6).
- The address guard's move to an SDK subpath (erasable, loop-free import walk) and a consumer plain-strict `tsc` over the planned files: no code exists yet; S1 must run the butler `--ignoreConfig --strict` check and keep `bin/steward.ts` thin.
- Proxy-env bypass (`NODE_USE_ENV_PROXY`) for the planned custom `fetch`, and the Python `openai` client.
- Whether serve's runs distort Console lists or cost rollups: they are real agent runs of the project and are meant to appear; no separate traffic class is introduced, so I found nothing to separate.

## Diff check (r3)

- Plan checked: **Draft r3 — ready for diff check** (809 lines; "Fix pass (r3)" and the r3 history row). Same ground truth (`main` @ `4d8608c`). The author's `MANIFEST.sha256` verifies (35 files, all OK); the empty `pgsock/` is gone.
- Replays and new probes in `research/20261226-steward-serve-review/` (manifest refreshed, 39 files): p7 and p7b replayed on Node 24.24.0 and 24.12.0; **r1b** (r1 against a fresh `--frozen-lockfile` install of `main`, MCP SDK **1.32.3**), **r3** (socket idle timeout vs a long-poll), **r4** (MCP redirects through a supplied `fetch`). No Postgres was needed.

### Replays

| Probe | 24.24.0 | 24.12.0 | Matches r3? |
|---|---|---|---|
| p7 request deadline, SSE, connection cap | planned config accepted; `requestTimeout` under `http:` reads back 0; body drip `408` at 3,011 ms; 6 s SSE answer 200 with 12/12 events; `maxConnections` 8 → 4 of 12 dropped, later request 200 | same (3,014 ms; 6,035 ms) | yes |
| p7b timeout order | both under `http:` with headers > request → `ERR_OUT_OF_RANGE`; top-level request 5 s below headers 10 s → **accepted** | same | yes (serve's own check is needed, as D22 says) |
| r1b stdio env, fresh 1.32.3 | `stdio.js:67-70` spreads `getDefaultEnvironment()` first; explicit `{PATH}` → `HOME LOGNAME PATH SHELL TERM USER`; with those `undefined` → `PATH` only; planted Console key absent | same | yes (D8's fix is right) |
| r4 redirects, fresh 1.32.3 | same-origin 307 → second call through the supplied `fetch` (`POST /private-hop redirect=manual`); cross-origin 307 (`127.0.0.1` → `localhost`) not followed, error `Redirect to http://localhost:<port>/x not followed (redirectPolicy: 'same-origin')`; `shared/transport.js:39` `MAX_REDIRECTS = 5` | same | yes (§12a's rule holds) |
| r3 idle timeout vs long-poll | `connectionTimeout` 2 s: a 1.5 s silent hold → 200; a 3 s silent hold → **`ECONNRESET` at 2,004 ms** | same (2,003 ms) | **no** (N1) |

### Per-finding status

| Id | Status | Note / remaining fix |
|---|---|---|
| H1 | **closed** | Header, §4, §12d, §17 rebased on 0.8.1 → 0.9.0; `compat-081.sh` sequence matches the review. The "compat-050/060 need no edit" claim holds by reading: both derive `LATEST` and `REVERTED` from the image (`compat-060.sh:70-75,118`); S4's local run is the proof. Remaining `0.7.0` mentions are history or the "older Console" range, as the disposition table says. No `compat-070` or `0.8.0`-as-target left. |
| H2 | **closed** | D22 top-level `requestTimeout`, own order check, `maxConnections`, per-address count; p7/p7b reproduce; tests and breaks in S2. (A separate timeout gap remains: N1.) |
| H3 | **partly** | The design table is right in direction, but four leak or logic gaps remain (N2). |
| M1 | **closed** | Proven on a fresh install (r1b). |
| M2 | **closed** | §17 now gives the down → 0.8.1 path, the refusal, the losses and the dump alternative. |
| M3 | **closed** | §2, §6.5 (`spentUsd` = budgeted, `allSpentUsd`), index `INCLUDE (cost_usd, budgeted)` + EXPLAIN pin and break. |
| M4 | **closed** | Caps, register-before-read, one per (caller, run), shutdown answer, tests and breaks. |
| M5 | **closed** | `redactText` on stored answer, deltas and tool I/O; `error_message` dropped; transcript decision stated. |
| M6 | **closed, with a correction (N4)** | LiteLLM, VS Code and OpenAI `store` are now quoted. `unsupported_parameter` does have a precedent, and it is OpenAI itself. |
| L1 | closed | Cap is the guarantee; forced-fill test. |
| L2 | closed | `STEWARD_SERVE_STALE_IF_ERROR_S` 600 (0–3,600) + tests. |
| L3 | closed | One rule in §12a/§15; r4 proves each hop goes through the supplied `fetch`. |
| L4 | closed | §20 says 24 h / 30 d / 24 h; "7 days" appears only in history (§8's "r1's 7-day", self-review). |
| L5 | closed | Fixed text per code in §6.2, §6.3, §15; planted-marker test. |
| L6 | closed | `pgsock/` no longer in the evidence copy. |

### New findings

| Id | Sev | Finding | Evidence | Required fix |
|---|---|---|---|---|
| N1 | **High** | **Long answers on non-stream routes are cut.** D22 keeps "a 30 s handler deadline on non-stream routes" and `connectionTimeout` (socket idle) 60 s. The non-stream routes include `POST …/runs` `mode: 'wait'`, `GET /v1/runs/{id}/wait` (holds ≤ 60 s) and the adapter's `POST /v1/responses` without `stream`. That last one is the official client's default `responses.create()` call, and it holds until the agent finishes (the §6.1 example has `wallMs: 600_000`). So an agent run over 30 s is cut by the handler deadline, and a 60 s wait races the idle reset. `waitMs` also has no stated maximum. §6.2's "wait holds ≤ 60 s" and D22's 30 s deadline contradict each other. | r3: socket idle 2 s, a silent 3 s hold → `ECONNRESET` at 2,004 / 2,003 ms; a 1.5 s hold → 200 (`out/r3-idle-vs-wait.node24.*.json`); plan §5 D22, §6.2 `wait` rows, §6.3 (no hold time for non-stream), §6.1 `wallMs: 600_000` | Name the hold rule per route: `wait` creates and `GET …/wait` clamp `waitMs`/`timeoutMs` to ≤ 55 s and answer `202 { run }` at the clamp. The non-stream adapter call holds up to the agent's wall, or answers `202`-style `status: 'in_progress'` (OpenAI's `background` shape) past a stated limit; pick one and cite it. Exempt these routes from the 30 s handler deadline and set the socket idle timeout for a parked request above its hold (`request.raw.setTimeout(hold + 10 s)`) or keep `connectionTimeout` > the longest hold. S2 test: a 70 s mock run via `responses.create()` (scaled) and a 60 s `GET …/wait` both answer 200. Breaks: apply the 30 s deadline to `wait`; leave `connectionTimeout` below the hold. |
| N2 | Medium | **Four gaps remain in the unstored-run design.** (a) **Approvals:** an approvals-gated tool in an unstored run posts its (redacted) args to the Console approvals store (`src/console/approvals.ts:5, 203-207`). The §7 table and §15 do not list this, yet both say "only usage, cost, error code, timings, agent and caller anywhere". (b) **"The exporter's per-run content switch"** does not exist: `ContentOptions` has only `redact`, `holdBytes`, `maxContentBytes` (`src/console/content.ts:25-32`), and S1's file list (§12a) does not add one, so the "no Console content POST" test has no API to pass. (c) **Native API:** `store: false` with `mode: 'background'`, and a `wait` that falls back to `202`, leave a run whose answer can never be fetched. Only the adapter refuses `background`. (d) **Restart:** the row keeps only `input_bytes` and the session is `:memory:`, so a `queued` unstored run cannot "start again" and an `interrupted` one cannot `resume` (§12b restart text applies to all runs). Also, `metadata` is "stored on the run" (§6.3) with no unstored rule. | Files and lines cited; plan §7 table, §6.2 `store`, §12a file list, §12b restart, §15 line ~609 | (a) Either deny approval-gated tools in unstored runs (`400` at create when the agent has approval tools, or deny at call), or list "approval args (redacted) in the Console approvals store" in §7/§15. Recommend listing it, since approvals are a safety control and refusing them makes `store: false` unusable for those agents. (b) Add `ContentOptions.skip?(ctx)` (or a per-run flag on `HookCtx`) to S1's scope, with a test and a break. (c) The native API refuses `store: false` with `background` (`400`) and a `wait` past its clamp answers `200` with the current state and no later fetch (documented), or refuses `waitMs` < wall. (d) On restart, unstored `queued`/`running` runs become `failed` `SERVE_RESTARTED` (not resumable); `resumeOnRestart` skips them; a test. `metadata` is not stored for unstored runs. |
| N3 | Medium | **The per-address connection count behind a proxy is safe by default but brittle.** The default (no `STEWARD_SERVE_TRUST_PROXY`) counts per socket peer. That fails closed (good), but behind an undeclared reverse proxy the whole service gets 64 connections, below its own 256-SSE cap, and the symptom is silently closed sockets. When the variable is set, the count is switched off for **all** peers, and its format (boolean, hop count, CIDR) is unspecified. Fastify's `trustProxy` takes addresses/CIDRs, and `true` trusts any `X-Forwarded-For`. | Plan D22, §8, §9 (only the name); no format or log rule | `STEWARD_SERVE_TRUST_PROXY` takes a list of proxy addresses/CIDRs (passed to Fastify's `trustProxy`; `true` refused or warned). The per-address count is skipped only for sockets from those addresses and still applies to every other peer. The startup line prints the per-address cap. The first close by the per-address cap logs a rate-limited warning naming the peer and the variable. Image docs show the proxy setting. Test: a listed proxy address passes 65 sockets; an unlisted one is cut at 64. |
| N4 | Low | **`unsupported_parameter` has a precedent, and it is OpenAI's own.** The API answers `400 { error: { message: "Unsupported parameter: 'temperature' is not supported with this model.", type: 'invalid_request_error', param: 'temperature', code: 'unsupported_parameter' } }` for parameters a model does not take (o-series reasoning models). An explicit 400 with that exact code and `param` is the best choice: the official clients already surface it, and silently ignoring `instructions`/`tools`/`temperature` would change behaviour without telling the caller. | Search results quoting the error body: OpenAI community forum threads (o3-mini `temperature`, o1-mini `stop`) and public GitHub issues (`MaartenGr/BERTopic#2423`, `Azure/azure-sdk-for-net#46545`); secondary sources, not the API reference page | §2a: replace "no precedent checked" with this quote, marked as secondary, plus a fixture copied from one issue; use `type: 'invalid_request_error'` and a message of the same form. |

### Regression grep (superseded wording)

- `0.8.0`: only in the header's tag list and the disposition table. `compat-070`: only in the disposition table. `7 days` / `7/30`: only in history (§8's "r1's 7-day event retention", self-review). `redirects refused`: none. `1.32.2`: only in the version-correction history. `PATH only` style wording: D8 now says "exactly the keys the config lists plus `PATH`", with the mechanism.
- Cross-section checks: §8 caps = D22 = §9 env defaults = §20 confirmables (1,024 / 64 / 30 s / 10 s / waiters 8 / 512). §17 = §12d compat sequence. §15 unstored list ≠ actual leak set (N2a). D22's 30 s handler deadline ≠ §6.2 60 s wait / §6.3 non-stream hold (N1).

### Not checked in this pass

- The 50-way idempotency race and p6 (unchanged from r2).
- An end-to-end planted-marker run (no code yet).
- Whether the official `openai` client's own default timeout (10 min) or retry on `ECONNRESET` would re-send a non-stream `responses.create()` (it retries connection errors by default). If so, N1 also creates **duplicate runs** without an `Idempotency-Key`; S3 should check this.

### Verdict (r3): **not ready — 1 High (N1), then a diff check.** N1 is a contained fix to D22, §6.2 and §6.3 plus two S2 tests. After that, and with N2–N4 written in, the plan is ready for owner approval.

## Diff check (r4)

- Plan checked: **Draft r4 — ready for diff check** (908 lines; "Fix pass (r4)", new §6.2a). The author's `MANIFEST.sha256` verifies (42 files, all OK).
- Replays and new probes in `research/20261226-steward-serve-review/` (manifest refreshed, 54 files):
  - p8 (`full`, real 55 s / 65 s legs) and p9 replayed on Node 24.24.0 and 24.12.0.
  - **r5**: the official Python client, `openai` 3.76.1 with pydantic 2.14.4, installed into a throwaway venv and then removed.
  - **r6**: `@fastify/proxy-addr` list parsing.
  - **r7**: `net.BlockList` with IPv4-mapped peers.

### Replays

| Probe | 24.24.0 | 24.12.0 | Matches r4? |
|---|---|---|---|
| p8 long holds + client | scaled 5 s hold under 2 s idle → `UND_ERR_SOCKET` at 2,018 ms, raised → 200 at 5,008 ms; **55 s `wait` → 200 (55,023 ms)**; **65 s adapter hold, raised → 200 (65,007 ms)**; client `maxRetries` 2, `timeout` 600,000; reset → retried with the same body (`x-stainless-retry-count` 0, 1), no `Idempotency-Key` unless set in headers, header repeated on retry; client timeout < hold → 3 requests | same (field-for-field after masking timings) | yes |
| p9 trust list | listed `127.0.0.1/32` → 0 of 7 closed, `request.ip` from XFF; unlisted / empty → 3 of 7 closed at cap 4, one warning, `request.ip` = peer | same | yes |
| r5 Python client, unknown reason | `responses.create()` returns a `Response` with `reason: 'max_hold'`, `output_text` works; **`Response.model_validate` rejects it** (`literal_error` at `incomplete_details.reason`); `reason: null` plus an extra `steward: { stopReason: 'max_hold' }` validates and keeps the extra; `reasoning_deadline_exceeded` validates | n/a (Python 3.10) | new evidence (N5) |
| r6 proxy-addr parsing | mapped peer `::ffff:10.0.0.1` matches `10.0.0.0/8` (good); `0.0.0.0/0`, `::/0`, `/33`, hostnames and `''` throw; **`0.0.0.0/1,128.0.0.0/1` and `::ffff:0:0/96` trust every IPv4 peer**; presets `uniquelocal`/`loopback` accepted; `10.0.0.1/8` silently means `/8`; `fe80::1%eth0` accepted but never matches | same | new (N7) |
| r7 BlockList | IPv4 rules match mapped IPv6 peers (`::ffff:10.0.0.1`, `::ffff:a00:1`); a dual-stack listener reports `::ffff:127.0.0.1` / `IPv6` and it matches; `addSubnet('10.0.0.1', 8)` silently widens to `/8` | same | yes for mapped peers; host-bits gap shared with r6 |

The installed type unions in both official clients (`openai` 7.82.1 `responses.d.ts:1515`, Python 3.76.1 `types/responses/response.py:68-69`) list five reasons: `max_output_tokens`, `max_messages`, `content_filter`, `steered`, `reasoning_deadline_exceeded`. None of them is `max_hold`.

### Per-finding status

| Id | Status | Note |
|---|---|---|
| N1 | **closed** | §6.2a gives every holding route a maximum, an "at the maximum" answer and a socket rule. D22 exempts holding routes from the 30 s deadline. `waitMs`/`timeoutMs` are clamped to 55 s. p8 proves 55 s and 65 s on both Nodes. S2 tests and breaks were added. The regression grep finds no leftover "holds ≤ 60 s" or unconditional "30 s handler deadline". |
| N2 | **closed** | (a) Approval args are kept and listed in §7, §15 and §20. That is acceptable: OpenAI's own `store: false` does not stop safety-related retention either, and refusing approvals would make `store: false` unusable for gated agents. (b) `ContentOptions.skip(ctx)` is in S1's files with a test and breaks. (c) Native `store: false` + `background` → 400, and an unstored `wait` never answers 202. (d) Restart → `failed` `SERVE_RESTARTED`, `resume` → 409, and `resumeOnRestart` skips these runs. `metadata` is not stored. |
| N3 | **closed**, with residual parser edges (N7) | Address/CIDR list, `true`/`*`/`/0`/hop counts refused, the per-address cap skipped only for listed peers, a warning, the startup line; p9 reproduces. |
| N4 | **closed** | §2a cites OpenAI's own `unsupported_parameter` body, labelled secondary, and a fixture is planned. |

### Attacks on the r4 choices

- **(a) `incomplete` + `reason: 'max_hold'` works but is not the best option (N5, Low).** Both official clients tolerate the value at runtime: the Node client does no validation, and the Python client builds models leniently (r5). But a consumer that validates strictly (pydantic `model_validate`, typed caches, an exhaustive TS `switch`) fails on it. The rest of the design is right: `incomplete` with the output so far, matching the `max_output_tokens` pattern ("stopped at a limit, here is what exists"). `reasoning_deadline_exceeded` is the nearest existing value, but it would misstate the cause, so it is not recommended. The best shape is one that stays inside the enum and still carries the cause: `incomplete_details: { reason: null }` plus a vendor field such as `steward: { stopReason: 'max_hold' }`. r5 shows strict validation accepts it and keeps the extra.
- **(b) A keyless dropped hold cancels its run, and the retry starts a second paid run. This is acceptable and documented, but one trap is unnamed (N6, Low).** It matches the mainstream case: OpenAI bills a dropped non-stream request and its client retries. With a key, there is one run. The unnamed trap is a reverse proxy left at **nginx's default `proxy_read_timeout` of 60 s**. It answers `504` to a long non-stream call. The client retries `>=500` twice, so the caller gets **three paid runs, each cut at ~60 s, and no answer**. "Docs give the number" does not name this default, and serve gives no signal.
- **(c) Dropping `409 IDEMPOTENCY_IN_PROGRESS`: the right call for this client population, but the deviation is unstated (N8, Low).** The official client retries 409 within seconds, so a 409 only burns retries while the run finishes unseen; attaching is better. But both precedents D11 cites prescribe 409: the IETF draft says "If the request is retried, while the original request is still being processed, the resource SHOULD reply with an HTTP 409" (`out/precedents/EXCERPTS.md`, IETF draft-07 row, lines 341–343), and Stripe does the same. The plan must say it departs from them and why. It must also settle one interaction: M4's "a new waiter of the same (caller, run) answers the older one at once" would, for an attaching create whose first connection is **still alive** (a parallel duplicate, not a retry), cut the original adapter hold with a half-state answer.
- **(d) Approval args for unstored runs:** acceptable, as N2 above.
- **(e) Trust-list parsing (N7, Low).** IPv4-mapped peers are handled correctly by both matchers (r6, r7). Remaining edges:
  - Whole-IPv4 spellings that slip past the planned refusals: `0.0.0.0/1,128.0.0.0/1` and `::ffff:0:0/96`.
  - Presets (`uniquelocal`, `loopback`, `linklocal`) are accepted by Fastify's matcher although §9 says "addresses or CIDRs".
  - Host bits set silently widen in both matchers.
  - Zone ids never match.
  - Two different matchers (proxy-addr for `trustProxy`, `BlockList` for the count) could drift apart.

### New findings

| Id | Sev | Finding | Evidence | Required fix |
|---|---|---|---|---|
| N5 | Low | `incomplete_details.reason: 'max_hold'` is outside the five-value enum in both official clients. It is tolerated at runtime but rejected by strict validation. | r5 (`out/r5-py-incomplete-reason.json`); type unions cited above | Answer `incomplete_details: { reason: null }` plus `steward: { stopReason: 'max_hold' }` (or keep `max_hold` and record the deviation and r5's result in §6.2a). S3 test: the Python and Node clients parse it, and `Response.model_validate` accepts it. |
| N6 | Low | A keyless long non-stream call behind a proxy left at its 60 s default becomes three cut, paid runs with no answer. | p8 (`>=500` and resets retried, same body); openai-node README retry list (`out/precedents/EXCERPTS.md` row 9) | Docs name nginx's default `proxy_read_timeout 60s` (and the 600 s needed). Serve logs a rate-limited warning when a keyless holding create is cut and a same-caller create with `x-stainless-retry-count` ≥ 1 follows. The startup line repeats the proxy requirement when `STEWARD_SERVE_TRUST_PROXY` is set. |
| N7 | Low | Gaps in the trust-list parser (as listed in (e)). | r6, r7 | One serve parser feeds both matchers. It accepts plain IPs and CIDRs only and refuses presets, zone ids, host bits set, and prefixes shorter than a stated minimum (e.g. `/8` IPv4, with mapped `::ffff:x/96+n` converted to IPv4 first; `/32` IPv6). A table test checks that proxy-addr and `BlockList` agree on every entry and peer, including mapped peers. |
| N8 | Low | Dropping the in-flight `409` departs from D11's cited precedents without saying so, and the M4 waiter rule can cut a live original when a parallel duplicate attaches. | `out/precedents/EXCERPTS.md`, IETF draft-07 row, lines 341–343; plan D11, §6.2 `GET …/wait` row, §8 waiters | D11 states the departure (IETF SHOULD 409, Stripe 409) and the client-retry reason. For creates, an attaching replay takes over only a **disconnected** holder; a live duplicate holds alongside it (counted toward the waiter cap). Add a test. |

### Regression grep and cross-sections

- No superseded wording remains outside history: "holds ≤ 60 s", the unconditional "30 s handler deadline", `IDEMPOTENCY_IN_PROGRESS` (only in §13d's "dropped" note and D11's history), `true` as a proxy value, `0.8.0`, `compat-070`, "7 days".
- The holding rules agree across D11, D22, §6.2, §6.2a, §8 (waiters and holds), §9 (`STEWARD_SERVE_HOLD_MAX_S` 540; 60–3,600), §13d (`max_hold`), §20 and the S2 done-when and break lists.
- The unstored-run rules agree across §6.2, §6.3, §7, §12b, §15 and §20.

### Not checked

- Whether other OpenAI-compatible clients (e.g. the .NET or Go SDKs, LangChain's wrappers) tolerate `max_hold`; only the two official clients were tested.
- Real nginx or other proxy behaviour (no proxy was run); N6 rests on nginx's documented default and on p8's retry results.
- The 50-way idempotency race and p6, unchanged from earlier passes.

### Fix pass r5, checked by the orchestrator (no third reviewer round)

N5–N8 (all Low) were fixed in the plan's r5 and checked line by line against the plan by the orchestrator, not by a
third review: N5 at the adapter hold row, its test, its break entry and §13d (`reason: 'max_hold'` now appears only as
evidence and as a break); N6 in §6.2a with the nginx default named and the storm warning tested; N7 in §9 with p10's
23-case parser table and the matcher-agreement test; N8 in the D11 row (departure from the IETF draft and Stripe stated
with its reason) and the `GET …/wait` row. One inconsistency found and fixed: done-when 4 called the Python client
check "a documented live check" while §12b runs it in CI; done-when 4 now says CI, and §16 lists the pinned Python
`openai` package as a CI-only dependency.

### Approval edit (review-pass note)

After the r5 check above, the plan changed only to record the owner's approval: its Status line and an "Approved by
the owner" paragraph at the end of §20. No contract, stage or test changed; the verdict below stands.

### Verdict (r4): **ready for owner approval.** No High or Medium findings remain. Open, all Low: N5 (non-standard `incomplete` reason), N6 (keyless retries behind a default-timeout proxy), N7 (trust-list parser edges), N8 (unstated 409 departure and the parallel-duplicate attach rule). Each is a wording or test addition the author can fold in before S2/S3 start; none changes the stage order or a contract another stage depends on.

## Code review — S2 (`wt/serve-s2`; independent reviewer, two rounds)

An independent reviewer (a separate agent; it wrote only in its own scratch) ran the built server, not the tests: every
probe starts the real `steward serve` bin on a random loopback port with its own store, a provider driven by its input,
and (where needed) a fake Console over HTTP. Round 1 read the stage at 0dfd440; round 2 a detached copy of the same code
(Console capture, SIGTERM during approvals and MCP calls, `kill -9` with queued rows, auth cache edges, params and
per-agent model, the Postgres store and its purge at volume). Every finding was reproduced by a probe.

| id | sev | finding | fix (test red on the probe's scenario first; one break or more each) | commit |
|---|---|---|---|---|
| H1 | High | resuming an interrupted run after a newer run in the same session marked it `succeeded` with the answer to another question: resume took the session's last user message as its input, and after a restart an interrupted run no longer held its session | the run row stores its input message id (schema 4, add-only) and resume reads exactly that; an interrupted run keeps its session busy (`409 RUN_ACTIVE`) until resumed or cancelled | f811816 |
| H2 | High | a stored answer over 73,728 units was cut to 69,632 without a flag, the `wait` answer included, while the session message and stream carried the whole text | stored texts redacted whole (no window); answer, `wait`, `GET`, stored deltas joined and session message agree (tests at 73,729 and 1,000,000 units with keys across every window edge) | 235d680 |
| M1 | Medium | an `interrupted` run could not be cancelled (`409 RUN_FINISHED`), contrary to B-5 | cancel ends a non-live `interrupted`/`queued` run `cancelled` by compare-and-set and frees its session | 32cd71d |
| M2 | Medium | the 1 MiB SSE cap also cut fast readers: an ended run with more than ~1 MiB of events could never be re-joined (the replay wrote 500 rows without backpressure) | the replay awaits the reader; the cap cuts only a reader stalled 2 s past it, or at 16 × the cap | 87f1bde |
| L1 | Low | 400/408/431 raised by Node's parser answered Fastify's default body, not problem JSON | a client-error handler answers fixed problem JSON (`BAD_REQUEST`, `REQUEST_TIMEOUT`, `HEADERS_TOO_LARGE`) with `Connection: close`, never echoing request bytes | dce02dd |
| L2 | Low | after `kill -9` a restart was refused for up to 60 s with a message naming neither holder nor expiry | a lease whose `host:pid` is this host and a dead pid is taken over at once; the refusal names holder and expiry | 4c82a35 |
| L3 | Low | attached idempotent replays held run slots: four filled the caller's cap, and (round 2, Postgres) mismatching bodies under the same key got `429` instead of `422` | an attach releases its run slot at once (the waiter cap still bounds the connection; the rate token stays spent) | b7494e9 |
| L4 | Low | the stale-if-error edge was exclusive while the fresh edge was inclusive (503 one millisecond early) | `<=`, edge test at exactly TTL + stale | aaac1f2 |
| L5 | Low | `GET /v1/agents` never showed a Console agent's version, even while a newer one was refused | built per request: `version` runs use now, `fallback: true`, `refusedVersion` | fcd8deb |
| L6 | Low | (diff check) a key split across two stored delta rows stayed whole when the process died before the run's end: only the end-of-run whole-text pass caught it, and an interrupted run's events live until the 30-day purge | restart recovery re-redacts, before listen, the stored deltas of every run left without an end (test: split key, a kill, recovery, re-join) | 0b13a39 |
| L7 | Low | (diff check) the SQLite boot and hourly purges ran synchronously, the boot one before listen: 2.9 s startup at 100,000 runs / 600,000 events | both stores yield between batches; the purge starts after listen and never overlaps itself (test: `/healthz` answers during a gated purge) | aee82d4 |
| S3-L7 | Low | (found by the S3 diff check, probe `dd-busy`) two processes opening one fresh SQLite store at once: the loser usually crashed `INTERNAL: SqliteError (SQLITE_BUSY)` instead of `SERVE_STORE_LEASED` | schema and lease in one `BEGIN IMMEDIATE` transaction with the busy timeout set first; a busy WAL switch or a store busy past the timeout refused `SERVE_STORE_LEASED`; two real processes released together, 40 times (fresh and existing store) | 40e77148 |
| — | — | (diff check, not driven over HTTP) a create racing the idle-TTL delete answered `409` for a session about to be gone | the create waits for the delete, then gets the session (kept) or `404`; never a run in a deleted session (unit test with a gated `deleteSession`) | 2d52153 |

Round-2 plan notes, acted on as review-driven additions: retention was "all configurable" with no setting (dead claim):
`STEWARD_SERVE_RETENTION_RUNS_DAYS` / `_EVENTS_HOURS` / `_IDEMPOTENCY_HOURS`, plus a purge at boot, because a process
restarted more often than hourly never purged (84cbc78); session transcripts had no retention: an optional idle TTL,
`STEWARD_SERVE_SESSION_TTL_DAYS`, off by default, deleting through the sessions index and the new optional
`Storage.deleteSession`, never a session with an open or interrupted run (b05e4b6).

Accepted as is by the reviewer (probed, per the plan): Console content capture with a positive control, SIGTERM during
an approval wait and during an MCP call, `queued` rows after `kill -9`, the auth cache edges other than L4, params and
per-agent model, the Postgres store and its purge at volume.

Diff check (third pass, on 22f81f9): all nine closed, each replayed by its probe; the two additions probed through real
servers (SQLite and Postgres). Two new Low findings (L6, L7) and the unit test for the race the probes could not drive
were fixed as above.

Verdict: all eleven findings fixed with tests and breaks (see the S2 Implementation record); no open finding. The full SDK suite result is in the S2 record's Verification.

## Code review — S3 (`wt/serve-s3`; independent reviewer, two rounds)

The same independent reviewer ran the built server through the official clients (`openai` 7.82.1 for JS and 3.76.1 for
Python, in its own venv): every probe starts the real `steward serve` on a random loopback port. Round 1 covered the
adapter, cancel, caller params, refusals and the JSON config. Round 2 used a fake OpenAI-compatible SSE endpoint whose
model calls MCP tools, a minimal HTTP MCP server, a fake Console alias, and Postgres on the reviewer's own cluster. It
covered images, idempotency across a restart, routes serve doesn't offer, conversation metadata, forking and
`starting_after` resume. Every finding was reproduced by a probe; each fix has a test that failed on the probe's
scenario first, and one or more deliberate breaks.

| id | sev | finding | fix | breaks | commit |
|---|---|---|---|---|---|
| M1 | Medium | a cancelled response (background, plain stream, background stream) and a cancelled native run threw away the text produced so far | a cancel keeps the stored text so far as the answer, redacted whole, like the hold cut: the cancel answer, `GET`, the stream's terminal `response.incomplete`, `GET /v1/runs/{id}` and the joined rows agree; an interrupted run cancelled later keeps its stored rows' text. Fixtures `response-cancel-partial`, `response-stream-cancelled`, Python-validated | 4/4 | 5a715a9f |
| M2 | Medium | out-of-range caller `temperature` / `top_p` / `max_output_tokens` reached the model as nothing, answered 200, and were logged as the agent's fault | 400 with OpenAI's range codes (`decimal_above_max_value`, …) and wording, by OpenAI's documented ranges (temperature 0–2, top_p 0–1, max_output_tokens ≥ 16) and the provider's when narrower, per run; nothing logged against the agent | 5/5 | a8bdfa97 |
| M3 | Medium | unknown `text.*` keys were ignored, including OpenAI's real `text.verbosity` | `text.verbosity` refused `unsupported_parameter`; any other key `unknown_parameter`, `param` `text.<key>` | 3/3 | 86cb4694 |
| — | check | (error code) serve answered an unknown field `unsupported_parameter`; OpenAI likely uses `unknown_parameter` | confirmed from public error bodies (see the S3 record); unknown fields answer `unknown_parameter` with OpenAI's message, known-but-unsupported ones keep `unsupported_parameter`; fixture `error-unknown-parameter` | 3/3 | c2ffa558 |
| L1 | Low | the Response did not echo the params and instructions that reached the model | the run records what reached the model (schema 9, `applied_json`), and every Response (create, stream, `GET`) echoes it | 5/5 | 62032a97 |
| L2 | Low | a config value filled from `${env:…}` could be printed in an error | every value filled from the environment is replaced by its template in every error, log and startup line printed while serving that file | 5/5 | 698ef25d |
| L3 | Low | cancel with `Content-Type: application/json` and an empty body answered 400 | an empty JSON body is no body in the shared parser; malformed JSON and prototype poisoning are still refused | 2/2 | 8aff5cbe |
| L4 | Low | `__proto__`, `constructor` and `prototype` keys in the JSON config were silently dropped | refused anywhere (objects and arrays) with `SERVE_CONFIG_INVALID` naming the path, before any spread | 3/3 | 823e1fa5 |
| M4 | Medium | (round 2) image capability was a dead control: an `image: false` or unset model received the picture and answered 200 (the router falls back to the full chain when no member reads images) | the run manager refuses pictures unless the run's model reads them (`ModelRouter.readsImages`, or the provider's `image`): 400 `image_input_unsupported`, `param` naming the picture; checked per run, so a Console version that switches the model takes effect; the startup line `images:` shows each agent. Also fixed: a reader in cooldown was dropped and the picture went to a healthy blind member | 7/7 | 4bc0d2b9 |
| M5 | Medium | (round 2) a keyed replay of a `store: false` request after a restart answered 200 `completed` with `output: []` (native: an ended run with no answer) | the replay answers 409 `idempotency_answer_unavailable` (native `RUN_ANSWER_UNAVAILABLE`), with fixed text telling the caller to retry without the key; a replay cut at the hold maximum replays its partial text (stored: always; unstored: while held, then 409) | 3/3 | 20bad015 |
| M6 | Medium | (round 2) `DELETE /v1/conversations/{id}`, `DELETE /v1/responses/{id}` and item routes answered a misleading 404 `not_found` | both deletes implemented in OpenAI's shapes (`conversation.deleted` via `Storage.deleteSession`; `response.deleted` removes the run, its events and keys, and keeps the conversation items); 409 while a run is active or interrupted. Items can be created and read one at a time; an item delete is 405 with `Allow: GET`, and other OpenAI routes answer 501 `unsupported_endpoint`. A wrong method answers 405 with `Allow`. Fixtures recorded and Python-validated | 8/9 + fixtures | 6441c59a, 31ac3638 |
| L5 | Low | (round 2) `input_image.detail` was accepted and dropped | `auto` accepted everywhere; `low`/`high` sent as `image_url.detail` to an OpenAI-compatible model, refused `unsupported_parameter` naming the field elsewhere (per run); `original` refused; other values `invalid_request` | 7/7 | 0fc2adde |
| L6 | Low | (round 2) picture refusals answered "tools run on the server" | own codes and fixed messages with the exact `param`: `image_format_unsupported`, `invalid_image_data`, `image_url_unsupported`, `too_many_images` (names the limit), `image_in_history_unsupported` | 5/5 | ee49bcfc |

M6's ninth break removed the in-memory live check that runs before the row check in `deleteRun`. It stayed green: that
check only guards the moment between a run's end row and the end of its live entry, which no test can reach, so it is
kept as a race guard.

Deviations from the reviewer's wording, recorded in the S3 record:
- **M4:** the native run API v1 takes text only (its contract has no picture input), so the M4 gate sits in the run
  manager, where any front end that passes pictures gets it. It is tested at the manager level.
- **M6:** an item can't be deleted (405), because resume reads a run's input message from the transcript, so a
  transcript only grows.
- **M5:** the unstored-replay message tells the caller to retry without the key or with a new one.

Not covered by these probes, and left for the reviewer's own worktree: idempotency across a hold cut on Postgres, and the
adapter's Postgres restart/lease path. The reviewer's round 2 already checked conversation metadata, forking and
`starting_after` resume on Postgres.

Verdict: all twelve findings and the error-code check fixed with tests and breaks; no open finding. Suite numbers are
in the S3 record's review section.

### Diff check (third pass, on the review fixes)

The reviewer replayed every finding's probe against the fixes. Its probes covered SQLite and Postgres and the pinned
Python client. 11 of 12 were closed; L5 was not verified, because its probe hit the M4 gate first. It found two new
issues and one note:

| id | sev | finding | fix | breaks | commit |
|---|---|---|---|---|---|
| M7 | Medium | M4's "a cooling reader beats a healthy blind member" sent every picture turn to the only image reader while it was cooling down after failures: 16 requests and about 20 s per turn before `failed` (probe `dd-cooldown`) | the router runs a picture call only on readers out of cooldown; when every reader is cooling it throws `ProviderCoolingError` with the shortest cooldown left, without a request, and never falls to a blind member (M4 kept). serve refuses before the run starts: adapter `503 image_models_unavailable` (`server_error`, fixed text), native `MODEL_UNAVAILABLE`, both with `Retry-After`. Test on the probe's scenario: three picture turns each answer 503 in under 500 ms, with no request to the cooling model; a text turn runs on the text model | 5/5 | 0794dd28 |
| L7 | Low | two `steward serve` processes opening one fresh SQLite store at once: the loser usually crashed `INTERNAL: SQLITE_BUSY` (probe `dd-busy`); S2 code | fixed on `wt/serve-s2` (40e77148, docs 8689d3cb; row S3-L7 in the S2 table), and S3 rebased onto it: schema and lease in one `BEGIN IMMEDIATE` transaction with the busy timeout set first; a busy WAL switch or a store busy past the timeout refused `SERVE_STORE_LEASED`; two real processes released together, 40 times | 4/6 (2 equivalent) | 40e77148 (S2) |
| L5 | — | not verified by the replay | verified on the wire: one router with an OpenAI-compatible and an Anthropic reader behind a local HTTP server. `low` and `high` reach the OpenAI-compatible model as `image_url.detail` in the request body; the Anthropic reader refuses `low` with no request sent and takes `auto` as an image block without a detail. The behaviour already held, so the test passed when written | 3/3 | f3b0cea4 |
| note | — | no rate cap on `POST /v1/conversations/{id}/items` | each items create takes one token from the caller's run-rate bucket (D15 has no separate write bucket), before any store work; `429 rate_limit_exceeded` past it, shared with run and response creates; documented | 2/2 | 4647a251 |

The S3 branch was rebased onto the new `wt/serve-s2` (`git rebase --onto`, only the 39 S3 commits; no conflicts; the
tree delta equals S2's fix). The hashes in this section and in the S3 record are the rebased ones.

Verdict after the diff check: M7 and L7 fixed, L5 verified, the items cap added; no open finding.

## Code review — S4 (`wt/serve-s4` @ `a5a44387`; independent reviewer, one round)

The independent reviewer ran the real Console server (logins and jobs on) on its own Postgres cluster set to UTC+7,
the real `steward serve` priced at $1 a token, the real `/v1/serve/authorize` and `/v1/events`, and 0.8.1's code from
its tag for the rollback. Totals: High 0, Medium 0, Low 2. Accepted as probed: authorize answers ($0 hard, another
project's / revoked / ingest keys, the UTC month boundary in a UTC+7 cluster), ingest attribution, the limits edit
(rules, audit, the revoke race, member 403), the per-key alert, the reads, serve end to end (refusals, one authorize
call for 10 first-time runs, the key's own limits, the incompatible Console) and the 0011 down/up round. Each fix has a
test that failed on the probe's scenario first, and deliberate breaks.

| id | sev | finding | fix | breaks | commit |
|---|---|---|---|---|---|
| L1 | Low | a money limit with more than 6 decimals was rounded: `1e-7` became a `$0` hard limit (the key refused for the rest of the month), `0.1234567` rounded up | refused, never rounded: `400 VALIDATION` `fields: { <name>: 'max_6_decimals' }` on the key limits edit; the project budget edit (same gap: `1e-7` stored as a `$0` hard limit) answers `400 BUDGET_INVALID` naming the field (a behaviour change there: it rounded) | 3/3 | e77f49db |
| L2 | Low | a span's validated `serve_key_id` was wiped by a later end event without `caller` | the first validated attribution wins (`COALESCE(spans.serve_key_id, excluded.serve_key_id)`): a later event without `caller` or naming another valid key keeps it, and a model call's usage row takes its span's key, so spans and usage agree | 4/4 | 1c1093a4 |
| — | owner | (accepted-as-is item 6) up to a TTL of overspend after a key crosses its hard limit: 21 model calls, ~$315 at the probe's price, in ~55 s | local accounting, as budget proxies do: `hardUsd − spentUsd` of the answer is the remaining budget; the priced cost of each finished model call counts against its key and the project until the next answer; at the limit the next model call is denied `BUDGET_EXCEEDED` and new runs are refused `429` (`Retry-After` to the period end) at once; a newer answer resets the counter. Unpriced calls can't be counted (documented) | 10/10 (4 after stronger tests) | c47122de |

The project's newest known budget is now remembered for local accounting, so its last known `hard` keeps refusing
admission until a newer answer; the S4 admission test's "nothing known: fail open" case became "nothing new: the last
known state stands" (a process that never knew anything still fails open). Not covered by the review and still open:
the alert across a real month change, delivery to a real webhook receiver, `compat-081.sh` itself (CI runs it).

## Code review — S5 (`wt/serve-s5` @ `c34bde72`; independent reviewer, one round)

The independent reviewer ran the built web on a real Console with its own Postgres cluster, seeded through the real API
and `/v1/events` with SDK runs stamped with `caller` (serve keys in every state, `serve (production-eu)` /
`serve (production-us)`, 60+ runs, usage across 90 days, a project without serve keys), one headless Chromium.
Totals: High 0, Medium 2, Low 5. Accepted as probed: the keys page (admin vs member, pills, spend lines, summaries, no
overflow at 1280/375/dark, keyboard), Edit limits (every server rule, one PATCH per save, the 409 race, the audit row),
the runs filter (running group, paging, back/forward), the run page's line, "By caller" (sums to the page total for
7/30/90 d, a failed read, a project without serve keys), 4 vision pairs. Each fix has a test that failed on the
reviewer's scenario first, and deliberate breaks.

| id | sev | finding | fix | breaks | commit |
|---|---|---|---|---|---|
| M1 | Medium | at 1280 the stacked caller line inherited the agent's 90 px cap: `serve (production-eu)` and `-us)` both read "serve (produc…" | the line takes the Agent cell's whole width without widening it and truncates in the middle (the last 9 characters stay); the Caller select cuts labels over 26 characters the same way, the full name as the option's name and the select's title; the run page's line wraps, never truncates; fit unchanged (938 / 946) | 5/6 (the survivor, the tail's `flex-shrink: 0`, was redundant: removed; the commit message says 6/7 by mistake) | `17d2e351` |
| M2 | Medium | Escape during a save closed the Edit limits dialog and a later 400/500 was lost | AppDialog `locked` (opt-in): while saving, Escape, the backdrop and the × (disabled) do nothing and Cancel is disabled; the answer lands in the dialog | 2/2 | `00c9bb7e` |
| L1 | Low | after the 409 race's Close, focus fell to `<body>` (the opener turned disabled) | focus returns to the Keys heading (tabindex −1, as the approvals page's section heading), then to the row's Edit limits if it is still usable after the refresh | 3/3 (a first version let 2 survive: a redundant post-refresh fallback, simplified) | `152e4265` |
| L2 | Low | "Runs at once" promised `429 RATE_LIMITED`; serve answers a concurrency cap `429 SERVE_BUSY` | the hint says SERVE_BUSY, built from the SDK's new `ServeBusyCode` / `ServeRateCode` types (telemetry/codes, used by `limits.ts`, re-exported by read-schemas), so a rename fails vue-tsc; contract §22.4 corrected | 2/2 (text; the SDK renaming the code → TS2322) | `b34eb6f2` |
| L3 | Low | `1e12` was sent as a string, so the admin read "Must be a number." | typed text that is a decimal with an optional exponent and finite goes as a number (what the server reads as a JSON number); "1,000", "0x10", "Infinity", "1e999" go as typed | 2/2 | `21b3b76a` |
| L4 | Low | a malformed `?serveKey=` showed the 400 problem block with a Retry that can only fail; an unknown id showed raw | a non-key id is never sent: the URL drops it and a notice says "Caller filter removed"; an unknown well-formed id reads "Unknown key ffff…ffff" ("Key …" while the keys are not loaded) | 5/5 | `7746de70` |
| L5 | Low | every row's actions read "Edit limits" / "Revoke" | "Edit limits for {label}", "Revoke {label}" (the visible word first), on every key's Revoke | 2/2 | `5b666b9f` |
| — | owner | (not in the review) the "runs refused until" date in another browser time zone | already the UTC month start with UTC getters ("1 Jan 2027" in Los Angeles, checked); the date's title now says "…, 00:00 UTC, when the next budget month starts."; the note under the table names the month "(UTC)" | 2/2 | `e91ea5d1` |

Not covered by the review and checked here: the 13 other pairs (the builder's E1 pass), the LA time zone (above).
Still open: a malformed `?status=` on the runs page answers 400 with Retry, as released (outside S5).

### Found by CI after the review (the PR's first run)

| id | sev | finding | fix | breaks | commit |
|---|---|---|---|---|---|
| CI1 | High (released guarantee) | CI (Linux) numeric parity at 1280 × 800: 14 finished runs above the fold, not 15 (plan §11.2 item 5). Cause measured on darwin: not the caller line (a caller row 45.4 px, an error-code row 46.4, plain 32; the seed has no callers) but the filter bar: the Agent select took its longest option's width (220 px reading "All agents"), so with the Caller select the bar needed 997 of 1016 px on darwin (19 spare, one line) and wrapped on Linux's wider fonts; with serve keys loaded it needed 1066 and wrapped on darwin too (table top 152, not 120) | the runs filter selects are as wide as their chosen option (`field-sizing: content`, still capped at 220 px; browsers without it keep the old width): the bar needs 878 px in both states, the table top is 120 again, 15 finished rows above the fold (the 15th ends at 775). New gate in `e2e/fit.spec.ts` ("§11.2 density at 1280", runs and sv-runs): the bar on one line with the 60 px Linux margin, and a caller row no taller than an error-code row; red on the previous build on darwin (19 px spare; two lines) | 3/3 | `02b4e9fe` |
| CI2 | Medium (gate gap) | G5 captures the viewport only (1280 × 800, 375 × 812): sv-usage never showed the new "By caller" table (below the fold at 1097 / 1140 px) and sv-keys at 375 showed no Status cell (the table scrolls sideways; the spend lines start at x 351) | screens gain `shows` (and `showsNarrow` for 375): a "G5 coverage" test per serve G5 state requires, for each selector, at least one element whole inside the viewport and every scrolling box around it; red on sv-keys-375, sv-usage-1280, sv-usage-375; the fixtures scroll the subject into view after render (sv-usage: "By caller" to the centre; sv-keys: the first serve row's Status cell, a no-op at 1280). 17/17 | 3/3 (the red run on the previous fixtures) | `6c5b110d` |
| CI3 | owner ruling | (owner's vision pass of the CI captures) the note under the keys table explains the spend line only serve rows carry; filler on a project with only ingest/evals keys | shown only when the table has at least one serve key row (a revoked one counts); narrows the earlier "every project" ruling; the Spend line and the 110 px health truncation unchanged | 2/2 | `f1bc328d` |

After the fixes: fit and density 15/15 (tables unchanged: runs 938, project 892, runs with callers 946, keys with
serve rows 951), runs.spec, keys.spec and G4 serve/project 94/94 in one run, serve.spec 6/6 (the `live` project did not
run in CI because `chromium` failed), G5 coverage 17/17, KeysTable consumers 45/45, vue-tsc clean, g1 0. Runs pairs and
the runs / sv-runs / sv-usage / sv-keys-375 G5 states re-shot locally for the owner's vision check.
Process miss: the L2 re-export changed a line `console/server/test/imports.test.ts` pins; that server test was not run
(the owner fixed it in `355538ce`). Rule kept: after touching a server file, run the server tests that read it.
