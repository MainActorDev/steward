
## X1 page 1, r3 rule (heavy)

```sql
SELECT s.span_id, s.trace_id, s.parent_span_id, s.name, CASE WHEN s.status = 'open' THEN CASE WHEN s.received_at >= $2::timestamptz - interval '24 hours' THEN 'running' ELSE 'abandoned' END ELSE s.status END AS status, s.error_code, s.agent_id, s.agent_version, s.session_id,
  s.started_at, s.ended_at, s.received_at, (s.attrs->>'hops')::int AS hops, (extract(epoch FROM s.started_at) * 1000000)::int8 AS t_us FROM spans s WHERE s.project_id = $1 AND s.kind = 'run' AND coalesce((SELECT w.kind FROM spans w WHERE w.project_id = s.project_id AND w.span_id = s.parent_span_id), 'none') NOT IN ('run', 'tool') AND NOT (s.status = 'open' AND s.received_at >= $2::timestamptz - interval '24 hours')
    ORDER BY s.started_at DESC, s.span_id ASC LIMIT 51
```

```
Limit  (cost=0.41..598.43 rows=51 width=207) (actual time=0.286..0.411 rows=51 loops=1)
  Buffers: shared hit=118
  ->  Index Scan using spans_runs on spans s  (cost=0.41..105954.66 rows=9036 width=207) (actual time=0.285..0.408 rows=51 loops=1)
        Index Cond: (project_id = 'p00'::text)
        Filter: (((status <> 'open'::text) OR (received_at < ('2026-12-18 14:02:27.85+07'::timestamp with time zone - '24:00:00'::interval))) AND (COALESCE((SubPlan 1), 'none'::text) <> ALL ('{run,tool}'::text[])))
        Rows Removed by Filter: 16
        Buffers: shared hit=118
        SubPlan 1
          ->  Index Scan using spans_pkey on spans w  (cost=0.43..8.45 rows=1 width=5) (actual time=0.001..0.001 rows=0 loops=65)
                Index Cond: ((project_id = s.project_id) AND (span_id = s.parent_span_id))
                Buffers: shared hit=56
Planning:
  Buffers: shared hit=49 read=2
Planning Time: 0.506 ms
Execution Time: 0.655 ms
```

## X1 older after 2,000 runs, r2 OR-form keyset (heavy)

```sql
SELECT s.span_id, s.trace_id, s.parent_span_id, s.name, CASE WHEN s.status = 'open' THEN CASE WHEN s.received_at >= $2::timestamptz - interval '24 hours' THEN 'running' ELSE 'abandoned' END ELSE s.status END AS status, s.error_code, s.agent_id, s.agent_version, s.session_id,
  s.started_at, s.ended_at, s.received_at, (s.attrs->>'hops')::int AS hops, (extract(epoch FROM s.started_at) * 1000000)::int8 AS t_us FROM spans s WHERE s.project_id = $1 AND s.kind = 'run' AND coalesce((SELECT w.kind FROM spans w WHERE w.project_id = s.project_id AND w.span_id = s.parent_span_id), 'none') NOT IN ('run', 'tool') AND NOT (s.status = 'open' AND s.received_at >= $2::timestamptz - interval '24 hours')
    AND (s.started_at < (timestamptz 'epoch' + $3::int8 * interval '1 microsecond') OR (s.started_at = (timestamptz 'epoch' + $3::int8 * interval '1 microsecond') AND s.span_id > $4))
    ORDER BY s.started_at DESC, s.span_id ASC LIMIT 51
```

```
Limit  (cost=0.41..1328.13 rows=51 width=207) (actual time=1.110..3.557 rows=51 loops=1)
  Buffers: shared hit=2376 read=15
  ->  Index Scan using spans_runs on spans s  (cost=0.41..105957.01 rows=4070 width=207) (actual time=1.110..3.554 rows=51 loops=1)
        Index Cond: (project_id = 'p00'::text)
        Filter: (((status <> 'open'::text) OR (received_at < ('2026-12-18 14:02:27.85+07'::timestamp with time zone - '24:00:00'::interval))) AND ((started_at < ('1970-01-01 07:00:00+07'::timestamp with time zone + '494531:46:17.115401'::interval)) OR ((started_at = ('1970-01-01 07:00:00+07'::timestamp with time zone + '494531:46:17.115401'::interval)) AND (span_id > '345942c28a3876cd'::text))) AND (COALESCE((SubPlan 1), 'none'::text) <> ALL ('{run,tool}'::text[])))
        Rows Removed by Filter: 2443
        Buffers: shared hit=2376 read=15
        SubPlan 1
          ->  Index Scan using spans_pkey on spans w  (cost=0.43..8.45 rows=1 width=5) (actual time=0.035..0.035 rows=0 loops=67)
                Index Cond: ((project_id = s.project_id) AND (span_id = s.parent_span_id))
                Buffers: shared hit=49 read=15
Planning:
  Buffers: shared hit=6
Planning Time: 0.147 ms
Execution Time: 3.575 ms
```

## X1 older after 2,000 runs, bounded keyset (heavy)

```sql
SELECT s.span_id, s.trace_id, s.parent_span_id, s.name, CASE WHEN s.status = 'open' THEN CASE WHEN s.received_at >= $2::timestamptz - interval '24 hours' THEN 'running' ELSE 'abandoned' END ELSE s.status END AS status, s.error_code, s.agent_id, s.agent_version, s.session_id,
  s.started_at, s.ended_at, s.received_at, (s.attrs->>'hops')::int AS hops, (extract(epoch FROM s.started_at) * 1000000)::int8 AS t_us FROM spans s WHERE s.project_id = $1 AND s.kind = 'run' AND coalesce((SELECT w.kind FROM spans w WHERE w.project_id = s.project_id AND w.span_id = s.parent_span_id), 'none') NOT IN ('run', 'tool') AND NOT (s.status = 'open' AND s.received_at >= $2::timestamptz - interval '24 hours')
    AND s.started_at <= (timestamptz 'epoch' + $3::int8 * interval '1 microsecond') AND (s.started_at < (timestamptz 'epoch' + $3::int8 * interval '1 microsecond') OR (s.started_at = (timestamptz 'epoch' + $3::int8 * interval '1 microsecond') AND s.span_id > $4))
    ORDER BY s.started_at DESC, s.span_id ASC LIMIT 51
```

```
Limit  (cost=0.42..1342.54 rows=51 width=207) (actual time=0.010..0.121 rows=51 loops=1)
  Buffers: shared hit=127
  ->  Index Scan using spans_runs on spans s  (cost=0.42..48238.01 rows=1833 width=207) (actual time=0.010..0.118 rows=51 loops=1)
        Index Cond: ((project_id = 'p00'::text) AND (started_at <= ('1970-01-01 07:00:00+07'::timestamp with time zone + '494531:46:17.115401'::interval)))
        Filter: (((status <> 'open'::text) OR (received_at < ('2026-12-18 14:02:27.85+07'::timestamp with time zone - '24:00:00'::interval))) AND ((started_at < ('1970-01-01 07:00:00+07'::timestamp with time zone + '494531:46:17.115401'::interval)) OR ((started_at = ('1970-01-01 07:00:00+07'::timestamp with time zone + '494531:46:17.115401'::interval)) AND (span_id > '345942c28a3876cd'::text))) AND (COALESCE((SubPlan 1), 'none'::text) <> ALL ('{run,tool}'::text[])))
        Rows Removed by Filter: 17
        Buffers: shared hit=127
        SubPlan 1
          ->  Index Scan using spans_pkey on spans w  (cost=0.43..8.45 rows=1 width=5) (actual time=0.001..0.001 rows=0 loops=67)
                Index Cond: ((project_id = s.project_id) AND (span_id = s.parent_span_id))
                Buffers: shared hit=64
Planning:
  Buffers: shared hit=8
Planning Time: 0.084 ms
Execution Time: 0.130 ms
```

## X1 newer from the 2,000th run, bounded keyset (heavy)

```sql
SELECT s.span_id, s.trace_id, s.parent_span_id, s.name, CASE WHEN s.status = 'open' THEN CASE WHEN s.received_at >= $2::timestamptz - interval '24 hours' THEN 'running' ELSE 'abandoned' END ELSE s.status END AS status, s.error_code, s.agent_id, s.agent_version, s.session_id,
  s.started_at, s.ended_at, s.received_at, (s.attrs->>'hops')::int AS hops, (extract(epoch FROM s.started_at) * 1000000)::int8 AS t_us FROM spans s WHERE s.project_id = $1 AND s.kind = 'run' AND coalesce((SELECT w.kind FROM spans w WHERE w.project_id = s.project_id AND w.span_id = s.parent_span_id), 'none') NOT IN ('run', 'tool') AND NOT (s.status = 'open' AND s.received_at >= $2::timestamptz - interval '24 hours')
    AND s.started_at >= (timestamptz 'epoch' + $3::int8 * interval '1 microsecond') AND (s.started_at > (timestamptz 'epoch' + $3::int8 * interval '1 microsecond') OR (s.started_at = (timestamptz 'epoch' + $3::int8 * interval '1 microsecond') AND s.span_id < $4))
    ORDER BY s.started_at ASC, s.span_id DESC LIMIT 51
```

```
Limit  (cost=0.42..1098.38 rows=51 width=207) (actual time=0.008..0.156 rows=51 loops=1)
  Buffers: shared hit=116
  ->  Index Scan Backward using spans_runs on spans s  (cost=0.42..58752.00 rows=2729 width=207) (actual time=0.007..0.153 rows=51 loops=1)
        Index Cond: ((project_id = 'p00'::text) AND (started_at >= ('1970-01-01 07:00:00+07'::timestamp with time zone + '494531:46:17.115401'::interval)))
        Filter: (((status <> 'open'::text) OR (received_at < ('2026-12-18 14:02:27.85+07'::timestamp with time zone - '24:00:00'::interval))) AND ((started_at > ('1970-01-01 07:00:00+07'::timestamp with time zone + '494531:46:17.115401'::interval)) OR ((started_at = ('1970-01-01 07:00:00+07'::timestamp with time zone + '494531:46:17.115401'::interval)) AND (span_id < '345942c28a3876cd'::text))) AND (COALESCE((SubPlan 1), 'none'::text) <> ALL ('{run,tool}'::text[])))
        Rows Removed by Filter: 11
        Buffers: shared hit=116
        SubPlan 1
          ->  Index Scan using spans_pkey on spans w  (cost=0.43..8.45 rows=1 width=5) (actual time=0.001..0.001 rows=0 loops=61)
                Index Cond: ((project_id = s.project_id) AND (span_id = s.parent_span_id))
                Buffers: shared hit=52
Planning:
  Buffers: shared hit=8
Planning Time: 0.083 ms
Execution Time: 0.165 ms
```

## X1 status error,abandoned, r3 rule (heavy)

```sql
SELECT s.span_id, s.trace_id, s.parent_span_id, s.name, CASE WHEN s.status = 'open' THEN CASE WHEN s.received_at >= $2::timestamptz - interval '24 hours' THEN 'running' ELSE 'abandoned' END ELSE s.status END AS status, s.error_code, s.agent_id, s.agent_version, s.session_id,
  s.started_at, s.ended_at, s.received_at, (s.attrs->>'hops')::int AS hops, (extract(epoch FROM s.started_at) * 1000000)::int8 AS t_us FROM spans s WHERE s.project_id = $1 AND s.kind = 'run' AND coalesce((SELECT w.kind FROM spans w WHERE w.project_id = s.project_id AND w.span_id = s.parent_span_id), 'none') NOT IN ('run', 'tool') AND NOT (s.status = 'open' AND s.received_at >= $2::timestamptz - interval '24 hours')
    AND (s.status = ANY($3) OR ('abandoned' = ANY($3) AND s.status = 'open' AND s.received_at < $2::timestamptz - interval '24 hours'))
    ORDER BY s.started_at DESC, s.span_id ASC LIMIT 51
```

```
Limit  (cost=0.41..26991.32 rows=51 width=207) (actual time=0.015..0.314 rows=51 loops=1)
  Buffers: shared hit=776
  ->  Index Scan using spans_runs on spans s  (cost=0.41..105847.12 rows=200 width=207) (actual time=0.015..0.312 rows=51 loops=1)
        Index Cond: (project_id = 'p00'::text)
        Filter: (((status <> 'open'::text) OR (received_at < ('2026-12-18 14:02:27.85+07'::timestamp with time zone - '24:00:00'::interval))) AND ((status = ANY ('{error,abandoned}'::text[])) OR ((status = 'open'::text) AND (received_at < ('2026-12-18 14:02:27.85+07'::timestamp with time zone - '24:00:00'::interval)))) AND (COALESCE((SubPlan 1), 'none'::text) <> ALL ('{run,tool}'::text[])))
        Rows Removed by Filter: 779
        Buffers: shared hit=776
        SubPlan 1
          ->  Index Scan using spans_pkey on spans w  (cost=0.43..8.45 rows=1 width=5) (actual time=0.000..0.000 rows=0 loops=51)
                Index Cond: ((project_id = s.project_id) AND (span_id = s.parent_span_id))
                Buffers: shared hit=4
Planning Time: 0.055 ms
Execution Time: 0.322 ms
```

## X1 q no match, r3 rule (heavy)

```sql
SELECT s.span_id, s.trace_id, s.parent_span_id, s.name, CASE WHEN s.status = 'open' THEN CASE WHEN s.received_at >= $2::timestamptz - interval '24 hours' THEN 'running' ELSE 'abandoned' END ELSE s.status END AS status, s.error_code, s.agent_id, s.agent_version, s.session_id,
  s.started_at, s.ended_at, s.received_at, (s.attrs->>'hops')::int AS hops, (extract(epoch FROM s.started_at) * 1000000)::int8 AS t_us FROM spans s WHERE s.project_id = $1 AND s.kind = 'run' AND coalesce((SELECT w.kind FROM spans w WHERE w.project_id = s.project_id AND w.span_id = s.parent_span_id), 'none') NOT IN ('run', 'tool') AND NOT (s.status = 'open' AND s.received_at >= $2::timestamptz - interval '24 hours')
    AND (strpos(lower(s.span_id), lower($3)) > 0 OR strpos(lower(coalesce(s.session_id, '')), lower($3)) > 0 OR strpos(lower(coalesce(s.agent_id, '')), lower($3)) > 0)
    ORDER BY s.started_at DESC, s.span_id ASC LIMIT 51
```

```
Limit  (cost=0.41..851.48 rows=51 width=207) (actual time=8.678..8.678 rows=0 loops=1)
  Buffers: shared hit=4040 read=59
  ->  Index Scan using spans_runs on spans s  (cost=0.41..106099.76 rows=6358 width=207) (actual time=8.678..8.678 rows=0 loops=1)
        Index Cond: (project_id = 'p00'::text)
        Filter: (((status <> 'open'::text) OR (received_at < ('2026-12-18 14:02:27.85+07'::timestamp with time zone - '24:00:00'::interval))) AND ((strpos(lower(span_id), 'zzzz'::text) > 0) OR (strpos(lower(COALESCE(session_id, ''::text)), 'zzzz'::text) > 0) OR (strpos(lower(COALESCE(agent_id, ''::text)), 'zzzz'::text) > 0)) AND (COALESCE((SubPlan 1), 'none'::text) <> ALL ('{run,tool}'::text[])))
        Rows Removed by Filter: 4374
        Buffers: shared hit=4040 read=59
        SubPlan 1
          ->  Index Scan using spans_pkey on spans w  (cost=0.43..8.45 rows=1 width=5) (never executed)
                Index Cond: ((project_id = s.project_id) AND (span_id = s.parent_span_id))
Planning Time: 0.058 ms
Execution Time: 8.686 ms
```

## X2 running now, r3 rule (heavy)

```sql
SELECT s.span_id, s.trace_id, s.parent_span_id, s.name, CASE WHEN s.status = 'open' THEN CASE WHEN s.received_at >= $2::timestamptz - interval '24 hours' THEN 'running' ELSE 'abandoned' END ELSE s.status END AS status, s.error_code, s.agent_id, s.agent_version, s.session_id,
  s.started_at, s.ended_at, s.received_at, (s.attrs->>'hops')::int AS hops, (extract(epoch FROM s.started_at) * 1000000)::int8 AS t_us FROM spans s WHERE s.project_id = $1 AND s.kind = 'run' AND coalesce((SELECT w.kind FROM spans w WHERE w.project_id = s.project_id AND w.span_id = s.parent_span_id), 'none') NOT IN ('run', 'tool')
    AND s.status = 'open' AND s.received_at >= $2::timestamptz - interval '24 hours' ORDER BY s.started_at DESC, s.span_id LIMIT 51
```

```
Limit  (cost=11088.33..11088.34 rows=1 width=207) (actual time=4.855..4.856 rows=2 loops=1)
  Buffers: shared hit=19 read=34
  ->  Sort  (cost=11088.33..11088.34 rows=1 width=207) (actual time=4.855..4.855 rows=2 loops=1)
        Sort Key: s.started_at DESC, s.span_id
        Sort Method: quicksort  Memory: 25kB
        Buffers: shared hit=19 read=34
        ->  Index Scan using spans_received on spans s  (cost=0.43..11088.32 rows=1 width=207) (actual time=3.038..4.314 rows=2 loops=1)
              Index Cond: ((project_id = 'p00'::text) AND (received_at >= ('2026-12-18 14:02:27.85+07'::timestamp with time zone - '24:00:00'::interval)))
              Filter: ((kind = 'run'::text) AND (status = 'open'::text) AND (COALESCE((SubPlan 1), 'none'::text) <> ALL ('{run,tool}'::text[])))
              Rows Removed by Filter: 432
              Buffers: shared hit=13 read=34
              SubPlan 1
                ->  Index Scan using spans_pkey on spans w  (cost=0.43..8.45 rows=1 width=5) (actual time=0.002..0.002 rows=0 loops=2)
                      Index Cond: ((project_id = s.project_id) AND (span_id = s.parent_span_id))
Planning Time: 0.050 ms
Execution Time: 4.864 ms
```

## X1 page 1, r3 rule (typical)

```sql
SELECT s.span_id, s.trace_id, s.parent_span_id, s.name, CASE WHEN s.status = 'open' THEN CASE WHEN s.received_at >= $2::timestamptz - interval '24 hours' THEN 'running' ELSE 'abandoned' END ELSE s.status END AS status, s.error_code, s.agent_id, s.agent_version, s.session_id,
  s.started_at, s.ended_at, s.received_at, (s.attrs->>'hops')::int AS hops, (extract(epoch FROM s.started_at) * 1000000)::int8 AS t_us FROM spans s WHERE s.project_id = $1 AND s.kind = 'run' AND coalesce((SELECT w.kind FROM spans w WHERE w.project_id = s.project_id AND w.span_id = s.parent_span_id), 'none') NOT IN ('run', 'tool') AND NOT (s.status = 'open' AND s.received_at >= $2::timestamptz - interval '24 hours')
    ORDER BY s.started_at DESC, s.span_id ASC LIMIT 51
```

```
Limit  (cost=0.41..605.10 rows=51 width=207) (actual time=0.012..0.118 rows=51 loops=1)
  Buffers: shared hit=109
  ->  Index Scan using spans_runs on spans s  (cost=0.41..44664.30 rows=3767 width=207) (actual time=0.012..0.116 rows=51 loops=1)
        Index Cond: (project_id = 'p05'::text)
        Filter: (((status <> 'open'::text) OR (received_at < ('2026-12-18 14:02:27.85+07'::timestamp with time zone - '24:00:00'::interval))) AND (COALESCE((SubPlan 1), 'none'::text) <> ALL ('{run,tool}'::text[])))
        Rows Removed by Filter: 14
        Buffers: shared hit=109
        SubPlan 1
          ->  Index Scan using spans_pkey on spans w  (cost=0.43..8.45 rows=1 width=5) (actual time=0.001..0.001 rows=0 loops=63)
                Index Cond: ((project_id = s.project_id) AND (span_id = s.parent_span_id))
                Buffers: shared hit=48
Planning Time: 0.081 ms
Execution Time: 0.129 ms
```

## X1 older after 2,000 runs, r2 OR-form keyset (typical)

```sql
SELECT s.span_id, s.trace_id, s.parent_span_id, s.name, CASE WHEN s.status = 'open' THEN CASE WHEN s.received_at >= $2::timestamptz - interval '24 hours' THEN 'running' ELSE 'abandoned' END ELSE s.status END AS status, s.error_code, s.agent_id, s.agent_version, s.session_id,
  s.started_at, s.ended_at, s.received_at, (s.attrs->>'hops')::int AS hops, (extract(epoch FROM s.started_at) * 1000000)::int8 AS t_us FROM spans s WHERE s.project_id = $1 AND s.kind = 'run' AND coalesce((SELECT w.kind FROM spans w WHERE w.project_id = s.project_id AND w.span_id = s.parent_span_id), 'none') NOT IN ('run', 'tool') AND NOT (s.status = 'open' AND s.received_at >= $2::timestamptz - interval '24 hours')
    AND (s.started_at < (timestamptz 'epoch' + $3::int8 * interval '1 microsecond') OR (s.started_at = (timestamptz 'epoch' + $3::int8 * interval '1 microsecond') AND s.span_id > $4))
    ORDER BY s.started_at DESC, s.span_id ASC LIMIT 51
```

```
Limit  (cost=0.41..1327.88 rows=51 width=207) (actual time=0.945..2.678 rows=51 loops=1)
  Buffers: shared hit=2336 read=15
  ->  Index Scan using spans_runs on spans s  (cost=0.41..44665.71 rows=1716 width=207) (actual time=0.945..2.676 rows=51 loops=1)
        Index Cond: (project_id = 'p05'::text)
        Filter: (((status <> 'open'::text) OR (received_at < ('2026-12-18 14:02:27.85+07'::timestamp with time zone - '24:00:00'::interval))) AND ((started_at < ('1970-01-01 07:00:00+07'::timestamp with time zone + '494572:57:44.95733'::interval)) OR ((started_at = ('1970-01-01 07:00:00+07'::timestamp with time zone + '494572:57:44.95733'::interval)) AND (span_id > '3657390207692953'::text))) AND (COALESCE((SubPlan 1), 'none'::text) <> ALL ('{run,tool}'::text[])))
        Rows Removed by Filter: 2425
        Buffers: shared hit=2336 read=15
        SubPlan 1
          ->  Index Scan using spans_pkey on spans w  (cost=0.43..8.45 rows=1 width=5) (actual time=0.030..0.030 rows=0 loops=65)
                Index Cond: ((project_id = s.project_id) AND (span_id = s.parent_span_id))
                Buffers: shared hit=50 read=14
Planning Time: 0.069 ms
Execution Time: 2.686 ms
```

## X1 older after 2,000 runs, bounded keyset (typical)

```sql
SELECT s.span_id, s.trace_id, s.parent_span_id, s.name, CASE WHEN s.status = 'open' THEN CASE WHEN s.received_at >= $2::timestamptz - interval '24 hours' THEN 'running' ELSE 'abandoned' END ELSE s.status END AS status, s.error_code, s.agent_id, s.agent_version, s.session_id,
  s.started_at, s.ended_at, s.received_at, (s.attrs->>'hops')::int AS hops, (extract(epoch FROM s.started_at) * 1000000)::int8 AS t_us FROM spans s WHERE s.project_id = $1 AND s.kind = 'run' AND coalesce((SELECT w.kind FROM spans w WHERE w.project_id = s.project_id AND w.span_id = s.parent_span_id), 'none') NOT IN ('run', 'tool') AND NOT (s.status = 'open' AND s.received_at >= $2::timestamptz - interval '24 hours')
    AND s.started_at <= (timestamptz 'epoch' + $3::int8 * interval '1 microsecond') AND (s.started_at < (timestamptz 'epoch' + $3::int8 * interval '1 microsecond') OR (s.started_at = (timestamptz 'epoch' + $3::int8 * interval '1 microsecond') AND s.span_id > $4))
    ORDER BY s.started_at DESC, s.span_id ASC LIMIT 51
```

```
Limit  (cost=0.42..1333.50 rows=51 width=207) (actual time=0.013..0.119 rows=51 loops=1)
  Buffers: shared hit=127
  ->  Index Scan using spans_runs on spans s  (cost=0.42..20440.99 rows=782 width=207) (actual time=0.013..0.116 rows=51 loops=1)
        Index Cond: ((project_id = 'p05'::text) AND (started_at <= ('1970-01-01 07:00:00+07'::timestamp with time zone + '494572:57:44.95733'::interval)))
        Filter: (((status <> 'open'::text) OR (received_at < ('2026-12-18 14:02:27.85+07'::timestamp with time zone - '24:00:00'::interval))) AND ((started_at < ('1970-01-01 07:00:00+07'::timestamp with time zone + '494572:57:44.95733'::interval)) OR ((started_at = ('1970-01-01 07:00:00+07'::timestamp with time zone + '494572:57:44.95733'::interval)) AND (span_id > '3657390207692953'::text))) AND (COALESCE((SubPlan 1), 'none'::text) <> ALL ('{run,tool}'::text[])))
        Rows Removed by Filter: 15
        Buffers: shared hit=127
        SubPlan 1
          ->  Index Scan using spans_pkey on spans w  (cost=0.43..8.45 rows=1 width=5) (actual time=0.001..0.001 rows=0 loops=65)
                Index Cond: ((project_id = s.project_id) AND (span_id = s.parent_span_id))
                Buffers: shared hit=64
Planning Time: 0.068 ms
Execution Time: 0.127 ms
```

## X1 newer from the 2,000th run, bounded keyset (typical)

```sql
SELECT s.span_id, s.trace_id, s.parent_span_id, s.name, CASE WHEN s.status = 'open' THEN CASE WHEN s.received_at >= $2::timestamptz - interval '24 hours' THEN 'running' ELSE 'abandoned' END ELSE s.status END AS status, s.error_code, s.agent_id, s.agent_version, s.session_id,
  s.started_at, s.ended_at, s.received_at, (s.attrs->>'hops')::int AS hops, (extract(epoch FROM s.started_at) * 1000000)::int8 AS t_us FROM spans s WHERE s.project_id = $1 AND s.kind = 'run' AND coalesce((SELECT w.kind FROM spans w WHERE w.project_id = s.project_id AND w.span_id = s.parent_span_id), 'none') NOT IN ('run', 'tool') AND NOT (s.status = 'open' AND s.received_at >= $2::timestamptz - interval '24 hours')
    AND s.started_at >= (timestamptz 'epoch' + $3::int8 * interval '1 microsecond') AND (s.started_at > (timestamptz 'epoch' + $3::int8 * interval '1 microsecond') OR (s.started_at = (timestamptz 'epoch' + $3::int8 * interval '1 microsecond') AND s.span_id < $4))
    ORDER BY s.started_at ASC, s.span_id DESC LIMIT 51
```

```
Limit  (cost=0.42..1115.54 rows=51 width=207) (actual time=0.009..0.118 rows=51 loops=1)
  Buffers: shared hit=103
  ->  Index Scan Backward using spans_runs on spans s  (cost=0.42..24423.79 rows=1117 width=207) (actual time=0.008..0.116 rows=51 loops=1)
        Index Cond: ((project_id = 'p05'::text) AND (started_at >= ('1970-01-01 07:00:00+07'::timestamp with time zone + '494572:57:44.95733'::interval)))
        Filter: (((status <> 'open'::text) OR (received_at < ('2026-12-18 14:02:27.85+07'::timestamp with time zone - '24:00:00'::interval))) AND ((started_at > ('1970-01-01 07:00:00+07'::timestamp with time zone + '494572:57:44.95733'::interval)) OR ((started_at = ('1970-01-01 07:00:00+07'::timestamp with time zone + '494572:57:44.95733'::interval)) AND (span_id < '3657390207692953'::text))) AND (COALESCE((SubPlan 1), 'none'::text) <> ALL ('{run,tool}'::text[])))
        Rows Removed by Filter: 11
        Buffers: shared hit=103
        SubPlan 1
          ->  Index Scan using spans_pkey on spans w  (cost=0.43..8.45 rows=1 width=5) (actual time=0.001..0.001 rows=0 loops=61)
                Index Cond: ((project_id = s.project_id) AND (span_id = s.parent_span_id))
                Buffers: shared hit=40
Planning Time: 0.068 ms
Execution Time: 0.126 ms
```

## X1 status error,abandoned, r3 rule (typical)

```sql
SELECT s.span_id, s.trace_id, s.parent_span_id, s.name, CASE WHEN s.status = 'open' THEN CASE WHEN s.received_at >= $2::timestamptz - interval '24 hours' THEN 'running' ELSE 'abandoned' END ELSE s.status END AS status, s.error_code, s.agent_id, s.agent_version, s.session_id,
  s.started_at, s.ended_at, s.received_at, (s.attrs->>'hops')::int AS hops, (extract(epoch FROM s.started_at) * 1000000)::int8 AS t_us FROM spans s WHERE s.project_id = $1 AND s.kind = 'run' AND coalesce((SELECT w.kind FROM spans w WHERE w.project_id = s.project_id AND w.span_id = s.parent_span_id), 'none') NOT IN ('run', 'tool') AND NOT (s.status = 'open' AND s.received_at >= $2::timestamptz - interval '24 hours')
    AND (s.status = ANY($3) OR ('abandoned' = ANY($3) AND s.status = 'open' AND s.received_at < $2::timestamptz - interval '24 hours'))
    ORDER BY s.started_at DESC, s.span_id ASC LIMIT 51
```

```
Limit  (cost=0.41..27416.94 rows=51 width=207) (actual time=0.034..0.304 rows=51 loops=1)
  Buffers: shared hit=581
  ->  Index Scan using spans_runs on spans s  (cost=0.41..44619.46 rows=83 width=207) (actual time=0.034..0.302 rows=51 loops=1)
        Index Cond: (project_id = 'p05'::text)
        Filter: (((status <> 'open'::text) OR (received_at < ('2026-12-18 14:02:27.85+07'::timestamp with time zone - '24:00:00'::interval))) AND ((status = ANY ('{error,abandoned}'::text[])) OR ((status = 'open'::text) AND (received_at < ('2026-12-18 14:02:27.85+07'::timestamp with time zone - '24:00:00'::interval)))) AND (COALESCE((SubPlan 1), 'none'::text) <> ALL ('{run,tool}'::text[])))
        Rows Removed by Filter: 568
        Buffers: shared hit=581
        SubPlan 1
          ->  Index Scan using spans_pkey on spans w  (cost=0.43..8.45 rows=1 width=5) (actual time=0.000..0.000 rows=0 loops=51)
                Index Cond: ((project_id = s.project_id) AND (span_id = s.parent_span_id))
                Buffers: shared hit=4
Planning Time: 0.059 ms
Execution Time: 0.313 ms
```

## X1 q no match, r3 rule (typical)

```sql
SELECT s.span_id, s.trace_id, s.parent_span_id, s.name, CASE WHEN s.status = 'open' THEN CASE WHEN s.received_at >= $2::timestamptz - interval '24 hours' THEN 'running' ELSE 'abandoned' END ELSE s.status END AS status, s.error_code, s.agent_id, s.agent_version, s.session_id,
  s.started_at, s.ended_at, s.received_at, (s.attrs->>'hops')::int AS hops, (extract(epoch FROM s.started_at) * 1000000)::int8 AS t_us FROM spans s WHERE s.project_id = $1 AND s.kind = 'run' AND coalesce((SELECT w.kind FROM spans w WHERE w.project_id = s.project_id AND w.span_id = s.parent_span_id), 'none') NOT IN ('run', 'tool') AND NOT (s.status = 'open' AND s.received_at >= $2::timestamptz - interval '24 hours')
    AND (strpos(lower(s.span_id), lower($3)) > 0 OR strpos(lower(coalesce(s.session_id, '')), lower($3)) > 0 OR strpos(lower(coalesce(s.agent_id, '')), lower($3)) > 0)
    ORDER BY s.started_at DESC, s.span_id ASC LIMIT 51
```

```
Limit  (cost=0.41..860.82 rows=51 width=207) (actual time=3.221..3.221 rows=0 loops=1)
  Buffers: shared hit=4021 read=16
  ->  Index Scan using spans_runs on spans s  (cost=0.41..44724.80 rows=2651 width=207) (actual time=3.221..3.221 rows=0 loops=1)
        Index Cond: (project_id = 'p05'::text)
        Filter: (((status <> 'open'::text) OR (received_at < ('2026-12-18 14:02:27.85+07'::timestamp with time zone - '24:00:00'::interval))) AND ((strpos(lower(span_id), 'zzzz'::text) > 0) OR (strpos(lower(COALESCE(session_id, ''::text)), 'zzzz'::text) > 0) OR (strpos(lower(COALESCE(agent_id, ''::text)), 'zzzz'::text) > 0)) AND (COALESCE((SubPlan 1), 'none'::text) <> ALL ('{run,tool}'::text[])))
        Rows Removed by Filter: 4374
        Buffers: shared hit=4021 read=16
        SubPlan 1
          ->  Index Scan using spans_pkey on spans w  (cost=0.43..8.45 rows=1 width=5) (never executed)
                Index Cond: ((project_id = s.project_id) AND (span_id = s.parent_span_id))
Planning Time: 0.056 ms
Execution Time: 3.229 ms
```

## X2 running now, r3 rule (typical)

```sql
SELECT s.span_id, s.trace_id, s.parent_span_id, s.name, CASE WHEN s.status = 'open' THEN CASE WHEN s.received_at >= $2::timestamptz - interval '24 hours' THEN 'running' ELSE 'abandoned' END ELSE s.status END AS status, s.error_code, s.agent_id, s.agent_version, s.session_id,
  s.started_at, s.ended_at, s.received_at, (s.attrs->>'hops')::int AS hops, (extract(epoch FROM s.started_at) * 1000000)::int8 AS t_us FROM spans s WHERE s.project_id = $1 AND s.kind = 'run' AND coalesce((SELECT w.kind FROM spans w WHERE w.project_id = s.project_id AND w.span_id = s.parent_span_id), 'none') NOT IN ('run', 'tool')
    AND s.status = 'open' AND s.received_at >= $2::timestamptz - interval '24 hours' ORDER BY s.started_at DESC, s.span_id LIMIT 51
```

```
Limit  (cost=4628.70..4628.71 rows=1 width=207) (actual time=3.601..3.602 rows=2 loops=1)
  Buffers: shared hit=21 read=30
  ->  Sort  (cost=4628.70..4628.71 rows=1 width=207) (actual time=3.601..3.601 rows=2 loops=1)
        Sort Key: s.started_at DESC, s.span_id
        Sort Method: quicksort  Memory: 25kB
        Buffers: shared hit=21 read=30
        ->  Index Scan using spans_received on spans s  (cost=0.43..4628.69 rows=1 width=207) (actual time=3.338..3.591 rows=2 loops=1)
              Index Cond: ((project_id = 'p05'::text) AND (received_at >= ('2026-12-18 14:02:27.85+07'::timestamp with time zone - '24:00:00'::interval)))
              Filter: ((kind = 'run'::text) AND (status = 'open'::text) AND (COALESCE((SubPlan 1), 'none'::text) <> ALL ('{run,tool}'::text[])))
              Rows Removed by Filter: 272
              Buffers: shared hit=21 read=30
              SubPlan 1
                ->  Index Scan using spans_pkey on spans w  (cost=0.43..8.45 rows=1 width=5) (actual time=0.000..0.000 rows=0 loops=2)
                      Index Cond: ((project_id = s.project_id) AND (span_id = s.parent_span_id))
Planning Time: 0.051 ms
Execution Time: 3.610 ms
```

## M2 step 1: run spans of the shared trace + parent run id

```sql
SELECT r.span_id, p.run_id AS parent_run_id FROM spans r LEFT JOIN spans p ON p.project_id = r.project_id AND p.span_id = r.parent_span_id
  WHERE r.project_id = $1 AND r.trace_id = $2 AND r.kind = 'run'
```

```
Nested Loop Left Join  (cost=84.92..17168.27 rows=149 width=34) (actual time=0.985..5.652 rows=362 loops=1)
  Buffers: shared hit=5686
  ->  Bitmap Heap Scan on spans r  (cost=84.49..15912.10 rows=149 width=38) (actual time=0.983..5.261 rows=362 loops=1)
        Recheck Cond: ((project_id = 'p00'::text) AND (trace_id = 'shared0000000000000000000000000'::text))
        Filter: (kind = 'run'::text)
        Rows Removed by Filter: 24888
        Heap Blocks: exact=5364
        Buffers: shared hit=5390
        ->  Bitmap Index Scan on spans_trace  (cost=0.00..84.46 rows=5203 width=0) (actual time=0.551..0.552 rows=25250 loops=1)
              Index Cond: ((project_id = 'p00'::text) AND (trace_id = 'shared0000000000000000000000000'::text))
              Buffers: shared hit=26
  ->  Index Scan using spans_pkey on spans p  (cost=0.43..8.42 rows=1 width=38) (actual time=0.001..0.001 rows=0 loops=362)
        Index Cond: ((project_id = 'p00'::text) AND (span_id = r.parent_span_id))
        Buffers: shared hit=296
Planning Time: 0.168 ms
Execution Time: 5.674 ms
```

## M2 step 3: spans of the subtree run ids (shared trace)

```sql
SELECT * FROM spans WHERE project_id = $1 AND trace_id = $2 AND run_id = ANY($3::text[]) ORDER BY started_at, span_id LIMIT 5001
```

```
Limit  (cost=15905.57..15905.57 rows=1 width=320) (actual time=4.295..4.297 rows=34 loops=1)
  Buffers: shared hit=5390
  ->  Sort  (cost=15905.57..15905.57 rows=1 width=320) (actual time=4.294..4.295 rows=34 loops=1)
        Sort Key: started_at, span_id
        Sort Method: quicksort  Memory: 42kB
        Buffers: shared hit=5390
        ->  Bitmap Heap Scan on spans  (cost=84.46..15905.56 rows=1 width=320) (actual time=1.763..4.286 rows=34 loops=1)
              Recheck Cond: ((project_id = 'p00'::text) AND (trace_id = 'shared0000000000000000000000000'::text))
              Filter: (run_id = ANY ('{61cd1b4eda2c7c3a}'::text[]))
              Rows Removed by Filter: 25216
              Heap Blocks: exact=5364
              Buffers: shared hit=5390
              ->  Bitmap Index Scan on spans_trace  (cost=0.00..84.46 rows=5203 width=0) (actual time=0.467..0.467 rows=25250 loops=1)
                    Index Cond: ((project_id = 'p00'::text) AND (trace_id = 'shared0000000000000000000000000'::text))
                    Buffers: shared hit=26
Planning Time: 0.061 ms
Execution Time: 4.306 ms
```

## M1 failed model/tool spans grouped, 24 h (heavy)

```sql
SELECT kind, CASE WHEN kind = 'tool' THEN coalesce(attrs->>'tool', name) WHEN kind = 'model' THEN coalesce(attrs->'served'->>'model', attrs->>'requestedModel', name) ELSE name END AS name,
    error_code, count(*)::int AS count, count(DISTINCT run_id)::int AS runs, min(received_at) AS first_seen, max(received_at) AS last_seen, (array_agg(span_id ORDER BY received_at DESC))[1] AS sample_span
  FROM spans WHERE project_id = $1 AND received_at >= $2::timestamptz - $3::interval AND kind IN ('model', 'tool') AND status IN ('error', 'denied')
  GROUP BY 1, 2, 3 ORDER BY count DESC LIMIT 101
```

```
Limit  (cost=3073.33..3073.40 rows=25 width=105) (actual time=0.215..0.216 rows=7 loops=1)
  Buffers: shared hit=247
  ->  Sort  (cost=3073.33..3073.40 rows=25 width=105) (actual time=0.215..0.215 rows=7 loops=1)
        Sort Key: ((count(*))::integer) DESC
        Sort Method: quicksort  Memory: 25kB
        Buffers: shared hit=247
        ->  GroupAggregate  (cost=3071.38..3072.75 rows=25 width=105) (actual time=0.204..0.211 rows=7 loops=1)
              Group Key: kind, (CASE WHEN (kind = 'tool'::text) THEN COALESCE((attrs ->> 'tool'::text), name) WHEN (kind = 'model'::text) THEN COALESCE(((attrs -> 'served'::text) ->> 'model'::text), (attrs ->> 'requestedModel'::text), name) ELSE name END), error_code
              Buffers: shared hit=244
              ->  Sort  (cost=3071.38..3071.44 rows=25 width=91) (actual time=0.193..0.193 rows=10 loops=1)
                    Sort Key: kind, (CASE WHEN (kind = 'tool'::text) THEN COALESCE((attrs ->> 'tool'::text), name) WHEN (kind = 'model'::text) THEN COALESCE(((attrs -> 'served'::text) ->> 'model'::text), (attrs ->> 'requestedModel'::text), name) ELSE name END), error_code, run_id
                    Sort Method: quicksort  Memory: 25kB
                    Buffers: shared hit=244
                    ->  Index Scan using spans_received on spans  (cost=0.43..3070.80 rows=25 width=91) (actual time=0.020..0.182 rows=10 loops=1)
                          Index Cond: ((project_id = 'p00'::text) AND (received_at >= ('2026-12-18 14:02:27.85+07'::timestamp with time zone - '24:00:00'::interval)))
                          Filter: ((kind = ANY ('{model,tool}'::text[])) AND (status = ANY ('{error,denied}'::text[])))
                          Rows Removed by Filter: 424
                          Buffers: shared hit=244
Planning:
  Buffers: shared hit=31
Planning Time: 0.102 ms
Execution Time: 0.230 ms
```

## M1 failed model/tool spans grouped, 30 d (heavy)

```sql
SELECT kind, CASE WHEN kind = 'tool' THEN coalesce(attrs->>'tool', name) WHEN kind = 'model' THEN coalesce(attrs->'served'->>'model', attrs->>'requestedModel', name) ELSE name END AS name,
    error_code, count(*)::int AS count, count(DISTINCT run_id)::int AS runs, min(received_at) AS first_seen, max(received_at) AS last_seen, (array_agg(span_id ORDER BY received_at DESC))[1] AS sample_span
  FROM spans WHERE project_id = $1 AND received_at >= $2::timestamptz - $3::interval AND kind IN ('model', 'tool') AND status IN ('error', 'denied')
  GROUP BY 1, 2, 3 ORDER BY count DESC LIMIT 101
```

```
Limit  (cost=50287.29..50287.54 rows=101 width=105) (actual time=10.884..10.886 rows=22 loops=1)
  Buffers: shared hit=6967
  ->  Sort  (cost=50287.29..50289.06 rows=708 width=105) (actual time=10.884..10.885 rows=22 loops=1)
        Sort Key: ((count(*))::integer) DESC
        Sort Method: quicksort  Memory: 27kB
        Buffers: shared hit=6967
        ->  GroupAggregate  (cost=50220.81..50260.18 rows=708 width=105) (actual time=10.681..10.880 rows=22 loops=1)
              Group Key: kind, (CASE WHEN (kind = 'tool'::text) THEN COALESCE((attrs ->> 'tool'::text), name) WHEN (kind = 'model'::text) THEN COALESCE(((attrs -> 'served'::text) ->> 'model'::text), (attrs ->> 'requestedModel'::text), name) ELSE name END), error_code
              Buffers: shared hit=6967
              ->  Sort  (cost=50220.81..50222.63 rows=727 width=91) (actual time=10.661..10.676 rows=649 loops=1)
                    Sort Key: kind, (CASE WHEN (kind = 'tool'::text) THEN COALESCE((attrs ->> 'tool'::text), name) WHEN (kind = 'model'::text) THEN COALESCE(((attrs -> 'served'::text) ->> 'model'::text), (attrs ->> 'requestedModel'::text), name) ELSE name END), error_code, run_id
                    Sort Method: quicksort  Memory: 82kB
                    Buffers: shared hit=6967
                    ->  Bitmap Heap Scan on spans  (cost=423.89..50186.26 rows=727 width=91) (actual time=4.601..9.479 rows=649 loops=1)
                          Recheck Cond: ((project_id = 'p00'::text) AND (received_at >= ('2026-12-18 14:02:27.85+07'::timestamp with time zone - '30 days'::interval)))
                          Filter: ((kind = ANY ('{model,tool}'::text[])) AND (status = ANY ('{error,denied}'::text[])))
                          Rows Removed by Filter: 25245
                          Heap Blocks: exact=6908
                          Buffers: shared hit=6967
                          ->  Bitmap Index Scan on spans_received  (cost=0.00..423.71 rows=27128 width=0) (actual time=1.020..1.020 rows=50753 loops=1)
                                Index Cond: ((project_id = 'p00'::text) AND (received_at >= ('2026-12-18 14:02:27.85+07'::timestamp with time zone - '30 days'::interval)))
                                Buffers: shared hit=59
Planning:
  Buffers: shared hit=2
Planning Time: 0.050 ms
Execution Time: 10.902 ms
```

## M1 failed runs/workflows, 24 h (heavy)

```sql
SELECT span_id, trace_id, error_code, name, received_at FROM spans
  WHERE project_id = $1 AND received_at >= $2::timestamptz - $3::interval AND kind IN ('run', 'workflow') AND status = 'error'
```

```
Index Scan using spans_received on spans  (cost=0.43..3070.42 rows=1 width=80) (actual time=0.201..0.201 rows=0 loops=1)
  Index Cond: ((project_id = 'p00'::text) AND (received_at >= ('2026-12-18 14:02:27.85+07'::timestamp with time zone - '24:00:00'::interval)))
  Filter: ((kind = ANY ('{run,workflow}'::text[])) AND (status = 'error'::text))
  Rows Removed by Filter: 434
  Buffers: shared hit=244
Planning Time: 0.065 ms
Execution Time: 0.207 ms
```
