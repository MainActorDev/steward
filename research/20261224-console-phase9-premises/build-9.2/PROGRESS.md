# Build 9.2 — Console server: OTLP receiver, price table, caps, budget split, background purge

Branch `console/9.2-server-otlp` (from `console/9.1-sdk-reach` @ bd5606a). Plan: `plans/20261224T143000Z-butler-console-v1-phase-9-plan.md`
§13 (done-when = §3 items 1–7, 9, 10, 13–15), §5 + §5.1 (§5.1 wins), §6.3, §6.5, §6.6, §7, §8, §9, §10, §14–§17.
Each chunk ~25 min, ends at a commit. Rules: every blocking command under `timeout` or a background start with a
readiness check; vitest targeted files `--maxWorkers=2`, Node 24.24.0, output to a file, commit gated on its exit
status; `npx tsc --noEmit` before each commit; scratch Postgres on 55432, databases/roles named `b92_…`, never DROP
DATABASE, cluster stopped at the end of each chunk; no local paths / employer names in committed files.

## Chunk plan

### A — dependency, proto, migration, storage, `/v1/events` cost rule (Done-when 7, 10, 14/15 storage side)
- [x] A1 `npx pnpm@10.34.10 install --frozen-lockfile`; add `@bufbuild/protobuf` to `console/server` (advisories re-checked at install); lockfile; reset stray bin mode bits
- [x] A2 generate `src/otlp/proto/{trace,common,resource}_pb.ts` once with `protoc-gen-es` in a scratch folder from an opentelemetry-proto tag; header names generator version + tag/commit; decode smoke test (`readUnknownFields: false`, recursion limit 100)
- [x] A3 `migrations/0010_reach.sql` + `.down.sql` (draft r3 + r4 counters `rejected_project_cap`, `rejected_install_cap`); `migrate-0010.test.ts` (up, down, up; CHECK; queued purge finished by the down; serve keys listed by the down command); `migrate-down` lists `serve` keys
- [x] A4 (done in chunk B) `src/prices/store.ts` (keyset list in byte order, get, set returning the previous price, delete, `pricesFor` the batch's models, import preview/apply writing only added+changed); `src/otlp/daily.ts` (pure `admit` with the floor, `admitBatch` under the `otlp:` lock, `addDaily`, `pruneDaily` 400 days); OTLP config (§9 + `…_FLOOR`). The budget split and the `project_purge` helpers stay in C3/C5 (they belong with `evaluateAlerts` and the delete route)
- [x] A5 `/v1/events` cost schema → `z.number().nonnegative().refine(isCostUsd).nullable()` (r4 R5); test pins refusal text + JSON Schema unchanged; break entry
- [x] A-commit(s), stop cluster

### B — `/otlp` route, mapping, writer (Done-when 1–6, 3 protocol)
- [x] B0 (owner's change: 9.1 history was rewritten, its head is e70b227, bd5606a is no longer on it) do NOT merge;
      `git rebase --onto console/9.1-sdk-reach bd5606a`, then `git log console/9.1-sdk-reach..HEAD` must list only
      this stage's commits; remap the hashes in "Commits" below
- [x] B1 (done; hooks live in routes.ts, see Decisions; `hooks.ts`, `routes.ts`, the app.ts scope, the not-found handler answering a Status for `/otlp/*`; the route also redacts content before the transaction (switch + rules + scheduler, items cut with `recut`) and publishes live run ids after commit; `evaluateAlerts` after a usage commit lands with C3) `src/otlp/{hooks,status,routes}.ts`: own scope, `authenticateKey` scope ingest + bucket, media type/encoding 415, raw-buffer parsers with bodyLimit = cap, async gunzip `maxOutputLength`, Status bodies in the request's encoding, 401/403/413/415/400/429/503 table, `STEWARD_CONSOLE_OTLP=off` → 404, metrics/logs 404, config vars (§9)
- [x] B2 `decode-json.ts` (hex ids any case, int64 string/number, enums ints, unknown fields ignored), `decode-proto.ts` (bufbuild, `readUnknownFields: false`), iterative depth cap 32, `RangeError` → 400
- [x] B3 `map.ts` + `allowlist.ts`: D6 (kinds, status, error_code, session `eval:` rewrite non-Steward only with 239+`~`+16 hex, agent), D7 (kept cost: `isCostUsd` && `isKeptOtlpCost` ≤ 1e6 for scope `steward`, else table exact then `<provider>/<model>`, else NULL; fallback counted), D8 content keys out of attrs (to content path when switch on, else dropped+counted), D9 allow-list + `findBuiltins`, D10 mismatch, D18 time bounds, D4 per-batch caps
- [x] B4 (route wiring of content redaction is in B1) `write.ts`: D17 order, `SET LOCAL log_parameter_max_length_on_error = 0`, `otlp:` lock, daily admission (per-project, install, floor), root lookup, insert-only spans sorted, re-point spans+usage+content, usage (`budgeted` false for non-Steward scope), content enqueue with resolved run id tombstone check, rejections; partial success
- [ ] B5 root sweep job (10 min, leader) + `otlp_daily` retention 400 days
- [ ] Tests: `otlp-protocol`, `otlp-map`, `otlp-root-race` (p8 forced race + 200 interleavings), `otlp-double-ingest` (p10 orders), r3-q5 content re-point, r4-a session ids

### C — prices `/api`, import worker, audit, budget split, error groups, D19 purge + readers, System
- [ ] C1 `src/prices/routes.ts` (GET keyset member, PUT/DELETE admin CSRF with `PRICE_PER_MTOK_MAX`, `:model` path limits), audit `model_price_set/_deleted/_imported`; no re-price
- [ ] C2 import: `bodyLimit` 32 MiB, `worker_threads` parse (redaction-worker pattern), `?dryRun=1` preview, `IMPORT_TOO_MANY`/`IMPORT_INVALID` → 400; event-loop delay < 100 ms test with the 2.67 M-key body
- [ ] C3 budget split (`FILTER (WHERE budgeted)`, `stateOf` soft=all / hard=budgeted, optional `allSpentUsd`), `evaluateAlerts` after OTLP usage commit (once a minute per project); Done-when 15
- [ ] C4 `'span'` in error-group span query
- [ ] C5 D19: delete route > 200,000 rows → `deleting_at`, revoke keys, queue, delete pending deliveries, audit; leader purge job (20,000 ctid batches, `SET LOCAL statement_timeout`), `409 PROJECT_DELETING`; nine reader sites, `project-deleting.test.ts` one case per site (Done-when 13)
- [ ] C6 System OTLP row + project read `otlp` block (spans today, rejected per class, waiting for a root, Steward scope seen, install total, cap users, cost fallbacks, purge queue); Done-when 14 floor test

### D — acceptance, leaks, bench (Done-when 1, 2, 6, 9)
- [ ] D1 record OTel JS exporter payloads in scratch (http + proto, plain + gzip) → `contracts/otlp/v1/` + README with the recording script; `a12-otlp.test.ts`
- [ ] D2 `a4-otlp.test.ts`; A7 allow-list rows
- [ ] D3 `otlp-leaks.test.ts` (attrs, unknown_events, rejections, server log, PG log, metrics, responses) + fuzz (1,000 mutations + deep bodies)
- [ ] D4 `bench/otlp.ts` cold and warm, 1× and 10× (ack p99, lock wait/hold, `/v1/events` re-sends no 40P01, purge of a 10× project-year)

### E — deliberate-break round
- [ ] save `build-9.2/mutations.json` first (seed list §13 + r3/r4 + additions); restore in `finally` + hash; red on failed tests or files; timeout ≈ 3× → "red by hang"

### F — docs and record
- [ ] `docs/console.md` OTLP section, CHANGELOG `[Unreleased]` FIRST entry, plan implementation record (deviations from Decisions below), PR body in `build-9.2/`; full server suite once

## Decisions
- (A) `trace_service_pb.ts` (collector/trace/v1) is generated and checked in beside `trace_pb.ts`, `common_pb.ts`, `resource_pb.ts`: it defines the real `ExportTraceServiceRequest` and `ExportTraceServiceResponse` (with `partial_success`), so the answer is encoded by generated code, not a hand-written writer. Tag v1.12.0 (latest release), commit ecc4a208…; protoc-gen-es 2.17.0 through buf 1.76.0 (buf compiles without protoc). Files keep the upstream folder layout under `src/otlp/proto/` so the generated relative imports stay untouched; a README there holds the regeneration steps.
- (A) `@bufbuild/protobuf` advisories re-checked at install (GitHub GraphQL `securityVulnerabilities`): 0. Resolved 2.17.0.
- (A) 0010 additions beyond draft r3: `otlp_daily.steward_scope` (S1 "Steward scope seen" needs a stored fact, D3), `project_purge.last_error_at` (System shows when the last error happened), index `otlp_daily_day` (the install-wide cap reads today's rows of every project). Only one CHECK in the file (the scope list); a test pins it.
- (A) Bug the plan's file list missed (released `src/db/migrate-down.ts`): it reported every `evals` key as deleted whenever the evals CHECK existed, so a down to 0009 (0010 only) would have listed and audited eval keys it never deleted. Fixed (`todo.includes(9)`); `migrate-0010` failed first (proved once: 3 failed), break entry. Deviation for the record.
- (A) `migrate --down-to` also returns and audits `deletedServeKeys` and `purgedProjects` (with spans + usage + content row counts) when 0010 is reverted; the CLI prints each queued project before the cascade (r4 R4) through an `onPurgeList` callback. The audit detail of a down that does not cross 0010 is unchanged.
- (A) Plan claim corrected (r4-a (1) "identical message"): in Zod 4 a refine after a failed `.nonnegative()` ADDS a second issue (`custom: Invalid input`) to every negative cost. The refine runs with `when: (p) => p.issues.length === 0`, so the released answer stays word for word; the test compares all issues. The refine changes no verdict (Zod 4 `z.number()` already refuses NaN/±Infinity), so its wiring is pinned by the schema's check list holding `isCostUsd` itself (`toBe`). Chunk F: adjust the plan text in the record.
- (A) Existing tests updated for the new latest migration: boot/secrets-rotate `migrations: 10`; pre-migration `0009-0010` names and max ids; migrate-0009's "ends at 0009" moved to migrate-0010; migrate-down's role DB pinned to the 0009 set through a new `createRoleDb({ migrationsDir })` option, its real-bin case reverts `0010_reach, 0009_evals`.
- (A) Dependency range written `^2.17.0` like every other server dependency; the lockfile pins 2.17.0. Open question for the owner if "exact pin" meant no caret.
- (A) `@bufbuild/protobuf` declared as `^<exact>` like every other server dependency (the lockfile pins the exact version); the generated files must match its major (v2).
- (A) `otlp_daily` keeps the draft's `rejected` (invalid items, mismatch) and adds the r4 `rejected_project_cap` and `rejected_install_cap`.

## Commits
(hashes after the chunk-B rebase onto 9.1 @ e70b227; pre-rebase: 5af5090, 377b722, 8790749, ac78f32)
- e23db6a feat(console): @bufbuild/protobuf and the generated OTLP trace messages (9.2) — `otlp-proto` 6/6
- 2b9f832 feat(console): migration 0010 reach with its down step; the down lists serve keys and queued purges (9.2) — `migrate-0010` 9/9; `migrate-down`, `migrate-0009`, `migrate`, `boot`, `pre-migration`, `secrets-rotate`, `workflows`, `keys`, `imports` green
- f7fb870 feat(console): /v1/events cost.usd refines with the SDK's isCostUsd, released answer kept word for word (9.2) — `ingest-cost-rule` 17/17 with `ingest-route`, `ingest-write`, `a6-fixtures`, `imports` (62) green

## Break entries found while building (for chunk E's mutations.json)
- migrate-down: `deletedEvalKeys = keysTable` without `todo.includes(9)`
- 0010 down: drop the queued-purge project removal line; call `onPurgeList` after the down file
- decode-proto: `readUnknownFields: true`; `recursionLimit` raised to 1000 (the 49-level case decodes)
- ingest/schema: refine without `when`; refine with a restated copy instead of `isCostUsd`; drop `.nonnegative()`
- 42659f9 docs: 0010 build clarifications and the r4-a (1) correction in the phase-9 plan (9.2)
- 1d180e2 feat(console): OTLP config, daily admission with the per-project floor, and the price store (9.2) — `otlp-daily` (pure table, Done-when 14 floor against Postgres, counters, prune), `prices-store`, `config` 74/74 green
- fdd40b3 feat(console): OTLP Status and export-response bodies in JSON and protobuf (9.2) — `otlp-status` 4/4, `otlp-proto` 6/6

## Decisions (B)
- (B) OTLP config lives in `Config.otlp` (optional, default `DEFAULT_OTLP`, so hand-built test configs keep working); adds `STEWARD_CONSOLE_OTLP_SPANS_PER_DAY_FLOOR` (default 2,000; 0 = no floor), the r4 R1 setting the §9 list omits. `whole()` in config.ts gained a digit-count argument (the byte cap needs 8 digits).
- (B) Admission refusals are attributed to the project's own cap first, the rest to the install cap (a span the project could never have had today is "own cap").
- (B) `google.rpc.Status` in protobuf is written with the runtime's `BinaryWriter` (two scalar fields; `details` never sent) instead of generating a fifth file from googleapis; the test reads it back field by field.
- (B) Price numbers are passed to `numeric` as JS numbers and read back with `::text` → `Number`: exact for every finite value ≤ 1,000,000 (shortest round-trip decimal); tested with 1e-7, 0.075 and 1,000,000. Price list order is byte order (`COLLATE "C"`) so the keyset cursor compares the same way.
- Break entries to add: `admit` without the floor / floor above the own cap / 0 not "off"; `usedToday` counting refusals; `pricesFor` cached across batches; `applyImport` writing unchanged rows or deleting unlisted ones; `setPrice` not returning the previous price; Status with swapped field numbers.

## Chunk B (second turn) commits
- 3dc6f5a feat(console): OTLP JSON and protobuf decoders to one shape, with the iterative depth cap (9.2) — `otlp-decode` 7/7 (149,001-level ~4 MiB body dropped < 1 s, sibling kept; 32 kept / 33 dropped; protobuf = JSON shape)
- 77c4a0b feat(console): OTLP span mapping, attribute allow-list and the kept-cost rule (9.2) — `otlp-map` 18 + `imports` green
- 631e67e feat(console): OTLP writer: insert-only under the otlp: lock, daily admission, root re-point of spans, usage and content (9.2) — `otlp-write` 6/6, `migrate-0010` 9/9 (with the new partial index); lock removed → p8 forced-race test red (checked once, restored, tree clean)

## Decisions (B, second turn)
- (B) Protobuf is converted into the OTLP/JSON shape right after `fromBinary` (recursion bounded by the decoder's 100-message limit), so one walk (iterative depth check, then a bounded conversion) serves both encodings. kvlist values become null-prototype records.
- (B) The rare 2-roots-in-one-trace case: children resolve to the root with the smallest span id (the batch's or the committed one); each root is its own run.
- (B) A Steward-scope span without a valid `steward.run.id` (not something Steward's exporter sends) resolves like a non-Steward child; Steward's own spans never get a placeholder.
- (B) Content items are stored with `kind` = the GenAI attribute name (≤ 32 chars, e.g. `gen_ai.input.messages`), `seq` = order on the span; structured values flattened with `JSON.stringify`.
- (B) Dropped/truncated attribute counts ride in `spans.attrs.otlp = { droppedAttributes, truncatedValues }` (only when non-zero); `attrs.source = 'otlp'`; `exception.type` comes from the first `exception` span event; `exception.message`/`stacktrace` and the status message are never read.
- (B) More than 10,000 spans in one request: the first 10,000 are processed, the rest rejected `TOO_LARGE` in the partial success (not a whole-batch 413, which would drop all of them).
- (B) 0010 gains `spans_otlp_waiting ON spans (project_id, trace_id) WHERE run_id LIKE 'otlp:%'` (sweep + System "waiting for a root" without a full scan); dropped by the down file. Chunk F: add it to the §7 build clarifications.
- (B) `/v1/events` writer untouched (`git diff e70b227 -- console/server/src/ingest/write.ts` empty).
- Break entries to add: base64 ids accepted; `DO UPDATE` in the span insert; lock removed (red, checked); no re-point / re-point without `content`; tombstone check with the placeholder; Steward cost without `isKeptOtlpCost`; cost from any scope; fallback not counted; unknown model priced 0; `url.full` kept; status message stored; `steward.project.id` taken as the project; recursive depth walk; no depth cap; `eval:` unprefixed / Steward sessions rewritten / cut without hash / cut by UTF-16; `budgeted` true for non-Steward; `errorMessage` echoing a value.

## Chunk B (third turn) commits
- 5a2cf30 feat(console): POST /otlp/v1/traces in its own scope: key, bucket, media type, gzip with the decompressed cap, Status bodies (9.2) — `otlp-route` 9/9 (every §6.3 row except 503 in both encodings, gzip JSON/protobuf, 200 MiB bomb → 413 fast, exactly-the-cap passes, off → 404, metrics/logs 404, OTLP run never "running now"), `app`, `allow-list`, `framework-errors` green
- d56ddd1 feat(console): OTLP spans follow their parent chain; only orphans go under the smallest root (9.2) — `otlp-write` 7/7 incl. the two-roots pin, `otlp-route` green

## Decisions (B, third turn)
- (B) The `/otlp` hooks live in `routes.ts` beside the route (one encapsulated plugin: hooks, parsers, error and not-found handlers); no separate `hooks.ts`.
- (B) Bug caught by the route test: Fastify's `FST_ERR_CTP_BODY_TOO_LARGE` is itself a `RangeError`, so the "stray RangeError → 400" rule turned a 413 into a 400. Fastify codes are mapped before the RangeError rule. Break entry: swap the order back.
- (B) `steward.status = 'open'` is never stored (it is the read side's "running now" marker; OTLP carries end events only) — the derived ok/error is used. Test: an OTLP run is never in "running now". Break entry: accept `open`.
- (B) Owner's ruling on deviation 2, built: the run of a non-Steward child = its parent's run (parent in the batch, else the parent's committed non-placeholder run); a span whose parent is unknown goes under the trace's smallest root provisionally, else waits under `otlp:<trace>`. After the insert: a chain re-point loop (children of moved/batch spans follow, only OTLP non-Steward non-run rows: `attrs.source = 'otlp' AND NOT attrs ? 'steward.run.id'`), then remaining placeholders of traces with a root → the smallest root; usage and content follow every moved span. Break entries: drop the chain loop; touch rows without the source/Steward guard; pick the largest root.
- (B) A 503 answer always carries `Retry-After: 5` (§6.3), whatever the DB helper suggested.
- Open for B5: the sweep also assigns orphans (parent never arrived) to the smallest root for traces with waiting rows or received in the last hour; `otlp_daily` retention 400 days (pruneDaily exists).

## Next (chunk B, last part)
- B5 sweep job on the jobs leader (10 min; per project under its `otlp:` lock; spans_otlp_waiting index) + pruneDaily in retention; tests.
- `otlp-root-race.test.ts`: p8's 200 random interleavings through `writeOtlp` (0 orphans with the lock; break without).
- `otlp-double-ingest.test.ts`: p10 orders through the real routes (`/v1/events` + `/otlp`): 1 span, 1 usage, same cost either order; a later OTLP copy never overwrites.
- r3-q5 through the real route (content switch on, delete run content → 0 rows); r4-a session cases through the route + session page opens.
- 503 row of §6.3 (pool closed / DB down) in both encodings.

## Chunk B end + chunk C start (fourth turn) commits
- 5a9a3c8 feat(console): OTLP root sweep on the jobs leader, otlp_daily retention, p8 interleavings test (9.2) — `otlp-root-race` 3/3 (200 interleavings: 0 orphans; lock removed → 597 orphans, red; restored), `otlp-daily`, `retention`, `jobs-leader` green
- aebf881 feat(console): Steward-scope spans Steward left unpriced stay unpriced; doubled-ingest test in both orders (9.2) — `otlp-double-ingest` (native only = native→OTLP = OTLP→native: spans, usage, cost, unpriced count); without the new rule → red
- 7ed4181 test(console): OTLP content re-point and run-content delete, eval: sessions through the route (9.2) — `otlp-content-sessions` 4/4
- 01eb403 test(console): the §6.3 503 row in both encodings (9.2) — `otlp-route` 10/10
- ea4370f feat(console): price table /api routes and the LiteLLM import parsed in a worker thread (9.2) — `prices-routes` 6/6 (hostile 32 MiB / 2.67 M keys: worker parse 1.15 s, event-loop max 12 ms; parse on the main thread → 763 ms, red), `roles-matrix`, `allow-list`, `audit`, `imports`, `problem`, `app` green
- cd20d86 feat(console): error groups count failed OTLP span rows (9.2) — `otlp-errors`, `read-errors` green
- 8bc14f0 feat(console): budget split — soft alerts count all spend, the hard stop only Steward spend; alerts on OTLP ingest (9.2) — `otlp-budget` 2/2 (Done-when 15), `budget-ack`, webhook/system/retention budget tests green
- 30d664a feat(console): background project delete above 200,000 rows: queue, hide, revoke, purge in batches on the leader (9.2) — `project-deleting` 2/2, projects/keys/webhook/content/evals/agents/read/jobs tests green
- 1ffcd08 feat(console): every /api/projects/:id route answers 404 for a project being purged (9.2) — every project route (all methods) 404 while queued; hook removed → red (content read 200, PATCH/keys/content deletes 400); agents/roles/evals/approvals/read tests green

## Decisions (fourth turn)
- (B) Deviation 2's Fastify-error-first rule → break list (owner).
- (B) NEW RULE, needed for §3 item 5: a Steward-scope span with `steward.cost.priced = false` is stored unpriced (NULL) and never priced by the Console table — the native copy stores NULL, so otherwise the cost depended on arrival order (OTLP first → table price). Same stance as "the Console never re-prices Steward's costs" (arc §1). Other scopes saying priced=false are priced by the table; an invalid Steward cost still falls back to the table (counted). Break: drop the rule (red, checked).
- (B) The doubled-ingest test exposed a test-harness trap: `truncateAll` (TRUNCATE users … CASCADE) empties `model_prices` (updated_by → users). Tests re-seed prices after it.
- (B) The root sweep: per project with waiting rows, under its `otlp:` lock, 60 s statement timeout; chain step, then waiting rows of traces with a root → smallest root, then usage/content of every span with a run. Orphans already assigned to a bigger root when a smaller root arrives later are NOT re-assigned (open: see questions).
- (B) `otlp_daily` retention is a class in the released retention job (400 UTC days); `pruneDaily` removed.
- (C) Price import: one worker per import (no pool), at most 1 at once per instance (`503 IMPORT_BUSY` + Retry-After 5), 30 s deadline (`503 IMPORT_FAILED`); the body's bytes are copied once and transferred; the route lives in its own scope with a raw-buffer JSON parser (bodyLimit 32 MiB) so Fastify never JSON-parses it; role check happens before the body is read. Preview answers `{ added, changed, unchanged, skipped, applied: false }`.
- (C) Budget: `budgetBlock` keeps its fields, `spentUsd` = budgeted spend, adds `allSpentUsd` (always sent by the server; optional in the SDK type and the /api schema); alerts: soft vs all spend, hard vs budgeted spend (alert `spent_usd` and webhook `spentUsd` follow the threshold). OTLP ingest evaluates alerts after a usage commit, at most once a minute per project (in-memory per instance), awaited after the commit, failures logged by code only.
- (C) D19: the delete route queues above 200,000 spans+usage+content rows: `deleting_at`, keys revoked, pending/sending deliveries deleted, eval runs queued for the eval purge as before, `project_purge` row, audit `project_delete_queued`; answer `{ deleted, rows, queued: true }` (200). The purge loop (leader) deletes 20,000 rows per transaction from spans, usage, content, both tombstone tables, ingest_rejections, unknown_events, then the project row (cascade), audit `project_purged` by `system`. Re-create → `409 PROJECT_DELETING`. Lists/getProject filter `deleting_at IS NULL`; ONE app-level preHandler answers 404 on every `/api/projects/:id…` route while the project's purge row exists (reads `project_purge`, not `projects`, so the phase-7 "no project query for a malformed path part" test still holds). `project_purge` is in `UNCOUNTED_TABLES`; the delete preview now also counts `otlp_daily` (projects test updated).

## Open questions for the owner (fourth turn)
- Released limit found by the r4-a (3) test: the session page `GET /api/projects/:id/sessions/:sessionId` answers 404 for any session id over 128 characters (Fastify `maxParamLength: 128`, phase 7), while `/v1/events` accepts session ids up to 256 code points. So a 256-code-point id (native or OTLP) is stored and listed but its page does not open. Options: (a) raise `MAX_PARAM_LENGTH` to 512 (256 code points in UTF-16) — every route's handler already validates its params; framework 404s for 129–512-char parts become handler answers (404/400); (b) leave it and record it as a released limit. Recommendation: (a), with a test and a break; it changes several released tests that pin 129 → 404.
- Orphan re-assignment when a smaller root arrives after a bigger one (two-root traces only): the ruling says orphans go under the smallest root; today they stay under whichever root existed when they arrived. Fix in the sweep (orphans = parent not stored; trace-scoped). Small; planned for the next chunk unless you say otherwise.

## Next (chunk C continued)
- D19 sites 3 (System project rows/banners + purge-queue row), 4 (System keys list), 5b (sender claim skips deleting projects), 6 (SSE `bye project-deleted` at the next heartbeat), 7 (CLI restore re-apply filter): filters + one test per site.
- Orphan re-assignment in the sweep (if approved).
- C6 System OTLP row + project read `otlp` block (spans today, rejected per class, waiting for a root, Steward scope seen, install total and cap users, cost fallbacks, purge queue, root sweep last run).
- Then D (A12 fixtures recorded with the official exporters, A4 /otlp half, leaks + fuzz, A7 rows, bench).

## Fifth turn (chunk C finished, chunk D started) commits
- b903148 fix(console): router path-part limit 512 so 256-code-point session ids open their page (9.2) — `session-long-id` 3/3, red before the fix (all 3)
- 8936a14 feat(console): a late smaller root takes its trace's orphans in the writer; the sweep as backstop (9.2) — route test red before (orphan stayed under the bigger root); sweep crash-leftover test red before
- 07929c4 feat(console): a project being deleted is hidden from System, the webhook sender, live streams, content and restore (9.2) — breaks checked red: sender filter, SSE check, System site-3 filter, CLI restore filter
- a05743f feat(console): OTLP numbers on the project read and the System row, root sweep status (9.2) — `otlp-stats` 2/2
- c663c3b test(console): A12 — payloads recorded from the official OpenTelemetry JS exporters, four encodings (9.2) — `a12-otlp` 5/5; `contracts/otlp/v1/` (4 bodies, manifest, `record.mjs`, README)
- 6b088af test(console): A4 /otlp half; partialSuccess.rejectedSpans as the proto3 JSON int64 string (9.2) — `a4-otlp` 1/1
- 84488e8 fix(console): OTLP applies the released U+0000 / lone-surrogate rule instead of failing the batch (9.2) — found by the fuzz (15/1,000 mutations → 503 `22021`); route test red before
- 02bd17a test(console): OTLP leak scan and a 1,000-mutation fuzz (9.2) — `otlp-leaks` 2/2 (fuzz after the fix: 518 × 200, 482 × 400, 0 × 5xx)
- (this commit) Done-when 14: System lists the install total's users (`otlp-daily` 15/15) + this record

## Decisions (fifth turn)
- (owner) Deviation 1 of the fourth turn (Steward's "unpriced" stays unpriced) → plan build clarifications in chunk F.
- DEVIATION (released bug, owner-directed fix): `maxParamLength` 128 → **512**. Measured on find-my-way 9.10.2: the limit is compared with the DECODED path part's UTF-16 length (256 ASCII → 256; 256 `%` or `/` → 256 though 768 encoded; 256 CJK → 256 though 2,304 encoded; 256 emoji → 512 though 3,072 encoded). Zod 4 `.max(256)` counts code points, so `/v1/events` and OTLP store session ids of up to 512 UTF-16 units. The session page route also refuses ids over 256 code points itself (404, no query). Released tests whose expected answer changed: `framework-errors` (limit 128 → 512); `problem` (framework-error cases now use a 513-character part; the "reaches the route" case adds 129 and 512); `agents-v1` (a 129-character agent id now gets the handler's own `404 AGENT_NOT_FOUND` with no agent SQL instead of the framework's `404 NOT_FOUND`; a 513-character case keeps the framework answer). Nothing new is accepted: every 129–512 part still gets a refusal (401 before auth, or the route's own 404/400), because every route validates its own path parts (project ids ≤ 64, agent ids ≤ 128, hex/uuid ids, session ids ≤ 256 code points). A 257-emoji id (514 units) gets the framework's 404 problem (with request id), a 257-ASCII id the route's own 404. Break: limit back to 128.
- Two-root orphans (owner ruling): in the writer, in the late root's own transaction under the `otlp:` lock, when that root is now its trace's smallest, OTLP non-Steward spans of the trace whose parent was never stored (or that have none) and sit under another root move to it, then their descendants (chain loop) and their usage and content. The sweep does the same for the traces it visits (those with waiting rows): since the writer's move is atomic with the root insert, only rows written before this commit can need it. Breaks: drop the writer step; drop the sweep step.
- D19 sites 3–8: System redaction rows and webhook banners filter deleting projects; System keys add a purge-queue filter (keys are revoked anyway); System gains `projectPurge { projects[{ projectId, queuedAt, lastError }], waiting }` (S6); `webhooks/store.ts` project lookup filters `deleting_at`; the sender's claim skips projects in `project_purge`; SSE: a readable project queued since the stream opened ends it with `bye project-deleted` at the next heartbeat (streams opened after the queueing are untouched — they never saw it); CLI restore's tombstone re-apply skips deleting projects; content settings/read and the redaction-blame insert filter `deleting_at` (content of a deleting project is dropped like a missing project's).
- Project read gains `otlp { enabled, endpoint, spansToday, rejectedToday{invalid, projectCap, installCap}, contentDroppedToday, attrsTooDeepToday, waitingForRoot{spans, costUsd}, stewardScopeSeen (7 days), caps }`; System gains `otlp { enabled, caps, installToday, projects[top 100 by spans today; not deleting], rootSweep{lastRun, lastError, waiting} }`. The root sweeper is created in `main.ts` and handed to both the app (System) and the jobs leader.
- A12 fixtures: one TracerProvider with four BatchSpanProcessors (http/proto × plain/gzip) so every encoding carries the same 8 spans; no context manager is registered, so parents are passed as explicit contexts. Recorded with sdk-trace 3.2.0, exporters 0.303.0, Node 24.24.0.
- `partialSuccess.rejectedSpans` is now written as a decimal string in JSON (proto3 JSON maps int64 to a string; parsers accept both). Tests updated (`otlp-route`, `otlp-status`).
- Fuzz finding (my own 9.2 code, not released): U+0000 in an OTLP string failed the whole batch with 503 `22021` on every retry. The OTLP mapper now applies the released D17 rule (`ingest/poison.ts`): U+0000 or an unpaired surrogate in a matched value (span name, session id, agent id, status, model, provider) refuses that span `INVALID_EVENT` ("invalid text"); in free text (kept attributes, content) it becomes U+FFFD (counted in `counts.sanitized`, not yet surfaced). Break: skip the check.
- Leak scan covers the PG log by proof of setting: a statement trigger records `log_parameter_max_length_on_error` as seen by the writer's INSERT (`0`), so a failing statement logs no parameter values; the PG log file itself is not readable from SQL on CI.

## Next
- D4 `bench/otlp.ts` (cold and warm, 1× and 10×: ack p99, lock wait/hold, `/v1/events` re-sends without 40P01, purge of a 10× project-year).
- The `sanitized` count: add it to the OTLP numbers (System/ingest metrics) or drop the counter — to decide with D4.
- Then E (break round, mutations.json) and F (docs, plan record incl. the clarifications ruled so far, PR body, full suite).

## Sixth turn (D, E, F) commits
- c36439f `otlp_daily.sanitized` (U+FFFD count) on System and the project read; PG log probe (`probe-pg-log.md`: 0 planted hits, control 1)
- 023a968 `bench/otlp.ts`; the route logs the `otlp:` lock wait/hold per batch at debug level (numbers only)
- e868a01 break list (67) + runner, saved before the round
- 802f467 break round 67/67 red (round 1: 57/67; 2 equivalent mutants retargeted, 8 survivors killed by new tests); docs + CHANGELOG
- 1cfd6d9 plan: 9.2 implementation record + build clarifications (§7 items 5–6, §9 floor setting)
- 5a88cf1 two released tests follow 0010 (`web`: `/otlp` 404 is an OTLP Status now; `migrate-0005`: the API case migrates the full chain first)

## Bench (`bench-results.json`, Node 24.24.0, Postgres 17, this Mac; §14 targets)
| Leg | Seed | Result | Target | Met |
|---|---|---|---|---|
| cold ingest (4 writers × 11 batches × ~440–512 spans, 4 encodings, out-of-order roots) | small | ack p99 2,737 ms; lock wait p99 2,234; hold p50 223 / p99 1,337 | ack p99 ≤ 500 (reported) | no |
| warm ingest + doubled `/v1/events` re-sends | small | ack p99 252 ms; lock wait p99 199; hold p50 52 / p99 78; 7,867 spans/s; 0 × 40P01; 0 × 5xx | ≤ 500 | **yes** |
| cold ingest | full (1.54 M spans) | ack p99 2,956 ms; lock wait p99 2,524; hold p50 334 | reported | no |
| warm ingest + doubled | full | ack p99 4,722 ms; lock wait p99 4,081; hold p50 617 / p99 2,122; 476 spans/s; 0 × 40P01; 0 × 5xx | ≤ 500 | **no** |
| reads (runs list, trace 50, trace 5,000, seeded runs list) | full | p95 3.5 / 2.5 / 31.8 / 7.3 ms | ≤ 300 | yes |
| D19 purge of a 10× project-year (36.5 M spans + 3.65 M usage) | full | 2,009 batches, p50 17.6 ms, p95 3,111, p99 3,196, max 6,876 ms; total 628 s | each batch ≤ 1 s | **no** |
- Orphans after every run: 0.
- Not yet explained: the full-seed warm leg is ~19× slower than the small-seed warm leg (hold p50 617 vs 52 ms). Candidate causes to test: autovacuum/ANALYZE of the just-seeded 1.54 M-span table during the leg; a writer statement that scales with the table (EXPLAIN each under the seed). Not confirmed.
- Purge: early batches are fast (p50 18 ms) and late ones slow (s), consistent with `SELECT ctid … WHERE project_id = $1 LIMIT n` walking dead index entries left by earlier batches; candidate fix: keyset batches (`AND span_id > $last ORDER BY span_id`). Not confirmed.
- Bench databases left for the operator to drop (`b92_bench_*`, 4).

## Next
- Find and fix the two failing bench gates (warm ack p99 on the year seed; purge batch ≤ 1 s), re-run the full bench, record.
- PR body (after the bench is green).

## Seventh turn: the two failing bench gates — causes first
### Warm ingest on the full seed (ack p99 4,722 → 5,906 ms in the diagnosis run)
- Evidence (`bench-diagnosis.json`, `before_fix_full_diag`; `pg_stat_activity` sampled every 250 ms during the leg,
  auto_explain ≥ 100 ms): in the warm leg 182 of 194 samples show a backend running
  `UPDATE usage x SET run_id = s.run_id FROM spans s …` (the step that makes usage and content follow a moved span),
  and 557 backend-samples wait on the `otlp:` advisory lock behind it. auto_explain logged 78 of those UPDATEs over
  100 ms. Autovacuum ran (`spans` scanning heap, 157 samples) but only in `VacuumDelay`, blocking nobody. No
  `/v1/events` statement appears among the waits: the slowness is the OTLP writer, not the released writer waiting.
- `EXPLAIN (ANALYZE, BUFFERS)` of that UPDATE for 640 moved spans on the full seed: Nested Loop, inner
  `Index Scan using spans_pkey … Index Cond: (project_id = 'ot')` 38,656 rows × 640 loops, Rows Removed by Join
  Filter 24,739,840 — **5,066 ms**. After `ANALYZE spans, usage`: usage_pkey lookup, **3.9 ms**. Cause: statistics
  taken before the bench project had rows (`last_autoanalyze` older than the project's rows; autoanalyze waits for
  10 % of the 1.5 M-row table to change), so the planner estimated 1 row and the join scanned the whole project per
  moved row — the statement's cost grew with the project's size.
- Fix (`db1aaea`): the writer already knows each moved span's final run, so usage and content are updated from the
  `(span, run)` pairs (`unnest`), one primary-key lookup per row whatever the statistics say. Pinned by
  `test/otlp-stale-stats.test.ts` (statistics taken with the project empty, 10,000 waiting spans + usage, one root
  moves them): new form 246–260 ms, old form 6,261 ms → red at the 1 s bound. Break entry `d-repoint-usage-by-join`.
  The bench was NOT given a `VACUUM ANALYZE`: a new project in a large install has exactly these stale statistics.
- After the fix (`after_repoint_fix_full`): cold ack p99 **339 ms** (was 2,956), warm ack p99 **746 ms** (was 4,722),
  hold p50 106 ms (was 617). The warm gate (≤ 500) still fails; lock wait p99 647 ms — four writers queue on one
  project's lock. Diagnosis of the remainder in progress (auto_explain ≥ 40 ms run).

### Purge batches (p95 3.1 s, max 6.9 s)
- The "dead index entries" guess does **not** hold: the batch's plan is a `Seq Scan` (the project is most of the table),
  not an index scan (`probe-purge-batch*.sql` / `.out.txt`).
- What does hold (`probe-purge-late.sql` / `.out.txt`, 1 M other rows then 4 M project rows, scan from block 0): an
  early batch's seq scan reads 18,559 buffers before it has 20,000 rows (55.7 ms); after 3,000,000 rows are deleted,
  the next batch reads **72,095** buffers (73.4 ms) — every batch walks the pages of everything already deleted, so
  its cost grows with the rows deleted so far. At the 10× year (36.5 M rows ≈ 1 M+ pages) a batch that starts at block
  0 reads gigabytes: the bench's p95 3.1 s / max 6.9 s; synchronized scans (the next scan starting where the last
  stopped) explain why the p50 stayed 18 ms.
- A span_id keyset is **worse** with real (random) span ids (`probe-purge-run.sql`, 4 M rows): ctid form p50 30.7 /
  p95 55.6 / max 475 ms; span_id keyset p50 182 / p95 686 / max 1,234 ms (random heap pages per batch). The bench's
  sequential ids would have hidden this.
- Candidate fix (not built — owner question): a block cursor — each batch deletes the project's rows in the next
  fixed range of heap blocks (`ctid >= '(b,0)' AND ctid < '(b+K,0)'`, a TID Range Scan), the cursor stored in
  `project_purge` (0010 is unreleased); work per batch bounded by K blocks whatever was deleted before.
- Second full run after the fix (auto_explain ≥ 40 ms on): warm ack p99 **489.5 ms** (gate met), cold 842 ms. Of the
  86 statements over 40 ms, 83 are `pg_advisory_xact_lock` waits (queueing), max 756 ms; no writer statement over
  40 ms except three single ones. Two runs after the fix straddle the gate (746 / 490 ms): what is left is four
  writers queueing on one project's `otlp:` lock (hold p50 97–106 ms per ~500-span batch) on a Mac shared with
  another build. Not yet resolved: whether the gate is met reliably; next step is 3 runs on a quiet machine and a
  per-statement split of the ~100 ms hold.
- Break entry `d-repoint-usage-by-join` red (with `seed-skip-root-repoint`, `r3-skip-content-repoint` re-run: red).
- `docs/console.md`: the statement-logging note now names both writers (owner ruling).

## Eighth turn: purge block cursor, hold split, gate runs
### Purge: block cursor (`03d969b`)
- Each batch deletes the project's rows in the next 1,024 heap blocks of `spans`, then `usage`, then `content`
  (`ctid >= '(b,0)' AND ctid < '(b+1024,0)' AND project_id = $1`); the cursor (`project_purge.cursor_table`,
  `cursor_block`, added to the unreleased 0010) is saved in the batch's transaction. Then a final pass by
  `project_id` (20,000 rows at a time, every purge table) until 0, and only then the project row goes.
- EXPLAIN (`probe-tid-range.out.txt`, generic plan, full bench seed): spans and usage → `Tid Range Scan … TID Cond:
  ((ctid >= $2) AND (ctid < $3))`, 1,024 buffers read, 7.0 / 7.6 ms for a range with 35,792 rows of other projects;
  content (empty in the bench) → a 0-page Seq Scan; the unit test asserts the TID Range Scan for all three.
- Why 1,024: a batch reads at most 8 MiB sequentially and touches at most the rows on those pages; 7 ms measured for a
  full range; the 10× purge numbers are below.
- The root sweep visited every project with waiting spans, a purging one too (an UPDATE's new version can land behind
  the cursor): it now skips projects in `project_purge` (test red before the fix). Other writers: `/v1/events` and
  `/otlp` refuse the revoked keys; content routes, the CLI restore and the webhook sender already skip purging
  projects (07929c4).
- Tests: `project-purge-cursor.test.ts` (TID Range Scan ×3; restart resumes from the saved cursor; a batch failing at
  the cursor save rolls back its deletes; a straggler planted behind the cursor in spans and usage is deleted by the
  final pass before the project row goes; the sweep skips a purging project); `project-deleting.test.ts` adapted.
- Breaks: `d-purge-batch-without-block-cursor`, `d-purge-no-final-straggler-pass`,
  `d-purge-cursor-saved-outside-batch-tx`, `d-sweep-visits-purging-project` — all red; `r3-purge-without-statement-timeout`
  and `c-d19-list-shows-deleting` re-run red.

### Warm-gate hold split (full seed, warm leg, every statement logged; `bench-diagnosis.json` `hold_split_log_statements`)
56 batches, hold p50 93 ms / p99 142 ms; statements inside the hold, total ms (count, avg):
| Statement | Total | n | avg | max |
|---|---|---|---|---|
| parent-chain `UPDATE spans … FROM unnest(id, trace, run)` | 1,186 | 93 | 12.8 | 21.8 |
| late-smaller-root orphans `WITH smallest … UPDATE spans` | 862 | 53 | 16.3 | 32.7 |
| placeholder re-point `UPDATE spans … run_id = m.root` | 569 | 53 | 10.7 | 36.7 |
| `INSERT INTO spans` | 483 | 75 | 6.4 | 12.1 |
| `UPDATE usage … FROM unnest(span, run)` | 262 | 40 | 6.6 | 10.5 |
| parent lookup `SELECT span_id, run_id FROM spans` | 257 | 40 | 6.4 | 8.8 |
| `INSERT INTO usage` | 94 | 71 | 1.3 | 3.2 |
| COMMIT | 40 | 74 | 0.5 | 1.5 |
| all others | < 30 | | | |
Statements ≈ 68 ms of the ~93 ms p50 hold; the rest is Node-side work between statements. auto_explain (≥ 9 ms):
the three span UPDATEs spend most of their time in the Update node itself (480 rows: join 1.1 ms, update 8.7 ms;
1,440 rows: join 0.6 ms, update 18.2 ms) — writing new row versions of re-pointed spans and their index entries — not
in finding the rows. The join side still reads the project by `project_id` only (stale statistics again) but costs
≤ 1.4 ms at this size. The lock wait (p99 ~350 ms) is four writers queueing on one project's lock.

### Gate runs (pass rule: 3 full-bench runs, each warm ack p99 ≤ 500 ms)
| Run | Load avg (1/5/15 min) | Top CPU before the run | Cold ack p99 | Warm ack p99 | Warm wait p99 | Warm hold p50/p99 | Warm spans/s |
|---|---|---|---|---|---|---|---|
| 1 | 3.54 3.57 3.73 | agent helper 73 %, browser 37 %, WindowServer 34 %, a VM 23 % | 298 | **469** | 359 | 94 / 134 | 4,440 |
| 2 | 3.22 3.46 3.67 | browser 39 %, WindowServer 35 %, agent helper 29 % | 327 | **459** | 350 | 89 / 132 | 4,468 |
No build or test run besides the bench; the remaining load is this agent's own helper, a browser, the window server
and a VM. Both runs: 0 deadlocks, 0 × 5xx, 0 orphans, reads p95 ≤ 32.7 ms.

### Cold ingest (reported, §14)
Cause: the same re-point statement. Before the fix the cold leg's samples were 74 of 81 in `UPDATE usage … FROM spans`
(`bench-diagnosis.json` `before_fix_full_diag`), so cold paid the stale-statistics join (2,956 ms); there was no
separate first-connection or first-lock cost visible (connection setup and the `SET LOCAL` are < 1 ms; the price
import worker is not on the ingest path). After the fix cold ack p99 is 298–339 ms, below warm, because the project
holds fewer rows at the start (hold p50 58 vs 94 ms).
| 3 (+ 10× purge) | 3.48 3.52 3.65 | agent helper 73 %, browser 37 %, WindowServer 35 %, a VM 32 % | 299 | **469** | 360 | 91 / 138 | 4,437 |
Warm gate: **met in all three runs** (469 / 459 / 469 ms). Margin ~6 %.

### 10× purge re-run (run 3: 36.5 M spans + 3.65 M usage)
- 1,056 batches, p50 48.6 ms, p95 77.7, p99 86.9, **max 8,817 ms**; total 59 s (was 628 s). Gate (each batch ≤ 1 s):
  **not met**, by one batch.
- Cause (`probe-final-pass.out.txt`): the final pass. Its first statement on `spans` finds no stragglers but, with
  statistics from the seed (the project = 96 % of the table), plans a Seq Scan of the whole table: 976,387 blocks
  (7.6 GB) read to return 0 rows — 2,656 ms re-run on a warm cache, 8.8 s in the run. `usage`: 100,110 blocks, 265 ms.
  The block phase itself stayed under 87 ms at p99.
- Not fixed — the owner's design names "delete by `project_id`" for the final pass, and both ways to bound it change
  that design (open question): an index-ordered probe (`ORDER BY span_id` on `spans_pkey`) walks the 36.5 M dead index
  entries until vacuum has cleaned them; a second block-cursor sweep bounds every batch but is not "by `project_id`".

## Next
- Owner ruling on the final pass, then fix, re-run the 10× purge, record; the PR body only when every gate is met.

## Ninth turn: repeated sweeps (owner ruling: option 1)
- `5de184c`: sweeps over spans → usage → content in 1,024-block batches repeat until one deletes 0 rows and saw no
  write to the project (`project_purge.sweep_dirty`, set by statement-level triggers with transition tables on
  INSERT/UPDATE of the three tables — a straggler can land behind the cursor during an otherwise clean sweep, and only
  a marker sees it; a project not being purged matches no queue row). Then the small tables by `project_id`, then the
  project row. At most 5 sweeps per job run; then `PURGE_NOT_CLEAN` on the queue row, the project stays hidden, and
  `drain()` returns so the next run retries.
- Tests (`project-purge-cursor.test.ts`): a straggler planted behind the cursor in sweep 1 → sweep 2 deletes it,
  sweep 3 clean; a straggler during the first clean sweep → that sweep is dirty, sweep 3 deletes it, sweep 4 clean;
  never clean → `PURGE_NOT_CLEAN`, project still hidden, the next drain finishes; a write to a project not being
  purged leaves the queue alone.
- Breaks (all red): stop after one sweep unchecked, ignore writes during the sweep, free the id before a clean sweep,
  no sweep cap, deleted rows not counted, dirty trigger matching nothing; re-run red: block cursor removed, cursor
  saved outside the batch, sweep visits a purging project, purge timeout, and every re-point/sweep entry
  (`d-repoint-usage-by-join`, `seed-skip-root-repoint`, `r3-skip-content-repoint`, `seed-drop-otlp-lock`,
  `b-writer-orphan-step-dropped`, `b-sweep-orphan-step-dropped`). "No final straggler pass" was dropped (replaced).
  Totals: **77/77 red** (`breaks-results.json`).
- Server full suite, Node 24.24.0: **136 files, 1,331 tests, green**; tsc clean (run during the purge seed, after the
  bench's ingest legs had finished).
- Run 4 (full bench + 10× purge): warm ack p99 465 ms (gate met, 4 of 4 runs); purge 2,112 batches, p50 17 / p95 75 /
  p99 89 ms, **max 3,684 ms** — gate not met. Cause (`probe-cascade.out.txt`): the final batch deletes the project row,
  and the released `ON DELETE CASCADE` runs `DELETE FROM ONLY spans WHERE project_id = $1` as a Seq Scan of the whole
  table (976,387 blocks, 2,888 ms re-measured; usage takes a bitmap index scan, 0.5 ms) though no row is left.
- PR body: drafted (`pr-body.draft.md`, bench line open); not final while the purge gate fails.

## Tenth turn: trigger cost, cascade, vacuum wait
### Trigger cost on the released /v1/events writer (`trigger-cost/`; `bench/ingest.ts` 200 × 200 events on the full seed)
The first 6 runs were void: the database they used was migrated before the triggers existed (the "off" runs failed
to disable a missing trigger), so on and off were the same. Redone on a full-seed database brought to the current 0010
with `probe-trigger-cost-setup.sql` (the function and triggers byte-identical to the migration's):
| | p99 runs (ms) | mean p99 | events/s runs | mean events/s |
|---|---|---|---|---|
| triggers on | 30.1, 26.8, 25.0, 24.9 | 26.7 | 10,498, 10,160, 9,949, 10,309 | 10,229 |
| triggers off | 25.0, 23.6, 29.9, 28.9 | 26.9 | 10,928, 10,113, 9,840, 10,350 | 10,308 |
Difference: p99 −0.6 %, throughput −0.8 % (both inside the run-to-run spread, under the 5 % bound). Per statement
(every statement logged, one run each): the trigger function 600 calls, 7.5 ms in total (0.04 ms per batch);
`INSERT INTO spans` 2.56 vs 2.48 ms per batch (transition table included); `INSERT INTO usage` 0.99 vs 0.99 ms.
Machine load avg 3.0–3.2 during these runs.

### The cascade right after the sweeps, no vacuum (`bench/purge-cascade.ts`, `probe-cascade-small.jsonl`)
Full seed, autovacuum switched off on the three tables for the probe (and reset after):
| Purged rows | Dead tuples in spans before the delete | Project row delete (cascade) |
|---|---|---|
| 220,000 | 2.2 M / 2.4 M | 135 / 130 ms |
| 2,200,000 | 4.6 M / 6.6 M | 174 / 201 ms |
| 40,150,000 (10× year, run 4) | 36.5 M | 2,888–3,684 ms |
Both small cases ≤ 1 s → rule: a purge that deleted at most 2,000,000 rows (`NO_WAIT_ROWS`, counted exactly in
`project_purge.purged_rows`) frees the id at once; above that the project row waits for a vacuum (auto or manual) of
spans, usage and content that finished after the clean sweep started. Waiting: System `projectPurge.projects[].state =
'waiting_for_database_cleanup'`, the id stays reserved (409). After 1 hour of waiting the purge runs `VACUUM (ANALYZE)`
itself on its own connection (deviation: the ruling made this fallback conditional on the small cases failing; it is
kept because one project's rows may never reach a big table's autovacuum threshold, and then the id would stay
reserved for ever).
- Found by the new System assertion: the not-clean code `PURGE_NOT_CLEAN` did not match System's error-code pattern
  (the read would have failed); now `EPURGE_NOT_CLEAN`.
- Breaks (all red): delete the project row before vacuum, any old vacuum counts, no vacuum fallback, System hides the
  waiting state, sweep start not reset (green first → new test "a vacuum that finished before the clean sweep started
  does not count" → red). "Deletes without waiting at 2 M rows" not added: the 2 M case does not wait.
- Server full suite, Node 24.24.0: 136 files, 1,334 tests, green; tsc clean (System's schema changed, so the full suite).
- Run 5 (full bench + 10× purge with the vacuum wait; load avg 6.28 5.42 4.63 at the start — this agent's helper,
  a browser, the window server, a VM and a python process): warm ack p99 **478 ms**, cold 374 ms, 0 deadlocks / 5xx /
  orphans, reads p95 ≤ 33.3 ms. Purge 2,113 batches, p50 15 / p95 77 / p99 101 ms, **max 229 ms**, project row delete
  20 ms, total 113 s including the bench's 48.6 s `VACUUM (ANALYZE)` stand-in for autovacuum. **Every §14 gate met.**
- Breaks: 82/82 red (`breaks-results.json`).

## Eleventh turn: owner review (rebased on 9.1 at 8bf5d0c)
### 1. The fallback VACUUM and roles (`0aa2a2e`)
- As deployed, the Console's role (`steward_console`: LOGIN CREATEDB NOSUPERUSER; the Compose init script and the
  documented `CREATE ROLE` make it the database owner) migrates at boot, so it owns every table and its VACUUM vacuums.
  `test/project-purge-role.test.ts` runs the purge as such a role (`createRoleDb`): all three tables vacuumed, id freed.
- A role that owns neither the tables nor the database (granted DML only) gets a WARNING and the tables are skipped;
  the purge waited silently (that test failed first). Fix, the same on PostgreSQL 13–17 (no reliance on PG 17's
  MAINTAIN): after its own VACUUM the purge re-checks "a vacuum finished since the clean sweep started"; if not, it
  stores `EPURGE_VACUUM_DENIED` on `project_purge`, tries again an hour later, and System shows the project as
  `needs_manual_vacuum`; docs say to run `VACUUM (ANALYZE) spans, usage, content;` as the owner (the next job run then
  frees the id — tested). Breaks: `e-purge-vacuum-result-unchecked`, `e-system-no-manual-vacuum-state` red; 84/84.
- 0010's header now describes the block cursor, sweeps, vacuum wait and error codes, and no longer claims "no index
  build" (the partial index `spans_otlp_waiting` reads all of `spans` once at migration).

### 2. Hostile OTLP bodies on the main thread (probe only, nothing changed; `probe-decode-block.txt`)
`bench/otlp-decode-block.ts --write` builds the bodies (10,000 spans; tiny attributes, or arrays nested 31 deep);
`bench/otlp-decode-file.ts` decodes one in a fresh Node 24.24.0 process with the default heap (4,288 MB), 3 runs each.
Block = decode + map (both synchronous), loop delay = `monitorEventLoopDelay` max.
| Body | Bytes | Attributes | Decode ms | Map ms | Loop delay max ms | Heap MB |
|---|---|---|---|---|---|---|
| JSON tiny attrs, ~4 MiB | 4,424,369 | 68,271 | 22 | 22 | 53 | 16 |
| protobuf tiny attrs, ~4 MiB | 4,062,008 | 320,181 | 157–162 | 10 | 176–181 | 146 |
| JSON deep arrays, ~4 MiB | 4,431,086 | 2,863 | 31–32 | 19 | 58–59 | 19 |
| protobuf deep arrays, ~3 MiB | 3,063,942 | 17,955 | 196–203 | 10 | 214–227 | 344–348 |
| JSON tiny attrs, ~64 MiB | 68,862,834 | 1,723,917 | 384–396 | 38–42 | 434–443 | 188 |
| protobuf tiny attrs, ~64 MiB | 67,042,932 | 6,100,265 | 2,118–2,289 | 11 | 2,137–2,311 | 2,135 |
| JSON deep arrays, ~64 MiB | 67,338,401 | 72,305 | 627–655 | 26 | 661–689 | 431 |
| protobuf deep arrays, ~61 MiB | 64,213,857 | 468,190 | — | — | — | **heap out of memory: the process aborts (3 of 3)** |
The JSON bodies came out 2.6–5.5 % over the nominal size (the size estimate in the builder); the protobuf ones at or
under it. The protobuf deep shape costs ~115 bytes of heap per body byte (3 MB → 344 MB), so one such body of about
37 MB, or about a dozen concurrent 3–4 MB ones, reaches the default heap limit.

## Twelfth turn: the decode pool (owner ruling)
- `b62b1f8`: `src/otlp/decode-pool.ts` + `decode-worker.ts`. 2 persistent workers (`min(2, availableParallelism())`;
  this Mac has 10 cores → 2), started on the first batch; a queue of 16; old-generation limit
  max(256, ⌈2 × peak(cap)⌉) MB + 32 MB young generation. Legitimate heap (`probe-legit-heap.txt`, A12 spans scaled;
  peak with garbage / live): 4 MiB JSON 49/23, protobuf 103/27 MB; 64 MiB JSON 228/141, protobuf 320/281 MB (the 4 MiB
  protobuf body holds 15,638 spans and the 64 MiB ones 120k–250k, so their spans are refused by the 10,000-span rule;
  the decode cost is what was measured). Limit 256 MB at 4 MiB, 293 at 16, 640 at 64.
- The worker loads through `tsx` (`execArgv: ['--import', 'tsx']`): the generated protobuf files declare TypeScript
  enums, which plain type stripping refuses (`ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX`); tsx is a runtime dependency and the
  image already runs the Console under it.
- `test/otlp-decode-pool.test.ts`: the 64 MB nested-array protobuf → 413 with the message, `outOfMemory` 1 on System,
  the next batch 200, event-loop delay p99 12.8 ms (max 14.0); twelve 3 MB ones at once at the default cap → 12 × 413,
  p99 12.5–14.6 ms; a pool of 1 with a queue of 2 and 6 batches at once → 3 × 503 + Retry-After 5, `queueFull` 3.
- Breaks (red): decode on the main thread (the test process dies: red by failed file), no memory limit, unbounded queue,
  worker crash kills the process (red by hang). 88/88.
- Bench run 6 (decode pool): warm ack p99 **463 ms** (gate met), cold 297 ms, 0 deadlocks / 5xx / orphans, reads
  p95 ≤ 30.4 ms; load avg 3.57.
- Server full suite, Node 24.24.0: 138 files, 1,341 tests, green; tsc clean.
