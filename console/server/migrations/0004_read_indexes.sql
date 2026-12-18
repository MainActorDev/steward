-- Stage 3.1 (phase-3 plan §9.4): reads by app time and by session over usage, which is kept forever.
CREATE INDEX usage_ts ON usage (project_id, ts);              -- usage page: range by app time (UTC days)
CREATE INDEX usage_session ON usage (project_id, session_id); -- sessions page: totals of a page of sessions
