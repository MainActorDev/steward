# read-queries probe — baseline
PostgreSQL: PostgreSQL 17.12 on aarch64-apple-darwin24.6.0, compiled by Apple clang version 17.0.0 (clang-1700.0.13.5), 64-bit
now = 2026-12-18T07:02:27.850Z

| query | rows | p50 ms | p95 ms | max ms | plan (top node) |
|---|---:|---:|---:|---:|---|
| R1 runs page 1 (heavy) | 51 | 96.80 | 103.62 | 145.01 | Index Scan using spans_runs on spans s; Index Cond: (project_id = 'p00'::text); Parallel Seq Scan on spans w |
| R1 runs status=error (heavy) | 51 | 0.63 | 0.71 | 0.75 | Index Scan using spans_runs on spans s; Index Cond: (project_id = 'p00'::text); Index Scan using spans_pkey on spans w |
| R1 runs status=abandoned (heavy) | 30 | 0.83 | 0.90 | 0.97 | Bitmap Heap Scan on spans s; Bitmap Index Scan on spans_runs; Index Cond: (project_id = 'p00'::text) |
| R1 runs agent filter (heavy) | 51 | 0.49 | 0.56 | 0.70 | Index Scan using spans_runs on spans s; Index Cond: (project_id = 'p00'::text); Index Scan using spans_pkey on spans w |
| R1 runs text search, no match (heavy) | 0 | 2.16 | 2.22 | 2.23 | Index Scan using spans_runs on spans s; Index Cond: (project_id = 'p00'::text); Index Scan using spans_pkey on spans w |
| R2 running now (heavy) | 2 | 0.26 | 0.32 | 0.36 | Index Scan using spans_received on spans s; Index Cond: ((project_id = 'p00'::text) AND (received_at >= ('2026-12-18 14:02:27.85+07'::timestamp with time ; Index Scan using spans_pkey on spans w |
| R1x agents for the filter (heavy) | 7 | 0.79 | 0.91 | 0.98 | Bitmap Heap Scan on spans; Bitmap Index Scan on spans_runs; Index Cond: (project_id = 'p00'::text) |
| R1 runs page 1 (typical) | 51 | 0.46 | 0.51 | 0.55 | Index Scan using spans_runs on spans s; Index Cond: (project_id = 'p05'::text); Index Scan using spans_pkey on spans w |
| R1 runs status=error (typical) | 51 | 0.57 | 0.61 | 0.63 | Index Scan using spans_runs on spans s; Index Cond: (project_id = 'p05'::text); Index Scan using spans_pkey on spans w |
| R1 runs status=abandoned (typical) | 30 | 0.99 | 1.02 | 1.07 | Index Scan using spans_runs on spans s; Index Cond: (project_id = 'p05'::text); Index Scan using spans_pkey on spans w |
| R1 runs agent filter (typical) | 51 | 0.47 | 0.60 | 0.70 | Index Scan using spans_runs on spans s; Index Cond: (project_id = 'p05'::text); Index Scan using spans_pkey on spans w |
| R1 runs text search, no match (typical) | 0 | 2.12 | 2.34 | 2.54 | Index Scan using spans_runs on spans s; Index Cond: (project_id = 'p05'::text); Index Scan using spans_pkey on spans w |
| R2 running now (typical) | 2 | 0.23 | 0.25 | 0.30 | Index Scan using spans_received on spans s; Index Cond: ((project_id = 'p05'::text) AND (received_at >= ('2026-12-18 14:02:27.85+07'::timestamp with time ; Index Scan using spans_pkey on spans w |
| R1x agents for the filter (typical) | 7 | 0.98 | 1.01 | 1.11 | Index Scan using spans_runs on spans; Index Cond: (project_id = 'p05'::text) |
| R1v runs page 1, scalar-subquery top-level rule (heavy) | 51 | 0.42 | 0.46 | 0.50 | Index Scan using spans_runs on spans s; Index Cond: (project_id = 'p00'::text); Index Scan using spans_pkey on spans w |
| R1v runs status=abandoned, scalar-subquery rule (heavy) | 30 | 0.79 | 0.82 | 0.86 | Bitmap Heap Scan on spans s; Bitmap Index Scan on spans_runs; Index Cond: (project_id = 'p00'::text) |
| R1v runs text search no match, scalar-subquery rule (heavy) | 0 | 2.27 | 3.44 | 3.87 | Index Scan using spans_runs on spans s; Index Cond: (project_id = 'p00'::text); Index Scan using spans_pkey on spans w |
| R1v runs page 1, scalar-subquery top-level rule (typical) | 51 | 0.42 | 0.49 | 0.54 | Index Scan using spans_runs on spans s; Index Cond: (project_id = 'p05'::text); Index Scan using spans_pkey on spans w |
| R1v runs status=abandoned, scalar-subquery rule (typical) | 30 | 1.03 | 1.33 | 1.54 | Index Scan using spans_runs on spans s; Index Cond: (project_id = 'p05'::text); Index Scan using spans_pkey on spans w |
| R1v runs text search no match, scalar-subquery rule (typical) | 0 | 2.12 | 2.20 | 2.24 | Index Scan using spans_runs on spans s; Index Cond: (project_id = 'p05'::text); Index Scan using spans_pkey on spans w |
| R1 runs deep page (heavy, after 2,000 runs) | 51 | 0.92 | 0.98 | 1.01 | Index Scan using spans_runs on spans s; Index Cond: (project_id = 'p00'::text); Index Scan using spans_pkey on spans w |
| R1b spans of the page traces (heavy, 50 runs) | 4080 | 10.02 | 13.88 | 14.44 | Index Scan using spans_trace on spans; Index Cond: ((project_id = 'p00'::text) AND (trace_id = ANY ('{50178e105a2caff9cbc8f32025fc3d89,ca8737fd64e9fe |
| R1c usage of the page model spans by PK (heavy) | 64 | 10.57 | 11.00 | 11.23 | Index Scan using usage_pkey on usage; Index Cond: ((project_id = 'p00'::text) AND (span_id = ANY ('{da328a19226115ba,66f6c8f69ba8556d,74b9d81bf62638 |
| R1c' usage of the page runs by run_id (heavy) | 64 | 0.78 | 0.82 | 0.87 | Index Scan using usage_run on usage; Index Cond: ((project_id = 'p00'::text) AND (run_id = ANY ('{9882c92a040adbab,d2952a281eae7476,d28f2ac0cffaf9d |
| R3a run lookup by PK (heavy) | 1 | 0.11 | 0.12 | 0.13 | Index Scan using spans_pkey on spans; Index Cond: ((project_id = 'p00'::text) AND (span_id = 'fcc43f0fdf938eb2'::text)) |
| R3b spans of the trace (heavy, 100 spans) | 100 | 0.56 | 0.62 | 0.73 | Index Scan using spans_trace on spans; Index Cond: ((project_id = 'p00'::text) AND (trace_id = '1e11901fbdbb68afa858015f9b9d9bca'::text)) |
| R3c usage of the trace model spans by PK (heavy) | 34 | 0.37 | 0.39 | 0.43 | Index Scan using usage_pkey on usage; Index Cond: ((project_id = 'p00'::text) AND (span_id = ANY ('{a062a2a88a2fb387,62538c17f9389824,f904c0b27e45dd |
| R4a sessions page 1 (heavy) | 51 | 7.89 | 8.29 | 8.76 | Bitmap Heap Scan on spans; Bitmap Index Scan on spans_runs; Index Cond: (project_id = 'p00'::text) |
| R4b usage of the page sessions (heavy) | 51 | 8.97 | 10.19 | 10.50 | Parallel Bitmap Heap Scan on usage; Bitmap Index Scan on usage_received; Index Cond: (project_id = 'p00'::text) |
| R4c runs without a session (heavy) | 1 | 0.50 | 0.52 | 0.53 | Bitmap Heap Scan on spans; Bitmap Index Scan on spans_runs; Index Cond: (project_id = 'p00'::text) |
| R5a errors 24h (heavy) | 7 | 0.28 | 0.31 | 0.34 | Index Scan using spans_received on spans; Index Cond: ((project_id = 'p00'::text) AND (received_at >= ('2026-12-18 14:02:27.85+07'::timestamp with time  |
| R5a' errors 30d (heavy) | 25 | 6.06 | 6.60 | 6.72 | Bitmap Heap Scan on spans; Bitmap Index Scan on spans_received; Index Cond: ((project_id = 'p00'::text) AND (received_at >= ('2026-12-18 14:02:27.85+07'::timestamp with time  |
| R5b abandoned in the window (heavy) | 1 | 0.25 | 0.31 | 0.34 | Index Scan using spans_received on spans s; Index Cond: ((project_id = 'p00'::text) AND (received_at >= ('2026-12-18 14:02:27.85+07'::timestamp with time  |
| R6a usage 30d by day/model/agent, filter on ts (heavy) | 597 | 25.42 | 35.92 | 81.57 | Bitmap Heap Scan on usage; Bitmap Index Scan on usage_received; Index Cond: (project_id = 'p00'::text) |
| R6b usage previous 30d KPIs, filter on ts (heavy) | 1 | 12.47 | 13.17 | 13.48 | Parallel Bitmap Heap Scan on usage; Bitmap Index Scan on usage_received; Index Cond: (project_id = 'p00'::text) |
| R6a usage 90d by day/model/agent, filter on ts (heavy) | 1845 | 49.95 | 51.51 | 55.92 | Bitmap Heap Scan on usage; Bitmap Index Scan on usage_received; Index Cond: (project_id = 'p00'::text) |
| R6b usage previous 90d KPIs, filter on ts (heavy) | 1 | 13.87 | 16.58 | 33.98 | Parallel Bitmap Heap Scan on usage; Bitmap Index Scan on usage_received; Index Cond: (project_id = 'p00'::text) |
| R4a sessions page 1 (typical) | 51 | 9.82 | 10.88 | 45.19 | Index Scan using spans_runs on spans; Index Cond: (project_id = 'p05'::text) |
| R4b usage of the page sessions (typical) | 51 | 5.60 | 6.03 | 6.39 | Bitmap Heap Scan on usage; Bitmap Index Scan on usage_received; Index Cond: (project_id = 'p05'::text) |
| R4c runs without a session (typical) | 1 | 0.70 | 0.79 | 0.86 | Index Scan using spans_runs on spans; Index Cond: (project_id = 'p05'::text) |
| R5a errors 24h (typical) | 5 | 0.26 | 0.30 | 0.32 | Index Scan using spans_received on spans; Index Cond: ((project_id = 'p05'::text) AND (received_at >= ('2026-12-18 14:02:27.85+07'::timestamp with time  |
| R5a' errors 30d (typical) | 24 | 2.91 | 3.26 | 3.38 | Bitmap Heap Scan on spans; Bitmap Index Scan on spans_received; Index Cond: ((project_id = 'p05'::text) AND (received_at >= ('2026-12-18 14:02:27.85+07'::timestamp with time  |
| R5b abandoned in the window (typical) | 1 | 0.20 | 0.26 | 0.53 | Index Scan using spans_received on spans s; Index Cond: ((project_id = 'p05'::text) AND (received_at >= ('2026-12-18 14:02:27.85+07'::timestamp with time  |
| R6a usage 30d by day/model/agent, filter on ts (typical) | 635 | 11.90 | 12.23 | 12.71 | Bitmap Heap Scan on usage; Bitmap Index Scan on usage_received; Index Cond: (project_id = 'p05'::text) |
| R6b usage previous 30d KPIs, filter on ts (typical) | 1 | 9.72 | 10.11 | 10.29 | Bitmap Heap Scan on usage; Bitmap Index Scan on usage_received; Index Cond: (project_id = 'p05'::text) |
| R6a usage 90d by day/model/agent, filter on ts (typical) | 1816 | 16.41 | 17.67 | 18.03 | Bitmap Heap Scan on usage; Bitmap Index Scan on usage_received; Index Cond: (project_id = 'p05'::text) |
| R6b usage previous 90d KPIs, filter on ts (typical) | 1 | 11.64 | 12.08 | 12.21 | Bitmap Heap Scan on usage; Bitmap Index Scan on usage_received; Index Cond: (project_id = 'p05'::text) |
| R7a per-key health (all keys) | 0 | 0.10 | 0.13 | 0.14 | Seq Scan on project_keys k |
| R7b unknown events 30d | 0 | 0.12 | 0.17 | 0.22 | Seq Scan on unknown_events |
| R7c database size | 1 | 0.62 | 0.75 | 0.86 |  |
| R7d jobs: last run and last ok per job | 3 | 0.16 | 0.17 | 0.18 | Seq Scan on job_runs r; Seq Scan on job_runs r_1; Seq Scan on job_runs x |
| R8 projects with last event and active keys | 10 | 0.20 | 0.24 | 0.26 | Seq Scan on projects p; Index Only Scan Backward using spans_received on spans s; Index Cond: (project_id = p.id) |
| R9 delete preview: spans + usage counts (heavy) | 1 | 10.48 | 11.26 | 11.79 | Parallel Index Only Scan using spans_session on spans; Index Cond: (project_id = 'p00'::text); Index Only Scan using usage_received on usage |
