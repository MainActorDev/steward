-- DRAFT 0009 r4: as r3 plus (review diff check W17, W18): the partial index spans_runs_prod (the default "eval runs
-- hidden" runs list stays an index walk; built inside the migration transaction, no CONCURRENTLY, p17) and a column
-- DEFAULT on eval_suites.gate_etag (the ETag of a null gate), so an insert that names no ETag never fails NOT NULL.
-- Its exact inverse is `draft-0009-r4.down.sql`.
-- DRAFT 0009 r3: eval suites, runs, results, purge queue, `evals` key scope (phase-8 plan §7, D3–D10, D14, D16, D19,
-- D25–D30). Probe draft, not the shipped file. Its exact inverse is `draft-0009-r3.down.sql` (D21, review W2).
-- r3 changes from r2:
--   W6: the case tables are LOOSE (no FK at all). Deleting a project or a suite queues the deleted runs' ids in
--       eval_purge_runs in the same transaction; the jobs leader purges their case rows in small batches afterwards
--       (GitLab's loose-foreign-key cleanup). A safety-net FK would make the project delete cascade synchronously.
--   W1: baseline index includes git_ref and verdict; gate.baseline.ref (validated in the route).
--   W5: trace_project on eval_runs (the project holding the cases' traces, D28).
--   W8: project_keys.scope gains 'evals' (posts eval runs only).
--   D25/W10: gate_etag on eval_suites (sha of the canonical gate text, `null` included).
--
-- Pitfall rules applied: no CHECK or NOT NULL on a column whose value comes from request text is reachable (the route
-- checks size and shape first; CHECKs below are on identifiers and server-made values); eval_runs / eval_results rows
-- are immutable (trigger), a no-op UPDATE (the idempotent upsert's DO UPDATE) is allowed.

ALTER TABLE project_keys DROP CONSTRAINT project_keys_scope_check;
ALTER TABLE project_keys ADD CONSTRAINT project_keys_scope_check CHECK (scope IN ('ingest', 'evals'));

CREATE TABLE eval_suites (
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  suite text NOT NULL CHECK (suite ~ '^[a-z0-9][a-z0-9._-]{0,127}$'),
  gate jsonb,
  -- r4 (W18): default = md5('null'), the ETag of a suite with no gate; the route still sets it on every gate write
  gate_etag text NOT NULL DEFAULT '37a6259cc0c1dae299a7866489dff0bd' CHECK (gate_etag ~ '^[0-9a-f]{32}$'),
  gate_updated_at timestamptz,
  gate_updated_by_label text,
  last_run_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, suite)
);

CREATE TABLE eval_runs (
  project_id text NOT NULL,
  suite text NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  run_key text NOT NULL,
  -- sha256 of the raw request body bytes as received (W11), never a re-serialisation
  body_sha256 text NOT NULL CHECK (body_sha256 ~ '^[0-9a-f]{64}$'),
  git_sha text,
  git_ref text,
  agent_id text,
  agent_version text,
  agent_alias text,
  trace_project text,
  started_at timestamptz,
  ended_at timestamptz,
  received_at timestamptz NOT NULL DEFAULT now(),
  cases integer NOT NULL CHECK (cases >= 0),
  passed integer NOT NULL CHECK (passed >= 0),
  score_means jsonb NOT NULL DEFAULT '{}',
  verdict text NOT NULL CHECK (verdict IN ('pass', 'fail', 'none')),
  verdict_detail jsonb NOT NULL,
  baseline_run_id uuid,
  PRIMARY KEY (project_id, id),
  UNIQUE (project_id, run_key),
  FOREIGN KEY (project_id, suite) REFERENCES eval_suites ON DELETE CASCADE
);
CREATE INDEX eval_runs_suite_time ON eval_runs (project_id, suite, received_at DESC, id DESC);
-- W1: the baseline = newest passing run on (agent, version, ref)
CREATE INDEX eval_runs_baseline ON eval_runs (project_id, suite, agent_id, agent_version, git_ref, received_at DESC) WHERE verdict = 'pass';
-- version comparison (D11, p2 Q2) without the partial predicate
CREATE INDEX eval_runs_versions ON eval_runs (project_id, suite, agent_id, agent_version);

CREATE TABLE eval_results (
  project_id text NOT NULL,
  run_id uuid NOT NULL,
  case_id text NOT NULL,
  pass boolean NOT NULL,
  scores jsonb NOT NULL DEFAULT '{}',
  trace_id text,
  run_span_id text,
  received_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, run_id, case_id)
);
CREATE INDEX eval_results_received ON eval_results (project_id, received_at);

CREATE TABLE eval_case_details (
  project_id text NOT NULL,
  run_id uuid NOT NULL,
  case_id text NOT NULL,
  metric text,
  detail text,
  received_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, run_id, case_id)
);
CREATE INDEX eval_case_details_received ON eval_case_details (project_id, received_at);

-- W6: runs whose case rows are still to purge (project or suite deleted). No FK: it outlives the project row.
CREATE TABLE eval_purge_runs (
  project_id text NOT NULL,
  run_id uuid NOT NULL,
  cases integer NOT NULL,
  queued_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, run_id)
);
CREATE INDEX eval_purge_runs_queue ON eval_purge_runs (queued_at, project_id, run_id);

-- r4 (W17, D24): production runs only; the runs list's default filter repeats this predicate text exactly
CREATE INDEX spans_runs_prod ON spans (project_id, started_at DESC, span_id)
  WHERE kind = 'run' AND (session_id IS NULL OR session_id NOT LIKE 'eval:%');

CREATE FUNCTION eval_rows_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% rows are immutable', TG_TABLE_NAME USING ERRCODE = 'P0001';
END $$;
CREATE TRIGGER eval_runs_no_update BEFORE UPDATE ON eval_runs
  FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.*) EXECUTE FUNCTION eval_rows_immutable();
CREATE TRIGGER eval_results_no_update BEFORE UPDATE ON eval_results
  FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.*) EXECUTE FUNCTION eval_rows_immutable();
