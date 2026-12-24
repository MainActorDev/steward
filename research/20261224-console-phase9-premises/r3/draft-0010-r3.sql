-- draft 0010_reach.sql (r3). r2 shape + OQ6 (b) `usage.budgeted`, D19 background project purge, two counters.
-- No CHECK on text that comes from a request (phase-8 D18).
CREATE TABLE model_prices (
  model text PRIMARY KEY,
  input_per_mtok numeric NOT NULL, output_per_mtok numeric NOT NULL,
  cache_read_per_mtok numeric, cache_write_per_mtok numeric,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES users(id) ON DELETE SET NULL, updated_by_label text NOT NULL);
CREATE TABLE otlp_daily (
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE, day date NOT NULL,
  spans bigint NOT NULL DEFAULT 0, rejected bigint NOT NULL DEFAULT 0, content_dropped bigint NOT NULL DEFAULT 0,
  cost_fallbacks bigint NOT NULL DEFAULT 0, attrs_too_deep bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (project_id, day));
ALTER TABLE project_keys DROP CONSTRAINT project_keys_scope_check;
ALTER TABLE project_keys ADD CONSTRAINT project_keys_scope_check CHECK (scope IN ('ingest', 'evals', 'serve'));
-- OQ6 (b): false = spend the Console cannot stop (OTLP from non-Steward scopes); a catalog-only change on PG >= 11
ALTER TABLE usage ADD COLUMN budgeted boolean NOT NULL DEFAULT true;
-- D19: large project deletes are purged in the background by the jobs leader
ALTER TABLE projects ADD COLUMN deleting_at timestamptz;
CREATE TABLE project_purge (
  project_id text PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  queued_at timestamptz NOT NULL DEFAULT now(), last_error text);
