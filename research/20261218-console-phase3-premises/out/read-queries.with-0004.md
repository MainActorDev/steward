# read-queries probe — with-0004
PostgreSQL: PostgreSQL 17.12 on aarch64-apple-darwin24.6.0, compiled by Apple clang version 17.0.0 (clang-1700.0.13.5), 64-bit
now = 2026-12-18T07:02:27.850Z

| query | rows | p50 ms | p95 ms | max ms | plan (top node) |
|---|---:|---:|---:|---:|---|
| R1 runs page 1 (heavy) | 51 | 97.32 | 109.30 | 119.56 | Index Scan using spans_runs on spans s; Index Cond: (project_id = 'p00'::text); Parallel Seq Scan on spans w |
| R1 runs status=error (heavy) | 51 | 0.63 | 0.68 | 0.74 | Index Scan using spans_runs on spans s; Index Cond: (project_id = 'p00'::text); Index Scan using spans_pkey on spans w |
| R1 runs status=abandoned (heavy) | 30 | 0.85 | 0.94 | 0.98 | Bitmap Heap Scan on spans s; Bitmap Index Scan on spans_runs; Index Cond: (project_id = 'p00'::text) |
| R1 runs agent filter (heavy) | 51 | 0.52 | 0.60 | 0.62 | Index Scan using spans_runs on spans s; Index Cond: (project_id = 'p00'::text); Index Scan using spans_pkey on spans w |
| R1 runs text search, no match (heavy) | 0 | 2.15 | 2.23 | 2.35 | Index Scan using spans_runs on spans s; Index Cond: (project_id = 'p00'::text); Index Scan using spans_pkey on spans w |
| R2 running now (heavy) | 2 | 0.25 | 0.30 | 0.31 | Index Scan using spans_received on spans s; Index Cond: ((project_id = 'p00'::text) AND (received_at >= ('2026-12-18 14:02:27.85+07'::timestamp with time ; Index Scan using spans_pkey on spans w |
| R1x agents for the filter (heavy) | 7 | 0.81 | 1.27 | 1.87 | Bitmap Heap Scan on spans; Bitmap Index Scan on spans_runs; Index Cond: (project_id = 'p00'::text) |
| R1 runs page 1 (typical) | 51 | 0.44 | 0.57 | 0.70 | Index Scan using spans_runs on spans s; Index Cond: (project_id = 'p05'::text); Index Scan using spans_pkey on spans w |
| R1 runs status=error (typical) | 51 | 0.57 | 0.70 | 0.78 | Index Scan using spans_runs on spans s; Index Cond: (project_id = 'p05'::text); Index Scan using spans_pkey on spans w |
| R1 runs status=abandoned (typical) | 30 | 0.99 | 1.05 | 1.07 | Index Scan using spans_runs on spans s; Index Cond: (project_id = 'p05'::text); Index Scan using spans_pkey on spans w |
| R1 runs agent filter (typical) | 51 | 0.47 | 0.57 | 0.72 | Index Scan using spans_runs on spans s; Index Cond: (project_id = 'p05'::text); Index Scan using spans_pkey on spans w |
| R1 runs text search, no match (typical) | 0 | 2.13 | 2.18 | 2.24 | Index Scan using spans_runs on spans s; Index Cond: (project_id = 'p05'::text); Index Scan using spans_pkey on spans w |
| R2 running now (typical) | 2 | 0.22 | 0.24 | 0.25 | Index Scan using spans_received on spans s; Index Cond: ((project_id = 'p05'::text) AND (received_at >= ('2026-12-18 14:02:27.85+07'::timestamp with time ; Index Scan using spans_pkey on spans w |
| R1x agents for the filter (typical) | 7 | 0.98 | 1.02 | 1.10 | Index Scan using spans_runs on spans; Index Cond: (project_id = 'p05'::text) |
| R1v runs page 1, scalar-subquery top-level rule (heavy) | 51 | 0.43 | 0.50 | 0.51 | Index Scan using spans_runs on spans s; Index Cond: (project_id = 'p00'::text); Index Scan using spans_pkey on spans w |
| R1v runs status=abandoned, scalar-subquery rule (heavy) | 30 | 0.97 | 2.39 | 4.99 | Bitmap Heap Scan on spans s; Bitmap Index Scan on spans_runs; Index Cond: (project_id = 'p00'::text) |
| R1v runs text search no match, scalar-subquery rule (heavy) | 0 | 2.19 | 2.41 | 2.52 | Index Scan using spans_runs on spans s; Index Cond: (project_id = 'p00'::text); Index Scan using spans_pkey on spans w |
| R1v runs page 1, scalar-subquery top-level rule (typical) | 51 | 0.41 | 0.51 | 0.57 | Index Scan using spans_runs on spans s; Index Cond: (project_id = 'p05'::text); Index Scan using spans_pkey on spans w |
| R1v runs status=abandoned, scalar-subquery rule (typical) | 30 | 0.97 | 1.06 | 1.12 | Index Scan using spans_runs on spans s; Index Cond: (project_id = 'p05'::text); Index Scan using spans_pkey on spans w |
| R1v runs text search no match, scalar-subquery rule (typical) | 0 | 2.12 | 2.26 | 2.37 | Index Scan using spans_runs on spans s; Index Cond: (project_id = 'p05'::text); Index Scan using spans_pkey on spans w |
| R1 runs deep page (heavy, after 2,000 runs) | 51 | 0.91 | 0.94 | 0.94 | Index Scan using spans_runs on spans s; Index Cond: (project_id = 'p00'::text); Index Scan using spans_pkey on spans w |
| R1b spans of the page traces (heavy, 50 runs) | 4080 | 10.24 | 12.08 | 17.35 | Index Scan using spans_trace on spans; Index Cond: ((project_id = 'p00'::text) AND (trace_id = ANY ('{50178e105a2caff9cbc8f32025fc3d89,ca8737fd64e9fe |
| R1b' per-run counts of the page traces, grouped in SQL, + parent run of each run span (heavy, 50 runs) | 64 | 2.19 | 2.26 | 2.54 | Index Scan using spans_trace on spans s; Index Cond: ((project_id = 'p00'::text) AND (trace_id = ANY ('{50178e105a2caff9cbc8f32025fc3d89,ca8737fd64e9fe; Index Scan using spans_pkey on spans p |
| R1c usage of the page model spans by PK (heavy) | 64 | 10.47 | 11.02 | 11.81 | Index Scan using usage_pkey on usage; Index Cond: ((project_id = 'p00'::text) AND (span_id = ANY ('{da328a19226115ba,66f6c8f69ba8556d,74b9d81bf62638 |
| R1c' usage of the page runs by run_id (heavy) | 64 | 0.78 | 0.84 | 0.87 | Index Scan using usage_run on usage; Index Cond: ((project_id = 'p00'::text) AND (run_id = ANY ('{9882c92a040adbab,d2952a281eae7476,d28f2ac0cffaf9d |
| R3a run lookup by PK (heavy) | 1 | 0.11 | 0.17 | 0.18 | Index Scan using spans_pkey on spans; Index Cond: ((project_id = 'p00'::text) AND (span_id = 'fcc43f0fdf938eb2'::text)) |
| R3b spans of the trace (heavy, 100 spans) | 100 | 0.56 | 0.61 | 0.70 | Index Scan using spans_trace on spans; Index Cond: ((project_id = 'p00'::text) AND (trace_id = '1e11901fbdbb68afa858015f9b9d9bca'::text)) |
| R3c usage of the trace model spans by PK (heavy) | 34 | 0.37 | 0.39 | 0.41 | Index Scan using usage_pkey on usage; Index Cond: ((project_id = 'p00'::text) AND (span_id = ANY ('{a062a2a88a2fb387,62538c17f9389824,f904c0b27e45dd |
| R4a sessions page 1 (heavy) | 51 | 8.28 | 9.20 | 11.01 | Bitmap Heap Scan on spans; Bitmap Index Scan on spans_runs; Index Cond: (project_id = 'p00'::text) |
| R4b usage of the page sessions (heavy) | 51 | 1.09 | 1.13 | 1.16 | Index Scan using usage_session on usage; Index Cond: ((project_id = 'p00'::text) AND (session_id = ANY ('{sess_0_0,sess_c_2e2cb726221798a5,sess_c_770a5 |
| R4c runs without a session (heavy) | 1 | 0.50 | 0.53 | 0.55 | Bitmap Heap Scan on spans; Bitmap Index Scan on spans_runs; Index Cond: (project_id = 'p00'::text) |
| R5a errors 24h (heavy) | 7 | 0.28 | 0.30 | 0.31 | Index Scan using spans_received on spans; Index Cond: ((project_id = 'p00'::text) AND (received_at >= ('2026-12-18 14:02:27.85+07'::timestamp with time  |
| R5a' errors 30d (heavy) | 25 | 5.95 | 6.90 | 8.10 | Bitmap Heap Scan on spans; Bitmap Index Scan on spans_received; Index Cond: ((project_id = 'p00'::text) AND (received_at >= ('2026-12-18 14:02:27.85+07'::timestamp with time  |
| R5b abandoned in the window (heavy) | 1 | 0.23 | 0.41 | 0.54 | Index Scan using spans_received on spans s; Index Cond: ((project_id = 'p00'::text) AND (received_at >= ('2026-12-18 14:02:27.85+07'::timestamp with time  |
| R6a usage 30d by day/model/agent, filter on ts (heavy) | 597 | 6.55 | 20.41 | 21.09 | Bitmap Heap Scan on usage; Bitmap Index Scan on usage_ts; Index Cond: ((project_id = 'p00'::text) AND (ts >= ('2026-12-18 14:02:27.85+07'::timestamp with time zone - '3 |
| R6b usage previous 30d KPIs, filter on ts (heavy) | 1 | 1.68 | 2.06 | 2.28 | Bitmap Heap Scan on usage; Bitmap Index Scan on usage_ts; Index Cond: ((project_id = 'p00'::text) AND (ts >= ('2026-12-18 14:02:27.85+07'::timestamp with time zone - '6 |
| R6a usage 90d by day/model/agent, filter on ts (heavy) | 1845 | 32.98 | 34.92 | 36.11 | Bitmap Heap Scan on usage; Bitmap Index Scan on usage_ts; Index Cond: ((project_id = 'p00'::text) AND (ts >= ('2026-12-18 14:02:27.85+07'::timestamp with time zone - '9 |
| R6b usage previous 90d KPIs, filter on ts (heavy) | 1 | 4.71 | 5.05 | 5.42 | Bitmap Heap Scan on usage; Bitmap Index Scan on usage_ts; Index Cond: ((project_id = 'p00'::text) AND (ts >= ('2026-12-18 14:02:27.85+07'::timestamp with time zone - '1 |
| R4a sessions page 1 (typical) | 51 | 9.27 | 9.52 | 9.83 | Index Scan using spans_runs on spans; Index Cond: (project_id = 'p05'::text) |
| R4b usage of the page sessions (typical) | 51 | 0.79 | 0.83 | 0.83 | Index Scan using usage_session on usage; Index Cond: ((project_id = 'p05'::text) AND (session_id = ANY ('{sess_5_235,sess_5_414,sess_c_9f50028a58604c00 |
| R4c runs without a session (typical) | 1 | 0.69 | 0.72 | 0.74 | Index Scan using spans_runs on spans; Index Cond: (project_id = 'p05'::text) |
| R5a errors 24h (typical) | 5 | 0.24 | 0.26 | 0.28 | Index Scan using spans_received on spans; Index Cond: ((project_id = 'p05'::text) AND (received_at >= ('2026-12-18 14:02:27.85+07'::timestamp with time  |
| R5a' errors 30d (typical) | 24 | 2.59 | 3.39 | 4.09 | Bitmap Heap Scan on spans; Bitmap Index Scan on spans_received; Index Cond: ((project_id = 'p05'::text) AND (received_at >= ('2026-12-18 14:02:27.85+07'::timestamp with time  |
| R5b abandoned in the window (typical) | 1 | 0.18 | 0.25 | 0.27 | Index Scan using spans_received on spans s; Index Cond: ((project_id = 'p05'::text) AND (received_at >= ('2026-12-18 14:02:27.85+07'::timestamp with time  |
| R6a usage 30d by day/model/agent, filter on ts (typical) | 635 | 3.24 | 3.50 | 3.94 | Index Scan using usage_ts on usage; Index Cond: ((project_id = 'p05'::text) AND (ts >= ('2026-12-18 14:02:27.85+07'::timestamp with time zone - '3 |
| R6b usage previous 30d KPIs, filter on ts (typical) | 1 | 0.74 | 0.83 | 0.84 | Index Scan using usage_ts on usage; Index Cond: ((project_id = 'p05'::text) AND (ts >= ('2026-12-18 14:02:27.85+07'::timestamp with time zone - '6 |
| R6a usage 90d by day/model/agent, filter on ts (typical) | 1816 | 8.79 | 9.10 | 9.19 | Bitmap Heap Scan on usage; Bitmap Index Scan on usage_ts; Index Cond: ((project_id = 'p05'::text) AND (ts >= ('2026-12-18 14:02:27.85+07'::timestamp with time zone - '9 |
| R6b usage previous 90d KPIs, filter on ts (typical) | 1 | 2.12 | 2.17 | 2.19 | Bitmap Heap Scan on usage; Bitmap Index Scan on usage_ts; Index Cond: ((project_id = 'p05'::text) AND (ts >= ('2026-12-18 14:02:27.85+07'::timestamp with time zone - '1 |
| R7a per-key health (all keys) | 0 | 0.10 | 0.12 | 0.13 | Seq Scan on project_keys k |
| R7b unknown events 30d | 0 | 0.12 | 0.17 | 0.22 | Seq Scan on unknown_events |
| R7c database size | 1 | 0.61 | 0.64 | 0.67 |  |
| R7d jobs: last run and last ok per job | 3 | 0.16 | 0.20 | 0.22 | Seq Scan on job_runs r; Seq Scan on job_runs r_1; Seq Scan on job_runs x |
| R8 projects with last event and active keys | 10 | 0.20 | 0.21 | 0.24 | Seq Scan on projects p; Index Only Scan Backward using spans_received on spans s; Index Cond: (project_id = p.id) |
| R9 delete preview: spans + usage counts (heavy) | 1 | 10.35 | 11.84 | 13.52 | Parallel Index Only Scan using spans_session on spans; Index Cond: (project_id = 'p00'::text); Index Only Scan using usage_session on usage |
