/** Rows in every table of migrations 0001–0003 (A5: "all tables populated"), `n` spans per project, and a writer that
 *  keeps inserting spans while a dump runs. */

import type { Pool } from 'pg';

export async function seedAll(pool: Pool, n = 2_000): Promise<void> {
  await pool.query(`
    INSERT INTO users (email, name, role, password_hash) VALUES ('admin@example.com', 'Admin', 'admin', 'x'), ('m@example.com', 'M', 'member', NULL);
    INSERT INTO sessions (id, user_id, expires_at) SELECT decode(md5(g::text), 'hex'), (SELECT id FROM users LIMIT 1), now() + interval '7 days' FROM generate_series(1, 3) g;
    INSERT INTO invites (token_sha256, user_id, created_by_label, expires_at) SELECT decode(md5('i' || g), 'hex'), (SELECT id FROM users WHERE role = 'member'), 'a', now() + interval '1 day' FROM generate_series(1, 2) g;
    INSERT INTO reset_tokens (token_sha256, user_id, created_by_label, expires_at) VALUES (decode(md5('r'), 'hex'), (SELECT id FROM users LIMIT 1), 'cli', now() + interval '1 hour');
    INSERT INTO setup_tokens (token_sha256, used_at) VALUES (decode(md5('s'), 'hex'), now());
    INSERT INTO audit_log (actor_label, action) SELECT 'Admin <admin@example.com>', 'project_created' FROM generate_series(1, 5);
    INSERT INTO login_events (outcome, email_typed, ip) SELECT 'login', 'admin@example.com', '10.0.0.1' FROM generate_series(1, 7);
    INSERT INTO projects (id, name) VALUES ('pa', 'A'), ('pb', 'B');
    INSERT INTO project_keys (id, project_id, secret_sha256, label, scope, created_by_label) VALUES ('00000000000000a1', 'pa', '\\x00', 'k', 'ingest', 'a'), ('00000000000000b1', 'pb', '\\x00', 'k', 'ingest', 'a');
    INSERT INTO unknown_events (project_id, item_sha256, key_id, type, v, raw) SELECT 'pa', decode(md5('u' || g), 'hex'), '00000000000000a1', 'content', 1, '{}' FROM generate_series(1, 4) g;
    INSERT INTO ingest_rejections (key_id, item_sha256, project_id, code) SELECT '00000000000000a1', decode(md5('x' || g), 'hex'), 'pa', 'INVALID_EVENT' FROM generate_series(1, 6) g;
    INSERT INTO job_runs (job, started_at, result) VALUES ('retention', now() - interval '1 hour', 'ok');`);
  for (const p of ['pa', 'pb']) {
    await pool.query(`INSERT INTO spans (project_id, span_id, trace_id, run_id, kind, name, status, started_at)
      SELECT $1, lpad(to_hex(g), 16, '0'), lpad(to_hex(g), 32, '0'), lpad(to_hex(g), 16, '0'), 'run', 'agent.run', 'ok', now() FROM generate_series(1, $2::int) g`, [p, n]);
    await pool.query(`INSERT INTO usage (project_id, span_id, trace_id, run_id, model, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, priced, ts)
      SELECT $1, lpad(to_hex(g), 16, '0'), lpad(to_hex(g), 32, '0'), lpad(to_hex(g), 16, '0'), 'm', 10, 0, 0, 5, 0.001, true, now() FROM generate_series(1, $2::int / 2) g`, [p, n]);
  }
}

/** inserts 200 spans at a time into project `pa` until stopped; resolves with how many it wrote */
export function startWriter(pool: Pool): { stop(): Promise<number> } {
  let on = true;
  let written = 0;
  let next = 10_000_000;
  const loop = (async () => {
    while (on) {
      const from = next; next += 200;
      await pool.query(`INSERT INTO spans (project_id, span_id, trace_id, run_id, kind, name, status, started_at)
        SELECT 'pa', lpad(to_hex(g), 16, '0'), lpad(to_hex(g), 32, '0'), lpad(to_hex(g), 16, '0'), 'run', 'w', 'ok', now() FROM generate_series($1::int, $1::int + 199) g`, [from]);
      written += 200;
    }
  })();
  return { stop: async () => { on = false; await loop; return written; } };
}
