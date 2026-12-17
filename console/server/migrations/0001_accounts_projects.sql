-- Stage 1.3 (plan §5.9): accounts, sessions, one-time tokens, the audit log, sign-in events, projects and keys.
CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL CHECK (length(email) BETWEEN 3 AND 320),
  email_key text GENERATED ALWAYS AS (lower(email)) STORED UNIQUE,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  role text NOT NULL CHECK (role IN ('admin', 'member')),
  password_hash text,                          -- Argon2id PHC; NULL until an invite or reset sets it
  disabled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE sessions (
  id bytea PRIMARY KEY,                        -- sha256(cookie value)
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL);
CREATE INDEX sessions_user ON sessions (user_id);
CREATE INDEX sessions_expires ON sessions (expires_at);
CREATE TABLE invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), token_sha256 bytea NOT NULL UNIQUE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE, created_by_label text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL, used_at timestamptz);
CREATE TABLE reset_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), token_sha256 bytea NOT NULL UNIQUE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE, created_by_label text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL, used_at timestamptz);
CREATE TABLE setup_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), token_sha256 bytea NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(), used_at timestamptz);
CREATE TABLE audit_log (
  id bigserial PRIMARY KEY, at timestamptz NOT NULL DEFAULT now(),
  actor_user_id uuid REFERENCES users(id) ON DELETE SET NULL, actor_label text NOT NULL,
  action text NOT NULL, target_type text, target_id text, detail jsonb NOT NULL DEFAULT '{}',
  request_id text);
CREATE INDEX audit_log_at ON audit_log (at DESC, id DESC);
CREATE TABLE login_events (                    -- E28: 90-day retention, not forever
  id bigserial PRIMARY KEY, at timestamptz NOT NULL DEFAULT now(),
  outcome text NOT NULL CHECK (outcome IN ('login', 'login_failed', 'logout')),
  user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  email_typed text CHECK (length(email_typed) <= 320), ip inet, request_id text);
CREATE INDEX login_events_at ON login_events (at);
CREATE TABLE projects (
  id text PRIMARY KEY CHECK (id ~ '^[a-z0-9][a-z0-9_-]{0,63}$'),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  retention_spans_days integer NOT NULL DEFAULT 365 CHECK (retention_spans_days BETWEEN 1 AND 36500),
  retention_usage_days integer CHECK (retention_usage_days BETWEEN 1 AND 36500),   -- NULL = forever (C8)
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE project_keys (
  id text PRIMARY KEY CHECK (id ~ '^[0-9a-f]{16}$'),
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  secret_sha256 bytea NOT NULL, label text NOT NULL CHECK (length(label) BETWEEN 1 AND 200),
  scope text NOT NULL CHECK (scope IN ('ingest')),           -- 'serve' added in phase 9
  created_by uuid REFERENCES users(id) ON DELETE SET NULL, created_by_label text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), last_used_at timestamptz, revoked_at timestamptz,
  exporter_stats jsonb NOT NULL DEFAULT '{}',
  rejected_total bigint NOT NULL DEFAULT 0,          -- E34: raised only by newly inserted ingest_rejections rows
  skew_ms integer, skew_seen_at timestamptz);
CREATE INDEX project_keys_project ON project_keys (project_id);
