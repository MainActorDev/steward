-- p4: month-to-date spend per project on the real usage table shape (0001 projects subset + 0002 usage DDL copied).
\timing off
\pset pager off
SELECT version();
CREATE TABLE projects (id text PRIMARY KEY);
CREATE TABLE usage (
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE, span_id text NOT NULL,
  trace_id text NOT NULL, run_id text NOT NULL, session_id text, agent_id text, agent_version text,
  provider text, model_id text, model text NOT NULL,
  input_tokens bigint NOT NULL, cache_read_tokens bigint NOT NULL, cache_write_tokens bigint NOT NULL,
  output_tokens bigint NOT NULL, cost_usd numeric, priced boolean NOT NULL,
  ts timestamptz NOT NULL, received_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, span_id), CHECK (priced = (cost_usd IS NOT NULL)));
CREATE INDEX usage_received ON usage (project_id, received_at);
INSERT INTO projects SELECT 'p' || g FROM generate_series(1, 10) g;
-- normal: 10 projects x 1 year, 100 runs/day x 10 calls spread over projects (1,000 rows/day), 5% unpriced
INSERT INTO usage SELECT 'p' || (1 + g % 10), 's' || g, 't' || g / 10, 'r' || g / 10, NULL, 'a', '1', 'x', 'm', 'm',
  100, 0, 0, 50, CASE WHEN g % 20 = 0 THEN NULL ELSE 0.0013 END, g % 20 <> 0,
  now() - (g * interval '1 day' / 1000), now() - (g * interval '1 day' / 1000)
FROM generate_series(1, 365000) g;
-- worst case from the design: one project p1 with 93,000 extra rows in the current month (all traffic as long runs)
INSERT INTO usage SELECT 'p1', 'w' || g, 'tw', 'rw' || g / 30, NULL, 'a', '1', 'x', 'm', 'm', 100, 0, 0, 50,
  CASE WHEN g % 20 = 0 THEN NULL ELSE 0.0013 END, g % 20 <> 0, now() - (g * interval '20 days' / 93000), now() - (g * interval '20 days' / 93000)
FROM generate_series(1, 93000) g;
ANALYZE usage;
SELECT pg_size_pretty(pg_total_relation_size('usage')) AS usage_size, count(*) AS rows FROM usage;
-- the query: month boundary in UTC by received_at
PREPARE mtd(text) AS SELECT coalesce(sum(cost_usd), 0) AS spent_usd, count(*) FILTER (WHERE NOT priced) AS unpriced_calls, count(*) AS calls
  FROM usage WHERE project_id = $1 AND received_at >= date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
SELECT date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' AS period_start_utc, (date_trunc('month', now() AT TIME ZONE 'UTC') + interval '1 month') AT TIME ZONE 'UTC' AS period_end_utc;
EXECUTE mtd('p1'); EXECUTE mtd('p2');
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF) EXECUTE mtd('p2');
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF) EXECUTE mtd('p1');
-- covering index alternative (INCLUDE cost_usd, priced) -> index-only scan
CREATE INDEX usage_received_cost ON usage (project_id, received_at) INCLUDE (cost_usd, priced);
VACUUM ANALYZE usage;
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF) EXECUTE mtd('p1');
-- the session time zone must not move the boundary
SET TIME ZONE 'Asia/Jakarta'; SELECT date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' AS start_in_wib_session; RESET TIME ZONE;
-- month-boundary check on fixed instants: 23:59:59 UTC on the 31st is still that month; 00:00 UTC on the 1st is the next
SELECT x AS instant, date_trunc('month', x AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' AS period FROM (VALUES ('2026-12-31T23:59:59Z'::timestamptz), ('2027-01-01T00:00:00Z'::timestamptz), ('2027-01-01T06:59:59+07'::timestamptz)) v(x);
-- one alert per threshold per period: concurrent inserts, only one wins
CREATE TABLE budget_alerts (project_id text NOT NULL, period date NOT NULL, threshold text NOT NULL CHECK (threshold IN ('soft','hard')), crossed_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (project_id, period, threshold));
INSERT INTO budget_alerts (project_id, period, threshold) VALUES ('p1', '2026-12-01', 'soft') ON CONFLICT DO NOTHING RETURNING 'first insert wins' AS r;
INSERT INTO budget_alerts (project_id, period, threshold) VALUES ('p1', '2026-12-01', 'soft') ON CONFLICT DO NOTHING RETURNING 'second insert wins (bad)' AS r;
SELECT count(*) AS alert_rows FROM budget_alerts;
