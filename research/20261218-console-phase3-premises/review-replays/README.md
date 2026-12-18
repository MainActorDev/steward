# Phase 3 plan r2 — independent review replays (2026-12-18)

Replays of the plan's key probes by the r2 reviewer, run apart from the author's runs: a fresh PostgreSQL cluster, a
fresh seed, a copy of the web probe. Review: `reviews/20261216T045901Z-butler-console-v1-phase-3-plan-review.md`
("r2 review"). Paths: `$REPO` = the repository root, `$SCRATCH` = the reviewer's scratch directory (pruned after a
day). Machine: Apple-silicon laptop (same class as the author's), Node 24.24.0 (official tarball) and 24.12.0,
PostgreSQL 17.12 from `@embedded-postgres/darwin-arm64@17.12.0-beta.19` (tarball sha256 `5a435d53…62f2b2ed`), default
`shared_buffers` (128 MB), Caddy 2.11.9, Chromium headless shell 1248.

## What was run

| Step | Command (from `$SCRATCH`) | Output |
|---|---|---|
| cluster | `initdb -U postgres --auth=trust`; `pg_ctl -o "-p 55442 -k $SCRATCH/sock -c listen_addresses=127.0.0.1" start`; migrations `0001`–`0003` from `$REPO/console/server/migrations` with `psql -v ON_ERROR_STOP=1` | — |
| seed | `psql -f ../seed.sql` (the archived generator, unchanged) | `out/seed.txt` |
| read queries, before 0004 | `REPO_PKG=$REPO/console/server/package.json node --import tsx ../read-queries-probe.mts <url> baseline out` | `out/read-queries.baseline.md` |
| 0004 | `psql -f ../index-0004-candidates.sql` (both indexes + `ANALYZE usage`: 1.7 s wall on the full seed) | — |
| read queries, with 0004 | same probe, label `with-0004` | `out/read-queries.with-0004.md` |
| cursor | `psql -f ../cursor-precision-probe.sql` | `out/cursor-precision.txt` |
| the plan's own SQL + edge cases | `psql -f review-sql-probe.sql` (new: µs cursor round trip over 1 M values, fractional `ms`, a run whose parent span never arrives, EXPLAIN of §9.5's runs SQL in all directions, a shared trace) | `out/review-sql-probe.txt` |
| SSE | `SCRATCH=$SCRATCH CADDY_BIN=<caddy 2.11.9> REPO_PKG=… node --import tsx ../sse-probe.mts <mutation>` for `none` and the five mutations, with the one-line fix in `sse-probe.runnable.patch` (the archived file writes to the literal path `'$SCRATCH/Caddyfile'` and cannot run as archived) | `out/sse.*.txt` |
| web probe | a copy of the author's `$SCRATCH/webprobe` (its `src/components/ui/*` shadcn-vue copies are not in the archive); `vue-tsc --noEmit` with and without `exactOptionalPropertyTypes`; `vite build` on 24.12.0 and 24.24.0; `node csp-probe.mjs strict | caddy-today`; the same with reka `Select` swapped in; the same with 25 static `style=""` spans added (does Vue stringify them into `innerHTML`?) | `out/web-vue-tsc.*`, `out/csp.*.txt` |
| npm | `npm view <pkg>@<ver> version license engines peerDependencies peerDependenciesMeta` for the packages missing from `../out/npm-view.json` | `out/npm-view.review.txt` |
| actions | `gh api repos/<owner>/<action>/git/ref/tags/<tag>` (annotated tags dereferenced) and `…/releases/latest` for the six §12.2 pins | in the review |

## Results vs the plan

| Plan claim | Plan number | Replay | Verdict |
|---|---|---|---|
| seed counts | 1,539,880 spans; 524,613 usage; p00 326,820; 768 MB | identical (seed is `setseed`-deterministic) | match |
| R1 runs page, `EXISTS` rule (heavy) | p50 96.80, parallel seq scan of `spans w` | p50 56.16 / p95 76.74 (baseline), 62.19 / 116.07 (with 0004); same parallel seq scan | match in kind (100× worse than the scalar form); absolute ms vary |
| R1v scalar rule (heavy) | 0.43 / 0.50 | 0.43 / 0.47 and 0.43 / 0.46 | match |
| R1b' / R1c' page details | 2.19 / 0.78 | 2.22 / 0.77, 2.19 / 0.79 | match |
| R4b sessions usage with `usage_session` | 8.97 → 1.09 | 9.09 → 1.10 | match |
| R6a usage 30 d / 90 d with `usage_ts` | 6.55 / 32.98 p50 | 5.32 / 32.90 | match |
| highest p95 after 0004 | 34.92 (R6a 90 d) | 37.01 (R6a 90 d) | match within noise |
| 0004 build time | not measured | 1.7 s wall for both indexes + `ANALYZE` on the full seed | new number |
| cursor: whole ms stored; ms cursor skips `b` | 0 / 200,000; `c` vs `b,c` | identical | match |
| µs cursor formula exact | — | 0 mismatches over 1,000,000 random µs timestamps 1970–2200 | match |
| ingest stores whole ms | "0 of 200,000 off" | true only for integer `ms`; `schema.ts:25` accepts a fractional `ms` and the real formula then stores `.110654` | wording finding (L7) |
| §9.5 runs SQL as written | 0.43 ms page 1 | page 1 0.25 ms; Older at depth 2,000 0.75 ms but **2,443 rows filtered** (the OR cursor is not an index bound); Newer 0.52 ms backward scan; status error+abandoned 0.86 ms; `q` no match 2.39 ms | fast; cursor not index-bounded (L1) |
| run whose parent span never arrives | "hidden until it does" | plan rule lists it 0 times, forever; alternative rule (child only when the parent is a stored `run`/`tool` span) lists it, 0.12 ms page 1 | finding H1 |
| trace = `spans_trace` LIMIT 5001 then subtree | 0.56 ms for 100 spans | one trace holding 362 runs / 25,250 spans: the newest run's 34 spans, **0** inside the first 5,001 | finding M2 |
| SSE `none` | 15/15 pass | 15/15 pass (Caddy event in 1 ms, uncompressed; `app.close()` 1 ms) | match |
| SSE mutations | no-close 8 red; cap-after-hijack 1; no-preclose 1; no-flush 0; no-no-transform zstd, never arrives | 8 / 1 / 1 / 0 / 2 red (zstd, never) | match |
| `exactOptionalPropertyTypes` on | 61 (59 TS2379 + 2 TS2769) in the copies; 0 off | 61 (59 + 2), all in `src/components/ui`; 0 off | match |
| TanStack Table 9.3.1 API | `useTable`, `tableFeatures`, `createExpandedRowModel`, `ColumnDef<F, D>`; no v8 names | `useTable`, `tableFeatures`, `rowExpandingFeature`, `createExpandedRowModel` exported; `useVueTable` and a standalone `getCoreRowModel` absent from the index | match |
| build | `vue-tsc` 0; `vite build` 0 on 24.12 and 24.24; 404.93 kB / 128.80 kB gzip | identical sizes on both | match |
| CSP strict + native select | 0 violations; axe 0 serious/critical | 0; 0 | match |
| reka `Select` | 1 `style-src-elem` violation | 1 `style-src-elem inline` | match |
| static `style=""` in Vue templates | not probed | compiled to style objects (CSSOM), 0 violations | no finding |
| action SHAs (§12.2) | six pins | all six equal the tag commits and are each repo's latest release | match |
