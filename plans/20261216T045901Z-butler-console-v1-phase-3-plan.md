# Steward Console — phase 3 stage plan (read API, live view, web app, monitoring, System page, published image)

- Arc plan (source of the phase, its order and its contracts): `plans/20261216T045901Z-butler-console-v1-plan.md` §3 (phase 3 row: "People can log in and see runs"; PRs 3.1 read API + SSE + bench · 3.2 `console/web` shell + account and admin screens · 3.3 monitoring screens + System page · 3.4 image publish workflow + docs; closes A2, re-runs A3 and A7), §4 (E1–E41), §5.5/§5.6, §6, §7, the phase 1 implementation records and the "Phase 1 handoff (§5.12)" notes. Review of the arc: `reviews/20261216T045901Z-butler-console-v1-plan-review.md`.
- Where this plan lives, and why: the `hms-plan-from-brainstorm` arc reference says "an arc plan fixes the order, the contracts between phases and the done-when per phase; **each build phase gets its own stage plan and review later**". Phase 1's stage plan sat in the arc file as §5 because the arc and phase 1 were written together; that file is now 1,042 lines with five implementation records. This phase therefore gets its own stem-matched file, `plans/20261216T045901Z-butler-console-v1-phase-3-plan.md`, with its review at `reviews/20261216T045901Z-butler-console-v1-phase-3-plan-review.md`; the arc's §3.2 phase-3 row gets a pointer to it in the same docs commit.
- Approved design: `docs/design/20261216T092837Z-steward-console.md` rev 2 + ADRs `docs/adr/0001`–`0006`. This plan cites it; where it departs from it (or from the `ui-design-system` gate), §1a lists each deviation with its reason, for the owner to confirm at approval.
- Picked UI (phase 2): the sketch round on branch `console/2-sketches` (commits `ce19a1a`, `450bd88`), files referenced here by their repo-relative paths `sketches/console/…` (they land as a docs commit in PR 3.2, arc §3.2). Owner's decision, recorded in `sketches/console/README.md` "Open questions for the owner": **variant A with token sheet A**; everything A draws counts as accepted (run peek drawer, Errors grouping, "Next error", per-key ingest health, System banners, the "Reset password" CLI hint); B-only items dropped; audit filters are in the contract but not drawn, so not built; later destinations hidden; plain SVG charts (no chart library).
- Created 2026-12-18 (WIB). Repo `MainActorDev/steward`. Premises read on `origin/main` @ `25f55c9`, toolchain facts on `b7d555c` (PR #26: TypeScript **6.0.3** repo-wide, Vitest **5.1.2**, vue-tsc **3.4.2**, `@types/better-sqlite3` 9.6.0); branch `console/3.1-read-api` is now rebased on `b7d555c` (the code under `console/server` is the same in both). The plan targets the `b7d555c` toolchain only (owner, 2026-12-18: "no need to plan for TS 5.9 anymore").
- Status: **r4 — Draft** after the reviewer's r3 diff check (22 of 23 r2 findings closed; new N1–N6, no High). N1–N6 are fixed here ("Response to r3 diff check" at the end of the review file). Waiting for the owner's plan approval: the decisions listed in §17 and the dependency OK in §14.
- Evidence: `research/20261218-console-phase3-premises/` (`README.md` = the results with numbers, `MANIFEST.sha256`). Every probe there is **a model of the seam, not the seam**; each stage re-tests the real code.

## 1. Decisions this plan builds on

Confirmed (owner):

| # | Decision | Source | Binds |
|---|---|---|---|
| C3, C4, C8, C10, C11 | open source; accounts (admin changes, member views everything, logins off only on loopback); sizing ~10 projects / ~100 runs a day; TypeScript + PostgreSQL 17; hard budget fails open | arc §1 | all stages |
| C12 | arc plan r3 approved; phase-1 dependencies OK'd | arc §1 | — |
| S1 | Sketch **variant A + sheet A** is the 1:1 spec, chrome included; everything A draws is accepted; B-only items dropped; audit filters not built | owner, 2026-12-18, `sketches/console/README.md` | 3.2, 3.3 |
| S2 | Later destinations (Approvals, Budgets, Agents, Evals, run Content tab, OTLP/serve keys box) are **hidden** in the phase-3 build; one nav registry switches each on in its phase | same (question 2, taken as suggested; "the owner can still reverse") | 3.2, 3.3 |
| S3 | Charts are plain SVG components; no chart library in phase 3 (revisit at G7) | same (question 3, taken as suggested) | 3.3 |
| T1 | Toolchain is TypeScript 6.0.3, Vitest 5.1.2, vue-tsc 3.4.x (no TS 5.9 path) | owner, 2026-12-18, chat | 3.1–3.4 |

Decided by the assistant under the owner's standing build authority; the owner may reverse any of them at plan approval (D1, D3, D6, D7 and D8 settle the r2 reviewer's owner questions 1–5; D9 and D10 settle the r3 diff check's questions 1 and 3; D2, D4, D5 were r2 defaults the reviews did not question). §17 lists them for confirmation:

| # | Decision | Gates |
|---|---|---|
| D1 | The **Runs list shows top-level runs**: a run is a **child only when its parent span is stored and is a `run` or `tool` span**; every other run is a row (no parent, a workflow parent, or a parent the Console never received: the app's own tracing span via `TraceContext`, or a tool span the exporter dropped). A child that arrives before its parent shows as a row until the parent arrives, then folds into it. A row's calls, tokens and cost **include its sub-runs** (the numbers the trace header shows). Evidence: `out/r3-read-queries.md` §1–2 (7/7 cases; page 1 heavy p50 0.51 ms). | 3.1 runs route, 3.3 runs screen |
| D2 | Build **what sketch A draws**, not the screen contract's undrawn extras; the full list is §10.7 "Undrawn, not built" (M7). Errors fixed at "last 24 h". | 3.1, 3.2, 3.3 |
| D3 | **No Storybook in phase 3** (a deviation from the `ui-design-system` G3 gate, §1a V3: waived in `docs/design-system/debt.md`; component docs in `docs/design-system/components.md`). The component state matrix is covered by Playwright pages + axe on the real server; states come from Playwright fixtures (`page.route()` stubs for empty/loading/error and the drawn extra states; the real seeded server for normal, member and logins off), so no test-only route ships (§10.8 G3/G4); composites are also mounted per state with `@vue/test-utils`. Revisit if the component set grows past what pages cover. | 3.2 |
| D4 | Published image tags: **`0.1.0`-style versions plus `0.1`, `edge` from `main`, `sha-<commit>`; no `latest`** (installs pin a version); first release `console-v0.1.0` after 3.4 merges | 3.4 |
| D5 | Images for **linux/amd64 and linux/arm64** | 3.4 |
| D6 | **No table library in phase 3** (a deviation from the design's Stack row, §1a V2). Plain tables; the trace tree is a flattened list of expanded rows rendered as an APG treegrid of `div`s (as the sketch, `blocks.js:121-134`). A table library comes back with the first table that needs sorting, column options or virtualised rows. Evidence: `out/r3-sidebar.txt` (tree), `out/r3-web-build.txt` (376.11 kB JS). | 3.2, 3.3 |
| D7 | **Errors page counts each failure once, at the span that failed**: model and tool spans with status `error` or `denied`; a run or workflow failure gets its own row only when no span of its subtree carries the same code; `ABORTED` (a stop the app asked for) is not an error, it is the run's "aborted" status. Evidence: `out/r3-errors-fold.md` (`errors.jsonl` 5 → 3 rows, `denied.jsonl` 3 → 2). | 3.1 errors route, 3.3 |
| D8 | **The sidebar is sketch A exactly**: 232 px (the `sidebar` token), docked from 1024 px, an off-canvas drawer below, **no** Ctrl/⌘+B shortcut, **no** `sidebar_state` cookie; the shadcn-vue copy is edited and the edits recorded in `PROVENANCE.md`. Evidence: `out/r3-sidebar.txt`. | 3.2 |
| D9 | **One browser-wide live stream for all projects** (N1; a deviation from the design's API surface, §1a V1): `GET /api/live` sends `runs` events of every project the session can read, each carrying its project id; the browser holds one Web Lock and one `BroadcastChannel`, both named `steward-live`; each tab keeps the events of the project it shows. Evidence: `out/r4-live-all-projects.txt` (7 tabs on 7 projects over HTTP/1.1: 1 stream, no timeout); the r3 per-project lock gave 6 streams and hung tabs 6 and 7 (`out/r4-live-review.replay.txt`). | 3.1 live route, 3.3 live client |
| D10 | **`vue-router` 4.6.5** (N5), as arc §6 proposed: one dependency (`@vue/devtools-api`) instead of 5.7.5's sixteen (file-routing build tooling phase 3 does not use); builds and renders under the strict CSP (`out/r4-web-build.txt`, `out/r4-csp.strict.txt`). | 3.2 |

## 1a. Deviations from the approved design and the UI gate

Each is decided by the assistant under the owner's standing build authority and listed in §17 for the owner to confirm at approval; the design document and the skill are not edited by this plan.

| # | Source says | Phase 3 builds | Reason | Recorded |
|---|---|---|---|---|
| V1 | Design §API surface (`docs/design/20261216T092837Z-steward-console.md:263`): `GET /api/projects/:id/live` (SSE) | `GET /api/live` (SSE, member): one stream per browser for **all** projects the session can read; every `runs` event names its project (D9, P9, P26) | One stream per project hangs the browser at six projects in tabs on a plain-HTTP/1.1 install (logins off, no Caddy): six streams use all six connections to the host, the sixth tab's API calls and the seventh tab's page load time out (`out/r4-live-review.replay.txt`); one stream per browser does not (`out/r4-live-all-projects.txt`). The owner runs ~10 projects. Also keeps the 200-stream cap per browser, not per project tab | D9; §8 route table; §9.6 |
| V2 | Design §Stack, UI row (`…steward-console.md:113`): "… TanStack Table …" | no table library (D6): plain tables; the trace tree is our own APG treegrid over a flatten of expanded rows | Phase 3 has no sorting, column options or virtual rows; the tree is ~20 lines; a `role` on shadcn-vue's `Table` lands on its wrapper (axe failure), so the treegrid is `div`s as the sketch draws it (`out/r3-sidebar.txt`, `out/r3-csp.strict.txt`); 28 kB less JS. A table library returns with the first table that needs sorting, column options or virtualising | D6; P17 |
| V3 | `ui-design-system` gate G3 (`references/verification-gate.md`): "typecheck, build, Storybook `addon-vitest` with `a11y: { test: 'error' }`"; the skill also asks for per-component stories with a doc page | no Storybook (D3): G3 = `vue-tsc` + Vitest with `@vue/test-utils` (each composite in each state) + `vite build`; per-state accessibility, contrast and visuals run in G4/G5 on real pages; component docs (when to use, states, keyboard map, the sketch reference) in `docs/design-system/components.md` | ~20 composites, each used on real pages that G4 already sweeps at 4 widths × 2 themes × every drawn state with axe; Storybook would add 4 packages plus browser-mode Vitest and a second rendering harness for the same states | D3; a G3 waiver row in `docs/design-system/debt.md` in stage 3.2 (§10.2-3: file `console/web`, rule "G3 Storybook addon-vitest a11y", reason as here, owner, date) |
| — | Arc §6 proposed `vue-router` 4.x | 4.6.5 (D10) | r3's 5.7.5 departure is withdrawn | no deviation |

Standing rules (arc §1, `butler` skill): one stage = one branch = one PR from a fresh `origin/main`; Steward's owner gave standing merge permission after the agent's own diff review and green CI on the PR head; no new dependency without the owner's OK (§14); Steward ships generic mechanisms only.

## 2. Verified facts (code @ `25f55c9`, toolchain @ `b7d555c`) and probe results

Code (read for this plan; `file:line`):
- Routes today: `/api/auth/*`, `/api/users*`, `/api/sessions/revoke-all`, `/api/audit` (`console/server/src/accounts/routes.ts:62-212`); `/api/projects*`, keys (`console/server/src/projects/routes.ts:32-106`); `/v1/events` (`src/ingest/route.ts`); `/healthz`, `/readyz` (`src/app.ts:151-152`). **No read route for spans or usage exists** (`grep -rln "FROM spans\|FROM usage" console/server/src` → only `jobs/retention.ts`, which deletes; `projects/projects.ts` counts rows per table by name and `ingest/write.ts` inserts).
- Every `/api` route must declare `config.role` (`public | session | member | admin`); `onRoute` throws otherwise (`src/app.ts:97-104`, `src/http/roles.ts:7-17`). One `onRequest` hook runs the logins-off Host check (421 on `/api` only, `src/http/local-host.ts:24`), CSRF (state-changing only, `src/http/csrf.ts:8-22`), the session lookup and the role check (`src/app.ts:126-148`). Unknown URLs answer 404 problem JSON (`src/app.ts:113-116`): today there is no static file serving and no SPA fallback.
- Problem bodies carry `{ type, title, status, code, detail? }` but **no request id** (`src/http/problem.ts:26-28`), although every request has one (`genReqId: randomUUID`, `src/app.ts:91`) and audit rows store it. The sketch's error block shows "request <id>" (`sketches/console/src/core.js:134`).
- `spans`: start rows are written with `status = 'open'` and `ended_at NULL`; an end writes every field but `received_at`, and sets `started_at = ts − ms` (`src/ingest/write.ts:58-68`). `runId` is the run span's own span id (`src/telemetry/events.ts:23-24`). The run span's start `ts` is the emit time (`src/telemetry/hooks.ts:86`), its end's `ts − ms` is the `RunSpan` construction time (`hooks.ts:181,229`), so a run's `started_at` can move **earlier** by the gap between the two when its end arrives.
- Real fixture shapes (`contracts/events/v1/spawn.jsonl`, `workflow-pause-resume.jsonl`): a spawned child run has its own `runId`, the parent run's **tool span** as `parentSpanId` (or the parent's run span, the SDK default for a child started outside a tool, `src/telemetry/hooks.ts:211`), the same `traceId`, and its own `sessionId`; a workflow is a `workflow` span (trace root, `runId` = its own id) with stage runs whose parent is the workflow span and which share the workflow's `sessionId`; a resumed workflow is a **second** workflow span in the same trace and session.
- Indexes today (`migrations/0002_telemetry.sql`): `spans_runs (project_id, started_at DESC, span_id) WHERE kind = 'run'`, `spans_trace (project_id, trace_id)`, `spans_session (project_id, session_id)`, `spans_received (project_id, received_at)`, `usage_received (project_id, received_at)`, `usage_run (project_id, run_id)`; usage PK `(project_id, span_id)`.
- Ingest bounds that the read side can rely on: `sessionId` ≤ 256, `agent.id` ≤ 128, `name` ≤ 512, `status` ≤ 32, `errorCode` ≤ 128 characters (`src/ingest/schema.ts:10-23`).
- Keys list today returns no ingest health (`src/projects/keys.ts:32-41`: `id, projectId, label, scope, createdBy, createdAt, lastUsedAt, revokedAt`), while `project_keys` holds `exporter_stats` (per instance `{ dropped, rejected, sdkVersion, at }`), `rejected_total`, `skew_ms`, `skew_seen_at` (`migrations/0001_accounts_projects.sql`, arc E6/E34).
- Projects list returns no last-event time or key count (`src/projects/projects.ts:15-16`). `DELETE /api/projects/:id` returns the row counts only **after** deleting (`src/projects/routes.ts:68-81`); the sketch's delete dialog shows them **before** ("This deletes … 318,220 spans, 97,402 cost rows, 3 keys", `sketches/console/src/admin.js:113`).
- Jobs: `job_runs (job, started_at, ended_at, result, duration_ms, details)`; the backup's `details.freeBytes` comes from `statfsSync` (`src/jobs/backup.ts:29-30,55-57`); `lastSlot(now, hour, minute, day)` exists, a "next slot" function does not (`src/jobs/schedule.ts:19-27`).
- Loop error codes: `BUDGET_EXCEEDED`, `ABORTED`, `TOOL_CALL_INVALID`, `PROVIDER_TIMEOUT`, `PROVIDER_FAILED` (`src/loop.ts:20-25`); others in the SDK source include `HOOK_DENIED`, `TOOL_THREW`, `TOOL_ARGS_INVALID`, `TOOL_UNKNOWN`, `PROVIDER_UNAVAILABLE`, `PROVIDER_BAD_REQUEST`, `LOOP_FAILED` (`grep -rhoE` over `src/loop.ts src/tools.ts src/provider/*.ts`).
- Deploy today: the image runs TypeScript through tsx, has no web build, and Compose builds it locally (`console/deploy/Dockerfile`, `compose.yml:28-30` `image: steward-console:local`); Caddy sets `Content-Security-Policy "default-src 'self'"` and `encode zstd gzip` for everything (`console/deploy/Caddyfile`). CI: `check` (SDK, Node 24.12.0) and `console` (Node 24.24.0, Postgres 17 action, image build + Compose smoke) jobs; actions referenced by major tag except the pinned Postgres action (`.github/workflows/check.yml` @ `b7d555c`).
- `@fastify/static` **11.0.0** is already in the lockfile as a root **runtime** dependency (used by `demo/`, `package.json:20`, under `dependencies`); `fastify` is 5.12.9.
- A run can point at a parent span the Console never stores: `TraceContext` takes any 16-hex `parentSpanId`/`traceId` from the app (`src/telemetry/hooks.ts:162-171,186`, exported from `src/index.ts:12`), and the exporter can drop or the Console reject the parent tool span (queue full, `TOO_LARGE`).
- One trace id can hold many runs (an app reusing its `traceId` through `TraceContext`; a workflow resumed many times), so "every span of the trace" is not bounded by one run.
- The ingest schema accepts a fractional `ms` (`src/ingest/schema.ts:25`), so `started_at = ts − ms` can carry sub-millisecond digits (review replay §2: `.110654`).
- Key health is sticky: `skew_ms` is signed and kept until a later flagged batch (`COALESCE(new, old)`), `exporter_stats.<instance>.dropped` is a per-process running maximum (`src/ingest/write.ts:116-133`).
- The job scheduler (`src/jobs/schedule.ts:33-55`, `isDue`) retries a stale backup when the last attempt is more than 1 h old and a stale restore check after 6 h; with backups off neither runs. `serve` takes a pre-migration dump and starts the jobs on every start (`src/main.ts:52-62`); the daily dump file is named by date only and pruned by name (`src/jobs/backup.ts:18,34,54`).
- `/v1` refusals (401 key, 429 bucket, 413/415) are answered by `onRequest` hooks before the ingest handler runs (`src/app.ts:160-171`, `src/ingest/hooks.ts`); problems are sent from four places: the `/api` error handler (`app.ts:106`), the `/v1` scope's handler (`:161`), the not-found handler (`:113`) and, from 3.1, the live route's refusals before the hijack.

Probe results (numbers copied from `research/20261218-console-phase3-premises/out/`; laptop, PostgreSQL 17.12 seeded with one year at the owner's volume: 1,539,880 spans, 524,613 usage rows, heavy project 326,820 spans):

| Premise | Result | Changed the plan |
|---|---|---|
| Runs page with the "top-level" rule written as `EXISTS` | heavy project p50 96.80 ms (parallel seq scan of `spans`); as a scalar sub-select per row: p50 0.43 ms, p95 0.50 ms | **yes** (P3: the scalar form, plus an A2 guard) |
| Per-run counts for a 50-run page | every span of the 50 traces (4,080 rows) 10.24 ms; grouped per run in SQL 2.19 ms; usage by model-span PK 10.47 ms vs by `run_id` 0.78 ms | **yes** (P4) |
| Usage page and session totals | p50 30 d by day × model × agent 25.42 → 6.55 ms, 90 d 49.95 → 32.98 ms with `usage (project_id, ts)`; usage of 50 sessions 8.97 → 1.09 ms with `usage (project_id, session_id)`; without them the reads scan the project's whole (kept-forever) usage | **yes** (migration 0004) |
| Everything else (trace, running now, errors 24 h/30 d, System, projects, delete preview) | ≤ 12 ms p95 with today's indexes (highest: delete preview 11.84 ms) | no |
| Cursor precision | integer `ms` values store whole milliseconds (0 of 200,000 off), but a fractional `ms` stores sub-millisecond digits; a millisecond cursor **skips** a row at `.123000` after a cursor row at `.123456`, a microsecond cursor does not | **yes** (P5: microsecond cursor; OTLP in phase 9 carries nanoseconds) |
| SSE on Fastify 5.12.9 | hijacked stream, 200 cap with 503 + `Retry-After`, slot freed on disconnect, heartbeat session re-check, Last-Event-ID echoed without replay, shutdown: 15/15 pass; mutations red as listed in §9.10 | yes (P8–P10) |
| SSE through Caddy 2.11.9 with `encode zstd gzip` | with `Cache-Control: no-store, no-transform` (r3; r2 probed `no-cache, no-transform`): 15/15, event in 1 ms, uncompressed; **without `no-transform`: zstd-compressed and the event never arrives within 3 s** | **yes** (P9: `no-transform` is load-bearing; smoke test through Caddy) |
| `app.close()` with open streams | with a `preClose` hook ending streams: closes in ms; without it: still open after 5 s | **yes** (P10) |
| shadcn-vue 2.9.0 CLI on Tailwind v4 | `init -d` writes a Google Fonts `@import` (and `add` re-adds it), `@import "shadcn-vue/tailwind.css"`, utils from the `cn` package, and adds `shadcn-vue` + `cn` to `dependencies`; `add sonner` adds `vue-sonner` | **yes** (P15) |
| Copied components under the repo's `exactOptionalPropertyTypes` | 61 errors (59 TS2379, 2 TS2769) with vue-tsc 3.4.2 on TS 6.0.3; 0 with the flag off; TS 6 refuses `baseUrl` (TS5101) | **yes** (P16) |
| TanStack Table 9.3.1 (r2) | builds with the v9 API, but phase 3 uses none of its table features | **yes** (D6: no table library; r3 build without it: JS 376.11 kB / 120.74 kB gzip, `vue-tsc` 0) |
| Build | `vue-tsc --noEmit` 0 and `vite build` 0 on Node 24.24.0 and 24.12.0; vue-router 5.7.5 (r2) and 4.6.5 (r4) + TanStack Query render (vue-demi's install script not run) | no |
| `@fastify/static` 11.0.0 | `setHeaders(reply, path, stat)` (v10's `res.setHeader` → 500); SPA fallback, immutable assets, 404 for missing assets and unknown `/api`: pass | yes (P13) |
| CSP | reka-ui 2.12.0 `Select` injects a `<style>` element (1 violation under `default-src 'self'`); with a **native `<select>`** (what sketch A draws) and no web font: `default-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'self'` → **0 violations** opening Dialog, DropdownMenu, Popover + Command, Tooltip, Sheet, the select, vue-sonner, off-canvas Sidebar; axe 4.14.1 (`wcag2a…wcag22aa`) 0 serious/critical | **yes** (P12, P14) |
| Top-level rule (r3, H1) | r2 rule lists a run under the app's own span or under a lost tool span **0** times; r3 rule (child only under a stored `run`/`tool` span) lists both, hides true children, folds a lost-parent run when its parent arrives (7/7); page 1 heavy p50 0.51 / p95 0.89 ms, typical 0.40 / 0.47 ms, same index plan | **yes** (D1, P2, P3) |
| Keyset bound (r3, L1) | "Older" after 2,000 runs: OR-form 0.99 / 1.36 ms with 2,443 rows filtered; with `started_at <= $t` added 0.51 / 0.57 ms, 17 filtered, bound in the Index Cond | **yes** (P6) |
| Trace read in a shared trace (r3, M2) | one trace with 362 runs / 25,250 spans: r2 read returned **0** of the newest run's 34 spans; r3 read (run spans → subtree ids → those spans) all 34, 4.84 + 5.41 ms p50 | **yes** (§9.5 trace) |
| Errors once (r3, M1) | contract fixtures: `errors.jsonl` 5 → 3 rows, `denied.jsonl` 3 → 2; heavy 24 h grouped spans 0.31 ms, 30 d 11.99 / 33.62 ms | **yes** (D7) |
| Live view in a browser (r3, M5) | HTTP/1.1, one `EventSource` per tab: with 6 streams the 6th tab's API call and the 7th tab's page load time out; one shared stream per browser (Web Locks + BroadcastChannel, fetch-read): 1 server stream, no hang, every tab gets the event, a new leader takes over; HTTP/2 through Caddy: no hang; an `EventSource` reconnects by itself after the server ends a 200 stream (5 connections in 4.5 s); on 401/503 it exposes only `readyState 2`, a fetch-read stream sees 401 and 503 + `Retry-After: 10` | **yes** (P26) |
| One live stream for all projects (r4, N1) | lock per project (r3): 7 tabs on 7 projects over HTTP/1.1 → 6 streams, tab 6's API and tab 7's load time out (5,006 ms); one lock `steward-live` + `GET /api/live`: 1 stream, tab 7 loads in 9 ms, each tab gets only its project's events, leader hand-over, server-side filter, 50 publishes → 2 messages | **yes** (D9, V1, P8, P9, P26) |
| `vue-router` 4.6.5 (r4, N5) | `vue-tsc` 0, `vite build` 377.23 kB JS, route + Query render under the strict CSP, axe 0 serious/critical | **yes** (D10) |
| Sidebar copy vs sketch (r3, M6) | stock: 256 px, drawer below 768 px, Ctrl/⌘+B, cookie; edited: 232 px docked at 1024 px, drawer below; the drawer stayed **384 px** until the copy also overrode the Sheet's `w-3/4 sm:max-w-sm`; no shortcut, no cookie, Esc closes, 0 CSP violations | **yes** (D8, §10.4) |
| `@google/design.md@0.5.0` | `lint` exit 0 on sheet A; `export --format css-tailwind` = one `@theme` with `--color-light-*`/`--color-dark-*` (no `.dark` selector), fonts and sizes | yes (P18: theme blocks generated by a script) |

Limits: laptop not server; synthetic seed shaped like the design's measured runs; Caddy on macOS (`auto_https off` for the SSE leg, `tls internal` for the HTTP/2 leg); one Chromium build (156, headless shell); the image workflow and GHCR could not be exercised (no push from planning).

## 3. Objective and done-when (phase level)

**Objective.** A person opens the Console in a browser, signs in (or uses it locally with logins off), and does every G1 task and every G2 read the design lists — runs (with "running now" and abandoned runs), one run's trace with per-call cost, sessions, errors, cost and tokens by day, model and agent with unpriced shown as unpriced, a live view, and the System page — on screens that match sketch A 1:1; the install runs a published, attested image.

**Done when** (each item is a named test or check in its stage):
1. **A2** (`console/server/bench/a2.ts`, §13): on the full seed, runs page p95 ≤ 300 ms, trace p95 ≤ 500 ms, ingest ack p99 ≤ 500 ms, every other read p95 ≤ 300 ms, 200 open live streams with publish-to-receive p95 ≤ 1 s, server RSS reported (3.1 laptop numbers in the PR body; the owner's server run before go-live, 3.4 runbook; nightly CI on the small seed, 3.4).
2. **A3** re-run: every registered route without credentials answers 401/403 unless it is on the allow-list, which now also holds the app shell, page routes and `/assets/*` (no data in any of them) (`test/allow-list.test.ts`, 3.1 and 3.2).
3. **A7** re-run: the route table (§8) equals the registered routes and roles; every new `/api` route × {none, member, admin} gives the expected status class; members change nothing (`test/roles-matrix.test.ts`, 3.1).
4. Read contracts (§9.4): every route's response matches its Zod response schema on the seeded fixture; cursor pages are complete and duplicate-free over a full walk; unpriced is `null`, never 0 (`test/read-*.test.ts`, 3.1).
5. Live view: a stored batch reaches every open stream whose session can read its project within 1 s, named by its project id, and no stream whose session cannot; 7 tabs on 7 projects over plain HTTP/1.1 with logins off hold one stream and none times out (3.3); a failed batch publishes nothing; the 201st stream gets 503 `LIVE_STREAMS_FULL`; `SIGTERM` with open streams exits within the 30 s drain (`test/live.test.ts`, 3.1).
6. The web app passes the `ui-design-system` verification gate G1–G7 at 1600 / 1280 / 760 / 375 px × light/dark (§10.8), and every row of the "sketch shows | built | why" table (§10.7) is built or carries its reason (3.2, 3.3).
7. CSP: the app shell answers with the P12 header and the Playwright suite records **0** `securitypolicyviolation` events across every screen and overlay (`console/web/e2e/csp.spec.ts`, 3.2, 3.3).
8. The image workflow publishes `ghcr.io/mainactordev/steward-console` for linux/amd64 and linux/arm64 with a build-provenance attestation that `gh attestation verify` accepts, and the Compose smoke test passes against the pushed digest (3.4).
9. Each stage's deliberate-break round: every listed mutation turns a test red, then is restored; root `pnpm check`, the console server's `check` and (3.2 on) the web package's `check` are green.

## 4. Scope, stages and PR boundaries

In: the four stages below. Out (later phases, arc §3.2): run content (G3) incl. the Content tab; budgets (G4); approvals (G5) incl. the long-poll counter on the System page; agents (G6); evals (G7); OTLP and serve keys (G8); audit filters and any other undrawn screen-contract extra (S1, D2); an "All projects" home and the split-pane trace (B-only, S1).

| Stage / PR | Branch | Delivers | Needs | Closes |
|---|---|---|---|---|
| 3.1 Read API + live view + A2 bench | `console/3.1-read-api` | migration 0004 (two usage indexes); read routes (runs, running, agents, trace, sessions, session, errors, usage, system); additive fields on projects/keys; delete preview; problem `requestId` + `x-request-id`; `Cache-Control: no-store` on `/api`; in-process publisher + `GET /api/projects/:id/live`; ingest metrics ring; `bench/a2.ts` + `bench/seed.sql`; docs | phase 1 merged | A2 (laptop), A3/A7 re-run (routes), done-when 4–5 |
| 3.2 Web shell + account and admin screens | `console/3.2-web-shell` | docs commit of `sketches/console/` (first, separate); repo-root `DESIGN.md` + export + theme script + project records; `console/web` package (Vue 3.5, Vite 8, Tailwind 4, shadcn-vue copies over reka-ui 2, vue-router 4.6, TanStack Query 5; no Storybook, no table library: D3, D6); shell (sidebar, switcher, user menu, theme), auth screens, Projects & keys, Users, Audit, 403/404 pages; static serving + SPA fallback + CSP + caching in `console/server`; image builds the web app; Caddy CSP moves to the server; Playwright + axe gate; CI `console-web` job | 3.1 | A3 (static), done-when 6–7 for these screens |
| 3.3 Monitoring screens + System page | `console/3.3-monitoring` | Runs (running group, filters, pager, peek drawer, live line), trace (treegrid + waterfall + detail panel/drawer, next error, banners), Sessions (+ drawer), Errors, Usage (KPIs, SVG chart, two tables), System page; nav registry switches Monitor on; G5 baselines | 3.2 | done-when 6–7 for these screens |
| 3.4 Image publishing + docs | `console/3.4-image` | `.github/workflows/console-image.yml` (GHCR, multi-arch, provenance attestation, verify, smoke on the digest); Compose uses the published image (+ `compose.build.yml` for local builds); nightly A2 workflow on the small seed; `steward-console bench a2` for the owner's server run; install/upgrade/verify docs; version 0.1.0 | 3.3 | done-when 1 (CI + server runbook), 8 |

Why this order: 3.1 is server-only and testable through HTTP alone, and A2 must measure the read queries before any screen depends on their shape; 3.2 brings the design system and the shell, which every screen needs, using only routes that exist since phase 1 (accounts, projects, keys, audit) plus 3.1's additive fields; 3.3 builds the screens on 3.1's reads; 3.4 publishes once the image carries the whole UI (arc E22). Each PR leaves `main` green and nothing half-wired: 3.1 ships reads with no UI (documented API), 3.2 ships a UI whose Monitor entries stay hidden in the nav registry until 3.3 switches them on (the default landing is Projects until then), 3.4 only adds publishing.

Re-check at each stage start (arc §5.12): migration number 0004 still free; the locked versions in §14 unchanged or re-probed.

## 5. Engineering decisions (inside the approved design; each with its evidence)

| # | Decision | Why / evidence |
|---|---|---|
| P1 | **Run status is derived** in one SQL expression used by every read: stored `ok`, `error`, `aborted` (and any other stored string, shown raw) as they are; `open` with `received_at ≥ now − 24 h` → `running`; `open` with `received_at < now − 24 h` → `abandoned`. An open child span takes its run's derived status. `now` is the Console clock at the request. | Design §Failure modes "runs with no end 24 h after `received_at` are shown as abandoned"; `received_at` per the two-clock rule (design §Ingest); `open` is what ingest stores (`write.ts:66`). |
| P2 | "Top-level run" (D1) = `kind = 'run'` and the parent span is **not** a stored `run` or `tool` span (no parent, a workflow parent, or a parent never received). A child that arrives before its parent is a row until the parent arrives, then folds into it (the web app de-duplicates by id). Row numbers (model calls, tool calls, tokens, cost, unpriced calls) cover the run's **subtree**: its own spans plus every descendant run's, found through `parent_span_id` within the trace. | Fixture shapes and `TraceContext` (§2); r2's "hidden until the parent arrives" hid such runs forever (`out/r3-read-queries.md` §2); the trace header shows the same subtree numbers, so list and trace agree; sub-runs are never counted twice. |
| P3 | The top-level rule is written as a scalar sub-select per row, `coalesce((SELECT w.kind FROM spans w WHERE w.project_id = s.project_id AND w.span_id = s.parent_span_id), 'none') NOT IN ('run', 'tool')`, never `EXISTS`; the A2 bench is the regression guard (its runs-page target fails if the planner falls back to a scan). | `read-queries.baseline.md`: `EXISTS` → parallel seq scan, p50 96.80 ms on the heavy project; scalar form 0.43 ms (r2 rule), 0.51 ms (r3 rule, `r3-read-queries.md`). |
| P4 | Runs-page numbers come from two set-based queries per page, never per row: (a) per `(trace_id, run_id)` model/tool counts of the page's traces plus each run span's parent run (grouped in SQL); (b) usage per `run_id` over every run id found in (a) (`usage_run`). The subtree fold happens in TypeScript (`src/read/subtree.ts`, unit-tested). Query (a) reads whole traces of the page; with a trace shared by hundreds of runs it reads that trace once per page (one shared trace of 25,250 spans: ~5 ms, `r3-read-queries.md` §3), acceptable at this scale. | `R1b'` 2.19 ms vs 10.24 ms for shipping 4,080 rows; `R1c'` 0.78 ms vs 10.47 ms by PK. |
| P5 | Cursors are opaque base64url JSON `{ v: 1, k, d, t, id, f }`: `k` the list (`runs` / `sessions`), `d` `older` or `newer`, `t` the row's sort time as **integer microseconds since the epoch** (a decimal string), `id` the tie-breaker (`span_id` / `session_id`), `f` the first 16 hex of SHA-256 over the canonical filter set. A cursor whose `k` or `f` does not match the request, or that does not parse, → 400 `INVALID_CURSOR`. SQL compares against `timestamptz 'epoch' + $t * interval '1 microsecond'`. | `cursor-precision.txt`: a millisecond cursor skips a row; OTLP spans (phase 9) carry sub-millisecond times. A filter change must restart at page 1 rather than mix two filter sets. |
| P6 | Keyset order: runs `started_at DESC, span_id ASC` (the forward order of `spans_runs`); sessions `last_started_at DESC, session_id ASC`. The keyset condition carries a redundant bound so the index range starts at the cursor: Older `started_at <= $t AND (started_at < $t OR (started_at = $t AND span_id > $id))`, Newer `started_at >= $t AND (…)`. Each page fetches `limit + 1` rows to know whether another page exists. A run whose `started_at` moves earlier when its end arrives (§2) can appear on two consecutive "Older" pages but is never skipped; the web app de-duplicates rows by id. A session whose latest run is newer moves to the top; the same de-duplication applies. | §2 fact on `started_at`; keyset over a moving value can only duplicate in the direction rows move. Bound: `r3-read-queries.md` §1 (2,443 → 17 rows filtered, 0.99 → 0.51 ms at depth 2,000). |
| P7 | Money crosses the API as a JSON number with at most 6 decimals (`numeric` → `Number`), or `null` when no priced row exists; every money field has a sibling `unpricedCalls` count. Tokens are integers (`bigint` → `Number`; a year's sum fits 2^53). | Arc §2 "an unknown price is `null`, never 0"; the sketch's cost cell (`core.js:37-41`). |
| P8 | **Publisher**: one in-process `LivePublisher` (`src/live/publisher.ts`) owned by `buildApp`; the ingest route calls `publish(projectId, runIds)` **after** the batch transaction commits (never inside it), with the distinct `run_id`s of the stored valid events. The publisher offers it to every open stream whose session may read that project (P9). Each stream coalesces to at most one `runs` message per second, merging run ids per project: `{ projects: { <projectId>: runIds | null } }` (above 100 ids for one project that project's entry is `null` = "refetch everything"); the first message after a quiet second goes out at once. Nothing touches the database while a stream waits (design §API surface). | Design §Ingest "after commit the program publishes one 'runs changed' message per batch"; arc E21; `sse.none.txt` S1 (0 ms delivery); `r4-live-all-projects.txt` T12 (a session limited to two projects never gets the third), T13 (50 publishes for 3 projects in ~0.8 s → 2 messages carrying all 3). |
| P9 | **Stream**: `GET /api/live` (D9, deviation V1) checks the cap **before** `reply.hijack()`; it sends events only for projects the session can read — `canRead(actor, projectId)` in `src/live/access.ts`, which in phase 3 is true for every member, admin and the logins-off local actor (C4: members view everything), so the filter is one named function rather than an implicit "all"; a project deleted while streams are open simply stops publishing; then writes `200` with `content-type: text/event-stream; charset=utf-8`, `cache-control: no-store, no-transform` (`no-store` like every `/api` response, `no-transform` so Caddy does not compress it), `x-accel-buffering: no`, and `event: hello` `{ bootId, heartbeatMs }`. Event ids are `<bootId>-<seq>`. Every 25 s a `: ping` comment; at each heartbeat (logins on) the session is re-checked with one indexed read, and a gone or expired session ends the stream with `event: bye` `{ reason: 'signed-out' }`. `Last-Event-ID` is read and logged but **nothing is replayed** (design: "a client that reconnects re-fetches its page; no event replay"); the web app refetches its visible queries on every `hello`. No `retry:` line: the client is not `EventSource` (P26), and reconnects on its own schedule. A client disconnect (`req.raw` `close`) frees the slot. Headers already set on the reply before the hijack (the `Set-Cookie` of a session touch, `src/app.ts:142`, and `x-request-id`) are copied into `writeHead`, because a hijacked reply sends none of them. | `sse.none.txt` S1–S8 and `r3-sse.none.txt` (with `no-store, no-transform`); mutations: no `close` handler → slots leak and the cap fills (8 red); cap after hijack → 503 without `Retry-After`; `no-transform` dropped → Caddy compresses and buffers (event never arrives). |
| P10 | Cap 200 streams per instance (design), i.e. 200 browsers, since a browser holds one stream for all its tabs and projects (P26); the 201st → 503 `LIVE_STREAMS_FULL` + `Retry-After: 10`. A `preClose` hook ends every stream with `bye` `{ reason: 'shutdown' }` so `SIGTERM`'s 30 s drain is not held open. | Design §API surface limits; `sse.no-preclose.txt` (close still open after 5 s). |
| P11 | **Ingest metrics** for the System page live in memory: one `onResponse` hook on the `/v1` scope records every `/v1/events` answer — including the 401/413/415/429 refusals the `onRequest` hooks make before the handler runs — as (time, status, `reply.elapsedTime`, accepted events set by the handler, else 0) in a ring of the last 5 minutes, capped at 50,000 entries (oldest dropped first: the bucket admits 20 requests/s per key, `bucket.ts:5`, and refusals are not bounded at all, so the cap keeps memory to a few MB; when the cap cuts the window the tile says "last N requests" instead of "last 5 min"), plus counters since start; the System page labels them "this instance, last 5 min". The pool numbers come from `pg.Pool` (`totalCount`, `idleCount`, `waitingCount`). | Design §Operations System page list; the sketch's error-rate tile is "4xx/5xx on /v1/events" (`admin.js:84`); the refusals never reach the handler (`app.ts:160-171`); no table for request metrics exists or is needed (design §Pre-mortem: no Prometheus). |
| P12 | **CSP** is set by `console/server` on the app shell and assets: `default-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'self'`, plus `x-content-type-options: nosniff`, `referrer-policy: strict-origin-when-cross-origin`. Caddy's `Content-Security-Policy` line is removed in 3.2 so there is one source (a second header would be enforced too, so leaving both identical is harmless but splits ownership). No inline script or style element is allowed: the theme is set by the entry module before mount, and every component that injects a `<style>` element is replaced (P14). | `csp.strict.txt`: 0 violations; design §Security T10 (CSP at the edge; the server now owns it for local installs without Caddy too). |
| P13 | **Static serving** (`src/web.ts`, 3.2): `@fastify/static` 11 with `root = STEWARD_CONSOLE_WEB_DIR`, `prefix: '/'`, `wildcard: false`, `index: false`; `setHeaders(reply, path)` sets `cache-control: public, max-age=31536000, immutable` under `/assets/` and `no-cache` otherwise; the not-found handler sends `index.html` (`no-cache`) for a `GET`/`HEAD` whose path is not under `/api`, `/v1`, `/otlp`, `/assets` and accepts HTML; everything else keeps today's 404 problem JSON. When the directory has no `index.html` the server logs once that the web UI is not built and serves the API only. | `csp.strict.txt` HTTP checks; `@fastify/static` 11 `setHeaders(reply, …)` (a `res.setHeader` call → 500). |
| P14 | Components that inject `<style>` elements are not used: the agent filter and role pickers are **native `<select>`** (shadcn-vue `native-select`, which is what sketch A draws, `blocks.js:65`, `admin.js:116`); the e2e CSP test (done-when 7) catches any later one. | `csp.caddy-today.reka-select.txt`: reka `Select` → 1 violation; native select → 0. |
| P15 | shadcn-vue is used **as a CLI only** (`npx shadcn-vue@2.9.0 add …` at authoring time): `components.json` is hand-written (style chosen in 3.2's first commit and recorded), the Google Fonts `@import` is never committed (a test greps the source CSS and the built CSS for `@import url(` and `http`), the 565-line `shadcn-vue/tailwind.css` the components need is **vendored** as `console/web/src/styles/shadcn-vue.css` with its version in `PROVENANCE.md` (so `shadcn-vue` and its CLI dependency tree are not dependencies of the app), and `src/lib/utils.ts` keeps `clsx` + `tailwind-merge` instead of the `cn` 0.5 package. | `webprobe/package.after-init.json`, `webprobe/src/style.css` history (§2); DESIGN.md: system fonts only, offline install. |
| P16 | `console/web/tsconfig.json` sets `exactOptionalPropertyTypes: false` (the server and SDK keep `true`), uses `paths` without `baseUrl`, and is checked with `vue-tsc --noEmit` (3.4.x on TypeScript 6.0.3). Reason recorded in the file: stock shadcn-vue components pass `undefined` to optional props and would need 61 local edits that every `shadcn-vue add --diff` upgrade would fight. | `web-vue-tsc.exactopt.txt` (61 errors) vs `web-vue-tsc.no-exactopt.txt` (0); TS5101. |
| P17 | **No table library** (D6): tables are shadcn-vue `Table` markup over plain arrays; the trace tree flattens the expanded rows (`depth`, `hasChildren`, `expanded`) and renders an APG treegrid of `div role=treegrid / row / gridcell` with `aria-level` and `aria-expanded` (the sketch's markup, `variant-a.js:102-117`), keys handled by our component. A `role` passed to shadcn-vue's `Table` lands on its wrapper `div`, so the treegrid does not use `Table`. | `out/r3-sidebar.txt` (tree expands/collapses, `aria-expanded` follows), `out/r3-csp.strict.txt` (axe 0 serious/critical after the `div` treegrid; a `Table` with `role=treegrid` gave `aria-required-children` + `aria-conditional-attr`). |
| P18 | **Tokens**: repo-root `DESIGN.md` = sheet A (renamed, prose kept); `npx @google/design.md@0.5.0 export --format css-tailwind DESIGN.md > console/web/src/styles/tokens.export.css` (committed, drift-checked); `console/web/scripts/theme.mjs` generates `console/web/src/styles/theme.css` from that export: `:root` = the light roles, `.dark` = the dark roles under the same names (as `var()` references to the export, no literals), and one mapping block from shadcn-vue's variables to the roles (`--background: var(--surface-default)`, `--primary: var(--accent-solid)`, `--ring: var(--border-focus)` …); a test re-runs the script and fails on any diff. | `design-a.css-tailwind.css` (flattened light/dark, no `.dark`); `ui-design-system` shadcn-vue mapping. |
| P19 | `/api` responses carry `cache-control: no-store` (the live stream sends `no-store, no-transform` itself, P9); every response carries `x-request-id` (Fastify's request id; Fastify 5 ignores a client `request-id` header by default) and every problem body gains `requestId` (an RFC 9457 extension member), set in all four places problems are sent: the `/api` error handler (`app.ts:106`), the `/v1` scope's error handler (`:161`), the not-found handler (`:113`) and the live route's refusals before the hijack. | The sketch's problem block and the content rule "what happened → how to fix it → request ID"; data must not sit in shared caches. |
| P20 | Disk budget on the System page (a deviation from the screen contract's "from the backup job's `freeBytes`", listed in §10.7 row 40): `used = 1 − free/total` of the filesystem holding `STEWARD_CONSOLE_BACKUP_DIR` (`statfs`, read on each request, so the tile is current between nightly backups), or of `STEWARD_CONSOLE_DISK_BUDGET_GB` when set (then `used = (database size + dump bytes) / budget`); warning at ≥ 80 %. With backups off and no budget set, the tile reads "—" with the setting's name. | Design §Failure modes "warning at 80 % of a configured disk budget"; in Compose the backup volume and `pgdata` share the host's Docker disk, so its filesystem size is the natural default. |
| P21 | Image: the Dockerfile's deps stage also copies `console/web/package.json` (the frozen-lockfile install needs every workspace manifest) and stays per-target (tsx loads `@esbuild/linux-<arch>`); a new `web` stage `FROM --platform=$BUILDPLATFORM` runs `pnpm --filter @mainactordev/steward-console-web build` once on the runner (static output, no QEMU), and its `dist` is copied to `/app/console/web/dist` (`STEWARD_CONSOLE_WEB_DIR` default in the image); the runtime still installs with `--ignore-scripts`. Published by GitHub Actions to GHCR with `docker/build-push-action` (`provenance: false`, no `sbom`: one attestation, not three, and no `unknown/unknown` manifest entries) and `actions/attest-build-provenance` (`push-to-registry: true`); third-party actions pinned by commit SHA like the Postgres action. | Design §Security T12 ("pinned image tags, build provenance attestation": one, the one `gh attestation verify` checks); arc E22; review L4 (`Dockerfile:13-17`). |
| P22 | A2 seeds through SQL (`bench/seed.sql`, the probe's generator against the real schema) because pushing 1.5 M spans through `/v1/events` at the per-key bucket would take hours; the ingest leg uses real events through the real route, as phase 1's `bench/ingest.ts` does. | §13. |
| P23 | **Key health flags** are computed once, in `src/read/key-health.ts` (shared by `/api/projects/:id/keys` and `/api/system`): **skew** is flagged when `abs(skewMs) > 300,000` (5 min, both signs) **and** `skewSeenAt` is within the last 24 h; an older skew is returned with `skewFlagged: false` and shown muted as "skew last seen <date>"; **dropped** = the sum of `exporter_stats` instances whose `at` is within the last 30 days (older instances are dead processes); `sdkVersion` from the newest instance. | Sketch rule `skewMs > 300_000` (`admin.js:34,90`) misses negative skew and flags an old skew forever, since `skew_ms` is signed and sticky (`write.ts:116-133`); arc E6. §10.7 row 31. |
| P24 | **Next job time** = `nextDue(job, state, now, backupsOn)` in `src/jobs/schedule.ts`, derived from `isDue`: the earliest whole minute ≥ now at which `isDue` is true (searched minute by minute over at most 8 days, then `null`), `null` when the job is off. A failing backup therefore shows "within the hour" (the 1 h attempt gap), not tomorrow 03:00. | `isDue` catch-up rules (`schedule.ts:33-55`); the sketch's degraded banner "the next attempt runs within the hour" (`admin.js:79`). |
| P25 | **A2 never touches production files**: `steward-console bench a2` starts the server child with an explicit environment — `STEWARD_CONSOLE_DATABASE_URL` (the scratch database), `STEWARD_CONSOLE_JOBS=off` (new, §6), `STEWARD_CONSOLE_LOGINS=on` with `STEWARD_CONSOLE_PUBLIC_URL=http://127.0.0.1:<port>` and `STEWARD_CONSOLE_PORT=<port>` (the bench first binds port 0 on `127.0.0.1`, reads the free port, closes the socket, then starts the child on it, so the public URL matches the origin the bench signs in from and CSRF's `Origin` check passes; `config.ts:44,71`), `STEWARD_CONSOLE_HOST=127.0.0.1`, no `STEWARD_CONSOLE_BACKUP_DIR` — built from an allow-list, never from `process.env` (inside the container `STEWARD_CONSOLE_BACKUP_DIR=/backups` is always set); a guard checks the child environment right before the spawn and aborts if it holds `STEWARD_CONSOLE_BACKUP_DIR` or lacks `STEWARD_CONSOLE_JOBS=off`, `STEWARD_CONSOLE_LOGINS=on` or a `STEWARD_CONSOLE_PUBLIC_URL` equal to `http://127.0.0.1:<STEWARD_CONSOLE_PORT>`; the bench also refuses a database that holds a project whose id does not start with `bench-`. The seed creates one member user `bench-member@bench.invalid` with an Argon2id hash (`hashPassword`, `accounts/passwords.ts:26`) of a random password the bench keeps in memory; the bench signs in through `POST /api/auth/login` and runs every read and the live leg with that **member session**, so the role check, the session touch and the live heartbeat's session re-check are measured. With no backup directory the pre-migration dump is skipped by design (`backup.ts:79`). | Review H2: a child inheriting `/backups` writes `steward-console.<date>.dump` (today's production name) and prunes by name (`backup.ts:18,34,54`; `isDue` makes a backup due at once on a database with no good dump). |
| P26 | **Live client** (`console/web/src/live/`): **one stream per browser profile for all projects** (D9): the tabs elect a leader with one Web Lock, `navigator.locks.request('steward-live', …)`; the leader reads `GET /api/live` with `fetch()` and a stream reader (status and `Retry-After` visible) and forwards each event over one `BroadcastChannel('steward-live')`; every tab (the leader too) keeps only the entries of the project it shows (`projects[<id>]`) and of the views that list across projects (the System page ignores `runs` events). Closing the leader tab releases the lock and another tab takes over. Reconnects are the app's own: on network end or `bye` `shutdown`, backoff 2, 4, 8 … 60 s (the countdown shows the real next attempt); on 401 or `bye` `signed-out` → `/login?next=…&expired=1`; on 503 → wait `Retry-After`. Every tab refetches its visible queries on `hello` and on `visibilitychange` to visible. | `out/r4-live-all-projects.txt`: 7 tabs on 7 projects over HTTP/1.1 → 1 server stream, tab 6's API answers, tab 7 loads in 9 ms, each tab gets only its project's events, leader hand-over works. A lock per project (r3) gave 6 streams and hung tabs 6 and 7 (`out/r4-live-review.replay.txt`). `out/r3-live-browser.txt`: `EventSource` hides 401/503 and reconnects by itself after a 200 stream ends. |

## 6. Configuration additions

| Variable | Default | Meaning | Stage |
|---|---|---|---|
| `STEWARD_CONSOLE_DISK_BUDGET_GB` | unset | optional budget (integer GB, 1–1,000,000) for database + dump bytes; unset = the backup volume's filesystem size (P20) | 3.1 |
| `STEWARD_CONSOLE_JOBS` | `on` | `off` starts no scheduled jobs (retention, backup, restore check); used by the A2 bench child (P25), and by anyone running a second instance against the same database; `serve` logs it once | 3.1 |
| `STEWARD_CONSOLE_WEB_DIR` | `<console/server>/../web/dist` (resolved from the package); the image sets `/app/console/web/dist` | where the built web app is; missing `index.html` → API only, one log line (P13) | 3.2 |
| `STEWARD_CONSOLE_IMAGE` (Compose `.env`, not read by the server) | `ghcr.io/mainactordev/steward-console:<release>` pinned in `compose.yml` | which image Compose runs; Dependabot's `docker-compose` ecosystem tracks the tag | 3.4 |

No setting for the stream cap (200, design) or the heartbeat (25 s): tests inject both through `buildApp` deps (`liveMaxStreams`, `liveHeartbeatMs`). Parsed by `src/config.ts` with Zod like the phase-1 variables (arc §5.5).

## 7. Error codes (added to arc §5.6; problem JSON now also carries `requestId`, P19)

| Status | `code` | When |
|---|---|---|
| 400 | `INVALID_CURSOR` | a cursor that does not parse, or whose list or filter hash differs from the request (P5) |
| 400 | `INVALID_REQUEST` | (existing) a query parameter fails its Zod schema: `limit` outside 1–100, an unknown `status`, `range` not `7d`/`30d`/`90d`, `q` over 128 characters |
| 404 | `NOT_FOUND` | (existing) unknown project; a run id with no run span in this project (retention or never sent); an unknown session id |
| 503 | `LIVE_STREAMS_FULL` | the 201st live stream; `Retry-After: 10` (P10) |

The web app maps codes to the "how to fix it" line client-side (`console/web/src/api/problems.ts`); the server sends no fix text.

## 8. Routes and roles (the A7 table, extended)

Every new route is a read and is `member` (C4: members view everything; admins pass `member` routes). Phase 1's table (arc §5.9) is unchanged except for the additive response fields noted.

| Route | Role | Stage | Notes |
|---|---|---|---|
| `GET /api/projects` | member | 1.3 → 3.1 | each project gains `lastEventAt` (ISO or `null`) and `activeKeys` |
| `GET /api/projects/:id/keys` | member | 1.3 → 3.1 | each key gains `health: KeyHealth` (§9.5, P23) |
| `GET /api/projects/:id/delete-preview` | member | 3.1 | row counts the delete would remove (the dialog shows them before confirming) |
| `GET /api/projects/:id/runs` | member | 3.1 | finished runs (+ the running group on page 1) |
| `GET /api/projects/:id/agents` | member | 3.1 | distinct agent ids for the filter |
| `GET /api/projects/:id/runs/:runId/trace` | member | 3.1 | the run's subtree |
| `GET /api/projects/:id/sessions` | member | 3.1 | |
| `GET /api/projects/:id/sessions/:sessionId` | member | 3.1 | `:sessionId` URL-encoded |
| `GET /api/projects/:id/errors` | member | 3.1 | last 24 h (D2) |
| `GET /api/projects/:id/usage` | member | 3.1 | `range` = `7d`, `30d` (default) or `90d` |
| `GET /api/live` | member | 3.1 | SSE for all projects the session can read (P8–P10, D9; replaces the design's `GET /api/projects/:id/live`, §1a V1) |
| `GET /api/system` | member | 3.1 | |
| `GET /`, `GET /setup`, `/login`, `/invite`, `/reset`, `/p/*`, `/admin/*` (page routes) and `GET /assets/*` | public (allow-list: "the app shell and its static assets", design §Accounts) | 3.2 | not `/api`; no data; outside the role guard because the guard covers `/api` only (`src/app.ts:99`) |

`test/roles-matrix.test.ts` keeps its hard-coded table (arc §5.9) and gains these rows; the test fails when the registered routes and the table differ, as today.

## 9. Stage 3.1 — read API, live view and the A2 bench (PR 3.1)

### 9.1 Objective
Every read the phase-3 screens need exists as a documented, role-checked, measured HTTP route; the live view pushes "runs changed" to open browsers; the A2 bench measures it all on a year of data.

### 9.2 Done when
1. `test/read-runs.test.ts`: on the shared fixture (§9.9), page 1 lists top-level runs newest first with derived status (`running` excluded, `abandoned` included), subtree numbers equal a fold computed independently from the fixture's events; walking "Older" to the end visits every top-level finished run exactly once (after de-duplication by id, none missing); walking back with "Newer" returns the same pages; a run whose parent span id is unknown to the Console (an app span via `TraceContext`) and a run whose parent tool span was never sent are rows, a spawned child of a stored tool or run span is not, and when the missing parent tool span arrives the run leaves the list and its numbers fold into the parent's row (H1); `status`, `agent` and `q` filters each return only matching rows; a cursor reused with other filters → 400 `INVALID_CURSOR`; `limit` 101 → 400; the running group holds exactly the open runs received in the last 24 h.
2. `test/read-trace.test.ts`: the trace of a parent run holds its sub-runs' spans and its numbers equal the runs-list row's; in one trace of 6,000 spans where the requested run starts last, its trace holds all of its own spans and no other run's (M2); the trace of a child run holds only its subtree; a workflow stage's trace holds only that stage; unpriced spans have `usage.costUsd: null`; an unknown run id → 404; open spans carry the run's derived status.
3. `test/read-sessions.test.ts`, `test/read-errors.test.ts`, `test/read-usage.test.ts`: totals equal fixture folds; `runsWithoutSession` equals the fixture count; the errors route over `errors.jsonl` + `denied.jsonl` returns exactly the r3 rows of `out/r3-errors-fold.md` (each failure once, no run duplicate, no `ABORTED`), and a run that fails with a code no span carries (e.g. `BUDGET_EXCEEDED` at the hop check) gets its own run row (D7); a failed tool span posted with no `errorCode` is counted once, in a `(no code)` group (N3); the ABANDONED group counts runs that became abandoned in the window; usage `days` has exactly N UTC days incl. empty ones; a range where every call is unpriced has `costUsd: null` everywhere and `unpricedCalls` = calls.
4. `test/read-system.test.ts`: banners appear exactly for: last backup `failed` or the newest good dump older than 24 h, the last restore check `failed`, the last two retention runs `failed`, disk ≥ 80 %, backups off; `jobs[].nextAt` = `nextDue` (P24), checked against `isDue` (true at `nextAt`, false one minute before) for normal, stale, failing and backups-off states, and "within the hour" for a failing backup; key health per P23 (a −6 min skew is flagged, a +6 min skew seen 25 h ago is not, an instance last seen 31 days ago does not count toward `dropped`); unknown events grouped by project, type and `v` over 30 days; `ingest` counts a 401 and a 429 from `/v1/events` in `requests` and `errorRate` (M8), and the ring never holds more than 50,000 entries.
5. `test/live.test.ts` (real `listen` on port 0, real HTTP client): the P9/P10 behaviours of `sse-probe.mts` ported (headers, `hello`, every event names its project, `canRead` false for a project → that project's events never reach the stream (the test injects a `canRead` that hides one project), coalescing ≤ 1 message/s merging several projects into one message, cap 200 → 503 + `Retry-After`, disconnect frees a slot, heartbeat ends a revoked session's stream, `Last-Event-ID` not replayed, `app.close()` within 1 s with open streams); plus: a batch posted to `/v1/events` reaches an open stream within 1 s; a batch whose write fails (forced trigger, as in phase 1's 503 test) publishes nothing.
6. `test/allow-list.test.ts` and `test/roles-matrix.test.ts` (A3, A7) pass with the §8 rows; every new route without a session → 401; with logins off and `Host: evil.example` → 421 (the live route too).
7. `test/problem.test.ts`: one problem from each of the four sources (an `/api` route, `/v1/events`, an unknown URL, the live route's 503) carries `requestId` equal to the response's `x-request-id`; every `/api` response, the live stream included, has `no-store` in `cache-control` (the stream: `no-store, no-transform`).
7a. `test/bench-env.test.ts` (H2): `bench a2 --seed small` run from an environment holding `STEWARD_CONSOLE_BACKUP_DIR=<temp dir>` completes, its child's environment has no backup directory, `STEWARD_CONSOLE_JOBS=off`, `STEWARD_CONSOLE_LOGINS=on` and a public URL equal to the child's origin, the bench's member session gets 200 from `GET /api/projects` and 401 without the cookie (N4), and the temp directory is still empty afterwards; the guard throws when handed an environment with a backup directory; `STEWARD_CONSOLE_JOBS=off` starts no job (`job_runs` stays empty after two ticks).
8. `test/migrate-0004.test.ts`: 0004 applies on a database holding 0001–0003 with data, creates `usage_ts` and `usage_session`, and the pre-migration dump (phase 1) is taken first.
9. Bench: `node --import tsx bench/a2.ts --seed full` on the laptop meets §13's targets; numbers in the PR body; `bench/ingest.ts` re-run with 0004 in place still meets ack p99 ≤ 500 ms.
10. Deliberate-break round (§9.10) all red; `CI=true npx pnpm@10.34.10 check` and the console package's `check` green.

### 9.3 Files
- `migrations/0004_read_indexes.sql` (below).
- `src/read/sql.ts` (shared fragments: `RUN_STATUS` (P1), `TOP_LEVEL` (P3), cursor compare), `src/read/cursor.ts` (P5), `src/read/subtree.ts` (P2/P4 fold), `src/read/runs.ts`, `src/read/trace.ts`, `src/read/sessions.ts`, `src/read/errors.ts`, `src/read/usage.ts`, `src/read/system.ts`, `src/read/schemas.ts` (Zod response schemas; imports only `zod`, no Node or server module, so the web package can type-check it; exposed as the `./read-schemas` subpath in the server package's `exports`), `src/read/routes.ts`.
- `src/live/publisher.ts` (P8), `src/live/route.ts` (P9, P10, `GET /api/live`), `src/live/access.ts` (`canRead`, P9); `src/ingest/route.ts` (publish after commit; sets the accepted count on the request), `src/ingest/metrics.ts` (P11: the ring and the `/v1` `onResponse` hook registered in `app.ts`'s `/v1` scope).
- `src/read/key-health.ts` (P23); `src/jobs/schedule.ts` `nextDue` (P24); `src/config.ts` `STEWARD_CONSOLE_JOBS`, `src/main.ts` (no `startJobs` when off), `bin/steward-console.ts` `bench a2` sub-command and `bench/a2-child-env.ts` (P25).
- `src/projects/projects.ts` (`lastEventAt`, `activeKeys`), `src/projects/keys.ts` (`health`), `src/projects/routes.ts` (`delete-preview`).
- `src/http/problem.ts` (`requestId`; `INVALID_CURSOR` and `LIVE_STREAMS_FULL` added to the `ProblemCode` union, `problem.ts:11`), `src/app.ts` (`x-request-id`; `no-store` on `/api`; `requestId` in the `/api` error handler, the `/v1` error handler and the not-found handler (P19); publisher + metrics in `AppDeps`; `preClose`), `src/config.ts` (`STEWARD_CONSOLE_DISK_BUDGET_GB`, `STEWARD_CONSOLE_JOBS`).
- `bench/a2.ts`, `bench/seed.sql`, `bench/README.md`; `package.json` script `bench:a2`.
- Tests: `test/read-{runs,trace,sessions,errors,usage,system}.test.ts`, `test/read-cursor.test.ts`, `test/subtree.test.ts`, `test/key-health.test.ts`, `test/next-due.test.ts`, `test/ingest-metrics.test.ts`, `test/live.test.ts`, `test/problem.test.ts`, `test/bench-env.test.ts`, `test/migrate-0004.test.ts`, `test/helpers/read-fixture.ts`; `roles-matrix` and `allow-list` updated.
- Docs: `docs/console.md` "Read API" (every route, its query parameters, response shape, cursor rules, the live view protocol) and "Bench (A2)"; README docs-map row unchanged (same doc); CHANGELOG `[Unreleased]`; the plan's implementation record.

### 9.4 Migration `0004_read_indexes.sql`
```sql
-- Stage 3.1 (phase-3 plan §9.4): reads by app time and by session over usage, which is kept forever.
CREATE INDEX usage_ts ON usage (project_id, ts);              -- usage page: range by app time (UTC days)
CREATE INDEX usage_session ON usage (project_id, session_id); -- sessions page: totals of a page of sessions
```
Plain `CREATE INDEX` inside the migration transaction (arc E12: no `CONCURRENTLY`); `test/migrate-0004.test.ts` records how long it takes on the A2 small seed, and the PR body states it (the probe did not time it). Ingest writes two more index entries per model call (`bench:ingest` re-run, done-when 9).

### 9.5 API contracts

Common: JSON; times ISO 8601 UTC with milliseconds (`2026-12-18T07:02:27.850Z`); ids as stored; money per P7; `404 NOT_FOUND` for an unknown project on every `/api/projects/:id/*` route; `limit` 1–100, default 50.

**Run row** (runs list, running group, session detail):
```ts
interface RunRow {
  runId: string; traceId: string; parentSpanId: string | null; name: string;
  parentRunId: string | null;           // the parent run's id (null for a top-level row, P2); the session drawer indents by it
  status: 'running' | 'abandoned' | 'ok' | 'error' | 'aborted' | (string & {});   // P1
  errorCode: string | null; agentId: string | null; agentVersion: string | null; sessionId: string | null;
  startedAt: string; endedAt: string | null; receivedAt: string;
  durationMs: number | null;            // ended − started; null while open
  hops: number | null;                  // run.end `hops` (attrs)
  modelCalls: number; toolCalls: number; tokens: number;   // subtree (P2)
  costUsd: number | null; unpricedCalls: number;           // subtree; null = nothing priced
  current: { kind: 'model' | 'tool' | 'run' | 'workflow'; name: string; label: string | null; startedAt: string } | null; // running only: the newest started span of the subtree; label = served or requested model, or the tool
}
```

`GET /api/projects/:id/runs?status=&agent=&q=&cursor=&limit=`
- `status`: comma list of `ok`, `error`, `aborted`, `abandoned` (the sketch's chips, `blocks.js:60`); `agent`: an agent id; `q`: 1–128 characters, case-insensitive substring of run id, session id or agent id (the sketch's search, `blocks.js:63`).
- `200 { runs: RunRow[], running: RunRow[] | null, runningTotal: number | null, next: string | null, prev: string | null }`. `runningTotal` is the "Running now (N)" count (all of them; the list holds at most 50). `running` (open, received in the last 24 h, top-level, newest first, at most 50, **not** narrowed by the filters, as the sketch draws it, `variant-a.js:62`) only when the request has no cursor; `null` otherwise. `runs` never holds a running run.

SQL (page; `$now` = request time; the filter fragments are added only when present):
```sql
SELECT s.span_id, s.trace_id, s.parent_span_id, s.name, <RUN_STATUS> AS status, s.error_code, s.agent_id, s.agent_version,
       s.session_id, s.started_at, s.ended_at, s.received_at, (s.attrs->>'hops')::int AS hops,
       (extract(epoch FROM s.started_at) * 1000000)::int8 AS t_us
FROM spans s
WHERE s.project_id = $1 AND s.kind = 'run'
  AND coalesce((SELECT w.kind FROM spans w WHERE w.project_id = s.project_id AND w.span_id = s.parent_span_id), 'none') NOT IN ('run', 'tool')   -- P2/P3
  AND NOT (s.status = 'open' AND s.received_at >= $now - interval '24 hours')
  -- cursor, older:  AND s.started_at <= $t AND (s.started_at < $t OR (s.started_at = $t AND s.span_id > $id))   ($t = timestamptz 'epoch' + $t_us * interval '1 microsecond')
  -- cursor, newer:  AND s.started_at >= $t AND (s.started_at > $t OR (s.started_at = $t AND s.span_id < $id))  ORDER BY started_at ASC, span_id DESC, then reversed
  -- status:         AND (s.status = ANY($st) OR ('abandoned' = ANY($st) AND s.status = 'open' AND s.received_at < $now - interval '24 hours'))
  -- agent:          AND s.agent_id = $agent
  -- q:              AND (strpos(lower(s.span_id), lower($q)) > 0 OR strpos(lower(coalesce(s.session_id, '')), lower($q)) > 0 OR strpos(lower(coalesce(s.agent_id, '')), lower($q)) > 0)
ORDER BY s.started_at DESC, s.span_id ASC
LIMIT $limit + 1
```
`<RUN_STATUS>` = `CASE WHEN s.status = 'open' THEN CASE WHEN s.received_at >= $now - interval '24 hours' THEN 'running' ELSE 'abandoned' END ELSE s.status END`. Then, for the page's (and the running group's) traces (P4):
```sql
SELECT s.trace_id, s.run_id,
       count(*) FILTER (WHERE s.kind = 'model') AS model_calls, count(*) FILTER (WHERE s.kind = 'tool') AS tool_calls,
       max(CASE WHEN s.kind = 'run' AND s.span_id = s.run_id
                THEN (SELECT p.run_id FROM spans p WHERE p.project_id = s.project_id AND p.span_id = s.parent_span_id) END) AS parent_run_id
FROM spans s WHERE s.project_id = $1 AND s.trace_id = ANY($2::text[]) GROUP BY s.trace_id, s.run_id;

SELECT run_id, count(*) AS calls, sum(input_tokens + cache_read_tokens + cache_write_tokens + output_tokens) AS tokens,
       sum(cost_usd) AS cost_usd, count(*) FILTER (WHERE NOT priced) AS unpriced
FROM usage WHERE project_id = $1 AND run_id = ANY($2::text[]) GROUP BY run_id;
```
For the running group only, `current` = the newest started span of the subtree (one more query over the same traces, `ORDER BY started_at DESC LIMIT 1` per run, at most 50 runs). `next` = an `older` cursor from the last returned row when `limit + 1` rows came back; `prev` = a `newer` cursor from the first row when the request had a cursor (for a `newer` request: when another newer row exists). Probe timings: page p50 0.51 ms (heavy, r3 rule), Older at depth 2,000 0.51 ms, details 2.19 + 0.78 ms (`r3-read-queries.md`, `read-queries.with-0004.md`). The running group uses the same top-level rule over `spans_received` (0.19 ms).

`GET /api/projects/:id/agents` → `200 { agents: string[] }`: `SELECT DISTINCT agent_id FROM spans WHERE project_id = $1 AND kind = 'run' AND agent_id IS NOT NULL ORDER BY 1 LIMIT 200` (0.81 ms; the select is derived from the data, never a fixed list).

`GET /api/projects/:id/runs/:runId/trace` → `200 { run: RunRow, spans: SpanRow[], truncated: boolean }`:
```ts
interface SpanRow {
  spanId: string; parentSpanId: string | null; runId: string; kind: string; name: string;
  status: string;                 // stored; an open span gets its run's derived status (P1)
  errorCode: string | null; startedAt: string; endedAt: string | null; receivedAt: string;
  agentId: string | null; agentVersion: string | null; sessionId: string | null;
  attrs: Record<string, unknown>; // the event fields kept as sent (arc E4): hop, requestedModel, served, tool, invocationId, argBytes, resultBytes, decisions, stopReason, finalAnswer, hops
  usage: { provider: string | null; modelId: string | null; model: string; inputTokens: number; cacheReadTokens: number;
           cacheWriteTokens: number; outputTokens: number; costUsd: number | null; priced: boolean } | null;
}
```
Steps (M2: scoped to the run, not the first N spans of the trace id): (1) run span by PK (`kind = 'run'`; else 404); (2) the run spans of its trace with each one's parent run id — `SELECT r.span_id, p.run_id AS parent_run_id FROM spans r LEFT JOIN spans p ON p.project_id = r.project_id AND p.span_id = r.parent_span_id WHERE r.project_id = $1 AND r.trace_id = $2 AND r.kind = 'run'`; (3) the subtree run ids of `runId` in TypeScript (P2); (4) `SELECT … FROM spans WHERE project_id = $1 AND trace_id = $2 AND run_id = ANY($3) ORDER BY started_at, span_id LIMIT 5001`; (5) usage of the subtree's model spans by PK. `run` = the RunRow of `runId` with subtree numbers. More than 5,000 spans in the subtree → the first 5,000 by start time and `truncated: true` (the screen says so). Probe: a 100-span trace 0.11 + 0.56 + 0.37 ms; a trace shared by 362 runs (25,250 spans) 4.84 + 5.41 ms and the requested run's 34 spans all returned (`r3-read-queries.md` §3; the r2 read returned 0 of them).

`GET /api/projects/:id/sessions?cursor=&limit=` → `200 { sessions: SessionRow[], runsWithoutSession: number | null, next, prev }`:
```ts
interface SessionRow { sessionId: string; runs: number; firstStartedAt: string; lastStartedAt: string; agents: string[];
  errors: number; tokens: number; costUsd: number | null; unpricedCalls: number }
```
`runs` and `errors` count run spans (any run, incl. sub-runs) with that `session_id`; `tokens`, `costUsd`, `unpricedCalls` sum `usage` rows with that `session_id` (each model call belongs to exactly one session, so nothing is counted twice; a sub-run with its own session is its own session, as the fixtures show). A session therefore counts sub-runs while the Runs list shows only top-level rows: a session can read "3 runs" next to one Runs row; the session drawer lists all three, indented under their parent, and `docs/console.md` says so (L11). `runsWithoutSession` (page 1 only): run spans with no session. SQL: the probe's `R4a` with the keyset condition on `max(started_at), session_id` applied in `HAVING`, then `R4b` over the page's session ids (`usage_session`) and `R4c` (p50 8.28, 1.09, 0.50 ms).

`GET /api/projects/:id/sessions/:sessionId` → `200 { session: SessionRow, runs: RunRow[], truncated: boolean }`: every run span with that session, oldest first (the drawer's order, `blocks.js:222` `sessionRuns`), at most 500, own numbers per run (no subtree, since a session can hold a parent and its child); `parentRunId` lets the drawer indent sub-runs. Unknown session → 404.

`GET /api/projects/:id/errors` → `200 { from: string, to: string, groups: ErrorGroup[], truncated: boolean }`:
```ts
interface ErrorGroup { kind: string; name: string; errorCode: string | null /* null: the span sent no code; shown as "(no code)" (N3) */; count: number; runs: number;
  firstSeen: string; lastSeen: string; sampleRunId: string; sampleSpanId: string | null; derived: boolean }
```
Window: `received_at` in the last 24 h (D2; two-clock rule). Each failure counted once (D7): (a) model and tool spans with `status IN ('error', 'denied')` and `error_code IS DISTINCT FROM 'ABORTED'` (a failed span with no code is counted; `<>` would drop it, since `NULL <> 'ABORTED'` is NULL — `review-replays/r3/out/null-code.txt`), grouped by (kind, name, code); a null code is its own group (`errorCode: null`), shown as `(no code)`; (b) run and workflow spans with `status = 'error'` in the window, kept only when no span of their subtree carries the same code — the route reads the failed and run spans of those runs' traces in one query and folds the subtree in TypeScript (`src/read/subtree.ts`); (c) the derived `ABANDONED` group (`kind: 'run'`, `derived: true`, `sampleSpanId: null`): runs still open whose `received_at` is 24–48 h old, i.e. that became abandoned inside the window. `name` = the tool for tool spans, the served (else requested) model for model spans, the span name otherwise. Sorted by count, then newest; at most 100 groups (`truncated`). Probe: (a) 0.31 ms, (b) 0.20 + 0.77 ms, (c) 0.23 ms on the heavy project (`r3-read-queries.md` §4, `read-queries.with-0004.md` R5b); fixtures `errors.jsonl` 5 → 3 rows, `denied.jsonl` 3 → 2 (`r3-errors-fold.md`).

`GET /api/projects/:id/usage?range=30d` → `200`:
```ts
{ range: '7d' | '30d' | '90d'; from: string; to: string;          // N whole UTC days ending today (today included)
  totals: UsageSums; previous: { calls: number; tokens: number; costUsd: number | null; unpricedCalls: number };  // the N days before
  days: { day: string /* YYYY-MM-DD */; byModel: { model: string; calls: number; tokens: number; costUsd: number | null; unpricedCalls: number }[] }[];  // N entries, empty days included
  byModel: (UsageSums & { model: string; provider: string | null })[]; byAgent: (UsageSums & { agentId: string | null })[] }
interface UsageSums { calls: number; inputTokens: number; cacheReadTokens: number; cacheWriteTokens: number; outputTokens: number;
  tokens: number; costUsd: number | null; unpricedCalls: number; unpricedTokens: number }
```
One scan grouped by UTC day × model × provider × agent over `usage_ts` (probe `R6a` on the heavy project: p50 6.55 / p95 20.41 ms for 30 d, 32.98 / 34.92 ms for 90 d), folded in TypeScript; one more scan for `previous` (`R6b`). Window and grouping by `ts` (the app's time, what every screen shows), UTC.

`GET /api/system` → `200`:
```ts
{ checkedAt: string;
  banners: { level: 'danger' | 'warning'; code: 'BACKUP_FAILED' | 'BACKUP_STALE' | 'RESTORE_CHECK_FAILED' | 'RETENTION_MISSED' | 'DISK_HIGH' | 'BACKUPS_OFF'; detail: Record<string, unknown> }[];
  ingest: { windowSeconds: number; capped: boolean; eventsPerMin: number; requests: number; errorRate: number | null; p95AckMs: number | null; since: string };   // P11: every /v1/events answer incl. hook refusals; capped = the 50,000-entry cap cut the 300 s window
  pool: { used: number; idle: number; waiting: number; max: number };
  live: { open: number; max: number };
  storage: { dbBytes: number; backupFreeBytes: number | null; budgetBytes: number | null; usedPct: number | null; budgetSource: 'filesystem' | 'setting' | null };  // P20
  jobs: { job: 'backup' | 'restore_check' | 'retention'; schedule: string; enabled: boolean; last: { startedAt: string; endedAt: string | null; result: string; durationMs: number | null; details: Record<string, unknown> } | null; lastOkAt: string | null; nextAt: string | null /* P24 nextDue */ }[];
  keys: (KeyHealth & { projectId: string; keyId: string; label: string; lastUsedAt: string | null })[];   // active keys only, as drawn
  unknownEvents: { projectId: string; type: string | null; v: number | null; count: number; lastAt: string }[] }
```
`details` of job runs pass through as stored (they hold no secrets: arc E25 scrubs passwords before storing). ```ts
interface KeyHealth { dropped: number; rejected: number; skewMs: number | null; skewSeenAt: string | null; skewFlagged: boolean; sdkVersion: string | null }   // P23
```
`rejected` = `rejected_total` (the Console's count of distinct rejected items, arc E34); `dropped` = the sum over `exporter_stats` instances seen in the last 30 days; `skewFlagged` per P23; `sdkVersion` from the newest instance. No long-poll counter until phase 6 (S2: later items hidden).

Additive fields: `GET /api/projects` → each `{ …, lastEventAt, activeKeys }` (probe `R8`, 0.20 ms for 10 projects); `GET /api/projects/:id/keys` → each `{ …, health: KeyHealth }`; `GET /api/projects/:id/delete-preview` → `200 { rows: Record<string, number>, keys: { id: string; label: string }[] }` from the existing `projectRowCounts` (probe `R9`, p50 10.35 ms on the heavy project).

### 9.6 Live view protocol (for the web app and `docs/console.md`)
```
GET /api/live                          (cookie; Accept: text/event-stream; read with fetch() by one leader tab per browser, P26)
← 200 text/event-stream; cache-control: no-store, no-transform

id: 9cd7fe13-1
event: hello
data: {"bootId":"9cd7fe13","heartbeatMs":25000}

: ping                                  (every 25 s)

id: 9cd7fe13-2
event: runs
data: {"projects":{"support-bot":["4f1c…","a9e0…"],"kb-assistant":null}}
                                        (≤ 1 per second per stream; only readable projects; null = refetch that project's lists)

event: bye
data: {"reason":"shutdown" | "signed-out"}
```
Refusals before the stream starts are problem JSON with their status: 401, 421, 503 `LIVE_STREAMS_FULL` + `Retry-After: 10` (no 404: the route names no project). The client is **not** `EventSource`: an `EventSource` hides the status and headers of a refusal (it only reaches `readyState` 2) and reconnects by itself after a 200 stream ends, `bye` included (`out/r3-live-browser.txt` T4–T5), so a signed-out tab would loop. The web app reads the stream with `fetch()` in one leader tab per browser, shares the events over `BroadcastChannel('steward-live')`, and each tab keeps its own project's entries (P26): on 401 or `bye` `signed-out` it goes to `/login?next=…&expired=1`; on 503 it waits `Retry-After`; on a network end or `bye` `shutdown` it backs off 2, 4, 8 … 60 s and the live line counts down to the real next attempt ("Reconnecting in 8 s", `blocks.js:114`). The server sends no `retry:` field.

### 9.7 Edge cases
A run whose end arrives between two page loads shows on two "Older" pages (P6; de-duplicated). A child run arriving before its parent's tool span is a row until that span arrives, then folds into its parent (P2); a run under the app's own tracing span, or under a tool span the exporter dropped, stays a row for good. A project with only workflow traces lists their stages. A session id holding `/` or `%` works URL-encoded. A run older than its project's span retention → trace 404 with the retention text; its usage still counts on the Usage page (usage kept forever). Clock-skewed app (`ts` hours off): lists sort by `started_at` (app time) as every screen shows app time; "abandoned" and the error window use `received_at`. A batch of 1,000 events touching 400 runs → one `runs` message with `runIds: null`. Logins switched off while streams are open: streams keep running (no session to re-check). Postgres down → reads answer 503 `DB_UNAVAILABLE`; open streams keep their heartbeat (it needs no database), a database error at the session re-check keeps the stream and retries at the next heartbeat, and only a session that is gone or expired ends it.

### 9.8 Tests
As in done-when; the cursor walk runs against the fixture with page size 7 so it crosses many pages; `test/subtree.test.ts` covers parent → children → grandchildren, a workflow with two stages and a resumed second workflow span, a child whose parent tool span is missing (a root of its own subtree until the parent arrives), a run under an external parent span id (`TraceContext`), and a child of a run span (no tool in between). `test/read-cursor.test.ts` also writes a row through `/v1/events` with a fractional `ms` (sub-millisecond `started_at`) and walks past it in both directions (L7).

### 9.9 The shared read fixture
`test/helpers/read-fixture.ts` posts **real events** through `/v1/events` (`runLoop` + `MockProvider` scenarios reused from `contracts/events/v1/` and `test/telemetry-*.test.ts` setups, re-stamped onto a fixed clock), so the reads are tested against rows the real writer made: 30 top-level runs over 40 days (2 open and recent, 2 open and 3 days old), one parent with two spawned children, one workflow with two stages and a resume, sessions of 1–4 runs plus 5 runs without one, one unpriced model, tool errors and a denial, two agents. Expected values are folded from the posted events by a function in the test helper, independent of `src/read/`.

### 9.10 Deliberate-break round
From the probes and the review: the r2 top-level rule restored (`parent IS NULL OR parent is workflow`: the external-parent and lost-parent tests red, H1); the trace read as "first 5,001 spans of the trace" (the 6,000-span shared-trace test red, M2); run failures grouped like span failures (the `errors.jsonl`/`denied.jsonl` count test red, M1); `nextAt` from the next 03:00 slot instead of `nextDue` (the failing-backup test red, M3); skew flagged only when positive, or regardless of `skewSeenAt` (key-health tests red, M4); metrics recorded in the ingest handler instead of the `onResponse` hook (the 401/429 error-rate test red, M8); the keyset bound dropped (no correctness change; A2 deep-page timing, L1); `requestId` missing from one of the four problem sources (problem test red, L3); the bench child given `process.env` (bench-env test red, H2); `STEWARD_CONSOLE_JOBS=off` ignored (job test red); the top-level rule as `EXISTS` (A2 runs-page target red on the full seed; no unit test, because a small test database is seq-scanned by the planner whatever the SQL); per-row usage by model-span PK instead of `run_id` (no correctness change; documented as performance-only, guarded by A2); millisecond cursor (`read-cursor.test.ts`: a fixture row at `.123000` after a `.123456` cursor row is skipped → red); no `close` handler (slot leak test red); cap checked after hijack (503 without `Retry-After` → red); `preClose` hook removed (`app.close()` > 1 s → red); `no-transform` dropped (header assertion red; Caddy leg in 3.4's smoke red); `no-store` dropped from the stream (problem/header test red); `canRead` bypassed (the hidden-project test red); events without their project id (the client spec in 3.3 and the `live.test.ts` shape check red); the failed-span predicate back to `error_code <> 'ABORTED'` (the null-code test red, N3); the bench child without `STEWARD_CONSOLE_LOGINS=on` (bench-env test red: the authenticated read is not exercised, N4).
Plus: running runs left in `runs` (red); abandoned computed from `started_at` instead of `received_at` (skewed-clock fixture red); subtree numbers replaced by own numbers (parent-row test red); children listed as rows (top-level test red); `running` group filtered by `agent` (sketch-parity test red); unpriced summed as 0 (`costUsd: 0` instead of `null` → red); cursor filter hash ignored (`INVALID_CURSOR` test red); publish before commit (failed-batch test sees an event → red); publish to every project (isolation test red); no coalescing (>1 message/s test red); no session re-check at heartbeat (revoked-session test red); `requestId` missing from problems (red); `no-store` missing (red); usage window by `received_at` (skewed fixture red); `days` without empty days (count test red); ABANDONED group from the whole history (window test red); `delete-preview` as admin-only (A7 red); a new route without `config.role` (boot red, existing guard).

### 9.11 Validation
`STEWARD_TEST_PG=… pnpm --filter @mainactordev/steward-console-server check` on Node 24.24.0; `CI=true npx pnpm@10.34.10 check` (root, Node 24.12.0); `bench:a2 --seed full` and `bench:ingest` on a local PostgreSQL 17.12 (embedded binaries as in phase 1 when Docker is down).

## 10. Stage 3.2 — web shell, account and admin screens (PR 3.2)

### 10.1 Objective
The Console has a web app built 1:1 from sketch A on the repo's design contract: anyone can claim the first admin, sign in, accept an invite or reset, change their password, and admins manage projects, keys and users and read the audit log — in the browser, light or dark, from 375 px up.

### 10.2 Done when
1. First commits, in order and separate from code: (a) `docs: phase 2 sketch round` — `sketches/console/` from `console/2-sketches` (`ce19a1a`, `450bd88`), unchanged; (b) `docs: DESIGN.md` — repo-root `DESIGN.md` = `sketches/console/design-a.DESIGN.md` with the name and the "Draft for the phase 2 sketch round" line updated, every token value unchanged (a test diffs the token blocks).
2. G2: `npx @google/design.md@0.5.0 lint DESIGN.md` → 0 errors; `export --format css-tailwind` equals the committed `console/web/src/styles/tokens.export.css`; `scripts/theme.mjs` output equals the committed `theme.css` (P18); the count of `orphaned-tokens` warnings is recorded in `docs/design-system/README.md` (40 on the sheet before the mapping block exists, `sketches/console/README.md`).
3. Project records exist (`ui-design-system`), including the two phase-3 waivers: `docs/design-system/debt.md` holds a **G3 waiver row** (file `console/web`; rule "G3: Storybook `addon-vitest` with `a11y: { test: 'error' }`, per-component stories"; reason: §1a V3 — states covered by `@vue/test-utils` state tests (G3) and Playwright + axe on real pages (G4/G5); owner: the repo owner; date: the 3.2 merge date; revisit: when a composite is used outside the pages G4 sweeps) next to the G5 first-run row; `docs/design-system/components.md` documents every composite in place of Storybook doc pages (when to use, props, states with the screen that shows each, keyboard map, the sketch file and line it comes from, lifecycle `stable`/`new`); `docs/design-system/README.md` (export path, CLI version 0.5.0, fixed widths 1600 / 1280 / 760 / 375, themes light/dark, the shadcn-vue style and mapping file), `docs/design-system/debt.md` (waivers: file, rule, reason, owner, date), `console/web/src/components/ui/PROVENANCE.md` (registry item + shadcn-vue 2.9.0 per copied component, and the vendored `shadcn-vue.css`).
4. `pnpm --filter @mainactordev/steward-console-web check` = `vue-tsc --noEmit` + Vitest (unit and `@vue/test-utils` behaviour tests per composite state) + `vite build` (no Storybook, D3): all green on Node 24.24.0 (the probe build also passed on 24.12.0; the web package declares the server's `engines.node >=24.16` and is not part of the root SDK check).
5. The server serves the built app (P13): page routes return `index.html` with `no-cache` and the P12 CSP; `/assets/*` immutable; a missing asset and any unknown `/api` path → 404 problem JSON; A3 (`allow-list.test.ts`) lists the app shell and assets as public and checks they hold no data (`index.html` has no JSON, no ids).
6. Playwright (`console/web/e2e/*.spec.ts`, Chromium 1.66.x, against the real server and a seeded Postgres): every 3.2 screen in **every state sketch A draws** — `normal`, `empty`, `loading`, `error` plus the screen's `C.EXTRA_STATES` (`core.js:164`) — × role (admin, member, logins off), plus these contract states: 409 `ALREADY_CLAIMED`, 410, 401, 429, session expired, `key created`, `409 PROJECT_EXISTS`, `409 LAST_ADMIN`, `409 EMAIL_TAKEN`; nothing from the "Undrawn, not built" list (§10.7); the gate numbers in §10.8 at the four widths × two themes; **0 CSP violations** (`csp.spec.ts`).
7. The "sketch shows | built | why" table (§10.7) rows for 3.2 are all built or carry their reason; G6 vision review of each 3.2 screen against `sketches/console/shots/a-*.png` with each claim confirmed by DOM rects or computed style.
8. The image builds the web app (P21) and the Compose smoke test (`console/deploy/smoke.sh`) also fetches `https://localhost:18443/` (200, `content-security-policy` present once) and one hashed asset (immutable); Caddy's CSP line is gone.
9. Deliberate-break round (§10.10) all red; root, server and web checks green.

### 10.3 The `console/web` package
- `console/web/package.json`: `@mainactordev/steward-console-web`, private, `type: module`, `engines.node >=24.16` (same as the server, one image), scripts `dev` (Vite with a proxy of `/api` and `/v1` to `127.0.0.1:7430`), `build`, `typecheck` (`vue-tsc --noEmit`), `test` (Vitest), `check` (typecheck + test + build), `e2e` (Playwright), `theme` (P18). Added to `pnpm-workspace.yaml`. Its dependencies are the §14 rows.
- `console/web/tsconfig.json` (P16), `vite.config.ts` (`@vitejs/plugin-vue`, `@tailwindcss/vite`, alias `@` → `src`), `vitest.config.ts` (happy-dom; `maxWorkers: 2`), `playwright.config.ts` (Chromium only, `webServer` = the Console server with `STEWARD_CONSOLE_WEB_DIR=dist`, fixed widths as projects), `components.json` (hand-written, P15), `index.html` (no inline script or style).
- `src/main.ts` (theme from `localStorage` else `prefers-color-scheme`, set on `<html>` before mount; router; TanStack Query client with `retry` off for 4xx and Retry-After-aware for 503), `src/router.ts`, `src/nav.ts` (**the nav registry**: one entry per destination with `phase` and `enabled`; 3.2 enables Admin; 3.3 enables Monitor; Control entries exist with `enabled: false`, S2), `src/api/client.ts` (fetch with `credentials: 'same-origin'`, JSON + `content-type: application/json` on writes so CSRF passes, problem parsing incl. `requestId` and `Retry-After`; a 401 on any call → `/login?next=…&expired=1`), `src/api/problems.ts` (code → fix text), `src/api/types.ts` (re-exports the response types the server's `src/read/schemas.ts` exports as `z.infer<…>` aliases: the server package is a `workspace:*` devDependency of the web package and `schemas.ts` is its `./read-schemas` `exports` subpath; the file imports only `zod`, resolved from the server package, so `vue-tsc` checks it under the web tsconfig without Node types; `import type` only, nothing of the server is bundled, L6), `src/format.ts` (the sketch's formatters ported 1:1: `usd`, `costCell`, `tok`, `dur`, `abs`, `rel`, `bytes`, `mid`, `pct`, `delta`; unit-tested against the sketch's outputs), `src/styles/{tokens.export.css,theme.css,shadcn-vue.css,app.css}`, `src/components/ui/*` (shadcn-vue copies), `src/components/*` (composites: `StatusPill`, `CostCell`, `IdCell` + copy, `ProblemBlock`, `EmptyState`, `MemberNote`, `PageHeader`, `KeyOnceDialog`, `InviteLinkDialog`, `ConfirmDialog`), `src/layouts/AppShell.vue` (sidebar, switcher, user menu, narrow top bar), `src/pages/*`.
- Routes (all history mode; the server's SPA fallback, P13): `/setup`, `/login`, `/invite` (token in the fragment), `/reset`, `/admin/projects`, `/admin/projects/:id`, `/admin/users`, `/admin/audit`, and in 3.3 `/p/:projectId/{runs,runs/:runId,sessions,sessions/:sessionId,errors,usage}`, `/admin/system`; `/` → the last project's Runs (3.3) or `/admin/projects` (3.2); anything else → the not-found page. URL state as the contract's §0 says: filters, cursor, selected run (`?run=`) and span (`?span=`) live in the query.
- Server side (`console/server`): `src/web.ts` (P13), `src/app.ts` registers it after the API, sets the P12 headers on HTML and assets; `src/config.ts` gains `STEWARD_CONSOLE_WEB_DIR`.
- Deploy: `console/deploy/Dockerfile` gains the `web` stage (P21); `Caddyfile` drops its CSP line (P12); `smoke.sh` gains the two web checks (done-when 8). CI: a `console-web` job (Node 24.24.0, the Postgres action, `pnpm --filter @mainactordev/steward-console-web check`, `npx playwright install --with-deps chromium`, `pnpm --filter @mainactordev/steward-console-web e2e`, screenshots uploaded as an artifact on failure).

### 10.4 Design contract setup (the `ui-design-system` greenfield path, steps 4–5)
1. `DESIGN.md` from sheet A (done-when 1b); lint 0 errors.
2. Export (P18) and the generated `theme.css`: `:root` and `.dark` hold the role tokens (`--surface-default`, `--text-primary`, `--accent-solid`, `--status-danger-bg` …) under identical names; `theme.mjs` writes only `var()` references (`:root { --surface-default: var(--color-light-surface-default) … }`, `.dark { --surface-default: var(--color-dark-surface-default) … }`), so every literal stays in the export; the shadcn-vue mapping block maps `--background` → `surface-default`, `--foreground` → `text-primary`, `--card`/`--popover` → `surface-raised`/`surface-overlay`, `--primary` → `accent-solid`, `--primary-foreground` → `accent-on`, `--secondary`/`--muted`/`--accent` → `surface-hover`, `--muted-foreground` → `text-secondary`, `--destructive` → `status-danger-solid`, `--border` → `border-default`, `--input` → `border-default`, `--ring` → `border-focus`, `--chart-1…5` → `dataviz-cat-1…5`, `--sidebar*` → the sidebar roles, `--radius` → `rounded.md` (4 px). This block is the only place a shadcn-vue variable is set. G1 runs the `ui-design-system` script, copied to `console/web/scripts/g1-token-literals.sh` (it needs ripgrep; the CI job installs it), with `src/styles/tokens.export.css` as the token file; literals inside the vendored `shadcn-vue.css` are either remapped or waived in `debt.md` as vendored.
3. Tailwind v4: `app.css` imports `tailwindcss`, `tw-animate-css`, the vendored `shadcn-vue.css`, then `tokens.export.css` and `theme.css`; `@custom-variant dark (&:is(.dark *))`. Density: the 32 px row and 28 px control tokens (`row-compact`, `control`) drive table rows and inputs.
4. Copy only what a screen in this PR uses (`ui-design-system`: no component directory without a consumer): button, input, native-select, popover, command, dialog, sheet, dropdown-menu, tooltip, skeleton, alert, badge, table, sidebar, sonner, separator (3.2); tabs (3.3, span detail). Each copy → `PROVENANCE.md`; local edits are listed there per file: the sidebar's width (from the `sidebar` token), breakpoint 1024, shortcut and cookie removed, the drawer width override (D8, §10.7 rows 2 and 6); `utils.ts` on `clsx` + `tailwind-merge` (P15). `table` is used for plain tables only; the treegrid is our own composite (P17).

### 10.5 Screens in 3.2 (states from `sketches/console/screen-contract.md`)
Shell (§1) · Setup (§2) · Sign in (§3) · Accept invite (§4) · Reset password (§5) · Change password dialog (§6) · Projects list and project page with keys, connect snippet, settings, danger zone (§12) · Users with row menu and dialogs (§13) · Audit log (§14) · 403 problem page · not found. The default landing is Projects until 3.3.

### 10.6 1:1 build rules
- The sketch (`sketches/console/variant-a.html` from `src/variant-a.*`, `blocks.js`, `admin.js`, `core.js`, `base.css`, `variant-a.css`) is the spec, chrome included. Layout values come from `variant-a.css`/`base.css` **mapped to tokens** (no literal copied; a value with no token is a `DESIGN.md` change first, `ui-design-system` "changing the contract").
- Copy text verbatim from the sketch (titles, hints, empty and error copy, dialog copy, button labels, member note) unless §10.7 lists a change.
- Anything in the sketch that only exists as sketch mechanics (the control strip, mock states, `D.NOW`, invented data) is not built; anything the sketch draws that has no backing field is in §10.7 with its disposition.
- Components: in-repo composite → shadcn-vue item → raw Reka part → new composite (`ui-design-system` reuse order); the treegrid, the waterfall bar and axis, and the SVG bar chart are new composites (needed by ≥ 2 screens or named in `DESIGN.md` Components).

### 10.7 Sketch shows | built | why (3.2 and 3.3; `sketches/console/src/*` line refs)

| # | Sketch shows | Built | Why |
|---|---|---|---|
| 1 | Dashed sketch control strip (screen, state, theme, role, "Later items") | not built | sketch-only control (`core.js:157-179`) |
| 2 | 232 px sidebar, brand, Monitor / Control / Admin groups (`variant-a.js:9-48`; `sidebar: 232px` in `design-a.DESIGN.md`) | built on the shadcn-vue `Sidebar` copy **edited to the sketch** (D8): width from the `sidebar` token (stock 256 px), docked from 1024 px (stock 768 px), the Ctrl/⌘+B shortcut and the `sidebar_state` cookie removed (not drawn); the edits are listed in `PROVENANCE.md`; Control group hidden; Monitor enabled in 3.3 | S2; nav registry; review M6 (`out/r3-sidebar.txt`) |
| 3 | "Later" tags, placeholder pages, run Content tab, Content/OTLP box on the project page | not built | S2 (hidden until their phase) |
| 4 | Project switcher popover: search, name + mono id, check on current, admin footer "Create or manage projects"; same page after switching; last project remembered (`variant-a.js:50-53,15`) | built (Popover + Command; `localStorage`) | 1:1 |
| 5 | User menu: Change password, Dark/Light theme, Sign out; logins-off note (`variant-a.js:55`) | built (DropdownMenu) | 1:1 |
| 6 | Below 1024 px: 48 px top bar, menu button, off-canvas drawer, Esc closes (`variant-a.js:56,183-184`) | built (the edited copy's mobile `Sheet`, 232 px: the copy also overrides the Sheet's `data-[side=left]:w-3/4 sm:max-w-sm`, which otherwise makes the drawer 384 px) | 1:1; `out/r3-sidebar.txt` |
| 7 | Auth cards: setup, sign in (401 / 429 / expired / "Forgot your password?" with the CLI line), invite, reset, logins-off card (`blocks.js:11-50`) | built | 1:1; the 429 text takes its minutes from `Retry-After` |
| 8 | Runs: search, status chips Error / Abandoned / Aborted / OK, agent select, Clear all (`blocks.js:58-72`) | built; agent list from `GET …/agents`; native `<select>` | P14 (no style injection); data-derived list |
| 9 | "Running now (N)" pinned group with `agent: current` summary, then "Finished" (`variant-a.js:62-67`) | built; the group ignores the filters, as drawn | 1:1 (`running` is not narrowed, §9.5) |
| 10 | Runs columns Status (+ code), Started, Agent, Duration, Cost, Tokens, Calls, Run, Session (`blocks.js:75-90`) | built; numbers are the subtree's | D1, P2 |
| 11 | Live line "Live · updated N s ago" / "Live updates paused. Reconnecting in 8 s [Reconnect]" (`blocks.js:113-115`) | built on the live view (§9.6) | 1:1; seconds count the real backoff |
| 12 | Pager "N runs on this page · newest first", Newer / Older (`blocks.js:101`) | built on cursors (P5) | 1:1 |
| 13 | Run peek drawer with "Spans worth a look" (`variant-a.js:72-93`) | built; "worth a look" = the first five failed spans and sub-runs of the run's trace, from the trace route | sketch data was invented; this rule reads real fields |
| 14 | Peek "Now" line for running runs (`current`) | built from `RunRow.current` | §9.5 |
| 15 | Empty runs: exporter snippet with the project id, Create a key / Ask an admin, "Check ingest health" (`blocks.js:103-112`) | built; the snippet's URL is the page's own origin + `/v1/events` | the Console is served at its public URL |
| 16 | Trace header with run and trace ids + copy, "Next error" (`variant-a.js:94-120`) | built | 1:1 |
| 17 | Abandoned banner on the trace (`blocks.js:165`) **and** the abandoned callout in the run peek drawer (`variant-a.js:79`), both "No end was received 24 h after the last event…" | both built with the text "No end was received within 24 h of this run's first event. The app may have crashed or lost its queue; the tail of this run is missing." | the rule uses the run's `received_at` (design, P1), not the last event's; honest wording; review L10 |
| 18 | Running banner "Open spans grow as events arrive (live)" | built (trace refetches on `runs` events naming its runs) | 1:1 |
| 19 | Stats: Status, Agent, Started, Duration, Hops, Model / tool calls, Tokens, Cost (`blocks.js:155-162`) | built | 1:1 |
| 20 | Treegrid rows with twisty, kind icon, label, "sub-run" tag, status, duration, tokens, cost (run rows: subtree cost), waterfall bar + axis; APG keys (`variant-a.js:102-117`, `blocks.js:121-209`) | built as our own `SpanTreegrid` (`div role=treegrid/row/gridcell`, a flatten of the expanded rows, as the sketch; no table library, D6/P17) | 1:1 |
| 21 | Span detail: fixed panel ≥ 1440 px, drawer below; error callout with the deny reason; kvs per kind (`blocks.js:169-190`) | built | 1:1 |
| 22 | Tool detail "Retry: second call after the failed one" (`blocks.js:184`) | **not built** | no event carries a retry link (`src/telemetry/events.ts:44-52`); the row only rendered on invented data |
| 23 | Model detail "Attempts (retried by the router)" from `served.attempts` | built | real field (`events.ts:32`) |
| 24 | Sessions table + footnote "N runs in this period have no session and are not listed" (`blocks.js:212-220`) | built; footnote reads "N runs have no session and are not listed" | the page has no period; the count covers the project's kept runs |
| 25 | Session drawer: Runs, first → last, Tokens, Cost, runs table linking to traces (`variant-a.js:121-129`) | built (route `/p/:pid/sessions/:sessionId` opens it over the list) | 1:1 |
| 26 | Errors: code + plain meaning, Where (kind icon, name, "(derived)"), Count, Runs, First / Last seen, "Newest run" link to the failing span (`blocks.js:225-233`) | built; meanings for the SDK's known codes (§2) in `src/api/errorCodes.ts`, else "unknown code" | 1:1; the meaning list is the SDK's real codes, not the sketch's sample |
| 27 | "last 24 h" fixed (no range control drawn) | built as drawn | D2 |
| 28 | Usage: range 7d / 30d / 90d; KPIs with "vs previous 30 d" deltas and the unpriced note; stacked SVG chart with legend; all-unpriced → tokens chart; by model / by agent tables (`blocks.js:236-266`; delta label `core.js:63`); chart caption "last 30 days", its `aria-label`, and x-axis ticks at fixed indices 0 / 10 / 20 / 29 (`blocks.js:252-254`) | built; the delta label, the caption and the `aria-label` name the chosen range ("vs previous 7 d", "last 7 days"); x-axis ticks at fractions 0, ⅓, ⅔ and the last day of the range | 1:1; the sketch's text and ticks were fixed to its default range (review L9) |
| 29 | Projects table: Project, Id, Active keys, Last event, Retention, Created (`admin.js:9-16`) | built on 3.1's `lastEventAt`, `activeKeys` | §9.5 |
| 30 | Create project dialog (Name, Id with 409 inline, Keep run details) (`admin.js:106`) | built | 1:1 |
| 31 | Keys table with Ingest health (dropped, clock skew pill when `skewMs > 300_000`, "ok · N rejected · SDK x") and Revoke (`admin.js:29-38`; System `admin.js:90`) | built on `KeyHealth` (P23): the skew pill shows when `abs(skewMs) > 5 min` and it was seen in the last 24 h; an older skew shows muted "skew last seen <date>"; dropped counts instances seen in the last 30 days | the sketch's rule misses negative skew and flags a stale skew forever (`skew_ms` is signed and sticky); review M4 |
| 32 | Create key → key-once dialog (warning, secret + copy, id / scope / project, snippet) (`admin.js:108-110`) | built | 1:1 |
| 33 | Settings form with "forever" text for usage retention (`admin.js:18-27`) | built; empty or "forever" sends `null` | 1:1 |
| 34 | Delete project dialog with row counts before confirming, type-to-confirm (`admin.js:113-115`) | built on `delete-preview` | §9.5 |
| 35 | Users table, "(you)", state pills, Add user → invite link dialog (`admin.js:44-50,116-118`) | built | 1:1 |
| 36 | User row menu rendered as a dialog holding a menu list (`admin.js:119-126`) | built as a DropdownMenu on the row's "…" button | the trigger already declares `aria-haspopup="menu"`; the dialog was sketch mechanics; APG menu button |
| 37 | Change role (radios, 409 LAST_ADMIN), New invite link (invited only), Reset password → CLI command, Disable / Enable, Sign everyone out (`admin.js:127-134`) | built | 1:1 |
| 38 | Audit table with action words, target, detail summary + expandable JSON; pager "Newest first · 50 per page" with Older (`admin.js:53-70`) | built; no "Newer" (not drawn; the route pages with `before` only) | 1:1 |
| 39 | System: banners, Ingest tiles (events/min, error rate, p95 ack, DB pool, live streams, **long-polls**), Jobs, per-key health, Storage, Unknown events, "checked N ago" (`admin.js:73-93`) | built; the long-polls tile is hidden until phase 6 | S2 (it would read 0 / 200 for a feature that does not exist) |
| 40 | Disk budget tile "warning at 80 %" and "Backup volume free … of N budget" (the screen contract §15 says "from the backup job's `freeBytes`") | built per P20 from a live `statfs` of the backup volume (or the configured budget) | deviation from the contract: a value read once a night is stale for a warning tile; design §Failure modes (review M7) |
| 41 | Problem block: title, detail, fix, `status code`, "request <id>", Retry after N s, Retry (`core.js:129-136`) | built; `requestId` from the server (P19) | 1:1 |
| 42 | Toasts ("Copied", "Saved. The change is in the audit log.", …) | built (vue-sonner) | 1:1 |
| 43 | Dialogs move focus in and back but do not trap it (`sketches/console/README.md`) | built with focus trapped (Reka `Dialog`) | APG dialog; the README names this as a build-time fix |
| 44 | Inline lucide-style SVG icons (`core.js:67-117`) | `@lucide/vue` icons of the same shapes | same icon set, maintained package |

Additional rows (r3):

| # | Sketch shows | Built | Why |
|---|---|---|---|
| 45 | The live line and its countdown (`blocks.js:113-115`) over one stream per tab (sketch mechanics) | one stream per browser, shared by the tabs (P26); the countdown shows the real next attempt; a revoked session goes to sign-in | `out/r3-live-browser.txt` (review M5) |
| 46 | Every timestamp with `received_at` shown in the span detail (`blocks.js:186`) | built as drawn: always shown | the contract §0 says "only when skew > 5 min"; A draws it always (S1), and the two-clock rule is easier to read when both are visible |

**Undrawn, not built** (D2; the screen contract lists them, sketch A does not draw them; each can come later as its own change):
- Errors range switch (24 h / 7 d / 30 d); Errors stays "last 24 h" (contract §10).
- Audit filters (S1; contract §14).
- A "Running" status chip (contract §7; running runs are their own group).
- `by=` grouping on Usage (the sketch shows all groupings at once; contract §11).
- The Runs `session` filter (contract §7); the search box matches session ids instead (`q`, §9.5).
- The trace header's session link (contract §8; A's header stats have no session, `blocks.js:155-162`; the session id is in the span detail).
- Loading timing "nothing under 1 s, then skeleton, over 10 s 'Still loading' + Cancel" (contract §0): A draws the skeleton, so the skeleton shows at once; no delay, no "Still loading", no Cancel.
- Keys `scope` and `created` (date) columns (contract §12; A's keys table has Label, Key id, Status, Last used, Ingest health, Created by and the admin's actions, `admin.js:33`).

### 10.8 Verification gate (numbers per stage; `ui-design-system` `references/verification-gate.md`)

| Gate | Check | Pass |
|---|---|---|
| G1 | `console/web/scripts/g1-token-literals.sh console/web src/styles/tokens.export.css --changed origin/main` | 0 hits on added lines (copied shadcn-vue stock literals: remapped to tokens or waived in `debt.md` with provenance) |
| G2 | design.md `lint`; export drift; `theme.mjs` drift | 0 errors; no drift |
| G3 | `vue-tsc --noEmit`; Vitest (unit + `@vue/test-utils` behaviour tests: each composite mounted in each of its states — e.g. `StatusPill` per status, `CostCell` priced / unpriced / partly unpriced, `ProblemBlock` with and without `Retry-After`); `vite build` | all green. No Storybook (D3, deviation V3): accessibility, contrast and visuals of every state are G4/G5 on real pages; the G3 Storybook rule is waived in `docs/design-system/debt.md` (§10.2-3) |
| G4 | Playwright at 1600 / 1280 / 760 / 375 × light / dark over every screen × state × role (member, admin, logins off). States come from fixtures, not a server route: `normal`, member and logins-off run against the real server and the seeded database (a second server with `STEWARD_CONSOLE_LOGINS=off` for logins off); `empty`, `loading`, `error` and the drawn extra states stub the page's `/api` calls with `page.route()` from `e2e/fixtures/states.ts` (empty bodies, a never-resolving request, a problem JSON, a 503 + `Retry-After`), so no test-only code ships in the image: `AxeBuilder` with the tags axe 4.14.1 runs (`wcag2a, wcag2aa, wcag21a, wcag21aa, wcag22aa`, as the probe recorded); computed contrast of every rendered text/surface pair; `npx impeccable@4.13.16 detect` (after `impeccable telemetry off`; the CLI asks to send usage data); geometry; keyboard walks (table: headers and rows reachable, Enter opens; treegrid per APG; dialog: focus in, trapped, Esc, focus back; menu; combobox; sidebar drawer); one `prefers-reduced-motion: reduce` run | axe 0 critical/serious; text ≥ 4.5:1 and non-text ≥ 3:1 with the five worst pairs reported, none below the sheet's own floor (lowest text pair 4.84 light / 6.89 dark, `sketches/console/contrast.md`); 0 `design-system-*` hits; **0 horizontal overflow** (the sketch's drill: 0 of 1,816 combinations); targets ≥ 24 × 24 px; focus outline ≥ 2 px in `border-focus` on every stop; transitions 0 ms under reduced motion; 0 CSP violations |
| G5 | `toHaveScreenshot` per screen × width × theme | 3.2: **N/A on the first run** (no baselines yet; recorded in `debt.md`), baselines generated by the CI job and committed after G6 passes; 3.3: within threshold for every 3.2 and 3.3 screen |
| G6 | each screen vs `sketches/console/shots/a-<screen>-<width>-<theme>.png`; numeric parity where the sketch's drill measured it | every element of §10.7 "built" present; at 1280 × 800 light the Runs list shows **≥ 15 finished rows** above the fold (sketch: 15), 760 × 800 ≥ 11, 375 × 812 ≥ 9 (3.3); claims confirmed by DOM rects / computed style before acting |
| G7 | report in the PR body | numbers per gate, waivers, open debt, and "automated accessibility checks are a floor" |

### 10.9 Tests
`console/web/src/**/*.test.ts` (formatters vs the sketch's outputs; the API client's problem and 401 handling; nav registry; each composite in each of its states with `@vue/test-utils`); `e2e/fixtures/states.ts` (the `page.route()` stubs per state); `console/web/e2e/{auth,projects,keys,users,audit,shell,csp,a11y,visual}.spec.ts`; server `test/web.test.ts` (P13 headers, fallback rules, `STEWARD_CONSOLE_WEB_DIR` missing → API only with one log line), `allow-list.test.ts` (shell and assets public, no data), `deploy.test.ts` (Caddyfile has no CSP line; Dockerfile has the web stage).

### 10.10 Deliberate-break round
Google Fonts `@import` re-added to `app.css` (CSP spec red: style-src-elem + connect-src); reka `Select` used for the agent filter (CSP spec red: inline style element); CSP header dropped from HTML responses (`web.test.ts` red); `index.html` served for `/assets/missing.js` (`web.test.ts` red); `index.html` served for `/api/nope` (red); `immutable` on `index.html` (red); a raw hex colour in a component (G1 red); a token value changed in `DESIGN.md` without re-export (G2 drift red); `theme.css` edited by hand (drift red); `exactOptionalPropertyTypes` back on (typecheck red; shows P16 is load-bearing); writes sent without `content-type: application/json` (e2e: every admin action 403 `CSRF`); dialog without focus trap (keyboard walk red); status shown by colour alone (a pill without its word: a11y spec red on the "icon + word" assertion); member sees "Create key" (role spec red); the stock sidebar restored (`shell.spec.ts`: 232 px at 1024 px, drawer at 1023 px, Ctrl+B changes nothing, no `sidebar_state` cookie — each red); the drawer width override removed (drawer 384 px, red); the shell's Admin entry hidden for members (members may view, spec red); logins-off user menu showing "Sign out" (spec red).

### 10.11 Docs
`docs/console.md` "Web app" (screens, roles, logins off, keyboard), "Install" updated (the image now serves the UI); `docs/design-system/README.md`, `debt.md` and `components.md` (one entry per composite added in this PR; 3.3 adds its own); `console/web/README.md` (dev server, the theme script, adding a component with `shadcn-vue add` and stripping the font import, provenance); README docs map row for the design system; CHANGELOG.

## 11. Stage 3.3 — monitoring screens and the System page (PR 3.3)

### 11.1 Objective
Members and admins see their runs live, open any run's trace with per-call cost, follow sessions, see what fails and what it costs, and see the Console's own health — on screens that match sketch A.

### 11.2 Done when
1. Runs (§7), trace (§8), sessions (§9), errors (§10), usage (§11) and System (§15) of `screen-contract.md` in **every state sketch A draws** — `normal`, `empty`, `loading`, `error` plus `C.EXTRA_STATES` (`core.js:164`: live lost, filtered empty, running trace, abandoned trace, all-unpriced usage, degraded System, backups off) — × role, plus the contract's "a code the UI does not know" (Errors) and "404 run deleted by retention" (trace), pass the §10.8 gate at every width × theme, with G5 active; nothing from "Undrawn, not built" (§10.7).
2. Live (`e2e/live.spec.ts`, P26): with the page open, a batch posted to `/v1/events` shows its run in "Running now" (start) and moves it to the finished table (end) without a reload, within 2 s; with **7 tabs open on 7 different projects** on a logins-off server over plain HTTP/1.1 (no Caddy) the server holds **one** stream, no tab's page load or API call times out, and a batch for project 4 updates only the tab on project 4; closing the leader tab hands the stream to another tab; stopping the server shows "Live updates paused" and the countdown equals the attempts made (2, 4, 8 s …); restarting it reconnects and refetches; revoking the session (`/api/sessions/revoke-all` from another browser) moves the tab to the sign-in page with "session expired"; a 503 `LIVE_STREAMS_FULL` waits its `Retry-After`; a member sees the same.
3. Keyboard: the treegrid walk (Down/Up, Right expands or enters, Left collapses or goes to the parent, Enter selects) and "Next error" cycle through failed spans; the peek drawer and session drawer close with Esc and return focus to the row.
4. The SVG chart has `role="img"` and an `aria-label` naming the range and grouping; every bar has a `<title>`; data-viz colours from `dataviz-cat-*` ≥ 3:1 on `surface-raised` (contrast sweep).
5. Numeric parity (G6): ≥ 15 finished rows above the fold at 1280 × 800 light, ≥ 11 at 760 × 800, ≥ 9 at 375 × 812.
6. The nav registry enables Monitor; `/` lands on the last project's Runs (or Projects when none exists).
7. Deliberate-break round (§11.5) all red.

### 11.3 Files
`console/web/src/pages/{RunsPage,TracePage,SessionsPage,ErrorsPage,UsagePage,SystemPage}.vue`; composites `RunsTable`, `RunningGroup`, `RunFilters`, `RunPeek`, `LiveLine`, `SpanTreegrid`, `WaterfallBar`, `WaterfallAxis`, `SpanDetail`, `SessionDrawer`, `UsageKpis`, `CostChart` (SVG), `SystemBanners`, `JobsTable`, `KeyHealthTable`; `src/live/leader.ts` (one Web Lock and one `BroadcastChannel`, both `steward-live`, per browser; fan-out filtered per tab by project, P26), `src/live/stream.ts` (fetch + `TextDecoderStream` SSE reader, ~40 lines: status, `Retry-After`, `bye`), `src/live/useLive.ts` (backoff 2 … 60 s, sign-in on 401 / `signed-out`, invalidation: a `runs` event invalidates the runs page 1 and running group, and any open trace whose run ids it names; `hello` and `visibilitychange` → visible refetch visible queries); `src/api/errorCodes.ts`; e2e specs `runs,trace,sessions,errors,usage,system,live`.

### 11.4 Tests
As in done-when; plus unit tests for the waterfall geometry (left and width percentages, minimum width 0.4 %, open spans extend to "now"), the chart scale (ticks at 0 / 0.5 / 1 of max × 1.1, as the sketch), the treegrid key handler, and `useLive`'s backoff, 401 handling and invalidation map, and the SSE reader's parser (split lines, comments, multi-line `data`).

### 11.5 Deliberate-break round
Live invalidation removed (live spec red); reconnect without backoff (spec counts reconnect attempts, red); one stream per tab instead of the shared leader, or a lock per project (the 7-tabs-on-7-projects HTTP/1.1 spec red: the 7th tab hangs); a tab not filtering by project (the project-4 spec red); `EventSource` instead of the fetch reader (revoked-session spec red: the tab keeps reconnecting instead of going to sign-in); the leader not handing over (closed-leader spec red); treegrid Right on a leaf expanding nothing and not moving focus (keyboard spec red); "Next error" skipping `denied` spans (red); cost shown as `$0.0000` for unpriced (unpriced spec red: the word "unpriced" missing); chart drawing unpriced models as zero-height bars with a legend swatch only (sketch shows "(unpriced, not drawn)" in the legend: spec red); System long-poll tile shown (S2 spec red); a banner shown by colour only (a11y spec red); the 1280 runs page with 40 px rows (parity: fewer than 15 rows, red).

### 11.6 Docs
`docs/design-system/components.md` entries for every composite 3.3 adds (`SpanTreegrid` with its full keyboard map, `WaterfallBar`, `CostChart`, …); `docs/console.md` "Monitoring" (what each screen shows, running vs abandoned, why a run's numbers include its sub-runs, unpriced, the live line, one stream per browser and what "paused" means behind other proxies; why a session can count more runs than the Runs list shows: sub-runs, L11) and "System page" (each banner, what to do about it, the disk budget rule); CHANGELOG; the plan's implementation record.

## 12. Stage 3.4 — image publishing and docs (PR 3.4)

### 12.1 Objective
Installs run a published, multi-arch, provenance-attested image pinned by version; the owner can verify it, upgrade it, and run A2 on the real server.

### 12.2 Done when
1. `.github/workflows/console-image.yml` runs on `push` to `main` (paths `console/**`, `src/**`, `package.json`, `pnpm-lock.yaml`, the workflow) and on tags `console-v*`; permissions `contents: read`, `packages: write`, `id-token: write`, `attestations: write` on the publish job only; it builds `console/deploy/Dockerfile` for linux/amd64 and linux/arm64 (D5), pushes `ghcr.io/mainactordev/steward-console` with the D4 tags and OCI labels (`org.opencontainers.image.source`, `.revision`, `.version`, `.licenses=MIT`), with `docker/build-push-action` `provenance: false` and no `sbom` (P21: the one attestation is GitHub's), attests with `actions/attest-build-provenance` (`subject-name`, `subject-digest` from build-push's output, `push-to-registry: true`), then a second job pulls **by digest**, runs `gh attestation verify oci://ghcr.io/mainactordev/steward-console@<digest> -R MainActorDev/steward`, and runs `console/deploy/smoke.sh` with `STEWARD_CONSOLE_IMAGE=…@<digest>`.
2. Pull requests build the image (amd64, no push) in the existing `console` job and smoke-test it, as today; only `main` and tags publish.
3. Third-party actions pinned by commit SHA with the version in a comment (latest releases, read 2026-12-18): `docker/setup-qemu-action` v4.4.0 `99012661954931238ded8c8b007157a8430204e1`, `docker/setup-buildx-action` v4.4.1 `f87e5991a6d7451dcb8d9637bfbc97413f497069`, `docker/login-action` v4.8.0 `8aa5831fb8d48d8f76594c7ddde61ae58019f550`, `docker/metadata-action` v6.2.0 `dc802804100637a589fabce1cb79ff13a1411302`, `docker/build-push-action` v7.4.0 `c3c9e263c25d99ce0380d002d59b67737d91b0dc`; GitHub's own `actions/attest-build-provenance` v4.2.2 `4d101475d8b20a2381f78447822ac1eab6504dd8` (pinned too). Re-read at stage start; Dependabot's `github-actions` ecosystem keeps them current afterwards.
4. `console/deploy/compose.yml` uses `image: ${STEWARD_CONSOLE_IMAGE:-ghcr.io/mainactordev/steward-console:0.1.0}`; `console/deploy/compose.build.yml` (override) builds locally for contributors; the `console` CI job keeps building `steward-console:local` and smoke-tests it through `STEWARD_CONSOLE_IMAGE=steward-console:local`, so PRs test their own code; Dependabot gains the `docker-compose` ecosystem for `console/deploy`.
5. A2 nightly: `.github/workflows/console-a2.yml` (schedule `17 3 * * *` + `workflow_dispatch`) seeds the **small** seed and runs `bench:a2 --seed small`; the job fails when a target is missed by more than 2× (a regression signal on shared runners, design A2) and uploads the JSON result.
6. `steward-console bench a2 --seed full|small` (a sub-command in the image, reading `STEWARD_CONSOLE_DATABASE_URL` for the **scratch** database) starts its server child with the explicit environment of P25 (jobs off, no backup directory, logins on with a matching public URL on a fixed free port of `127.0.0.1`, never `process.env`), refuses a database that holds any project whose id does not start with `bench-`, and the runbook in `docs/console.md` "Before go-live: A2 on the server" says: create a scratch database on the server's Postgres, run `docker compose exec console steward-console bench a2 --seed full` with `STEWARD_CONSOLE_DATABASE_URL` pointing at it, read the table, drop the database; the production `/backups` directory is untouched (checked by `test/bench-env.test.ts`, 3.1).
7. Docs: `docs/console.md` "Install" (pull by version, verify with `gh attestation verify`), "Upgrade" (bump the tag, the automatic pre-migration dump, rollback = previous tag + restore of that dump when a migration ran), "Image tags" (D4), "Releasing"; README install line; CHANGELOG `0.1.0`; console package versions `0.1.0`.
8. Deliberate-break round (§12.4) all red; the first publish checked by hand after merge (`gh attestation verify` exit 0; both platforms in `docker buildx imagetools inspect`), recorded in the implementation record.

### 12.3 Tags (D4)
`docker/metadata-action`: on `console-v*` tags `type=match,pattern=console-v(\d+\.\d+\.\d+),group=1` and `type=match,pattern=console-v(\d+\.\d+),group=1`; on `main` `type=edge,branch=main`; always `type=sha,format=long` (every build traceable to its commit); `flavor: latest=false`. The release checklist bumps `console/server/package.json` and CHANGELOG, then tags `console-v0.1.0`; a workflow step fails when the tag and the package version differ.

### 12.4 Deliberate-break round
`id-token: write` removed (attest step red); attestation for a wrong digest (verify job red); smoke run against a locally built image instead of the digest (the job asserts the running container's image digest equals the published one: red); arm64 dropped (the job asserts the manifest list holds exactly `linux/amd64` and `linux/arm64`, no `unknown/unknown` entry: red); the `web` stage without `--platform=$BUILDPLATFORM` (the workflow asserts the arm64 build log runs Vite once, on the runner's platform: red); `console/web/package.json` missing from the deps stage (frozen-lockfile install red); tag/version mismatch (red); an unpinned third-party action (`test/workflows.test.ts`: every `uses:` outside `actions/*` and `pnpm/*` is a 40-hex SHA: red); a `latest` tag produced (metadata assertion red).

### 12.5 Edge cases
A fork PR cannot push (publish jobs run on `main` and tags only). A new GHCR package starts **private**: the first publish needs the owner to make it public once (runbook step; the workflow cannot). The attestation is signed through Sigstore's public instance (public repo) and stored with the repository; `gh attestation verify` needs network. arm64 builds run the per-target deps stage under QEMU (`pnpm install`, native `@esbuild/linux-arm64`); the Vite build runs once on the runner's platform (`FROM --platform=$BUILDPLATFORM`, P21) and its static output is copied into both images; the workflow caches with `cache-from/cache-to: type=gha`. The workflow could not be exercised from planning (no push); the stage proves it on its first `main` run.

## 13. A2 — bench method and targets

- Where: `console/server/bench/a2.ts`, `bench/seed.sql`, `bench/README.md` (design §Repo layout: "bench/ the A2 load script").
- Seed: `full` = the probe's generator (`research/20261218-console-phase3-premises/seed.sql`) moved into the repo and parameterised: 10 projects (`bench-00` … `bench-09`), one year, ~36,500 top-level runs, ~1.54 M spans, ~0.52 M usage rows, heavy project ~327 K spans; `small` = one project, 30 days (CI). Seeded with SQL straight into the real schema after migrations (P22); `ANALYZE` after seeding.
- Load: the real server started as a child process (`bin/steward-console.ts`) with the explicit environment of P25 (jobs off, no backup directory, logins on with a matching public URL on a fixed free port of `127.0.0.1`; never `process.env`), signed in as the seeded **member** (P25), whose session cookie every request and every live stream carries; for each read route of §9.5, **200 requests** (design A2) at concurrency 4 with parameters drawn from the seed (random project, random page depth up to 40 for runs, random run ids for traces incl. the largest trace, all three usage ranges, session pages and details); ingest as `bench/ingest.ts` (200-event batches, concurrency 4); live: 200 open streams, 100 ingest batches at 10/s, publish-to-receive latency per stream.
- Records: per route p50/p95/p99/max and errors; ingest ack p50/p95/p99; live p95 and dropped streams; Console RSS sampled every second with `ps -o rss= -p <pid>` (max and end); Postgres version, `shared_buffers`, CPU model, Node version; written as JSON and a markdown table.
- Targets (design A2, extended): runs page p95 ≤ 300 ms; trace p95 ≤ 500 ms; ingest ack p99 ≤ 500 ms (design); every other read p95 ≤ 300 ms and live publish-to-receive p95 ≤ 1 s with 200 streams (this plan's extension: no screen slower than the runs page; the live line promises seconds); 0 errors. The probe measured every read at ≤ 35 ms p95 on the laptop, so a miss means a regression, not a tight margin.
- Runs: laptop in 3.1 (PR body); nightly small seed in CI (3.4); the owner's server before go-live and after any migration (3.4 runbook).

## 14. Dependencies (the owner's OK is needed for each new row; exact pins, read 2026-12-18 with `npm view`, `out/r3-npm-view.json`)

Reused from the workspace, no new approval: `vue` 3.5.47, `vite` 8.4.3, `@vitejs/plugin-vue` 6.1.1, `vue-tsc` 3.4.2 (as `demo/ui`); `typescript` 6.0.3, `vitest` 5.1.2 (root, `b7d555c`); `zod` 4.6.x (the server's; the web package imports only the `z.infer` types the server's `./read-schemas` subpath exports, L6); `@fastify/static` 11.0.0 (already a root **runtime** dependency; added to `console/server`'s `dependencies` at the same version). The server's workspace package becomes a `workspace:*` devDependency of the web package (types only).

New (9 bundled into the web app, 9 build- or dev-only; `@playwright/test` 1.66.1 → `playwright` 1.66.1 → `playwright-core` 1.66.1 exactly):

| Package | Version | Licence | Where | Why | Alternative considered |
|---|---|---|---|---|---|
| `vue-router` | 4.6.5 | MIT | web, bundled | history-mode routes with state in the URL (contract §0); as arc §6 proposed; one dependency (`@vue/devtools-api` ^6.6.4), peer `vue ^3.5.0` (D10, `out/r4-web-build.txt`) | 5.7.5 (current major; 16 dependencies of file-routing build tooling not used here) |
| `@tanstack/vue-query` | 5.108.8 | MIT | web, bundled | server-state cache; refetch on live events, on `hello` and on tab focus; retry rules (4xx never, 503 after `Retry-After`) | hand-written fetch cache (re-implements invalidation and de-duplication) |
| `reka-ui` | 2.12.0 | MIT | web, bundled | the primitives under the shadcn-vue copies (dialog, menu, popover, combobox, tooltip, sheet, tabs) | headless-ui-vue (fewer primitives; shadcn-vue is built on Reka) |
| `@vueuse/core` | 15.1.0 | MIT | web, bundled | required by the copied sidebar (`useMediaQuery`, `useVModel`) and other copies (`reactiveOmit`) | strip it from the copies (forks them) |
| `class-variance-authority` | 0.7.1 | Apache-2.0 | web, bundled | variant classes in the copied button, badge, sidebar | none (shadcn-vue's convention) |
| `clsx` | 2.1.1 | MIT | web, bundled | `cn()` helper (P15) | the `cn` 0.5 package the CLI adds |
| `tailwind-merge` | 3.7.3 | MIT | web, bundled | `cn()` merges conflicting utilities | — |
| `@lucide/vue` | 1.94.0 | ISC | web, bundled | the icon set the sketch draws (tree-shaken) | inline SVGs (as the sketch) |
| `vue-sonner` | 2.1.0 | MIT | web, bundled | toasts (shadcn-vue `sonner`; CSP-clean; its `nuxt` peers are optional) | a small toast composite of our own |
| `tailwindcss` | 4.3.5 | MIT | web, build | utility CSS on the exported tokens (the copies are written in Tailwind) | plain CSS |
| `@tailwindcss/vite` | 4.3.5 | MIT | web, build | Tailwind v4's Vite plugin (peer `vite ^5.2 \|\| ^6 \|\| ^7 \|\| ^8`) | PostCSS plugin |
| `tw-animate-css` | 1.5.0 | MIT | web, build | the enter/leave animations the copied overlays reference | — |
| `happy-dom` | 21.0.4 | MIT | web, dev | DOM for component tests | jsdom |
| `@vue/test-utils` | 2.6.0 | MIT | web, dev | mounting each composite in each state (G3) | `@testing-library/vue` |
| `@vue/compiler-dom` | 3.5.47 | MIT | web, dev | the **required** peer of `@vue/test-utils` (`3.x`, not optional), pinned to the `vue` version so the lockfile holds one copy (the same reasoning as `playwright-core`) | leave it to pnpm's auto-installed peers |
| `@playwright/test` | 1.66.1 | Apache-2.0 | web, dev | e2e, screenshots, keyboard walks, CSP listener, live-view tabs (G4, G5) | — (the gate is built on it); browsers via `playwright install chromium`, not a dependency |
| `@axe-core/playwright` | 4.14.1 | MPL-2.0 | web, dev | axe on every e2e page (G4); MPL-2.0 covers axe's own files, nothing is shipped in the image | `axe-core` injected by hand (same licence) |
| `playwright-core` | 1.66.1 | Apache-2.0 | web, dev | the **required** peer of `@axe-core/playwright` (`>= 1.0.0`, not optional), pinned to the same version `@playwright/test` brings so the lockfile holds one copy | leave it to pnpm's auto-installed peers (could resolve a second version) |

Run with `npx` at authoring time, never a dependency: `shadcn-vue@2.9.0` (MIT; component copies, P15), `@google/design.md@0.5.0` (Apache-2.0 per its repository's `LICENSE`; npm metadata has no licence field; lint/export, P18), `impeccable@4.13.16` (Apache-2.0; G4 detector, telemetry off). Not npm: the six GitHub Actions of §12.2 item 3 (pinned by SHA).

Changed in r4: `vue-router` 5.7.5 → 4.6.5 (D10); `@vue/compiler-dom` 3.5.47 added (required peer of `@vue/test-utils`). Dropped since r2: `@tanstack/vue-table` (D6), `storybook`, `@storybook/vue3-vite`, `@storybook/addon-vitest`, `@storybook/addon-a11y`, `@vitest/browser`, `@vitest/browser-playwright` and its required peer `playwright` (D3). Not taken: a chart library (S3); `pinia` (TanStack Query holds server state; UI state lives in the URL and component state); a web font (offline installs, CSP); `shadcn-vue` and `cn` as app dependencies (P15); an SSE client library (the reader is ~40 lines, P26). Node: every row fits the repo's 24.12.0 / 24.24.0 (`@axe-core/playwright` and `@vueuse/core` need ≥ 22.12 / ≥ 22; `vite`, `@vitejs/plugin-vue` ≥ 22.12). pnpm: none needs an install script (`allowBuilds` unchanged; `vue-demi`'s script is ignored and the probe rendered without it).

## 15. UI journeys (arc §7, now on screens)
1. Install → claim: `https://<domain>/setup` with the token from the log → first admin → Projects (3.2).
2. Admin creates a project and a key → copies the snippet → the app's first batch → the project's Runs list fills, live (3.2 + 3.3).
3. Member signs in from an invite → Runs → opens a failed run → "Next error" → the denied tool span with its reason (3.3).
4. Someone asks "why did cost jump?" → Usage 30 d → the day bar → by model → an unpriced model named in the note (3.3).
5. Admin checks System after a night: backup ok, restore check ok, one key with dropped events and skew (3.3).
6. Admin resets a member: user menu → "Reset password" → copies the CLI command (3.2).
7. Owner upgrades: bumps the tag in `.env`, `docker compose pull && up -d`, the pre-migration dump runs, `gh attestation verify` before (3.4).

## 16. Risks

| Risk | Signal | Response |
|---|---|---|
| The planner changes the runs-page plan on real data (P3) | A2 runs-page p95 | the scalar form is fixed; if a server run misses, add `spans (project_id, span_id) INCLUDE (kind)` in a migration and re-measure |
| shadcn-vue upstream drift vs our copies (P15, P16) | `shadcn-vue add --diff` at each touch | provenance file; upgrades are deliberate PRs |
| CSP regressions from a new component | `csp.spec.ts` | P14 rule; prefer native elements |
| SSE through other proxies than Caddy (nginx, Cloudflare) buffer | user reports | `x-accel-buffering: no` and `no-transform` sent; documented; the app shows "Live updates paused" honestly |
| A browser without the Web Locks API (P26) | `navigator.locks` undefined | each tab reads its own stream (the r2 behaviour) and the docs name the 6-connection limit on plain HTTP/1.1; every evergreen browser the Console targets has Web Locks and `BroadcastChannel` |
| A trace id reused by hundreds of runs (P4, §9.5) | A2 trace and runs-page timings | ~5 ms per shared trace of 25,250 spans today; if a real install shows more, add `spans (project_id, run_id)` in a migration |
| The metrics ring hits its cap under a flood of refusals (P11) | `ingest.capped` on the System page | the tile says "last N requests"; the bucket and the 401 path already bound the cost per request |
| arm64 build time under QEMU | workflow duration | the Vite build runs on the runner's platform (P21); `type=gha` cache; if > 30 min, build arm64 on tags only |
| GHCR package left private | first pull fails | runbook step; smoke-by-digest runs with the workflow's token, so it does not catch this; the release checklist does an anonymous pull |
| Laptop numbers vs server (A2) | the owner's server run | runbook before go-live (§13) |

## 17. To confirm at plan approval
Decided by the assistant under the owner's standing build authority; the owner may reverse any of them by saying so at approval. Defaults as listed:
1. **D1 Runs list:** one row per top-level run; sub-agents live inside their parent's trace; a run whose parent never reached the Console is its own row.
2. **D3 No Storybook (deviation V3):** component states are tested with `@vue/test-utils` and on real pages with Playwright + axe; the gate waiver goes in `debt.md`, component docs in `docs/design-system/components.md`.
3. **D4 Image tags:** `0.1.0`, `0.1`, `edge` from `main` and `sha-<commit>`; no `latest`.
4. **D5 Platforms:** linux/amd64 and linux/arm64.
5. **D6 No table library (deviation V2):** plain tables and our own expandable trace tree; a library returns with the first table that needs sorting or virtual rows.
6. **D7 Errors counted once:** at the span that failed; a run gets its own row only when no span carries its code; aborted runs are not errors.
7. **D8 Sidebar as drawn:** 232 px, a drawer below 1024 px, no keyboard shortcut, no remembered state.
8. **D9 One live connection per browser for all projects (deviation V1):** `GET /api/live` instead of one stream per project, so ten projects open in tabs never exhaust the browser's connections.
9. **D10 `vue-router` 4.6.5:** as the arc plan proposed (1 dependency instead of 16 in 5.x).

Also needed at approval: the OK for the new dependencies in §14. No other question is open.

**Approved by the owner on 2026-12-18**: the plan (r4), the §14 dependencies and decisions D1, D3–D10 as listed above.

**Vite safety rule (added at approval, after a Vite advisory review).** Every Vite advisory to date, including the critical remote code execution GHSA-p4f5-76q4-ffq7 (fixed in 8.3.7, through Rolldown ≥ 1.2.17), hits only the dev server. Production never runs Vite: the Console serves the built `console/web/dist` through Fastify. So:
- never start `vite` / `vite preview` with `--host` or `server.host`, in scripts or in CI;
- Playwright runs against the built assets served by the Console, not the dev server;
- Vite stays at or above the newest patched release: 8.4.3 with Rolldown 1.4.0 today. The advisory list is re-checked before each phase-3 PR.

## 18. Implementation records
(Filled per stage: what was built, deviations, numbers, the deliberate-break results.)

### 3.1 — read API, live view and the A2 bench (implemented 2026-12-18)

Branch `console/3.1-read-api`: `350b739` (code), `a15bad0` (read fixture and read tests), `73c23d3` (A2 bench, system /
live / problem / bench-env / migration tests), `08cd301` (fix: the A2 seed's statement timeout), then this docs commit.
62 files, +3,699 lines before docs; no dependency added, `pnpm-lock.yaml` unchanged.

**Built.** Migration `0004_read_indexes.sql`; `src/read/` (`sql.ts` 36 lines, `cursor.ts` 46, `subtree.ts` 50,
`runs.ts` 181, `trace.ts` 90, `sessions.ts` 85, `errors.ts` 101, `usage.ts` 71, `system.ts` 117, `key-health.ts` 31,
`schemas.ts` 142, `routes.ts` 90); `src/live/` (`publisher.ts` 97, `route.ts` 79, `access.ts` 10);
`src/ingest/metrics.ts` 107; `nextDue` in `src/jobs/schedule.ts`; `STEWARD_CONSOLE_JOBS` and
`STEWARD_CONSOLE_DISK_BUDGET_GB`; additive project/key fields and `delete-preview`; `requestId` in all four problem
sources, `x-request-id` on every answer, `no-store` under `/api`; `bench/a2.ts` 417, `bench/a2-child-env.ts` 62,
`bench/seed.sql` 100, `bench/README.md`; `steward-console bench a2`; `./read-schemas` export. Tests: the 15 files of
§9.3 plus `test/helpers/read-fixture.ts` 213; `roles-matrix` (+10 rows), `allow-list` (+ the 421 test on every new
route), `imports` (+ `schemas.ts` imports only `zod`).

**Gates.** `tsc` root and `console/server` clean. Console suite on Node 24.20.0 with `STEWARD_TEST_PG` on embedded
PostgreSQL 17.12: 53 files, 455 tests, all pass; without it: 29 files / 229 tests pass, 24 files / 226 tests skipped,
each skipped suite named `… — SKIPPED: STEWARD_TEST_PG is not set`. Root `CI=true npx pnpm@10.34.10 check` on Node
24.12.0: 63 files, 474 passed, 6 skipped. `pnpm audit`: no known vulnerabilities. Migration 0004 on the A2 small seed
(8,973 usage rows): 20 ms.

**Deviations from §9 (with reasons).**

| # | Plan | Built | Why |
|---|---|---|---|
| 1 | P25: the child gets `STEWARD_CONSOLE_DATABASE_URL` | the child gets `DATABASE_URL` | the server reads `DATABASE_URL` (phase 1, `config.ts`); there is no `STEWARD_CONSOLE_DATABASE_URL` |
| 2 | §9.5 per-run query: `parent_run_id` = the parent span's `run_id` whatever its kind; trace step 2 likewise | the parent run only when the parent span is a run or tool span | a workflow stage is top-level (D1), but the plan's SQL would give it the workflow span's id as `parentRunId`, contradicting "null for a top-level row"; the fold and the top-level rule now use one definition |
| 3 | `(s.attrs->>'hops')::int` | `CASE WHEN jsonb_typeof(attrs->'hops') = 'number' THEN (attrs->>'hops')::numeric::int END` | `attrs` is as sent (E31: values are not checked against lists); a non-integer `hops` from a newer SDK would make the whole page 500 |
| 4 | errors (b): "no span of their subtree carries the same code" | the run's own span excluded; a failed workflow's subtree = its stage runs | a run always "carries" its own code; a workflow is not a run, so P2's run subtree does not reach its stages |
| 5 | `/api/system` `ingest` shape | plus `total: { requests, errors, events }` | P11 keeps "counters since start"; the §9.5 shape had no field for them |
| 6 | — | `SystemDeps.statfs` test seam; `storage.backupFreeBytes` also reported when a budget is set | the 80 % banner needs a filesystem at a chosen fill; the free bytes are still true |
| 7 | roles matrix calls every route | `GET /api/live` row on an app with a stream cap of 0: the member/admin answer is 503 `LIVE_STREAMS_FULL` after the role check | `inject` cannot hold a hijacked stream; `live.test.ts` covers 200/401 over real HTTP |
| 8 | §9.9: runs made with `runLoop` + `MockProvider` | the SDK's own contract fixtures (`contracts/events/v1/*.jsonl`, written by `runLoop` + `MockProvider`) re-stamped per instance; the old open runs' `received_at` set by `UPDATE` | same real events, deterministic; the writer takes `received_at` from the database clock, so only an update can age it. One old open run is 30 h old (so the ABANDONED group has a member) and one 3 days old, instead of two of 3 days |
| 9 | 7a: `job_runs` empty "after two ticks" | `job_runs` empty after the bench child has run (seconds) | the runner's first tick is immediate and retention is due on a fresh database, so jobs on writes a row at once (the break is red); two 60 s ticks would add two minutes per run |
| 10 | live leg "publish-to-receive" | measured from the batch's ack (the publish runs after the commit, before the ack is written; a message that beats the ack counts as 0) | the bench cannot see the publish instant; the ack is the closest observable point after it |

**Bugs caught.** (1) The A2 full seed ran through a Console pool (`statement_timeout` 10 s) and was cancelled after
10 s; fixed in `08cd301` (own connection for the seed, a long timeout for the bench's sampling reads). (2) Before the
first commit: the bench's member insert used `ON CONFLICT (email)`, which has no unique constraint (the unique key is
the generated `email_key`, `lower(email)`). (3) Existing anti-enumeration tests compared whole 401 bodies; with `requestId` every body is unique,
so they now compare the bodies without it (the rest must stay byte-identical).

**Deliberate-break round** (52 mutations, list saved before applying; each applied alone, its tests run with
PostgreSQL, the file restored in `finally` and its SHA-256 checked; 52/52 restored; 0 crashed):
50 red as expected, the 2 performance-only ones checked by EXPLAIN.

| # | Plan | Break | Result |
|---|---|---|---|
| B01 | H1 | r2 top-level rule (parent IS NULL OR parent is workflow) | red — 1 of 12 tests failed (read-runs.test.ts) |
| B02 | M2 | trace = first 5,001 spans of the trace id | red — 3 of 8 tests failed (read-trace.test.ts) |
| B03 | M1 | run failures grouped like span failures (no subtree check) | red — 2 of 3 tests failed (read-errors.test.ts) |
| B04 | M3 | nextAt = next 03:00 slot instead of nextDue | red — 1 of 11 tests failed (read-system.test.ts) |
| B05 | M4 | skew flagged only when positive | red — 1 of 2 tests failed (key-health.test.ts) |
| B06 | M4 | skew flagged regardless of skewSeenAt | red — 1 of 2 tests failed (key-health.test.ts) |
| B07 | M8 | metrics only for requests that reach the handler (hook refusals not recorded) | red — 1 of 11 tests failed (read-system.test.ts) |
| B08 | L1 | keyset redundant bound dropped (older) | green (perf only): EXPLAIN on the full seed, Older at depth 2,000 on bench-00: 0.10 → 0.54 ms, rows removed by filter 9 → 2,175 |
| B09 | L3 | requestId missing from the not-found handler | red — 1 of 2 tests failed (problem.test.ts) |
| B10 | H2 | bench child given process.env | red — 1 of 9 tests failed (bench-env.test.ts) |
| B11 | §6 | STEWARD_CONSOLE_JOBS=off ignored | red — 1 of 9 tests failed (bench-env.test.ts) |
| B12 | P3 | top-level rule as EXISTS | green, and **not red by EXPLAIN either**: on PostgreSQL 17.12 with the full seed the planner runs the EXISTS as a nested-loop anti-join on `spans_pkey` (page 1 bench-00 0.05 ms) instead of the probe's parallel seq scan (97 ms); the scalar sub-select is kept (P3) as the form that does not depend on that choice |
| B13 | P5/L7 | millisecond cursor | red — 1 of 10 tests failed (read-cursor.test.ts) |
| B14 | P9 | no close handler (slot leak) | red — 3 of 9 tests failed (live.test.ts) |
| B15 | P10 | cap checked after the hijack | red — 1 of 9 tests failed (live.test.ts) |
| B16 | P10 | preClose hook removed | red — 1 of 9 tests failed (live.test.ts) |
| B17 | P9 | no-transform dropped from the stream | red — 1 of 9 tests failed (live.test.ts) |
| B18 | P19 | no-store dropped from the stream | red — 1 of 9 tests failed (live.test.ts) |
| B19 | P9 | canRead bypassed in the route | red — 1 of 9 tests failed (live.test.ts) |
| B20 | D9 | events without their project id | red — 2 of 9 tests failed (live.test.ts) |
| B21 | N3 | failed-span predicate back to error_code <> 'ABORTED' | red — 1 of 3 tests failed (read-errors.test.ts) |
| B22 | N4 | bench child without STEWARD_CONSOLE_LOGINS=on | red — 2 of 9 tests failed (bench-env.test.ts) |
| B23 | P1 | running runs left in the list | red — 3 of 12 tests failed (read-runs.test.ts) |
| B24 | P1 | abandoned computed from started_at | red — 1 of 12 tests failed (read-runs.test.ts) |
| B25 | P2 | subtree numbers replaced by own numbers | red — 3 of 12 tests failed (read-runs.test.ts) |
| B26 | D1 | children listed as rows | red — 5 of 12 tests failed (read-runs.test.ts) |
| B27 | §9.5 | running group filtered by agent | red — 1 of 12 tests failed (read-runs.test.ts) |
| B28 | P7 | unpriced summed as 0 | red — 3 of 14 tests failed (read-trace.test.ts, read-usage.test.ts) |
| B29 | P5 | cursor filter hash ignored | red — 2 of 22 tests failed (read-runs.test.ts, read-cursor.test.ts) |
| B30 | P8 | publish before commit | red — 1 of 9 tests failed (live.test.ts) |
| B31 | P8 | publish to every project (publisher ignores readable) | red — 2 of 9 tests failed (live.test.ts) |
| B32 | P8 | no coalescing | red — 2 of 9 tests failed (live.test.ts) |
| B33 | P9 | no session re-check at heartbeat | red — 1 of 9 tests failed (live.test.ts) |
| B34 | §9.5 | usage window by received_at | red — 3 of 6 tests failed (read-usage.test.ts) |
| B35 | §9.5 | usage days without empty days | red — 3 of 6 tests failed (read-usage.test.ts) |
| B36 | §9.5 | ABANDONED group from the whole history | red — 2 of 3 tests failed (read-errors.test.ts) |
| B37 | §8 | delete-preview admin-only | red — 2 of 33 tests failed (roles-matrix.test.ts) |
| B38 | A7 | a new route without config.role | red — 9 of 20 tests failed (app.test.ts, read-system.test.ts) |
| B39 | P19 | requestId missing from the /v1 error handler | red — 1 of 2 tests failed (problem.test.ts) |
| B40 | P9 | x-request-id not copied into the hijacked headers | red — 1 of 9 tests failed (live.test.ts) |
| B41 | P9 | refreshed session cookie not copied into the hijacked headers | red — 1 of 9 tests failed (live.test.ts) |
| B42 | P10 | stream cap off by one | red — 3 of 9 tests failed (live.test.ts) |
| B43 | P19 | cache-control no-store dropped from /api | red — 1 of 2 tests failed (problem.test.ts) |
| B44 | P19 | x-request-id header dropped | red — 2 of 2 tests failed (problem.test.ts) |
| B45 | §9.5 | limit up to 1,000 | red — 1 of 12 tests failed (read-runs.test.ts) |
| B46 | P5 | cursor time accepts a fraction | red — 1 of 10 tests failed (read-cursor.test.ts) |
| B47 | P11 | metrics ring cap not enforced | red — 1 of 2 tests failed (ingest-metrics.test.ts) |
| B48 | §9.5 | usage previous range = the current one | red — 3 of 6 tests failed (read-usage.test.ts) |
| B49 | P20 | disk warning at 81 % | red — 1 of 11 tests failed (read-system.test.ts) |
| B50 | §9.5 | RETENTION_MISSED after one failure | red — 1 of 11 tests failed (read-system.test.ts) |
| B51 | M2 | trace span list unscoped to the subtree but header numbers kept | red — 3 of 8 tests failed (read-trace.test.ts) |
| B52 | §9.5 | sessions errors counted from all spans (not run spans) | red — 1 of 4 tests failed (read-sessions.test.ts) |

**A2 bench** (`bench a2 --seed full`, laptop: Apple M1 × 8, PostgreSQL 17.12 embedded, `shared_buffers` 128 MB,
Node 24.20.0; 1,539,880 spans, 524,615 usage rows, 43,740 run spans, database 877 MB; seed 59 s; 200 requests per
route at concurrency 4 with the seeded member's session):

| Read | p50 ms | p95 ms | p99 ms | max ms | errors | target |
|---|---:|---:|---:|---:|---:|---|
| runs (random page up to depth 40) | 6.2 | 8.8 | 16.6 | 17.3 | 0 | p95 ≤ 300 |
| trace (10 % the largest trace) | 3.7 | 5.2 | 6.4 | 7.2 | 0 | p95 ≤ 500 |
| sessions (pages up to depth 10) | 13.5 | 15.0 | 15.8 | 16.9 | 0 | ≤ 300 |
| session detail | 2.8 | 3.4 | 3.6 | 3.7 | 0 | ≤ 300 |
| errors | 2.3 | 2.9 | 3.2 | 3.3 | 0 | ≤ 300 |
| usage (7d/30d/90d) | 9.6 | 22.1 | 69.4 | 77.5 | 0 | ≤ 300 |
| agents | 3.0 | 3.6 | 3.8 | 3.9 | 0 | ≤ 300 |
| system | 3.4 | 4.2 | 6.8 | 6.9 | 0 | ≤ 300 |
| projects | 2.1 | 2.7 | 3.2 | 4.3 | 0 | ≤ 300 |
| keys | 2.1 | 2.7 | 2.8 | 2.8 | 0 | ≤ 300 |
| delete-preview | 36.8 | 67.5 | 75.9 | 80.2 | 0 | ≤ 300 |
| ingest ack, 200-event batches (4 exporters) | 26.5 | 36.2 | 53.6 | 64.3 | 0 | p99 ≤ 500 |

Live: 200/200 streams open, 100 batches at 10/s: ack-to-receive p50 498 ms, **p95 979.5 ms**, max 1,006 ms; 0 missing,
0 dropped (target p95 ≤ 1 s: met, with a thin margin that is the 1-message-per-second coalescing window itself, P8; a
batch that lands just after a stream's message waits up to a second). Console RSS max 246 MB. The child wrote no
`job_runs` row. `bench:ingest` re-run with 0004 in place: ack p50 20.2, p95 22.5, p99 26.4 ms (target ≤ 500).
Every target met.

**EXPLAIN on the full seed vs the plan's probe numbers** (the exact SQL the read functions send, captured and run with
`EXPLAIN (ANALYZE, BUFFERS)` 15 times; p50 ms; bench-00 heavy / bench-05 typical):

| Read | Plan (probe) | Now | Note |
|---|---|---|---|
| runs page 1 | 0.43–0.51 / 0.41–0.44 | 0.06 / 0.11 | same plan (`spans_runs` + `spans_pkey` per row) |
| Older at depth 2,000 (bounded) | 0.51, 17 removed / 0.49 | 0.10, 9 removed / 0.13 | same plan |
| running group | 0.19 / 0.17 | **2.16** / 0.04 | drift: the bench's ingest and live legs had just written ~21,000 spans into bench-00 (received now), so the 24 h window on `spans_received` holds them; typical project matches |
| per-run counts of the page traces (R1b′) | 2.19 | 0.54 (page 1), 2.25 (depth 2,000) | same plan |
| usage of the page runs by `run_id` (R1c′) | 0.78 | 0.29 | `usage_run` |
| trace (step 1–5) | 0.11 + 0.56 + 0.37 (100-span trace) | 0.01–0.03 each (a 17-span run) | M2 steps; the 6,010-span shared trace is in `read-trace.test.ts` |
| sessions page 1 + usage + no-session count | 8.28 + 1.09 + 0.50 / 9.27 + 0.79 + 0.69 | 9.77 + 2.21 + 0.69 / 9.35 + 0.52 + 0.62 | same plans (`usage_session`) |
| errors (a) 24 h | 0.31 / 0.24 | **3.39** / 0.06 | drift: the same ~21,000 freshly received bench-00 spans |
| usage 30 d by day/model/agent | 6.55 / 3.24 | 9.79 / 2.73 | `usage_ts` |
| usage 90 d | 32.98 / 8.79 | **67.52** / 7.51 | drift ×2 on bench-00: ~7,000 usage rows the bench just added in the window, a `to_char` day key (the probe grouped by `date_trunc`) and a Sort the planner now adds; still far under target (A2 usage p95 22 ms) |
| agents | 0.81 / 0.98 | 1.17 / 0.99 | |
| projects with last event + keys (R8) | 0.20 | 0.08 | |
| delete preview (R9) | 10.35 | 17.5 (spans 11.1 + usage 6.4) | per-table counts as `projectRowCounts` sends them |

### 3.2 — web shell, account and admin screens (implemented 2026-12-18)

Branch `console/3.2-web-shell` from `0d09d1d`: `f85ff06` (docs: phase 2 sketch round), `59a8d14` (docs: DESIGN.md),
`3a0b220` (package, dependencies, design contract), `d7cbf54` (shadcn-vue copies, composites, formatters, API
client), `d34d4f5` (live client), `56b7e65` (shell and screens), `71deb15` (server: static serving), `cd815f9` (e2e
harness, CSP and keys specs), `f0dc68c` (fix: first e2e + axe run), `527ca34` (e2e specs), `7f4d16b` (fix: menus
above the drawer), `632355e` (fix: top bar project name), `d0b86e5`, `42c090a` (G4 403/503/field borders),
`4fc65f9` (CI), `7139e2e` (test gaps found by the break round), `204deef` (docs), then after the parent review
`688cf9d` (pnpm overrides, by the reviewer), `2bd13f6` (fix: switcher follows the page's project), `f226454` (fix: users
by name), `bd586af` (G6 captures first) and this docs commit. 171 files, +8,182 lines
without the sketches and the lockfile (before the review fixes).

**Built.** `console/web` (`@mainactordev/steward-console-web`): 55 shadcn-vue files in `src/components/ui/` (1,379
lines, every edit in `PROVENANCE.md`), 31 composites in `src/components/`, 8 pages, `layouts/AppShell.vue` +
`ShellLayout.vue`, `live/client.ts` (210 lines), `api/` (client, problems, queries, types from the server's
`./read-schemas`), `format.ts`, `nav.ts` (the registry: Admin on, Monitor/System 3.3, Control off), `router.ts`,
`theme.ts`, `lib/scrollFocus.ts`; styles `tokens.export.css` (the DESIGN.md export), `theme.css` (generated by
`scripts/theme.mjs`), the vendored `shadcn-vue.css`, `app.css` (sketch A's CSS on the tokens, 237 lines). Server:
`src/web.ts` (P12 headers, P13 static + SPA fallback), `STEWARD_CONSOLE_WEB_DIR`; deploy: the Dockerfile's `web`
stage, Caddy without its CSP line, `smoke.sh` web checks. Docs: `DESIGN.md`, `docs/design-system/` (README, debt,
components), `console/web/README.md`, `docs/console.md` "Web app". CI: the `console-web` job.

**Dependencies.** The 18 new rows of §14 at their pins and nothing else among direct dependencies; reused: `vue`,
`vite`, `@vitejs/plugin-vue`, `vue-tsc`, `typescript`, `vitest` and `@types/node` 24.19.5 (the last is not in §14's
reused list; it is the workspace's version, needed by the Node-side configs and e2e). `@fastify/static` 11.0.0 added to
`console/server`. Lockfile: 81 new package entries, 0 removed; written with pnpm 11.24.0, `--frozen-lockfile` passes
with pnpm 10.34.10; `vue-demi`'s install script stays ignored.

**Gates** (Node 24.20.0 unless stated).

| Gate | Result |
|---|---|
| G1 | `scripts/g1.sh origin/main`: 0 hits; 26 lines in the vendored `shadcn-vue.css` waived (`debt.md`). The skill's script scanned the token file in `--changed` mode (explicit paths bypass `rg --glob`); fixed here and in the skill |
| G2 | `design.md@0.5.0 lint`: 0 errors, 40 warnings, 1 info; export and `theme.css` without drift |
| G3 | `vue-tsc` (app + tooling) clean; Vitest 10 files, 75 tests; `vite build` OK. Storybook waived (`debt.md`) |
| G4 | 373 e2e tests on the built app served by the Console (Chromium 1.66.1): every 3.2 screen × drawn state × role at 1600 / 1280 / 760 / 375 × light / dark — axe 4.14.1 (wcag2a … wcag22aa) 0 serious/critical, 0 horizontal overflow, 0 CSP violations, 0 page or console errors; text contrast ≥ 4.5:1 everywhere, worst rendered pair the danger button (4.83 light, 4.74 dark — the sheet's own pairs, `sketches/console/contrast.md`); field borders 1.48 / 1.41 (recorded, `debt.md`); keyboard walks (focus outline ≥ 2 px in `border-focus` on 15+ stops, dialog trap, menu, combobox, table, drawer); reduced motion 0 ms. `impeccable@4.13.16 detect src`: 0 `design-system-*`, 1 `side-tab` warning (the sketch's selected-row stripe, used in 3.3) |
| G5 | N/A on the first run (`debt.md`) |
| G6 | 14 sketch shots compared with the built captures (vision, then DOM rects / computed style); see the table below |
| Server | 55 files, 472 tests with `STEWARD_TEST_PG` (embedded PostgreSQL 17.12); without: 30 files / 244 tests pass, 25 files / 228 skipped by name |
| Root | `CI=true npx pnpm@10.34.10 check` on Node 24.12.0: 474 passed, 6 skipped |
| `pnpm audit` | clean after `688cf9d`: `pnpm-workspace.yaml` `overrides` lift `js-beautify`'s `glob` to ^14.0.6 and `editorconfig`'s `minimatch` to ^11.0.8 (all dev-only under `@vue/test-utils` 2.6.0; before: 4 moderate — GHSA-qxr8-q827-836c, GHSA-c6wh-w8c3-cv3g, GHSA-g3hv-75wg-m249, GHSA-c859-jr93-m5j4); frozen install passes |

**Deviations from §10 (with reasons).**

| # | Plan | Built | Why |
|---|---|---|---|
| 1 | `playwright.config.ts` with `webServer` = the Console, the fixed widths as projects | a `globalSetup` that starts two Consoles (logins on and off) and seeds them; widths swept inside the specs | the setup needs the claim token from the server's stdout and a second server for logins off, which `webServer` cannot hand over; one project keeps one seeded database per run |
| 2 | copy `tooltip` and `separator` (§10.4 item 4) | not copied | sketch A draws neither (long values use `title`, separators are borders); no component without a consumer |
| 3 | §10.8 G4 "non-text ≥ 3:1" | field borders built 1:1 in `border-default` (1.48 / 1.41), recorded per screen, not gated | the sketch draws them so and `DESIGN.md` names only `border-strong`, `border-focus`, `dataviz`, `status-solid` as non-text roles; the fix is a contract change for the owner (`debt.md`) |
| 4 | — | `DropdownMenu` copies are non-modal | a modal Reka menu hides the page with `aria-hidden` while it keeps focusable elements (axe `aria-hidden-focus`) |
| 5 | — | `@types/node` in the web package's devDependencies | Node-side configs and e2e; the workspace's version, no new package |
| 6 | — | the drawn deliberate break "reka `Select` on the agent filter" became an injected `<style>` element (B2) | the agent filter is a 3.3 screen |
| 7 | §14 "nothing else" in the lockfile | two `overrides` (`688cf9d`, by the reviewer) | `pnpm audit` clean: no released `js-beautify` takes the patched `glob`/`minimatch` majors |
| 8 | `GET /api/users` order (phase 1: `created_at`) | by name (locale-aware, case- and accent-insensitive), email as tie-break | sketch A lists people by name (`data.js:55-62`); no phase-1 test, doc or contract pinned the old order |

**Bugs the gate caught** (each fixed in its own commit): the project switcher's list rendered empty (the copied
`CommandItem` threw outside a `CommandGroup`; Vue only logged it, so the e2e fixture now fails on console errors);
the switcher's `aria-label` differed from its visible text (axe); scroll regions without keyboard access at 375/760 px
(axe); a modal menu hid a page with focusable elements (axe); the audit details target under 24 px (axe); dialogs
focused their Close button instead of the first field (sketch core.js:151); the row-menu dialogs lost focus on close;
the user menu inside the drawer was under the drawer (stock `z-50` kept on the Sheet copy); the narrow top bar had no
project name until the drawer had been opened (G6); the live client's backoff reset one attempt late (unit test,
stage 3.2 commit `d34d4f5`). Found by the parent's G6 review, after this record was first written: the switcher showed
the remembered project instead of the one the page is about (`2bd13f6`), and users were listed by creation date instead
of by name (`f226454`); the G6 captures also shared the database with specs that add people (`bd586af`). Test pitfall:
signing in with the shared admin cookie revokes that session server-side
(the fixation guard), so a re-login test clears its cookies first.

**Sketch shows | built | why (3.2).** Rows 1–7, 29–38 and 41–44 of §10.7 are built as written there, with these
additions and notes:

| # | Sketch shows | Built | Why |
|---|---|---|---|
| 2/6 | drawer `min(300px, 86vw)` (`variant-a.css:99`) | 232 px (the `sidebar` token) | D8 |
| 3 | Monitor and Control groups, System, "Later" tags and the project page's dashed "Run content / OTLP" panel | not built | S2; Monitor and System in 3.3 (G6 notes these as the only structural differences) |
| 7 | logins-off card "Open runs" (`blocks.js:14`); not found "Go to runs" (`variant-a.js:170`) | "Open projects", "Go to projects" | Runs ships in 3.3; Projects is the 3.2 landing |
| 7 | setup ends on the shell | the claim answer has no session, so the page signs in with the new account, then opens Projects | server contract (stage 1.3) |
| 4 | switcher with projects | plus "No project yet" (none) and the problem block in the popover (error) | states the sketch does not draw; nothing invented beyond the screen contract's empty/error rules |
| 4 | the switcher names the project the page is about | built (`2bd13f6`): the route's project wins and is remembered, else the remembered one, else the first; the narrow top bar reads the same rule; picking another project on a project page opens that project's page | 1:1 (was "remembered, else first" until the parent's G6 review) |
| 35 | users listed by name | built (`f226454`, server order) | 1:1 (was by creation date) |
| 34 | delete preview: spans, cost rows, keys | the counts the server returns (spans, cost rows, keys, and any other table with rows) | real `delete-preview` fields |
| 7 | invite/reset token in the fragment | read, then removed from the address bar | keeps the token out of history and screenshots |
| 4 | switcher button named by `aria-label` | screen-reader text "Project:" before the visible name | WCAG 2.5.3; no visual change |
| 29/31/38 | tables and code blocks | `tabindex="0"` only while they scroll; summary rows ≥ 24 px tall inside the 32 px row | WCAG 2.1.1 / 2.5.8; no visual change |
| 43 | focus moves to the first field and back to `lastFocus` | same rule; dialogs opened from a row menu return focus to that row's button; trapped | the menu item is gone when the dialog closes |
| 5 | theme from the control strip | `localStorage`, else `prefers-color-scheme` | the strip is sketch mechanics |
| — | field borders `border-default` | same (1:1) | `debt.md` row: WCAG 1.4.11 gap for the owner |
| — | status pill hues in the sketch PNGs look teal | built pills use `status-success-*` (#6ee7b7 border, #047857 text) | re-rendering `variant-a.html` gives the same computed colours as the build: the PNG hue is a capture artefact |

**G6 per screen** (sketch shot vs built capture, vision review, claims checked against the sketch's own DOM re-rendered
from `variant-a.html`): setup light/dark — none beyond the sketch strip's 35 px offset and pre-filled mock values (card
420 × 579 vs 420 × 578, both at y 64 below the strip); sign in light/dark/375 — none (card 323 vs 326 px tall);
project light/dark — nav groups and the "Later" panel (row 3), the danger zone moves up into view because that panel
is not built, key-table column widths follow the data; the switcher showed the remembered project, not the page's
(fixed, `2bd13f6`; re-shot: "Support assistant / support-bot" on both sides); project 375 — the top bar had no project
name (fixed, `632355e`; re-shot after `2bd13f6`: the page's project on both sides); key created — focus on Copy in both
(the sketch PNG shows the focus ring, the build focuses it after a
mouse click so `:focus-visible` is off); users light/dark/member — row heights 41/32 px as the sketch, column widths
follow the data, "(you)" on the signed-in user; re-shot after `f226454` and `bd586af`: the same six people in the same
order (Ana, Ben, Chen, Dana, Eli, Maximiliana) with the same state pills and the same switcher on both sides; audit
light/dark — none (the pager sits below the fold because the seed
has more rows).

**Deliberate-break round** (`mutations.json` saved first; each file restored and checked by SHA-256; 0 crashed runs;
30 of 30 red after the test fixes in `7139e2e`). Round 1 missed four: B12 (`:trap-focus="false"` is ignored by Reka's
modal dialog and `:modal="false"` still loops focus — both were not real breaks; the third form, the sketch's untrapped
markup, is red), B13 (the pill check read `innerText`), B15c (both shortcuts pressed back to back cancelled out), O2
(the check ran on a table that holds buttons; retargeted).

| # | Break | File | Check → result | Restored |
|---|---|---|---|---|
| B1 | Google Fonts @import re-added to app.css | `console/web/src/styles/app.css` | web vitest run → red (assertion); e2e e2e/csp.spec.ts → red (assertion) | yes |
| B2 | an inline <style> element injected at start (stands in for reka Select on the agent filter, a 3.3 screen) | `console/web/src/main.ts` | e2e e2e/csp.spec.ts → red (assertion) | yes |
| B3 | CSP header dropped from HTML responses | `console/server/src/web.ts` | server vitest run test/web.test.ts → red (assertion) | yes |
| B4 | index.html served for /assets/missing.js | `console/server/src/web.ts` | server vitest run test/web.test.ts → red (assertion) | yes |
| B5 | index.html served for /api/nope | `console/server/src/web.ts` | server vitest run test/web.test.ts → red (assertion) | yes |
| B6 | immutable on index.html | `console/server/src/web.ts` | server vitest run test/web.test.ts → red (assertion) | yes |
| B7 | a raw hex colour in a component (G1) | `console/web/src/components/StatusPill.vue` | g1.sh origin/main → red (assertion) | yes |
| B8 | a token value changed in DESIGN.md without re-export (G2 drift) | `DESIGN.md` | web vitest run → red (assertion) | yes |
| B9 | theme.css edited by hand (drift) | `console/web/src/styles/theme.css` | web vitest run → red (assertion) | yes |
| B10 | exactOptionalPropertyTypes back on (P16 load-bearing) | `console/web/tsconfig.json` | web vue-tsc --noEmit -p tsconfig.json → red (assertion) | yes |
| B11 | writes sent without content-type: application/json (CSRF 403) | `console/web/src/api/client.ts` | web vitest run → red (assertion); e2e e2e/projects.spec.ts --grep create → red (assertion) | yes |
| B12 | dialog without focus trap | `console/web/src/components/AppDialog.vue` | e2e e2e/a11y.spec.ts --grep "dialog: focus" → red (assertion) | yes |
| B13 | status shown by colour alone (pill without its word) | `console/web/src/components/StatusPill.vue` | web vitest run → green; e2e e2e/a11y.spec.ts --grep "G4 users 1280 light" → red (assertion) | yes |
| B14 | member sees "Create key" | `console/web/src/pages/ProjectPage.vue` | e2e e2e/keys.spec.ts --grep member → red (assertion) | yes |
| B15a | stock sidebar width (16rem) restored | `console/web/src/styles/app.css` | e2e e2e/shell.spec.ts --grep "docked at 1024" → red (assertion) | yes |
| B15b | stock breakpoint (768 px) restored | `console/web/src/components/ui/sidebar/utils.ts` | e2e e2e/shell.spec.ts --grep "1023 px" → red (assertion) | yes |
| B15c | stock Ctrl/Cmd+B shortcut restored | `console/web/src/components/ui/sidebar/SidebarProvider.vue` | e2e e2e/shell.spec.ts --grep "Ctrl\+B" → red (assertion) | yes |
| B15d | stock sidebar_state cookie restored (written by the provider) | `console/web/src/components/ui/sidebar/SidebarProvider.vue` | e2e e2e/shell.spec.ts --grep "Ctrl\+B" → red (assertion) | yes |
| B16 | the drawer width override removed (stock w-3/4 sm:max-w-sm) | `console/web/src/components/ui/sheet/SheetContent.vue` | e2e e2e/shell.spec.ts --grep "1023 px" → red (assertion) | yes |
| B17 | the shell's Admin group hidden for members | `console/web/src/layouts/ShellLayout.vue` | e2e e2e/shell.spec.ts --grep "member shell" → red (assertion) | yes |
| B18 | logins-off user menu shows "Sign out" | `console/web/src/components/UserMenu.vue` | e2e e2e/shell.spec.ts --grep "logins off shell" → red (assertion) | yes |
| O1 | CommandItem back to the stock group lookup (switcher list empty) | `console/web/src/components/ui/command/CommandItem.vue` | web vitest run → red (assertion); e2e e2e/shell.spec.ts --grep "switcher: search" → red (assertion) | yes |
| O2 | v-scroll-focus removed from the table wrapper | `console/web/src/components/ui/table/Table.vue` | e2e e2e/a11y.spec.ts --grep "G4 users-member 375 light" → red (assertion) | yes |
| O3 | DropdownMenu modal again (aria-hidden page with focusables) | `console/web/src/components/ui/dropdown-menu/DropdownMenu.vue` | e2e e2e/a11y.spec.ts --grep "G4 users-menu 1280 light" → red (assertion) | yes |
| O4 | Sheet z-50 restored (menus under the drawer) | `console/web/src/components/ui/sheet/SheetContent.vue` | e2e e2e/shell.spec.ts --grep "in the drawer" → red (assertion) | yes |
| O5 | top bar name only from the remembered project | `console/web/src/layouts/ShellLayout.vue` | e2e e2e/shell.spec.ts --grep "1023 px" → red (assertion) | yes |
| O6 | dialog focus back on the header Close (first-field rule removed) | `console/web/src/components/AppDialog.vue` | e2e e2e/projects.spec.ts --grep "create project" → red (assertion) | yes |
| O7 | a 401 on a later call no longer goes to sign-in | `console/web/src/api/client.ts` | web vitest run → red (assertion); e2e e2e/auth.spec.ts --grep "a 401 on a later call" → red (assertion) | yes |
| O8 | live client: the backoff never starts over after hello | `console/web/src/live/client.ts` | web vitest run → red (assertion) | yes |
| O9 | the 'Project:' prefix as aria-label again (label-content-name-mismatch) | `console/web/src/components/ProjectSwitcher.vue` | e2e e2e/a11y.spec.ts --grep "G4 projects 1280 light" → red (assertion) | yes |

### 3.3 — monitoring screens and the System page (implemented 2026-12-18)

Branch `console/3.3-monitoring` from `fe8b5e5`: `f876d04` (models: read client, live invalidation map, trace / chart /
System models, unit tests), `5dfe418` (the six screens, Monitor and System in the nav, the landing), `238d68a`,
`3147cfc`, `97c9dd3`, `a3c9183` (fixes the gate caught), `1c968db` (e2e, seed, G5 baselines), `50117a7`, `60afd51`
(fixes from G6), then this docs commit. 65 files, +3,695 / −140 lines without the 42 baseline PNGs; no lockfile or
`package.json` change, no new dependency.

**Built.** Pages `RunsPage`, `TracePage`, `SessionsPage`, `ErrorsPage`, `UsagePage`, `SystemPage`; composites
`RunFilters`, `RunsTable` + `RunRowCells`, `RunPeek`, `SideDrawer`, `LiveLine`, `KindIcon`, `SpanTreegrid` +
`WaterfallBar` + `WaterfallAxis`, `SpanDetail`, `SessionDrawer`, `UsageKpis`, `CostChart` (plain SVG), `SystemBanners`,
`JobsTable`, `KeyHealthTable`, `SkeletonBlock`; models `trace.ts` (tree, waterfall, APG keys, Next error, worth a
look), `usageChart.ts`, `system.ts`, `api/errorCodes.ts`, `live/useLive.ts` (which queries a `runs` event touches),
`lib/now.ts`, `lib/media.ts`; `nav.ts` turns Monitor and System on, `/` lands on the last project's Runs; the logins-off
card and the not-found page say "Open runs" / "Go to runs" again. Server: one wording change (`SCHEDULE_TEXT`
restore check "weekly, Sunday 04:00 UTC (…)", as `admin.js:86`).

**Gates** (Node 24.20.0 unless stated).

| Gate | Result |
|---|---|
| Install | `pnpm@10.34.10 install --frozen-lockfile` passes; lockfile unchanged |
| G1 | `scripts/g1.sh origin/main`: 0 hits |
| G3 | `vue-tsc` (app + tooling) clean; Vitest 15 files, 124 tests; `vite build` OK |
| G4 | 746 e2e tests on the built app served by the Console (Chromium): every 3.2 and 3.3 screen × drawn state (incl. the sketch's extra states: live lost, filtered empty, running and abandoned trace, all unpriced, degraded System, backups off; the unknown error code; the 404 run) × admin / member / logins off at 1600 / 1280 / 760 / 375 (states at 1280 / 375) × light / dark — axe 0 serious/critical, 0 horizontal overflow, 0 CSP violations, 0 page or console errors; text contrast ≥ 4.5:1 (worst 4.61: "unpriced" on the selected row); data-viz fills ≥ 3:1 on the chart surface in both themes; field borders 1.48 / 1.41 recorded (unchanged, `debt.md`); keyboard walks incl. the treegrid; live spec |
| G5 | active: 42 `toHaveScreenshot` baselines (every screen's normal state at 1280 light/dark, Runs / trace / project / Usage at 375), clock-moving values masked; macOS baselines pass against a fresh seed; Linux baselines not made here (`debt.md`) |
| G6 | 56 side-by-side comparisons (49 sketch shots + 7 states re-rendered from `variant-a.html`) with a vision review, and a DOM check of the re-rendered sketch against the built captures' rects (`sketch-dom.mjs`); see below |
| Server | 55 files, 472 tests with `STEWARD_TEST_PG` (PostgreSQL 17.12, the embedded-postgres binaries); without: 30 files / 244 pass, 25 files / 228 skipped |
| Root | `CI=true npx pnpm@10.34.10 check` on Node 24.12.0: 474 passed, 6 skipped |
| `pnpm audit` | no known vulnerabilities |

**Deviations from §11 (with reasons).**

| # | Plan | Built | Why |
|---|---|---|---|
| 1 | `src/live/leader.ts` + `stream.ts` | stage 3.2 already shipped both as `live/client.ts` (Web Lock, `BroadcastChannel`, fetch reader, backoff); 3.3 adds `live/useLive.ts` (the invalidation map) | no second copy of the client |
| 2 | composite `RunningGroup` | part of `RunsTable` (one `<table>`, the group is a `<tbody>`); extra composites `RunRowCells`, `SideDrawer`, `KindIcon`, `SkeletonBlock` | the sketch draws the group inside the runs table (`variant-a.js:65`); the extras are shared by two screens each |
| 3 | e2e specs `sessions`, `errors`, `usage` | one `monitor.spec.ts` | same fixtures and roles; three short files would repeat them |
| 4 | G5 baselines for CI | macOS baselines only; a platform without baselines skips G5 and attaches its captures | no container runtime where 3.3 was built; `debt.md` row says how CI's first run makes the Linux set |
| 5 | §11.2 item 2 "project 4" | the seven-tab test makes two projects of its own and posts to one of them | posting to a seeded project changed what the 3.2 projects spec asserts ("never" last event) |
| 6 | server unchanged | `SCHEDULE_TEXT` restore check gains "weekly," | the sketch's words (`admin.js:86`); the job cell shows the rule without its catch-up clause, which stays in `title` |
| 7 | — | the span detail below 1440 px is rendered only while open | a hidden copy kept a second status pill in the DOM (the gate's "pill word visible") |

**Bugs the gate caught** (each fixed in its own commit): the drawers lost `data-peek` / `data-session-drawer`
(SideDrawer has two roots; e2e); a project whose only runs were running showed the filtered-empty state (e2e live); the
filtered-empty title while runs run is "No finished runs match these filters" (`variant-a.js:66`, G6 DOM check); the
hidden span detail duplicated its pill (G4); the healthy System page and the 375 px skeleton tables were scroll
regions without keyboard access (axe), and `<main>` as a Tab stop had no outline (keyboard walk); "checked in 1 s"
when the server clock ran ahead (G6); the jobs' schedule overflowed into the next column (G6); an abandoned run's axis
ran to `received_at` (G6); the failed-backup banner showed pg_dump's raw line instead of the sketch's words and fix
(G6). Test pitfalls: Playwright runs a dependency project in full whatever `--grep` says (use `--no-deps` for a
focused run); `POST /api/sessions/revoke-all` signs out everyone, so its test has its own Console and database;
equal start times sort by span id on the server, so the seed starts parallel calls 1 ms apart in the sketch's order.

**Sketch shows | built | why (3.3).** Rows 8–28, 39–40 and 45–46 of §10.7 are built as written there, with these
additions:

| # | Sketch shows | Built | Why |
|---|---|---|---|
| 13 | "Spans worth a look" lists the run itself as a "sub-run" (`variant-a.js:74`: every `kind === 'run'` span) | the run is left out (the first five failed spans and sub-runs) | a run is not its own sub-run; §10.7 row 13's rule |
| 21 | the error callout's free text "payments API answered 502 Bad Gateway after 3000 ms (POST /v2/refunds)" (`data.js:81` `errorDetail`) | the code and its meaning ("the tool raised an exception"); a denial names its hook and reason | events carry codes, never message text (`src/telemetry/events.ts`); text would be run content (G3) |
| 21 | below 1440 px the span drawer covers "Next error" (no scrim) | same (1:1); the e2e cycles "Next error" at 1600 and closes the drawer with Esc at 1280 | as drawn |
| 28 | legend in the sample's definition order (gpt-4.1, gpt-4.1-mini, claude-sonnet-4-5, qwen) | in cost order, the API's `byModel` order; colours by that rank (the same colours as the sketch) | the API has no other order; the sketch's colours are already by cost rank |
| 28 | chart ticks `$0.0 / $1.2 / $2.3` | same rule (0, ½, 1 of max × 1.1, one decimal); more decimals when the max is under $1 | ticks stay distinct on a small project |
| 39 | "Long-polls" tile | hidden | S2 (row 39) |
| 39 | job schedule "hourly at :17" | "hourly at :17 UTC" | the server's words; the time zone is explicit |
| 39 | the failed-backup banner "pg_dump could not write to the backup volume (No space left on device). Free space on the volume; …" | same for a full volume; any other error shown as it came | the sketch draws the full-volume case |
| 39 | key health rows in the sample's order | the server's order | real data |
| — | Runs with no filter and only running runs (not drawn) | the table with its running group and an empty "Finished" | the filtered-empty state would claim filters that are not set |
| — | Sessions pager (not drawn; contract §9: cursor-paged) | Newer / Older only when another page exists | no control the sketch does not show on a short list |

**G6 per screen** (sketch left, built right; the sketch's 35 px control strip and its Control nav group are the only
structural differences everywhere): runs 1600/1280/760/375 light/dark — same columns and order, 32 px rows as drawn
(DOM), running group with each agent's current span, finished rows above the fold 16 / 13 / 13 at 1280 / 760 / 375
against the sketch's 15 / 11 / 9 under its strip; run-peek — same labels and order, one entry fewer in "worth a look"
(row 13 above); runs empty / error / loading / live lost / filtered empty / member — same texts, buttons and states (the
request id and the snippet's URL are the server's); trace 1600/1280/760/375 — same row order (after the seed's sibling
order), the same axis `0 ms … 18.4 s`, the same panel at 1600; the span callout's text (row 21); trace running /
abandoned — the same banners and striped bars (abandoned axis fixed, `50117a7`); sessions light/dark — same columns,
the footnote without "in this period" (row 24); session drawer — same labels and columns; errors light/dark — same
columns, meanings, "unknown code", "(derived)", rows sorted by count; usage light/dark/375 — same KPI labels and delta
lines, caption, three ticks, four x labels, legend with "(unpriced, not drawn)"; the legend order (row 28); all
unpriced — "unpriced" KPI, tokens chart, no "not drawn"; System light/dark/375 — same sections, columns and tiles but
Long-polls; degraded — the same four banners (the first one's words fixed, `60afd51`); backups off — the same banner
and the retention row only.

**Deliberate-break round** (`mutations.json` saved first; each file restored and checked by SHA-256; 0 crashed runs;
20 of 20 red). Round 1 missed two mutations that were not real breaks: B6 only hid `bye signed-out` (the reconnect
then got a 401 and went to sign-in, as designed) and B14 used `var(--row-default)`, not a token (the height fell back
to auto); both were rewritten and are red.

| # | Break | File | Check → result | Restored |
|---|---|---|---|---|
| B1 | live invalidation removed (a runs event refetches nothing) | `console/web/src/live/useLive.ts` | web vitest run src/live/useLive.test.ts → red (assertion); e2e --grep "a batch: the run shows" → red (assertion) | yes |
| B2 | reconnect without backoff (always 2 s) | `console/web/src/live/client.ts` | web vitest run src/live/client.test.ts → red (assertion); e2e --grep "server stopped" → red (assertion) | yes |
| B3 | one stream per tab (no shared leader: Web Locks unused) | `console/web/src/live/client.ts` | e2e --grep "seven tabs" → red (assertion) | yes |
| B4 | a lock per project instead of one lock | `console/web/src/live/client.ts` | e2e --grep "seven tabs" → red (assertion) | yes |
| B5 | a tab not filtering by project (every runs event refetches every project) | `console/web/src/live/useLive.ts` | web vitest run src/live/useLive.test.ts → red (assertion); e2e --grep "seven tabs" → red (assertion) | yes |
| B6 | EventSource-like: neither a 401 nor bye signed-out is seen (the stream just ends and reconnects) | `console/web/src/live/client.ts` | e2e --grep "revoking every session" → red (assertion) | yes |
| B7 | the leader not handing over (a tab that did not get the lock at once never leads) | `console/web/src/live/client.ts` | e2e --grep "seven tabs" → red (assertion) | yes |
| B8 | treegrid Right on a leaf does nothing | `console/web/src/trace.ts` | web vitest run src/trace.test.ts → red (assertion); e2e --grep "keyboard: Down/Up" → red (assertion) | yes |
| B9 | "Next error" skipping denied spans | `console/web/src/trace.ts` | web vitest run src/trace.test.ts → red (assertion); e2e --grep "Next error" → red (assertion) | yes |
| B10 | unpriced cost shown as $0.0000 | `console/web/src/components/CostCell.vue` | web vitest run src/components/monitoring.test.ts → red (assertion); e2e --grep "all unpriced" → red (assertion) | yes |
| B11 | chart: unpriced model without "(unpriced, not drawn)" | `console/web/src/usageChart.ts` | web vitest run src/usageChart.test.ts → red (assertion); e2e --grep "KPIs, the chart" → red (assertion) | yes |
| B12 | System long-poll tile shown (S2) | `console/web/src/pages/SystemPage.vue` | e2e --grep "healthy: no banner" → red (assertion) | yes |
| B13 | a banner shown by colour only (no icon) | `console/web/src/components/SystemBanners.vue` | web vitest run src/components/monitoring.test.ts → red (assertion); e2e --grep "degraded: each banner" → red (assertion) | yes |
| B14 | the 1280 runs page with 40 px rows | `console/web/src/styles/app.css` | e2e --grep "numeric parity" → red (assertion) | yes |
| B15 | peek drawer: focus not returned to the row on Esc (own) | `console/web/src/components/RunPeek.vue` | e2e --grep "columns, the running group" → red (assertion) | yes |
| B16 | an unknown error code shown without "unknown code" (own) | `console/web/src/pages/ErrorsPage.vue` | e2e --grep "grouped by where and code" → red (assertion) | yes |
| B17 | landing back on Projects (3.2) instead of the last project's Runs (own) | `console/web/src/nav.ts` | web vitest run src/nav.test.ts → red (assertion); e2e --grep "lands on the last project" → red (assertion) | yes |
| B18 | chart without role="img" (no accessible name) (own) | `console/web/src/components/CostChart.vue` | web vitest run src/components/monitoring.test.ts → red (assertion); e2e --grep "KPIs, the chart" → red (assertion) | yes |
| B19 | a raw hex colour in the monitoring styles (own (G1)) | `console/web/src/styles/app.css` | g1.sh origin/main → red (assertion) | yes |
| B20 | trace order: children not sorted by start (server order by span id kept) (own) | `console/web/src/trace.ts` | web vitest run src/trace.test.ts → red (assertion); e2e --grep "the tree in the sketch" → red (assertion) | yes |


### Field borders — owner decision (2026-12-18, after 3.3)

**Owner decision: a deliberate deviation from sketch A.** Sketch A draws input, select and search-field borders in
`border-default`: 1.48:1 (light) and 1.41:1 (dark) against the field's surface, below WCAG 1.4.11's 3:1 for the
boundary of a UI component. Stages 3.2 and 3.3 built them 1:1 and recorded the gap in `debt.md` (3.2 deviation 3,
3.2 sketch-vs-built row "field borders"). The owner chose to darken them to ≥ 3:1 in both themes, for form-control
boundaries only; table, card, section and overlay dividers and buttons stay as drawn.

Branch `console/field-borders` from `65be2fd`: `e9fb2ea` (token + contract), `d6aa6ca` (components), `a017db2`
(gate), `56c178b` (G5 baselines), then this docs commit. No dependency or lockfile change.

- **Token.** `DESIGN.md` gains `border-control` = `#64748b` (slate 500) in light and dark: the lightest slate step
  that reaches 3:1 on every surface a field sits on or is filled with. Light: 4.76 on `surface-default` /
  `surface-raised` / `surface-overlay`, 4.34 on `surface-sunken` / `surface-hover`, 4.37 on `surface-selected`. Dark:
  4.24 on `surface-sunken`, 3.75 on `surface-default`, 3.07 on `surface-raised` / `surface-overlay` / `surface-hover`,
  3.09 on `surface-selected`. Export and `theme.css` regenerated; shadcn-vue `--input` → `border-control` (§10.4
  item 2 said `border-default`). `scripts/design.test.ts` now allows exactly this amendment to sheet A. Lint: 0 errors,
  42 warnings (+2 `orphaned-tokens`, the new role; `diff` reports them as its only regression).
- **Components.** `.field input/select`, `.select-wrap select` (the `NativeSelect` copy and the Runs agent filter) and
  `.search` (the Runs search and the `CommandInput` copy: the switcher's "Find a project") use `border-control`.
  Focus is unchanged (2 px `border-focus` outline outside the boundary); an invalid field keeps `status-danger-solid`;
  fields have no hover state. The switcher's trigger, chips and the range switch are buttons and stay on
  `border-default`; the Change role radios are drawn by the browser (`accent-color`) and are not measured.
- **Gate.** G4 now fails any enabled form control under 3:1 (was: recorded, ≥ 1.4). `controlBorders` measured the
  `.select-wrap` wrapper of a native select, which has no border, and skipped every select; it now measures the
  control (or its `.search` label) on all four sides against the surface around it and its own fill, counts a
  missing boundary as 1:1 and floors the ratio. Screens with fields must measure at least their known number of
  controls. A new keyboard walk per theme checks a text field, a native select and the search field rest in
  `border-control` and gain the `border-focus` outline. Rendered minimum: 4.75 light, 3.07 dark (G4 records).
- **G5.** The 16 baselines of screens with fields (invite, login, reset, setup at 1280 × 2 themes; project and runs at
  1280 × 2 + 375; run-peek-featured at 1280 × 2) re-minted on macOS: old vs new, the changed pixels are the field
  outlines (`#cbd5e1` / `#334155` → `#64748b`) plus the keys table's clock jitter on `project`. The other 26 kept
  (projects, system and usage differed only by seed and clock noise, inside the 2 % tolerance). Their 16 Linux
  baselines were removed so CI skips them with the capture attached; they are re-minted from CI's artifacts.
- **G6.** Login, setup, project settings, the Add user dialog, the Runs filters and the open switcher, before and
  after, light and dark: pixel diff plus vision. Only the field outlines changed (plus the relative times and random
  key ids that move between runs); card, table and dialog borders are unchanged.
- **Gates.** Frozen install; `vue-tsc` clean; Vitest 15 files / 125 tests; build; Playwright 748 tests: 742 passed,
  1 failed, 5 not run. The failure is `system.spec` "retention … in N min", a clock-window test (the retention job's
  next run read "in 1 h" right after :17 UTC); it passed on a re-run. The live project, run on its own: the
  "server stopped" restart test fails the same way on `origin/main`'s code on this Mac, so it is not from this
  change; the other 4 live tests pass. 0 CSP violations. Server without Postgres: 30 files / 244 passed, 25 / 228
  skipped. Root `pnpm check` (Node 24.12): 63 files / 474 passed. `pnpm audit`: none. G1: 0 hits.

**Deliberate-break round** (`mutations.json` saved first; each file restored and checked by SHA-256; 6 of 6 red).

| # | Break | File | Check → result | Restored |
|---|---|---|---|---|
| F1 | dark `border-control` reverted to `#334155` (the export) | `console/web/src/styles/tokens.export.css` | G4 login / runs / users-add / switcher-open at 1280 → the 4 dark red, the 4 light green | yes |
| F2 | the native select back on `border-default` (the select the old check skipped) | `console/web/src/styles/app.css` | G4 runs / users-add 1280 × 2 themes → 4 red | yes |
| F3 | the search fields back on `border-default` | `console/web/src/styles/app.css` | G4 switcher-open 1280 × 2 → 2 red | yes |
| F4 | text fields lose their border (`border: 0`) | `console/web/src/styles/app.css` | G4 login 1280 × 2 → 2 red (no boundary = 1:1) | yes |
| F5 | shadcn-vue `--input` mapped back to `border-default` | `console/web/scripts/theme.mjs` | `scripts/design.test.ts` → red (theme drift) | yes |
| F6 | light `border-control` lightened to slate 400 (2.56:1) in DESIGN.md | `DESIGN.md` | `scripts/design.test.ts` → red (amendment) | yes |

### 3.4 — image publishing and docs (implemented 2026-12-19)

Branch `console/3.4-image` from `bdcc69f`: `5a0a448` (A2 `--slack`, nightly A2 workflow), `99508f1` (image workflow,
Compose on the published image, smoke by digest, `image-check.py`, `workflows.test.ts`, versions 0.1.0), `a3211b6`
(docs), `a072b96` and `5039c19` (test hardening from the break round), then this docs commit. 20 files, +1,091 / −26
before this record; no dependency added, `pnpm-lock.yaml` unchanged. **Nothing was pushed or published from the
build**: the workflow runs for the first time on the pull request and on `main`.

**Built.** `.github/workflows/console-image.yml` 258 lines (jobs `build`, `publish`, `verify`);
`.github/workflows/console-a2.yml` 51; `console/deploy/image-check.py` 146 (index and OCI-layout checks, stdlib
only); `console/deploy/compose.build.yml` 8; `compose.yml` runs `${STEWARD_CONSOLE_IMAGE:-ghcr.io/mainactordev/steward-console:0.1.0}`;
`.env.example` documents the digest pin; `smoke.sh` requires `STEWARD_CONSOLE_IMAGE` and, with `STEWARD_SMOKE_DIGEST`,
proves the running console is that digest (`.Config.Image` and `RepoDigests`); the Dockerfile's `web` stage writes
`/app/console/web/build-platform`; `check.yml`'s `console` job smoke-tests `steward-console:local` through
`STEWARD_CONSOLE_IMAGE`; `bench/a2.ts` `a2Targets()` + `--slack`; `console/server` and `console/web` 0.1.0. Tests:
`test/workflows.test.ts` 266 (18 tests), `test/a2-targets.test.ts` 44 (4), `test/fixtures/oci-layout.py` 65,
`test/deploy.test.ts` +2 tests. Docs: `docs/console.md` Install (by version, verify, digest pin), Image tags,
Upgrade (+ rollback), Before go-live: A2 on the server, Releasing; README Console lines; CHANGELOG 0.1.0.

**Triggers → tags** (D4; never `latest`):

| Event | Builds | Pushes | Tags |
|---|---|---|---|
| `pull_request` touching the image's inputs | linux/amd64 + linux/arm64 | no (OCI layout checked, dropped) | — |
| push to `main` touching the image's inputs | both | yes | `edge`, `sha-<full commit>` |
| push of tag `console-vX.Y.Z` (must equal both packages' version) | both | yes | `X.Y.Z`, `X.Y`, `sha-<full commit>` |

The SDK's `v0.x` tags do not trigger it. A pull request's `console` job still builds amd64 and runs the Compose smoke
test on that build.

**Pins** (verified 2026-12-19 with `gh api repos/<r>/git/ref/tags/<tag>`, annotated tags dereferenced through
`git/tags/<sha>`; every pinned commit is signature-verified by GitHub except the Postgres action's; latest release of
each = the plan's §12.2-3 list):

| Action | Tag | Commit |
|---|---|---|
| `docker/setup-qemu-action` | v4.4.0 | `99012661954931238ded8c8b007157a8430204e1` |
| `docker/setup-buildx-action` | v4.4.1 | `f87e5991a6d7451dcb8d9637bfbc97413f497069` |
| `docker/login-action` | v4.8.0 | `8aa5831fb8d48d8f76594c7ddde61ae58019f550` |
| `docker/metadata-action` | v6.2.0 | `dc802804100637a589fabce1cb79ff13a1411302` |
| `docker/build-push-action` | v7.4.0 | `c3c9e263c25d99ce0380d002d59b67737d91b0dc` |
| `actions/attest-build-provenance` | v4.2.2 (composite over `actions/attest@508db95…` = v4.2.1) | `4d101475d8b20a2381f78447822ac1eab6504dd8` |
| `actions/checkout` | v7.0.1 | `3d3c42e5aac5ba805825da76410c181273ba90b1` |
| `actions/setup-node` | v7.2.0 | `8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce` |
| `pnpm/action-setup` | v6.1.1 (annotated tag `9bbca1e…`) | `73e46992e05b19abd31f2f3c20e0e7370d762115` |
| `actions/upload-artifact` | v7.0.2 | `cf430e030ddbb5b0abf93d22962f4752f3646cd9` |
| `ikalnytskyi/action-setup-postgres` | v9 | `325155bfd7807b2a21ac9c2c7bb9b9a6eacc44df` |

Images the actions start, pinned by digest (Docker Hub, 2026-12-19): `tonistiigi/binfmt:qemu-v10.2.3@sha256:400a4873…`
(= `latest` today), `moby/buildkit:v0.35.2@sha256:806a47f6…` (= `buildx-stable-1`).

**Permissions** (top level `{}`): `build` contents: read; `publish` contents: read, packages: write, id-token:
write, attestations: write; `verify` contents: read, packages: read, attestations: read; `console-a2` contents: read.

**Multi-arch evidence (no Docker engine here).** PGDG `bookworm-pgdg` `Release` (2026-12-18): `Architectures: amd64
arm64 ppc64el`; `main/binary-arm64/Packages` lists `postgresql-client-17 17.12-1.pgdg12+1` for arm64 (SHA-256
`db0da560…`). Base images by index: `node:24.24.0-bookworm-slim` linux/amd64 + linux/arm64/v8; `postgres:17.12` and
`caddy:2.11.9` include linux/arm64/v8. The lockfile holds `@esbuild/linux-arm64@0.28.2` (tsx, per-target install)
and `@rolldown/binding-linux-x64-gnu@1.4.0` (the web build, on the runner). The Dockerfile names no architecture in
any instruction and fetches only PGDG's key and repository (`test/deploy.test.ts`).

**Gates.** actionlint 1.7.12 (release binary, checksum checked) with shellcheck 0.12.0 on every workflow: clean;
shellcheck on `smoke.sh` and the init script: clean (fixed an SC2337 `grep -q` pipefail race in the existing 28P01
check on the way); YAML parse of workflows, Compose files and `dependabot.yml`. `tsc` clean. Console server without
Postgres: 32 files / 268 passed, 25 / 228 skipped; with embedded PostgreSQL 17.12: 57 files / 496 passed, 0 skipped.
Root `CI=true npx pnpm@10.34.10 check` (Node 24.12.0): 63 files, 474 passed, 6 skipped. `pnpm audit`: none.
`--frozen-lockfile`: unchanged. Vite advisories re-checked: newest is GHSA-p4f5-76q4-ffq7 (fixed in 8.3.7); the
lockfile has 8.4.3. The nightly's own command (`bench:a2 --seed small --slack 2`) on the embedded PostgreSQL: every
target met (runs p95 13.2 ms, live p95 946 ms of 2,000). The runbook's in-container form
(`STEWARD_BENCH_PG="$DATABASE_URL" steward-console bench a2`) as a `CREATEDB NOSUPERUSER` role owning `steward`,
with `STEWARD_CONSOLE_BACKUP_DIR` set: exit 0, the scratch database dropped, the backup directory empty.

**Not verifiable here** (Docker CLI present, engine not running and not started; no push from the build): the image
build for either platform, the workflow itself, GHCR, the attestation and `gh attestation verify`. The first pull
request run proves the multi-platform build (arm64 under QEMU: PGDG apt, per-target pnpm install), the GHA cache, and
the OCI-layout check (two platforms, no `unknown/unknown`, `linux/x64` in both images); its `console` job proves the
smoke test on the PR's own build through `STEWARD_CONSOLE_IMAGE`. The first `main` run proves the push with the job
token (a new private package), the tag guard, the attestation (Sigstore public-good) and its registry copy, and
`verify`: index platforms, every tag on the digest, both `gh attestation verify` forms with `attestations: read`,
the smoke test on the digest (including the `RepoDigests` check), and each platform starting (arm64 under QEMU,
`pg_dump` 17, user `steward`, `linux/x64` marker). Whether Dependabot's `docker-compose` ecosystem reads the default
inside `${STEWARD_CONSOLE_IMAGE:-…}` is unverified; if it bumps it, `workflows.test.ts` fails (compose default ≠
package version) and the bump goes through the release checklist. §12.2-8's manual checks (public package,
anonymous pull, `imagetools inspect` both platforms) wait for the first publish after merge.

**Deviations from §12 (with reasons).**

| # | Plan | Built | Why |
|---|---|---|---|
| 1 | §12.2-2: pull requests build amd64 only, in the `console` job | that, plus a `build` job in the image workflow: both platforms, no push, OCI layout checked | an arm64 break (apt, native optional packages) shows on the PR, not on `main` after merge (owner's brief) |
| 2 | paths: `console/**`, `src/**`, `package.json`, `pnpm-lock.yaml`, the workflow | also `pnpm-workspace.yaml`, `tsconfig.json`, `demo/ui/package.json` | the Dockerfile copies them; a change there changes the image |
| 3 | §12.3 `pattern=console-v(\d+\.\d+\.\d+)` | anchored `^console-v(\d+\.\d+\.\d+)$` and `^console-v(\d+\.\d+)\.\d+$`; the version step rejects any other tag | unanchored, `console-v0.2.0-rc.1` would publish `0.2.0` and `0.2` |
| 4 | §12.4 "the workflow asserts the arm64 build log runs Vite once" | the `web` stage writes `/app/console/web/build-platform` (`node` platform/arch); PR: `image-check.py layout` reads it from both images; `main`: each platform runs and prints it | a step cannot read another step's build log; the marker says where the build ran (`linux/arm64` under QEMU) |
| 5 | attest with `push-to-registry: true` | plus `create-storage-record: false` | the repository is organisation-owned, so the default storage record needs `artifact-metadata: write`; verification does not use it |
| 6 | pins for the actions | also the binfmt and BuildKit images by digest | the actions otherwise start `binfmt:latest` and `buildx-stable-1` |
| 7 | verify: pull by digest, `gh attestation verify … -R`, smoke | plus: every tag resolves to the digest, `--signer-workflow`/`--source-digest`/`--deny-self-hosted-runners`, `--bundle-from-oci`, each platform starts; `verify` gets `packages: read`, `attestations: read` | the package starts private; the API read needs the attestations scope; the extra checks bind the attestation to this workflow and commit |
| 8 | publish on `push` | also `github.repository == 'MainActorDev/steward'` | a fork with Actions on does not try to push to this org's package |
| 9 | the version step checks `console/server/package.json` | both Console packages; `workflows.test.ts` also ties the Compose default to the version | one version for the release |
| 10 | runbook: create a scratch database, `STEWARD_CONSOLE_DATABASE_URL` | `STEWARD_BENCH_PG="$DATABASE_URL"`; the bench creates and drops `steward_a2_<random>` itself with the Console's `CREATEDB` role | there is no `STEWARD_CONSOLE_DATABASE_URL` (3.1 deviation 1); proved above |
| 11 | A2 nightly "fails when missed by more than 2×" | new `--slack <n>` (latency limits × n; errors, missing and dropped streams stay 0) | the bench had no such mode |
| 12 | `actions/attest-build-provenance` | kept, though its v4 README now points new users to `actions/attest` | the approved pin; v4 is a composite over a pinned `actions/attest` |

**Deliberate-break round** (`mutations.json` saved first; covering files `workflows.test.ts`, `deploy.test.ts`,
`a2-targets.test.ts`; each file restored and checked by SHA-256; `git status` clean after; 37 of 37 red).

| # | Break | File | Check → result | Restored |
|---|---|---|---|---|
| B1 | unpinned third-party action (build-push in publish → @v7) | `.github/workflows/console-image.yml` | red, 2 test(s) (workflows.test.ts) | yes |
| B2 | unpinned GitHub action in console-image.yml (attest → @v4) | `.github/workflows/console-image.yml` | red, 1 test(s) (workflows.test.ts) | yes |
| B3 | SHA pin without its version comment | `.github/workflows/console-a2.yml` | red, 2 test(s) (workflows.test.ts) | yes |
| B4 | binfmt image by tag, not digest | `.github/workflows/console-image.yml` | red, 1 test(s) (workflows.test.ts) | yes |
| B5 | latest produced: flavor latest=auto | `.github/workflows/console-image.yml` | red, 1 test(s) (workflows.test.ts) | yes |
| B6 | latest produced: a raw latest tag | `.github/workflows/console-image.yml` | red, 1 test(s) (workflows.test.ts) | yes |
| B7 | tag guard no longer rejects latest | `.github/workflows/console-image.yml` | red, 1 test(s) (workflows.test.ts) | yes |
| B8 | unanchored semver match (a pre-release tag would overwrite X.Y.Z) | `.github/workflows/console-image.yml` | red, 1 test(s) (workflows.test.ts) | yes |
| B9 | arm64 dropped (PLATFORMS) | `.github/workflows/console-image.yml` | red, 1 test(s) (workflows.test.ts) | yes |
| B10 | image-check expects amd64 only | `console/deploy/image-check.py` | red, 2 test(s) (workflows.test.ts) | yes |
| B11 | image-check tolerates extra entries (unknown/unknown) | `console/deploy/image-check.py` | red, 1 test(s) (workflows.test.ts) | yes |
| B12 | BuildKit provenance on (second attestation, unknown/unknown entry) | `.github/workflows/console-image.yml` | red, 1 test(s) (workflows.test.ts) | yes |
| B13 | widened: verify may write packages | `.github/workflows/console-image.yml` | red, 1 test(s) (workflows.test.ts) | yes |
| B14 | widened: pull request build gets packages: write | `.github/workflows/console-image.yml` | red, 1 test(s) (workflows.test.ts) | yes |
| B15 | widened: top-level permissions removed (default token) | `.github/workflows/console-image.yml` | red, 1 test(s) (workflows.test.ts) | yes |
| B16 | id-token: write removed from publish | `.github/workflows/console-image.yml` | red, 1 test(s) (workflows.test.ts) | yes |
| B17 | attestation for a wrong digest | `.github/workflows/console-image.yml` | red, 1 test(s) (workflows.test.ts) | yes |
| B18 | attestation not pushed to the registry | `.github/workflows/console-image.yml` | red, 1 test(s) (workflows.test.ts) | yes |
| B19 | smoke a tag instead of the digest | `.github/workflows/console-image.yml` | red, 1 test(s) (workflows.test.ts) | yes |
| B20 | smoke.sh no longer proves the digest | `console/deploy/smoke.sh` | red, 1 test(s) (workflows.test.ts) | yes |
| B21 | verify pulls a tag | `.github/workflows/console-image.yml` | red, 1 test(s) (workflows.test.ts) | yes |
| B22 | gh attestation verify loses --signer-workflow / --source-digest | `.github/workflows/console-image.yml` | red, 1 test(s) (workflows.test.ts) | yes |
| B23 | pull request build pushes | `.github/workflows/console-image.yml` | red, 1 test(s) (workflows.test.ts) | yes |
| B24 | web stage without --platform=$BUILDPLATFORM | `console/deploy/Dockerfile` | red, 1 test(s) (deploy.test.ts) | yes |
| B25 | build-platform marker not written | `console/deploy/Dockerfile` | red, 1 test(s) (deploy.test.ts) | yes |
| B26 | console/web/package.json missing from the deps stage | `console/deploy/Dockerfile` | red, 1 test(s) (deploy.test.ts) | yes |
| B27 | an arch-specific binary fetched by hand | `console/deploy/Dockerfile` | red, 1 test(s) (deploy.test.ts) | yes |
| B28 | tag/version mismatch: web package 0.1.1 | `console/web/package.json` | red, 1 test(s) (workflows.test.ts) | yes |
| B29 | tag/version check no longer covers the web package | `.github/workflows/console-image.yml` | red, 1 test(s) (workflows.test.ts) | yes |
| B30 | compose builds again (no published image) | `console/deploy/compose.yml` | red, 1 test(s) (deploy.test.ts) | yes |
| B31 | compose default image latest | `console/deploy/compose.yml` | red, 2 test(s) (deploy.test.ts) | yes |
| B32 | PR smoke test no longer passes its own build | `.github/workflows/check.yml` | red, 1 test(s) (workflows.test.ts) | yes |
| B33 | per-platform run before the smoke test (arm64 pull replaces the smoke image) | `.github/workflows/console-image.yml` | red, 1 test(s) (workflows.test.ts) (green in round 1: the test only checked the last step; strengthened to "no `--platform` before the smoke step", then red) | yes |
| B34 | checkout keeps credentials | `.github/workflows/console-image.yml` | red, 1 test(s) (workflows.test.ts) | yes |
| B35 | A2 slack ignored for latency limits | `console/server/bench/a2.ts` | red, 1 test(s) (a2-targets.test.ts) | yes |
| B36 | nightly slack 20 instead of 2 | `.github/workflows/console-a2.yml` | red, 1 test(s) (workflows.test.ts) | yes |
| B37 | publish also on pull requests (fork-pushable) | `.github/workflows/console-image.yml` | red, 1 test(s) (workflows.test.ts) | yes |

Runtime-only breaks of §12.4 (CI, not reproducible here): `id-token: write` removed (attest step fails; pinned by
B16), attestation for a wrong digest (verify fails; B17), smoke on a local build (smoke.sh fails on `.Config.Image` /
digest; B19–B21), arm64 dropped (image-check fails; B9–B10), the `web` stage without `--platform=$BUILDPLATFORM`
(marker `linux/arm64`; B24 and `image-check.py layout` test), `console/web/package.json` missing from the deps stage
(the frozen install fails in the image build; B26), tag/version mismatch (the version step; B28–B29).

## Review
`reviews/20261216T045901Z-butler-console-v1-phase-3-plan-review.md`: self-review r1 → r2; independent review of r2 (needs revision, 23 findings); "Response to r2 independent review" (r3); r3 diff check (N1–N6); "Response to r3 diff check" (r4).
