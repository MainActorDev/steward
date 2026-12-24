-- draft 0010_reach.sql (r2 shape, chunk 2). Phase 9: OTLP receiver daily counter, the Console price table, the `serve`
-- key scope. No column on spans/usage (p10: the OTLP origin rides in spans.attrs.source, which a later native upsert
-- replaces, so the released writer needs no change). No CHECK on text that comes from a request (phase-8 D18).
CREATE TABLE model_prices (
  model text PRIMARY KEY,                       -- the served model name, or '<provider>/<model>'; validated in the route
  input_per_mtok numeric NOT NULL, output_per_mtok numeric NOT NULL,
  cache_read_per_mtok numeric, cache_write_per_mtok numeric,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES users(id) ON DELETE SET NULL, updated_by_label text NOT NULL);
CREATE TABLE otlp_daily (
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE, day date NOT NULL,
  spans bigint NOT NULL DEFAULT 0, rejected bigint NOT NULL DEFAULT 0, content_dropped bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (project_id, day));
ALTER TABLE project_keys DROP CONSTRAINT project_keys_scope_check;
ALTER TABLE project_keys ADD CONSTRAINT project_keys_scope_check CHECK (scope IN ('ingest', 'evals', 'serve'));
