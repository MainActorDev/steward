# Console phase 3 — premise probes (2026-12-18)

Evidence for `plans/20261216T045901Z-butler-console-v1-phase-3-plan.md`. Every probe here is **a model of the seam, not
the seam**: the stage that builds the real code re-tests it. Paths: `$REPO` = the repository root, `$SCRATCH` = the
scratch directory the probes ran in (pruned after a day), `$PLAYWRIGHT_CACHE` = Playwright's browser cache.
Machine: Apple silicon laptop, Node 24.24.0 (and 24.12.0 where named), PostgreSQL 17.12 from
`@embedded-postgres/darwin-arm64@17.12.0-beta.19` (no Docker), Caddy 2.11.9 (official release tarball, sha256
`d075afc6…0c1c13`), Chromium headless shell 1248 from the Playwright cache. Base: `origin/main` @ `25f55c9` (schema
0001–0003); toolchain facts re-read on `b7d555c` (TypeScript 6.0.3, Vitest 5.1.2, vue-tsc 3.4.x).

## Files

| File | What it is | Output |
|---|---|---|
| `seed.sql` | One year at the owner's volume into the real 0001–0003 schema: 10 projects × 3,650 top-level runs, p00 heavy (326,820 spans), spawned child runs, workflow stages, sessions, running and abandoned runs, errors, one unpriced model of four | counts at the end of the file's run: 1,539,880 spans, 524,613 usage rows, 768 MB |
| `read-queries-probe.mts` | `EXPLAIN (ANALYZE, BUFFERS)` + 40 warm timings of every planned read query | `out/read-queries.baseline.md` (+ `.plans.md`), `out/read-queries.with-0004.md` (+ `.plans.md`) |
| `index-0004-candidates.sql` | the two indexes the plan's migration 0004 adds (`usage_ts`, `usage_session`) | applied between the two runs above |
| `cursor-precision-probe.sql` | does ingest store whole milliseconds; does a millisecond cursor skip a microsecond row | `out/cursor-precision.txt` |
| `sse-probe.mts` | the live view on the locked Fastify 5.12.9: hijacked stream, publisher, 200 cap, heartbeat session re-check, Last-Event-ID, shutdown, and Caddy 2.11.9 with `encode zstd gzip` in front | `out/sse.none.txt` + one file per mutation |
| `webprobe/` | a Vite 8.4.3 + Vue 3.5.47 + Tailwind 4.3.5 + shadcn-vue 2.9.0 (CLI) + reka-ui 2.12.0 + TanStack Table 9.3.1 + vue-router 5.7.5 + TanStack Query 5.108.8 app holding every overlay sketch A uses; `csp-probe.mjs` serves its build through `@fastify/static` 11.0.0 and opens each overlay in Chromium under a CSP, with axe-core 4.14.1 | `out/web-*.txt`, `out/csp.*.txt` |
| `out/npm-view.json` | `npm view` of every candidate package (version, licence, engines, peers, modified), 2026-12-18 | — |
| `out/design-a.*` | `@google/design.md@0.5.0` `lint` and `export --format css-tailwind` of the picked sheet (`sketches/console/design-a.DESIGN.md`) | — |

## Results (numbers copied from the output files)

### Read queries (PostgreSQL 17.12, laptop; p50 / p95 ms over 40 warm runs; "before" from `read-queries.baseline.md`, "after" from `read-queries.with-0004.md`)

| Query | Before | After | Change that made the difference |
|---|---|---|---|
| R1 runs page 1, heavy project, "top-level" rule as `EXISTS` | 96.80 / 103.62 (plan: parallel seq scan of `spans`) | R1v 0.43 / 0.50 | the rule as a scalar sub-select per row |
| R1 runs page 1, typical project | 0.46 / 0.51 | R1v 0.41 / 0.51 | same |
| R1 runs status = abandoned / error / agent filter / no-match text search (heavy) | — | 0.85 / 0.94; 0.63 / 0.68; 0.52 / 0.60; 2.15 / 2.23 | — |
| R1x agents for the filter (heavy / typical) | — | 0.81 / 1.27; 0.98 / 1.02 | — |
| R1 runs deep page (after 2,000 runs, heavy) | 0.92 / 0.98 | 0.91 / 0.94 | keyset cursor |
| R2 running now (heavy) | — | 0.25 / 0.30 | `spans_received` |
| R1b every span of 50 traces (4,080 rows) vs R1b' grouped per run in SQL | 10.24 / 12.08 | 2.19 / 2.26 | group in SQL |
| R1c page usage by model-span PK vs R1c' by `run_id` | 10.47 / 11.02 | 0.78 / 0.84 | `usage_run` |
| R3a–c trace: run lookup + 100-span trace + usage by PK | — | 0.11 + 0.56 + 0.37 | — |
| R4a sessions page 1 (heavy / typical) | 7.89 / 8.29; 9.82 / 10.88 | 8.28 / 9.20; 9.27 / 9.52 | aggregate over the project's run spans |
| R4b usage of 50 sessions (heavy / typical) | 8.97 / 10.19; 5.60 / 6.03 | 1.09 / 1.13; 0.79 / 0.83 | new `usage (project_id, session_id)` |
| R4c runs without a session (heavy) | — | 0.50 / 0.53 | — |
| R6a usage 30 d by day × model × agent (heavy) | 25.42 / 35.92 | 6.55 / 20.41 | new `usage (project_id, ts)` |
| R6a usage 90 d (heavy) | 49.95 / 51.51 | 32.98 / 34.92 | same |
| R6b previous-period KPIs 30 d / 90 d (heavy) | 12.47 / 13.17; 13.87 / 16.58 | 1.68 / 2.06; 4.71 / 5.05 | same |
| R5a errors 24 h / 30 d, R5b abandoned in the window (heavy) | — | 0.28 / 0.30; 5.95 / 6.90; 0.23 / 0.41 | `spans_received` |
| R7a–d System: per-key health, unknown events 30 d, `pg_database_size`, jobs | ≤ 0.75 p95 each | ≤ 0.64 p95 each | — |
| R8 projects with last event + active keys | — | 0.20 / 0.21 | backward index-only scan of `spans_received` |
| R9 delete preview counts (heavy) | 10.48 / 11.26 | 10.35 / 11.84 | — |

Highest p95 of any planned read after 0004: 34.92 ms (R6a 90 d, heavy).

Without the two indexes, the usage reads scan the project's whole `usage` history through `usage_received`; `usage` is
kept forever, so that cost grows every year, while the indexed form grows with the range only.

### Cursor precision (`out/cursor-precision.txt`)
200,000 random **integer** millisecond timestamps through the ingest formula `to_timestamp(ms / 1000.0)`: 0 stored
values off a whole millisecond. The schema also accepts a fractional `ms` (`ingest/schema.ts:25`), and then
`started_at = ts − ms` is stored with sub-millisecond digits (`review-replays/out/review-sql-probe.txt` §2: `.110654`), so
stored values are not always whole milliseconds. A row at `…00.123000` next to the cursor row `…00.123456`: the millisecond (JavaScript `Date`)
cursor returns `c` and **skips `b`**; the microsecond cursor returns `b,c`. Today's data is whole milliseconds; OTLP
spans (phase 9) carry nanoseconds, so the cursor carries microseconds.

### Live view (`out/sse.*.txt`, Fastify 5.12.9, Node 24.24.0)
`none`: all 15 checks pass — `text/event-stream` with `Cache-Control: no-cache, no-transform`, `hello` first with id
`<bootId>-1`; a publish reaches only its project's streams (0 ms); heartbeats arrive; no session → 401 and nothing
counted; 200 open streams, the 201st → 503 `LIVE_STREAMS_FULL` + `Retry-After: 10`; a leaver frees its slot; all leave
→ 0 open; a revoked session ends its stream at the next heartbeat with `bye` `signed-out`; a reconnect with
`Last-Event-ID` gets `hello` echoing it and nothing replayed; **through Caddy 2.11.9 with `encode zstd gzip` the event
arrives in 1 ms, uncompressed**; `app.close()` with 5 open streams finishes in milliseconds and each gets `bye`
`shutdown`.

| Mutation | Red checks |
|---|---|
| `no-close-listener` (no `close` handler) | 8 failed: slots never freed, the cap fills and stays full, later streams 503 |
| `cap-after-hijack` (cap checked after `reply.hijack()`) | the 201st gets a bare 503 without `Retry-After` or problem JSON |
| `no-preclose` (no `preClose` hook ending streams) | `app.close()` still open after 5 s (the SIGTERM drain would wait 30 s) |
| `no-flush-headers` | **all pass**: `writeHead` + the first write already flush; not load-bearing |
| `no-no-transform` (`Cache-Control: no-cache` only) | **Caddy compresses the stream with zstd and the event never arrives within 3 s** |

### Web stack (`out/web-*.txt`, `out/csp.*.txt`)
- `shadcn-vue@2.9.0 init -d` (Tailwind v4 detected) wrote `@import url('https://fonts.googleapis.com/…Geist…')`
  into the CSS (again on every later `add`), `@import "shadcn-vue/tailwind.css"` (565 lines of custom variants and
  keyframes the components need), style `reka-nova`, and `src/lib/utils.ts` re-exporting `cn` from the `cn` package
  (0.5.2); it added `shadcn-vue` and `cn` to `dependencies`; `add sonner` added `vue-sonner` (`webprobe/package.*.json`).
- Under the repo's `exactOptionalPropertyTypes: true`, `vue-tsc` 3.4.2 on TypeScript 6.0.3 reports 61 errors in the
  stock copied components (59 TS2379, 2 TS2769) plus one in the probe's own App.vue, 0 with that flag off (`web-vue-tsc.exactopt.txt`, `web-vue-tsc.no-exactopt.txt`).
  TypeScript 6 refuses `baseUrl` (TS5101); `paths` alone works.
- TanStack Table **9.3.1** (stable since 2026-08-04) has the v9 API: `useTable({ features, columns, data })`,
  `tableFeatures({ rowExpandingFeature, expandedRowModel: createExpandedRowModel() })`,
  `ColumnDef<typeof features, TData>`, `row.getAllCells()`; the v8 names (`useVueTable`, `getCoreRowModel`) do not exist.
- Final probe app: `vue-tsc --noEmit` exit 0; `vite build` exit 0 on Node 24.24.0 and 24.12.0 (JS 404.93 kB, 128.80 kB
  gzip). vue-router 5.7.5 routes and TanStack Query render with vue-demi's install script not run (pnpm ignores it).
- `@fastify/static` 11.0.0 calls `setHeaders(reply, path, stat)` (a v10-style `res.setHeader` answered 500). SPA
  fallback, immutable hashed assets, `no-cache` HTML, 404 for a missing asset and problem JSON for unknown `/api`: pass.
- CSP: reka-ui 2.12.0's `Select` injects one `<style>` element (`SelectViewport`), blocked by `default-src 'self'`
  (`csp.caddy-today.reka-select.txt`: 1 violation). With a native `<select>` (shadcn-vue `native-select`, which sketch
  A draws) and the web font removed, **`default-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none';
  form-action 'self'` gives 0 violations** while Dialog, DropdownMenu, Popover + Command, Tooltip, Sheet, the select,
  vue-sonner and the off-canvas Sidebar open (`csp.strict.txt`); axe-core 4.14.1 with tags
  `wcag2a, wcag2aa, wcag21a, wcag21aa, wcag22aa`: 0 serious/critical on that page.
- `@google/design.md@0.5.0`: `lint` exit 0 on sheet A; `export --format css-tailwind` gives one `@theme` block with
  `--color-light-*` / `--color-dark-*` (no `.dark` selector), fonts and type sizes. Its npm metadata has no licence
  field; the source repository's `LICENSE` is Apache-2.0.

## Limits
Laptop, not the 6-vCPU server; synthetic seed shaped like the design's measured runs; one Chromium build; the Caddy
check ran on macOS with `auto_https off`; Storybook was **not** installed (peer ranges only, `npm-view.json`).

## Re-run
`seed.sql` and `index-0004-candidates.sql` with `psql`; the `.mts` probes with `node --import tsx` from a checkout
(`REPO_PKG=$REPO/console/server/package.json`); `webprobe/` with `pnpm install --ignore-workspace` then
`node csp-probe.mjs strict` (`CHROME_PATH` for a cached browser). `MANIFEST.sha256` lists every file.

## r3 probes (after the independent r2 review; `review-replays/` holds the reviewer's own replays)

| File | What it checks | Output |
|---|---|---|
| `r3-read-queries-probe.mts` | H1 top-level rule "child only when the stored parent span is a run or tool span" (timings, EXPLAIN, and six inserted cases rolled back); L1 bounded keyset; M2 trace read scoped to the run's subtree in a trace shared by 362 runs; M1 errors queries | `out/r3-read-queries.md` (+ `.plans.md`) |
| `r3-errors-fold-probe.mts` | M1 rule on the SDK's contract fixtures: each failure once, at the span that failed | `out/r3-errors-fold.md` |
| `sse-probe.mts` (patched: `$SCRATCH` from the environment, L8; stream sends `no-store, no-transform`, L2; `OUT_PREFIX`) | the 15 checks again with `no-store` | `out/r3-sse.none.txt`, `out/r3-sse.no-no-transform.txt` |
| `webprobe/live-browser-probe.mjs` | M5: 7 tabs of one Chromium profile against Fastify (HTTP/1.1) and Caddy `tls internal` (HTTP/2); EventSource vs a fetch-read stream; one shared stream per browser (Web Locks + BroadcastChannel) | `out/r3-live-browser.txt` |
| `webprobe/sidebar-probe.mjs` + edited `webprobe/src/components/ui/sidebar/*` + `src/App.vue` | M6: the Sidebar copy trimmed to sketch A; decision 3: the trace tree without a table library (APG treegrid of `div`s, as the sketch) | `out/r3-sidebar.txt`, `out/r3-web-vue-tsc.txt`, `out/r3-web-build.txt`, `out/r3-csp.strict.txt` |

Results (copied from the outputs):
- H1: the r3 rule lists a run whose parent is the app's own span or a lost tool span (r2 rule: 0 for both), still hides children of a stored tool or run span, lists workflow stages, and folds the lost-parent run into its parent once that span arrives (7/7 PASS). Runs page 1 with the r3 rule: heavy p50 0.51 / p95 0.89 ms, typical 0.40 / 0.47 ms, same `spans_runs` + `spans_pkey` plan; running now 0.19 / 0.25 ms.
- L1: "Older" after 2,000 runs: OR-form keyset 0.99 / 1.36 ms with 2,443 rows removed by the filter; bounded keyset (`started_at <= $t` added) 0.51 / 0.57 ms, 17 rows removed, `started_at` in the Index Cond; "Newer" bounded 0.47 / 0.53 ms (backward index scan).
- M2: in one trace of 25,250 spans / 362 runs the r2 read returned **0** of the newest run's 34 spans; the r3 read (run spans of the trace → subtree run ids → those runs' spans) returned all 34; step 1 p50 4.84 / p95 6.56 ms, step 3 5.41 / 8.91 ms (both through `spans_trace`; spans has no `run_id` index and needs none at this size).
- M1: fixtures `errors.jsonl` r2 5 rows → r3 3 (no run duplicate, no ABORTED); `denied.jsonl` r2 3 → r3 2; others 0. Seed (heavy, 30 d): grouped failed model/tool spans p50 11.99 / p95 33.62 ms; failed runs 24 h 0.20 / 0.27 ms; the subtree check reads the failed runs' traces in 0.77 ms.
- L2: `Cache-Control: no-store, no-transform` through Caddy `encode zstd gzip`: 15/15 PASS, event in 1 ms uncompressed; `no-store` alone: zstd, event never arrives (2 FAILED) — `no-transform` stays load-bearing.
- M5 (Chromium 156, Fastify 5.12.9): HTTP/1.1 with one EventSource per tab → with 6 streams open, tab 6's API call and tab 7's **page load** both time out (5 s); one shared stream per browser → 1 server stream, tab 7 loads and its API answers, all 7 tabs get the event, and closing the leader tab hands the stream to another tab; HTTP/2 through Caddy with one EventSource per tab → 7 streams, no hang (`h2`); an EventSource whose 200 stream the server ends reconnects by itself (5 connections in 4.5 s at `retry: 1000`); on 401 / 503 an EventSource exposes only `readyState 2` (no status, no headers) while a fetch-read stream sees 401, and 503 with `Retry-After: 10`.
- M6: stock copy 256 px / drawer below 768 px / Ctrl+B / `sidebar_state` cookie. Edited copy: docked 232 px at 1024 px, drawer below 1024 px; the drawer was **384 px** until the copy also overrode the Sheet's `data-[side=left]:w-3/4 sm:max-w-sm` (then 232 px); Ctrl+B and Cmd+B change nothing; no cookie; Esc closes the drawer; 0 CSP violations. Tree without a table library: expand/collapse and `aria-expanded` follow; axe on the probe page 0 serious/critical **after** the tree became `div role=treegrid/row/gridcell` (a `role` on shadcn-vue's `Table` lands on its wrapper `div`: `aria-required-children` + `aria-conditional-attr`).
- Build without TanStack Table: `vue-tsc` exit 0; JS 376.11 kB / 120.74 kB gzip (r2: 404.93 / 128.80 kB).
- Replaying P16 needs the shadcn-vue copies, which are not archived: re-run `npx shadcn-vue@2.9.0 add button dialog dropdown-menu popover command tooltip sheet native-select sidebar table sonner tabs input textarea` in `webprobe/` first (L8).

## r4 probe (after the r3 diff check, finding N1)

| File | What it checks | Output |
|---|---|---|
| `webprobe/live-all-projects-probe.mjs` | one browser-wide stream for all projects: `GET /api/live`, one Web Lock + `BroadcastChannel` named `steward-live`, events carry the project id, server-side filter to readable projects, coalescing across projects | `out/r4-live-all-projects.txt` |
| reviewer's `review-replays/r3/live-review-probe.mjs`, run again unchanged (contrast) | the r3 per-project lock | `out/r4-live-review.replay.txt` |

Results (Chromium 156, Fastify 5.12.9, plain HTTP/1.1): T10 7 tabs on 7 projects → **1** server stream, 1 leader, tab 6's API call answers, tab 7 loads in 9 ms, and each tab gets only its own project's events (`0,0,0,1,0,0,1` after publishing p3 and p6); T11 closing the leader hands the stream to another tab (still 1 stream, events arrive); T12 a session limited to p0,p1 never receives p2; T13 50 publishes for 3 projects in ~0.8 s → 2 messages carrying all 3. Contrast (per-project lock, r3 as written): 6 streams, tab 6's API call and tab 7's page load time out (5,006 ms) — the reviewer's T6 reproduced.

N5 (same day): the probe app with `vue-router` **4.6.5** instead of 5.7.5 (`webprobe/package.json`): `vue-tsc` exit 0 (`out/r4-web-vue-tsc.txt`), `vite build` JS 377.23 kB / 120.91 kB gzip (`out/r4-web-build.txt`), and under the strict CSP the route + TanStack Query render, 0 violations, 0 console errors, axe 0 serious/critical (`out/r4-csp.strict.txt`; `csp-probe.mjs` now prints the installed router version instead of a fixed "vue-router 5" label).
