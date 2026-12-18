# Phase 3 plan r3 — reviewer's diff-check replays (2026-12-18)

Replays behind the "r3 diff check" section of `reviews/20261216T045901Z-butler-console-v1-phase-3-plan-review.md`.
`$REPO` = repository root, `$SCRATCH` = the reviewer's scratch directory. Same machine class as the author's; Node
24.24.0 (official tarball) and 24.12.0; PostgreSQL 17.12 (`@embedded-postgres/darwin-arm64@17.12.0-beta.19`), a fresh
cluster on port 55452 with migrations 0001–0003, `../../seed.sql`, `../../index-0004-candidates.sql`; Chromium for
Testing 156.0.8078.4 (headless shell); Caddy 2.11.9; Fastify 5.12.9.

| Step | Command (from `$SCRATCH`) | Output |
|---|---|---|
| seed | `psql -f seed.sql && psql -f index-0004-candidates.sql` | `out/seed.txt` |
| H1, L1, M2, M1 (author's probe, unchanged) | `REPO_PKG=$REPO/console/server/package.json node --import tsx r3-read-queries-probe.mts <url> out` | `out/r3-read-queries.md`, `.plans.md` |
| M1 on the fixtures (unchanged) | `node --import tsx r3-errors-fold-probe.mts $REPO out` | `out/r3-errors-fold.md` (identical to the author's apart from the title line) |
| D7 predicate with a NULL code | `psql -f null-code.sql` | `out/null-code.txt` |
| L2 (author's patched probe, unchanged) | `OUT_PREFIX=… SCRATCH=$SCRATCH CADDY_BIN=… node --import tsx sse-probe.mts none \| no-no-transform` | `out/sse.*.txt` |
| M5 (author's probe, unchanged) | `CHROME_PATH=<headless shell> CADDY_BIN=… SCRATCH=$SCRATCH node live-browser-probe.mjs` in a copy of `webprobe/` | `out/live-browser.replay.txt` |
| M5, P26 as written + frozen leader (new) | `CHROME_PATH=… node live-review-probe.mjs` in the same copy | `out/live-review.txt` |
| M6 + D6 (author's probe, unchanged) | `vue-tsc --noEmit`; `vite build` (24.24.0 and 24.12.0); `node sidebar-probe.mjs` | in the review (7/7 PASS; 376.11 kB / 120.74 kB gzip; `vue-tsc` 0) |
| §14 | `npm view <pkg>@<ver> dependencies peerDependencies peerDependenciesMeta engines` | `out/npm-view.r3-review.txt` |

## Replay vs the author's numbers

| Claim (plan r3 / `out/r3-*`) | Author | Replay | |
|---|---|---|---|
| H1 cases | 7/7 PASS | 7/7 PASS | match |
| Runs page 1, r3 rule, heavy p50 / p95 | 0.51 / 0.89 ms | 0.52 / 0.73 ms | match |
| L1 Older at depth 2,000: OR form → bounded | 0.99 → 0.51 ms; 2,443 → 17 filtered | 1.03 → 0.52 ms; 2,443 → 17 | match |
| L1 Newer bounded | 0.47 ms | 0.46 ms | match |
| Running now, r3 rule | 0.19 ms | 0.22 ms | match |
| M2 shared trace (25,250 spans / 362 runs): r2 read / r3 read | 0 / 34 of 34 | 0 / 34 of 34 | match |
| M2 step 1 / step 3 p50 | 4.84 / 5.41 ms | 5.91 / 5.82 ms | match (noise) |
| M1 fixtures | `errors.jsonl` 5 → 3, `denied.jsonl` 3 → 2 | same | match |
| M1 seed: grouped failed spans 24 h / 30 d p50 | 0.31 / 11.99 ms | 0.32 / 12.78 ms | match |
| L2 `no-store, no-transform` via Caddy | 15/15; without `no-transform` zstd, never arrives | same (event 0 ms) | match |
| M5 T1 per-tab `EventSource`, HTTP/1.1 | tab 6 API + tab 7 load time out | same (5,001 ms) | match |
| M5 T2/T2b shared stream, 7 tabs, **one lock for the browser** | 1 stream, no hang, hand-over | same | match |
| M5 T3 HTTP/2 via Caddy | 7 streams, no hang | same | match |
| M5 T4/T5 | 5 reconnects in 4.5 s; `readyState 2` only; fetch sees 401, 503 + `Retry-After: 10` | same | match |
| P26 **as written** (lock `steward-live:<projectId>`), 7 tabs on 7 projects, HTTP/1.1 | not probed (the probe used one browser-wide lock) | **6 streams; tab 6 API and tab 7 page load time out** | new finding N1 |
| Frozen leader (`Page.setWebLifecycleState frozen`) | not probed | other tabs still got the event; no new leader needed | no finding |
| Visibility of background tabs (needed to model a "stream only while visible" client) | — | headless shell reports every tab `visible` | not measurable headless |
| M6 sidebar + D6 tree | 7/7, 0 CSP | 7/7, 0 CSP | match |
| Build without TanStack Table | 376.11 kB / 120.74 kB gzip | same on 24.24.0 and 24.12.0 | match |
| D7 predicate `error_code <> 'ABORTED'` | — | drops a failed span whose code is NULL (`null` instead of true) | new finding N3 |
