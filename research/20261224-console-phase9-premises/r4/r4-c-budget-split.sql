-- r4-c (R2, OQ6 option c): the split rule in one statement on the released schema + draft 0010 r3 (`usage.budgeted`).
-- soft is checked against ALL month-to-date spend, hard against budgeted spend only; the released block keeps its
-- shape: spentUsd = budgeted spend, state = hard if budgeted >= hard, else soft if all >= soft, else ok.
-- Optional additive field: allSpentUsd. Rolled back at the end.
\set ON_ERROR_STOP 1
BEGIN;
INSERT INTO projects (id, name, budget_soft_usd, budget_hard_usd) VALUES
  ('p9mix', 'mixed', 50, 100), ('p9otlp', 'otlp only', 50, 100), ('p9hard', 'steward at hard', 50, 100);
INSERT INTO usage (project_id, span_id, trace_id, run_id, model, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, priced, ts, budgeted) VALUES
  ('p9mix',  'a000000000000001', 't', 'r', 'm', 1, 0, 0, 1, 40,  true, now(), true),   -- Steward
  ('p9mix',  'a000000000000002', 't', 'r', 'm', 1, 0, 0, 1, 70,  true, now(), false),  -- OTLP (non-Steward scope)
  ('p9otlp', 'b000000000000001', 't', 'r', 'm', 1, 0, 0, 1, 150, true, now(), false),
  ('p9hard', 'c000000000000001', 't', 'r', 'm', 1, 0, 0, 1, 100, true, now(), true),
  ('p9hard', 'c000000000000002', 't', 'r', 'm', 1, 0, 0, 1, 5,   true, now(), false);
\timing on
SELECT p.id,
       coalesce(sum(u.cost_usd) FILTER (WHERE u.budgeted), 0) AS "spentUsd (budgeted)",
       coalesce(sum(u.cost_usd), 0) AS "allSpentUsd",
       CASE WHEN p.budget_hard_usd IS NOT NULL AND coalesce(sum(u.cost_usd) FILTER (WHERE u.budgeted), 0) >= p.budget_hard_usd THEN 'hard'
            WHEN p.budget_soft_usd IS NOT NULL AND coalesce(sum(u.cost_usd), 0) >= p.budget_soft_usd THEN 'soft'
            ELSE 'ok' END AS state
  FROM projects p LEFT JOIN usage u ON u.project_id = p.id AND u.received_at >= date_trunc('month', now())
 WHERE p.id IN ('p9mix', 'p9otlp', 'p9hard') GROUP BY p.id ORDER BY p.id;
ROLLBACK;
