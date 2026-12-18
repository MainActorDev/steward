# Steward Console — phase 3 stage plan (read API, live view, web app, monitoring, System page, published image)

- Arc plan (source of the phase, its order and its contracts): `plans/20261216T045901Z-butler-console-v1-plan.md` §3 (phase 3 row: "People can log in and see runs"; PRs 3.1 read API + SSE + bench · 3.2 `console/web` shell + account and admin screens · 3.3 monitoring screens + System page · 3.4 image publish workflow + docs; closes A2, re-runs A3 and A7), §4 (E1–E41), §5.5/§5.6, §6, §7, the phase 1 implementation records and the "Phase 1 handoff (§5.12)" notes. Review of the arc: `reviews/20261216T045901Z-butler-console-v1-plan-review.md`.
- Where this plan lives, and why: the `hms-plan-from-brainstorm` arc reference says "an arc plan fixes the order, the contracts between phases and the done-when per phase; **each build phase gets its own stage plan and review later**". Phase 1's stage plan sat in the arc file as §5 because the arc and phase 1 were written together; that file is now 1,042 lines with five implementation records. This phase therefore gets its own stem-matched file, `plans/20261216T045901Z-butler-console-v1-phase-3-plan.md`, with its review at `reviews/20261216T045901Z-butler-console-v1-phase-3-plan-review.md`; the arc's §3.2 phase-3 row gets a pointer to it in the same docs commit.
- Approved design: `docs/design/20261216T092837Z-steward-console.md` rev 2 + ADRs `docs/adr/0001`–`0006`. This plan cites it and never changes it.
- Picked UI (phase 2): the sketch round on branch `console/2-sketches` (commits `ce19a1a`, `450bd88`), files referenced here by their repo-relative paths `sketches/console/…` (they land as a docs commit in PR 3.2, arc §3.2). Owner's decision, recorded in `sketches/console/README.md` "Open questions for the owner": **variant A with token sheet A**; everything A draws counts as accepted (run peek drawer, Errors grouping, "Next error", per-key ingest health, System banners, the "Reset password" CLI hint); B-only items dropped; audit filters are in the contract but not drawn, so not built; later destinations hidden; plain SVG charts (no chart library).
- Created 2026-12-18 (WIB). Repo `MainActorDev/steward`. Premises read on `origin/main` @ `25f55c9` (branch `console/3.1-read-api`); toolchain facts re-read on `origin/main` @ `b7d555c` (PR #26: TypeScript **6.0.3** repo-wide, Vitest **5.1.2**, vue-tsc **3.4.x** in `demo/ui`, `@types/better-sqlite3` 9.6.0). The owner rebases this branch on `main` before the PR; the plan targets the `b7d555c` toolchain only (owner, 2026-12-18: "no need to plan for TS 5.9 anymore").
- Status: **r1 — Draft** (self-review pending; see "Review" at the end).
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

Provisional defaults (real product choices this plan needs; each is my recommendation, built as written unless the owner says otherwise; §17 asks them in plain words):

| # | Default | Gates |
|---|---|---|
| D1 | The **Runs list shows top-level runs only** (a run with no parent span, or whose parent is a workflow span); a spawned sub-agent run appears inside its parent's trace, not as its own row; a row's calls, tokens and cost **include its sub-runs** (the same numbers the trace header shows) | 3.1 runs route, 3.3 runs screen |
| D2 | Build **what sketch A draws**, not the screen contract's undrawn extras: Errors fixed at "last 24 h" (no 24 h / 7 d / 30 d switch), no "Running" status chip, no audit filters (already S1) | 3.1 errors route, 3.3 |
| D3 | **Storybook 11** for the component state matrix and its per-story accessibility test (the `ui-design-system` gate G3), from the first component in 3.2 | 3.2 dependencies |
| D4 | Published image tags: **`0.1.0`-style versions plus `0.1`, and `edge` from `main`; no `latest`** (installs pin a version); first release `console-v0.1.0` after 3.4 merges | 3.4 |
| D5 | Images for **linux/amd64 and linux/arm64** | 3.4 |

Standing rules (arc §1, `butler` skill): one stage = one branch = one PR from a fresh `origin/main`; Steward's owner gave standing merge permission after the agent's own diff review and green CI on the PR head; no new dependency without the owner's OK (§14); Steward ships generic mechanisms only.

## 2. Verified facts (code @ `25f55c9`, toolchain @ `b7d555c`) and probe results

Code (read for this plan; `file:line`):
- Routes today: `/api/auth/*`, `/api/users*`, `/api/sessions/revoke-all`, `/api/audit` (`console/server/src/accounts/routes.ts:62-212`); `/api/projects*`, keys (`console/server/src/projects/routes.ts:32-106`); `/v1/events` (`src/ingest/route.ts`); `/healthz`, `/readyz` (`src/app.ts:151-152`). **No read route for spans or usage exists** (`grep -rln "FROM spans\|FROM usage" console/server/src` → only `jobs/retention.ts`, which deletes; `projects/projects.ts` counts rows per table by name and `ingest/write.ts` inserts).
- Every `/api` route must declare `config.role` (`public | session | member | admin`); `onRoute` throws otherwise (`src/app.ts:97-104`, `src/http/roles.ts:7-17`). One `onRequest` hook runs the logins-off Host check (421 on `/api` only, `src/http/local-host.ts:24`), CSRF (state-changing only, `src/http/csrf.ts:8-22`), the session lookup and the role check (`src/app.ts:126-148`). Unknown URLs answer 404 problem JSON (`src/app.ts:113-116`): today there is no static file serving and no SPA fallback.
- Problem bodies carry `{ type, title, status, code, detail? }` but **no request id** (`src/http/problem.ts:26-28`), although every request has one (`genReqId: randomUUID`, `src/app.ts:91`) and audit rows store it. The sketch's error block shows "request <id>" (`sketches/console/src/core.js:134`).
- `spans`: start rows are written with `status = 'open'` and `ended_at NULL`; an end writes every field but `received_at`, and sets `started_at = ts − ms` (`src/ingest/write.ts:59-79`). `runId` is the run span's own span id (`src/telemetry/events.ts:23-24`). The run span's start `ts` is the emit time, its end's `ts − ms` is the `RunSpan` construction time (`src/telemetry/hooks.ts:86,181,229`), so a run's `started_at` can move **earlier** by the gap between the two when its end arrives.
- Real fixture shapes (`contracts/events/v1/spawn.jsonl`, `workflow-pause-resume.jsonl`): a spawned child run has its own `runId`, the parent run's **tool span** as `parentSpanId`, the same `traceId`, and its own `sessionId`; a workflow is a `workflow` span (trace root, `runId` = its own id) with stage runs whose parent is the workflow span and which share the workflow's `sessionId`; a resumed workflow is a **second** workflow span in the same trace and session.
- Indexes today (`migrations/0002_telemetry.sql`): `spans_runs (project_id, started_at DESC, span_id) WHERE kind = 'run'`, `spans_trace (project_id, trace_id)`, `spans_session (project_id, session_id)`, `spans_received (project_id, received_at)`, `usage_received (project_id, received_at)`, `usage_run (project_id, run_id)`; usage PK `(project_id, span_id)`.
- Ingest bounds that the read side can rely on: `sessionId` ≤ 256, `agent.id` ≤ 128, `name` ≤ 512, `status` ≤ 32, `errorCode` ≤ 128 characters (`src/ingest/schema.ts:10-23`).
- Keys list today returns no ingest health (`src/projects/keys.ts:32-41`: `id, projectId, label, scope, createdBy, createdAt, lastUsedAt, revokedAt`), while `project_keys` holds `exporter_stats` (per instance `{ dropped, rejected, sdkVersion, at }`), `rejected_total`, `skew_ms`, `skew_seen_at` (`migrations/0001_accounts_projects.sql`, arc E6/E34).
- Projects list returns no last-event time or key count (`src/projects/projects.ts:15-16`). `DELETE /api/projects/:id` returns the row counts only **after** deleting (`src/projects/routes.ts:68-81`); the sketch's delete dialog shows them **before** ("This deletes … 318,220 spans, 97,402 cost rows, 3 keys", `sketches/console/src/admin.js:113`).
- Jobs: `job_runs (job, started_at, ended_at, result, duration_ms, details)`; the backup's `details.freeBytes` comes from `statfsSync` (`src/jobs/backup.ts:29-30,55-57`); `lastSlot(now, hour, minute, day)` exists, a "next slot" function does not (`src/jobs/schedule.ts:19-27`).
- Loop error codes: `BUDGET_EXCEEDED`, `ABORTED`, `TOOL_CALL_INVALID`, `PROVIDER_TIMEOUT`, `PROVIDER_FAILED` (`src/loop.ts:20-25`); others in the SDK source include `HOOK_DENIED`, `TOOL_THREW`, `TOOL_ARGS_INVALID`, `TOOL_UNKNOWN`, `PROVIDER_UNAVAILABLE`, `PROVIDER_BAD_REQUEST`, `LOOP_FAILED` (`grep -rhoE` over `src/loop.ts src/tools.ts src/provider/*.ts`).
- Deploy today: the image runs TypeScript through tsx, has no web build, and Compose builds it locally (`console/deploy/Dockerfile`, `compose.yml:28-30` `image: steward-console:local`); Caddy sets `Content-Security-Policy "default-src 'self'"` and `encode zstd gzip` for everything (`console/deploy/Caddyfile`). CI: `check` (SDK, Node 24.12.0) and `console` (Node 24.24.0, Postgres 17 action, image build + Compose smoke) jobs; actions referenced by major tag except the pinned Postgres action (`.github/workflows/check.yml` @ `b7d555c`).
- `@fastify/static` **11.0.0** is already in the lockfile (root devDependency for `demo/`, `package.json:20`); `fastify` is 5.12.9.

Probe results (numbers copied from `research/20261218-console-phase3-premises/out/`; laptop, PostgreSQL 17.12 seeded with one year at the owner's volume: 1,539,880 spans, 524,613 usage rows, heavy project 326,820 spans):

| Premise | Result | Changed the plan |
|---|---|---|
| Runs page with the "top-level" rule written as `EXISTS` | heavy project p50 96.80 ms (parallel seq scan of all `spans`); as a scalar sub-select per row: p50 0.43 ms, p95 0.54 ms | **yes** (P3: the scalar form, plus an A2 guard) |
| Per-run counts for a 50-run page | every span of the 50 traces (4,080 rows) 10.24 ms; grouped per run in SQL 2.19 ms; usage by model-span PK 10.47 ms vs by `run_id` 0.78 ms | **yes** (P4) |
| Usage page and session totals | 30 d by day × model × agent 25.42 → 6.36 ms, 90 d 49.95 → 33.15 ms with `usage (project_id, ts)`; usage of 50 sessions 8.97 → 1.08 ms with `usage (project_id, session_id)`; without them the reads scan the project's whole (kept-forever) usage | **yes** (migration 0004) |
| Everything else (trace, running now, errors 24 h/30 d, System, projects, delete preview) | ≤ 11 ms p95 with today's indexes | no |
| Cursor precision | ingest stores whole milliseconds (0 of 200,000 off); a millisecond cursor **skips** a row at `.123000` after a cursor row at `.123456`, a microsecond cursor does not | **yes** (P5: microsecond cursor; OTLP in phase 9 carries nanoseconds) |
| SSE on Fastify 5.12.9 | hijacked stream, 200 cap with 503 + `Retry-After`, slot freed on disconnect, heartbeat session re-check, Last-Event-ID echoed without replay, shutdown: 15/15 pass; mutations red as listed in §9.10 | yes (P8–P10) |
| SSE through Caddy 2.11.9 with `encode zstd gzip` | with `Cache-Control: no-cache, no-transform`: event in 1 ms, uncompressed; **without `no-transform`: zstd-compressed and the event never arrives within 3 s** | **yes** (P9: `no-transform` is load-bearing; smoke test through Caddy) |
| `app.close()` with open streams | with a `preClose` hook ending streams: closes in ms; without it: still open after 5 s | **yes** (P10) |
| shadcn-vue 2.9.0 CLI on Tailwind v4 | `init -d` writes a Google Fonts `@import` (and `add` re-adds it), `@import "shadcn-vue/tailwind.css"`, utils from the `cn` package, and adds `shadcn-vue` + `cn` to `dependencies`; `add sonner` adds `vue-sonner` | **yes** (P15) |
| Copied components under the repo's `exactOptionalPropertyTypes` | 61 TS2379 errors with vue-tsc 3.4.2 on TS 6.0.3; 0 with the flag off; TS 6 refuses `baseUrl` (TS5101) | **yes** (P16) |
| TanStack Table 9.3.1 | the v9 API (`useTable`, `tableFeatures`, `createExpandedRowModel`, `ColumnDef<Features, Data>`); v8 names do not exist | **yes** (P17) |
| Build | `vue-tsc --noEmit` 0 and `vite build` 0 on Node 24.24.0 and 24.12.0; vue-router 5.7.5 + TanStack Query render (vue-demi's install script not run) | no |
| `@fastify/static` 11.0.0 | `setHeaders(reply, path, stat)` (v10's `res.setHeader` → 500); SPA fallback, immutable assets, 404 for missing assets and unknown `/api`: pass | yes (P13) |
| CSP | reka-ui 2.12.0 `Select` injects a `<style>` element (1 violation under `default-src 'self'`); with a **native `<select>`** (what sketch A draws) and no web font: `default-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'self'` → **0 violations** opening Dialog, DropdownMenu, Popover + Command, Tooltip, Sheet, the select, vue-sonner, off-canvas Sidebar; axe 4.14.1 (`wcag2a…wcag22aa`) 0 serious/critical | **yes** (P12, P14) |
| `@google/design.md@0.5.0` | `lint` exit 0 on sheet A; `export --format css-tailwind` = one `@theme` with `--color-light-*`/`--color-dark-*` (no `.dark` selector), fonts and sizes | yes (P18: theme blocks generated by a script) |

Limits: laptop not server; synthetic seed shaped like the design's measured runs; Caddy on macOS with `auto_https off`; Storybook not installed (peer ranges read only); the image workflow and GHCR could not be exercised (no push from planning).

## 3. Objective and done-when (phase level)

**Objective.** A person opens the Console in a browser, signs in (or uses it locally with logins off), and does every G1 task and every G2 read the design lists — runs (with "running now" and abandoned runs), one run's trace with per-call cost, sessions, errors, cost and tokens by day, model and agent with unpriced shown as unpriced, a live view, and the System page — on screens that match sketch A 1:1; the install runs a published, attested image.

**Done when** (each item is a named test or check in its stage):
1. **A2** (`console/server/bench/a2.ts`, §13): on the full seed, runs page p95 ≤ 300 ms, trace p95 ≤ 500 ms, ingest ack p99 ≤ 500 ms, every other read p95 ≤ 300 ms, 200 open live streams with publish-to-receive p95 ≤ 1 s, server RSS reported (3.1 laptop numbers in the PR body; the owner's server run before go-live, 3.4 runbook; nightly CI on the small seed, 3.4).
2. **A3** re-run: every registered route without credentials answers 401/403 unless it is on the allow-list, which now also holds the app shell, page routes and `/assets/*` (no data in any of them) (`test/allow-list.test.ts`, 3.1 and 3.2).
3. **A7** re-run: the route table (§8) equals the registered routes and roles; every new `/api` route × {none, member, admin} gives the expected status class; members change nothing (`test/roles-matrix.test.ts`, 3.1).
4. Read contracts (§9.4): every route's response matches its Zod response schema on the seeded fixture; cursor pages are complete and duplicate-free over a full walk; unpriced is `null`, never 0 (`test/read-*.test.ts`, 3.1).
5. Live view: a stored batch reaches the project's open streams within 1 s and never another project's; a failed batch publishes nothing; the 201st stream gets 503 `LIVE_STREAMS_FULL`; `SIGTERM` with open streams exits within the 30 s drain (`test/live.test.ts`, 3.1).
6. The web app passes the `ui-design-system` verification gate G1–G7 at 1600 / 1280 / 760 / 375 px × light/dark (§10.8), and every row of the "sketch shows | built | why" table (§10.7) is built or carries its reason (3.2, 3.3).
7. CSP: the app shell answers with the P12 header and the Playwright suite records **0** `securitypolicyviolation` events across every screen and overlay (`console/web/e2e/csp.spec.ts`, 3.2, 3.3).
8. The image workflow publishes `ghcr.io/mainactordev/steward-console` for linux/amd64 and linux/arm64 with a build-provenance attestation that `gh attestation verify` accepts, and the Compose smoke test passes against the pushed digest (3.4).
9. Each stage's deliberate-break round: every listed mutation turns a test red, then is restored; root `pnpm check`, the console server's `check` and (3.2 on) the web package's `check` are green.

## 4. Scope, stages and PR boundaries

In: the four stages below. Out (later phases, arc §3.2): run content (G3) incl. the Content tab; budgets (G4); approvals (G5) incl. the long-poll counter on the System page; agents (G6); evals (G7); OTLP and serve keys (G8); audit filters and any other undrawn screen-contract extra (S1, D2); an "All projects" home and the split-pane trace (B-only, S1).

| Stage / PR | Branch | Delivers | Needs | Closes |
|---|---|---|---|---|
| 3.1 Read API + live view + A2 bench | `console/3.1-read-api` | migration 0004 (two usage indexes); read routes (runs, running, agents, trace, sessions, session, errors, usage, system); additive fields on projects/keys; delete preview; problem `requestId` + `x-request-id`; `Cache-Control: no-store` on `/api`; in-process publisher + `GET /api/projects/:id/live`; ingest metrics ring; `bench/a2.ts` + `bench/seed.sql`; docs | phase 1 merged | A2 (laptop), A3/A7 re-run (routes), done-when 4–5 |
| 3.2 Web shell + account and admin screens | `console/3.2-web-shell` | docs commit of `sketches/console/` (first, separate); repo-root `DESIGN.md` + export + theme script + project records; `console/web` package (Vue 3.5, Vite 8, Tailwind 4, shadcn-vue copies over reka-ui 2, vue-router 5, TanStack Query 5, Storybook 11 if D3); shell (sidebar, switcher, user menu, theme), auth screens, Projects & keys, Users, Audit, 403/404 pages; static serving + SPA fallback + CSP + caching in `console/server`; image builds the web app; Caddy CSP moves to the server; Playwright + axe gate; CI `console-web` job | 3.1 | A3 (static), done-when 6–7 for these screens |
| 3.3 Monitoring screens + System page | `console/3.3-monitoring` | Runs (running group, filters, pager, peek drawer, live line), trace (treegrid + waterfall + detail panel/drawer, next error, banners), Sessions (+ drawer), Errors, Usage (KPIs, SVG chart, two tables), System page; nav registry switches Monitor on; G5 baselines | 3.2 | done-when 6–7 for these screens |
| 3.4 Image publishing + docs | `console/3.4-image` | `.github/workflows/console-image.yml` (GHCR, multi-arch, provenance attestation, verify, smoke on the digest); Compose uses the published image (+ `compose.build.yml` for local builds); nightly A2 workflow on the small seed; `steward-console bench a2` for the owner's server run; install/upgrade/verify docs; version 0.1.0 | 3.3 | done-when 1 (CI + server runbook), 8 |

Why this order: 3.1 is server-only and testable through HTTP alone, and A2 must measure the read queries before any screen depends on their shape; 3.2 brings the design system and the shell, which every screen needs, using only routes that exist since phase 1 (accounts, projects, keys, audit) plus 3.1's additive fields; 3.3 builds the screens on 3.1's reads; 3.4 publishes once the image carries the whole UI (arc E22). Each PR leaves `main` green and nothing half-wired: 3.1 ships reads with no UI (documented API), 3.2 ships a UI whose Monitor entries stay hidden in the nav registry until 3.3 switches them on (the default landing is Projects until then), 3.4 only adds publishing.

Re-check at each stage start (arc §5.12): migration number 0004 still free; the locked versions in §14 unchanged or re-probed.

## 5. Engineering decisions (inside the approved design; each with its evidence)

| # | Decision | Why / evidence |
|---|---|---|
| P1 | **Run status is derived** in one SQL expression used by every read: stored `ok`, `error`, `aborted` (and any other stored string, shown raw) as they are; `open` with `received_at ≥ now − 24 h` → `running`; `open` with `received_at < now − 24 h` → `abandoned`. An open child span takes its run's derived status. `now` is the Console clock at the request. | Design §Failure modes "runs with no end 24 h after `received_at` are shown as abandoned"; `received_at` per the two-clock rule (design §Ingest); `open` is what ingest stores (`write.ts:73`). |
| P2 | "Top-level run" (D1) = `kind = 'run'` and (`parent_span_id IS NULL` or the parent span's `kind = 'workflow'`). A run whose parent span has not arrived yet is treated as a child (hidden) until it does. Row numbers (model calls, tool calls, tokens, cost, unpriced calls) cover the run's **subtree**: its own spans plus every descendant run's, found through `parent_span_id` within the trace. | Fixture shapes (§2); the trace header shows the same subtree numbers, so list and trace agree; sub-runs are never counted twice. |
| P3 | The top-level rule is written as a scalar sub-select per row, `(SELECT w.kind FROM spans w WHERE w.project_id = s.project_id AND w.span_id = s.parent_span_id) = 'workflow'`, never `EXISTS`; the A2 bench is the regression guard (its runs-page target fails if the planner falls back to a scan). | `read-queries.baseline.md`: `EXISTS` → parallel seq scan, p50 96.80 ms on the heavy project; scalar form 0.43 ms. |
| P4 | Runs-page numbers come from two set-based queries per page, never per row: (a) per `(trace_id, run_id)` model/tool counts of the page's traces plus each run span's parent run (grouped in SQL); (b) usage per `run_id` over every run id found in (a) (`usage_run`). The subtree fold happens in TypeScript (`src/read/subtree.ts`, unit-tested). | `R1b'` 2.19 ms vs 10.24 ms for shipping 4,080 rows; `R1c'` 0.78 ms vs 10.47 ms by PK. |
| P5 | Cursors are opaque base64url JSON `{ v: 1, k, d, t, id, f }`: `k` the list (`runs` / `sessions`), `d` `older` or `newer`, `t` the row's sort time as **integer microseconds since the epoch** (a decimal string), `id` the tie-breaker (`span_id` / `session_id`), `f` the first 16 hex of SHA-256 over the canonical filter set. A cursor whose `k` or `f` does not match the request, or that does not parse, → 400 `INVALID_CURSOR`. SQL compares against `timestamptz 'epoch' + $t * interval '1 microsecond'`. | `cursor-precision.txt`: a millisecond cursor skips a row; OTLP spans (phase 9) carry sub-millisecond times. A filter change must restart at page 1 rather than mix two filter sets. |
| P6 | Keyset order: runs `started_at DESC, span_id ASC` (the forward order of `spans_runs`); sessions `last_started_at DESC, session_id ASC`. Each page fetches `limit + 1` rows to know whether another page exists. A run whose `started_at` moves earlier when its end arrives (§2) can appear on two consecutive "Older" pages but is never skipped; the web app de-duplicates rows by id. A session whose latest run is newer moves to the top; the same de-duplication applies. | §2 fact on `started_at`; keyset over a moving value can only duplicate in the direction rows move. |
| P7 | Money crosses the API as a JSON number with at most 6 decimals (`numeric` → `Number`), or `null` when no priced row exists; every money field has a sibling `unpricedCalls` count. Tokens are integers (`bigint` → `Number`; a year's sum fits 2^53). | Arc §2 "an unknown price is `null`, never 0"; the sketch's cost cell (`core.js:37-41`). |
| P8 | **Publisher**: one in-process `LivePublisher` (`src/live/publisher.ts`) owned by `buildApp`; the ingest route calls `publish(projectId, runIds)` **after** the batch transaction commits (never inside it), with the distinct `run_id`s of the stored valid events. Each stream coalesces to at most one `runs` message per second (run ids merged; above 100 ids it sends `{ runIds: null }` = "refetch everything"). Nothing touches the database while a stream waits (design §API surface). | Design §Ingest "after commit the program publishes one 'runs changed' message per batch"; arc E21; `sse.none.txt` S1 (0 ms delivery, other project gets nothing). |
| P9 | **Stream**: `GET /api/projects/:id/live` checks the project and the cap **before** `reply.hijack()`; then writes `200` with `content-type: text/event-stream; charset=utf-8`, `cache-control: no-cache, no-transform`, `x-accel-buffering: no`, a `retry: 3000` line and `event: hello` `{ bootId, heartbeatMs }`. Event ids are `<bootId>-<seq>`. Every 25 s a `: ping` comment; at each heartbeat (logins on) the session is re-checked with one indexed read, and a gone or expired session ends the stream with `event: bye` `{ reason: 'signed-out' }`. `Last-Event-ID` is read and logged but **nothing is replayed** (design: "a client that reconnects re-fetches its page; no event replay"); the web app refetches its visible queries on every `hello`. A client disconnect (`req.raw` `close`) frees the slot. | `sse.none.txt` S1–S8; mutations: no `close` handler → slots leak and the cap fills (8 red); cap after hijack → 503 without `Retry-After`; `no-transform` dropped → Caddy compresses and buffers (event never arrives). |
| P10 | Cap 200 streams per instance (design); the 201st → 503 `LIVE_STREAMS_FULL` + `Retry-After: 10`. A `preClose` hook ends every stream with `bye` `{ reason: 'shutdown' }` so `SIGTERM`'s 30 s drain is not held open. | Design §API surface limits; `sse.no-preclose.txt` (close still open after 5 s). |
| P11 | **Ingest metrics** for the System page live in memory: a ring of the last 5 minutes of `/v1/events` requests (time, status, ack ms, accepted events) on the instance, plus counters since start; the System page labels them "this instance, last 5 min". The pool numbers come from `pg.Pool` (`totalCount`, `idleCount`, `waitingCount`). | Design §Operations System page list; no table for request metrics exists or is needed (design §Pre-mortem: no Prometheus). |
| P12 | **CSP** is set by `console/server` on the app shell and assets: `default-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'self'`, plus `x-content-type-options: nosniff`, `referrer-policy: strict-origin-when-cross-origin`. Caddy's `Content-Security-Policy` line is removed in 3.2 so there is one source (a second header would be enforced too, so leaving both identical is harmless but splits ownership). No inline script or style element is allowed: the theme is set by the entry module before mount, and every component that injects a `<style>` element is replaced (P14). | `csp.strict.txt`: 0 violations; design §Security T10 (CSP at the edge; the server now owns it for local installs without Caddy too). |
| P13 | **Static serving** (`src/web.ts`, 3.2): `@fastify/static` 11 with `root = STEWARD_CONSOLE_WEB_DIR`, `prefix: '/'`, `wildcard: false`, `index: false`; `setHeaders(reply, path)` sets `cache-control: public, max-age=31536000, immutable` under `/assets/` and `no-cache` otherwise; the not-found handler sends `index.html` (`no-cache`) for a `GET`/`HEAD` whose path is not under `/api`, `/v1`, `/otlp`, `/assets` and accepts HTML; everything else keeps today's 404 problem JSON. When the directory has no `index.html` the server logs once that the web UI is not built and serves the API only. | `csp.strict.txt` HTTP checks; `@fastify/static` 11 `setHeaders(reply, …)` (a `res.setHeader` call → 500). |
| P14 | Components that inject `<style>` elements are not used: the agent filter and role pickers are **native `<select>`** (shadcn-vue `native-select`, which is what sketch A draws, `blocks.js:65`, `admin.js:116`); the e2e CSP test (done-when 7) catches any later one. | `csp.caddy-today.reka-select.txt`: reka `Select` → 1 violation; native select → 0. |
| P15 | shadcn-vue is used **as a CLI only** (`npx shadcn-vue@2.9.0 add …` at authoring time): `components.json` is hand-written (style chosen in 3.2's first commit and recorded), the Google Fonts `@import` is never committed (a test greps the source CSS and the built CSS for `@import url(` and `http`), the 565-line `shadcn-vue/tailwind.css` the components need is **vendored** as `console/web/src/styles/shadcn-vue.css` with its version in `PROVENANCE.md` (so `shadcn-vue` and its CLI dependency tree are not dependencies of the app), and `src/lib/utils.ts` keeps `clsx` + `tailwind-merge` instead of the `cn` 0.5 package. | `webprobe/package.after-init.json`, `webprobe/src/style.css` history (§2); DESIGN.md: system fonts only, offline install. |
| P16 | `console/web/tsconfig.json` sets `exactOptionalPropertyTypes: false` (the server and SDK keep `true`), uses `paths` without `baseUrl`, and is checked with `vue-tsc --noEmit` (3.4.x on TypeScript 6.0.3). Reason recorded in the file: stock shadcn-vue components pass `undefined` to optional props and would need 61 local edits that every `shadcn-vue add --diff` upgrade would fight. | `web-vue-tsc.exactopt.txt` (61 errors) vs `web-vue-tsc.no-exactopt.txt` (0); TS5101. |
| P17 | Tables use **TanStack Table 9** (`useTable`, `tableFeatures`, `createExpandedRowModel`, `row.getAllCells()`); the span treegrid is TanStack's expanded row model over `subRows`, rendered as an APG treegrid (roles and keys in our component, not TanStack's). | `webprobe/src/App.vue` builds and renders with 9.3.1; v8 names absent. |
| P18 | **Tokens**: repo-root `DESIGN.md` = sheet A (renamed, prose kept); `npx @google/design.md@0.5.0 export --format css-tailwind DESIGN.md > console/web/src/styles/tokens.export.css` (committed, drift-checked); `console/web/scripts/theme.mjs` generates `console/web/src/styles/theme.css` from that export: `:root` = the light roles, `.dark` = the dark roles under the same names, and one mapping block from shadcn-vue's variables to the roles (`--background: var(--surface-default)`, `--primary: var(--accent-solid)`, `--ring: var(--border-focus)` …); a test re-runs the script and fails on any diff. | `design-a.css-tailwind.css` (flattened light/dark, no `.dark`); `ui-design-system` shadcn-vue mapping. |
| P19 | `/api` responses carry `cache-control: no-store`; every response carries `x-request-id` (Fastify's request id) and every problem body gains `requestId` (an RFC 9457 extension member). | The sketch's problem block and the content rule "what happened → how to fix it → request ID"; data must not sit in shared caches. |
| P20 | Disk budget on the System page: `used = 1 − free/total` of the filesystem holding `STEWARD_CONSOLE_BACKUP_DIR` (`statfs`, read on each request), or of `STEWARD_CONSOLE_DISK_BUDGET_GB` when set (then `used = (database size + dump bytes) / budget`); warning at ≥ 80 %. With backups off and no budget set, the tile reads "—" with the setting's name. | Design §Failure modes "warning at 80 % of a configured disk budget"; in Compose the backup volume and `pgdata` share the host's Docker disk, so its filesystem size is the natural default. |
| P21 | Image: multi-stage Dockerfile gains a `web` stage (`pnpm --filter @mainactordev/steward-console-web build`), whose `dist` lands at `/app/console/web/dist` (`STEWARD_CONSOLE_WEB_DIR` default in the image); the runtime still installs with `--ignore-scripts`. Published by GitHub Actions to GHCR with `docker/build-push-action` (`provenance: mode=max`, `sbom: true`) and `actions/attest-build-provenance` (`push-to-registry: true`); third-party actions pinned by commit SHA like the Postgres action. | Design §Security T12 ("pinned image tags, build provenance attestation"); arc E22. |
| P22 | A2 seeds through SQL (`bench/seed.sql`, the probe's generator against the real schema) because pushing 1.5 M spans through `/v1/events` at the per-key bucket would take hours; the ingest leg uses real events through the real route, as phase 1's `bench/ingest.ts` does. | §13. |

## 6. Configuration additions

| Variable | Default | Meaning | Stage |
|---|---|---|---|
| `STEWARD_CONSOLE_DISK_BUDGET_GB` | unset | optional budget (integer GB, 1–1,000,000) for database + dump bytes; unset = the backup volume's filesystem size (P20) | 3.1 |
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
| `GET /api/projects/:id/keys` | member | 1.3 → 3.1 | each key gains `health: { dropped, rejected, skewMs, skewSeenAt, sdkVersion }` |
| `GET /api/projects/:id/delete-preview` | member | 3.1 | row counts the delete would remove (the dialog shows them before confirming) |
| `GET /api/projects/:id/runs` | member | 3.1 | finished runs (+ the running group on page 1) |
| `GET /api/projects/:id/agents` | member | 3.1 | distinct agent ids for the filter |
| `GET /api/projects/:id/runs/:runId/trace` | member | 3.1 | the run's subtree |
| `GET /api/projects/:id/sessions` | member | 3.1 | |
| `GET /api/projects/:id/sessions/:sessionId` | member | 3.1 | `:sessionId` URL-encoded |
| `GET /api/projects/:id/errors` | member | 3.1 | last 24 h (D2) |
| `GET /api/projects/:id/usage` | member | 3.1 | `range` = `7d`, `30d` (default) or `90d` |
| `GET /api/projects/:id/live` | member | 3.1 | SSE (P8–P10) |
| `GET /api/system` | member | 3.1 | |
| `GET /`, `GET /setup`, `/login`, `/invite`, `/reset`, `/p/*`, `/admin/*` (page routes) and `GET /assets/*` | public (allow-list: "the app shell and its static assets", design §Accounts) | 3.2 | not `/api`; no data; outside the role guard because the guard covers `/api` only (`src/app.ts:99`) |

`test/roles-matrix.test.ts` keeps its hard-coded table (arc §5.9) and gains these rows; the test fails when the registered routes and the table differ, as today.

## 9. Stage 3.1 — read API, live view and the A2 bench (PR 3.1)

### 9.1 Objective
Every read the phase-3 screens need exists as a documented, role-checked, measured HTTP route; the live view pushes "runs changed" to open browsers; the A2 bench measures it all on a year of data.

### 9.2 Done when
1. `test/read-runs.test.ts`: on the shared fixture (§9.9), page 1 lists top-level runs newest first with derived status (`running` excluded, `abandoned` included), subtree numbers equal a fold computed independently from the fixture's events; walking "Older" to the end visits every top-level finished run exactly once (after de-duplication by id, none missing); walking back with "Newer" returns the same pages; `status`, `agent` and `q` filters each return only matching rows; a cursor reused with other filters → 400 `INVALID_CURSOR`; `limit` 101 → 400; the running group holds exactly the open runs received in the last 24 h.
2. `test/read-trace.test.ts`: the trace of a parent run holds its sub-runs' spans and its numbers equal the runs-list row's; the trace of a child run holds only its subtree; a workflow stage's trace holds only that stage; unpriced spans have `usage.costUsd: null`; an unknown run id → 404; open spans carry the run's derived status.
3. `test/read-sessions.test.ts`, `test/read-errors.test.ts`, `test/read-usage.test.ts`: totals equal fixture folds; `runsWithoutSession` equals the fixture count; the ABANDONED group counts runs that became abandoned in the window; usage `days` has exactly N UTC days incl. empty ones; a range where every call is unpriced has `costUsd: null` everywhere and `unpricedCalls` = calls.
4. `test/read-system.test.ts`: banners appear exactly for: last backup `failed` or the newest good dump older than 24 h, the last restore check `failed`, the last two retention runs `failed`, disk ≥ 80 %, backups off; `jobs[].nextAt` equals the schedule's next slot; per-key `dropped` sums `exporter_stats` instances; unknown events grouped by project, type and `v` over 30 days.
5. `test/live.test.ts` (real `listen` on port 0, real HTTP client): the P9/P10 behaviours of `sse-probe.mts` ported (headers, `hello`, project isolation, coalescing ≤ 1 message/s, cap 200 → 503 + `Retry-After`, disconnect frees a slot, heartbeat ends a revoked session's stream, `Last-Event-ID` not replayed, `app.close()` within 1 s with open streams); plus: a batch posted to `/v1/events` reaches an open stream within 1 s; a batch whose write fails (forced trigger, as in phase 1's 503 test) publishes nothing.
6. `test/allow-list.test.ts` and `test/roles-matrix.test.ts` (A3, A7) pass with the §8 rows; every new route without a session → 401; with logins off and `Host: evil.example` → 421 (the live route too).
7. `test/problem.test.ts`: every problem body carries `requestId` equal to the response's `x-request-id`; every `/api` response has `cache-control: no-store`.
8. `test/migrate-0004.test.ts`: 0004 applies on a database holding 0001–0003 with data, creates `usage_ts` and `usage_session`, and the pre-migration dump (phase 1) is taken first.
9. Bench: `node --import tsx bench/a2.ts --seed full` on the laptop meets §13's targets; numbers in the PR body; `bench/ingest.ts` re-run with 0004 in place still meets ack p99 ≤ 500 ms.
10. Deliberate-break round (§9.10) all red; `CI=true npx pnpm@10.34.10 check` and the console package's `check` green.

### 9.3 Files
- `migrations/0004_read_indexes.sql` (below).
- `src/read/sql.ts` (shared fragments: `RUN_STATUS` (P1), `TOP_LEVEL` (P3), cursor compare), `src/read/cursor.ts` (P5), `src/read/subtree.ts` (P2/P4 fold), `src/read/runs.ts`, `src/read/trace.ts`, `src/read/sessions.ts`, `src/read/errors.ts`, `src/read/usage.ts`, `src/read/system.ts`, `src/read/schemas.ts` (Zod response schemas, exported for the web client's types), `src/read/routes.ts`.
- `src/live/publisher.ts` (P8), `src/live/route.ts` (P9, P10); `src/ingest/route.ts` (publish after commit; metrics ring), `src/ingest/metrics.ts` (P11).
- `src/projects/projects.ts` (`lastEventAt`, `activeKeys`), `src/projects/keys.ts` (`health`), `src/projects/routes.ts` (`delete-preview`).
- `src/http/problem.ts` (`requestId`), `src/app.ts` (`x-request-id`, `no-store` on `/api`, publisher + metrics in `AppDeps`, `preClose`), `src/jobs/schedule.ts` (`nextSlot`), `src/config.ts` (`STEWARD_CONSOLE_DISK_BUDGET_GB`).
- `bench/a2.ts`, `bench/seed.sql`, `bench/README.md`; `package.json` script `bench:a2`.
- Tests: `test/read-{runs,trace,sessions,errors,usage,system}.test.ts`, `test/read-cursor.test.ts`, `test/subtree.test.ts`, `test/live.test.ts`, `test/problem.test.ts`, `test/migrate-0004.test.ts`, `test/helpers/read-fixture.ts`; `roles-matrix` and `allow-list` updated.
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
- `status`: comma list of `ok`, `error`, `aborted`, `abandoned` (the sketch's chips, `blocks.js:60`); `agent`: an agent id; `q`: 1–128 characters, case-insensitive substring of run id, session id or agent id (the sketch's search, `blocks.js:55`).
- `200 { runs: RunRow[], running: RunRow[] | null, next: string | null, prev: string | null }`. `running` (open, received in the last 24 h, top-level, newest first, at most 50, **not** narrowed by the filters, as the sketch draws it, `variant-a.js:62`) only when the request has no cursor; `null` otherwise. `runs` never holds a running run.

SQL (page; `$now` = request time; the filter fragments are added only when present):
```sql
SELECT s.span_id, s.trace_id, s.parent_span_id, s.name, <RUN_STATUS> AS status, s.error_code, s.agent_id, s.agent_version,
       s.session_id, s.started_at, s.ended_at, s.received_at, (s.attrs->>'hops')::int AS hops,
       (extract(epoch FROM s.started_at) * 1000000)::int8 AS t_us
FROM spans s
WHERE s.project_id = $1 AND s.kind = 'run'
  AND (s.parent_span_id IS NULL OR (SELECT w.kind FROM spans w WHERE w.project_id = s.project_id AND w.span_id = s.parent_span_id) = 'workflow')
  AND NOT (s.status = 'open' AND s.received_at >= $now - interval '24 hours')
  -- cursor, older:  AND (s.started_at < $t OR (s.started_at = $t AND s.span_id > $id))
  -- cursor, newer:  AND (s.started_at > $t OR (s.started_at = $t AND s.span_id < $id))  ORDER BY started_at ASC, span_id DESC, then reversed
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
For the running group only, `current` = the newest started span of the subtree (one more query over the same traces, `ORDER BY started_at DESC LIMIT 1` per run, at most 50 runs). `next` = an `older` cursor from the last returned row when `limit + 1` rows came back; `prev` = a `newer` cursor from the first row when the request had a cursor (for a `newer` request: when another newer row exists). Probe timings: page p50 0.43 ms (heavy), details 2.19 + 0.78 ms (`read-queries.with-0004.md`).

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
Steps: run span by PK (`kind = 'run'`; else 404) → every span of its trace by `spans_trace`, `ORDER BY started_at, span_id LIMIT 5001` → the subtree of `runId` in TypeScript (P2) → usage of the subtree's model spans by PK. `run` = the RunRow of `runId` with subtree numbers. More than 5,000 spans in the subtree → the first 5,000 by start time and `truncated: true` (the screen says so). Probe: 0.11 + 0.56 + 0.36 ms for a 100-span trace.

`GET /api/projects/:id/sessions?cursor=&limit=` → `200 { sessions: SessionRow[], runsWithoutSession: number | null, next, prev }`:
```ts
interface SessionRow { sessionId: string; runs: number; firstStartedAt: string; lastStartedAt: string; agents: string[];
  errors: number; tokens: number; costUsd: number | null; unpricedCalls: number }
```
`runs` and `errors` count run spans (any run, incl. sub-runs) with that `session_id`; `tokens`, `costUsd`, `unpricedCalls` sum `usage` rows with that `session_id` (each model call belongs to exactly one session, so nothing is counted twice; a sub-run with its own session is its own session, as the fixtures show). `runsWithoutSession` (page 1 only): run spans with no session. SQL: the probe's `R4a` with the keyset condition on `max(started_at), session_id` applied in `HAVING`, then `R4b` over the page's session ids (`usage_session`) and `R4c` (8.28, 1.08, 0.49 ms).

`GET /api/projects/:id/sessions/:sessionId` → `200 { session: SessionRow, runs: RunRow[], truncated: boolean }`: every run span with that session, oldest first (the drawer's order, `variant-a.js:126` via `sessionRuns().reverse()`), at most 500, own numbers per run (no subtree, since a session can hold a parent and its child). Unknown session → 404.

`GET /api/projects/:id/errors` → `200 { from: string, to: string, groups: ErrorGroup[], truncated: boolean }`:
```ts
interface ErrorGroup { kind: string; name: string; errorCode: string; count: number; runs: number;
  firstSeen: string; lastSeen: string; sampleRunId: string; sampleSpanId: string | null; derived: boolean }
```
Window: `received_at` in the last 24 h (D2; two-clock rule). Failed = `status IN ('error', 'denied')`. `name` = the tool for tool spans, the served (else requested) model for model spans, the span name otherwise. Sorted by count, then newest; at most 100 groups (`truncated`). The derived `ABANDONED` group (`kind: 'run'`, `derived: true`, `sampleSpanId: null`) counts runs still open whose `received_at` is 24–48 h old, i.e. that became abandoned inside the window. SQL: the probe's `R5a` and `R5b` (0.28 and 0.23 ms).

`GET /api/projects/:id/usage?range=30d` → `200`:
```ts
{ range: '7d' | '30d' | '90d'; from: string; to: string;          // N whole UTC days ending today (today included)
  totals: UsageSums; previous: { calls: number; tokens: number; costUsd: number | null; unpricedCalls: number };  // the N days before
  days: { day: string /* YYYY-MM-DD */; byModel: { model: string; calls: number; tokens: number; costUsd: number | null; unpricedCalls: number }[] }[];  // N entries, empty days included
  byModel: (UsageSums & { model: string; provider: string | null })[]; byAgent: (UsageSums & { agentId: string | null })[] }
interface UsageSums { calls: number; inputTokens: number; cacheReadTokens: number; cacheWriteTokens: number; outputTokens: number;
  tokens: number; costUsd: number | null; unpricedCalls: number; unpricedTokens: number }
```
One scan grouped by UTC day × model × provider × agent over `usage_ts` (probe `R6a`: 6.36 ms for 30 d, 33.15 ms for 90 d on the heavy project), folded in TypeScript; one more scan for `previous` (`R6b`). Window and grouping by `ts` (the app's time, what every screen shows), UTC.

`GET /api/system` → `200`:
```ts
{ checkedAt: string;
  banners: { level: 'danger' | 'warning'; code: 'BACKUP_FAILED' | 'BACKUP_STALE' | 'RESTORE_CHECK_FAILED' | 'RETENTION_MISSED' | 'DISK_HIGH' | 'BACKUPS_OFF'; detail: Record<string, unknown> }[];
  ingest: { windowSeconds: 300; eventsPerMin: number; requests: number; errorRate: number | null; p95AckMs: number | null; since: string };   // P11
  pool: { used: number; idle: number; waiting: number; max: number };
  live: { open: number; max: number };
  storage: { dbBytes: number; backupFreeBytes: number | null; budgetBytes: number | null; usedPct: number | null; budgetSource: 'filesystem' | 'setting' | null };  // P20
  jobs: { job: 'backup' | 'restore_check' | 'retention'; schedule: string; enabled: boolean; last: { startedAt: string; endedAt: string | null; result: string; durationMs: number | null; details: Record<string, unknown> } | null; lastOkAt: string | null; nextAt: string | null }[];
  keys: { projectId: string; keyId: string; label: string; lastUsedAt: string | null; dropped: number; rejected: number; skewMs: number | null; skewSeenAt: string | null; sdkVersion: string | null }[];   // active keys only, as drawn
  unknownEvents: { projectId: string; type: string | null; v: number | null; count: number; lastAt: string }[] }
```
`details` of job runs pass through as stored (they hold no secrets: arc E25 scrubs passwords before storing). `rejected` = `rejected_total` (the Console's count of distinct rejected items, arc E34); `dropped` = the sum of `exporter_stats` instances' `dropped`; `sdkVersion` from the newest instance. No long-poll counter until phase 6 (S2: later items hidden).

Additive fields: `GET /api/projects` → each `{ …, lastEventAt, activeKeys }` (probe `R8`, 0.20 ms for 10 projects); `GET /api/projects/:id/keys` → each `{ …, health }`; `GET /api/projects/:id/delete-preview` → `200 { rows: Record<string, number>, keys: { id: string; label: string }[] }` from the existing `projectRowCounts` (probe `R9`, 10.40 ms on the heavy project).

### 9.6 Live view protocol (for the web app and `docs/console.md`)
```
GET /api/projects/<id>/live            (cookie; Accept: text/event-stream)
← 200 text/event-stream; cache-control: no-cache, no-transform
retry: 3000

id: 9cd7fe13-1
event: hello
data: {"bootId":"9cd7fe13","heartbeatMs":25000}

: ping                                  (every 25 s)

id: 9cd7fe13-2
event: runs
data: {"runIds":["4f1c…","a9e0…"]}       (≤ 1 per second per stream; {"runIds":null} = refetch everything)

event: bye
data: {"reason":"shutdown" | "signed-out"}
```
Refusals before the stream starts are problem JSON: 401, 404, 421, 503 `LIVE_STREAMS_FULL`. The browser's `EventSource` reconnects by itself after a network drop (`retry`); after a refusal or `bye` it does not, and the web app reconnects with its own backoff (2, 4, 8 … 60 s, the sketch's "Reconnecting in 8 s", `blocks.js:114`).

### 9.7 Edge cases
A run whose end arrives between two page loads shows on two "Older" pages (P6; de-duplicated). A child run arriving before its parent's tool span is hidden until the parent span arrives (P2). A project with only workflow traces lists their stages. A session id holding `/` or `%` works URL-encoded. A run older than its project's span retention → trace 404 with the retention text; its usage still counts on the Usage page (usage kept forever). Clock-skewed app (`ts` hours off): lists sort by `started_at` (app time) as every screen shows app time; "abandoned" and the error window use `received_at`. A batch of 1,000 events touching 400 runs → one `runs` message with `runIds: null`. Logins switched off while streams are open: streams keep running (no session to re-check). Postgres down → reads answer 503 `DB_UNAVAILABLE`; open streams keep their heartbeat (it needs no database), a database error at the session re-check keeps the stream and retries at the next heartbeat, and only a session that is gone or expired ends it.

### 9.8 Tests
As in done-when; the cursor walk runs against the fixture with page size 7 so it crosses many pages; `test/subtree.test.ts` covers parent → children → grandchildren, a workflow with two stages and a resumed second workflow span, and a child whose parent span is missing.

### 9.9 The shared read fixture
`test/helpers/read-fixture.ts` posts **real events** through `/v1/events` (`runLoop` + `MockProvider` scenarios reused from `contracts/events/v1/` and `test/telemetry-*.test.ts` setups, re-stamped onto a fixed clock), so the reads are tested against rows the real writer made: 30 top-level runs over 40 days (2 open and recent, 2 open and 3 days old), one parent with two spawned children, one workflow with two stages and a resume, sessions of 1–4 runs plus 5 runs without one, one unpriced model, tool errors and a denial, two agents. Expected values are folded from the posted events by a function in the test helper, independent of `src/read/`.

### 9.10 Deliberate-break round
From the probes: the top-level rule as `EXISTS` (A2 runs-page target red on the full seed; no unit test, because a small test database is seq-scanned by the planner whatever the SQL); per-row usage by model-span PK instead of `run_id` (no correctness change; documented as performance-only, guarded by A2); millisecond cursor (`read-cursor.test.ts`: a fixture row at `.123000` after a `.123456` cursor row is skipped → red); no `close` handler (slot leak test red); cap checked after hijack (503 without `Retry-After` → red); `preClose` hook removed (`app.close()` > 1 s → red); `no-transform` dropped (header assertion red; Caddy leg in 3.4's smoke red).
Plus: running runs left in `runs` (red); abandoned computed from `started_at` instead of `received_at` (skewed-clock fixture red); subtree numbers replaced by own numbers (parent-row test red); children listed as rows (top-level test red); `running` group filtered by `agent` (sketch-parity test red); unpriced summed as 0 (`costUsd: 0` instead of `null` → red); cursor filter hash ignored (`INVALID_CURSOR` test red); publish before commit (failed-batch test sees an event → red); publish to every project (isolation test red); no coalescing (>1 message/s test red); no session re-check at heartbeat (revoked-session test red); `requestId` missing from problems (red); `no-store` missing (red); usage window by `received_at` (skewed fixture red); `days` without empty days (count test red); ABANDONED group from the whole history (window test red); `delete-preview` as admin-only (A7 red); a new route without `config.role` (boot red, existing guard).

### 9.11 Validation
`STEWARD_TEST_PG=… pnpm --filter @mainactordev/steward-console-server check` on Node 24.24.0; `CI=true npx pnpm@10.34.10 check` (root, Node 24.12.0); `bench:a2 --seed full` and `bench:ingest` on a local PostgreSQL 17.12 (embedded binaries as in phase 1 when Docker is down).
