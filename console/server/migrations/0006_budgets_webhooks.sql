-- 0006: budgets and alerts (phase-5 plan §7, stage 5.2). Expand-only: new nullable columns, new tables, new indexes.

-- project limits (USD, UTC calendar month by received_at; D4); NULL = unset
ALTER TABLE projects ADD COLUMN budget_soft_usd numeric CHECK (budget_soft_usd IS NULL OR budget_soft_usd > 0);
ALTER TABLE projects ADD COLUMN budget_hard_usd numeric CHECK (budget_hard_usd IS NULL OR budget_hard_usd > 0);
ALTER TABLE projects ADD CONSTRAINT projects_budget_order
  CHECK (budget_soft_usd IS NULL OR budget_hard_usd IS NULL OR budget_soft_usd <= budget_hard_usd);

-- one alert per threshold per period (§8: ON CONFLICT DO NOTHING picks one winner); kept forever (small)
CREATE TABLE budget_alerts (
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  period date NOT NULL,
  threshold text NOT NULL CHECK (threshold IN ('soft', 'hard')),
  limit_usd numeric NOT NULL,
  spent_usd numeric NOT NULL,
  crossed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, period, threshold));

-- one webhook per project; the URL and the signing secret are AES-256-GCM boxes (D7, D11); the host is shown
CREATE TABLE project_webhooks (
  project_id text PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  url_box text NOT NULL,
  url_host text NOT NULL,
  secret_box text NOT NULL,
  key_id text NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  disabled_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now());

-- one row per message (R5): attempt and next_attempt_at move in place; body stored once, re-signed per attempt
CREATE TABLE webhook_deliveries (
  id uuid PRIMARY KEY,
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  alert_period date,
  threshold text,
  attempt integer NOT NULL DEFAULT 0,
  status text NOT NULL CHECK (status IN ('pending', 'sending', 'delivered', 'failed', 'refused')),
  lease_until timestamptz,
  http_status integer,
  error_class text,
  next_attempt_at timestamptz,
  body jsonb NOT NULL,
  url_host text,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz);
CREATE INDEX webhook_deliveries_due ON webhook_deliveries (status, next_attempt_at);
CREATE INDEX webhook_deliveries_project ON webhook_deliveries (project_id, created_at DESC);

-- the running server's current secret key id (D8, N5): one row, written at start; never the key itself
CREATE TABLE console_settings (
  singleton boolean PRIMARY KEY CHECK (singleton),
  current_key_id text,
  key_id_set_at timestamptz);

-- the budget query's covering index (D17); usage_received stays (retention, charts)
CREATE INDEX usage_received_cost ON usage (project_id, received_at) INCLUDE (cost_usd, priced);

-- key health "last budget check" (R13 extra), written at most once per minute per key
ALTER TABLE project_keys ADD COLUMN last_budget_check_at timestamptz;
