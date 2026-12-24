-- r3-q9: draft 0010 r3 up -> (a project queued for purge, a serve key, a budgeted=false usage row) -> down -> up,
-- on 0001-0009 as the table owner p9_owner. Run after reverting the r2 draft.
\set ON_ERROR_STOP 1
\i draft-0010-r3.sql
SELECT 'up ok' AS step, pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'project_keys_scope_check';
INSERT INTO projects (id, name, deleting_at) VALUES ('p9purge', 'p9 purge', now());
INSERT INTO project_purge (project_id) VALUES ('p9purge');
INSERT INTO spans (project_id, span_id, trace_id, run_id, kind, name, status, started_at, ended_at) VALUES ('p9purge', 'aaaaaaaaaaaaaaaa', 'a', 'aaaaaaaaaaaaaaaa', 'run', 'x', 'ok', now(), now());
INSERT INTO usage (project_id, span_id, trace_id, run_id, model, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, priced, ts, budgeted)
  VALUES ('p9purge', 'aaaaaaaaaaaaaaaa', 'a', 'aaaaaaaaaaaaaaaa', 'm', 1, 0, 0, 1, 0.001, true, now(), false);
INSERT INTO project_keys (id, project_id, secret_sha256, label, scope, created_by_label) VALUES ('00000000000000ff', 'p9purge', '\x00', 'p9', 'serve', 'p9');
\i draft-0010-r3.down.sql
SELECT 'down ok' AS step, pg_get_constraintdef(oid), (SELECT count(*) FROM projects WHERE id = 'p9purge') AS purge_project_left,
       (SELECT count(*) FROM information_schema.columns WHERE table_name IN ('usage', 'projects') AND column_name IN ('budgeted', 'deleting_at')) AS r3_columns_left
  FROM pg_constraint WHERE conname = 'project_keys_scope_check';
\i draft-0010-r3.sql
SELECT 'up again ok' AS step;
