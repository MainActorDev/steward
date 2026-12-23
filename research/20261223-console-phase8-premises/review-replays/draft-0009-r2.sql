-- DRAFT 0009 r2: eval suites, runs, results (phase-8 plan §7, D3–D10, D14, D16, D19). Probe draft, not the shipped file.
-- r2 (p7): the case tables hang off projects directly (ON DELETE CASCADE as a safety net), not off eval_runs: the
-- project delete removes them first in ctid batches, then the project row's cascade finds them already gone.
-- Integrity run <-> results is kept by the one-transaction write and the immutability trigger.
-- Expand-only: four new tables, one trigger function, four indexes. Runs kept forever (design §Data model); case
-- rows follow the project's span retention (OQ3 (b)); details follow the approvals rule (D9).
--
-- Pitfall rules applied: no CHECK or NOT NULL on a column whose value comes from request text is reachable (the route
-- checks size and shape first; the CHECKs below are on identifiers and on values the server makes); rows of
-- eval_runs / eval_results are immutable (trigger), but a no-op UPDATE (the idempotent upsert's DO UPDATE) is allowed.

CREATE TABLE eval_suites (
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  suite text NOT NULL CHECK (suite ~ '^[a-z0-9][a-z0-9._-]{0,127}$'),
  -- D5: the gate, set by an admin in the Console (validated in the route; server-made shape, no free text)
  gate jsonb,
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
  -- D3: the client's idempotency key (one per eval run, kept across retries)
  run_key text NOT NULL,
  -- sha256 of the canonical request text, computed in JS before the insert (pitfall: hash at create, never re-serialise)
  body_sha256 text NOT NULL CHECK (body_sha256 ~ '^[0-9a-f]{64}$'),
  git_sha text,
  git_ref text,
  agent_id text,
  agent_version text,
  agent_alias text,
  started_at timestamptz,
  ended_at timestamptz,
  received_at timestamptz NOT NULL DEFAULT now(),
  cases integer NOT NULL CHECK (cases >= 0),
  passed integer NOT NULL CHECK (passed >= 0),
  -- mean per named score, computed by the server from the cases (D2)
  score_means jsonb NOT NULL DEFAULT '{}',
  -- D6: the server's verdict and the inputs it used (gate snapshot, baseline run, reasons); server-made
  verdict text NOT NULL CHECK (verdict IN ('pass', 'fail', 'none')),
  verdict_detail jsonb NOT NULL,
  baseline_run_id uuid,
  PRIMARY KEY (project_id, id),
  UNIQUE (project_id, run_key),
  FOREIGN KEY (project_id, suite) REFERENCES eval_suites ON DELETE CASCADE
);
-- trend reads (D11): a suite's runs newest first
CREATE INDEX eval_runs_suite_time ON eval_runs (project_id, suite, received_at DESC, id DESC);
-- baseline lookup (D6): the newest run of a suite on one agent version
CREATE INDEX eval_runs_baseline ON eval_runs (project_id, suite, agent_id, agent_version, received_at DESC);

CREATE TABLE eval_results (
  project_id text NOT NULL,
  run_id uuid NOT NULL,
  case_id text NOT NULL,
  pass boolean NOT NULL,
  scores jsonb NOT NULL DEFAULT '{}',
  trace_id text,
  -- D12: the run span id the harness chose (spans.span_id of the kind='run' span)
  run_span_id text,
  received_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, run_id, case_id),
  FOREIGN KEY (project_id) REFERENCES projects ON DELETE CASCADE
);
-- OQ3 (b): case rows follow the project's span retention
CREATE INDEX eval_results_received ON eval_results (project_id, received_at);

-- D9: free text (the metric line and the failure detail), redacted by the SDK and the route, deleted by retention
CREATE TABLE eval_case_details (
  project_id text NOT NULL,
  run_id uuid NOT NULL,
  case_id text NOT NULL,
  metric text,
  detail text,
  received_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, run_id, case_id),
  FOREIGN KEY (project_id) REFERENCES projects ON DELETE CASCADE
);
CREATE INDEX eval_case_details_received ON eval_case_details (project_id, received_at);

-- immutability: refuse any UPDATE that changes a row; the idempotent upsert's no-op DO UPDATE passes
CREATE FUNCTION eval_rows_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% rows are immutable', TG_TABLE_NAME USING ERRCODE = 'P0001';
END $$;
CREATE TRIGGER eval_runs_no_update BEFORE UPDATE ON eval_runs
  FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.*) EXECUTE FUNCTION eval_rows_immutable();
CREATE TRIGGER eval_results_no_update BEFORE UPDATE ON eval_results
  FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.*) EXECUTE FUNCTION eval_rows_immutable();
