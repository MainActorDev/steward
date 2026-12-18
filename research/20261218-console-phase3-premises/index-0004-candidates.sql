-- candidate indexes for the phase-3 reads (probe only; the plan's migration 0004 takes the ones the numbers justify)
CREATE INDEX usage_ts ON usage (project_id, ts);
CREATE INDEX usage_session ON usage (project_id, session_id);
ANALYZE usage;
