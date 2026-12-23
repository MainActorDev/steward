-- draft migration 0008_agents.sql, plan r3 §7: no CHECK on content columns of agent_versions (V2: a CHECK failure logs "Failing row contains" with the prompt); size and shape are checked in the route before SQL.
CREATE TABLE agents (
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  agent_id text NOT NULL CHECK (agent_id ~ '^[a-z0-9][a-z0-9._-]{0,127}$'),
  next_version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, agent_id));
CREATE TABLE agent_versions (
  project_id text NOT NULL, agent_id text NOT NULL,
  version integer NOT NULL CHECK (version >= 1),
  config jsonb NOT NULL, config_sha256 text NOT NULL CHECK (config_sha256 ~ '^[0-9a-f]{64}$'),
  config_bytes integer NOT NULL,
  note text,
  created_by_user_id uuid NULL,
  created_by_label text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, agent_id, version),
  FOREIGN KEY (project_id, agent_id) REFERENCES agents ON DELETE CASCADE);
CREATE FUNCTION agent_versions_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'agent_versions rows are immutable' USING ERRCODE = 'P0001'; END $$;
CREATE TRIGGER agent_versions_no_update BEFORE UPDATE ON agent_versions
  FOR EACH ROW EXECUTE FUNCTION agent_versions_immutable();
CREATE TABLE agent_aliases (
  project_id text NOT NULL, agent_id text NOT NULL,
  alias text NOT NULL CHECK (alias ~ '^[a-z][a-z0-9-]{0,31}$'),
  version integer NOT NULL,
  etag text NOT NULL CHECK (etag ~ '^[0-9a-f]{32}$'),
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by_label text NOT NULL,
  PRIMARY KEY (project_id, agent_id, alias),
  FOREIGN KEY (project_id, agent_id) REFERENCES agents ON DELETE CASCADE,
  FOREIGN KEY (project_id, agent_id, version) REFERENCES agent_versions);
CREATE TABLE agent_alias_moves (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id text NOT NULL, agent_id text NOT NULL, alias text NOT NULL,
  from_version integer NULL, to_version integer NOT NULL, by_label text NOT NULL, at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (project_id, agent_id) REFERENCES agents ON DELETE CASCADE);
CREATE INDEX agent_alias_moves_by_alias ON agent_alias_moves (project_id, agent_id, alias, at DESC, id DESC);
