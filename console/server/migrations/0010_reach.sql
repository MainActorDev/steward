-- 0010 reach (phase-9 plan §7 with the r3 additions and the r4 counters; shipped from research draft r3 + r4). Its exact
-- inverse is `0010_reach.down.sql`, run only by `steward-console migrate --down-to 0009` (phase-8 D21).
--
-- * model_prices: the install-wide price table OTLP model spans are priced from at ingest (D7, OQ3); never
--   backfilled. Numbers are validated by the route (finite, 0..1,000,000 per MTok), so no CHECK here (D16).
-- * otlp_daily: one row per project per UTC day; the batch transaction counts admitted spans and each refusal class,
--   under the project's `otlp:` advisory lock (D11 two caps + the per-project floor, r4 R1). Kept 400 days (jobs).
-- * project_keys.scope gains 'serve' (9.3 starts using it; one migration for the phase).
-- * usage.budgeted (OQ6 c): false = spend the Console cannot stop (OTLP spans from non-Steward scopes). Soft alerts
--   count all spend, the hard stop only budgeted spend. A catalog-only change on PostgreSQL >= 11 (r3-q7). The month-to-
--   date spend read (every ack, `GET /v1/budget`, `POST /v1/serve/authorize`) sums `cost_usd` FILTER (WHERE budgeted),
--   so 0006's covering index `usage_received_cost` is rebuilt with `budgeted` in its INCLUDE list; without it the read
--   leaves the index-only scan (9.3 bench: 21 ms against 8 ms for 93,000 rows this month in one project). The rebuild
--   reads all of `usage` once at migration, under a lock that blocks writes to `usage` meanwhile.
-- * projects.deleting_at + project_purge (D19): a project with more than 200,000 telemetry rows is deleted in the
--   background by the jobs leader; every reader hides a project whose deleting_at is set. The purge sweeps spans,
--   usage and content in ranges of 1,024 heap blocks (a TID Range Scan; the block cursor `cursor_table` /
--   `cursor_block` is saved with each batch, so a restart resumes). Sweeps repeat until one deletes 0 rows and saw no
--   write to the project (`sweep_dirty`, set by the statement-level triggers below), at most 5 per job run (then
--   `EPURGE_NOT_CLEAN` and a retry on the next run). A purge of more than 2,000,000 rows (`purged_rows`) then waits
--   for a vacuum of the three tables that finished after the clean sweep started (`sweep_started_at`,
--   `vacuum_wait_since`), so the project row's cascade plans on fresh statistics; after an hour it runs
--   `VACUUM (ANALYZE)` itself, and if its role may not vacuum them it stores `EPURGE_VACUUM_DENIED`. Then the small
--   tables, then the project row, and the id is free.
--
-- No change to existing spans / usage / content rows: OTLP rows are ordinary rows (the OTLP mark is
-- `spans.attrs.source`), so no rewrite. Additions on those tables: the partial index `spans_otlp_waiting` (it holds
-- only rows waiting for an OTLP root, none before 0.7.0, but building it reads all of `spans` once at migration, under
-- a lock that blocks writes to `spans` meanwhile) and the purge's write-marking triggers.

CREATE TABLE model_prices (
  model text PRIMARY KEY,
  input_per_mtok numeric NOT NULL,
  output_per_mtok numeric NOT NULL,
  cache_read_per_mtok numeric,
  cache_write_per_mtok numeric,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES users(id) ON DELETE SET NULL,
  updated_by_label text NOT NULL,
  -- 9.4 (S5 "Updated by" reads "Import ({name})"): how the row was last written — the price form or a LiteLLM import
  updated_via text NOT NULL DEFAULT 'manual' CHECK (updated_via IN ('manual', 'import'))
);

CREATE TABLE otlp_daily (
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  day date NOT NULL,
  -- spans admitted (stored or duplicates of stored ones)
  spans bigint NOT NULL DEFAULT 0,
  -- spans refused one by one (D5, D10), by class: invalid (ids, times, text, past 10,000 spans in one request) and a
  -- resource naming another project (PROJECT_MISMATCH); S1 shows the two apart
  rejected_invalid bigint NOT NULL DEFAULT 0,
  rejected_mismatch bigint NOT NULL DEFAULT 0,
  -- spans refused by this project's own daily cap / by the install-wide cap (r4 R1)
  rejected_project_cap bigint NOT NULL DEFAULT 0,
  rejected_install_cap bigint NOT NULL DEFAULT 0,
  -- content attributes dropped because the project's content switch is off (D8)
  content_dropped bigint NOT NULL DEFAULT 0,
  -- a Steward-scope cost that failed isCostUsd / the 1,000,000 USD bound, priced from the table instead (D7)
  cost_fallbacks bigint NOT NULL DEFAULT 0,
  -- attributes dropped for nesting deeper than 32 levels (§5.1 D4)
  attrs_too_deep bigint NOT NULL DEFAULT 0,
  -- spans of scope `steward` seen (S1: "use consoleExporter instead", D3)
  steward_scope bigint NOT NULL DEFAULT 0,
  -- free-text strings stored with U+FFFD for U+0000 or an unpaired surrogate (the released D17 poison rule)
  sanitized bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (project_id, day)
);
-- the install-wide cap reads today's rows of every project
CREATE INDEX otlp_daily_day ON otlp_daily (day);

-- D2: OTLP spans whose root has not arrived yet carry run_id 'otlp:' || trace_id; the root sweep and the System count
-- ("spans waiting for a root") find them through this partial index without scanning every span
CREATE INDEX spans_otlp_waiting ON spans (project_id, trace_id) WHERE run_id LIKE 'otlp:%';
-- 9.4: the cost still waiting for a root (S1 per project, S6 per project) sums usage under the same placeholders
CREATE INDEX usage_otlp_waiting ON usage (project_id) INCLUDE (cost_usd) WHERE run_id LIKE 'otlp:%';

ALTER TABLE project_keys DROP CONSTRAINT project_keys_scope_check;
ALTER TABLE project_keys ADD CONSTRAINT project_keys_scope_check CHECK (scope IN ('ingest', 'evals', 'serve'));

ALTER TABLE usage ADD COLUMN budgeted boolean NOT NULL DEFAULT true;
DROP INDEX usage_received_cost;
CREATE INDEX usage_received_cost ON usage (project_id, received_at) INCLUDE (cost_usd, priced, budgeted);
-- 9.4 (X3 "Unpriced models (30 days)"): OTLP calls of non-Steward scopes that got no price, the only rows a table price
-- could have priced (building it reads `usage` once at upgrade, like the other usage indexes here; it then holds no row)
CREATE INDEX usage_unpriced_otlp ON usage (received_at) INCLUDE (model, provider, project_id, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens)
  WHERE cost_usd IS NULL AND NOT budgeted;

ALTER TABLE projects ADD COLUMN deleting_at timestamptz;
CREATE TABLE project_purge (
  project_id text PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  queued_at timestamptz NOT NULL DEFAULT now(),
  last_error text,
  last_error_at timestamptz,
  -- the block cursor (9.2 bench): the purge walks spans, usage, content (index `cursor_table`) in ranges of heap
  -- blocks from `cursor_block`; saved in each batch's transaction, so a restart resumes here
  cursor_table smallint NOT NULL DEFAULT 0,
  cursor_block bigint NOT NULL DEFAULT 0,
  -- sweeps repeat until one deletes 0 rows with no write to the project during it (`sweep_dirty`); at most 5 per job run
  sweep smallint NOT NULL DEFAULT 1,
  sweep_deleted bigint NOT NULL DEFAULT 0,
  sweep_dirty boolean NOT NULL DEFAULT false,
  sweep_started_at timestamptz NOT NULL DEFAULT now(),
  -- rows the sweeps deleted: above 2,000,000 the project row waits for a vacuum of spans, usage and content that
  -- finished after the clean sweep started (the cascade then plans on fresh statistics); since when it waits
  purged_rows bigint NOT NULL DEFAULT 0,
  -- spans + usage + content rows when the delete was queued (the delete route counts them); System shows "about
  -- max(0, queued_rows - purged_rows) rows left"
  queued_rows bigint NOT NULL DEFAULT 0,
  vacuum_wait_since timestamptz
);
-- a write to spans, usage or content of a project being purged marks its sweep dirty: such a row can land behind the
-- block cursor, so that sweep cannot count as clean. How: one AFTER ... FOR EACH STATEMENT trigger per table and
-- operation; it reads the project ids of the changed rows from the statement's transition table (`changed`, DISTINCT
-- project_id) and updates the matching `project_purge` row by primary key — a project not being purged matches no
-- row, so nothing is written. PostgreSQL builds the transition table for EVERY INSERT/UPDATE statement on these tables
-- (purging or not) while the trigger exists. Measured on the released /v1/events writer (bench/ingest.ts, full seed,
-- 200 × 200 events, 4 runs each): ack p99 26.7 ms with the triggers vs 26.9 ms without, 10,229 vs 10,308 events/s;
-- the function itself 600 calls, 7.5 ms in total (0.04 ms per batch); INSERT INTO spans 2.56 vs 2.48 ms per batch.
CREATE FUNCTION project_purge_mark_dirty() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE project_purge q SET sweep_dirty = true WHERE NOT q.sweep_dirty AND q.project_id IN (SELECT DISTINCT n.project_id FROM changed n);
  RETURN NULL;
END $$;
CREATE TRIGGER spans_purge_dirty_ins AFTER INSERT ON spans REFERENCING NEW TABLE AS changed FOR EACH STATEMENT EXECUTE FUNCTION project_purge_mark_dirty();
CREATE TRIGGER spans_purge_dirty_upd AFTER UPDATE ON spans REFERENCING NEW TABLE AS changed FOR EACH STATEMENT EXECUTE FUNCTION project_purge_mark_dirty();
CREATE TRIGGER usage_purge_dirty_ins AFTER INSERT ON usage REFERENCING NEW TABLE AS changed FOR EACH STATEMENT EXECUTE FUNCTION project_purge_mark_dirty();
CREATE TRIGGER usage_purge_dirty_upd AFTER UPDATE ON usage REFERENCING NEW TABLE AS changed FOR EACH STATEMENT EXECUTE FUNCTION project_purge_mark_dirty();
CREATE TRIGGER content_purge_dirty_ins AFTER INSERT ON content REFERENCING NEW TABLE AS changed FOR EACH STATEMENT EXECUTE FUNCTION project_purge_mark_dirty();
CREATE TRIGGER content_purge_dirty_upd AFTER UPDATE ON content REFERENCING NEW TABLE AS changed FOR EACH STATEMENT EXECUTE FUNCTION project_purge_mark_dirty();
