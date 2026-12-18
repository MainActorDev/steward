# r3 read-queries probe
PostgreSQL: PostgreSQL 17.12 on aarch64-apple-darwin24.6.0, compiled by Apple clang version 17.0.0 (clang-1700.0.13.5), 64-bit
now = 2026-12-18T07:02:27.850Z

## 1) Runs page, r3 top-level rule (H1) and bounded keyset (L1); p50/p95/max ms over 40 warm runs

| query | rows | p50 | p95 | max | rows removed by filter | plan (top nodes) |
|---|---:|---:|---:|---:|---:|---|
| X1 page 1, r3 rule (heavy) | 51 | 0.51 | 0.89 | 1.50 | 16 | Index Scan using spans_runs on spans s; Index Cond: (project_id = 'p00'::text); Index Scan using spans_pkey on spans w |
| X1 older after 2,000 runs, r2 OR-form keyset (heavy) | 51 | 0.99 | 1.36 | 1.86 | 2443 | Index Scan using spans_runs on spans s; Index Cond: (project_id = 'p00'::text); Index Scan using spans_pkey on spans w |
| X1 older after 2,000 runs, bounded keyset (heavy) | 51 | 0.51 | 0.57 | 0.69 | 17 | Index Scan using spans_runs on spans s; Index Cond: ((project_id = 'p00'::text) AND (started_at <= ('1970-01-01 07:00:00+07'::timestamp with; Index Scan using spans_pkey on spans w |
| X1 newer from the 2,000th run, bounded keyset (heavy) | 51 | 0.47 | 0.53 | 0.74 | 11 | Index Scan Backward using spans_runs on spans s; Index Cond: ((project_id = 'p00'::text) AND (started_at >= ('1970-01-01 07:00:00+07'::timestamp with; Index Scan using spans_pkey on spans w |
| X1 status error,abandoned, r3 rule (heavy) | 51 | 0.48 | 0.61 | 1.47 | 779 | Index Scan using spans_runs on spans s; Index Cond: (project_id = 'p00'::text); Index Scan using spans_pkey on spans w |
| X1 q no match, r3 rule (heavy) | 0 | 2.56 | 2.69 | 2.90 | 4374 | Index Scan using spans_runs on spans s; Index Cond: (project_id = 'p00'::text); Index Scan using spans_pkey on spans w |
| X2 running now, r3 rule (heavy) | 2 | 0.19 | 0.25 | 0.28 | 432 | Index Scan using spans_received on spans s; Index Cond: ((project_id = 'p00'::text) AND (received_at >= ('2026-12-18 14:02:27.85+07'::timestamp ; Index Scan using spans_pkey on spans w |
| X1 page 1, r3 rule (typical) | 51 | 0.40 | 0.47 | 1.37 | 14 | Index Scan using spans_runs on spans s; Index Cond: (project_id = 'p05'::text); Index Scan using spans_pkey on spans w |
| X1 older after 2,000 runs, r2 OR-form keyset (typical) | 51 | 0.94 | 0.97 | 1.00 | 2425 | Index Scan using spans_runs on spans s; Index Cond: (project_id = 'p05'::text); Index Scan using spans_pkey on spans w |
| X1 older after 2,000 runs, bounded keyset (typical) | 51 | 0.49 | 0.58 | 2.16 | 15 | Index Scan using spans_runs on spans s; Index Cond: ((project_id = 'p05'::text) AND (started_at <= ('1970-01-01 07:00:00+07'::timestamp with; Index Scan using spans_pkey on spans w |
| X1 newer from the 2,000th run, bounded keyset (typical) | 51 | 0.42 | 0.50 | 1.26 | 11 | Index Scan Backward using spans_runs on spans s; Index Cond: ((project_id = 'p05'::text) AND (started_at >= ('1970-01-01 07:00:00+07'::timestamp with; Index Scan using spans_pkey on spans w |
| X1 status error,abandoned, r3 rule (typical) | 51 | 0.42 | 0.47 | 0.47 | 568 | Index Scan using spans_runs on spans s; Index Cond: (project_id = 'p05'::text); Index Scan using spans_pkey on spans w |
| X1 q no match, r3 rule (typical) | 0 | 2.52 | 2.96 | 3.10 | 4374 | Index Scan using spans_runs on spans s; Index Cond: (project_id = 'p05'::text); Index Scan using spans_pkey on spans w |
| X2 running now, r3 rule (typical) | 2 | 0.17 | 0.18 | 0.19 | 272 | Index Scan using spans_received on spans s; Index Cond: ((project_id = 'p05'::text) AND (received_at >= ('2026-12-18 14:02:27.85+07'::timestamp ; Index Scan using spans_pkey on spans w |

## 2) H1: which runs each rule lists (inserted into p05 inside a rolled-back transaction)

| case | r2 rule lists | r3 rule lists | expected (r3) |
|---|---:|---:|---:|
| no parent (a plain top-level run) | 1 | 1 | 1 PASS |
| parent is the app's own span, never sent (TraceContext) | 0 | 1 | 1 PASS |
| parent tool span lost (dropped by the exporter), same trace as a stored run | 0 | 1 | 1 PASS |
| child of a stored tool span (spawned sub-agent) | 0 | 0 | 0 PASS |
| child of a stored run span (SDK default for a child started outside a tool) | 0 | 0 | 0 PASS |
| stage of a stored workflow span | 1 | 1 | 1 PASS |
| lost parent tool span arrives later → the run folds into its parent | — | 0 | 0 PASS |

## 3) M2: trace read in a trace shared by many runs (rolled-back transaction)

Shared trace: 25250 spans, 362 runs. Newest top-level run's subtree: 34 spans (1 run ids).

| read | spans of the requested run returned | expected |
|---|---:|---:|
| r2: first 5,001 spans of the trace, cut in TypeScript | 0 | 34 FAIL |
| r3: run spans → subtree ids → spans of those runs | 34 | 34 PASS |

| query | rows | p50 | p95 | max | rows removed by filter | plan (top nodes) |
|---|---:|---:|---:|---:|---:|---|
| M2 step 1: run spans of the shared trace + parent run id | 362 | 4.84 | 6.56 | 6.86 | 24888 | Bitmap Heap Scan on spans r; Bitmap Index Scan on spans_trace; Index Cond: ((project_id = 'p00'::text) AND (trace_id = 'shared0000000000000000000000000'::text)) |
| M2 step 3: spans of the subtree run ids (shared trace) | 34 | 5.41 | 8.91 | 14.17 | 25216 | Bitmap Heap Scan on spans; Bitmap Index Scan on spans_trace; Index Cond: ((project_id = 'p00'::text) AND (trace_id = 'shared0000000000000000000000000'::text)) |

## 4) M1: errors page, each failure counted once at the span that failed

- window 24 hours (heavy): 0 failed runs/workflows; 0 carry the same code on a span of their subtree (counted at that span, not again), 0 get a run-level row; spans of their 0 traces read in 0.43 ms.
- window 30 days (heavy): 7 failed runs/workflows; 0 carry the same code on a span of their subtree (counted at that span, not again), 7 get a run-level row; spans of their 7 traces read in 0.77 ms.

| query | rows | p50 | p95 | max | rows removed by filter | plan (top nodes) |
|---|---:|---:|---:|---:|---:|---|
| M1 failed model/tool spans grouped, 24 h (heavy) | 7 | 0.31 | 0.34 | 0.42 | 424 | Index Scan using spans_received on spans; Index Cond: ((project_id = 'p00'::text) AND (received_at >= ('2026-12-18 14:02:27.85+07'::timestamp  |
| M1 failed model/tool spans grouped, 30 d (heavy) | 22 | 11.99 | 33.62 | 41.77 | 25245 | Bitmap Heap Scan on spans; Bitmap Index Scan on spans_received; Index Cond: ((project_id = 'p00'::text) AND (received_at >= ('2026-12-18 14:02:27.85+07'::timestamp  |
| M1 failed runs/workflows, 24 h (heavy) | 0 | 0.20 | 0.27 | 0.36 | 434 | Index Scan using spans_received on spans; Index Cond: ((project_id = 'p00'::text) AND (received_at >= ('2026-12-18 14:02:27.85+07'::timestamp  |
