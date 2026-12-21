-- Stage 4.2 (phase-4 plan K14, K15, D7, D14, OD1): run content, the projects' content settings and redaction rules,
-- content tombstones (deletes stay final), the expanded rejection codes and the redaction blame counters. Expand only.
ALTER TABLE projects
  ADD COLUMN content_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN retention_content_days integer NOT NULL DEFAULT 30 CHECK (retention_content_days BETWEEN 1 AND 36500),
  ADD COLUMN redaction_rules jsonb NOT NULL DEFAULT '[]',
  ADD COLUMN redaction_failed_at timestamptz,
  ADD COLUMN redaction_failed_rule text,
  ADD COLUMN redaction_rules_saved_at timestamptz;   -- K23: the System banner counts refusals after the last save
-- D7: content is never kept longer than its spans; existing projects get min(30, span days) BEFORE the CHECK
UPDATE projects SET retention_content_days = LEAST(30, retention_spans_days);
ALTER TABLE projects ADD CONSTRAINT projects_content_within_spans CHECK (retention_content_days <= retention_spans_days);

CREATE TABLE content (
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  span_id text NOT NULL, kind text NOT NULL, seq integer NOT NULL,
  trace_id text NOT NULL, run_id text NOT NULL, session_id text,
  role text, text text NOT NULL, tool_calls jsonb, tool_call_id text, error boolean NOT NULL DEFAULT false,
  bytes integer NOT NULL, stored_bytes integer NOT NULL, truncated boolean NOT NULL,
  redactions_sdk integer NOT NULL, redactions_console integer NOT NULL,
  prefix jsonb,                                       -- model.input.prefix: { count, spanId, runId }
  ts timestamptz NOT NULL, received_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, span_id, kind, seq));     -- no FK to spans: content may arrive before its span
CREATE INDEX content_run ON content (project_id, run_id);
CREATE INDEX content_session ON content (project_id, session_id);
CREATE INDEX content_received ON content (project_id, received_at);   -- retention

-- D14: a deleted run's (and a deleted session's) content is refused afterwards, also for runs that show up later
CREATE TABLE content_tombstones (
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE, run_id text NOT NULL,
  deleted_at timestamptz NOT NULL, actor_label text NOT NULL,
  scope text NOT NULL DEFAULT 'run' CHECK (scope IN ('run', 'session', 'project', 'inherited')),   -- which delete wrote it
  PRIMARY KEY (project_id, run_id));
CREATE TABLE content_session_tombstones (
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE, session_id text NOT NULL,
  deleted_at timestamptz NOT NULL, actor_label text NOT NULL,
  PRIMARY KEY (project_id, session_id));

-- the per-item refusal codes of the content array (plan §8)
ALTER TABLE ingest_rejections DROP CONSTRAINT ingest_rejections_code_check;
ALTER TABLE ingest_rejections ADD CONSTRAINT ingest_rejections_code_check CHECK (code IN (
  'PROJECT_MISMATCH', 'INVALID_EVENT', 'TOO_LARGE',
  'CONTENT_OFF', 'CONTENT_UNSUPPORTED', 'CONTENT_DELETED', 'REDACTION_FAILED', 'REDACTION_BUSY', 'REDACTION_BUDGET'));
CREATE INDEX ingest_rejections_project_code ON ingest_rejections (project_id, code, last_seen_at);   -- K23 24 h counts

-- K12/K23: REDACTION_BUSY refusals counted against the project that caused them (one row per minute), or pool-wide
CREATE TABLE redaction_blame (
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE, minute timestamptz NOT NULL,
  busy_caused integer NOT NULL DEFAULT 0,
  PRIMARY KEY (project_id, minute));
CREATE TABLE redaction_pool_busy (minute timestamptz PRIMARY KEY, busy integer NOT NULL DEFAULT 0);
