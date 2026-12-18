-- D7 predicate (a) as written in plan r3 §9.5 vs IS DISTINCT FROM, on a failed tool span with no error_code
\pset footer off
WITH s(kind, status, error_code) AS (VALUES ('tool','error','TOOL_THREW'), ('tool','error',NULL), ('model','error','ABORTED'), ('tool','denied',NULL))
SELECT kind, status, coalesce(error_code,'(null)') AS error_code,
       (status IN ('error','denied') AND error_code <> 'ABORTED') AS plan_r3_counts_it,
       (status IN ('error','denied') AND error_code IS DISTINCT FROM 'ABORTED') AS is_distinct_from_counts_it
FROM s;
