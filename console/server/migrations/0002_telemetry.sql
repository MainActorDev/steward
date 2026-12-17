-- Stage 1.4 (plan §5.10): spans, usage, unknown events and rejected items. Keyed (project_id, span_id) (Q4);
-- kind and status carry no CHECK (E31). E34: unknown_events and ingest_rejections are keyed by the item's SHA-256.
CREATE TABLE spans (
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE, span_id text NOT NULL,
  trace_id text NOT NULL, parent_span_id text, run_id text NOT NULL, session_id text,
  agent_id text, agent_version text, kind text NOT NULL, name text NOT NULL, status text NOT NULL,
  error_code text, started_at timestamptz NOT NULL, ended_at timestamptz,
  received_at timestamptz NOT NULL DEFAULT now(), attrs jsonb NOT NULL DEFAULT '{}',
  PRIMARY KEY (project_id, span_id));
CREATE INDEX spans_runs ON spans (project_id, started_at DESC, span_id) WHERE kind = 'run';  -- runs list + cursor
CREATE INDEX spans_trace ON spans (project_id, trace_id);
CREATE INDEX spans_session ON spans (project_id, session_id);
CREATE INDEX spans_received ON spans (project_id, received_at);                         -- retention
CREATE TABLE usage (
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE, span_id text NOT NULL,
  trace_id text NOT NULL, run_id text NOT NULL, session_id text, agent_id text, agent_version text,
  provider text, model_id text, model text NOT NULL,
  input_tokens bigint NOT NULL, cache_read_tokens bigint NOT NULL, cache_write_tokens bigint NOT NULL,
  output_tokens bigint NOT NULL, cost_usd numeric, priced boolean NOT NULL,
  ts timestamptz NOT NULL, received_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, span_id), CHECK (priced = (cost_usd IS NOT NULL)));
CREATE INDEX usage_received ON usage (project_id, received_at);                          -- budgets, charts, retention
CREATE INDEX usage_run ON usage (project_id, run_id);                                    -- per-run cost
CREATE TABLE unknown_events (
  id bigserial PRIMARY KEY, project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  item_sha256 bytea NOT NULL,                                                            -- E34: a resend stores nothing new
  key_id text NOT NULL, type text, v integer, raw jsonb NOT NULL, received_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, item_sha256));
CREATE INDEX unknown_events_received ON unknown_events (received_at);
CREATE TABLE ingest_rejections (                                                         -- E34: the per-key rejected count
  key_id text NOT NULL REFERENCES project_keys(id) ON DELETE CASCADE, item_sha256 bytea NOT NULL,
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  code text NOT NULL CHECK (code IN ('PROJECT_MISMATCH', 'INVALID_EVENT', 'TOO_LARGE')),
  first_seen_at timestamptz NOT NULL DEFAULT now(), last_seen_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (key_id, item_sha256));
CREATE INDEX ingest_rejections_seen ON ingest_rejections (last_seen_at);
