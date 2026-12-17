-- Stage 1.5 (plan §5.11): one row per job run (backup, restore check, retention), written by the job runner on the
-- instance holding the jobs lock. Kept 90 days (retention).
CREATE TABLE job_runs (
  job text NOT NULL, started_at timestamptz NOT NULL, ended_at timestamptz,
  result text NOT NULL CHECK (result IN ('running', 'ok', 'failed', 'skipped')),
  duration_ms integer, details jsonb NOT NULL DEFAULT '{}',
  PRIMARY KEY (job, started_at));
