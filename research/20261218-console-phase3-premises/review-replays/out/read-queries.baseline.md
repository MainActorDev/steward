# read-queries probe — baseline
PostgreSQL: PostgreSQL 17.12 on aarch64-apple-darwin24.6.0, compiled by Apple clang version 17.0.0 (clang-1700.0.13.5), 64-bit
now = 2026-12-18T07:40:31.585Z

| query | rows | p50 ms | p95 ms | max ms | plan (top node) |
|---|---:|---:|---:|---:|---|
| R1 runs page 1 (heavy) | 51 | 56.16 | 76.74 | 109.78 | Index Scan using spans_runs on spans s; Index Cond: (project_id = 'p00'::text); Parallel Seq Scan on spans w |
| R1 runs status=error (heavy) | 51 | 0.63 | 0.68 | 0.71 | Index Scan using spans_runs on spans s; Index Cond: (project_id = 'p00'::text); Index Scan using spans_pkey on spans w |
| R1 runs status=abandoned (heavy) | 30 | 0.84 | 0.92 | 0.94 | Bitmap Heap Scan on spans s; Bitmap Index Scan on spans_runs; Index Cond: (project_id = 'p00'::text) |
| R1 runs agent filter (heavy) | 51 | 0.51 | 0.56 | 0.57 | Index Scan using spans_runs on spans s; Index Cond: (project_id = 'p00'::text); Index Scan using spans_pkey on spans w |
| R1 runs text search, no match (heavy) | 0 | 2.18 | 2.76 | 2.89 | Index Scan using spans_runs on spans s; Index Cond: (project_id = 'p00'::text); Index Scan using spans_pkey on spans w |
| R2 running now (heavy) | 2 | 0.32 | 0.41 | 0.56 | Index Scan using spans_received on spans s; Index Cond: ((project_id = 'p00'::text) AND (received_at >= ('2026-12-18 14:40:31.585+07'::timestamp with time; Index Scan using spans_pkey on spans w |
| R1x agents for the filter (heavy) | 7 | 0.80 | 0.85 | 0.87 | Bitmap Heap Scan on spans; Bitmap Index Scan on spans_runs; Index Cond: (project_id = 'p00'::text) |
| R1 runs page 1 (typical) | 51 | 0.46 | 0.53 | 0.56 | Index Scan using spans_runs on spans s; Index Cond: (project_id = 'p05'::text); Index Scan using spans_pkey on spans w |
| R1 runs status=error (typical) | 51 | 0.61 | 1.04 | 2.23 | Index Scan using spans_runs on spans s; Index Cond: (project_id = 'p05'::text); Index Scan using spans_pkey on spans w |
| R1 runs status=abandoned (typical) | 30 | 1.05 | 1.24 | 1.32 | Index Scan using spans_runs on spans s; Index Cond: (project_id = 'p05'::text); Index Scan using spans_pkey on spans w |
| R1 runs agent filter (typical) | 51 | 0.48 | 0.68 | 0.73 | Index Scan using spans_runs on spans s; Index Cond: (project_id = 'p05'::text); Index Scan using spans_pkey on spans w |
| R1 runs text search, no match (typical) | 0 | 2.16 | 2.20 | 2.64 | Index Scan using spans_runs on spans s; Index Cond: (project_id = 'p05'::text); Index Scan using spans_pkey on spans w |
| R2 running now (typical) | 2 | 0.25 | 0.31 | 0.63 | Index Scan using spans_received on spans s; Index Cond: ((project_id = 'p05'::text) AND (received_at >= ('2026-12-18 14:40:31.585+07'::timestamp with time; Index Scan using spans_pkey on spans w |
| R1x agents for the filter (typical) | 7 | 1.00 | 1.06 | 1.11 | Index Scan using spans_runs on spans; Index Cond: (project_id = 'p05'::text) |
| R1v runs page 1, scalar-subquery top-level rule (heavy) | 51 | 0.43 | 0.47 | 0.48 | Index Scan using spans_runs on spans s; Index Cond: (project_id = 'p00'::text); Index Scan using spans_pkey on spans w |
| R1v runs status=abandoned, scalar-subquery rule (heavy) | 30 | 0.78 | 0.80 | 0.83 | Bitmap Heap Scan on spans s; Bitmap Index Scan on spans_runs; Index Cond: (project_id = 'p00'::text) |
| R1v runs text search no match, scalar-subquery rule (heavy) | 0 | 2.13 | 2.19 | 2.61 | Index Scan using spans_runs on spans s; Index Cond: (project_id = 'p00'::text); Index Scan using spans_pkey on spans w |
| R1v runs page 1, scalar-subquery top-level rule (typical) | 51 | 0.48 | 1.31 | 4.12 | Index Scan using spans_runs on spans s; Index Cond: (project_id = 'p05'::text); Index Scan using spans_pkey on spans w |
| R1v runs status=abandoned, scalar-subquery rule (typical) | 30 | 1.01 | 1.51 | 2.01 | Index Scan using spans_runs on spans s; Index Cond: (project_id = 'p05'::text); Index Scan using spans_pkey on spans w |
| R1v runs text search no match, scalar-subquery rule (typical) | 0 | 2.18 | 2.45 | 3.11 | Index Scan using spans_runs on spans s; Index Cond: (project_id = 'p05'::text); Index Scan using spans_pkey on spans w |
| R1 runs deep page (heavy, after 2,000 runs) | 51 | 0.93 | 1.06 | 1.26 | Index Scan using spans_runs on spans s; Index Cond: (project_id = 'p00'::text); Index Scan using spans_pkey on spans w |
| R1b spans of the page traces (heavy, 50 runs) | 4080 | 10.62 | 14.69 | 14.93 | Index Scan using spans_trace on spans; Index Cond: ((project_id = 'p00'::text) AND (trace_id = ANY ('{50178e105a2caff9cbc8f32025fc3d89,ca8737fd64e9fe |
| R1b' per-run counts of the page traces, grouped in SQL, + parent run of each run span (heavy, 50 runs) | 64 | 2.22 | 2.43 | 2.74 | Index Scan using spans_trace on spans s; Index Cond: ((project_id = 'p00'::text) AND (trace_id = ANY ('{50178e105a2caff9cbc8f32025fc3d89,ca8737fd64e9fe; Index Scan using spans_pkey on spans p |
| R1c usage of the page model spans by PK (heavy) | 64 | 10.79 | 12.25 | 12.77 | Index Scan using usage_pkey on usage; Index Cond: ((project_id = 'p00'::text) AND (span_id = ANY ('{da328a19226115ba,66f6c8f69ba8556d,74b9d81bf62638 |
| R1c' usage of the page runs by run_id (heavy) | 64 | 0.77 | 0.78 | 0.80 | Index Scan using usage_run on usage; Index Cond: ((project_id = 'p00'::text) AND (run_id = ANY ('{9882c92a040adbab,d2952a281eae7476,d28f2ac0cffaf9d |
| R3a run lookup by PK (heavy) | 1 | 0.12 | 0.15 | 0.24 | Index Scan using spans_pkey on spans; Index Cond: ((project_id = 'p00'::text) AND (span_id = 'fcc43f0fdf938eb2'::text)) |
| R3b spans of the trace (heavy, 100 spans) | 100 | 0.56 | 0.59 | 0.64 | Index Scan using spans_trace on spans; Index Cond: ((project_id = 'p00'::text) AND (trace_id = '1e11901fbdbb68afa858015f9b9d9bca'::text)) |
| R3c usage of the trace model spans by PK (heavy) | 34 | 0.42 | 0.58 | 0.77 | Index Scan using usage_pkey on usage; Index Cond: ((project_id = 'p00'::text) AND (span_id = ANY ('{a062a2a88a2fb387,62538c17f9389824,f904c0b27e45dd |
| R4a sessions page 1 (heavy) | 51 | 8.46 | 10.02 | 19.55 | Bitmap Heap Scan on spans; Bitmap Index Scan on spans_runs; Index Cond: (project_id = 'p00'::text) |
| R4b usage of the page sessions (heavy) | 51 | 9.09 | 12.60 | 27.07 | Parallel Bitmap Heap Scan on usage; Bitmap Index Scan on usage_received; Index Cond: (project_id = 'p00'::text) |
| R4c runs without a session (heavy) | 1 | 0.51 | 0.53 | 0.56 | Bitmap Heap Scan on spans; Bitmap Index Scan on spans_runs; Index Cond: (project_id = 'p00'::text) |
| R5a errors 24h (heavy) | 7 | 0.29 | 0.30 | 0.31 | Index Scan using spans_received on spans; Index Cond: ((project_id = 'p00'::text) AND (received_at >= ('2026-12-18 14:40:31.585+07'::timestamp with time |
| R5a' errors 30d (heavy) | 25 | 5.77 | 6.53 | 6.85 | Bitmap Heap Scan on spans; Bitmap Index Scan on spans_received; Index Cond: ((project_id = 'p00'::text) AND (received_at >= ('2026-12-18 14:40:31.585+07'::timestamp with time |
| R5b abandoned in the window (heavy) | 1 | 0.23 | 0.33 | 0.35 | Index Scan using spans_received on spans s; Index Cond: ((project_id = 'p00'::text) AND (received_at >= ('2026-12-18 14:40:31.585+07'::timestamp with time |
| R6a usage 30d by day/model/agent, filter on ts (heavy) | 602 | 26.98 | 55.24 | 76.55 | Bitmap Heap Scan on usage; Bitmap Index Scan on usage_received; Index Cond: (project_id = 'p00'::text) |
| R6b usage previous 30d KPIs, filter on ts (heavy) | 1 | 12.96 | 18.74 | 102.62 | Parallel Bitmap Heap Scan on usage; Bitmap Index Scan on usage_received; Index Cond: (project_id = 'p00'::text) |
| R6a usage 90d by day/model/agent, filter on ts (heavy) | 1846 | 53.45 | 68.93 | 112.51 | Bitmap Heap Scan on usage; Bitmap Index Scan on usage_received; Index Cond: (project_id = 'p00'::text) |
| R6b usage previous 90d KPIs, filter on ts (heavy) | 1 | 13.62 | 17.52 | 19.33 | Parallel Bitmap Heap Scan on usage; Bitmap Index Scan on usage_received; Index Cond: (project_id = 'p00'::text) |
| R4a sessions page 1 (typical) | 51 | 9.30 | 9.99 | 10.47 | Index Scan using spans_runs on spans; Index Cond: (project_id = 'p05'::text) |
| R4b usage of the page sessions (typical) | 51 | 5.75 | 6.33 | 6.46 | Bitmap Heap Scan on usage; Bitmap Index Scan on usage_received; Index Cond: (project_id = 'p05'::text) |
| R4c runs without a session (typical) | 1 | 0.69 | 0.72 | 0.73 | Index Scan using spans_runs on spans; Index Cond: (project_id = 'p05'::text) |
| R5a errors 24h (typical) | 5 | 0.25 | 0.27 | 0.32 | Index Scan using spans_received on spans; Index Cond: ((project_id = 'p05'::text) AND (received_at >= ('2026-12-18 14:40:31.585+07'::timestamp with time |
| R5a' errors 30d (typical) | 24 | 2.56 | 2.65 | 2.72 | Bitmap Heap Scan on spans; Bitmap Index Scan on spans_received; Index Cond: ((project_id = 'p05'::text) AND (received_at >= ('2026-12-18 14:40:31.585+07'::timestamp with time |
| R5b abandoned in the window (typical) | 1 | 0.18 | 0.25 | 0.29 | Index Scan using spans_received on spans s; Index Cond: ((project_id = 'p05'::text) AND (received_at >= ('2026-12-18 14:40:31.585+07'::timestamp with time |
| R6a usage 30d by day/model/agent, filter on ts (typical) | 627 | 12.19 | 13.51 | 13.73 | Bitmap Heap Scan on usage; Bitmap Index Scan on usage_received; Index Cond: (project_id = 'p05'::text) |
| R6b usage previous 30d KPIs, filter on ts (typical) | 1 | 9.84 | 10.49 | 12.52 | Bitmap Heap Scan on usage; Bitmap Index Scan on usage_received; Index Cond: (project_id = 'p05'::text) |
| R6a usage 90d by day/model/agent, filter on ts (typical) | 1813 | 16.56 | 16.99 | 17.65 | Bitmap Heap Scan on usage; Bitmap Index Scan on usage_received; Index Cond: (project_id = 'p05'::text) |
| R6b usage previous 90d KPIs, filter on ts (typical) | 1 | 11.74 | 12.23 | 12.83 | Bitmap Heap Scan on usage; Bitmap Index Scan on usage_received; Index Cond: (project_id = 'p05'::text) |
| R7a per-key health (all keys) | 0 | 0.10 | 0.15 | 0.21 | Seq Scan on project_keys k |
| R7b unknown events 30d | 0 | 0.13 | 0.15 | 0.18 | Seq Scan on unknown_events |
| R7c database size | 1 | 0.62 | 0.64 | 0.66 |  |
| R7d jobs: last run and last ok per job | 3 | 0.16 | 0.18 | 0.18 | Seq Scan on job_runs r; Seq Scan on job_runs r_1; Seq Scan on job_runs x |
| R8 projects with last event and active keys | 10 | 0.20 | 0.22 | 0.23 | Seq Scan on projects p; Index Only Scan Backward using spans_received on spans s; Index Cond: (project_id = p.id) |
| R9 delete preview: spans + usage counts (heavy) | 1 | 10.00 | 12.22 | 23.45 | Parallel Index Only Scan using spans_session on spans; Index Cond: (project_id = 'p00'::text); Index Only Scan using usage_received on usage |
