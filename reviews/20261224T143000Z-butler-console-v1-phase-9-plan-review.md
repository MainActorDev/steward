# Review — Steward Console phase 9 stage plan (G8 reach), r2 — independent

- Plan reviewed: `plans/20261224T143000Z-butler-console-v1-phase-9-plan.md` **r2** (untracked, 306 lines). The verdict applies to that snapshot only.
- Reviewer: an independent pass (not the author), using the Console pitfalls list (ingest, keys, content, cached reads, outbound, long requests, local demo) and the phase-8 review's finding classes W1–W14. Ground truth: `main` @ `0c51ec2` (Console 0.6.0, SDK 0.14.0).
- Replays and new probes: `research/20261224-console-phase9-premises/review/` (scripts, `out/`, `ref/`, own `MANIFEST.sha256`). Node **24.24.0** and **24.12.0**; PostgreSQL 17 local cluster; databases `rv9_live` (a running 0.6.0 from this checkout, logins off, 127.0.0.1) and `rv9_p8` (0001–0009 applied as the non-superuser `rv9_owner`). The 10× seed ran **once**, reduced scale, as the plan asked.
- The author's `MANIFEST.sha256` verifies (40 files, all OK).

## Verdict: **ready after fixes** (1 High, 5 Medium, 8 Low)

Every author probe reproduces (table below). The released-0.6.0 claims hold, and the one the author did not prove now holds too: after 0010 up, OTLP-shaped rows, then 0010 down, **0.6.0 boots and serves the OTLP run, its trace (with a `span` row) and the usage totals** (rv-l6). The real OpenTelemetry JS exporters confirm OQ1's direction (413 is dropped, never retried) but not D11's reason (a 429 is retried 5 times over 10–13 s and then dropped, not "for the rest of the day").

What the probes found that the plan does not cover:
- **V1 (High).** D7 step 1 trusts `steward.cost.usd` on any span whose scope is named `steward`. Any OTLP app can set that name. The released `/v1/events` schema refuses a negative cost (`ingest/schema.ts:27`, `usd: z.number().nonnegative()`); the plan names no check, so a negative or huge value can lower or blow up month-to-date spend.
- **V3.** D2 re-points `spans` and `usage`, but not `content`. `content.run_id` is `NOT NULL`, and run-level content delete reads `content` by `run_id`. Prompts of early children therefore survive "delete this run's content".
- **V4.** A 4 MiB JSON body nests an `AnyValue` 149,785 levels deep. `JSON.parse` accepts it; the "flatten to JSON text" step in D8 and any recursive walk then throw `RangeError` on both Node versions.
- **V5.** At 10×, a project-year of OTLP data takes about 145 s to delete. The request pool's `statement_timeout` is 10 s.

**Released Console:** no bug that needs a patch release.

## Findings

| Id | Severity | Finding | Evidence | Required fix |
|---|---|---|---|---|
| V1 | **High** | **D7 trusts an ingested cost from a name any app can set, with no value check.** Step (1) keeps `steward.cost.usd` when the span's scope is `steward` and `steward.cost.priced = true`. The scope name and both attributes come from the request. The released `/v1/events` path refuses `cost.usd < 0` (`ingest/schema.ts:27`). The released read answers declare `money = z.number().nonnegative().nullable()` (`read/schemas.ts:8`). The plan states no bounds. So: (a) a negative cost lowers the project's month-to-date spend (`budget/spend.ts:48` sums `usage.cost_usd`) and lifts the **hard** budget for the native apps of that project; (b) a stored negative cost will probably make the runs, trace and usage answers fail their response schema (code read; not run, because 0.7.0 does not exist yet); (c) `NaN`, `Infinity` or 1e300 have no stated handling. D3/§3 item 5 rely on this path for the "same cost in either order" result. | p10 replay (the order-independent 0.0012 depends on keeping `steward.cost.usd`); code read `ingest/schema.ts:27`, `read/schemas.ts:8`, `budget/spend.ts:48`. | Validate the kept cost with the **same rule as the released ingest schema**: a finite number, ≥ 0, ≤ the largest value `numeric` stores in the released column (import the check through the SDK subpath, the "one wire contract, one source" pitfall). On failure, fall back to step (2), the table price, and count the fallback. Add deliberate breaks: "accept a negative `steward.cost.usd`" and "accept `NaN`". Add a §15 line: the trusted cost is a client claim, like `/v1/events`. |
| V2 | Medium | **OTLP spend counts toward the project's hard budget, which stops the native Steward apps in the same project. The plan says only "alerts".** Self-review r2: "C11 untouched (OTLP apps have no budget stop by design; their usage still counts toward budget **alerts**)". But `budget/spend.ts` sums all `usage` of the project with no source filter. `stateOf` turns it into `hard` (`spend.ts:79`), and `GET /v1/budget` hands that state to the SDK's guard. One OTLP app with no stop of its own can use up the budget and block every native model call. D13 also returns this block to `steward serve`. This is the phase-8 W5 class (CI eval spend blocking production). | Code read `budget/spend.ts:42-100`; rv-l6: 0.6.0's usage totals include OTLP usage (0.0042 = 0.0012 in a run + 0.0030 under a placeholder). | State this in D7/§20 and S1: "OTLP spend counts toward this project's soft and hard limits; at the hard limit Steward apps in this project stop, OTLP apps do not". Make it an owner question with the options (a) count it (recommended: a budget is per project, and the money is real; precedent: Langfuse cost dashboards count ingested and inferred cost together) and (b) a separate OTLP line not counted, with what each costs. Add an S1 state "budget reached by OTLP spend". |
| V3 | Medium | **D2's re-point skips `content`, so content of early children survives run-level content delete.** OTLP content goes through "the released content path … `content` rows keyed by span" (D8). `content.run_id` is `NOT NULL` (`0005_content.sql:17`, index `content_run`). A child stored before its root carries `run_id = 'otlp:<trace>'`. D2/D17 re-point only `spans` and `usage`. `content/delete.ts:27` and `content_tombstones` work by `(project_id, run_id)`. Deleting the run's content therefore leaves the early children's prompts behind until the 30-day retention. The same applies to the per-run tombstone advisory key (`projectId/runId`, `content/tombstones.ts:32`). | Code read `0005_content.sql:14-33`, `content/delete.ts:27`, `content/read.ts:52-94`, `tombstones.ts:27-32`; D2, D17. | Add `content` (and `content_tombstones` checks) to the re-point and to the sweep, in the same transaction under the `otlp:` lock. Add a §3 item-4 test: an early child with content, root later, delete the run's content, assert 0 rows left. Add a deliberate break "skip the content re-point". |
| V4 | Medium | **Nesting depth is unbounded on both decoders; a recursive flatten crashes on a 4 MiB body.** `AnyValue` can nest `arrayValue`/`kvlistValue` without limit. rv-j1: a 4.00 MiB JSON body nests 149,785 levels. `JSON.parse` succeeds (65 ms / 49 ms). `JSON.stringify` of the value (D8 "flattened to JSON text before redaction") and a recursive walk both throw `RangeError: Maximum call stack size exceeded` on 24.24 and 24.12. The protobuf path has the same shape (nested messages). The plan's fuzz (§15) mutates recorded payloads, which are shallow, so it will not find this. Memory is fine: 113,354 tiny attributes in 4 MiB cost +9 MiB heap. | `review/out/rv-j1-json-bomb.v24.24.txt`, `.v24.12.txt`. | D4: add a nesting cap (for example 32 levels for an `AnyValue`; deeper → the attribute is dropped and counted, not the batch), enforced by an **iterative** walk before any recursive step; catch `RangeError` as `400`. For protobuf, check whether `@bufbuild/protobuf` has a recursion limit (not verified here) and test a deep message in 9.2. Precedent: protobuf runtimes cap recursion depth by default (the exact defaults were **not verified** in this review; cite them once checked). Add deliberate break "no depth cap". |
| V5 | Medium | **At 10×, deleting a project times out; §8's open numbers are now measured.** rv-s1 (reduced scale, once): 1,000,000 OTLP spans + 100,000 usage rows in one project. Project cascade delete took **3.96 s** (warm). The released preview's `count(*)` on spans took **59 ms** for 1 M rows (warm). Linear to a 10× year (36.5 M spans): delete ≈ **145 s** and count ≈ 2.2 s warm. The request pool's `statement_timeout` is **10 s** (`db/pool.ts:16`), so the released project delete fails for an OTLP-heavy project. Runs-list page (50 runs + per-run cost) 17 ms; a 50-span trace 0.3 ms: reads are fine. | `review/out/rv-s1-10x-seed.pg17.txt`; `db/pool.ts:16`; phase-8 W6 (the same class). | §8/§14: record these numbers, state the limit, and either (a) make project delete a background job in batches (the retention job's `ctid … LIMIT` shape, `jobs/retention.ts:21`) when the row counts are large, or (b) document "delete OTLP-heavy projects with the CLI" and add a CLI delete. Let the owner pick; the bench must time the 9.2 delete at 10×. |
| V6 | Medium | **D11's default cap is 10× the whole install's assumed volume per project, so it bounds very little.** The default of 100,000 spans/project/day equals §8's 10× **install-wide** rate. Ten projects at the cap → 1 M spans/day. At the measured 472 B per span row (V9) that is ≈ 160 GiB a year at 1-year retention, against a server sized for ~3.5 GiB. "(To confirm.)" in D11 has no owner question. | rv-s1 bytes per row; D11; §8; C8. | Add OQ6: an install-wide daily cap as well as the per-project one (for example 100,000 install-wide, 50,000 per project), with the disk cost of each option in GiB per year from the measured 472 B/row. Show both caps on S6. |
| V7 | Low | **D11's reason against `429` is wrong; the other exporter claims are right.** Measured with the official exporters (`exporter-trace-otlp-http`/`-proto` 0.303.0, `sdk-trace` 3.2.0): `429` + `Retry-After: 2` → 6 attempts at 2 s intervals, then dropped (10 s). `429` without the header → 6 attempts with backoff (≈ 1 s × 1.5, max 5 s, ±20 % jitter; 12–13 s). `503` + `Retry-After: 5` → 6 attempts over 25 s, then dropped. `400` and `413` → 1 attempt, dropped (flush rejects "Bad Request" / "Payload Too Large"). `200` + `partialSuccess` → 1 attempt plus a diag **warning that prints `errorMessage`** into the app's log. So a `429` does not retry "for the rest of the day"; it costs 6× requests per batch, then drops. Partial success is still the right pick. A DB outage longer than ~25 s loses OTLP data. | `review/out/rv-o1-otel-exporter.v24.24.txt`; exporter source `MAX_ATTEMPTS = 5`, `INITIAL_BACKOFF = 1e3`, `MAX_BACKOFF = 5e3`, `BACKOFF_MULTIPLIER = 1.5`, `JITTER = .2`. | Rewrite D11's reason with these numbers. In D5, note that `errorMessage` lands in the app's log (so it must never echo values, as planned), and that `503 Retry-After: 5` gives 25 s of tolerance. Docs: "the Console down for > 25 s loses OTLP batches; put a Collector with a queue in front if that matters". |
| V8 | Low | **OQ1's sizes come from a synthetic body; the real exporter is smaller, and the conclusion stands.** Official exporters, default `BatchSpanProcessor` (512 spans per request; 2,000 spans → 4 requests of 512/512/512/464), GenAI attributes as below: JSON **486,064 B** (0.46 MiB), with 10 more 40-character attributes **967,344 B (0.92 MiB)**; protobuf 243,765 B / 571,445 B; gzip 17–26 KB. Compression is off unless `compression: 'gzip'` is set. So a 1 MiB cap passes the "10 more attributes" batch by 8 %, and fails at about 12 more. The spec's own OTLP/gRPC text says servers "typically enforce a default … limit of **4 MiB**" (`otlp-spec.md:124-127`), a precedent for (b) that the plan does not cite. | rv-o1 batch rows; author p7 (788,716 / 1,336,556 B, a different attribute set); `otlp-spec.md:122-130`. | Replace p7's numbers in OQ1 with the recorded ones (keep p7 as the "Steward attribute set" line), and add the gRPC 4 MiB sentence as the precedent for 4 MiB. The recommendation does not change. |
| V9 | Low | **OQ5's storage estimate is 2× too high.** Measured 472 B per OTLP span row (heap + indexes + TOAST, allow-listed attrs) and 390 B per usage row → **1.6 GiB/year at the assumption, 16 GiB at 10×** (+1.3 GiB usage at 10 % model spans), not 3.5 / 35 GiB. | rv-s1. | Update §8/OQ5 with these numbers. Say they exclude content and unknown attributes (D9 drops them). |
| V10 | Low | **Cost under a placeholder run is counted but shown nowhere, and after a rollback the counter that explained it is gone.** rv-l6 on 0.6.0: the usage page totals 0.0042 USD, while the only run shows 0.0012; the 0.0030 sits under `otlp:<trace>`. With 0.7.0 the S6 "waiting for a root" row explains it; after a down step it does not. | `review/out/rv-l6-060-reads.v24.24.txt`. | Add "cost of spans waiting for a root" to S1/S6. Add to §17's loss list: "after rollback, usage under rootless traces still counts in totals and budgets with no run to show it". |
| V11 | Low | **An OTLP `session.id` can hide runs from production lists.** Production reads exclude sessions stamped `eval:<runKey>` (`read/sql.ts:20`, phase-8 D24). D6 takes `session_id` straight from `session.id` / `gen_ai.conversation.id`. | Code read `read/sql.ts:20`, `read/errors.ts:81`; D6. | D6: an OTLP session id starting with `eval:` is stored with a prefix (for example `otlp:`) or dropped and counted. Add a test. |
| V12 | Low | **The authorize cache is described by `Cache-Control` on a POST, and the contract leaves the important parts open.** RFC 7662 is cited correctly: §2.2 "active … false … SHOULD NOT include any additional information" (`ref/rfc7662.txt:422-426`); §4 allows caching and calls it a trade-off between revocation latency and load (`:706-725`). But HTTP caches do not reuse POST answers here, so the 60 s is `steward serve`'s own rule. The contract does not say: whether `active: false` is cached too (negative caching, which lets a just-created key fail for 60 s), what the cache key is (it must be a hash of the presented key, never the key), or that `budget` inside a cached answer can be 60 s stale while the hard limit is crossed. | D13, §6.4; RFC 7662 text fetched to `review/ref/rfc7662.txt`. | Put these three rules into `contracts/serve/v1/authorize.json`'s README (9.1): positive answers cached ≤ 60 s, negative ≤ 5 s, cache keyed by SHA-256 of the key; budget staleness stated next to C11's "fails open". Keep `Cache-Control` as a hint only. |
| V13 | Low | **The 8 MiB LiteLLM import cannot pass the global 1 MiB body limit, and hostile-file parsing is not specified.** `BODY_LIMIT = 1 MiB` applies app-wide (`app.ts:122,166`). §6.5 allows an 8 MiB file without naming a route-level `bodyLimit`. `parseLiteLLMPrices` has no stated rules for `__proto__`/`constructor` keys, non-finite or negative prices, or more than N models. | `app.ts:122,166`; §6.5, §6.2. | Name the route-level `bodyLimit` (8 MiB). Specify that the parser uses `Object.create(null)` or a `Map`, skips non-finite or negative prices (counted in `skipped`), caps the model count (for example 10,000) and the name length (200, as `:model`). Add deliberate breaks for each. |
| V14 | Low | **§11.1 lacks states that the findings and the existing pages need.** Missing: S1 "budget reached by OTLP spend" (V2) and "cost waiting for a root" (V10); S1/S5/S6 **loading and error** states (only empty/populated are listed); S5 import network error and "file has 0 usable prices"; S2 a **revoked** serve key row; S4 "attribute dropped: too deep" count (V4); S6 install-wide cap (V6). | §11.1. | Add these rows so both sketch variants draw them. |

### Probe replay

| Author probe | Replay | Result |
|---|---|---|
| p1 gzip cap (24.24, 24.12) | `out/rv-p1.v24.*.txt` | **matched** (ERR_BUFFER_TOO_LARGE, stream stop at 1,064,960 B); timings differ only (0.3–0.4 ms sync, 2.6–4.5 ms stream) |
| p2 Steward OTLP body (both) | `out/rv-p2.*` | **matched**, byte-identical |
| p7 batch size (both) | `out/rv-p7.*` | **matched**, byte-identical (but see V8 for the real exporter) |
| p8 root re-point (both) | `out/rv-p8.*` | **matched in substance**: forced race 1 orphan; no-lock 74–98 orphans (author 81–97; random noise); advisory lock **0** both runs; sweep fixes all |
| p10 double ingest (SQL) | `out/rv-p10.pg17.txt` | **matched**: all six scenario rows equal; only psql command tags differ |
| p11, p12, p13, L1–L4 | not re-run | p11/p12 need draft 0010 in the shared DB, and the time went to the undone items; L4/p13 are covered by rv-l6, which ran the stronger check (0.6.0 after a down step) |

### New probes (the items the author left open)

**rv-o1, official OTel JS exporters** (0.303.0, local `node:http` catcher, Node 24.24):

| Server answer | http/json | proto | What the app sees |
|---|---|---|---|
| 200 `{}` | 1 request | 1 request | — |
| 200 `partialSuccess` | 1 request | (JSON only tested) | diag **warning** with `rejectedSpans` and `errorMessage` |
| 400 | 1, dropped | 1, dropped | flush rejects "Bad Request" |
| 413 | 1, dropped | 1, dropped | flush rejects "Payload Too Large" |
| 429 + `Retry-After: 2` | 6 at 0/2/4/6/8/10 s, dropped | same | "Export failed with retryable status" |
| 429, no header | 6 over 12.4 s (backoff) | 6 over 13.2 s | same |
| 503 + `Retry-After: 5` | 6 at 0/5/…/25 s, dropped | same | same |

- Content types: `application/json` and `application/x-protobuf`, with no parameters.
- `Content-Encoding: gzip` only with `compression: 'gzip'`.
- User agent: `OTel-OTLP-Exporter-JavaScript/0.303.0`.
- Header variable: `OTEL_EXPORTER_OTLP_HEADERS=Authorization=Bearer%20<key>` arrives as `Bearer <key>` (decoded); a literal space works too. S1's snippet is right.
- Batch sizes: as in V8.

**rv-s1, 10× seed** (reduced: 1 M spans, 10 days at 10×; Node not involved; one run):

| Measure | Value |
|---|---|
| Bytes per span row / usage row | 472 B / 390 B |
| Insert time (1 M / 100 k) | 23.1 s / 1.8 s |
| Database size after | 496 MB |
| Preview count (spans) | 59 ms |
| Month-to-date sum | 17 ms |
| Runs page | 1.0 ms |
| One 50-span trace | 0.3 ms |
| Project delete (cascade) | **3.96 s** → ≈ 145 s at a 10× year |

Not measured: the per-batch hold time of the `otlp:` lock under contention, and a 5,000-span trace.

**rv-l6, the rollback claim.** On the live 0.6.0 database: 0010 up, id 10 recorded, then the rows the 9.2 writer would write (root `run`, failed generic `span`, `model` + usage, and an orphan under a placeholder with its usage). Then 0010 down and id 10 deleted, in one transaction. Result: 0.6.0 boots (`readyz` migrations 9), the runs list shows the OTLP run with cost 0.0012, and the trace answer includes the `span` row. Error groups are empty, because 0.6.0 ignores `span` errors (as §2 says). Usage totals include the placeholder's cost (V10). **§17's claim holds.**

### Claims checked and found sound

- **"The released `/v1/events` writer needs no change"** (D3). p10 replays. I checked by grep all 16 files that read or write `spans`/`usage`:
  - **Fine with OTLP rows:** retention (by `received_at`), the trace read, the runs list, and agents (agent ids, NULL version).
  - **Not fine:** budget spend (V2), content delete (V3), the eval filter (V11), and error groups (already planned by the author).
  - **SSE live view:** it only shows `open` runs, and OTLP runs are never open, which matches the design.
- **Lock order** (D2/D17), reasoned, not probed. `otlp:` is taken first and only by OTLP. The released keys are `evals:`, `agents:`, `projectId/runId` (tombstones, sorted) and the global keys. `/v1/events` takes no `otlp:` lock. Both writers sort span ids. A doubled-ingest row wait therefore cannot form a cycle. If OTLP content reuses `lockRuns`, the order is `otlp:` → per-run keys, and native writers take only per-run keys, so there is still no cycle. The contention cost is still unmeasured (see "Not finished").
- **Key scope matrix.** p13 (released 403 on all five key routes) and L3 stand. D12 (`ingest` for OTLP) and D14 are consistent with phase 8's least-privilege rule.
- **Precedents verified:**
  - Langfuse lines 46/86/102 match the author's saved `langfuse-cost.mdx` (not re-fetched upstream).
  - The OTLP spec texts: 413, "including after decompression", 64 MiB recommended, and the retryable set.
  - The exporter's retryable set `429/502/503/504` matches the spec.
  - RFC 7662 §2.2 and §4 (fetched).
- **Precedents not verified:**
  - D2: "Jaeger/Tempo list traces by their root span".
  - D9: Collector `redaction` processor key names.
  - D11: "Sentry/Honeycomb per-project quotas that drop and report".
  - D13: Envoy `ext_authz` cache / Kong / LiteLLM key caches.
  - V4's protobuf recursion defaults.
- **Owner questions:** OQ1–OQ4 each have options, a recommendation, a precedent, "why not the cheaper option" and numbers. OQ5's numbers change (V9). V2 and V6 need new questions.
- **Stages and scope:**
  - The renumbering (arc 9.1/9.2 → plan 9.2/9.3, plus 9.0, the SDK stage 9.1 and the web stage 9.4) is stated and explained.
  - The 1 MiB → 4 MiB change is surfaced as OQ1, not hidden.
  - All three open `FOLLOW-UPS.md` entries are listed out of scope.
  - No silent scope cut against the arc row.

## Not finished in this pass

- Not re-run: p11/p12/p13 and L1–L3; the proto `partialSuccess` reaction (it needs a protobuf response body).
- Not checked: the hex/base64 id format and the int64-as-string format in the real exporter's JSON (the A12 recording covers them).
- Not measured: the `otlp:` lock's throughput under contention; the 10× seed's 5,000-span trace.

---

## Diff check (r3)

- Scope: plan **r3** (356 lines), its "Fix pass (r3)" table and the probes in `research/20261224-console-phase9-premises/r3/`.
- Replays and new probes: `review/out/rv3-*`. Node 24.24.0 and 24.12.0. PostgreSQL 17, a new database `rv9_r3` (0001–0009 applied as `rv9_owner`, then draft 0010 r3 through r3-q9).

### No High findings remain. r3: 0 High, 2 Medium, 6 Low.

### Did each fix hold?

| Finding | Holds? | Evidence |
|---|---|---|
| V1 | **Yes**, with R5 and R6 | r3-q1 replayed on both Node versions: identical to the author's (13/13 agree, timings aside). rv3-c1: the planned `refine(isCostUsd)` schema accepts exactly what the released schema accepts (11/11, incl. `-0`, `1e300`, `Number.MAX_VALUE`, null; refuses the string `"0.5"`, NaN, ±Infinity, `true`). |
| V2 | Partly (R2) | OQ6 is written. The recommendation is disputed below. |
| V3 | **Yes** | r3-q5 replayed: identical (plan 0 content rows left, r2 break 1). |
| V4 | **Yes** | r3-q6 replayed on both Node versions: identical apart from timings (iterative walk drops the deep value; recursive walk and `JSON.stringify` throw). r3-q4 (protobuf limit 100) not replayed. |
| V5 | **Yes** (D19), see R3/R4 | r3-q3 replayed: 5,000 / 20,000 / 50,000-span `ctid` batches in 2.8 / 6.0 / 16.7 ms (author 4–180 / 17 / 22 ms). r3-q9 (up → queued purge, serve key, `budgeted=false` row → down → up): identical, blank lines aside. |
| V6 | Changed, but see R1 | — |
| V7–V9 | **Yes** | r3-q8 arithmetic re-checked: 511 B × 20,000 × 365 = 3.47 GiB; × 50,000 = 8.68 GiB; 100,000 × 10 projects = 173.6 GiB. |
| V10–V14 | **Yes**, see R8 | — |
| Lock throughput | **Partly** (R7) | r3-q2 replayed (24.24, order ABC): 0 deadlocks (`errors {}`) in all three variants and 0 orphans under the plan's variant A. But A ran at **4,907 spans/s**, not 15,500–21,300. |

### Findings

| Id | Severity | Finding | Evidence | Required fix |
|---|---|---|---|---|
| R1 | Medium | **The install-wide cap lets three busy projects starve every other project.** Per project 20,000/day and install-wide 50,000/day. Three projects at their own cap send 60,000, more than the install cap, so every other project, including a quiet one sending 100 spans, is refused for the rest of the UTC day. The exporter shows each of those apps only a `partialSuccess` warning in its own log (rv-o1); nothing is retried. This is the console-pitfalls "worker-pool isolation" class (test with as many bad tenants as it takes) and phase-8 W5 (one traffic source starving another). D11 also allows overshoot by "batches in flight × 10,000 spans" with no lock. | D11 r3 text; rv-o1 (partial success = one request, one warning, data gone). | Give each project a floor that the install cap cannot take, for example "the first 2,000 spans/day of each project are never refused by the install cap", or apply the install cap only to projects above an equal share. Add a test with 3 noisy projects and 1 quiet one. The System page (S6) names the projects that used the install cap. |
| R2 | Medium | **OQ6: option (c), the split, is better for the owner than (b); (b) is the simpler one.** (b) means an OTLP-only project never sends a budget alert, and a mixed project can pass its hard limit by any OTLP amount with no alert at all, only a line on a card. Mainstream budgets count all spend for alerts and cap only where they can. Google Cloud: alerts-only budgets "track your actual Google Cloud costs" and "doesn't automatically cap … usage or spending", while spend-cap budgets exist only "if supported for your service". AWS Budgets: a cost budget can "track all costs associated with your account", and actions apply only where AWS can act. The Langfuse precedent is real but narrow: it describes a gateway that budgets only its own traffic. It says nothing about alerting on spend the gateway cannot see. Citation detail: "Once a budget is reached, the gateway rejects new requests" is `lf-gateway-budgets.mdx:9`, not `:30`, and says "new requests". Line 30 reads "Whichever is reached first blocks the request". The cost of (c) is small and concrete. (1) The soft check uses all spend and the hard check uses `budgeted` spend: the released block keeps its shape, with `spentUsd` = budgeted spend, `state` = `hard` if budgeted ≥ hard, else `soft` if all ≥ soft. (2) One added sum (`FILTER (WHERE budgeted)`) in the same statement. (3) One more alert trigger: released alerts are only evaluated on the budget ack and `GET /v1/budget` path (`budget/routes.ts:52-54`), so OTLP ingest must call `evaluateAlerts` too (needed for Steward-scope OTLP spans under (b) as well). | `review/ref/gcp-budgets.html` (Caution boxes, spend-cap text); `review/ref/aws-budgets.md:5-9,17`; `r3/lf-gateway-budgets.mdx:9,25,28,30`; code `budget/routes.ts:49-54`, `budget/spend.ts:40-49`. | Recommend (c), with Google Cloud alerts-only vs spend-cap budgets as the precedent. Keep the Langfuse gateway as a second precedent, for "a hard stop counts what it can stop" only. State the `state` rule above and give (b)'s cost in the same concrete terms ("an OTLP-only project with a $100 budget never alerts"). If (b) stays, fix the line citation and add the alert-trigger change anyway. |
| R3 | Low | **D19 filters `getProject` only; other `projects` readers still see a project being deleted.** Unfiltered sites: the project lists `projects/projects.ts:35,44`; the System banners `read/system.ts:126` and its keys list (`:25`); `webhooks/store.ts:12`, `webhooks/routes.ts:101`; the CLI import `cli.ts:147,151` (inserts for any existing project id). A live SSE stream opened before the delete only re-checks the session at each heartbeat, so it keeps polling the project while it is purged. Webhook deliveries already queued keep sending. Retention and eval purge running at the same time are harmless: both delete, and `ctid = ANY` scans in ascending order (reasoned, not probed). | Code grep `FROM projects` in `console/server/src`. | List every site above in D19 with its filter. End a deleting project's live streams at the next heartbeat. Cancel its pending webhook deliveries. Add one test per site. |
| R4 | Low | **A rollback with a queued purge runs a long cascade inside `migrate --down-to`.** The draft down step deletes queued projects outright (`draft-0010-r3.down.sql:4`). A 10× project-year is about 145 s of cascade (rv-s1), after the pre-down dump that still contains it. r3-q9 proves correctness. After the down step 0.6.0 sees no half-deleted project. | r3-q9 replay; rv-s1. | §17: state the expected time (about 4 s per 1 M rows) and that the down step lists the queued projects with their row counts before it starts. |
| R5 | Low | **Switching the released schema to `refine(isCostUsd)` changes what a refusal says, not what is accepted.** For −0.0001: released `too_small: Too small: expected number to be >=0`, planned `custom: Invalid input`. `z.toJSONSchema` loses `"minimum": 0` (`{"anyOf":[{"type":"number","minimum":0},…]}` → `{"type":["number","null"]}`). | `review/out/rv3-c1-cost-switch.v24.24.txt` (24.12 identical). | Keep `.nonnegative()` and add the refine: `z.number().nonnegative().refine(isCostUsd).nullable()`. Or leave the released schema alone and keep r3-q1's table as the 9.1 test of agreement. Pin the refusal text in a test. |
| R6 | Low | **"A huge but valid value shows as that project's spend" fails near `Number.MAX_VALUE`.** Two costs of `Number.MAX_VALUE` add up in `numeric` to a 309-digit number. The released `usd()` (`budget/spend.ts:52`) returns `Infinity`, and the released read schema's `money` refuses `Infinity`. So the project's usage and budget reads most likely fail (500; code path probed, the HTTP call not run). `GET /v1/budget` then fails open (C11). This is reachable today through `/v1/events` with the project's own ingest key, so it is a released edge case, not a new one. | `rv3-c1` part (b); `rv3-c1-numeric.pg17.txt` (309 digits). | Add an upper bound in the OTLP step-1 rule only (a new path, no compatibility cost), for example ≤ 1,000,000 USD per call; above it, fall back to the table price and count it. Log the released `/v1/events` edge case in `FOLLOW-UPS.md` (cap the stored sum in `usd()`, or a bound in a later schema version). Fix the D7 sentence. |
| R7 | Low | **D2's throughput figure shows only warm runs.** Variant A (the plan's lock) run first, on a fresh database: author **3,627** spans/s (`r3-q2-lock.v24.24.txt`, lock wait p99 963 ms, hold p50 93 ms); replay **4,907** spans/s (wait p99 712 ms, hold p50 74 ms). The 15,500–21,300 range comes from runs where A ran later. Both numbers are far above the 10× rate (100,000 spans/day ≈ 1.2/s), so the design stands. | `review/out/rv3-q2.v24.24.txt`; `r3/out/r3-q2-lock*.txt`. | D2: quote the full range (3,600–21,300 spans/s, lock-wait p99 up to 963 ms). Make the 9.2 bench report a cold first run and the lock-wait p99 against the ack p99 ≤ 500 ms target. |
| R8 | Low | **Two plan text problems.** (a) **Removed precedents are still in the plan.** The r2 decision rows sit next to the r3 overrides: Collector `max_request_body_size` (D4, line 127); "Sentry/Honeycomb … (To confirm.)" and the wrong "429 … for the rest of the day" (D11, line 134); Envoy `ext_authz` / Kong / LiteLLM caches (D13, line 136, and §6.4 line 194); "Langfuse's and Jaeger's OTLP endpoints accept traces only" (D15, line 138). (b) **The `eval:` rewrite may hit Steward eval runs.** D6 (+V11) rewrites any OTLP `session.id` starting `eval:`, but Steward-scope spans are meant to store what `/v1/events` stores, and Steward eval runs legitimately carry `eval:<runKey>`. Rewriting those would move eval runs into production lists (phase-8 D24). Also, the stored `otlp:eval:` + 256 code points exceeds the released 256 limit for a session id (`ingest/schema.ts:21`). | Plan lines 127, 134, 136, 138, 194; plan D6 (+V11) row; `read/sql.ts:20`. | (a) Delete or strike the r2 text in rows D4, D11, D13, D15 and §6.4, so each decision has one version. (b) D6: apply the rewrite to non-Steward scopes only, cap the stored value at 256 in total, and test that the session page opens. |

### Answers to the attack questions

- **D19 and released routes.** Ingest is refused at once: keys are revoked in the same transaction, and `ingest/key-auth.ts` reads `revoked_at` with no cache found. Budgets: `readSpend` joins `projects`, so a deleting project still answers, harmless. SSE and the other list sites: R3. Retention and eval purge: harmless, R3. Rollback with a queued purge: correct (r3-q9), slow at scale (R4).
- **`usage.budgeted` readers.** All month-to-date readers go through `budget/spend.ts`'s `readSpend`, so one filter covers them all: the budget ack (`budget/routes.ts:49`), `GET /v1/budget` (`:72`), alerts (`evaluateAlerts` with the same `Spend`), and the webhook/budget settings route (`webhooks/routes.ts:75`). The usage, runs and sessions sums (`read/usage.ts`, `runs.ts`, `sessions.ts`) stay unfiltered, which is right for display. Gap: alerts are evaluated only on the ack and budget paths (R2).
- **Daily caps.** The exporter sees `200` + `partialSuccess`: one request, a warning naming the message, data dropped, no retry (rv-o1, r3-q4 b). Starvation: R1.
- **`isCostUsd` on `/v1/events`.** Nothing accepted today is refused. `1e300`, `-0` and `Number.MAX_VALUE` are still accepted; `"0.5"` (string), NaN, ±Infinity and `true` are still refused (rv3-c1). Only the refusal text and the JSON Schema change (R5).

### Precedents (item 4)

- **Verified present in `r3/`:**
  - Tempo `rootServiceName` / `rootTraceName`.
  - Collector `redaction` keys.
  - Sentry's "won't be counted" / "will not be accepted".
  - Java `defaultRecursionLimit`.
  - The Langfuse gateway lines (with the line-number slip in R2).
- **Present but not line-checked:** the Go `protowire` file.
- **Not really gone:** the five removed claims listed in R8 (a).

### Not done in this pass

- Not replayed: r3-q4 (needs the author's protobuf install) and r3-q7.
- r3-q2 replayed on 24.24 only.
- No HTTP-level check of R6 on a running server.
