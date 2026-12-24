-- Bring a full-seed bench database migrated with the earlier 0010 up to the current 0010 (the sweep columns and the
-- write-marking triggers), so bench/ingest.ts measures the triggers on the full seed (stage 9.2, trigger-cost check).
ALTER TABLE project_purge ADD COLUMN sweep smallint NOT NULL DEFAULT 1,
  ADD COLUMN sweep_deleted bigint NOT NULL DEFAULT 0, ADD COLUMN sweep_dirty boolean NOT NULL DEFAULT false;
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
