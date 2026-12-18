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
200,000 random millisecond timestamps through the ingest formula `to_timestamp(ms / 1000.0)`: 0 stored values off a
whole millisecond. A row at `…00.123000` next to the cursor row `…00.123456`: the millisecond (JavaScript `Date`)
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
