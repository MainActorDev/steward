
## X1 page 1, r3 rule (heavy)

```sql
SELECT s.span_id, s.trace_id, s.parent_span_id, s.name, CASE WHEN s.status = 'open' THEN CASE WHEN s.received_at >= $2::timestamptz - interval '24 hours' THEN 'running' ELSE 'abandoned' END ELSE s.status END AS status, s.error_code, s.agent_id, s.agent_version, s.session_id,
  s.started_at, s.ended_at, s.received_at, (s.attrs->>'hops')::int AS hops, (extract(epoch FROM s.started_at) * 1000000)::int8 AS t_us FROM spans s WHERE s.project_id = $1 AND s.kind = 'run' AND coalesce((SELECT w.kind FROM spans w WHERE w.project_id = s.project_id AND w.span_id = s.parent_span_id), 'none') NOT IN ('run', 'tool') AND NOT (s.status = 'open' AND s.received_at >= $2::timestamptz - interval '24 hours')
    ORDER BY s.started_at DESC, s.span_id ASC LIMIT 51
```

```
Limit  (cost=0.41..598.37 rows=51 width=207) (actual time=0.211..0.338 rows=51 loops=1)
  Buffers: shared hit=118
  ->  Index Scan using spans_runs on spans s  (cost=0.41..105416.86 rows=8991 width=207) (actual time=0.210..0.336 rows=51 loops=1)
        Index Cond: (project_id = 'p00'::text)
        Filter: (((status <> 'open'::text) OR (received_at < ('2026-12-18 15:12:55.719+07'::timestamp with time zone - '24:00:00'::interval))) AND (COALESCE((SubPlan 1), 'none'::text) <> ALL ('{run,tool}'::text[])))
        Rows Removed by Filter: 16
        Buffers: shared hit=118
        SubPlan 1
          ->  Index Scan using spans_pkey on spans w  (cost=0.43..8.45 rows=1 width=5) (actual time=0.001..0.001 rows=0 loops=65)
                Index Cond: ((project_id = s.project_id) AND (span_id = s.parent_span_id))
                Buffers: shared hit=56
Planning:
  Buffers: shared hit=51 dirtied=1
Planning Time: 0.196 ms
Execution Time: 0.539 ms
```

## X1 older after 2,000 runs, r2 OR-form keyset (heavy)

```sql
SELECT s.span_id, s.trace_id, s.parent_span_id, s.name, CASE WHEN s.status = 'open' THEN CASE WHEN s.received_at >= $2::timestamptz - interval '24 hours' THEN 'running' ELSE 'abandoned' END ELSE s.status END AS status, s.error_code, s.agent_id, s.agent_version, s.session_id,
  s.started_at, s.ended_at, s.received_at, (s.attrs->>'hops')::int AS hops, (extract(epoch FROM s.started_at) * 1000000)::int8 AS t_us FROM spans s WHERE s.project_id = $1 AND s.kind = 'run' AND coalesce((SELECT w.kind FROM spans w WHERE w.project_id = s.project_id AND w.span_id = s.parent_span_id), 'none') NOT IN ('run', 'tool') AND NOT (s.status = 'open' AND s.received_at >= $2::timestamptz - interval '24 hours')
    AND (s.started_at < (timestamptz 'epoch' + $3::int8 * interval '1 microsecond') OR (s.started_at = (timestamptz 'epoch' + $3::int8 * interval '1 microsecond') AND s.span_id > $4))
    ORDER BY s.started_at DESC, s.span_id ASC LIMIT 51
```

```
Limit  (cost=0.41..1329.55 rows=51 width=207) (actual time=0.691..2.758 rows=51 loops=1)
  Buffers: shared hit=2376 read=15
  ->  Index Scan using spans_runs on spans s  (cost=0.41..105419.10 rows=4045 width=207) (actual time=0.690..2.755 rows=51 loops=1)
        Index Cond: (project_id = 'p00'::text)
        Filter: (((status <> 'open'::text) OR (received_at < ('2026-12-18 15:12:55.719+07'::timestamp with time zone - '24:00:00'::interval))) AND ((started_at < ('1970-01-01 07:00:00+07'::timestamp with time zone + '494532:56:44.984171'::interval)) OR ((started_at = ('1970-01-01 07:00:00+07'::timestamp with time zone + '494532:56:44.984171'::interval)) AND (span_id > '345942c28a3876cd'::text))) AND (COALESCE((SubPlan 1), 'none'::text) <> ALL ('{run,tool}'::text[])))
        Rows Removed by Filter: 2443
        Buffers: shared hit=2376 read=15
        SubPlan 1
          ->  Index Scan using spans_pkey on spans w  (cost=0.43..8.45 rows=1 width=5) (actual time=0.030..0.030 rows=0 loops=67)
                Index Cond: ((project_id = s.project_id) AND (span_id = s.parent_span_id))
                Buffers: shared hit=49 read=15
Planning:
  Buffers: shared hit=6
Planning Time: 0.939 ms
Execution Time: 2.768 ms
```

## X1 older after 2,000 runs, bounded keyset (heavy)

```sql
SELECT s.span_id, s.trace_id, s.parent_span_id, s.name, CASE WHEN s.status = 'open' THEN CASE WHEN s.received_at >= $2::timestamptz - interval '24 hours' THEN 'running' ELSE 'abandoned' END ELSE s.status END AS status, s.error_code, s.agent_id, s.agent_version, s.session_id,
  s.started_at, s.ended_at, s.received_at, (s.attrs->>'hops')::int AS hops, (extract(epoch FROM s.started_at) * 1000000)::int8 AS t_us FROM spans s WHERE s.project_id = $1 AND s.kind = 'run' AND coalesce((SELECT w.kind FROM spans w WHERE w.project_id = s.project_id AND w.span_id = s.parent_span_id), 'none') NOT IN ('run', 'tool') AND NOT (s.status = 'open' AND s.received_at >= $2::timestamptz - interval '24 hours')
    AND s.started_at <= (timestamptz 'epoch' + $3::int8 * interval '1 microsecond') AND (s.started_at < (timestamptz 'epoch' + $3::int8 * interval '1 microsecond') OR (s.started_at = (timestamptz 'epoch' + $3::int8 * interval '1 microsecond') AND s.span_id > $4))
    ORDER BY s.started_at DESC, s.span_id ASC LIMIT 51
```

```
Limit  (cost=0.42..1343.55 rows=51 width=207) (actual time=0.010..0.128 rows=51 loops=1)
  Buffers: shared hit=127
  ->  Index Scan using spans_runs on spans s  (cost=0.42..47931.68 rows=1820 width=207) (actual time=0.010..0.125 rows=51 loops=1)
        Index Cond: ((project_id = 'p00'::text) AND (started_at <= ('1970-01-01 07:00:00+07'::timestamp with time zone + '494532:56:44.984171'::interval)))
        Filter: (((status <> 'open'::text) OR (received_at < ('2026-12-18 15:12:55.719+07'::timestamp with time zone - '24:00:00'::interval))) AND ((started_at < ('1970-01-01 07:00:00+07'::timestamp with time zone + '494532:56:44.984171'::interval)) OR ((started_at = ('1970-01-01 07:00:00+07'::timestamp with time zone + '494532:56:44.984171'::interval)) AND (span_id > '345942c28a3876cd'::text))) AND (COALESCE((SubPlan 1), 'none'::text) <> ALL ('{run,tool}'::text[])))
        Rows Removed by Filter: 17
        Buffers: shared hit=127
        SubPlan 1
          ->  Index Scan using spans_pkey on spans w  (cost=0.43..8.45 rows=1 width=5) (actual time=0.001..0.001 rows=0 loops=67)
                Index Cond: ((project_id = s.project_id) AND (span_id = s.parent_span_id))
                Buffers: shared hit=64
Planning:
  Buffers: shared hit=8
Planning Time: 0.096 ms
Execution Time: 0.137 ms
```

## X1 newer from the 2,000th run, bounded keyset (heavy)

```sql
SELECT s.span_id, s.trace_id, s.parent_span_id, s.name, CASE WHEN s.status = 'open' THEN CASE WHEN s.received_at >= $2::timestamptz - interval '24 hours' THEN 'running' ELSE 'abandoned' END ELSE s.status END AS status, s.error_code, s.agent_id, s.agent_version, s.session_id,
  s.started_at, s.ended_at, s.received_at, (s.attrs->>'hops')::int AS hops, (extract(epoch FROM s.started_at) * 1000000)::int8 AS t_us FROM spans s WHERE s.project_id = $1 AND s.kind = 'run' AND coalesce((SELECT w.kind FROM spans w WHERE w.project_id = s.project_id AND w.span_id = s.parent_span_id), 'none') NOT IN ('run', 'tool') AND NOT (s.status = 'open' AND s.received_at >= $2::timestamptz - interval '24 hours')
    AND s.started_at >= (timestamptz 'epoch' + $3::int8 * interval '1 microsecond') AND (s.started_at > (timestamptz 'epoch' + $3::int8 * interval '1 microsecond') OR (s.started_at = (timestamptz 'epoch' + $3::int8 * interval '1 microsecond') AND s.span_id < $4))
    ORDER BY s.started_at ASC, s.span_id DESC LIMIT 51
```

```
Limit  (cost=0.42..1096.93 rows=51 width=207) (actual time=0.008..0.145 rows=51 loops=1)
  Buffers: shared hit=116
  ->  Index Scan Backward using spans_runs on spans s  (cost=0.42..58502.42 rows=2721 width=207) (actual time=0.008..0.143 rows=51 loops=1)
        Index Cond: ((project_id = 'p00'::text) AND (started_at >= ('1970-01-01 07:00:00+07'::timestamp with time zone + '494532:56:44.984171'::interval)))
        Filter: (((status <> 'open'::text) OR (received_at < ('2026-12-18 15:12:55.719+07'::timestamp with time zone - '24:00:00'::interval))) AND ((started_at > ('1970-01-01 07:00:00+07'::timestamp with time zone + '494532:56:44.984171'::interval)) OR ((started_at = ('1970-01-01 07:00:00+07'::timestamp with time zone + '494532:56:44.984171'::interval)) AND (span_id < '345942c28a3876cd'::text))) AND (COALESCE((SubPlan 1), 'none'::text) <> ALL ('{run,tool}'::text[])))
        Rows Removed by Filter: 11
        Buffers: shared hit=116
        SubPlan 1
          ->  Index Scan using spans_pkey on spans w  (cost=0.43..8.45 rows=1 width=5) (actual time=0.001..0.001 rows=0 loops=61)
                Index Cond: ((project_id = s.project_id) AND (span_id = s.parent_span_id))
                Buffers: shared hit=52
Planning:
  Buffers: shared hit=8
Planning Time: 0.093 ms
Execution Time: 0.154 ms
```

## X1 status error,abandoned, r3 rule (heavy)

```sql
SELECT s.span_id, s.trace_id, s.parent_span_id, s.name, CASE WHEN s.status = 'open' THEN CASE WHEN s.received_at >= $2::timestamptz - interval '24 hours' THEN 'running' ELSE 'abandoned' END ELSE s.status END AS status, s.error_code, s.agent_id, s.agent_version, s.session_id,
  s.started_at, s.ended_at, s.received_at, (s.attrs->>'hops')::int AS hops, (extract(epoch FROM s.started_at) * 1000000)::int8 AS t_us FROM spans s WHERE s.project_id = $1 AND s.kind = 'run' AND coalesce((SELECT w.kind FROM spans w WHERE w.project_id = s.project_id AND w.span_id = s.parent_span_id), 'none') NOT IN ('run', 'tool') AND NOT (s.status = 'open' AND s.received_at >= $2::timestamptz - interval '24 hours')
    AND (s.status = ANY($3) OR ('abandoned' = ANY($3) AND s.status = 'open' AND s.received_at < $2::timestamptz - interval '24 hours'))
    ORDER BY s.started_at DESC, s.span_id ASC LIMIT 51
```

```
Limit  (cost=0.41..23977.25 rows=51 width=207) (actual time=0.017..0.337 rows=51 loops=1)
  Buffers: shared hit=776
  ->  Index Scan using spans_runs on spans s  (cost=0.41..105310.42 rows=224 width=207) (actual time=0.017..0.335 rows=51 loops=1)
        Index Cond: (project_id = 'p00'::text)
        Filter: (((status <> 'open'::text) OR (received_at < ('2026-12-18 15:12:55.719+07'::timestamp with time zone - '24:00:00'::interval))) AND ((status = ANY ('{error,abandoned}'::text[])) OR ((status = 'open'::text) AND (received_at < ('2026-12-18 15:12:55.719+07'::timestamp with time zone - '24:00:00'::interval)))) AND (COALESCE((SubPlan 1), 'none'::text) <> ALL ('{run,tool}'::text[])))
        Rows Removed by Filter: 779
        Buffers: shared hit=776
        SubPlan 1
          ->  Index Scan using spans_pkey on spans w  (cost=0.43..8.45 rows=1 width=5) (actual time=0.000..0.000 rows=0 loops=51)
                Index Cond: ((project_id = s.project_id) AND (span_id = s.parent_span_id))
                Buffers: shared hit=4
Planning Time: 0.058 ms
Execution Time: 0.345 ms
```

## X1 q no match, r3 rule (heavy)

```sql
SELECT s.span_id, s.trace_id, s.parent_span_id, s.name, CASE WHEN s.status = 'open' THEN CASE WHEN s.received_at >= $2::timestamptz - interval '24 hours' THEN 'running' ELSE 'abandoned' END ELSE s.status END AS status, s.error_code, s.agent_id, s.agent_version, s.session_id,
  s.started_at, s.ended_at, s.received_at, (s.attrs->>'hops')::int AS hops, (extract(epoch FROM s.started_at) * 1000000)::int8 AS t_us FROM spans s WHERE s.project_id = $1 AND s.kind = 'run' AND coalesce((SELECT w.kind FROM spans w WHERE w.project_id = s.project_id AND w.span_id = s.parent_span_id), 'none') NOT IN ('run', 'tool') AND NOT (s.status = 'open' AND s.received_at >= $2::timestamptz - interval '24 hours')
    AND (strpos(lower(s.span_id), lower($3)) > 0 OR strpos(lower(coalesce(s.session_id, '')), lower($3)) > 0 OR strpos(lower(coalesce(s.agent_id, '')), lower($3)) > 0)
    ORDER BY s.started_at DESC, s.span_id ASC LIMIT 51
```

```
Limit  (cost=0.41..851.31 rows=51 width=207) (actual time=8.338..8.339 rows=0 loops=1)
  Buffers: shared hit=4040 read=59
  ->  Index Scan using spans_runs on spans s  (cost=0.41..105561.27 rows=6327 width=207) (actual time=8.337..8.339 rows=0 loops=1)
        Index Cond: (project_id = 'p00'::text)
        Filter: (((status <> 'open'::text) OR (received_at < ('2026-12-18 15:12:55.719+07'::timestamp with time zone - '24:00:00'::interval))) AND ((strpos(lower(span_id), 'zzzz'::text) > 0) OR (strpos(lower(COALESCE(session_id, ''::text)), 'zzzz'::text) > 0) OR (strpos(lower(COALESCE(agent_id, ''::text)), 'zzzz'::text) > 0)) AND (COALESCE((SubPlan 1), 'none'::text) <> ALL ('{run,tool}'::text[])))
        Rows Removed by Filter: 4374
        Buffers: shared hit=4040 read=59
        SubPlan 1
          ->  Index Scan using spans_pkey on spans w  (cost=0.43..8.45 rows=1 width=5) (never executed)
                Index Cond: ((project_id = s.project_id) AND (span_id = s.parent_span_id))
Planning Time: 0.114 ms
Execution Time: 8.352 ms
```

## X2 running now, r3 rule (heavy)

```sql
SELECT s.span_id, s.trace_id, s.parent_span_id, s.name, CASE WHEN s.status = 'open' THEN CASE WHEN s.received_at >= $2::timestamptz - interval '24 hours' THEN 'running' ELSE 'abandoned' END ELSE s.status END AS status, s.error_code, s.agent_id, s.agent_version, s.session_id,
  s.started_at, s.ended_at, s.received_at, (s.attrs->>'hops')::int AS hops, (extract(epoch FROM s.started_at) * 1000000)::int8 AS t_us FROM spans s WHERE s.project_id = $1 AND s.kind = 'run' AND coalesce((SELECT w.kind FROM spans w WHERE w.project_id = s.project_id AND w.span_id = s.parent_span_id), 'none') NOT IN ('run', 'tool')
    AND s.status = 'open' AND s.received_at >= $2::timestamptz - interval '24 hours' ORDER BY s.started_at DESC, s.span_id LIMIT 51
```

```
Limit  (cost=10229.83..10229.84 rows=1 width=207) (actual time=2.902..2.903 rows=2 loops=1)
  Buffers: shared hit=19 read=34
  ->  Sort  (cost=10229.83..10229.84 rows=1 width=207) (actual time=2.902..2.902 rows=2 loops=1)
        Sort Key: s.started_at DESC, s.span_id
        Sort Method: quicksort  Memory: 25kB
        Buffers: shared hit=19 read=34
        ->  Index Scan using spans_received on spans s  (cost=0.43..10229.82 rows=1 width=207) (actual time=1.871..2.601 rows=2 loops=1)
              Index Cond: ((project_id = 'p00'::text) AND (received_at >= ('2026-12-18 15:12:55.719+07'::timestamp with time zone - '24:00:00'::interval)))
              Filter: ((kind = 'run'::text) AND (status = 'open'::text) AND (COALESCE((SubPlan 1), 'none'::text) <> ALL ('{run,tool}'::text[])))
              Rows Removed by Filter: 432
              Buffers: shared hit=13 read=34
              SubPlan 1
                ->  Index Scan using spans_pkey on spans w  (cost=0.43..8.45 rows=1 width=5) (actual time=0.002..0.002 rows=0 loops=2)
                      Index Cond: ((project_id = s.project_id) AND (span_id = s.parent_span_id))
Planning Time: 0.076 ms
Execution Time: 2.915 ms
```

## X1 page 1, r3 rule (typical)

```sql
SELECT s.span_id, s.trace_id, s.parent_span_id, s.name, CASE WHEN s.status = 'open' THEN CASE WHEN s.received_at >= $2::timestamptz - interval '24 hours' THEN 'running' ELSE 'abandoned' END ELSE s.status END AS status, s.error_code, s.agent_id, s.agent_version, s.session_id,
  s.started_at, s.ended_at, s.received_at, (s.attrs->>'hops')::int AS hops, (extract(epoch FROM s.started_at) * 1000000)::int8 AS t_us FROM spans s WHERE s.project_id = $1 AND s.kind = 'run' AND coalesce((SELECT w.kind FROM spans w WHERE w.project_id = s.project_id AND w.span_id = s.parent_span_id), 'none') NOT IN ('run', 'tool') AND NOT (s.status = 'open' AND s.received_at >= $2::timestamptz - interval '24 hours')
    ORDER BY s.started_at DESC, s.span_id ASC LIMIT 51
```

```
Limit  (cost=0.41..604.97 rows=51 width=207) (actual time=0.016..0.130 rows=51 loops=1)
  Buffers: shared hit=109
  ->  Index Scan using spans_runs on spans s  (cost=0.41..44512.25 rows=3755 width=207) (actual time=0.016..0.128 rows=51 loops=1)
        Index Cond: (project_id = 'p05'::text)
        Filter: (((status <> 'open'::text) OR (received_at < ('2026-12-18 15:12:55.719+07'::timestamp with time zone - '24:00:00'::interval))) AND (COALESCE((SubPlan 1), 'none'::text) <> ALL ('{run,tool}'::text[])))
        Rows Removed by Filter: 14
        Buffers: shared hit=109
        SubPlan 1
          ->  Index Scan using spans_pkey on spans w  (cost=0.43..8.45 rows=1 width=5) (actual time=0.001..0.001 rows=0 loops=63)
                Index Cond: ((project_id = s.project_id) AND (span_id = s.parent_span_id))
                Buffers: shared hit=48
Planning Time: 0.097 ms
Execution Time: 0.143 ms
```

## X1 older after 2,000 runs, r2 OR-form keyset (typical)

```sql
SELECT s.span_id, s.trace_id, s.parent_span_id, s.name, CASE WHEN s.status = 'open' THEN CASE WHEN s.received_at >= $2::timestamptz - interval '24 hours' THEN 'running' ELSE 'abandoned' END ELSE s.status END AS status, s.error_code, s.agent_id, s.agent_version, s.session_id,
  s.started_at, s.ended_at, s.received_at, (s.attrs->>'hops')::int AS hops, (extract(epoch FROM s.started_at) * 1000000)::int8 AS t_us FROM spans s WHERE s.project_id = $1 AND s.kind = 'run' AND coalesce((SELECT w.kind FROM spans w WHERE w.project_id = s.project_id AND w.span_id = s.parent_span_id), 'none') NOT IN ('run', 'tool') AND NOT (s.status = 'open' AND s.received_at >= $2::timestamptz - interval '24 hours')
    AND (s.started_at < (timestamptz 'epoch' + $3::int8 * interval '1 microsecond') OR (s.started_at = (timestamptz 'epoch' + $3::int8 * interval '1 microsecond') AND s.span_id > $4))
    ORDER BY s.started_at DESC, s.span_id ASC LIMIT 51
```

```
Limit  (cost=0.41..1327.23 rows=51 width=207) (actual time=0.970..2.433 rows=51 loops=1)
  Buffers: shared hit=2336 read=15
  ->  Index Scan using spans_runs on spans s  (cost=0.41..44513.67 rows=1711 width=207) (actual time=0.970..2.431 rows=51 loops=1)
        Index Cond: (project_id = 'p05'::text)
        Filter: (((status <> 'open'::text) OR (received_at < ('2026-12-18 15:12:55.719+07'::timestamp with time zone - '24:00:00'::interval))) AND ((started_at < ('1970-01-01 07:00:00+07'::timestamp with time zone + '494574:08:12.8261'::interval)) OR ((started_at = ('1970-01-01 07:00:00+07'::timestamp with time zone + '494574:08:12.8261'::interval)) AND (span_id > '3657390207692953'::text))) AND (COALESCE((SubPlan 1), 'none'::text) <> ALL ('{run,tool}'::text[])))
        Rows Removed by Filter: 2425
        Buffers: shared hit=2336 read=15
        SubPlan 1
          ->  Index Scan using spans_pkey on spans w  (cost=0.43..8.45 rows=1 width=5) (actual time=0.025..0.025 rows=0 loops=65)
                Index Cond: ((project_id = s.project_id) AND (span_id = s.parent_span_id))
                Buffers: shared hit=50 read=14
Planning Time: 0.077 ms
Execution Time: 2.443 ms
```

## X1 older after 2,000 runs, bounded keyset (typical)

```sql
SELECT s.span_id, s.trace_id, s.parent_span_id, s.name, CASE WHEN s.status = 'open' THEN CASE WHEN s.received_at >= $2::timestamptz - interval '24 hours' THEN 'running' ELSE 'abandoned' END ELSE s.status END AS status, s.error_code, s.agent_id, s.agent_version, s.session_id,
  s.started_at, s.ended_at, s.received_at, (s.attrs->>'hops')::int AS hops, (extract(epoch FROM s.started_at) * 1000000)::int8 AS t_us FROM spans s WHERE s.project_id = $1 AND s.kind = 'run' AND coalesce((SELECT w.kind FROM spans w WHERE w.project_id = s.project_id AND w.span_id = s.parent_span_id), 'none') NOT IN ('run', 'tool') AND NOT (s.status = 'open' AND s.received_at >= $2::timestamptz - interval '24 hours')
    AND s.started_at <= (timestamptz 'epoch' + $3::int8 * interval '1 microsecond') AND (s.started_at < (timestamptz 'epoch' + $3::int8 * interval '1 microsecond') OR (s.started_at = (timestamptz 'epoch' + $3::int8 * interval '1 microsecond') AND s.span_id > $4))
    ORDER BY s.started_at DESC, s.span_id ASC LIMIT 51
```

```
Limit  (cost=0.42..1332.98 rows=51 width=207) (actual time=0.016..0.130 rows=51 loops=1)
  Buffers: shared hit=127
  ->  Index Scan using spans_runs on spans s  (cost=0.42..20380.76 rows=780 width=207) (actual time=0.016..0.127 rows=51 loops=1)
        Index Cond: ((project_id = 'p05'::text) AND (started_at <= ('1970-01-01 07:00:00+07'::timestamp with time zone + '494574:08:12.8261'::interval)))
        Filter: (((status <> 'open'::text) OR (received_at < ('2026-12-18 15:12:55.719+07'::timestamp with time zone - '24:00:00'::interval))) AND ((started_at < ('1970-01-01 07:00:00+07'::timestamp with time zone + '494574:08:12.8261'::interval)) OR ((started_at = ('1970-01-01 07:00:00+07'::timestamp with time zone + '494574:08:12.8261'::interval)) AND (span_id > '3657390207692953'::text))) AND (COALESCE((SubPlan 1), 'none'::text) <> ALL ('{run,tool}'::text[])))
        Rows Removed by Filter: 15
        Buffers: shared hit=127
        SubPlan 1
          ->  Index Scan using spans_pkey on spans w  (cost=0.43..8.45 rows=1 width=5) (actual time=0.001..0.001 rows=0 loops=65)
                Index Cond: ((project_id = s.project_id) AND (span_id = s.parent_span_id))
                Buffers: shared hit=64
Planning Time: 0.079 ms
Execution Time: 0.139 ms
```

## X1 newer from the 2,000th run, bounded keyset (typical)

```sql
SELECT s.span_id, s.trace_id, s.parent_span_id, s.name, CASE WHEN s.status = 'open' THEN CASE WHEN s.received_at >= $2::timestamptz - interval '24 hours' THEN 'running' ELSE 'abandoned' END ELSE s.status END AS status, s.error_code, s.agent_id, s.agent_version, s.session_id,
  s.started_at, s.ended_at, s.received_at, (s.attrs->>'hops')::int AS hops, (extract(epoch FROM s.started_at) * 1000000)::int8 AS t_us FROM spans s WHERE s.project_id = $1 AND s.kind = 'run' AND coalesce((SELECT w.kind FROM spans w WHERE w.project_id = s.project_id AND w.span_id = s.parent_span_id), 'none') NOT IN ('run', 'tool') AND NOT (s.status = 'open' AND s.received_at >= $2::timestamptz - interval '24 hours')
    AND s.started_at >= (timestamptz 'epoch' + $3::int8 * interval '1 microsecond') AND (s.started_at > (timestamptz 'epoch' + $3::int8 * interval '1 microsecond') OR (s.started_at = (timestamptz 'epoch' + $3::int8 * interval '1 microsecond') AND s.span_id < $4))
    ORDER BY s.started_at ASC, s.span_id DESC LIMIT 51
```

```
Limit  (cost=0.42..1115.52 rows=51 width=207) (actual time=0.021..0.263 rows=51 loops=1)
  Buffers: shared hit=103
  ->  Index Scan Backward using spans_runs on spans s  (cost=0.42..24335.78 rows=1113 width=207) (actual time=0.020..0.260 rows=51 loops=1)
        Index Cond: ((project_id = 'p05'::text) AND (started_at >= ('1970-01-01 07:00:00+07'::timestamp with time zone + '494574:08:12.8261'::interval)))
        Filter: (((status <> 'open'::text) OR (received_at < ('2026-12-18 15:12:55.719+07'::timestamp with time zone - '24:00:00'::interval))) AND ((started_at > ('1970-01-01 07:00:00+07'::timestamp with time zone + '494574:08:12.8261'::interval)) OR ((started_at = ('1970-01-01 07:00:00+07'::timestamp with time zone + '494574:08:12.8261'::interval)) AND (span_id < '3657390207692953'::text))) AND (COALESCE((SubPlan 1), 'none'::text) <> ALL ('{run,tool}'::text[])))
        Rows Removed by Filter: 11
        Buffers: shared hit=103
        SubPlan 1
          ->  Index Scan using spans_pkey on spans w  (cost=0.43..8.45 rows=1 width=5) (actual time=0.002..0.002 rows=0 loops=61)
                Index Cond: ((project_id = s.project_id) AND (span_id = s.parent_span_id))
                Buffers: shared hit=40
Planning Time: 0.135 ms
Execution Time: 0.277 ms
```

## X1 status error,abandoned, r3 rule (typical)

```sql
SELECT s.span_id, s.trace_id, s.parent_span_id, s.name, CASE WHEN s.status = 'open' THEN CASE WHEN s.received_at >= $2::timestamptz - interval '24 hours' THEN 'running' ELSE 'abandoned' END ELSE s.status END AS status, s.error_code, s.agent_id, s.agent_version, s.session_id,
  s.started_at, s.ended_at, s.received_at, (s.attrs->>'hops')::int AS hops, (extract(epoch FROM s.started_at) * 1000000)::int8 AS t_us FROM spans s WHERE s.project_id = $1 AND s.kind = 'run' AND coalesce((SELECT w.kind FROM spans w WHERE w.project_id = s.project_id AND w.span_id = s.parent_span_id), 'none') NOT IN ('run', 'tool') AND NOT (s.status = 'open' AND s.received_at >= $2::timestamptz - interval '24 hours')
    AND (s.status = ANY($3) OR ('abandoned' = ANY($3) AND s.status = 'open' AND s.received_at < $2::timestamptz - interval '24 hours'))
    ORDER BY s.started_at DESC, s.span_id ASC LIMIT 51
```

```
Limit  (cost=0.41..24126.34 rows=51 width=207) (actual time=0.029..0.300 rows=51 loops=1)
  Buffers: shared hit=581
  ->  Index Scan using spans_runs on spans s  (cost=0.41..44467.80 rows=94 width=207) (actual time=0.029..0.297 rows=51 loops=1)
        Index Cond: (project_id = 'p05'::text)
        Filter: (((status <> 'open'::text) OR (received_at < ('2026-12-18 15:12:55.719+07'::timestamp with time zone - '24:00:00'::interval))) AND ((status = ANY ('{error,abandoned}'::text[])) OR ((status = 'open'::text) AND (received_at < ('2026-12-18 15:12:55.719+07'::timestamp with time zone - '24:00:00'::interval)))) AND (COALESCE((SubPlan 1), 'none'::text) <> ALL ('{run,tool}'::text[])))
        Rows Removed by Filter: 568
        Buffers: shared hit=581
        SubPlan 1
          ->  Index Scan using spans_pkey on spans w  (cost=0.43..8.45 rows=1 width=5) (actual time=0.000..0.000 rows=0 loops=51)
                Index Cond: ((project_id = s.project_id) AND (span_id = s.parent_span_id))
                Buffers: shared hit=4
Planning Time: 0.060 ms
Execution Time: 0.309 ms
```

## X1 q no match, r3 rule (typical)

```sql
SELECT s.span_id, s.trace_id, s.parent_span_id, s.name, CASE WHEN s.status = 'open' THEN CASE WHEN s.received_at >= $2::timestamptz - interval '24 hours' THEN 'running' ELSE 'abandoned' END ELSE s.status END AS status, s.error_code, s.agent_id, s.agent_version, s.session_id,
  s.started_at, s.ended_at, s.received_at, (s.attrs->>'hops')::int AS hops, (extract(epoch FROM s.started_at) * 1000000)::int8 AS t_us FROM spans s WHERE s.project_id = $1 AND s.kind = 'run' AND coalesce((SELECT w.kind FROM spans w WHERE w.project_id = s.project_id AND w.span_id = s.parent_span_id), 'none') NOT IN ('run', 'tool') AND NOT (s.status = 'open' AND s.received_at >= $2::timestamptz - interval '24 hours')
    AND (strpos(lower(s.span_id), lower($3)) > 0 OR strpos(lower(coalesce(s.session_id, '')), lower($3)) > 0 OR strpos(lower(coalesce(s.agent_id, '')), lower($3)) > 0)
    ORDER BY s.started_at DESC, s.span_id ASC LIMIT 51
```

```
Limit  (cost=0.41..860.49 rows=51 width=207) (actual time=4.283..4.284 rows=0 loops=1)
  Buffers: shared hit=4021 read=16
  ->  Index Scan using spans_runs on spans s  (cost=0.41..44572.57 rows=2643 width=207) (actual time=4.282..4.282 rows=0 loops=1)
        Index Cond: (project_id = 'p05'::text)
        Filter: (((status <> 'open'::text) OR (received_at < ('2026-12-18 15:12:55.719+07'::timestamp with time zone - '24:00:00'::interval))) AND ((strpos(lower(span_id), 'zzzz'::text) > 0) OR (strpos(lower(COALESCE(session_id, ''::text)), 'zzzz'::text) > 0) OR (strpos(lower(COALESCE(agent_id, ''::text)), 'zzzz'::text) > 0)) AND (COALESCE((SubPlan 1), 'none'::text) <> ALL ('{run,tool}'::text[])))
        Rows Removed by Filter: 4374
        Buffers: shared hit=4021 read=16
        SubPlan 1
          ->  Index Scan using spans_pkey on spans w  (cost=0.43..8.45 rows=1 width=5) (never executed)
                Index Cond: ((project_id = s.project_id) AND (span_id = s.parent_span_id))
Planning Time: 0.093 ms
Execution Time: 4.300 ms
```

## X2 running now, r3 rule (typical)

```sql
SELECT s.span_id, s.trace_id, s.parent_span_id, s.name, CASE WHEN s.status = 'open' THEN CASE WHEN s.received_at >= $2::timestamptz - interval '24 hours' THEN 'running' ELSE 'abandoned' END ELSE s.status END AS status, s.error_code, s.agent_id, s.agent_version, s.session_id,
  s.started_at, s.ended_at, s.received_at, (s.attrs->>'hops')::int AS hops, (extract(epoch FROM s.started_at) * 1000000)::int8 AS t_us FROM spans s WHERE s.project_id = $1 AND s.kind = 'run' AND coalesce((SELECT w.kind FROM spans w WHERE w.project_id = s.project_id AND w.span_id = s.parent_span_id), 'none') NOT IN ('run', 'tool')
    AND s.status = 'open' AND s.received_at >= $2::timestamptz - interval '24 hours' ORDER BY s.started_at DESC, s.span_id LIMIT 51
```

```
Limit  (cost=4286.33..4286.34 rows=1 width=207) (actual time=3.830..3.831 rows=2 loops=1)
  Buffers: shared hit=21 read=30
  ->  Sort  (cost=4286.33..4286.34 rows=1 width=207) (actual time=3.830..3.830 rows=2 loops=1)
        Sort Key: s.started_at DESC, s.span_id
        Sort Method: quicksort  Memory: 25kB
        Buffers: shared hit=21 read=30
        ->  Index Scan using spans_received on spans s  (cost=0.43..4286.32 rows=1 width=207) (actual time=3.507..3.823 rows=2 loops=1)
              Index Cond: ((project_id = 'p05'::text) AND (received_at >= ('2026-12-18 15:12:55.719+07'::timestamp with time zone - '24:00:00'::interval)))
              Filter: ((kind = 'run'::text) AND (status = 'open'::text) AND (COALESCE((SubPlan 1), 'none'::text) <> ALL ('{run,tool}'::text[])))
              Rows Removed by Filter: 272
              Buffers: shared hit=21 read=30
              SubPlan 1
                ->  Index Scan using spans_pkey on spans w  (cost=0.43..8.45 rows=1 width=5) (actual time=0.001..0.001 rows=0 loops=2)
                      Index Cond: ((project_id = s.project_id) AND (span_id = s.parent_span_id))
Planning Time: 0.070 ms
Execution Time: 3.843 ms
```

## M2 step 1: run spans of the shared trace + parent run id

```sql
SELECT r.span_id, p.run_id AS parent_run_id FROM spans r LEFT JOIN spans p ON p.project_id = r.project_id AND p.span_id = r.parent_span_id
  WHERE r.project_id = $1 AND r.trace_id = $2 AND r.kind = 'run'
```

```
Nested Loop Left Join  (cost=89.18..18385.64 rows=167 width=34) (actual time=0.962..5.323 rows=362 loops=1)
  Buffers: shared hit=5686
  ->  Bitmap Heap Scan on spans r  (cost=88.75..16977.23 rows=167 width=38) (actual time=0.960..4.942 rows=362 loops=1)
        Recheck Cond: ((project_id = 'p00'::text) AND (trace_id = 'shared0000000000000000000000000'::text))
        Filter: (kind = 'run'::text)
        Rows Removed by Filter: 24888
        Heap Blocks: exact=5364
        Buffers: shared hit=5390
        ->  Bitmap Index Scan on spans_trace  (cost=0.00..88.71 rows=5628 width=0) (actual time=0.535..0.535 rows=25250 loops=1)
              Index Cond: ((project_id = 'p00'::text) AND (trace_id = 'shared0000000000000000000000000'::text))
              Buffers: shared hit=26
  ->  Index Scan using spans_pkey on spans p  (cost=0.43..8.42 rows=1 width=38) (actual time=0.001..0.001 rows=0 loops=362)
        Index Cond: ((project_id = 'p00'::text) AND (span_id = r.parent_span_id))
        Buffers: shared hit=296
Planning Time: 0.167 ms
Execution Time: 5.344 ms
```

## M2 step 3: spans of the subtree run ids (shared trace)

```sql
SELECT * FROM spans WHERE project_id = $1 AND trace_id = $2 AND run_id = ANY($3::text[]) ORDER BY started_at, span_id LIMIT 5001
```

```
Limit  (cost=16970.17..16970.17 rows=1 width=320) (actual time=5.340..5.344 rows=34 loops=1)
  Buffers: shared hit=5390
  ->  Sort  (cost=16970.17..16970.17 rows=1 width=320) (actual time=5.339..5.341 rows=34 loops=1)
        Sort Key: started_at, span_id
        Sort Method: quicksort  Memory: 42kB
        Buffers: shared hit=5390
        ->  Bitmap Heap Scan on spans  (cost=88.71..16970.16 rows=1 width=320) (actual time=1.903..5.320 rows=34 loops=1)
              Recheck Cond: ((project_id = 'p00'::text) AND (trace_id = 'shared0000000000000000000000000'::text))
              Filter: (run_id = ANY ('{61cd1b4eda2c7c3a}'::text[]))
              Rows Removed by Filter: 25216
              Heap Blocks: exact=5364
              Buffers: shared hit=5390
              ->  Bitmap Index Scan on spans_trace  (cost=0.00..88.71 rows=5628 width=0) (actual time=0.541..0.542 rows=25250 loops=1)
                    Index Cond: ((project_id = 'p00'::text) AND (trace_id = 'shared0000000000000000000000000'::text))
                    Buffers: shared hit=26
Planning Time: 0.083 ms
Execution Time: 5.360 ms
```

## M1 failed model/tool spans grouped, 24 h (heavy)

```sql
SELECT kind, CASE WHEN kind = 'tool' THEN coalesce(attrs->>'tool', name) WHEN kind = 'model' THEN coalesce(attrs->'served'->>'model', attrs->>'requestedModel', name) ELSE name END AS name,
    error_code, count(*)::int AS count, count(DISTINCT run_id)::int AS runs, min(received_at) AS first_seen, max(received_at) AS last_seen, (array_agg(span_id ORDER BY received_at DESC))[1] AS sample_span
  FROM spans WHERE project_id = $1 AND received_at >= $2::timestamptz - $3::interval AND kind IN ('model', 'tool') AND status IN ('error', 'denied')
  GROUP BY 1, 2, 3 ORDER BY count DESC LIMIT 101
```

```
Limit  (cost=2886.83..2886.88 rows=22 width=104) (actual time=0.268..0.269 rows=7 loops=1)
  Buffers: shared hit=247
  ->  Sort  (cost=2886.83..2886.88 rows=22 width=104) (actual time=0.268..0.268 rows=7 loops=1)
        Sort Key: ((count(*))::integer) DESC
        Sort Method: quicksort  Memory: 25kB
        Buffers: shared hit=247
        ->  GroupAggregate  (cost=2885.13..2886.34 rows=22 width=104) (actual time=0.256..0.263 rows=7 loops=1)
              Group Key: kind, (CASE WHEN (kind = 'tool'::text) THEN COALESCE((attrs ->> 'tool'::text), name) WHEN (kind = 'model'::text) THEN COALESCE(((attrs -> 'served'::text) ->> 'model'::text), (attrs ->> 'requestedModel'::text), name) ELSE name END), error_code
              Buffers: shared hit=244
              ->  Sort  (cost=2885.13..2885.18 rows=22 width=90) (actual time=0.245..0.245 rows=10 loops=1)
                    Sort Key: kind, (CASE WHEN (kind = 'tool'::text) THEN COALESCE((attrs ->> 'tool'::text), name) WHEN (kind = 'model'::text) THEN COALESCE(((attrs -> 'served'::text) ->> 'model'::text), (attrs ->> 'requestedModel'::text), name) ELSE name END), error_code, run_id
                    Sort Method: quicksort  Memory: 25kB
                    Buffers: shared hit=244
                    ->  Index Scan using spans_received on spans  (cost=0.43..2884.64 rows=22 width=90) (actual time=0.026..0.228 rows=10 loops=1)
                          Index Cond: ((project_id = 'p00'::text) AND (received_at >= ('2026-12-18 15:12:55.719+07'::timestamp with time zone - '24:00:00'::interval)))
                          Filter: ((kind = ANY ('{model,tool}'::text[])) AND (status = ANY ('{error,denied}'::text[])))
                          Rows Removed by Filter: 424
                          Buffers: shared hit=244
Planning:
  Buffers: shared hit=31
Planning Time: 0.127 ms
Execution Time: 0.286 ms
```

## M1 failed model/tool spans grouped, 30 d (heavy)

```sql
SELECT kind, CASE WHEN kind = 'tool' THEN coalesce(attrs->>'tool', name) WHEN kind = 'model' THEN coalesce(attrs->'served'->>'model', attrs->>'requestedModel', name) ELSE name END AS name,
    error_code, count(*)::int AS count, count(DISTINCT run_id)::int AS runs, min(received_at) AS first_seen, max(received_at) AS last_seen, (array_agg(span_id ORDER BY received_at DESC))[1] AS sample_span
  FROM spans WHERE project_id = $1 AND received_at >= $2::timestamptz - $3::interval AND kind IN ('model', 'tool') AND status IN ('error', 'denied')
  GROUP BY 1, 2, 3 ORDER BY count DESC LIMIT 101
```

```
Limit  (cost=50685.05..50685.30 rows=101 width=104) (actual time=11.748..11.751 rows=22 loops=1)
  Buffers: shared hit=6967
  ->  Sort  (cost=50685.05..50686.76 rows=684 width=104) (actual time=11.748..11.748 rows=22 loops=1)
        Sort Key: ((count(*))::integer) DESC
        Sort Method: quicksort  Memory: 27kB
        Buffers: shared hit=6967
        ->  GroupAggregate  (cost=50620.83..50658.86 rows=684 width=104) (actual time=11.545..11.744 rows=22 loops=1)
              Group Key: kind, (CASE WHEN (kind = 'tool'::text) THEN COALESCE((attrs ->> 'tool'::text), name) WHEN (kind = 'model'::text) THEN COALESCE(((attrs -> 'served'::text) ->> 'model'::text), (attrs ->> 'requestedModel'::text), name) ELSE name END), error_code
              Buffers: shared hit=6967
              ->  Sort  (cost=50620.83..50622.59 rows=702 width=90) (actual time=11.515..11.530 rows=649 loops=1)
                    Sort Key: kind, (CASE WHEN (kind = 'tool'::text) THEN COALESCE((attrs ->> 'tool'::text), name) WHEN (kind = 'model'::text) THEN COALESCE(((attrs -> 'served'::text) ->> 'model'::text), (attrs ->> 'requestedModel'::text), name) ELSE name END), error_code, run_id
                    Sort Method: quicksort  Memory: 82kB
                    Buffers: shared hit=6967
                    ->  Bitmap Heap Scan on spans  (cost=428.32..50587.64 rows=702 width=90) (actual time=4.807..10.302 rows=649 loops=1)
                          Recheck Cond: ((project_id = 'p00'::text) AND (received_at >= ('2026-12-18 15:12:55.719+07'::timestamp with time zone - '30 days'::interval)))
                          Filter: ((kind = ANY ('{model,tool}'::text[])) AND (status = ANY ('{error,denied}'::text[])))
                          Rows Removed by Filter: 25245
                          Heap Blocks: exact=6908
                          Buffers: shared hit=6967
                          ->  Bitmap Index Scan on spans_received  (cost=0.00..428.14 rows=27571 width=0) (actual time=1.007..1.008 rows=50753 loops=1)
                                Index Cond: ((project_id = 'p00'::text) AND (received_at >= ('2026-12-18 15:12:55.719+07'::timestamp with time zone - '30 days'::interval)))
                                Buffers: shared hit=59
Planning:
  Buffers: shared hit=2
Planning Time: 0.045 ms
Execution Time: 11.766 ms
```

## M1 failed runs/workflows, 24 h (heavy)

```sql
SELECT span_id, trace_id, error_code, name, received_at FROM spans
  WHERE project_id = $1 AND received_at >= $2::timestamptz - $3::interval AND kind IN ('run', 'workflow') AND status = 'error'
```

```
Index Scan using spans_received on spans  (cost=0.43..2884.31 rows=1 width=79) (actual time=0.236..0.236 rows=0 loops=1)
  Index Cond: ((project_id = 'p00'::text) AND (received_at >= ('2026-12-18 15:12:55.719+07'::timestamp with time zone - '24:00:00'::interval)))
  Filter: ((kind = ANY ('{run,workflow}'::text[])) AND (status = 'error'::text))
  Rows Removed by Filter: 434
  Buffers: shared hit=244
Planning Time: 0.069 ms
Execution Time: 0.242 ms
```
