-- p11: r3 claims R4 (retention must not shrink month-to-date spend) and R15 (the alert period comes from the same
-- statement and clock as the spend). Run on the embedded PostgreSQL 17 in a fresh database.
\pset pager off
CREATE TABLE usage (project_id text NOT NULL, span_id text NOT NULL, cost_usd numeric, priced boolean NOT NULL,
  received_at timestamptz NOT NULL, PRIMARY KEY (project_id, span_id));
-- one project with 1-day usage retention; one priced call per hour from 30 days ago up to now
INSERT INTO usage SELECT 'p1', 's' || g, 0.01, true, now() - g * interval '1 hour' FROM generate_series(0, 24 * 30) g;
CREATE TEMP TABLE before AS SELECT coalesce(sum(cost_usd), 0) AS mtd FROM usage
  WHERE project_id = 'p1' AND received_at >= date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
-- (break) the 0.2.0 cutoff: received_at < now - retention days
BEGIN;
DELETE FROM usage WHERE project_id = 'p1' AND received_at < now() - interval '1 day';
SELECT 'plain cutoff (break)' AS retention, (SELECT mtd FROM before) AS mtd_before,
  (SELECT coalesce(sum(cost_usd), 0) FROM usage WHERE project_id = 'p1' AND received_at >= date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC') AS mtd_after;
ROLLBACK;
-- (fix) cutoff = least(now - retention days, start of the current UTC month)
BEGIN;
DELETE FROM usage WHERE project_id = 'p1'
  AND received_at < least(now() - interval '1 day', date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC');
SELECT 'month-floor cutoff (fix)' AS retention, (SELECT mtd FROM before) AS mtd_before,
  (SELECT coalesce(sum(cost_usd), 0) FROM usage WHERE project_id = 'p1' AND received_at >= date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC') AS mtd_after,
  (SELECT count(*) FROM usage WHERE project_id = 'p1' AND received_at < date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC') AS older_rows_left;
ROLLBACK;
-- R15: period and spend in one statement, one clock; pinned instants on both sides of the boundary
SELECT x AS at, date_trunc('month', x AT TIME ZONE 'UTC')::date AS period,
  date_trunc('month', x AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' AS spend_from
FROM (VALUES ('2026-12-31T23:59:59.999Z'::timestamptz), ('2027-01-01T00:00:00Z'::timestamptz)) v(x);
-- the planned single statement (now() is the transaction's start time, so period and spend cannot disagree)
WITH b AS (SELECT date_trunc('month', now() AT TIME ZONE 'UTC') AS m)
SELECT b.m::date AS period, coalesce(sum(u.cost_usd), 0) AS spent_usd, count(*) FILTER (WHERE NOT u.priced) AS unpriced
FROM b LEFT JOIN usage u ON u.project_id = 'p1' AND u.received_at >= b.m AT TIME ZONE 'UTC' GROUP BY b.m;
-- R12: the covering index build time at the owner's yearly size (~1.1 M rows) for the migration lock note
INSERT INTO usage SELECT 'p' || (g % 10), 'y' || g, 0.001, true, now() - (g % 365) * interval '1 day' FROM generate_series(1, 1100000) g;
\timing on
CREATE INDEX usage_received_cost ON usage (project_id, received_at) INCLUDE (cost_usd, priced);
\timing off
SELECT count(*) AS rows FROM usage;
