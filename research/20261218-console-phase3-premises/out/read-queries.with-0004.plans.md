
## R1 runs page 1 (heavy)

```sql
SELECT s.span_id AS run_id, s.trace_id, s.parent_span_id, s.session_id, s.agent_id, s.agent_version, s.name, s.status, s.error_code,
  s.started_at, s.ended_at, s.received_at, (extract(epoch FROM s.started_at) * 1000000)::int8 AS started_us, s.attrs->'hops' AS hops FROM spans s
    WHERE s.project_id = $1 AND s.kind = 'run' AND (s.parent_span_id IS NULL OR EXISTS (SELECT 1 FROM spans w WHERE w.project_id = s.project_id AND w.span_id = s.parent_span_id AND w.kind = 'workflow'))
      AND NOT (s.status = 'open' AND s.received_at >= $2::timestamptz - interval '24 hours')
    ORDER BY s.started_at DESC, s.span_id LIMIT 51
```

```
Limit  (cost=0.41..1156.80 rows=51 width=206) (actual time=91.293..95.168 rows=51 loops=1)
  Buffers: shared hit=61544
  ->  Index Scan using spans_runs on spans s  (cost=0.41..105798.01 rows=4666 width=206) (actual time=91.293..95.164 rows=51 loops=1)
        Index Cond: (project_id = 'p00'::text)
        Filter: (((status <> 'open'::text) OR (received_at < ('2026-12-18 14:02:27.85+07'::timestamp with time zone - '24:00:00'::interval))) AND ((parent_span_id IS NULL) OR (ANY ((project_id = (hashed SubPlan 2).col1) AND (parent_span_id = (hashed SubPlan 2).col2)))))
        Rows Removed by Filter: 16
        Buffers: shared hit=61544
        SubPlan 2
          ->  Gather  (cost=1000.00..70572.38 rows=718 width=21) (actual time=0.070..94.959 rows=1100 loops=1)
                Workers Planned: 2
                Workers Launched: 2
                Buffers: shared hit=61482
                ->  Parallel Seq Scan on spans w  (cost=0.00..69500.58 rows=299 width=21) (actual time=59.164..89.463 rows=367 loops=3)
                      Filter: (kind = 'workflow'::text)
                      Rows Removed by Filter: 512927
                      Buffers: shared hit=61482
Planning Time: 0.097 ms
Execution Time: 95.184 ms
```

## R1 runs status=error (heavy)

```sql
SELECT s.span_id AS run_id, s.trace_id, s.parent_span_id, s.session_id, s.agent_id, s.agent_version, s.name, s.status, s.error_code,
  s.started_at, s.ended_at, s.received_at, (extract(epoch FROM s.started_at) * 1000000)::int8 AS started_us, s.attrs->'hops' AS hops FROM spans s
    WHERE s.project_id = $1 AND s.kind = 'run' AND (s.parent_span_id IS NULL OR EXISTS (SELECT 1 FROM spans w WHERE w.project_id = s.project_id AND w.span_id = s.parent_span_id AND w.kind = 'workflow')) AND s.status = 'error'
    ORDER BY s.started_at DESC, s.span_id LIMIT 51
```

```
Limit  (cost=0.41..52340.44 rows=51 width=206) (actual time=0.027..0.467 rows=51 loops=1)
  Buffers: shared hit=1543
  ->  Index Scan using spans_runs on spans s  (cost=0.41..105706.74 rows=103 width=206) (actual time=0.027..0.465 rows=51 loops=1)
        Index Cond: (project_id = 'p00'::text)
        Filter: ((status = 'error'::text) AND ((parent_span_id IS NULL) OR EXISTS(SubPlan 1)))
        Rows Removed by Filter: 1603
        Buffers: shared hit=1543
        SubPlan 1
          ->  Index Scan using spans_pkey on spans w  (cost=0.43..8.45 rows=1 width=0) (actual time=0.024..0.024 rows=1 loops=1)
                Index Cond: ((project_id = s.project_id) AND (span_id = s.parent_span_id))
                Filter: (kind = 'workflow'::text)
                Buffers: shared hit=4
Planning Time: 0.104 ms
Execution Time: 0.478 ms
```

## R1 runs status=abandoned (heavy)

```sql
SELECT s.span_id AS run_id, s.trace_id, s.parent_span_id, s.session_id, s.agent_id, s.agent_version, s.name, s.status, s.error_code,
  s.started_at, s.ended_at, s.received_at, (extract(epoch FROM s.started_at) * 1000000)::int8 AS started_us, s.attrs->'hops' AS hops FROM spans s
    WHERE s.project_id = $1 AND s.kind = 'run' AND (s.parent_span_id IS NULL OR EXISTS (SELECT 1 FROM spans w WHERE w.project_id = s.project_id AND w.span_id = s.parent_span_id AND w.kind = 'workflow')) AND s.status = 'open' AND s.received_at < $2::timestamptz - interval '24 hours'
    ORDER BY s.started_at DESC, s.span_id LIMIT 51
```

```
Limit  (cost=102276.94..102276.95 rows=1 width=206) (actual time=0.728..0.731 rows=30 loops=1)
  Buffers: shared hit=278
  ->  Sort  (cost=102276.94..102276.95 rows=1 width=206) (actual time=0.728..0.729 rows=30 loops=1)
        Sort Key: s.started_at DESC, s.span_id
        Sort Method: quicksort  Memory: 31kB
        Buffers: shared hit=278
        ->  Bitmap Heap Scan on spans s  (cost=436.87..102276.93 rows=1 width=206) (actual time=0.175..0.720 rows=30 loops=1)
              Recheck Cond: ((project_id = 'p00'::text) AND (kind = 'run'::text))
              Filter: ((status = 'open'::text) AND (received_at < ('2026-12-18 14:02:27.85+07'::timestamp with time zone - '24:00:00'::interval)) AND ((parent_span_id IS NULL) OR EXISTS(SubPlan 1)))
              Rows Removed by Filter: 4344
              Heap Blocks: exact=236
              Buffers: shared hit=278
              ->  Bitmap Index Scan on spans_runs  (cost=0.00..436.87 rows=9127 width=0) (actual time=0.156..0.156 rows=4374 loops=1)
                    Index Cond: (project_id = 'p00'::text)
                    Buffers: shared hit=42
              SubPlan 1
                ->  Index Scan using spans_pkey on spans w  (cost=0.43..8.45 rows=1 width=0) (never executed)
                      Index Cond: ((project_id = s.project_id) AND (span_id = s.parent_span_id))
                      Filter: (kind = 'workflow'::text)
Planning Time: 0.067 ms
Execution Time: 0.762 ms
```

## R1 runs agent filter (heavy)

```sql
SELECT s.span_id AS run_id, s.trace_id, s.parent_span_id, s.session_id, s.agent_id, s.agent_version, s.name, s.status, s.error_code,
  s.started_at, s.ended_at, s.received_at, (extract(epoch FROM s.started_at) * 1000000)::int8 AS started_us, s.attrs->'hops' AS hops FROM spans s
    WHERE s.project_id = $1 AND s.kind = 'run' AND (s.parent_span_id IS NULL OR EXISTS (SELECT 1 FROM spans w WHERE w.project_id = s.project_id AND w.span_id = s.parent_span_id AND w.kind = 'workflow')) AND s.agent_id = $3
      AND NOT (s.status = 'open' AND s.received_at >= $2::timestamptz - interval '24 hours')
    ORDER BY s.started_at DESC, s.span_id LIMIT 51
```

```
Limit  (cost=0.41..7174.41 rows=51 width=206) (actual time=0.010..0.169 rows=51 loops=1)
  Buffers: shared hit=423
  ->  Index Scan using spans_runs on spans s  (cost=0.41..105781.69 rows=752 width=206) (actual time=0.010..0.167 rows=51 loops=1)
        Index Cond: (project_id = 'p00'::text)
        Filter: ((agent_id = 'agent-3'::text) AND ((status <> 'open'::text) OR (received_at < ('2026-12-18 14:02:27.85+07'::timestamp with time zone - '24:00:00'::interval))) AND ((parent_span_id IS NULL) OR EXISTS(SubPlan 1)))
        Rows Removed by Filter: 368
        Buffers: shared hit=423
        SubPlan 1
          ->  Index Scan using spans_pkey on spans w  (cost=0.43..8.45 rows=1 width=0) (actual time=0.008..0.008 rows=1 loops=8)
                Index Cond: ((project_id = s.project_id) AND (span_id = s.parent_span_id))
                Filter: (kind = 'workflow'::text)
                Buffers: shared hit=32
Planning Time: 0.062 ms
Execution Time: 0.178 ms
```

## R1 runs text search, no match (heavy)

```sql
SELECT s.span_id AS run_id, s.trace_id, s.parent_span_id, s.session_id, s.agent_id, s.agent_version, s.name, s.status, s.error_code,
  s.started_at, s.ended_at, s.received_at, (extract(epoch FROM s.started_at) * 1000000)::int8 AS started_us, s.attrs->'hops' AS hops FROM spans s
    WHERE s.project_id = $1 AND s.kind = 'run' AND (s.parent_span_id IS NULL OR EXISTS (SELECT 1 FROM spans w WHERE w.project_id = s.project_id AND w.span_id = s.parent_span_id AND w.kind = 'workflow'))
      AND NOT (s.status = 'open' AND s.received_at >= $2::timestamptz - interval '24 hours')
      AND (strpos(s.span_id, lower($3)) > 0 OR strpos(lower(coalesce(s.session_id, '')), lower($3)) > 0 OR strpos(lower(coalesce(s.agent_id, '')), lower($3)) > 0)
    ORDER BY s.started_at DESC, s.span_id LIMIT 51
```

```
Limit  (cost=0.41..1646.56 rows=51 width=206) (actual time=2.064..2.064 rows=0 loops=1)
  Buffers: shared hit=4099
  ->  Index Scan using spans_runs on spans s  (cost=0.41..105966.72 rows=3283 width=206) (actual time=2.064..2.064 rows=0 loops=1)
        Index Cond: (project_id = 'p00'::text)
        Filter: (((status <> 'open'::text) OR (received_at < ('2026-12-18 14:02:27.85+07'::timestamp with time zone - '24:00:00'::interval))) AND ((strpos(span_id, 'zzzz'::text) > 0) OR (strpos(lower(COALESCE(session_id, ''::text)), 'zzzz'::text) > 0) OR (strpos(lower(COALESCE(agent_id, ''::text)), 'zzzz'::text) > 0)) AND ((parent_span_id IS NULL) OR EXISTS(SubPlan 1)))
        Rows Removed by Filter: 4374
        Buffers: shared hit=4099
        SubPlan 1
          ->  Index Scan using spans_pkey on spans w  (cost=0.43..8.45 rows=1 width=0) (never executed)
                Index Cond: ((project_id = s.project_id) AND (span_id = s.parent_span_id))
                Filter: (kind = 'workflow'::text)
Planning Time: 0.067 ms
Execution Time: 2.071 ms
```

## R2 running now (heavy)

```sql
SELECT s.span_id AS run_id, s.trace_id, s.parent_span_id, s.session_id, s.agent_id, s.agent_version, s.name, s.status, s.error_code,
  s.started_at, s.ended_at, s.received_at, (extract(epoch FROM s.started_at) * 1000000)::int8 AS started_us, s.attrs->'hops' AS hops FROM spans s
    WHERE s.project_id = $1 AND s.kind = 'run' AND (s.parent_span_id IS NULL OR EXISTS (SELECT 1 FROM spans w WHERE w.project_id = s.project_id AND w.span_id = s.parent_span_id AND w.kind = 'workflow')) AND s.status = 'open' AND s.received_at >= $2::timestamptz - interval '24 hours'
    ORDER BY s.started_at DESC, s.span_id LIMIT 51
```

```
Limit  (cost=11088.32..11088.33 rows=1 width=206) (actual time=0.089..0.090 rows=2 loops=1)
  Buffers: shared hit=47
  ->  Sort  (cost=11088.32..11088.33 rows=1 width=206) (actual time=0.089..0.089 rows=2 loops=1)
        Sort Key: s.started_at DESC, s.span_id
        Sort Method: quicksort  Memory: 25kB
        Buffers: shared hit=47
        ->  Index Scan using spans_received on spans s  (cost=0.43..11088.31 rows=1 width=206) (actual time=0.073..0.085 rows=2 loops=1)
              Index Cond: ((project_id = 'p00'::text) AND (received_at >= ('2026-12-18 14:02:27.85+07'::timestamp with time zone - '24:00:00'::interval)))
              Filter: ((kind = 'run'::text) AND (status = 'open'::text) AND ((parent_span_id IS NULL) OR EXISTS(SubPlan 1)))
              Rows Removed by Filter: 432
              Buffers: shared hit=47
              SubPlan 1
                ->  Index Scan using spans_pkey on spans w  (cost=0.43..8.45 rows=1 width=0) (never executed)
                      Index Cond: ((project_id = s.project_id) AND (span_id = s.parent_span_id))
                      Filter: (kind = 'workflow'::text)
Planning:
  Buffers: shared hit=3
Planning Time: 0.067 ms
Execution Time: 0.097 ms
```

## R1x agents for the filter (heavy)

```sql
SELECT DISTINCT agent_id FROM spans WHERE project_id = $1 AND kind = 'run' AND agent_id IS NOT NULL ORDER BY 1 LIMIT 201
```

```
Limit  (cost=25110.58..25110.60 rows=7 width=8) (actual time=0.935..0.935 rows=7 loops=1)
  Buffers: shared hit=278
  ->  Sort  (cost=25110.58..25110.60 rows=7 width=8) (actual time=0.934..0.935 rows=7 loops=1)
        Sort Key: agent_id
        Sort Method: quicksort  Memory: 25kB
        Buffers: shared hit=278
        ->  HashAggregate  (cost=25110.41..25110.48 rows=7 width=8) (actual time=0.925..0.926 rows=7 loops=1)
              Group Key: agent_id
              Batches: 1  Memory Usage: 24kB
              Buffers: shared hit=278
              ->  Bitmap Heap Scan on spans  (cost=439.15..25087.60 rows=9123 width=8) (actual time=0.175..0.598 rows=4374 loops=1)
                    Recheck Cond: ((project_id = 'p00'::text) AND (kind = 'run'::text))
                    Filter: (agent_id IS NOT NULL)
                    Heap Blocks: exact=236
                    Buffers: shared hit=278
                    ->  Bitmap Index Scan on spans_runs  (cost=0.00..436.87 rows=9127 width=0) (actual time=0.158..0.158 rows=4374 loops=1)
                          Index Cond: (project_id = 'p00'::text)
                          Buffers: shared hit=42
Planning Time: 0.029 ms
Execution Time: 0.944 ms
```

## R1 runs page 1 (typical)

```sql
SELECT s.span_id AS run_id, s.trace_id, s.parent_span_id, s.session_id, s.agent_id, s.agent_version, s.name, s.status, s.error_code,
  s.started_at, s.ended_at, s.received_at, (extract(epoch FROM s.started_at) * 1000000)::int8 AS started_us, s.attrs->'hops' AS hops FROM spans s
    WHERE s.project_id = $1 AND s.kind = 'run' AND (s.parent_span_id IS NULL OR EXISTS (SELECT 1 FROM spans w WHERE w.project_id = s.project_id AND w.span_id = s.parent_span_id AND w.kind = 'workflow'))
      AND NOT (s.status = 'open' AND s.received_at >= $2::timestamptz - interval '24 hours')
    ORDER BY s.started_at DESC, s.span_id LIMIT 51
```

```
Limit  (cost=0.41..1169.84 rows=51 width=206) (actual time=0.016..0.152 rows=51 loops=1)
  Buffers: shared hit=109
  ->  Index Scan using spans_runs on spans s  (cost=0.41..44598.99 rows=1945 width=206) (actual time=0.016..0.149 rows=51 loops=1)
        Index Cond: (project_id = 'p05'::text)
        Filter: (((status <> 'open'::text) OR (received_at < ('2026-12-18 14:02:27.85+07'::timestamp with time zone - '24:00:00'::interval))) AND ((parent_span_id IS NULL) OR EXISTS(SubPlan 1)))
        Rows Removed by Filter: 14
        Buffers: shared hit=109
        SubPlan 1
          ->  Index Scan using spans_pkey on spans w  (cost=0.43..8.45 rows=1 width=0) (actual time=0.007..0.007 rows=0 loops=12)
                Index Cond: ((project_id = s.project_id) AND (span_id = s.parent_span_id))
                Filter: (kind = 'workflow'::text)
                Rows Removed by Filter: 1
                Buffers: shared hit=48
Planning Time: 0.083 ms
Execution Time: 0.162 ms
```

## R1 runs status=error (typical)

```sql
SELECT s.span_id AS run_id, s.trace_id, s.parent_span_id, s.session_id, s.agent_id, s.agent_version, s.name, s.status, s.error_code,
  s.started_at, s.ended_at, s.received_at, (extract(epoch FROM s.started_at) * 1000000)::int8 AS started_us, s.attrs->'hops' AS hops FROM spans s
    WHERE s.project_id = $1 AND s.kind = 'run' AND (s.parent_span_id IS NULL OR EXISTS (SELECT 1 FROM spans w WHERE w.project_id = s.project_id AND w.span_id = s.parent_span_id AND w.kind = 'workflow')) AND s.status = 'error'
    ORDER BY s.started_at DESC, s.span_id LIMIT 51
```

```
Limit  (cost=0.41..44560.95 rows=43 width=206) (actual time=0.011..0.365 rows=51 loops=1)
  Buffers: shared hit=1370
  ->  Index Scan using spans_runs on spans s  (cost=0.41..44560.95 rows=43 width=206) (actual time=0.011..0.362 rows=51 loops=1)
        Index Cond: (project_id = 'p05'::text)
        Filter: ((status = 'error'::text) AND ((parent_span_id IS NULL) OR EXISTS(SubPlan 1)))
        Rows Removed by Filter: 1421
        Buffers: shared hit=1370
        SubPlan 1
          ->  Index Scan using spans_pkey on spans w  (cost=0.43..8.45 rows=1 width=0) (actual time=0.008..0.008 rows=1 loops=1)
                Index Cond: ((project_id = s.project_id) AND (span_id = s.parent_span_id))
                Filter: (kind = 'workflow'::text)
                Buffers: shared hit=4
Planning Time: 0.049 ms
Execution Time: 0.371 ms
```

## R1 runs status=abandoned (typical)

```sql
SELECT s.span_id AS run_id, s.trace_id, s.parent_span_id, s.session_id, s.agent_id, s.agent_version, s.name, s.status, s.error_code,
  s.started_at, s.ended_at, s.received_at, (extract(epoch FROM s.started_at) * 1000000)::int8 AS started_us, s.attrs->'hops' AS hops FROM spans s
    WHERE s.project_id = $1 AND s.kind = 'run' AND (s.parent_span_id IS NULL OR EXISTS (SELECT 1 FROM spans w WHERE w.project_id = s.project_id AND w.span_id = s.parent_span_id AND w.kind = 'workflow')) AND s.status = 'open' AND s.received_at < $2::timestamptz - interval '24 hours'
    ORDER BY s.started_at DESC, s.span_id LIMIT 51
```

```
Limit  (cost=0.41..44579.55 rows=1 width=206) (actual time=0.014..0.797 rows=30 loops=1)
  Buffers: shared hit=4037
  ->  Index Scan using spans_runs on spans s  (cost=0.41..44579.55 rows=1 width=206) (actual time=0.014..0.795 rows=30 loops=1)
        Index Cond: (project_id = 'p05'::text)
        Filter: ((status = 'open'::text) AND (received_at < ('2026-12-18 14:02:27.85+07'::timestamp with time zone - '24:00:00'::interval)) AND ((parent_span_id IS NULL) OR EXISTS(SubPlan 1)))
        Rows Removed by Filter: 4344
        Buffers: shared hit=4037
        SubPlan 1
          ->  Index Scan using spans_pkey on spans w  (cost=0.43..8.45 rows=1 width=0) (never executed)
                Index Cond: ((project_id = s.project_id) AND (span_id = s.parent_span_id))
                Filter: (kind = 'workflow'::text)
Planning Time: 0.055 ms
Execution Time: 0.803 ms
```

## R1 runs agent filter (typical)

```sql
SELECT s.span_id AS run_id, s.trace_id, s.parent_span_id, s.session_id, s.agent_id, s.agent_version, s.name, s.status, s.error_code,
  s.started_at, s.ended_at, s.received_at, (extract(epoch FROM s.started_at) * 1000000)::int8 AS started_us, s.attrs->'hops' AS hops FROM spans s
    WHERE s.project_id = $1 AND s.kind = 'run' AND (s.parent_span_id IS NULL OR EXISTS (SELECT 1 FROM spans w WHERE w.project_id = s.project_id AND w.span_id = s.parent_span_id AND w.kind = 'workflow')) AND s.agent_id = $3
      AND NOT (s.status = 'open' AND s.received_at >= $2::timestamptz - interval '24 hours')
    ORDER BY s.started_at DESC, s.span_id LIMIT 51
```

```
Limit  (cost=0.41..7243.03 rows=51 width=206) (actual time=0.008..0.121 rows=51 loops=1)
  Buffers: shared hit=372
  ->  Index Scan using spans_runs on spans s  (cost=0.41..44592.19 rows=314 width=206) (actual time=0.008..0.119 rows=51 loops=1)
        Index Cond: (project_id = 'p05'::text)
        Filter: ((agent_id = 'agent-3'::text) AND ((status <> 'open'::text) OR (received_at < ('2026-12-18 14:02:27.85+07'::timestamp with time zone - '24:00:00'::interval))) AND ((parent_span_id IS NULL) OR EXISTS(SubPlan 1)))
        Rows Removed by Filter: 334
        Buffers: shared hit=372
        SubPlan 1
          ->  Index Scan using spans_pkey on spans w  (cost=0.43..8.45 rows=1 width=0) (actual time=0.007..0.007 rows=1 loops=4)
                Index Cond: ((project_id = s.project_id) AND (span_id = s.parent_span_id))
                Filter: (kind = 'workflow'::text)
                Buffers: shared hit=16
Planning Time: 0.054 ms
Execution Time: 0.128 ms
```

## R1 runs text search, no match (typical)

```sql
SELECT s.span_id AS run_id, s.trace_id, s.parent_span_id, s.session_id, s.agent_id, s.agent_version, s.name, s.status, s.error_code,
  s.started_at, s.ended_at, s.received_at, (extract(epoch FROM s.started_at) * 1000000)::int8 AS started_us, s.attrs->'hops' AS hops FROM spans s
    WHERE s.project_id = $1 AND s.kind = 'run' AND (s.parent_span_id IS NULL OR EXISTS (SELECT 1 FROM spans w WHERE w.project_id = s.project_id AND w.span_id = s.parent_span_id AND w.kind = 'workflow'))
      AND NOT (s.status = 'open' AND s.received_at >= $2::timestamptz - interval '24 hours')
      AND (strpos(s.span_id, lower($3)) > 0 OR strpos(lower(coalesce(s.session_id, '')), lower($3)) > 0 OR strpos(lower(coalesce(s.agent_id, '')), lower($3)) > 0)
    ORDER BY s.started_at DESC, s.span_id LIMIT 51
```

```
Limit  (cost=0.41..1664.49 rows=51 width=206) (actual time=1.994..1.994 rows=0 loops=1)
  Buffers: shared hit=4037
  ->  Index Scan using spans_runs on spans s  (cost=0.41..44669.33 rows=1369 width=206) (actual time=1.994..1.994 rows=0 loops=1)
        Index Cond: (project_id = 'p05'::text)
        Filter: (((status <> 'open'::text) OR (received_at < ('2026-12-18 14:02:27.85+07'::timestamp with time zone - '24:00:00'::interval))) AND ((strpos(span_id, 'zzzz'::text) > 0) OR (strpos(lower(COALESCE(session_id, ''::text)), 'zzzz'::text) > 0) OR (strpos(lower(COALESCE(agent_id, ''::text)), 'zzzz'::text) > 0)) AND ((parent_span_id IS NULL) OR EXISTS(SubPlan 1)))
        Rows Removed by Filter: 4374
        Buffers: shared hit=4037
        SubPlan 1
          ->  Index Scan using spans_pkey on spans w  (cost=0.43..8.45 rows=1 width=0) (never executed)
                Index Cond: ((project_id = s.project_id) AND (span_id = s.parent_span_id))
                Filter: (kind = 'workflow'::text)
Planning Time: 0.079 ms
Execution Time: 2.002 ms
```

## R2 running now (typical)

```sql
SELECT s.span_id AS run_id, s.trace_id, s.parent_span_id, s.session_id, s.agent_id, s.agent_version, s.name, s.status, s.error_code,
  s.started_at, s.ended_at, s.received_at, (extract(epoch FROM s.started_at) * 1000000)::int8 AS started_us, s.attrs->'hops' AS hops FROM spans s
    WHERE s.project_id = $1 AND s.kind = 'run' AND (s.parent_span_id IS NULL OR EXISTS (SELECT 1 FROM spans w WHERE w.project_id = s.project_id AND w.span_id = s.parent_span_id AND w.kind = 'workflow')) AND s.status = 'open' AND s.received_at >= $2::timestamptz - interval '24 hours'
    ORDER BY s.started_at DESC, s.span_id LIMIT 51
```

```
Limit  (cost=4628.69..4628.70 rows=1 width=206) (actual time=0.075..0.075 rows=2 loops=1)
  Buffers: shared hit=51
  ->  Sort  (cost=4628.69..4628.70 rows=1 width=206) (actual time=0.075..0.075 rows=2 loops=1)
        Sort Key: s.started_at DESC, s.span_id
        Sort Method: quicksort  Memory: 25kB
        Buffers: shared hit=51
        ->  Index Scan using spans_received on spans s  (cost=0.43..4628.68 rows=1 width=206) (actual time=0.065..0.071 rows=2 loops=1)
              Index Cond: ((project_id = 'p05'::text) AND (received_at >= ('2026-12-18 14:02:27.85+07'::timestamp with time zone - '24:00:00'::interval)))
              Filter: ((kind = 'run'::text) AND (status = 'open'::text) AND ((parent_span_id IS NULL) OR EXISTS(SubPlan 1)))
              Rows Removed by Filter: 272
              Buffers: shared hit=51
              SubPlan 1
                ->  Index Scan using spans_pkey on spans w  (cost=0.43..8.45 rows=1 width=0) (never executed)
                      Index Cond: ((project_id = s.project_id) AND (span_id = s.parent_span_id))
                      Filter: (kind = 'workflow'::text)
Planning Time: 0.056 ms
Execution Time: 0.082 ms
```

## R1x agents for the filter (typical)

```sql
SELECT DISTINCT agent_id FROM spans WHERE project_id = $1 AND kind = 'run' AND agent_id IS NOT NULL ORDER BY 1 LIMIT 201
```

```
Limit  (cost=12408.43..12408.45 rows=7 width=8) (actual time=1.006..1.007 rows=7 loops=1)
  Buffers: shared hit=4037
  ->  Sort  (cost=12408.43..12408.45 rows=7 width=8) (actual time=1.006..1.007 rows=7 loops=1)
        Sort Key: agent_id
        Sort Method: quicksort  Memory: 25kB
        Buffers: shared hit=4037
        ->  HashAggregate  (cost=12408.26..12408.33 rows=7 width=8) (actual time=1.000..1.000 rows=7 loops=1)
              Group Key: agent_id
              Batches: 1  Memory Usage: 24kB
              Buffers: shared hit=4037
              ->  Index Scan using spans_runs on spans  (cost=0.41..12398.75 rows=3803 width=8) (actual time=0.006..0.662 rows=4374 loops=1)
                    Index Cond: (project_id = 'p05'::text)
                    Filter: (agent_id IS NOT NULL)
                    Buffers: shared hit=4037
Planning Time: 0.028 ms
Execution Time: 1.013 ms
```

## R1v runs page 1, scalar-subquery top-level rule (heavy)

```sql
SELECT s.span_id AS run_id, s.trace_id, s.parent_span_id, s.session_id, s.agent_id, s.agent_version, s.name, s.status, s.error_code,
  s.started_at, s.ended_at, s.received_at, (extract(epoch FROM s.started_at) * 1000000)::int8 AS started_us, s.attrs->'hops' AS hops FROM spans s
    WHERE s.project_id = $1 AND s.kind = 'run' AND (s.parent_span_id IS NULL OR (SELECT w.kind FROM spans w WHERE w.project_id = s.project_id AND w.span_id = s.parent_span_id) = 'workflow')
      AND NOT (s.status = 'open' AND s.received_at >= $2::timestamptz - interval '24 hours')
    ORDER BY s.started_at DESC, s.span_id LIMIT 51
```

```
Limit  (cost=0.41..21660.75 rows=51 width=206) (actual time=0.029..0.142 rows=51 loops=1)
  Buffers: shared hit=118
  ->  Index Scan using spans_runs on spans s  (cost=0.41..105753.84 rows=249 width=206) (actual time=0.029..0.140 rows=51 loops=1)
        Index Cond: (project_id = 'p00'::text)
        Filter: (((status <> 'open'::text) OR (received_at < ('2026-12-18 14:02:27.85+07'::timestamp with time zone - '24:00:00'::interval))) AND ((parent_span_id IS NULL) OR ((SubPlan 1) = 'workflow'::text)))
        Rows Removed by Filter: 16
        Buffers: shared hit=118
        SubPlan 1
          ->  Index Scan using spans_pkey on spans w  (cost=0.43..8.45 rows=1 width=5) (actual time=0.006..0.006 rows=1 loops=14)
                Index Cond: ((project_id = s.project_id) AND (span_id = s.parent_span_id))
                Buffers: shared hit=56
Planning Time: 0.049 ms
Execution Time: 0.150 ms
```

## R1v runs status=abandoned, scalar-subquery rule (heavy)

```sql
SELECT s.span_id AS run_id, s.trace_id, s.parent_span_id, s.session_id, s.agent_id, s.agent_version, s.name, s.status, s.error_code,
  s.started_at, s.ended_at, s.received_at, (extract(epoch FROM s.started_at) * 1000000)::int8 AS started_us, s.attrs->'hops' AS hops FROM spans s
    WHERE s.project_id = $1 AND s.kind = 'run' AND (s.parent_span_id IS NULL OR (SELECT w.kind FROM spans w WHERE w.project_id = s.project_id AND w.span_id = s.parent_span_id) = 'workflow') AND s.status = 'open' AND s.received_at < $2::timestamptz - interval '24 hours'
    ORDER BY s.started_at DESC, s.span_id LIMIT 51
```

```
Limit  (cost=102276.94..102276.95 rows=1 width=206) (actual time=0.735..0.738 rows=30 loops=1)
  Buffers: shared hit=278
  ->  Sort  (cost=102276.94..102276.95 rows=1 width=206) (actual time=0.735..0.736 rows=30 loops=1)
        Sort Key: s.started_at DESC, s.span_id
        Sort Method: quicksort  Memory: 31kB
        Buffers: shared hit=278
        ->  Bitmap Heap Scan on spans s  (cost=436.87..102276.93 rows=1 width=206) (actual time=0.190..0.728 rows=30 loops=1)
              Recheck Cond: ((project_id = 'p00'::text) AND (kind = 'run'::text))
              Filter: ((status = 'open'::text) AND (received_at < ('2026-12-18 14:02:27.85+07'::timestamp with time zone - '24:00:00'::interval)) AND ((parent_span_id IS NULL) OR ((SubPlan 1) = 'workflow'::text)))
              Rows Removed by Filter: 4344
              Heap Blocks: exact=236
              Buffers: shared hit=278
              ->  Bitmap Index Scan on spans_runs  (cost=0.00..436.87 rows=9127 width=0) (actual time=0.171..0.171 rows=4374 loops=1)
                    Index Cond: (project_id = 'p00'::text)
                    Buffers: shared hit=42
              SubPlan 1
                ->  Index Scan using spans_pkey on spans w  (cost=0.43..8.45 rows=1 width=5) (never executed)
                      Index Cond: ((project_id = s.project_id) AND (span_id = s.parent_span_id))
Planning Time: 0.044 ms
Execution Time: 0.746 ms
```

## R1v runs text search no match, scalar-subquery rule (heavy)

```sql
SELECT s.span_id AS run_id, s.trace_id, s.parent_span_id, s.session_id, s.agent_id, s.agent_version, s.name, s.status, s.error_code,
  s.started_at, s.ended_at, s.received_at, (extract(epoch FROM s.started_at) * 1000000)::int8 AS started_us, s.attrs->'hops' AS hops FROM spans s
    WHERE s.project_id = $1 AND s.kind = 'run' AND (s.parent_span_id IS NULL OR (SELECT w.kind FROM spans w WHERE w.project_id = s.project_id AND w.span_id = s.parent_span_id) = 'workflow')
      AND NOT (s.status = 'open' AND s.received_at >= $2::timestamptz - interval '24 hours')
      AND (strpos(s.span_id, lower($3)) > 0 OR strpos(lower(coalesce(s.session_id, '')), lower($3)) > 0 OR strpos(lower(coalesce(s.agent_id, '')), lower($3)) > 0)
    ORDER BY s.started_at DESC, s.span_id LIMIT 51
```

```
Limit  (cost=0.41..30872.97 rows=51 width=206) (actual time=1.921..1.921 rows=0 loops=1)
  Buffers: shared hit=4099
  ->  Index Scan using spans_runs on spans s  (cost=0.41..105935.64 rows=175 width=206) (actual time=1.921..1.921 rows=0 loops=1)
        Index Cond: (project_id = 'p00'::text)
        Filter: (((status <> 'open'::text) OR (received_at < ('2026-12-18 14:02:27.85+07'::timestamp with time zone - '24:00:00'::interval))) AND ((strpos(span_id, 'zzzz'::text) > 0) OR (strpos(lower(COALESCE(session_id, ''::text)), 'zzzz'::text) > 0) OR (strpos(lower(COALESCE(agent_id, ''::text)), 'zzzz'::text) > 0)) AND ((parent_span_id IS NULL) OR ((SubPlan 1) = 'workflow'::text)))
        Rows Removed by Filter: 4374
        Buffers: shared hit=4099
        SubPlan 1
          ->  Index Scan using spans_pkey on spans w  (cost=0.43..8.45 rows=1 width=5) (never executed)
                Index Cond: ((project_id = s.project_id) AND (span_id = s.parent_span_id))
Planning Time: 0.054 ms
Execution Time: 1.928 ms
```

## R1v runs page 1, scalar-subquery top-level rule (typical)

```sql
SELECT s.span_id AS run_id, s.trace_id, s.parent_span_id, s.session_id, s.agent_id, s.agent_version, s.name, s.status, s.error_code,
  s.started_at, s.ended_at, s.received_at, (extract(epoch FROM s.started_at) * 1000000)::int8 AS started_us, s.attrs->'hops' AS hops FROM spans s
    WHERE s.project_id = $1 AND s.kind = 'run' AND (s.parent_span_id IS NULL OR (SELECT w.kind FROM spans w WHERE w.project_id = s.project_id AND w.span_id = s.parent_span_id) = 'workflow')
      AND NOT (s.status = 'open' AND s.received_at >= $2::timestamptz - interval '24 hours')
    ORDER BY s.started_at DESC, s.span_id LIMIT 51
```

```
Limit  (cost=0.41..21861.84 rows=51 width=206) (actual time=0.013..0.137 rows=51 loops=1)
  Buffers: shared hit=109
  ->  Index Scan using spans_runs on spans s  (cost=0.41..44580.58 rows=104 width=206) (actual time=0.013..0.135 rows=51 loops=1)
        Index Cond: (project_id = 'p05'::text)
        Filter: (((status <> 'open'::text) OR (received_at < ('2026-12-18 14:02:27.85+07'::timestamp with time zone - '24:00:00'::interval))) AND ((parent_span_id IS NULL) OR ((SubPlan 1) = 'workflow'::text)))
        Rows Removed by Filter: 14
        Buffers: shared hit=109
        SubPlan 1
          ->  Index Scan using spans_pkey on spans w  (cost=0.43..8.45 rows=1 width=5) (actual time=0.006..0.006 rows=1 loops=12)
                Index Cond: ((project_id = s.project_id) AND (span_id = s.parent_span_id))
                Buffers: shared hit=48
Planning Time: 0.042 ms
Execution Time: 0.144 ms
```

## R1v runs status=abandoned, scalar-subquery rule (typical)

```sql
SELECT s.span_id AS run_id, s.trace_id, s.parent_span_id, s.session_id, s.agent_id, s.agent_version, s.name, s.status, s.error_code,
  s.started_at, s.ended_at, s.received_at, (extract(epoch FROM s.started_at) * 1000000)::int8 AS started_us, s.attrs->'hops' AS hops FROM spans s
    WHERE s.project_id = $1 AND s.kind = 'run' AND (s.parent_span_id IS NULL OR (SELECT w.kind FROM spans w WHERE w.project_id = s.project_id AND w.span_id = s.parent_span_id) = 'workflow') AND s.status = 'open' AND s.received_at < $2::timestamptz - interval '24 hours'
    ORDER BY s.started_at DESC, s.span_id LIMIT 51
```

```
Limit  (cost=0.41..44579.55 rows=1 width=206) (actual time=0.013..0.863 rows=30 loops=1)
  Buffers: shared hit=4037
  ->  Index Scan using spans_runs on spans s  (cost=0.41..44579.55 rows=1 width=206) (actual time=0.013..0.862 rows=30 loops=1)
        Index Cond: (project_id = 'p05'::text)
        Filter: ((status = 'open'::text) AND (received_at < ('2026-12-18 14:02:27.85+07'::timestamp with time zone - '24:00:00'::interval)) AND ((parent_span_id IS NULL) OR ((SubPlan 1) = 'workflow'::text)))
        Rows Removed by Filter: 4344
        Buffers: shared hit=4037
        SubPlan 1
          ->  Index Scan using spans_pkey on spans w  (cost=0.43..8.45 rows=1 width=5) (never executed)
                Index Cond: ((project_id = s.project_id) AND (span_id = s.parent_span_id))
Planning Time: 0.044 ms
Execution Time: 0.870 ms
```

## R1v runs text search no match, scalar-subquery rule (typical)

```sql
SELECT s.span_id AS run_id, s.trace_id, s.parent_span_id, s.session_id, s.agent_id, s.agent_version, s.name, s.status, s.error_code,
  s.started_at, s.ended_at, s.received_at, (extract(epoch FROM s.started_at) * 1000000)::int8 AS started_us, s.attrs->'hops' AS hops FROM spans s
    WHERE s.project_id = $1 AND s.kind = 'run' AND (s.parent_span_id IS NULL OR (SELECT w.kind FROM spans w WHERE w.project_id = s.project_id AND w.span_id = s.parent_span_id) = 'workflow')
      AND NOT (s.status = 'open' AND s.received_at >= $2::timestamptz - interval '24 hours')
      AND (strpos(s.span_id, lower($3)) > 0 OR strpos(lower(coalesce(s.session_id, '')), lower($3)) > 0 OR strpos(lower(coalesce(s.agent_id, '')), lower($3)) > 0)
    ORDER BY s.started_at DESC, s.span_id LIMIT 51
```

```
Limit  (cost=0.41..31198.41 rows=51 width=206) (actual time=1.925..1.926 rows=0 loops=1)
  Buffers: shared hit=4037
  ->  Index Scan using spans_runs on spans s  (cost=0.41..44656.37 rows=73 width=206) (actual time=1.925..1.925 rows=0 loops=1)
        Index Cond: (project_id = 'p05'::text)
        Filter: (((status <> 'open'::text) OR (received_at < ('2026-12-18 14:02:27.85+07'::timestamp with time zone - '24:00:00'::interval))) AND ((strpos(span_id, 'zzzz'::text) > 0) OR (strpos(lower(COALESCE(session_id, ''::text)), 'zzzz'::text) > 0) OR (strpos(lower(COALESCE(agent_id, ''::text)), 'zzzz'::text) > 0)) AND ((parent_span_id IS NULL) OR ((SubPlan 1) = 'workflow'::text)))
        Rows Removed by Filter: 4374
        Buffers: shared hit=4037
        SubPlan 1
          ->  Index Scan using spans_pkey on spans w  (cost=0.43..8.45 rows=1 width=5) (never executed)
                Index Cond: ((project_id = s.project_id) AND (span_id = s.parent_span_id))
Planning Time: 0.052 ms
Execution Time: 1.932 ms
```

## R1 runs deep page (heavy, after 2,000 runs)

```sql
SELECT s.span_id AS run_id, s.trace_id, s.parent_span_id, s.session_id, s.agent_id, s.agent_version, s.name, s.status, s.error_code,
  s.started_at, s.ended_at, s.received_at, (extract(epoch FROM s.started_at) * 1000000)::int8 AS started_us, s.attrs->'hops' AS hops FROM spans s
  WHERE s.project_id = $1 AND s.kind = 'run' AND (s.parent_span_id IS NULL OR EXISTS (SELECT 1 FROM spans w WHERE w.project_id = s.project_id AND w.span_id = s.parent_span_id AND w.kind = 'workflow'))
    AND NOT (s.status = 'open' AND s.received_at >= $2::timestamptz - interval '24 hours')
    AND (s.started_at < $3 OR (s.started_at = $3 AND s.span_id > $4))
  ORDER BY s.started_at DESC, s.span_id LIMIT 51
```

```
Limit  (cost=0.41..2569.60 rows=51 width=206) (actual time=0.605..0.731 rows=51 loops=1)
  Buffers: shared hit=2391
  ->  Index Scan using spans_runs on spans s  (cost=0.41..105840.81 rows=2101 width=206) (actual time=0.605..0.729 rows=51 loops=1)
        Index Cond: (project_id = 'p00'::text)
        Filter: (((status <> 'open'::text) OR (received_at < ('2026-12-18 14:02:27.85+07'::timestamp with time zone - '24:00:00'::interval))) AND ((started_at < '2026-06-01 18:46:17.115+07'::timestamp with time zone) OR ((started_at = '2026-06-01 18:46:17.115+07'::timestamp with time zone) AND (span_id > '345942c28a3876cd'::text))) AND ((parent_span_id IS NULL) OR EXISTS(SubPlan 1)))
        Rows Removed by Filter: 2443
        Buffers: shared hit=2391
        SubPlan 1
          ->  Index Scan using spans_pkey on spans w  (cost=0.43..8.45 rows=1 width=0) (actual time=0.006..0.006 rows=0 loops=16)
                Index Cond: ((project_id = s.project_id) AND (span_id = s.parent_span_id))
                Filter: (kind = 'workflow'::text)
                Rows Removed by Filter: 1
                Buffers: shared hit=64
Planning:
  Buffers: shared hit=3
Planning Time: 0.084 ms
Execution Time: 0.739 ms
```

## R1b spans of the page traces (heavy, 50 runs)

```sql
SELECT trace_id, span_id, parent_span_id, run_id, kind, status, name, started_at, ended_at,
    attrs->>'tool' AS tool, attrs->'served'->>'model' AS served_model, attrs->>'requestedModel' AS requested_model
  FROM spans WHERE project_id = $1 AND trace_id = ANY($2::text[])
```

```
Index Scan using spans_trace on spans  (cost=0.43..2455.15 rows=674 width=214) (actual time=0.077..1.295 rows=4080 loops=1)
  Index Cond: ((project_id = 'p00'::text) AND (trace_id = ANY ('{50178e105a2caff9cbc8f32025fc3d89,ca8737fd64e9fe86d6b2f303640a1b27,86f95bc5fc5f2745cb50b577d07a618b,451775e0ecb5c052141ea0d137fd002c,6d91978a74e0197a459b340fc1b98780,a9398163d28cffa85039191f86997d27,2bccdb40e6110fc78eff54ca7b74b021,9403f1cf513756d5cddcfd1e2e8ad090,ed7937e7dd141c2321412aefe88ef0f2,bcb0fd7d935a8f049d000dae3365c8d4,5c4d0c5de050dd80d30dae579f8b76b7,d5caea54334ab8009337cdddf428ee16,0029eba33b2d42ee3e000b8017cd4a83,2da6702c015fb4adcba91f00d0096361,f87426ecac39eb739567d57f10ae100d,2fe7f7303957ea0500ae0c23b7b28992,bd399d29ba057b5aba7ce8d685b46e50,9612bf36a604af2ce4112808784f8d55,f8da520d2bc35cbdb37885cf4fc643ac,35ebfa667ff00a84cba02e9e3dcda8ac,2458439cbee1e19e43eebc1f02507d22,e4d5a4bbe61ce1bf77d37fd7da191546,2636a91fe5d44635cc3fdbb453df4183,5cffd67f9ed69c106d0aac3bed2fa9a9,8877e96e8fee49f8989a6ac3c141e42d,f04a5bab2ed599fdc8709b7e9cb09531,c6a57a912da65de04f207f45f262f6e6,3f921f6f1fa12e3e9564aa78ca03d518,e141b85dd5f8a7e6342d9aee37e75bd6,6bb2e1e771a0953443e033c624854bc2,208aba6b48f6dbf89cc9e0e38b60ae4e,4f49b0a518bbafed15044265025d79ae,0c9a3f5dd750f262ce0aced4372a91ba,c1c64f25066e0d30b4dda0bfcdaecb21,e352a1f60c924fe7d99c36da00ec3aee,8f370bb9822444c7b02d94dc01c207f7,6ccdfe5bf507a669e34dd3d4d8712334,c7f101f0f4d1b7440b52c7b684451f55,0772b30599f7c9bef82f7b07468cf812,21a581fab20c7d755c9411132ef4d9bd,edc4c661cc3026bbbdd68f3027e35d22,880269a854945444f4accd1ff5128551,4165d6046fed5e5bbde8b935ba30b744,7ff0917f8593b073e11b03179cc08850,8d3d302ecb57bd7616e048d6503e6c99,e18cf789a19c3c3d460c14d8df928776,e294e2a3f4654ab56e55945a6667b4c8,d78521f195445fa5df92ef25544022e7,cce76aa39a4daf8f1768ca66a8d5c5d2,66ce1a4a37cdca982a38a6f28b106984}'::text[])))
  Buffers: shared hit=473
Planning Time: 0.129 ms
Execution Time: 1.383 ms
```

## R1b' per-run counts of the page traces, grouped in SQL, + parent run of each run span (heavy, 50 runs)

```sql
SELECT s.trace_id, s.run_id,
    count(*) FILTER (WHERE s.kind = 'model') AS model_calls, count(*) FILTER (WHERE s.kind = 'tool') AS tool_calls,
    max(CASE WHEN s.kind = 'run' AND s.span_id = s.run_id THEN (SELECT p.run_id FROM spans p WHERE p.project_id = s.project_id AND p.span_id = s.parent_span_id) END) AS parent_run_id
  FROM spans s WHERE s.project_id = $1 AND s.trace_id = ANY($2::text[]) GROUP BY s.trace_id, s.run_id
```

```
GroupAggregate  (cost=4.12..8193.94 rows=673 width=98) (actual time=0.151..2.555 rows=64 loops=1)
  Group Key: s.trace_id, s.run_id
  Buffers: shared hit=529
  ->  Incremental Sort  (cost=4.12..2478.43 rows=674 width=93) (actual time=0.130..1.850 rows=4080 loops=1)
        Sort Key: s.trace_id, s.run_id
        Presorted Key: s.trace_id
        Full-sort Groups: 50  Sort Method: quicksort  Average Memory: 32kB  Peak Memory: 32kB
        Pre-sorted Groups: 42  Sort Method: quicksort  Average Memory: 35kB  Peak Memory: 35kB
        Buffers: shared hit=473
        ->  Index Scan using spans_trace on spans s  (cost=0.43..2448.41 rows=674 width=93) (actual time=0.075..1.047 rows=4080 loops=1)
              Index Cond: ((project_id = 'p00'::text) AND (trace_id = ANY ('{50178e105a2caff9cbc8f32025fc3d89,ca8737fd64e9fe86d6b2f303640a1b27,86f95bc5fc5f2745cb50b577d07a618b,451775e0ecb5c052141ea0d137fd002c,6d91978a74e0197a459b340fc1b98780,a9398163d28cffa85039191f86997d27,2bccdb40e6110fc78eff54ca7b74b021,9403f1cf513756d5cddcfd1e2e8ad090,ed7937e7dd141c2321412aefe88ef0f2,bcb0fd7d935a8f049d000dae3365c8d4,5c4d0c5de050dd80d30dae579f8b76b7,d5caea54334ab8009337cdddf428ee16,0029eba33b2d42ee3e000b8017cd4a83,2da6702c015fb4adcba91f00d0096361,f87426ecac39eb739567d57f10ae100d,2fe7f7303957ea0500ae0c23b7b28992,bd399d29ba057b5aba7ce8d685b46e50,9612bf36a604af2ce4112808784f8d55,f8da520d2bc35cbdb37885cf4fc643ac,35ebfa667ff00a84cba02e9e3dcda8ac,2458439cbee1e19e43eebc1f02507d22,e4d5a4bbe61ce1bf77d37fd7da191546,2636a91fe5d44635cc3fdbb453df4183,5cffd67f9ed69c106d0aac3bed2fa9a9,8877e96e8fee49f8989a6ac3c141e42d,f04a5bab2ed599fdc8709b7e9cb09531,c6a57a912da65de04f207f45f262f6e6,3f921f6f1fa12e3e9564aa78ca03d518,e141b85dd5f8a7e6342d9aee37e75bd6,6bb2e1e771a0953443e033c624854bc2,208aba6b48f6dbf89cc9e0e38b60ae4e,4f49b0a518bbafed15044265025d79ae,0c9a3f5dd750f262ce0aced4372a91ba,c1c64f25066e0d30b4dda0bfcdaecb21,e352a1f60c924fe7d99c36da00ec3aee,8f370bb9822444c7b02d94dc01c207f7,6ccdfe5bf507a669e34dd3d4d8712334,c7f101f0f4d1b7440b52c7b684451f55,0772b30599f7c9bef82f7b07468cf812,21a581fab20c7d755c9411132ef4d9bd,edc4c661cc3026bbbdd68f3027e35d22,880269a854945444f4accd1ff5128551,4165d6046fed5e5bbde8b935ba30b744,7ff0917f8593b073e11b03179cc08850,8d3d302ecb57bd7616e048d6503e6c99,e18cf789a19c3c3d460c14d8df928776,e294e2a3f4654ab56e55945a6667b4c8,d78521f195445fa5df92ef25544022e7,cce76aa39a4daf8f1768ca66a8d5c5d2,66ce1a4a37cdca982a38a6f28b106984}'::text[])))
              Buffers: shared hit=473
  SubPlan 1
    ->  Index Scan using spans_pkey on spans p  (cost=0.43..8.45 rows=1 width=17) (actual time=0.001..0.001 rows=0 loops=64)
          Index Cond: ((project_id = s.project_id) AND (span_id = s.parent_span_id))
          Buffers: shared hit=56
Planning:
  Buffers: shared hit=28
Planning Time: 0.232 ms
Execution Time: 2.576 ms
```

## R1c usage of the page model spans by PK (heavy)

```sql
SELECT run_id, count(*) AS calls,
    sum(input_tokens + cache_read_tokens + cache_write_tokens + output_tokens) AS tokens, sum(cost_usd) AS cost_usd, count(*) FILTER (WHERE NOT priced) AS unpriced
  FROM usage WHERE project_id = $1 AND span_id = ANY($2::text[]) GROUP BY run_id
```

```
GroupAggregate  (cost=5043.23..5055.32 rows=321 width=97) (actual time=12.990..13.207 rows=64 loops=1)
  Group Key: run_id
  Buffers: shared hit=3364
  ->  Sort  (cost=5043.23..5044.04 rows=323 width=56) (actual time=12.975..13.007 rows=1511 loops=1)
        Sort Key: run_id
        Sort Method: quicksort  Memory: 167kB
        Buffers: shared hit=3364
        ->  Index Scan using usage_pkey on usage  (cost=0.42..5029.77 rows=323 width=56) (actual time=2.611..12.047 rows=1511 loops=1)
              Index Cond: ((project_id = 'p00'::text) AND (span_id = ANY ('{da328a19226115ba,66f6c8f69ba8556d,74b9d81bf626385b,bb9da9ee112dcbc3,ea2859c2ce2496a2,9d138494271a56d9,f2da049a7bb86c2b,de3e687aea2fccb0,21b3623c04386143,e8a2b42ec9ec2f90,9dd579a75f4a6c38,61531bef085af76b,24242f5ad8d9f538,77d5accb5c9ea7ba,a277f8bfd7c8d42c,ec65a2ed71ad7851,c77f9273e73a4ae5,bca1b92027a0f5f5,4dbbe9a31f0fe4a5,b94da59bcf823747,818f1fa41b20027e,669e68b7d14011e5,289ed1af4ac6c1a5,55376d76707e8095,b8b302afa4527c5d,e267985fda494710,e857b4c50bdda8a6,b0c681782aa537cc,240b36ef881aa6c9,a6626bcd22650bcf,f8d6ddf75a90aaec,b7bc1288a0d2df65,c9b9fdb76213ef7a,eb5f74f0fa60572b,1b67b267ed18e8ae,ad62bc9c0eec3e91,f309424731660a53,d01f83901ae7eb7e,715c2fb1d65abf29,c942d792f6f9a7d5,0c5b643849b076e7,554ef93f0c7245c0,0ec498d0f12b73a3,4f426d08d27ec2d8,34aee4a2ee653a28,57e4467135fe2b12,be15da64d9a2b847,07e9ebd68066e77b,d57053569828d596,3b50472fef9964f4,b61796a42dec9101,c02625d2dfd88302,45e6a806003af50d,049144bd5f72bd0a,9fcbe611e3007ac3,c645d3c390dc5d48,84d3798881e88625,bd1a67f8c8c1b198,ec19086d9c996475,38e8a775e82e9dd5,1442421612250180,b1186dc338a1664c,2c691b1cbd050c8c,ce84a5c6260d55b2,cecaaf9fbe03e250,d8bf434e9fc66e1c,c5899fdf70332cb3,671d7402d670606d,54ed006e19b50dea,9e663b4e39159d1a,db083c47d8911eef,fec8d05c96e499c8,ad0082f43286e449,5eb283ea686e538d,b5e47584bb56a24f,e2ce3101ed2cc51f,11abd7e2c97c194b,9980d42fd0095655,3f9e2a9b290b5f39,9e4aa082754d1f2c,38ea42485c3d77ca,b0979dd7e6d17b5b,d08dc9c694b051ef,ed849ae1b1761c15,c9819d0eb9fedd13,9195b9b5529d5bb7,0fdc0a7c2cd7b043,1c8dd6046b30989a,0f1176f2fd66280c,4c13397e8d8fd402,bfed87e21d7b1e9a,73b5c2245b62d206,acbe8b1d9ef1ba94,903df2fb0a2bea2e,fbc6faaeceff05e8,b52350baada40a75,95928f3b5f32a0c9,59e67b8dc7161579,ec2263836f1a5e39,584baedbfc414614,f583afc8e4370919,cb3c5567ef0136d1,9b5c2372073737ee,9b528f71c7b6fcfa,4cca8332c7b73509,76c7f2bdcd7fb06f,3e6aacbf92d2fd4e,18612320aa8dead9,83fde1a15cb9271e,512441800ed2860f,c2848ac0c34f5caf,1c78393467851f6b,447bfde3b9f42178,b3467038e4569ff8,78808304f15fbf61,6dd946a4eb97da73,b159c250dce3e25f,0268e16855dafccb,cb2ec00966330340,f54958c70e4ba9c4,3d5e3acca9696a15,c951643234d7d460,89e75e0dbb22fa1a,b764bfcc7daae4bc,fda99020dd17e870,8939b9313ad6259b,14c4d7f18cd4ab5f,1947bc6dace156d9,29f6fe07c19ec9cd,31dbf37cedb155f7,11760a2fd247901e,72d257c4b95b3a99,0fdb4efbac35ef62,b2760d8d139a863d,c832a05650ba9b1e,4b9922e0f138b813,fdaccf1cd6fb08c3,9309ecf3583c0552,21f879c1e4a81bf7,3edff444624d42d2,0cbf9587b9b0d732,73ed4bdc12d573b5,d0f39c74fe2c08e3,abd0b2306418d0ca,f0f2122f955b20e0,f06ace9c197df337,4c143717619f1175,cba67068492ad14f,8e7f03490925632d,51e053229f5d55ac,56c4c540424a4c27,c43efd9096d87521,c7e909c4220d2891,fb4c476f97c79d87,aa98f48c3f0ffb1b,7d57d698265312a6,6ee1af65b8ad264a,7abef3d29e943033,c9d2d7df8ab15b71,2da01a6057811735,d64556113183cbad,00aca9f80387b41e,d8cdb199c386095e,6d46028d65ecf665,b6509bb7ab22cd34,ffca61611e540279,15d8384e3a5db082,1c7cdad1278c7aec,6e70a2bb895fc0c9,33ecf39a1ba91fdf,3048d53e46bbceb9,504906e64f094f1b,d59ca5c42caa85b8,c4761f5986f24cc3,ec52b2c27f35533d,94e25a976d5339f0,7d2df7b7c2365a46,718d009cf527a304,034f1eede857897f,d46cce6d13a08aec,a2851fb795e1af85,c3af95616b8da590,cb18bcf104523958,7163643d8aa3f979,bfcc832b17365686,ce6c8c89490b6b3e,1e88975766d05634,89e3890408472648,02e2ee18de63d3f7,ff0a4c3d4807699d,9625c5a7a6d4485f,8e479d2c08b8b0fc,ae7369fc9a34c203,eb113fd194059ee7,0311c2d438d6becc,e54afcccb7e3f464,379adce26ce19919,e80de65beb9dd203,8c5fd4135a11c40d,c5e69e58b12aefd7,8414bf257849647a,958389ed6b2624a5,a626117777b80a68,fdc82acbafe722ef,2d983e93253f7664,6fb8f8fc3f0cd88b,c816d4c76aa4c7ad,be12d49a40e5cb8f,8b388cbd43987557,416dd039d2767f75,0ce5bfbe0a25a72c,ffa377b57143c1de,8ef9ad33d483f3b6,d787eaa319684c5f,bb7e27beb1b706e7,d01b789c1502ce6f,786ce651f9c6dfe1,d3fc13c8a0da6510,8ee92a2d36598bec,c81042e2c3c12ac3,82a6e8d479b0c60a,705e37d949e34ef3,039aba66db2acf34,45e9a5be63fd301c,932b98c6f4f97e33,fd450fe755c8e276,776df058d7a43912,d5427911e6b124dc,fdfb76c440f0bbcc,7d6d02718bfd4b32,46924037911fd1fc,3155b068e0db0ed4,2abae99481dfe2fa,142bc208f44b90dd,a44b82c40f5b7053,eaf8de57f4d40e8f,e56b07823a2a7e7c,93b0f9d8e42141aa,c664851f68cc1739,3ae4f4ea08e39606,3a17ff3fe47e1f96,19003901cda59948,e79a6bf9749feb6d,d4254dc6772f64fd,d78ba81f2076273a,2bea345bd4f7bdf2,c6445cb1392d12b0,f8699cab54aa75be,c5d8411e18a06b8d,c6fe3017b85578ca,db5660336df0b14b,aa64fe33e32b4493,05972e49872c5d1a,d4b93eaa1c800193,b1a151ce63df2b13,e7ba1c32f418c68c,99ee26cedb2ae287,b51154b22fb721ab,a52cc5570755e9e9,683ad3071ef759a4,69441907b1b265d5,e9f585186729e83e,7990cca4944c4d8c,d4a27630420b81c3,0288a460d2396b0c,0aaf6008753116f5,252973859d658953,16f227341421f594,83140e56e2c1d713,000748bb838334cf,e59317e2c781c8cc,069b4d018a7b1931,b1f32603e2184156,0f8e030b913c1318,de150a26a9b2c535,98063bb896ff3670,b2c7cf0ba1dfd114,98728657f83cf720,03cb5e345dac67ae,269e0be06ff98f84,1d7f39e3cc88a3ba,49c1b833cb3d5534,7cb0489b4fea69a0,75abb9688cb1f113,3d135f32ec935d7e,4a7398e0fcd7e237,519e889ee2a4e3cb,044c40914f7ea168,2c3bdd7eef0183d5,089a656d9b28420c,e2ab34cc1a900982,9d9d2b8b60e0f33d,530ee22f608313fb,752442ca4114b96d,37d016556d28d629,2cc5ca2e8ba7ff09,aab896a7f7c71347,6be73808cc95ba48,7b435789a21e508c,657680a83ae494d9,8ed862f072d97777,cc9807364a12fd1d,c7f065a5d2cb01fd,2be9fc6ab29c0d52,8f5cfcb5d096200e,45d0ab1bdb6d4721,16ebb6ce1b57f52b,3f8473b8952bc49c,9c136d1221c18ebf,dd9012a073ff0dc5,a92c8e57a3b19083,e919015c68606e4f,a00130ef74f59db4,d0da3073bf495205,721c575c9e29a3bf,f4b2752d1dd2ee1f,97df0d24e011cd6c,51f54844d71ceefd,1c0f1a543611d6ce,6b236b9b9b020f9b,6c2cf7893f9d48b0,24e6b0c831b6d634,3b332a2e0cda0945,f7c3755e0e91c054,564a26f87caf4388,a84b782c17cd5a54,a7d3511fefdf559e,03293a615a0dda19,2ded442bde3c664d,a2199d31aa89dbb5,b4913db490802a7c,44e542d0f70d6ce0,941eeca46e24c120,07d5b095e0308f19,1ae8f1e15b5f0443,2e12148308c21a78,42205cea3a1cf845,5a98fe4f4b209498,5dd7edda951001f4,dda3939cfe21b0d6,cc7c731dbf4a990a,7e01b7930d3f1000,1dd1472d5b35dfbb,3c5c64900956e724,bb58d1773b414373,e04e10828f89cfe6,f5df672126c5f6a3,1f1e62f2f93ba86a,3ccf59c4e45998b8,561150cf3bda5c02,352d4416551eb0be,9536d79e51c65848,bf438ab71b01052d,00df39f451ca4cd1,e83a442050d6dcb0,47de993e226d5601,554ad9f3498db06e,560c217c4a35b24b,8000fe97807e1f7e,9c0345d7613c6a69,0e5c6be1b35558ee,bce7f6c683ac262e,1c5a351bc413b337,f1954a4ce73f0ab9,d2837ad8ec1e4349,2658126d2c70e39d,1132c3844a41a9e6,1bf527e4aa0b21f3,5b465981e08057d1,367ab6490a411ef6,05330c71f0364a0a,371e40d650360f54,a725f92af90b7268,1d19ebb32f065038,26f5ddf492be7248,32324ed7512264fa,af8f638b4bae8c66,3e3aed41e8b40972,289ce8c03d875a62,494b52d14e7fadc4,f84e5443ae42ac39,9651777fb01104c2,1729db5c290ec587,466be71f26be9b75,d5c890c834f3ecc1,01edeb89a602a9c1,7353f19eb69b8132,d4236a9fe85c2538,0c55244ffc8fda38,4b1f386bc3d587a7,d4bfb5573cc66b62,dd670b15cfb99623,e48c1ebe93fc7dd1,f90b43d1e30f0140,979ce5dfa943a03b,cd521e74daae7da0,d11921f3b61b7dcc,f95e1534bf743bef,79d201d1e9f3355e,cb596199257dbd72,033268423e086237,c7a0df621fe6ea06,7a345d42c5c14fa3,4042883b80173b31,5c1cbd3efff6f558,6dd3150f0b6b3648,528e40cf944c42bc,7f693e2edb4afe91,53c9eb501cb9ef82,db69051da0e626df,f2531e2cf9b05b15,30a84c8eb8af3223,bed96924576fe23c,a4cd28e6aa9b18ce,00a733811159ff27,0d08ef11554540d8,d0a13fe1b585f144,58a0e103ff234e7b,58b8c4937e8d936c,3bcc3b142f9c4fc8,9202c84c98d5d897,c87058d10cc27810,7bf89b09007e1304,f9395494d4bb87d2,47d73a5676a85555,6bf05d427db03463,46abce1f2b3b339b,7a3027ce5789b723,b6256cf00be0b16f,42d46d76acb187e2,64c6b8c127931799,059f9c703b6cb329,d52d0492a7f8ace3,3d99f57ff43def22,cfc70804ee2ffb5c,98e512d54d6a4d82,29a7d7dfafeb3a6f,5dc28548271f3a53,22a35ea05adef1ce,3c8ba447f24dad7e,550a62ec629599d2,de6d0764062afb0b,8366e0d56563c780,60959b8ae2554530,45b26201c5756fd1,e0a456fb9cbf105e,22b7a42559c5edee,41b8e0e40bc4b230,b2bb25d003b778dd,d02c49a5bff4fa0f,74a7835c8516df48,1f2e0260664765b1,113b9d33a37967f4,19f541e69f708d7d,485e27869647b2b4,46ed97f699bf96ab,b335339e92c6502b,a707ccaca2c1d899,0fea0642a06ad4d4,9412c9070f9c146c,37744ade3183f3c7,2a140abe58c8af16,c7e76b7ce5e0b042,671740789c50cefb,770a0620d50c01a3,73d671d42473e578,cef0f2ebed2622d8,5d660ff877cdca15,71ac4afebf32e75f,a7d16993cce400bc,70571569f702d4cb,37d85c7a058747f4,39330a61a5f73637,5ea2918173249a77,2467c5929345be39,3ec18624104fcb37,c983d5dd4d398391,2cdc35b00fe787bd,d1cb4aea4d869edc,1a2cddc4ea279aae,c08ee7eadcac8acc,a18d478844122870,7675bf5bbf1406e8,ebe9500a1abc49f4,f1c292d912ccbfc1,8c2df8595c021ffe,495d2d483deebf0c,5fffe141af1c027c,91d029cb6b1cec52,27328b2b8b60b37c,8e608f4c8f23ec83,edce34ba6634de75,d97ccc4e24569b97,d62b4f17f97d1cfa,aef47911a8b6cdaa,e4e0e7cc9755e714,9c53c710d4a41352,a3543d3d0b8c87ba,ce9f766b287239fb,d29ffdadbeb6ca2d,b7ea53e526ad23ce,ccb1a6f49c766943,e08e79ba12e24ee9,f78cd23ff3b1020f,8664df9cc703289a,5c73ea756a36f6bb,f590ba9dad4efa16,ad4fe436a48c4c25,3be63ff92f170cab,0baa5d5afd76de5a,4d5f1caa5b13f20d,f707da9e19c93e4f,da2c90d36e28cc42,b44624ef09ba8219,8fb36868cdbc0252,6eef7738c3ed679b,31f185c174afac7d,8282956f34ba1779,968259473541444b,1aa5cb27683e1de8,c720dfa0c17cf8df,04ba497706aa0e26,0525c73f40c940de,7f61f22826fedf00,f0fca24c5cf4299a,1760ae045f6a6d09,b49464c63969c1f2,facd26ebe50e058b,f14cc1dd809f5009,7d3aad3af8b3c63d,d347aa6d2192c61e,a647bed69dd08f3c,ceeafcb786fdf451,7e4be36c452a222f,577c7be36c2b819f,2250309d441df068,0e9b300642854b6f,c02e17478dd5d0c1,0921043ff02fd0bd,284539d3a93835c3,e1539bc3c1a76b43,e50e89f10b9e7e7e,07f378951c4f95aa,0ff1d84a3fd4de9c,50563229e1f18278,fb1cb5aaa9efe3bd,97899ea9dcffd34c,9a830c7440cb3aa9,758ec80bc4a7e5c5,0ecb8e81521bdfa2,096b0b6f9baf7a8d,28800a47271527a3,23eac2c1fa4c9902,a12ad9b08cf39e0c,e536257721ed3ea3,48ccbad5c8cfba10,614b013855064515,fc1b63911b2ae5aa,c1bd5661c8f072ec,e8505e23a2b35175,da566b44f8ad6523,0a0154884642d6c5,33b81e8d23bf6791,d15a2eb64c52ef18,166b12eb880fd71d,3bada538113405d6,1d41acc61dbc5cec,77b74834556e315f,323c21c65c3b3835,1fe967802435f130,fe23c1d62ca6a71c,ba19baf8e8ea5e64,2998f4b9c26fb740,cfa6c5b58e52fefd,8372333a09549171,543dad0ba233f969,ba4dec0e2903cd7e,8f91c2ed310e89c4,43bca5aec3bf6728,838de223356de5e1,65c8934411131640,9932e4cc6d1f08de,fa83e1a618dc814a,e99cc5f0172a546a,73e3517247a763ca,976170319578bd82,b42ae3c585430c01,7fea40b2d3f5d34c,a5f1234e61e99281,6113b120b2acd1c5,ea0f54947da23c9f,50bbafd8474f63b6,89708964c7efa6a9,5d3f916686fe0a7e,6119101550d3a044,863a663d2f417441,29e60a49ce08c4e1,744c367b0fd6ccba,220d4a1e57bc3f41,15f80af4d7c40b9e,9c12d7f1d52fb3c3,7ae74a52d40b29bd,2cd8858b922f6ef7,bab0be63d118f517,cb111946e4b93ed0,bd8b37b1a409a30e,50829f1b1621f87c,91397e055af0da01,2b6bd5cc182f1bf9,a5fdb846b5b8e126,105c33afa720f452,ec090a754c4262c5,8d9c6e05f36b7b7f,491d26a9faf1ef34,b61d750e72dae8ad,8a27dfb98fe925c1,cf6ecb5827cde5c7,16d8b9b2c3254685,97e3a9c0b8d758b8,f40a8583bcdd62d8,d0c60e7e761134c0,b78324a9cf00a387,ac9f23161b2c2d12,f659d1beeac38619,38565e0dfd6979df,197040d8316a2956,56c310fffe430b03,367e4ec88a0379cb,95f02b09711fa439,df245b6b1818c21c,fc9023652b534afb,e27ed0153221f885,a1101ab734ad8224,6bc156e9225b53b3,46edc42d01345ca6,4b5322cd06a32502,c0cc78440422c0d9,5eb3dcc9e429561e,e1d25fa68f75beb6,09ca8ed17768e562,fc7723a004d4bec0,b0ebbc28ffaccf01,27891467a944a734,27f811539277a692,2e91e8c74999f09e,a8148ad7b984efbe,9a2e7cb966586ae5,5435c1b073b2ed7e,eeeed18f7494cdee,a73ffc847562dbbd,b9fa54bd00f0d058,d7ebcb47b0ac8ca4,0390a0c0d8594fd1,421315740bfee93c,cfa7cd517ff217e2,aa51837fe369c812,cfbc2b4157a26b46,53c14a651cc6e584,b520d21d56ab5697,32bbc81cddfa6ed8,315b14c6b08e01d5,1bbb27b69ca73502,8266354310e7c40f,6f0d88acab3e0613,01f24bdfca2d9465,2b55ed974c02f542,13d47f6c9cc845a1,2748352419cc2328,1ca7275393da16de,bdd048ef0d7eeea2,b96d582c5992b03c,337bfa2b070faa08,3ab6017f0536cb30,2c8cc8ed841ea0ed,622e74865d287ecc,d3ef16a7f801620f,5474337b80e9d1f0,722c484d1c4980ba,e3e0036077ce0303,ec94079995159b3b,260b0b9092d274cb,d386c28564d60db9,acb4ec583c069aab,83ee922030e0249d,c12d80124347ba8c,e106e4c3f5777cc0,9b2bc492f8211936,28b4b88b2d661d74,1eff0962b9d742d6,9ac53fbd85aefe9d,3c43b8d596d0e88a,5c862e18807ad32a,f9f81a8c0e59b82f,b92155fc213c6dbf,fbc1d597e4eac9f3,ff00d1b8d124def2,dc8e3ce40fedd017,148203db8decfe64,fe2beb9b300fd5f8,80a709a540ffc194,1c9ffd3816c9df1f,dc56845b333b6eaa,7ab9c9f76976bec2,59a088351ff5c013,1d560444a5bde147,b783cfbb5d857824,1e14f7b895279798,c060b24cf9ec7849,3c47b4b6980a6bfa,879a681abf000ec9,367ad4d2f8f87e84,a0354b767c410c44,03112f9f1cb5fcda,4ff38b4764c70e6e,37f608edab7d4521,f24ddde531dcdf4f,f77e6f9c3cccf323,f1113dc6a8e4095c,ef080adf5de1c6ae,140f0533b7ca021a,3fa01679c711c797,1914a56f0ad2afbc,732e08979c99ad11,c5a1545474db08b2,6cead209dfa2f34a,dd721cfb1cfbac44,1ce27cbe8e0001d8,707b553fbf12ac28,4c60a0330831e4c7,24d4de37a2980890,9667acb4fa7fba7b,db899cdfe671e574,a7be25bc3f844d47,d78d1d80ab6444ee,2a44b6a54f98b69a,76e014c5d1d4566a,eb01114677ddf6f8,a5bf90e2db9d9b5a,27001d77df7ab5a2,bf163ae84f5410a4,b1bc9eb3eecc5aae,518d67cfcd35b3c5,d156eb8d4cbdf8bc,39e0903158c072a8,13863eef74709698,7b6eec5a78511da6,0c86b7609599c55c,54aa92b818d577a7,cd75b4681eb21306,26ccabb30cf430f3,c2332bd44a1af3d8,a0dbc35f1a425f22,714207d6b7480537,b494a0be3bef428c,f094843091fedbf4,d75c084ee3656596,b2b534f6694dbcad,2af61d92d59192bc,2a568ed6344e5be8,9fd7527b4a426596,b34372efbdb430c5,75c06628c3801ac3,df0db7454f48678a,382f63bc320354d2,f95e4458bb27c48f,61f7a84dcf43dddd,4d3acabbad103d2f,fc355317824f8d66,67323e3149938a79,1f3f81c216d6d314,e176be9469ddbe17,69e61b266ed8db2d,d278975186eb212b,6ffd09d40e47c64b,2ab980d2aa5a81df,1eb4576b1c5c5dcd,a29a009dae66e4b5,2f0d9558bd53f36c,36496a74d3145ad2,73be32ccf14dc440,63b8e31ddf1af620,dd508c6da83ad9c5,cc35dcba6ad5f839,857a479be461009b,991a589396566407,4bbee0b7b2e8a62e,dfe4cb63b462b289,61ffd45b14df1e56,248331a9e0600e46,7cacded6e2ec9ec3,fd514e813e1616b4,1cfa6172c96c9052,90c694125d6b19c5,10085356c17641e7,3e6a2c16ba48c523,b0971940426c9fc2,05c9909da4ff0d96,bc0feed94fe500c0,dc125e04f50a6d3e,a339226e436f8ded,b294205fab12e4ef,5cadfc2175472934,fe14fd66911f44bc,4999523c49ecda7e,b9c85d3c0496b39f,987df0af020fcba2,cbd1c6925abee652,5ac5a479eb48763d,88b4ebec14f12aaf,b21380667aa3180a,670eb0908374de63,9b472998dbadf2da,4b322d4731a73104,e0eafb200c2664aa,a4344ca52e3cdcc2,c1e205cd822c7fcf,4d5d676525faf2ff,50946c08a4e05e4d,cd25ef4f2b862617,a80d17579ce14961,a4ae763a540ba171,5eca9f8c58ed8fe7,0a73f92811d2ec9f,20aa94f1042fe750,1c30c9c0e43c84e2,351589a545cbc40b,eed5103d96b1d5c6,b3f4d1535ddecffc,fbb5b777c6cdf177,5ea6aa8dc1cd8b18,91ace09f7cb9f8ca,edaa0ab06fa8be52,82a05519224731e0,152a1c0fb482a28c,12bf95048e63fd25,24b22903e92f479b,8e7caa84caf8f2c4,c3fb41ee70e0012a,fd7802a3dfa5cd6b,d2b66f2c39393b68,5764c50d07dd087c,e2d082f534b74a66,0ddeff60beb4cab0,ec19557a22895784,75205c5858d71b05,85e65a977c745b1d,a3e13262f90fd353,2dfba5effd0455f0,f7ffd0f06b9e3b1c,10deac8a326cc2d3,581865d3a00643a3,67e4723457c75903,a399edf94066fe0e,6781f9213da459e4,4fa54051fe4b038a,31535ded7c2d128b,66fe9b915e0fc9ad,d811b3ceca1f1056,3c1bdf786ee730e4,3a5f0db7a4736be2,e724afe786b2affc,e819f0f5130ee6d9,dd71a11fe5847c6e,95f1fd8f6bd99b76,90f0ccd832366226,886c6705fbdc93c7,ce7c6a604d2da7d9,97588880181bb569,cb1a8befd5aca7a2,39fa2628fcad76c2,ce4823e004c21be3,e4b18e5b92e84645,ee7c717ba13e82b5,5e5a0c788b0cce61,001f46287dc3c613,dc9b469df6708bc0,abe445a62fe69668,04730750db976006,a1e330bd7499422e,f291ac15a8738290,ecefa44777521349,6c6011e56718f25a,31ba52da58325da7,580cfea0152f325f,1b2c7d665a162b6e,c3eb5ad6ea845bd6,abe43a036b494a10,29900569122e54d8,862ab625f91efa78,78f3e7e68d8d0735,aace890eea91e318,7ba3d86974e9d2e3,f5290595d09ea4a0,0d88015b0bf27f21,eecd8db64e165728,3b02b8576b294999,b8dc2a5be62f29a4,688eae519ada2828,5581b751110dd61e,f483e9a241a6f02b,0132c1875444df11,abf5f89089f6463b,36df64591ba9cd5e,1b0445d088b0e122,8a1b66bfb26bbf57,4e04f094b02ee19e,d721c969ba0f5f2d,ae1f5693a235f0d1,d8c95be87bebe33b,f9244d32eee225af,fd7bc778897f39fc,42a531ea8aabde87,57db8ea2d5579baa,a5ba94e3fa588083,46eb3a37bda6a314,0f7a858013c56f1f,de2d019c90319561,ed305fa2dde65fd3,4497cfd898d3ed9c,28ff809d7d754200,294ee9db34f5b092,2aca87c01a02ec7a,0ad9cf43b77104fc,b45c1a281f887e75,38b76c88b73aaa3b,7e0d567ca9a3f34d,1441d9d888bc4b30,9b61f3c0d1073679,4a0bdba18f6c6ce8,8daca25545db3457,44c650c093e6bdab,017f2a1ba943caaf,7fe3c2c49818c60b,f3bba73835efe806,743a01715290ff62,2acc24779502bb26,b1018eab3f8a3d20,b5e038f625d79906,44e5694d593cb59b,ccc92f665b93c56b,5249c4b566e0576f,97de425c0b8b9501,46c96ba848e33ae4,24c47f08e4255392,869c29ea8b70f45a,f080009800bf7676,469283aa39ef9f34,fadd7e2b1124c7a6,cc6cf902341de655,f6cbdee8ce84da14,76ef97cb2544043f,af2fb68caa04e2b6,325f0b6ab3e5d7db,86d0988094cb0afa,afda9b71f81141e7,88c0ee6d0899f0a8,b7a0a0b54a4b1406,d7b0f49623b86588,f53037c01a6f361c,2c321a7096506c96,3fa65d9f63397fa3,630b8be162106cbe,c1803d3db9643049,03ae0f0f6aecb50a,6dbc3e2883f3bbb4,8ae781724098fa7e,8f19070a77813d0a,686497d35b701a22,71d195b0bb24a049,11c882f7a32c78ee,f617320ea7072fa2,2ec49dd356cbf8b1,5d4cfdb4ef3bc95b,bb57643f140bbb85,5a98bf741cd08e27,0ae0ca12498bd7e9,28b8442c000d77a1,fa1e85dd44ddc77e,6653cbc7048c57db,7682dbbda2c853fc,ec9dc6fd1851059a,057e990947fcea70,fd401fc03377d0a1,316c3a420f1a59b7,75d32306180f9b04,aaa6abd5e98b30a8,abadb565039b92ef,aebd9d7af5c90c43,599ad0583285bf5b,dad8f4bd435b539a,f804dad869940a8d,0631bfa82c64293c,643e29b065895f56,995e56dbfc3f1a32,b24d87eca6c1873e,908bcb477439d391,1b1d40415746d3ba,e2baf73262ebcce7,a06ad05e55978cc9,20c70f0b5919b0fa,2bb565f67b01008a,a27038acdaf70371,a4f75f6ff7801211,5f0c828360f172de,28110c35669d38f6,2bfd088455e388bb,652382032819c2b2,5f2c76707a65a9df,5c9e259470cea1d9,e2a574b96e8c7826,2f77511965fb9626,f704ad4bf2a7ebb7,0ff4f24fc2115415,9a4394de442e3b56,9c515bb5a4ca4dbd,c7515588b871b4c9,d33271f49517f36d,7ccd779afcf2e6ca,798ee3f8982abb44,cd9437925aed6fc6,17d4cdd243d0ceef,634737cd283d2fce,45c574ac378cded0,09ae6d7429c1a9ad,7a8d90f9085bfca6,7cfe79e96ab59595,f26f98cb5c8f418a,a4594e0e90812df0,6082150e42eaf478,4aa4aaae4ca06116,daf4ec8045175d79,44e29595411ba12a,32f3100ac0c1893b,f29cf6c9eeb5c915,c34ec37650ad757a,000424d5425b734d,77e79d40052d0c6b,bd68b43e2eca4482,c7f3f33e710ca031,c579707bed45353f,13a90cbb6bc4226b,e8fd0bf8943a67a0,3686680df98274f0,bf82aa3f476bc055,a2ddcccef0e59c19,1ebaf57133d34228,06ee24992ba90f5e,df6ed280a2a6916c,a9259065b821d4e0,8a7b2b9b9785c0d7,c88fdd235589b333,dddc533302039737,0a0c7a63aad9d96a,8bd65881245be724,236f4ebf08263606,9b04019e36622ff3,5a42d561afadb1c6,99def7beaa0ed8b3,30b70671f937a891,2be0579508011cbb,53257b6e4b2befeb,fd90f57855357eac,199a09b9f86305ef,9369510fc04c7c43,f311ae9cf1875159,6490c182fea5261a,06b4473b681b75bd,d377c4b802a3b2e2,4e3ab28f045e9ab7,df4b7e0aa1c3f4ae,f9bbd84141212f18,efbf450d2e6c1ee1,088401196715ea13,0ce63a8119539550,1aa6071fa2381392,b16ee34f748b5c47,cef594faca0d60f8,af9d2a9d68a32698,8c4050d3e32e499f,3def1190b5341233,7330ae8ea31a3a9c,e610e8fe03efb2db,d4d26cd0affb8074,875754f5083e548e,a258b94b0878d837,123aca17c7c6b163,7747a2cde5ac8181,53b4a01f33022649,49028803786b284f,b1c5effd907a2ba8,32ca031ae6737a87,a8715e22f54a1a97,c907a25f6b36b875,0289abcf3bf1b27c,645c0caa8ea738ff,fc06fa49ce3fb633,cc1cf10ac27ac402,a57ef66e97d4f18d,e71ad9f11a29c72a,915ff8fa242b8c55,fa96f98d3d7decd2,5f6010f614700d98,4c53211c1c9aaff8,11b47de211181553,ca7722419c123929,92dfee7d82efa181,77e9d355654df545,1a894875ac896f20,dd734f2b024a24c8,d973ad4e94dfb8dc,84e410ee79207b9a,8d48ea70aa8c46af,26fe756f8def40d9,5cfe18430e5495bf,b8b9cd2ed223a5a7,dcd4086497744a4e,9550fdbc27636fd4,e1177ebbbe5feac8,006943dde0805120,5544638f4be64adc,c37bafcc0037ccc5,3bec8a5a2bd9b3b2,24ee99d54899e23d,c12d7b511778bdd2,576e6a1487c71b74,af8974caee8b47a3,7c66449cf12f748e,8fb963a716328df9,f4d1177bddf12f9c,190b938a763927a0,816738b11ee3a8d7,1aa8203d4592426e,b2edde46c8f3c2c9,662f752a05684671,20b803ed4919c342,8a838e05f789d4bd,2f89ba04c53f6d33,093db89387e7f2e4,dba00afe453ef18c,37a266f293056a01,9a93b5c759ce1c02,71a7dec3326f9001,14162d0f94e9789f,a4c7851f3dd10941,891943eac47c596c,b6760dd151a03968,42a041c74ed49d15,f3064be9beaa83d5,8b25b27ad5c55b5e,7bc3f2b03c072ce2,551ad9fab00da608,f568009f94ab5a8d,abe7953fb150e2de,a5c96ffc031d771b,3e2e5731a0a9b6c7,f6a7f2be74ce6dc5,bff57d9af2a76540,cc309b0b4a9ca178,d6f87ae27203c351,d8a39a33d51a4e79,b80cf5cd98a6ffba,88435410952fbb48,21a51684c0f72ea3,5b8100a938c5b9cf,bf5647eb185613e7,5aac39217b9b2f75,1d7a81055a634264,ceaaee6d03e4ec8e,56e7281cb5bf20e4,04aa7c66e9e2339b,85ac9f0740663a46,edbe6eeb70756bb4,9a2dc38f91fe2eae,969a5ffcff6b13dc,04de80f6ed9487f3,b45b5539a6f18cfc,2cc05be1128bea1b,ed1635cb5def174d,60d65b7cbf69aa6f,c0c91824da51a1db,7dc17e9c988e19e0,daeee11637a530cc,9abcd66251ec0909,5ccd67bab3834117,07e1dc759ae01dd1,102337107127ecc3,cd22ff2c5878092d,1b83667bd9332748,a0a5d376f49438b8,17e79abaeffe88fc,b908ca787c24020c,44ed7d5e2754ee50,b56fe615b0fd710a,ace120bbecefef55,3078b2a35f0b625b,fe8b248c4c7d4a1e,66b44a96e0dffefe,0c89b257d915b157,34630742a592c7c7,f44abc74c5f5d0dc,47e3e7bade239a6a,3afa7abd4d840ddf,c85408ac815f463e,6c76eec33181af21,b013947bf1a830dd,cc0382a64de8c99a,21e83d3958e3eb87,ad91dd7800333e77,2900ff057691eef4,f13fd0c499240f6e,84c238d31e16ad8c,0a911c7d72437421,85de53560ac4e304,3ba8587f6157138d,beaeec375cf365ea,615521f91ea6df9e,41724011ae92a686,e6edfe3097aba710,d02c111cb24a2212,a3dfd6a5ce392b33,45392cf2be851717,646d578ebcb070b2,8695246fcf23f9af,fb6c56648110cda5,af3915a3bbfb83f8,b7d2a0129fafddae,4d75d1737b0912f5,ab7d811e4b2c7628,0e836ce8cf3a267b,76645cbdbdb82fd3,6813d68d7a9b2754,c8e1ff944e01c5dd,b074c1be73eae876,77c13226be62483b,ffe8d7d78b2a7f26,84efceaff0c6ed86,b440e2eeec994375,8e514647dad63b7a,1e17deca24bf7391,b3f439e5213bda74,7c3e476b26b28a7e,53f16b6cffb14e1a,7647f734d2f9da3f,e6ab0ffce3249cc6,f29f5e3700d3285f,1968b2e223e82817,9913131eee24c7aa,9f8463234d020111,7a377e8c44561181,13b8bd9c212564b2,4eddc5b35281c6cf,e28f4540702b68aa,e79cae1dd6228cc3,35fd8e5318f21afa,7f1a32803c92953b,63d86a8a6b20f81e,d530395e7bc510ff,8f4042e9f24ebdfb,629ebb88f882329b,e72d18eb01ed3ece,dc6422856c048288,cce99977458b7ef4,e29a61edead8bbf0,64d37e82add701e8,00c7762ab973c82c,f2d107c39f06ffec,0ae66cd1caf6b493,5223174fc6838f22,c98e9a7cd9e16b59,95b239a6cf1cd709,27e385752c6c7872,364a9594ad311c43,b18429003c4d5181,5ba0b49b9fe2b0fd,b35c67334f93a503,e7f10ed8488ca194,f3bf8e974a1999d3,7e2cf06c51893410,f544d0256583a453,2707e6985cffe03f,9d3e182103999562,6d4702466408a6b3,2ba205ab4d82c221,f51f148f1c3649b3,914f3ceb2fb06a3e,791e538fe8e7a666,27e54dbc3fd091c4,90b6137d384c74ec,8f61edea5672aeee,eef34d897d79c08b,f57bfe78d22d3a40,6f52dd0181340960,3b9100fce89413e5,5d3d75289d3a474d,bf66a2856ecae505,e6114884b35663f5,e18f45255aadc14f,e1b153952655885e,82f2ca54d84bd086,a35cc619b143577f,fca3fb46e7fa474f,ad1acda5bf2647b4,db9af03ba738b827,210d3f005cf3df7a,f7be007e339e4e18,72612431db3fe121,b9c6bb130c2c2e85,33e15c7fe5c8dcdb,265188f760e7a0ed,8aa4cf6f865da794,3a9f60a7ef404dc5,59e9ecc0ced41102,f9a958ba741fc86f,585cfe474815decf,29c08bc9153b4005,0c49f52fc86c792a,93490428daa0ecf6,aa8fa8fa88788c6e,d31bba2a79602e1c,8208bd3527cffdb9,d9b246bda148df02,0b8de183403df8f3,5063e7e7ab54e557,b313ba8b7703883c,3e9ec8f7899bfcb1,917386b56e4ef3cd,3d827ec808deb8bb,584261034933d71e,75a64e15fda7b8b3,d1209067a471afe6,a8cf00ad85e13bae,f67f64386a9532b5,f761d20b8073569e,2077459f22eb8328,2d6e84821db5d434,1159692300f3e95c,2e5e2f1feaf0e10e,54895becc5e56607,7d9ee967d657163e,b0986466595058d8,2db21829f370b3d8,35f26d317a1200dd,99e34d288558cda7,5eb297a11bb08351,926037ed2c262a96,ced2f6bb251c78e4,56639cf05f902d26,e1535f46e682b676,23c64d4d612ea74c,4268ea765625389a,51a8e37b6b63e91a,ea9846d214a55ccf,4bf9fce9a23ee582,0839923b3aa289cf,a8d508d2d8dc88c5,70b0e8e8df6d049e,38a88e0b4ff180fc,080aa9b22abced03,49d0411757e78c76,49eb77ae7a1acd45,d43646028fb5cd68,e7c9d1cd5c71c370,bcc141c73be8e61a,e3e4e9c57f5ca6ec,6b213ce9b5918b79,38f0b5618fdf0b03,9e280b441c49df38,381e8484c4ce60a8,f346e6b4cee4d224,6e79f9f5769c5bbb,73bfc138a504bdeb,d2b8c686adaf34d2,2372419899ddcbfd,9ea4419099776515,d40c0f134d6dec08,d569ec38fcf36433,cb9d93627afc4314,98dd042e8cd6fb9f,642dc0ff7c1d397f,1a0c5d69f0b0bd1c,bca757d3a27a3f53,c3c8d47a865fb479,5d96811f71fb8a02,57c159f347b9b20b,e44d0cfd8f125b6f,5629803e1223719f,ef7c7b5c54a34960,bed1699ddb8618fe,3cb998c139910b9b,7e20789d03175486,b74a3e910600b353,0e7769f2fa6c245b,1eada1ec3df28a37,e28eaa56022e3482,d250b350d3885019,f7e0cf9720ab9db8,8d95cc498086bb6b,66b34ae7500be5c5,c810e28b7332623b,3f6f6800fda2cc8e,3d28fb0046fce316,fa7cc511633dcb72,392db982f5da3b61,6d9d841aa50d8f55,48018f22386634f3,8d46c7d3ea55d75a,7d4f41602ad529fc,2e544a1c57a188a7,b71cd91f98380a40,c72a2c3f553df73e,6ee53437cd96a64c,30eb561344a5c68a,ac500e529aa0aa13,7215f2095f8f5bf8,e73961763502d964,9983162ce8f06140,fe78413e77ce2298,5f0d86eea7510ce8,ecbd54e5144125f5,0007f5df5634c990,427151d21e070ef0,ceb23630916a4ff9,5f1576d1918b4943,19059b186b2739db,fce4602737daf0b3,e2c522a1fe4112e7,e410d7c53f961427,dd33e9fedc4709b6,96240674e37a440e,3c2afa75a40df62b,5c495cd8c41d84a5,77d91a824ef11d9d,e2f058a2947da28b,816c5ad45a8d6dd2,4b7ee12522b0b0fe,a4339c7c95e7f5cf,d93e0fb208d9a919,a99cc7acd6bb7f5e,2717ab09b5d2b6cd,9ef3228179da91e6,a3425facf0553c30,f180e50920c95aa9,511751bdd78b6c0d,ce8d21ae32980600,48fbcb537b93f484,96a718835ffc4d70,0fa4058a14bee5e9,8f26b9d521fded89,044413d88ea428b1,610abbd178665110,ff8329eff9838d5c,f3c1d04c7b793d70,d3596dd040b6b926,0daf226bfad06eda,6e9514ceb2114a45,90c61576ecec60f7,adb4331d0204922c,72c522288c072029,335cbdb198ec6249,39b8b4c0889dca66,4a705c17e0636983,d23e3aa6ac7db0f3,934d1934c9612456,9aa4bda89ebc88f5,8f47156922a30cc0,3c4a6c376d45bd2e,bd724739a554de47,30329b3fc058b4fb,216158d6cb2ae605,8e68701e7f65b378,a36446df83a5d949,bcbcfa5639b8e9c2,683482a031f4f74b,27f7d74360c7405a,0a0d69ab8d366270,2fb6c191643ba9fb,a97e837553fbba85,a7bb879eccfd0412,2dffe63baddbd4d8,2eeeb7a65214d41b,1651babf9d30f5f7,bc0857a89066662d,aa28a2b5e812bfb2,5b8de96d8adcbae8,11864c956dbf4cff,0c43df1b066bdba2,804c0bb803b3068a,8cb9c8f0bd0ec6a5,4c1f3658ac2d150f,a4aafdb2b3ed4283,8840eec237ee5a6b,fd589a860006aca2,e52483a76db8ad5f,4689d92d90590854,a7aa3de1c0331442,706053bc8881bc7a,af66fb5a1bcf6d64,6df45d4520e2a702,d83a6208951219a8,4f3b4da0ce1fb67c,c3895bfb18ec70b0,c72fe14eb11f098f,e17fd0f4cd7ab1be,e5d685af0673c372,261da1ff64b7d60e,68976dfb811dc003,970774a60c9475df,8f2c0e79821e7f81,bf683f3dc1decf6c,98c78be2acb65f0e,6acc57f606fc66bb,227d6be4ad56d398,a68aaee82a1e66cd,868a27f56c171675,f2875b45211fa06d,38e58448e947f453,d5b0f142db2239a6,ec6127c2e9910692,8516169fb3561a81,e8b4639da95dea40,63bf8d1782a29792,d717f6e3b0dfca3e,1e5c9923c3ba7184,ff19388de188c205,f65c135bd628b0df,c007fe9c669d9502,3b268468a0696ae7,fd578638b0998e84}'::text[])))
              Buffers: shared hit=3364
Planning:
  Buffers: shared hit=143
Planning Time: 1.260 ms
Execution Time: 13.219 ms
```

## R1c' usage of the page runs by run_id (heavy)

```sql
SELECT run_id, count(*) AS calls,
    sum(input_tokens + cache_read_tokens + cache_write_tokens + output_tokens) AS tokens, sum(cost_usd) AS cost_usd, count(*) FILTER (WHERE NOT priced) AS unpriced
  FROM usage WHERE project_id = $1 AND run_id = ANY($2::text[]) GROUP BY run_id
```

```
GroupAggregate  (cost=0.42..737.11 rows=232 width=97) (actual time=0.105..0.815 rows=64 loops=1)
  Group Key: run_id
  Buffers: shared hit=263
  ->  Index Scan using usage_run on usage  (cost=0.42..728.97 rows=233 width=56) (actual time=0.089..0.582 rows=1511 loops=1)
        Index Cond: ((project_id = 'p00'::text) AND (run_id = ANY ('{9882c92a040adbab,d2952a281eae7476,d28f2ac0cffaf9d1,54ada67a1bd688a4,4953801c11206761,f723d9bd91e6f0b0,ee3ef9245b06ffcf,5c3afc7c07ad9619,5952bb1b272895a5,c494c422c05f6460,07876a77413607ef,68281a3e12430110,f968e61702104f75,d04858d629221fb2,9fedc89b69b95c47,bf1a8e5eb35186b1,5572f0ca0450c7e0,197b9db505eaace0,2e2cb726221798a5,770a5a3e14e5d4c6,a7fa49d36b8d8e84,ac41d6d8164d6225,5a6cf4155d48ea03,06deba1c3b068f01,7ac53eec2bcd227c,1b1195391b2156ac,7e55b57f6af56946,929c4d3f0a5f85da,b4c0735d1e283a2d,e3c4aa9c236ce29b,d8687074a04e777d,a92f99ae7610004c,03673b0b5cd6cb3c,1971062d3b320cd8,8e00d5e492a6e7c6,3a583ee505207878,a53d781107be8142,c4910f0b22c33fe5,8b99bf207e5122bc,26b1380b913e999b,626d01cc9422363f,acefdd2c58f005c3,c86857c322ce1a8f,e5ad19a3e3d9db59,b7b69381f7fade5b,d3e186ff4443ddf1,a907f9391e302540,77a5da57bf6d198a,1fa86ee513b72ea8,aec0444fb1b31e14,e1d5ae06617a4f39,1650bb3b0eef2361,1f8c719447457b59,ec75cb6dbc2693e8,e7447c4d8b41c20b,9f459e409b77dd26,f1373622eafad383,5ab257fb5ae3bf41,fe9ee3ce7cf8819e,1c93cb4517e93016,00b65cb13b127645,1f050abc26f8254d,a49a3aa30a41e0e3,17a1a0dccbdc62e1}'::text[])))
        Buffers: shared hit=263
Planning Time: 0.048 ms
Execution Time: 0.823 ms
```

## R3a run lookup by PK (heavy)

```sql
SELECT trace_id FROM spans WHERE project_id = $1 AND span_id = $2 AND kind = 'run'
```

```
Index Scan using spans_pkey on spans  (cost=0.43..8.45 rows=1 width=33) (actual time=0.009..0.010 rows=1 loops=1)
  Index Cond: ((project_id = 'p00'::text) AND (span_id = 'fcc43f0fdf938eb2'::text))
  Filter: (kind = 'run'::text)
  Buffers: shared hit=4
Planning Time: 0.027 ms
Execution Time: 0.012 ms
```

## R3b spans of the trace (heavy, 100 spans)

```sql
SELECT span_id, parent_span_id, run_id, session_id, agent_id, agent_version, kind, name, status, error_code,
    started_at, ended_at, received_at, attrs FROM spans WHERE project_id = $1 AND trace_id = $2 ORDER BY started_at, span_id LIMIT 5001
```

```
Limit  (cost=48.42..48.46 rows=13 width=284) (actual time=0.059..0.065 rows=100 loops=1)
  Buffers: shared hit=12
  ->  Sort  (cost=48.42..48.46 rows=13 width=284) (actual time=0.058..0.061 rows=100 loops=1)
        Sort Key: started_at, span_id
        Sort Method: quicksort  Memory: 74kB
        Buffers: shared hit=12
        ->  Index Scan using spans_trace on spans  (cost=0.43..48.18 rows=13 width=284) (actual time=0.011..0.030 rows=100 loops=1)
              Index Cond: ((project_id = 'p00'::text) AND (trace_id = '1e11901fbdbb68afa858015f9b9d9bca'::text))
              Buffers: shared hit=12
Planning Time: 0.038 ms
Execution Time: 0.073 ms
```

## R3c usage of the trace model spans by PK (heavy)

```sql
SELECT span_id, provider, model_id, model, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, priced
  FROM usage WHERE project_id = $1 AND span_id = ANY($2::text[])
```

```
Index Scan using usage_pkey on usage  (cost=0.42..166.33 rows=7 width=91) (actual time=0.037..0.254 rows=34 loops=1)
  Index Cond: ((project_id = 'p00'::text) AND (span_id = ANY ('{a062a2a88a2fb387,62538c17f9389824,f904c0b27e45dd48,9c641c2a6556a15f,36fe872ef82a0739,ce04a176ec5f4e0b,5e548da64c906775,62f139c53ed5e132,80f524a7ba4088dd,8896fd9156188938,c4bbabdf509fa1e9,b73117a2da85c96b,f115b9cb74746aca,34f75674347f5723,6f9a72e4ab261c85,366c23ef421b9b78,45e982a6ba3c2e4f,d6f12fa26e71fcf4,c81102127ee69d5f,3cd50c70bc850f03,3784505bcba38522,42b3da0cc1c7b1ed,b0efca57dcaeb75c,8e3acb63f41237f8,376014f731d91514,b666d6cbca1a1710,ba5696a2c9350f65,38e8c640455a42b8,634f87da2b6cdad4,6bed1c586eb79760,fafe2be98aa34e0a,1c72ddf6b979f780,623560c9978d003d,5c53c6d72e31ab3f}'::text[])))
  Buffers: shared hit=117
Planning:
  Buffers: shared hit=9
Planning Time: 0.045 ms
Execution Time: 0.258 ms
```

## R4a sessions page 1 (heavy)

```sql
SELECT session_id, count(*) AS runs, min(started_at) AS first_started_at, max(started_at) AS last_started_at,
      array_agg(DISTINCT agent_id) FILTER (WHERE agent_id IS NOT NULL) AS agents, count(*) FILTER (WHERE status = 'error') AS errors
    FROM spans WHERE project_id = $1 AND kind = 'run' AND session_id IS NOT NULL
    GROUP BY session_id ORDER BY max(started_at) DESC, session_id LIMIT 51
```

```
Limit  (cost=25727.93..25728.06 rows=51 width=75) (actual time=7.934..7.938 rows=51 loops=1)
  Buffers: shared hit=278
  ->  Sort  (cost=25727.93..25738.02 rows=4037 width=75) (actual time=7.934..7.935 rows=51 loops=1)
        Sort Key: (max(started_at)) DESC, session_id
        Sort Method: top-N heapsort  Memory: 38kB
        Buffers: shared hit=278
        ->  GroupAggregate  (cost=25431.80..25593.24 rows=4037 width=75) (actual time=6.939..7.772 rows=1654 loops=1)
              Group Key: session_id
              Buffers: shared hit=278
              ->  Sort  (cost=25431.80..25445.67 rows=5549 width=30) (actual time=6.933..6.997 rows=2953 loops=1)
                    Sort Key: session_id, agent_id
                    Sort Method: quicksort  Memory: 264kB
                    Buffers: shared hit=278
                    ->  Bitmap Heap Scan on spans  (cost=438.25..25086.71 rows=5549 width=30) (actual time=0.189..0.711 rows=2953 loops=1)
                          Recheck Cond: ((project_id = 'p00'::text) AND (kind = 'run'::text))
                          Filter: (session_id IS NOT NULL)
                          Rows Removed by Filter: 1421
                          Heap Blocks: exact=236
                          Buffers: shared hit=278
                          ->  Bitmap Index Scan on spans_runs  (cost=0.00..436.87 rows=9127 width=0) (actual time=0.171..0.171 rows=4374 loops=1)
                                Index Cond: (project_id = 'p00'::text)
                                Buffers: shared hit=42
Planning Time: 0.042 ms
Execution Time: 7.950 ms
```

## R4b usage of the page sessions (heavy)

```sql
SELECT session_id, sum(input_tokens + cache_read_tokens + cache_write_tokens + output_tokens) AS tokens,
      sum(cost_usd) AS cost_usd, count(*) FILTER (WHERE NOT priced) AS unpriced FROM usage WHERE project_id = $1 AND session_id = ANY($2::text[]) GROUP BY session_id
```

```
GroupAggregate  (cost=0.42..1147.55 rows=464 width=83) (actual time=0.104..1.096 rows=51 loops=1)
  Group Key: session_id
  Buffers: shared hit=223
  ->  Index Scan using usage_session on usage  (cost=0.42..1132.26 rows=476 width=50) (actual time=0.093..0.655 rows=3015 loops=1)
        Index Cond: ((project_id = 'p00'::text) AND (session_id = ANY ('{sess_0_0,sess_c_2e2cb726221798a5,sess_c_770a5a3e14e5d4c6,sess_0_151,sess_0_113,sess_c_b4c0735d1e283a2d,sess_c_e3c4aa9c236ce29b,sess_0_497,sess_0_408,sess_0_294,sess_0_119,sess_0_303,sess_c_d28f2ac0cffaf9d1,sess_c_d2952a281eae7476,sess_0_31,sess_0_27,sess_c_acefdd2c58f005c3,sess_c_c86857c322ce1a8f,sess_0_273,sess_0_189,sess_0_159,sess_c_06deba1c3b068f01,sess_c_5a6cf4155d48ea03,sess_0_560,sess_0_1,sess_c_1fa86ee513b72ea8,sess_c_77a5da57bf6d198a,sess_0_328,sess_0_405,sess_0_442,sess_0_773,sess_0_204,sess_c_b7b69381f7fade5b,sess_c_d3e186ff4443ddf1,sess_0_578,sess_0_114,sess_0_364,sess_0_2,sess_0_572,sess_0_565,sess_0_563,sess_0_370,sess_0_879,sess_0_414,sess_0_308,sess_0_571,sess_0_3,sess_0_143,sess_0_848,sess_0_242,sess_c_5d5ebc988c805a69}'::text[])))
        Buffers: shared hit=223
Planning:
  Buffers: shared hit=3
Planning Time: 0.185 ms
Execution Time: 1.105 ms
```

## R4c runs without a session (heavy)

```sql
SELECT count(*) FROM spans WHERE project_id = $1 AND kind = 'run' AND session_id IS NULL
```

```
Aggregate  (cost=25095.16..25095.17 rows=1 width=8) (actual time=0.633..0.634 rows=1 loops=1)
  Buffers: shared hit=278
  ->  Bitmap Heap Scan on spans  (cost=437.76..25086.22 rows=3578 width=0) (actual time=0.186..0.600 rows=1421 loops=1)
        Recheck Cond: ((project_id = 'p00'::text) AND (kind = 'run'::text))
        Filter: (session_id IS NULL)
        Rows Removed by Filter: 2953
        Heap Blocks: exact=236
        Buffers: shared hit=278
        ->  Bitmap Index Scan on spans_runs  (cost=0.00..436.87 rows=9127 width=0) (actual time=0.170..0.170 rows=4374 loops=1)
              Index Cond: (project_id = 'p00'::text)
              Buffers: shared hit=42
Planning Time: 0.027 ms
Execution Time: 0.638 ms
```

## R5a errors 24h (heavy)

```sql
SELECT kind,
      CASE kind WHEN 'tool' THEN attrs->>'tool' WHEN 'model' THEN coalesce(attrs->'served'->>'model', attrs->>'requestedModel') ELSE name END AS name,
      error_code, count(*) AS count, count(DISTINCT run_id) AS runs, min(started_at) AS first_seen, max(started_at) AS last_seen,
      (array_agg(run_id ORDER BY started_at DESC, span_id))[1] AS sample_run_id, (array_agg(span_id ORDER BY started_at DESC, span_id))[1] AS sample_span_id
    FROM spans WHERE project_id = $1 AND received_at >= $2::timestamptz - interval '24 hours' AND status IN ('error', 'denied')
    GROUP BY 1, 2, 3 ORDER BY count(*) DESC, max(started_at) DESC LIMIT 101
```

```
Limit  (cost=3120.37..3120.43 rows=24 width=144) (actual time=0.147..0.148 rows=7 loops=1)
  Buffers: shared hit=47
  ->  Sort  (cost=3120.37..3120.43 rows=24 width=144) (actual time=0.146..0.147 rows=7 loops=1)
        Sort Key: (count(*)) DESC, (max(started_at)) DESC
        Sort Method: quicksort  Memory: 26kB
        Buffers: shared hit=47
        ->  GroupAggregate  (cost=3118.50..3119.82 rows=24 width=144) (actual time=0.135..0.143 rows=7 loops=1)
              Group Key: kind, (CASE kind WHEN 'tool'::text THEN (attrs ->> 'tool'::text) WHEN 'model'::text THEN COALESCE(((attrs -> 'served'::text) ->> 'model'::text), (attrs ->> 'requestedModel'::text)) ELSE name END), error_code
              Buffers: shared hit=47
              ->  Sort  (cost=3118.50..3118.56 rows=24 width=90) (actual time=0.128..0.128 rows=10 loops=1)
                    Sort Key: kind, (CASE kind WHEN 'tool'::text THEN (attrs ->> 'tool'::text) WHEN 'model'::text THEN COALESCE(((attrs -> 'served'::text) ->> 'model'::text), (attrs ->> 'requestedModel'::text)) ELSE name END), error_code, started_at DESC, span_id
                    Sort Method: quicksort  Memory: 25kB
                    Buffers: shared hit=47
                    ->  Index Scan using spans_received on spans  (cost=0.43..3117.95 rows=24 width=90) (actual time=0.017..0.119 rows=10 loops=1)
                          Index Cond: ((project_id = 'p00'::text) AND (received_at >= ('2026-12-18 14:02:27.85+07'::timestamp with time zone - '24:00:00'::interval)))
                          Filter: (status = ANY ('{error,denied}'::text[]))
                          Rows Removed by Filter: 424
                          Buffers: shared hit=47
Planning:
  Buffers: shared hit=5
Planning Time: 0.068 ms
Execution Time: 0.160 ms
```

## R5a' errors 30d (heavy)

```sql
SELECT kind,
      CASE kind WHEN 'tool' THEN attrs->>'tool' WHEN 'model' THEN coalesce(attrs->'served'->>'model', attrs->>'requestedModel') ELSE name END AS name,
      error_code, count(*) AS count, count(DISTINCT run_id) AS runs, min(started_at) AS first_seen, max(started_at) AS last_seen,
      (array_agg(run_id ORDER BY started_at DESC, span_id))[1] AS sample_run_id, (array_agg(span_id ORDER BY started_at DESC, span_id))[1] AS sample_span_id
    FROM spans WHERE project_id = $1 AND received_at >= $2::timestamptz - interval '30 days' AND status IN ('error', 'denied')
    GROUP BY 1, 2, 3 ORDER BY count(*) DESC, max(started_at) DESC LIMIT 101
```

```
Limit  (cost=48799.22..48799.47 rows=101 width=144) (actual time=5.743..5.745 rows=25 loops=1)
  Buffers: shared hit=1720
  ->  Sort  (cost=48799.22..48800.82 rows=642 width=144) (actual time=5.743..5.743 rows=25 loops=1)
        Sort Key: (count(*)) DESC, (max(started_at)) DESC
        Sort Method: quicksort  Memory: 28kB
        Buffers: shared hit=1720
        ->  GroupAggregate  (cost=48738.92..48774.63 rows=642 width=144) (actual time=5.182..5.738 rows=25 loops=1)
              Group Key: kind, (CASE kind WHEN 'tool'::text THEN (attrs ->> 'tool'::text) WHEN 'model'::text THEN COALESCE(((attrs -> 'served'::text) ->> 'model'::text), (attrs ->> 'requestedModel'::text)) ELSE name END), error_code
              Buffers: shared hit=1720
              ->  Sort  (cost=48738.92..48740.57 rows=658 width=90) (actual time=5.153..5.167 rows=656 loops=1)
                    Sort Key: kind, (CASE kind WHEN 'tool'::text THEN (attrs ->> 'tool'::text) WHEN 'model'::text THEN COALESCE(((attrs -> 'served'::text) ->> 'model'::text), (attrs ->> 'requestedModel'::text)) ELSE name END), error_code, started_at DESC, span_id
                    Sort Method: quicksort  Memory: 83kB
                    Buffers: shared hit=1720
                    ->  Bitmap Heap Scan on spans  (cost=404.23..48708.12 rows=658 width=90) (actual time=0.514..4.346 rows=656 loops=1)
                          Recheck Cond: ((project_id = 'p00'::text) AND (received_at >= ('2026-12-18 14:02:27.85+07'::timestamp with time zone - '30 days'::interval)))
                          Filter: (status = ANY ('{error,denied}'::text[]))
                          Rows Removed by Filter: 25238
                          Heap Blocks: exact=1688
                          Buffers: shared hit=1720
                          ->  Bitmap Index Scan on spans_received  (cost=0.00..404.07 rows=25964 width=0) (actual time=0.388..0.388 rows=25894 loops=1)
                                Index Cond: ((project_id = 'p00'::text) AND (received_at >= ('2026-12-18 14:02:27.85+07'::timestamp with time zone - '30 days'::interval)))
                                Buffers: shared hit=32
Planning:
  Buffers: shared hit=2
Planning Time: 0.042 ms
Execution Time: 5.757 ms
```

## R5b abandoned in the window (heavy)

```sql
SELECT count(*) AS count, min(started_at) AS first_seen, max(started_at) AS last_seen,
      (array_agg(span_id ORDER BY started_at DESC, span_id))[1] AS sample_run_id
    FROM spans s WHERE project_id = $1 AND kind = 'run' AND status = 'open'
      AND received_at >= $2::timestamptz - interval '48 hours' AND received_at < $2::timestamptz - interval '24 hours'
```

```
Aggregate  (cost=3089.15..3089.16 rows=1 width=56) (actual time=0.121..0.121 rows=1 loops=1)
  Buffers: shared hit=64
  ->  Sort  (cost=3089.13..3089.14 rows=1 width=25) (actual time=0.120..0.120 rows=0 loops=1)
        Sort Key: started_at DESC, span_id
        Sort Method: quicksort  Memory: 25kB
        Buffers: shared hit=64
        ->  Index Scan using spans_received on spans s  (cost=0.43..3089.12 rows=1 width=25) (actual time=0.119..0.119 rows=0 loops=1)
              Index Cond: ((project_id = 'p00'::text) AND (received_at >= ('2026-12-18 14:02:27.85+07'::timestamp with time zone - '48:00:00'::interval)) AND (received_at < ('2026-12-18 14:02:27.85+07'::timestamp with time zone - '24:00:00'::interval)))
              Filter: ((kind = 'run'::text) AND (status = 'open'::text))
              Rows Removed by Filter: 821
              Buffers: shared hit=64
Planning Time: 0.067 ms
Execution Time: 0.132 ms
```

## R6a usage 30d by day/model/agent, filter on ts (heavy)

```sql
SELECT (date_trunc('day', ts AT TIME ZONE 'UTC'))::date AS day, model, provider, agent_id,
        count(*) AS calls, sum(input_tokens) AS input_tokens, sum(cache_read_tokens) AS cache_read_tokens, sum(cache_write_tokens) AS cache_write_tokens,
        sum(output_tokens) AS output_tokens, sum(cost_usd) AS cost_usd, count(*) FILTER (WHERE NOT priced) AS unpriced_calls,
        sum(input_tokens + cache_read_tokens + cache_write_tokens + output_tokens) FILTER (WHERE NOT priced) AS unpriced_tokens
      FROM usage WHERE project_id = $1 AND ts >= $2::timestamptz - make_interval(days => $3) AND ts < $2::timestamptz
      GROUP BY 1, 2, 3, 4
```

```
HashAggregate  (cost=14336.10..14649.33 rows=9638 width=241) (actual time=5.958..6.160 rows=597 loops=1)
  Group Key: (date_trunc('day'::text, (ts AT TIME ZONE 'UTC'::text)))::date, model, provider, agent_id
  Batches: 1  Memory Usage: 913kB
  Buffers: shared hit=561
  ->  Bitmap Heap Scan on usage  (cost=271.38..13974.49 rows=9643 width=72) (actual time=0.340..3.606 rows=9216 loops=1)
        Recheck Cond: ((project_id = 'p00'::text) AND (ts >= ('2026-12-18 14:02:27.85+07'::timestamp with time zone - '30 days'::interval)) AND (ts < '2026-12-18 14:02:27.85+07'::timestamp with time zone))
        Heap Blocks: exact=523
        Buffers: shared hit=561
        ->  Bitmap Index Scan on usage_ts  (cost=0.00..268.97 rows=9643 width=0) (actual time=0.298..0.298 rows=9216 loops=1)
              Index Cond: ((project_id = 'p00'::text) AND (ts >= ('2026-12-18 14:02:27.85+07'::timestamp with time zone - '30 days'::interval)) AND (ts < '2026-12-18 14:02:27.85+07'::timestamp with time zone))
              Buffers: shared hit=38
Planning:
  Buffers: shared hit=22
Planning Time: 0.090 ms
Execution Time: 6.214 ms
```

## R6b usage previous 30d KPIs, filter on ts (heavy)

```sql
SELECT count(*) AS calls, sum(input_tokens + cache_read_tokens + cache_write_tokens + output_tokens) AS tokens,
        sum(cost_usd) AS cost_usd, count(*) FILTER (WHERE NOT priced) AS unpriced_calls
      FROM usage WHERE project_id = $1 AND ts >= $2::timestamptz - make_interval(days => 2 * $3) AND ts < $2::timestamptz - make_interval(days => $3)
```

```
Aggregate  (cost=13952.80..13952.81 rows=1 width=80) (actual time=3.157..3.158 rows=1 loops=1)
  Buffers: shared hit=611
  ->  Bitmap Heap Scan on usage  (cost=263.92..13788.79 rows=9372 width=39) (actual time=0.343..2.050 rows=9446 loops=1)
        Recheck Cond: ((project_id = 'p00'::text) AND (ts >= ('2026-12-18 14:02:27.85+07'::timestamp with time zone - '60 days'::interval)) AND (ts < ('2026-12-18 14:02:27.85+07'::timestamp with time zone - '30 days'::interval)))
        Heap Blocks: exact=572
        Buffers: shared hit=611
        ->  Bitmap Index Scan on usage_ts  (cost=0.00..261.58 rows=9372 width=0) (actual time=0.303..0.304 rows=9446 loops=1)
              Index Cond: ((project_id = 'p00'::text) AND (ts >= ('2026-12-18 14:02:27.85+07'::timestamp with time zone - '60 days'::interval)) AND (ts < ('2026-12-18 14:02:27.85+07'::timestamp with time zone - '30 days'::interval)))
              Buffers: shared hit=39
Planning Time: 0.061 ms
Execution Time: 3.172 ms
```

## R6a usage 90d by day/model/agent, filter on ts (heavy)

```sql
SELECT (date_trunc('day', ts AT TIME ZONE 'UTC'))::date AS day, model, provider, agent_id,
        count(*) AS calls, sum(input_tokens) AS input_tokens, sum(cache_read_tokens) AS cache_read_tokens, sum(cache_write_tokens) AS cache_write_tokens,
        sum(output_tokens) AS output_tokens, sum(cost_usd) AS cost_usd, count(*) FILTER (WHERE NOT priced) AS unpriced_calls,
        sum(input_tokens + cache_read_tokens + cache_write_tokens + output_tokens) FILTER (WHERE NOT priced) AS unpriced_tokens
      FROM usage WHERE project_id = $1 AND ts >= $2::timestamptz - make_interval(days => $3) AND ts < $2::timestamptz
      GROUP BY 1, 2, 3, 4
```

```
GroupAggregate  (cost=17910.50..19929.06 rows=27819 width=241) (actual time=27.624..34.081 rows=1845 loops=1)
  Group Key: ((date_trunc('day'::text, (ts AT TIME ZONE 'UTC'::text)))::date), model, provider, agent_id
  Buffers: shared hit=1558
  ->  Sort  (cost=17910.50..17980.15 rows=27861 width=72) (actual time=27.612..28.247 rows=28143 loops=1)
        Sort Key: ((date_trunc('day'::text, (ts AT TIME ZONE 'UTC'::text)))::date), model, provider, agent_id
        Sort Method: quicksort  Memory: 3349kB
        Buffers: shared hit=1558
        ->  Bitmap Heap Scan on usage  (cost=783.66..15853.53 rows=27861 width=72) (actual time=0.801..8.183 rows=28143 loops=1)
              Recheck Cond: ((project_id = 'p00'::text) AND (ts >= ('2026-12-18 14:02:27.85+07'::timestamp with time zone - '90 days'::interval)) AND (ts < '2026-12-18 14:02:27.85+07'::timestamp with time zone))
              Heap Blocks: exact=1445
              Buffers: shared hit=1555
              ->  Bitmap Index Scan on usage_ts  (cost=0.00..776.69 rows=27861 width=0) (actual time=0.699..0.699 rows=28143 loops=1)
                    Index Cond: ((project_id = 'p00'::text) AND (ts >= ('2026-12-18 14:02:27.85+07'::timestamp with time zone - '90 days'::interval)) AND (ts < '2026-12-18 14:02:27.85+07'::timestamp with time zone))
                    Buffers: shared hit=110
Planning:
  Buffers: shared hit=2
Planning Time: 0.062 ms
Execution Time: 34.136 ms
```

## R6b usage previous 90d KPIs, filter on ts (heavy)

```sql
SELECT count(*) AS calls, sum(input_tokens + cache_read_tokens + cache_write_tokens + output_tokens) AS tokens,
        sum(cost_usd) AS cost_usd, count(*) FILTER (WHERE NOT priced) AS unpriced_calls
      FROM usage WHERE project_id = $1 AND ts >= $2::timestamptz - make_interval(days => 2 * $3) AND ts < $2::timestamptz - make_interval(days => $3)
```

```
Aggregate  (cost=16227.42..16227.43 rows=1 width=80) (actual time=6.599..6.599 rows=1 loops=1)
  Buffers: shared hit=1489
  ->  Bitmap Heap Scan on usage  (cost=774.06..15747.53 rows=27422 width=39) (actual time=0.796..3.594 rows=26286 loops=1)
        Recheck Cond: ((project_id = 'p00'::text) AND (ts >= ('2026-12-18 14:02:27.85+07'::timestamp with time zone - '180 days'::interval)) AND (ts < ('2026-12-18 14:02:27.85+07'::timestamp with time zone - '90 days'::interval)))
        Heap Blocks: exact=1385
        Buffers: shared hit=1489
        ->  Bitmap Index Scan on usage_ts  (cost=0.00..767.20 rows=27422 width=0) (actual time=0.704..0.704 rows=26286 loops=1)
              Index Cond: ((project_id = 'p00'::text) AND (ts >= ('2026-12-18 14:02:27.85+07'::timestamp with time zone - '180 days'::interval)) AND (ts < ('2026-12-18 14:02:27.85+07'::timestamp with time zone - '90 days'::interval)))
              Buffers: shared hit=104
Planning Time: 0.106 ms
Execution Time: 6.612 ms
```

## R4a sessions page 1 (typical)

```sql
SELECT session_id, count(*) AS runs, min(started_at) AS first_started_at, max(started_at) AS last_started_at,
      array_agg(DISTINCT agent_id) FILTER (WHERE agent_id IS NOT NULL) AS agents, count(*) FILTER (WHERE status = 'error') AS errors
    FROM spans WHERE project_id = $1 AND kind = 'run' AND session_id IS NOT NULL
    GROUP BY session_id ORDER BY max(started_at) DESC, session_id LIMIT 51
```

```
Limit  (cost=12666.76..12666.89 rows=51 width=75) (actual time=9.348..9.352 rows=51 loops=1)
  Buffers: shared hit=4037
  ->  Sort  (cost=12666.76..12671.81 rows=2017 width=75) (actual time=9.348..9.348 rows=51 loops=1)
        Sort Key: (max(started_at)) DESC, session_id
        Sort Method: top-N heapsort  Memory: 37kB
        Buffers: shared hit=4037
        ->  GroupAggregate  (cost=12528.00..12599.47 rows=2017 width=75) (actual time=8.334..9.184 rows=1664 loops=1)
              Group Key: session_id
              Buffers: shared hit=4037
              ->  Sort  (cost=12528.00..12533.78 rows=2313 width=30) (actual time=8.329..8.396 rows=2978 loops=1)
                    Sort Key: session_id, agent_id
                    Sort Method: quicksort  Memory: 265kB
                    Buffers: shared hit=4037
                    ->  Index Scan using spans_runs on spans  (cost=0.41..12398.75 rows=2313 width=30) (actual time=0.013..0.876 rows=2978 loops=1)
                          Index Cond: (project_id = 'p05'::text)
                          Filter: (session_id IS NOT NULL)
                          Rows Removed by Filter: 1396
                          Buffers: shared hit=4037
Planning Time: 0.051 ms
Execution Time: 9.363 ms
```

## R4b usage of the page sessions (typical)

```sql
SELECT session_id, sum(input_tokens + cache_read_tokens + cache_write_tokens + output_tokens) AS tokens,
      sum(cost_usd) AS cost_usd, count(*) FILTER (WHERE NOT priced) AS unpriced FROM usage WHERE project_id = $1 AND session_id = ANY($2::text[]) GROUP BY session_id
```

```
GroupAggregate  (cost=0.42..522.45 rows=152 width=83) (actual time=0.135..0.873 rows=51 loops=1)
  Group Key: session_id
  Buffers: shared hit=160
  ->  Index Scan using usage_session on usage  (cost=0.42..517.50 rows=153 width=50) (actual time=0.125..0.688 rows=1207 loops=1)
        Index Cond: ((project_id = 'p05'::text) AND (session_id = ANY ('{sess_5_235,sess_5_414,sess_c_9f50028a58604c00,sess_c_f38e727e0ca69975,sess_5_813,sess_c_0f0654e9ac1a16b4,sess_c_5e2187b50db85d20,sess_5_480,sess_5_391,sess_5_191,sess_5_274,sess_5_895,sess_5_127,sess_5_398,sess_c_7a6e27bf68d8e534,sess_c_be2e60ab783f5fb3,sess_5_438,sess_c_31920bc1e6798df2,sess_c_329c16085db3cde6,sess_5_571,sess_5_72,sess_5_719,sess_5_0,sess_5_1,sess_5_847,sess_5_281,sess_5_876,sess_5_300,sess_5_729,sess_5_455,sess_c_2a2dda725442e3db,sess_c_f75bcf2e00634e2d,sess_5_53,sess_c_113e49d4c8e491cc,sess_c_9292ed54e01a222e,sess_5_408,sess_5_475,sess_5_2,sess_5_420,sess_5_66,sess_5_733,sess_5_830,sess_5_439,sess_5_593,sess_5_173,sess_5_3,sess_5_164,sess_5_587,sess_5_97,sess_5_93,sess_5_390}'::text[])))
        Buffers: shared hit=160
Planning Time: 0.170 ms
Execution Time: 0.881 ms
```

## R4c runs without a session (typical)

```sql
SELECT count(*) FROM spans WHERE project_id = $1 AND kind = 'run' AND session_id IS NULL
```

```
Aggregate  (cost=12402.48..12402.49 rows=1 width=8) (actual time=0.714..0.714 rows=1 loops=1)
  Buffers: shared hit=4037
  ->  Index Scan using spans_runs on spans  (cost=0.41..12398.75 rows=1491 width=0) (actual time=0.008..0.678 rows=1396 loops=1)
        Index Cond: (project_id = 'p05'::text)
        Filter: (session_id IS NULL)
        Rows Removed by Filter: 2978
        Buffers: shared hit=4037
Planning Time: 0.024 ms
Execution Time: 0.718 ms
```

## R5a errors 24h (typical)

```sql
SELECT kind,
      CASE kind WHEN 'tool' THEN attrs->>'tool' WHEN 'model' THEN coalesce(attrs->'served'->>'model', attrs->>'requestedModel') ELSE name END AS name,
      error_code, count(*) AS count, count(DISTINCT run_id) AS runs, min(started_at) AS first_seen, max(started_at) AS last_seen,
      (array_agg(run_id ORDER BY started_at DESC, span_id))[1] AS sample_run_id, (array_agg(span_id ORDER BY started_at DESC, span_id))[1] AS sample_span_id
    FROM spans WHERE project_id = $1 AND received_at >= $2::timestamptz - interval '24 hours' AND status IN ('error', 'denied')
    GROUP BY 1, 2, 3 ORDER BY count(*) DESC, max(started_at) DESC LIMIT 101
```

```
Limit  (cost=1307.87..1307.90 rows=10 width=144) (actual time=0.094..0.094 rows=5 loops=1)
  Buffers: shared hit=51
  ->  Sort  (cost=1307.87..1307.90 rows=10 width=144) (actual time=0.093..0.093 rows=5 loops=1)
        Sort Key: (count(*)) DESC, (max(started_at)) DESC
        Sort Method: quicksort  Memory: 25kB
        Buffers: shared hit=51
        ->  GroupAggregate  (cost=1307.16..1307.71 rows=10 width=144) (actual time=0.085..0.091 rows=5 loops=1)
              Group Key: kind, (CASE kind WHEN 'tool'::text THEN (attrs ->> 'tool'::text) WHEN 'model'::text THEN COALESCE(((attrs -> 'served'::text) ->> 'model'::text), (attrs ->> 'requestedModel'::text)) ELSE name END), error_code
              Buffers: shared hit=51
              ->  Sort  (cost=1307.16..1307.18 rows=10 width=90) (actual time=0.080..0.080 rows=7 loops=1)
                    Sort Key: kind, (CASE kind WHEN 'tool'::text THEN (attrs ->> 'tool'::text) WHEN 'model'::text THEN COALESCE(((attrs -> 'served'::text) ->> 'model'::text), (attrs ->> 'requestedModel'::text)) ELSE name END), error_code, started_at DESC, span_id
                    Sort Method: quicksort  Memory: 25kB
                    Buffers: shared hit=51
                    ->  Index Scan using spans_received on spans  (cost=0.43..1306.99 rows=10 width=90) (actual time=0.021..0.073 rows=7 loops=1)
                          Index Cond: ((project_id = 'p05'::text) AND (received_at >= ('2026-12-18 14:02:27.85+07'::timestamp with time zone - '24:00:00'::interval)))
                          Filter: (status = ANY ('{error,denied}'::text[]))
                          Rows Removed by Filter: 267
                          Buffers: shared hit=51
Planning:
  Buffers: shared hit=2
Planning Time: 0.063 ms
Execution Time: 0.106 ms
```

## R5a' errors 30d (typical)

```sql
SELECT kind,
      CASE kind WHEN 'tool' THEN attrs->>'tool' WHEN 'model' THEN coalesce(attrs->'served'->>'model', attrs->>'requestedModel') ELSE name END AS name,
      error_code, count(*) AS count, count(DISTINCT run_id) AS runs, min(started_at) AS first_seen, max(started_at) AS last_seen,
      (array_agg(run_id ORDER BY started_at DESC, span_id))[1] AS sample_run_id, (array_agg(span_id ORDER BY started_at DESC, span_id))[1] AS sample_span_id
    FROM spans WHERE project_id = $1 AND received_at >= $2::timestamptz - interval '30 days' AND status IN ('error', 'denied')
    GROUP BY 1, 2, 3 ORDER BY count(*) DESC, max(started_at) DESC LIMIT 101
```

```
Limit  (cost=28213.06..28213.31 rows=101 width=144) (actual time=2.927..2.928 rows=24 loops=1)
  Buffers: shared hit=1176
  ->  Sort  (cost=28213.06..28213.74 rows=271 width=144) (actual time=2.927..2.928 rows=24 loops=1)
        Sort Key: (count(*)) DESC, (max(started_at)) DESC
        Sort Method: quicksort  Memory: 28kB
        Buffers: shared hit=1176
        ->  GroupAggregate  (cost=28187.70..28202.68 rows=271 width=144) (actual time=2.684..2.921 rows=24 loops=1)
              Group Key: kind, (CASE kind WHEN 'tool'::text THEN (attrs ->> 'tool'::text) WHEN 'model'::text THEN COALESCE(((attrs -> 'served'::text) ->> 'model'::text), (attrs ->> 'requestedModel'::text)) ELSE name END), error_code
              Buffers: shared hit=1176
              ->  Sort  (cost=28187.70..28188.39 rows=274 width=90) (actual time=2.668..2.675 rows=322 loops=1)
                    Sort Key: kind, (CASE kind WHEN 'tool'::text THEN (attrs ->> 'tool'::text) WHEN 'model'::text THEN COALESCE(((attrs -> 'served'::text) ->> 'model'::text), (attrs ->> 'requestedModel'::text)) ELSE name END), error_code, started_at DESC, span_id
                    Sort Method: quicksort  Memory: 53kB
                    Buffers: shared hit=1176
                    ->  Bitmap Heap Scan on spans  (cost=168.73..28176.61 rows=274 width=90) (actual time=0.320..2.331 rows=322 loops=1)
                          Recheck Cond: ((project_id = 'p05'::text) AND (received_at >= ('2026-12-18 14:02:27.85+07'::timestamp with time zone - '30 days'::interval)))
                          Filter: (status = ANY ('{error,denied}'::text[]))
                          Rows Removed by Filter: 12065
                          Heap Blocks: exact=1157
                          Buffers: shared hit=1176
                          ->  Bitmap Index Scan on spans_received  (cost=0.00..168.66 rows=10823 width=0) (actual time=0.221..0.221 rows=12387 loops=1)
                                Index Cond: ((project_id = 'p05'::text) AND (received_at >= ('2026-12-18 14:02:27.85+07'::timestamp with time zone - '30 days'::interval)))
                                Buffers: shared hit=19
Planning:
  Buffers: shared hit=2
Planning Time: 0.041 ms
Execution Time: 2.938 ms
```

## R5b abandoned in the window (typical)

```sql
SELECT count(*) AS count, min(started_at) AS first_seen, max(started_at) AS last_seen,
      (array_agg(span_id ORDER BY started_at DESC, span_id))[1] AS sample_run_id
    FROM spans s WHERE project_id = $1 AND kind = 'run' AND status = 'open'
      AND received_at >= $2::timestamptz - interval '48 hours' AND received_at < $2::timestamptz - interval '24 hours'
```

```
Aggregate  (cost=1295.56..1295.57 rows=1 width=56) (actual time=0.045..0.045 rows=1 loops=1)
  Buffers: shared hit=39
  ->  Sort  (cost=1295.54..1295.55 rows=1 width=25) (actual time=0.044..0.044 rows=0 loops=1)
        Sort Key: started_at DESC, span_id
        Sort Method: quicksort  Memory: 25kB
        Buffers: shared hit=39
        ->  Index Scan using spans_received on spans s  (cost=0.43..1295.53 rows=1 width=25) (actual time=0.044..0.044 rows=0 loops=1)
              Index Cond: ((project_id = 'p05'::text) AND (received_at >= ('2026-12-18 14:02:27.85+07'::timestamp with time zone - '48:00:00'::interval)) AND (received_at < ('2026-12-18 14:02:27.85+07'::timestamp with time zone - '24:00:00'::interval)))
              Filter: ((kind = 'run'::text) AND (status = 'open'::text))
              Rows Removed by Filter: 316
              Buffers: shared hit=39
Planning Time: 0.045 ms
Execution Time: 0.053 ms
```

## R6a usage 30d by day/model/agent, filter on ts (typical)

```sql
SELECT (date_trunc('day', ts AT TIME ZONE 'UTC'))::date AS day, model, provider, agent_id,
        count(*) AS calls, sum(input_tokens) AS input_tokens, sum(cache_read_tokens) AS cache_read_tokens, sum(cache_write_tokens) AS cache_write_tokens,
        sum(output_tokens) AS output_tokens, sum(cost_usd) AS cost_usd, count(*) FILTER (WHERE NOT priced) AS unpriced_calls,
        sum(input_tokens + cache_read_tokens + cache_write_tokens + output_tokens) FILTER (WHERE NOT priced) AS unpriced_tokens
      FROM usage WHERE project_id = $1 AND ts >= $2::timestamptz - make_interval(days => $3) AND ts < $2::timestamptz
      GROUP BY 1, 2, 3, 4
```

```
HashAggregate  (cost=7244.93..7377.92 rows=4092 width=241) (actual time=3.594..3.768 rows=635 loops=1)
  Group Key: (date_trunc('day'::text, (ts AT TIME ZONE 'UTC'::text)))::date, model, provider, agent_id
  Batches: 1  Memory Usage: 721kB
  Buffers: shared hit=623
  ->  Index Scan using usage_ts on usage  (cost=0.43..7091.45 rows=4093 width=72) (actual time=0.032..2.485 rows=4393 loops=1)
        Index Cond: ((project_id = 'p05'::text) AND (ts >= ('2026-12-18 14:02:27.85+07'::timestamp with time zone - '30 days'::interval)) AND (ts < '2026-12-18 14:02:27.85+07'::timestamp with time zone))
        Buffers: shared hit=623
Planning:
  Buffers: shared hit=2
Planning Time: 0.073 ms
Execution Time: 3.797 ms
```

## R6b usage previous 30d KPIs, filter on ts (typical)

```sql
SELECT count(*) AS calls, sum(input_tokens + cache_read_tokens + cache_write_tokens + output_tokens) AS tokens,
        sum(cost_usd) AS cost_usd, count(*) FILTER (WHERE NOT priced) AS unpriced_calls
      FROM usage WHERE project_id = $1 AND ts >= $2::timestamptz - make_interval(days => 2 * $3) AND ts < $2::timestamptz - make_interval(days => $3)
```

```
Aggregate  (cost=6957.41..6957.42 rows=1 width=80) (actual time=1.372..1.373 rows=1 loops=1)
  Buffers: shared hit=456
  ->  Index Scan using usage_ts on usage  (cost=0.43..6887.79 rows=3978 width=39) (actual time=0.023..0.991 rows=3246 loops=1)
        Index Cond: ((project_id = 'p05'::text) AND (ts >= ('2026-12-18 14:02:27.85+07'::timestamp with time zone - '60 days'::interval)) AND (ts < ('2026-12-18 14:02:27.85+07'::timestamp with time zone - '30 days'::interval)))
        Buffers: shared hit=456
Planning Time: 0.040 ms
Execution Time: 1.380 ms
```

## R6a usage 90d by day/model/agent, filter on ts (typical)

```sql
SELECT (date_trunc('day', ts AT TIME ZONE 'UTC'))::date AS day, model, provider, agent_id,
        count(*) AS calls, sum(input_tokens) AS input_tokens, sum(cache_read_tokens) AS cache_read_tokens, sum(cache_write_tokens) AS cache_write_tokens,
        sum(output_tokens) AS output_tokens, sum(cost_usd) AS cost_usd, count(*) FILTER (WHERE NOT priced) AS unpriced_calls,
        sum(input_tokens + cache_read_tokens + cache_write_tokens + output_tokens) FILTER (WHERE NOT priced) AS unpriced_tokens
      FROM usage WHERE project_id = $1 AND ts >= $2::timestamptz - make_interval(days => $3) AND ts < $2::timestamptz
      GROUP BY 1, 2, 3, 4
```

```
HashAggregate  (cost=15317.20..15701.29 rows=11818 width=241) (actual time=6.963..7.505 rows=1816 loops=1)
  Group Key: (date_trunc('day'::text, (ts AT TIME ZONE 'UTC'::text)))::date, model, provider, agent_id
  Batches: 1  Memory Usage: 1937kB
  Buffers: shared hit=901
  ->  Bitmap Heap Scan on usage  (cost=335.20..14873.76 rows=11825 width=72) (actual time=0.385..3.924 rows=11741 loops=1)
        Recheck Cond: ((project_id = 'p05'::text) AND (ts >= ('2026-12-18 14:02:27.85+07'::timestamp with time zone - '90 days'::interval)) AND (ts < '2026-12-18 14:02:27.85+07'::timestamp with time zone))
        Heap Blocks: exact=853
        Buffers: shared hit=901
        ->  Bitmap Index Scan on usage_ts  (cost=0.00..332.24 rows=11825 width=0) (actual time=0.329..0.329 rows=11741 loops=1)
              Index Cond: ((project_id = 'p05'::text) AND (ts >= ('2026-12-18 14:02:27.85+07'::timestamp with time zone - '90 days'::interval)) AND (ts < '2026-12-18 14:02:27.85+07'::timestamp with time zone))
              Buffers: shared hit=48
Planning:
  Buffers: shared hit=2
Planning Time: 0.063 ms
Execution Time: 7.571 ms
```

## R6b usage previous 90d KPIs, filter on ts (typical)

```sql
SELECT count(*) AS calls, sum(input_tokens + cache_read_tokens + cache_write_tokens + output_tokens) AS tokens,
        sum(cost_usd) AS cost_usd, count(*) FILTER (WHERE NOT priced) AS unpriced_calls
      FROM usage WHERE project_id = $1 AND ts >= $2::timestamptz - make_interval(days => 2 * $3) AND ts < $2::timestamptz - make_interval(days => $3)
```

```
Aggregate  (cost=14955.53..14955.54 rows=1 width=80) (actual time=3.225..3.226 rows=1 loops=1)
  Buffers: shared hit=910
  ->  Bitmap Heap Scan on usage  (cost=328.83..14751.85 rows=11639 width=39) (actual time=0.464..1.840 rows=11987 loops=1)
        Recheck Cond: ((project_id = 'p05'::text) AND (ts >= ('2026-12-18 14:02:27.85+07'::timestamp with time zone - '180 days'::interval)) AND (ts < ('2026-12-18 14:02:27.85+07'::timestamp with time zone - '90 days'::interval)))
        Heap Blocks: exact=862
        Buffers: shared hit=910
        ->  Bitmap Index Scan on usage_ts  (cost=0.00..325.92 rows=11639 width=0) (actual time=0.407..0.407 rows=11987 loops=1)
              Index Cond: ((project_id = 'p05'::text) AND (ts >= ('2026-12-18 14:02:27.85+07'::timestamp with time zone - '180 days'::interval)) AND (ts < ('2026-12-18 14:02:27.85+07'::timestamp with time zone - '90 days'::interval)))
              Buffers: shared hit=48
Planning Time: 0.075 ms
Execution Time: 3.237 ms
```

## R7a per-key health (all keys)

```sql
SELECT k.id, k.project_id, k.label, k.last_used_at, k.revoked_at, k.exporter_stats, k.rejected_total, k.skew_ms, k.skew_seen_at
  FROM project_keys k ORDER BY k.project_id, k.created_at, k.id
```

```
Sort  (cost=0.01..0.02 rows=1 width=172) (actual time=0.004..0.004 rows=0 loops=1)
  Sort Key: project_id, created_at, id
  Sort Method: quicksort  Memory: 25kB
  ->  Seq Scan on project_keys k  (cost=0.00..0.00 rows=1 width=172) (actual time=0.002..0.002 rows=0 loops=1)
Planning:
  Buffers: shared hit=48
Planning Time: 0.208 ms
Execution Time: 0.009 ms
```

## R7b unknown events 30d

```sql
SELECT project_id, type, v, count(*) AS count, max(received_at) AS last
  FROM unknown_events WHERE received_at >= $1::timestamptz - interval '30 days' GROUP BY 1, 2, 3 ORDER BY 4 DESC LIMIT 100
```

```
Limit  (cost=0.03..0.04 rows=1 width=84) (actual time=0.004..0.004 rows=0 loops=1)
  ->  Sort  (cost=0.03..0.04 rows=1 width=84) (actual time=0.003..0.003 rows=0 loops=1)
        Sort Key: (count(*)) DESC
        Sort Method: quicksort  Memory: 25kB
        ->  HashAggregate  (cost=0.01..0.02 rows=1 width=84) (actual time=0.002..0.002 rows=0 loops=1)
              Group Key: project_id, type, v
              Batches: 1  Memory Usage: 24kB
              ->  Seq Scan on unknown_events  (cost=0.00..0.00 rows=1 width=76) (actual time=0.001..0.001 rows=0 loops=1)
                    Filter: (received_at >= ('2026-12-18 14:02:27.85+07'::timestamp with time zone - '30 days'::interval))
Planning:
  Buffers: shared hit=80
Planning Time: 1.250 ms
Execution Time: 0.024 ms
```

## R7c database size

```sql
SELECT pg_database_size(current_database()) AS bytes
```

```
Result  (cost=0.00..0.01 rows=1 width=8) (actual time=10.314..10.315 rows=1 loops=1)
  Buffers: shared hit=2
Planning Time: 0.004 ms
Execution Time: 10.317 ms
```

## R7d jobs: last run and last ok per job

```sql
SELECT j.job, l.started_at, l.ended_at, l.result, l.duration_ms, l.details, o.started_at AS last_ok_at,
    (SELECT array_agg(result ORDER BY started_at DESC) FROM (SELECT result, started_at FROM job_runs x WHERE x.job = j.job ORDER BY started_at DESC LIMIT 2) t) AS last_two
  FROM (VALUES ('backup'), ('restore_check'), ('retention')) j(job)
  LEFT JOIN LATERAL (SELECT * FROM job_runs r WHERE r.job = j.job ORDER BY started_at DESC LIMIT 1) l ON true
  LEFT JOIN LATERAL (SELECT started_at FROM job_runs r WHERE r.job = j.job AND r.result = 'ok' ORDER BY started_at DESC LIMIT 1) o ON true
```

```
Nested Loop Left Join  (cost=0.02..0.31 rows=3 width=156) (actual time=0.016..0.023 rows=3 loops=1)
  ->  Nested Loop Left Join  (cost=0.01..0.14 rows=3 width=116) (actual time=0.005..0.008 rows=3 loops=1)
        ->  Values Scan on "*VALUES*"  (cost=0.00..0.04 rows=3 width=32) (actual time=0.000..0.001 rows=3 loops=1)
        ->  Limit  (cost=0.01..0.02 rows=1 width=116) (actual time=0.002..0.002 rows=0 loops=3)
              ->  Sort  (cost=0.01..0.02 rows=1 width=116) (actual time=0.002..0.002 rows=0 loops=3)
                    Sort Key: r.started_at DESC
                    Sort Method: quicksort  Memory: 25kB
                    ->  Seq Scan on job_runs r  (cost=0.00..0.00 rows=1 width=116) (actual time=0.001..0.001 rows=0 loops=3)
                          Filter: (job = "*VALUES*".column1)
  ->  Limit  (cost=0.01..0.02 rows=1 width=8) (actual time=0.003..0.003 rows=0 loops=3)
        ->  Sort  (cost=0.01..0.02 rows=1 width=8) (actual time=0.002..0.002 rows=0 loops=3)
              Sort Key: r_1.started_at DESC
              Sort Method: quicksort  Memory: 25kB
              ->  Seq Scan on job_runs r_1  (cost=0.00..0.00 rows=1 width=8) (actual time=0.000..0.000 rows=0 loops=3)
                    Filter: ((job = "*VALUES*".column1) AND (result = 'ok'::text))
  SubPlan 1
    ->  Aggregate  (cost=0.02..0.03 rows=1 width=32) (actual time=0.002..0.002 rows=1 loops=3)
          ->  Limit  (cost=0.01..0.02 rows=1 width=40) (actual time=0.001..0.001 rows=0 loops=3)
                ->  Sort  (cost=0.01..0.02 rows=1 width=40) (actual time=0.001..0.001 rows=0 loops=3)
                      Sort Key: x.started_at DESC
                      Sort Method: quicksort  Memory: 25kB
                      ->  Seq Scan on job_runs x  (cost=0.00..0.00 rows=1 width=40) (actual time=0.000..0.000 rows=0 loops=3)
                            Filter: (job = "*VALUES*".column1)
Planning:
  Buffers: shared hit=33
Planning Time: 0.184 ms
Execution Time: 0.036 ms
```

## R8 projects with last event and active keys

```sql
SELECT p.id, p.name,
    (SELECT max(received_at) FROM spans s WHERE s.project_id = p.id) AS last_event_at,
    (SELECT count(*) FROM project_keys k WHERE k.project_id = p.id AND k.revoked_at IS NULL) AS active_keys
  FROM projects p ORDER BY p.id
```

```
Sort  (cost=6.00..6.02 rows=10 width=30) (actual time=0.104..0.105 rows=10 loops=1)
  Sort Key: p.id
  Sort Method: quicksort  Memory: 25kB
  Buffers: shared hit=33
  ->  Seq Scan on projects p  (cost=0.00..5.83 rows=10 width=30) (actual time=0.023..0.100 rows=10 loops=1)
        Buffers: shared hit=33
        SubPlan 2
          ->  Result  (cost=0.45..0.46 rows=1 width=8) (actual time=0.009..0.009 rows=1 loops=10)
                Buffers: shared hit=32
                InitPlan 1
                  ->  Limit  (cost=0.43..0.45 rows=1 width=8) (actual time=0.008..0.008 rows=1 loops=10)
                        Buffers: shared hit=32
                        ->  Index Only Scan Backward using spans_received on spans s  (cost=0.43..3530.67 rows=153957 width=8) (actual time=0.008..0.008 rows=1 loops=10)
                              Index Cond: (project_id = p.id)
                              Heap Fetches: 0
                              Buffers: shared hit=32
        SubPlan 3
          ->  Aggregate  (cost=0.00..0.01 rows=1 width=8) (actual time=0.001..0.001 rows=1 loops=10)
                ->  Seq Scan on project_keys k  (cost=0.00..0.00 rows=1 width=0) (actual time=0.000..0.000 rows=0 loops=10)
                      Filter: ((revoked_at IS NULL) AND (project_id = p.id))
Planning:
  Buffers: shared hit=24
Planning Time: 0.140 ms
Execution Time: 0.118 ms
```

## R9 delete preview: spans + usage counts (heavy)

```sql
SELECT (SELECT count(*) FROM spans WHERE project_id = $1) AS spans, (SELECT count(*) FROM usage WHERE project_id = $1) AS usage
```

```
Result  (cost=9326.95..9326.96 rows=1 width=16) (actual time=15.032..15.045 rows=1 loops=1)
  Buffers: shared hit=462
  InitPlan 1
    ->  Finalize Aggregate  (cost=6665.85..6665.86 rows=1 width=8) (actual time=8.664..8.677 rows=1 loops=1)
          Buffers: shared hit=359
          ->  Gather  (cost=6665.63..6665.84 rows=2 width=8) (actual time=8.601..8.675 rows=3 loops=1)
                Workers Planned: 2
                Workers Launched: 2
                Buffers: shared hit=359
                ->  Partial Aggregate  (cost=5665.63..5665.64 rows=1 width=8) (actual time=6.931..6.931 rows=1 loops=3)
                      Buffers: shared hit=359
                      ->  Parallel Index Only Scan using spans_session on spans  (cost=0.43..5323.24 rows=136958 width=0) (actual time=0.053..4.140 rows=108940 loops=3)
                            Index Cond: (project_id = 'p00'::text)
                            Heap Fetches: 0
                            Buffers: shared hit=359
  InitPlan 2
    ->  Aggregate  (cost=2661.09..2661.10 rows=1 width=8) (actual time=6.366..6.366 rows=1 loops=1)
          Buffers: shared hit=103
          ->  Index Only Scan using usage_session on usage  (cost=0.42..2384.00 rows=110833 width=0) (actual time=0.066..3.644 rows=109882 loops=1)
                Index Cond: (project_id = 'p00'::text)
                Heap Fetches: 0
                Buffers: shared hit=103
Planning Time: 0.037 ms
Execution Time: 15.054 ms
```
