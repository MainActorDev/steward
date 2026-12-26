-- 0011 serve callers (steward serve plan §7, §12d; stage S4, Console 0.9.0). Its exact inverse is
-- `0011_serve_callers.down.sql`, run only by `steward-console migrate --down-to 0010` (phase-8 D21; plan §17).
--
-- * usage.serve_key_id / spans.serve_key_id: the `serve` key a `steward serve` caller presented (event `caller.keyId`,
--   D14), written only when it names a serve key of the event's own project (validated by the writer; anything else
--   stays in `spans.attrs` only, as before). NULL = no serve caller (the app's own runs, a static or Console key).
-- * usage_serve_key: the per-key month-to-date spend read (`keyBudget`, the keys table) sums `cost_usd` and
--   `cost_usd FILTER (WHERE budgeted)` by `received_at`; both summed columns are INCLUDEd so the read stays an
--   index-only scan (r3 M3, pinned by an EXPLAIN test). Partial: only attributed rows, so it holds nothing for
--   projects without serve callers.
-- * spans_serve_key: the runs list's `?serveKey=` filter, in the runs list's own order (`spans_runs`).
-- * project_keys: a serve key's monthly soft/hard budget (USD; NULL = none; 0 allowed: a 0 hard limit refuses every
--   run, the owner's S4 decision 4) and its runs-per-minute and concurrent-runs limits (NULL = serve's defaults).
--   Values are checked by the route before any SQL (400 VALIDATION with field names); the CHECKs hold only
--   server-made shapes: numbers in range, soft not above hard, and limits only on `serve` keys.
-- * serve_key_alerts: a serve key's spend alerts (owner, 2026-12-26: the Edit limits dialog promises one), one row per
--   key per threshold per budget month (`ON CONFLICT DO NOTHING`, as `budget_alerts` for the project).
-- * webhook_deliveries.serve_key_id: the key of a key alert's delivery (NULL for the project's own messages), so the
--   project alerts' delivery join and the deliveries list tell the two apart.
--
-- Building the two partial indexes reads `usage` and `spans` once at upgrade, under a lock that blocks writes to them
-- meanwhile (no row is attributed yet, so both indexes start empty).

ALTER TABLE usage ADD COLUMN serve_key_id text;
CREATE INDEX usage_serve_key ON usage (project_id, serve_key_id, received_at) INCLUDE (cost_usd, budgeted)
  WHERE serve_key_id IS NOT NULL;

ALTER TABLE spans ADD COLUMN serve_key_id text;
CREATE INDEX spans_serve_key ON spans (project_id, serve_key_id, started_at DESC, span_id)
  WHERE kind = 'run' AND serve_key_id IS NOT NULL;

ALTER TABLE project_keys ADD COLUMN budget_soft_usd numeric;
ALTER TABLE project_keys ADD COLUMN budget_hard_usd numeric;
ALTER TABLE project_keys ADD COLUMN runs_per_minute integer;
ALTER TABLE project_keys ADD COLUMN concurrent_runs integer;
ALTER TABLE project_keys ADD CONSTRAINT project_keys_serve_limits CHECK (
  (budget_soft_usd IS NULL OR budget_soft_usd >= 0)
  AND (budget_hard_usd IS NULL OR budget_hard_usd >= 0)
  AND (budget_soft_usd IS NULL OR budget_hard_usd IS NULL OR budget_soft_usd <= budget_hard_usd)
  AND (runs_per_minute IS NULL OR runs_per_minute >= 1)
  AND (concurrent_runs IS NULL OR concurrent_runs >= 1)
  AND (scope = 'serve' OR (budget_soft_usd IS NULL AND budget_hard_usd IS NULL AND runs_per_minute IS NULL AND concurrent_runs IS NULL)));

CREATE TABLE serve_key_alerts (
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  key_id text NOT NULL REFERENCES project_keys(id) ON DELETE CASCADE,
  period date NOT NULL,
  threshold text NOT NULL CHECK (threshold IN ('soft', 'hard')),
  limit_usd numeric NOT NULL,
  spent_usd numeric NOT NULL,
  crossed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (key_id, period, threshold));

ALTER TABLE webhook_deliveries ADD COLUMN serve_key_id text;
