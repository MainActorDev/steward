-- 0008: agent versions and aliases (phase-7 plan §7, D3–D8, D15, D20). Kept forever; removed only with the project
-- (ON DELETE CASCADE from projects through agents). Expand-only: four new tables, one trigger function, one index.
--
-- D20: no CHECK or NOT NULL on a content column of agent_versions can be reached from a request. A CHECK failure logs
-- "DETAIL: Failing row contains (…)", which quotes the config and the note into the PostgreSQL log, so size and shape
-- are checked in the route before SQL. The CHECKs kept (version >= 1, config_sha256 hex) are on values the server
-- makes. D3: rows are immutable (trigger below; no UPDATE statement in the code). No FK on created_by_user_id: an
-- ON DELETE SET NULL FK would UPDATE the row and make deleting a user fail on this table (p1).

-- the per-agent version counter (D4) and the parent of everything below
CREATE TABLE agents (
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  agent_id text NOT NULL CHECK (agent_id ~ '^[a-z0-9][a-z0-9._-]{0,127}$'),
  next_version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, agent_id)
);

CREATE TABLE agent_versions (
  project_id text NOT NULL,
  agent_id text NOT NULL,
  version integer NOT NULL CHECK (version >= 1),
  config jsonb NOT NULL,
  -- sha256 of the canonical config text computed before the insert (D18); never recomputed from the stored jsonb
  config_sha256 text NOT NULL CHECK (config_sha256 ~ '^[0-9a-f]{64}$'),
  config_bytes integer NOT NULL,
  note text,
  created_by_user_id uuid NULL,
  created_by_label text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, agent_id, version),
  FOREIGN KEY (project_id, agent_id) REFERENCES agents ON DELETE CASCADE
);

-- D3: a guard against code bugs (the Console's role cannot skip it with session_replication_role); a database owner
-- can still DISABLE TRIGGER, so this is not a tamper-evident log. Deletes stay allowed (the project cascade).
CREATE FUNCTION agent_versions_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'agent_versions rows are immutable' USING ERRCODE = 'P0001';
END $$;
CREATE TRIGGER agent_versions_no_update BEFORE UPDATE ON agent_versions
  FOR EACH ROW EXECUTE FUNCTION agent_versions_immutable();

CREATE TABLE agent_aliases (
  project_id text NOT NULL,
  agent_id text NOT NULL,
  alias text NOT NULL CHECK (alias ~ '^[a-z][a-z0-9-]{0,31}$'),
  version integer NOT NULL,
  -- D8: the strong ETag of the alias's representation, set by every move in the same statement, so the 304 path is
  -- one primary-key lookup on this table
  etag text NOT NULL CHECK (etag ~ '^[0-9a-f]{32}$'),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by_label text NOT NULL,
  PRIMARY KEY (project_id, agent_id, alias),
  FOREIGN KEY (project_id, agent_id) REFERENCES agents ON DELETE CASCADE,
  FOREIGN KEY (project_id, agent_id, version) REFERENCES agent_versions
);

-- D7: alias history, append-only, kept with the agent
CREATE TABLE agent_alias_moves (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id text NOT NULL,
  agent_id text NOT NULL,
  alias text NOT NULL,
  from_version integer NULL,
  to_version integer NOT NULL,
  by_label text NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (project_id, agent_id) REFERENCES agents ON DELETE CASCADE
);
CREATE INDEX agent_alias_moves_by_alias ON agent_alias_moves (project_id, agent_id, alias, at DESC, id DESC);
