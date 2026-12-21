/** A11 retention (done-when 4): one run removes every class past its age, measured on the Console's clock, and keeps
 *  what must stay: audit_log of any age, usage while retention_usage_days is NULL, a row whose app `ts` is two years
 *  old but `received_at` is today. Deletes go in batches (5,000; a smaller batch here proves the loop). */

import { afterAll, beforeAll, expect, it } from 'vitest';
import type { Pool } from 'pg';
import { createPool } from '../src/db/pool.ts';
import { runRetention } from '../src/jobs/retention.ts';
import { call, makeApp } from './helpers/app.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

const NOW = new Date('2027-06-01T12:00:00Z');
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000);

describeDb('retention', () => {
  let db: TestDb;
  let pool: Pool;
  beforeAll(async () => { db = await createTestDb(); pool = createPool(db.url, { max: 3 }); });
  afterAll(async () => { await pool.end(); await db.drop(); });

  const count = async (sql: string, args: unknown[] = []) => (await pool.query(sql, args)).rows[0].n as number;

  it('one run: every class past its age is gone; what must stay stays', async () => {
    await pool.query(`INSERT INTO projects (id, name, retention_spans_days, retention_usage_days, retention_content_days) VALUES ('short', 'S', 7, 30, 7), ('long', 'L', 365, NULL, 30)`);
    await pool.query(`INSERT INTO project_keys (id, project_id, secret_sha256, label, scope, created_by_label, exporter_stats) VALUES
      ('00000000000000a1', 'short', '\\x00', 'k', 'ingest', 'a', jsonb_build_object('old', jsonb_build_object('dropped', 1, 'at', $1::timestamptz), 'new', jsonb_build_object('dropped', 2, 'at', $2::timestamptz)))`, [daysAgo(31), daysAgo(1)]);
    const span = (p: string, id: number, received: Date, started: Date) => pool.query(
      `INSERT INTO spans (project_id, span_id, trace_id, run_id, kind, name, status, started_at, received_at) VALUES ($1, lpad(to_hex($2::int), 16, '0'), lpad(to_hex($2::int), 32, '0'), lpad(to_hex($2::int), 16, '0'), 'run', 'r', 'ok', $3, $4)`, [p, id, started, received]);
    const usage = (p: string, id: number, received: Date) => pool.query(
      `INSERT INTO usage (project_id, span_id, trace_id, run_id, model, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, priced, ts, received_at) VALUES ($1, lpad(to_hex($2::int), 16, '0'), 'x', 'x', 'm', 1, 0, 0, 1, NULL, false, $3, $3)`, [p, id, received]);
    // spans: short keeps 7 days, long 365 (by received_at, not the app's ts)
    for (let i = 0; i < 12; i++) await span('short', i, daysAgo(8), daysAgo(8)); // 12 old → gone (in 3 batches of 5)
    await span('short', 100, daysAgo(6), daysAgo(6));
    await span('short', 101, NOW, daysAgo(730)); // app ts two years old, received today → stays
    await span('long', 200, daysAgo(300), daysAgo(300));
    await span('long', 201, daysAgo(400), daysAgo(400));
    await usage('short', 1, daysAgo(31)); await usage('short', 2, daysAgo(29));
    await usage('long', 3, daysAgo(3_000)); // retention_usage_days NULL → forever
    await pool.query(`INSERT INTO unknown_events (project_id, item_sha256, key_id, type, raw, received_at) VALUES ('short', '\\x01', 'k', 't', '{}', $1), ('short', '\\x02', 'k', 't', '{}', $2)`, [daysAgo(31), daysAgo(29)]);
    await pool.query(`INSERT INTO ingest_rejections (key_id, item_sha256, project_id, code, first_seen_at, last_seen_at) VALUES ('00000000000000a1', '\\x01', 'short', 'INVALID_EVENT', $1, $1), ('00000000000000a1', '\\x02', 'short', 'INVALID_EVENT', $1, $2)`, [daysAgo(60), daysAgo(29)]);
    await pool.query(`INSERT INTO login_events (outcome, at) VALUES ('login', $1), ('login_failed', $2)`, [daysAgo(91), daysAgo(89)]);
    await pool.query(`INSERT INTO audit_log (actor_label, action, at) VALUES ('a', 'project_created', $1), ('a', 'user_created', $2)`, [daysAgo(3_000), daysAgo(1)]);
    await pool.query(`INSERT INTO users (id, email, name, role) VALUES ('00000000-0000-0000-0000-000000000001', 'u@example.com', 'U', 'member')`);
    const u = '00000000-0000-0000-0000-000000000001';
    await pool.query(`INSERT INTO sessions (id, user_id, expires_at) VALUES ('\\x01', $1, $2), ('\\x02', $1, $3)`, [u, daysAgo(0.01), new Date(NOW.getTime() + 86_400_000)]);
    await pool.query(`INSERT INTO invites (token_sha256, user_id, created_by_label, expires_at, used_at) VALUES ('\\x01', $1, 'a', $2, NULL), ('\\x02', $1, 'a', $3, $4), ('\\x03', $1, 'a', $5, NULL)`, [u, daysAgo(2), NOW, daysAgo(1.5), new Date(NOW.getTime() + 86_400_000)]);
    await pool.query(`INSERT INTO reset_tokens (token_sha256, user_id, created_by_label, expires_at, used_at) VALUES ('\\x01', $1, 'cli', $2, NULL), ('\\x02', $1, 'cli', $3, NULL)`, [u, daysAgo(1.5), daysAgo(0.5)]);
    await pool.query(`INSERT INTO setup_tokens (token_sha256, used_at) VALUES ('\\x01', $1), ('\\x02', NULL)`, [daysAgo(2)]);
    await pool.query(`INSERT INTO job_runs (job, started_at, result) VALUES ('retention', $1, 'ok'), ('retention', $2, 'ok')`, [daysAgo(91), daysAgo(89)]);

    const r = await runRetention(pool, NOW, 5);
    expect(r.result).toBe('ok');
    expect(r.details['deleted']).toMatchObject({ spans: 13, usage: 1, unknown_events: 1, ingest_rejections: 1, login_events: 1, sessions: 1, invites: 2, reset_tokens: 1, setup_tokens: 1, job_runs: 1 });
    expect(Number(r.details['batches'])).toBeGreaterThan(10);

    expect((await pool.query(`SELECT project_id, span_id FROM spans ORDER BY 1, 2`)).rows.map((x) => `${x.project_id}:${parseInt(x.span_id, 16)}`)).toEqual(['long:200', 'short:100', 'short:101']);
    expect(await count(`SELECT count(*)::int AS n FROM usage WHERE project_id = 'long'`)).toBe(1);
    expect(await count(`SELECT count(*)::int AS n FROM usage WHERE project_id = 'short'`)).toBe(1);
    expect(await count(`SELECT count(*)::int AS n FROM audit_log`)).toBe(2);
    expect(await count(`SELECT count(*)::int AS n FROM login_events`)).toBe(1);
    expect(await count(`SELECT count(*)::int AS n FROM setup_tokens WHERE used_at IS NULL`)).toBe(1);
    expect((await pool.query(`SELECT exporter_stats FROM project_keys`)).rows[0].exporter_stats).toEqual({ new: { dropped: 2, at: expect.any(String) } });

    const again = await runRetention(pool, NOW);
    expect(Object.values(again.details['deleted'] as Record<string, number>).every((n) => n === 0)).toBe(true);
  });

  // stage 4.2 (K19, D7): content per project by received_at; tombstones after greatest(30, content days); the blame
  // counters after 2 days; younger rows and other projects untouched
  it('content, tombstone and blame classes per project', async () => {
    await pool.query(`INSERT INTO projects (id, name, retention_spans_days, retention_content_days) VALUES ('c10', 'C', 365, 10), ('c60', 'D', 365, 60)`);
    const item = (p: string, span: string, received: Date, ts: Date) => pool.query(
      `INSERT INTO content (project_id, span_id, kind, seq, trace_id, run_id, text, bytes, stored_bytes, truncated, redactions_sdk, redactions_console, ts, received_at)
       VALUES ($1, $2, 'model.output', 0, 't', 'r', 'x', 1, 1, false, 0, 0, $3, $4)`, [p, span, ts, received]);
    await item('c10', 'a', daysAgo(11), daysAgo(11));   // gone
    await item('c10', 'b', daysAgo(9), daysAgo(9));     // stays
    await item('c10', 'c', NOW, daysAgo(400));          // app ts old, received today: stays
    await item('c60', 'a', daysAgo(11), daysAgo(11));   // another project, 60 days: stays
    await item('c60', 'b', daysAgo(61), daysAgo(61));   // gone
    const tomb = (t: string, col: string, p: string, id: string, at: Date) => pool.query(`INSERT INTO ${t} (project_id, ${col}, deleted_at, actor_label) VALUES ($1, $2, $3, 'a')`, [p, id, at]);
    await tomb('content_tombstones', 'run_id', 'c10', 'r1', daysAgo(31));          // c10 keeps tombstones 30 days → gone
    await tomb('content_tombstones', 'run_id', 'c10', 'r2', daysAgo(29));          // stays
    await tomb('content_tombstones', 'run_id', 'c60', 'r1', daysAgo(31));          // c60: 60 days → stays
    await tomb('content_tombstones', 'run_id', 'c60', 'r2', daysAgo(61));          // gone
    await tomb('content_session_tombstones', 'session_id', 'c10', 's1', daysAgo(31)); // gone
    await tomb('content_session_tombstones', 'session_id', 'c10', 's2', daysAgo(29)); // stays
    await tomb('content_session_tombstones', 'session_id', 'c60', 's1', daysAgo(31)); // stays
    await pool.query(`INSERT INTO redaction_blame (project_id, minute, busy_caused) VALUES ('c10', $1, 1), ('c10', $2, 1)`, [daysAgo(2.1), daysAgo(1.9)]);
    await pool.query(`INSERT INTO redaction_pool_busy (minute, busy) VALUES ($1, 1), ($2, 1)`, [daysAgo(2.1), daysAgo(1.9)]);

    const r = await runRetention(pool, NOW, 5);
    expect(r.details['deleted']).toMatchObject({ content: 2, content_tombstones: 2, content_session_tombstones: 1, redaction_blame: 1, redaction_pool_busy: 1 });
    expect((await pool.query(`SELECT project_id || ':' || span_id AS k FROM content ORDER BY 1`)).rows.map((x) => x.k)).toEqual(['c10:b', 'c10:c', 'c60:a']);
    expect((await pool.query(`SELECT project_id || ':' || run_id AS k FROM content_tombstones ORDER BY 1`)).rows.map((x) => x.k)).toEqual(['c10:r2', 'c60:r1']);
    expect((await pool.query(`SELECT project_id || ':' || session_id AS k FROM content_session_tombstones ORDER BY 1`)).rows.map((x) => x.k)).toEqual(['c10:s2', 'c60:s1']);
    expect(await count(`SELECT count(*)::int AS n FROM redaction_blame`)).toBe(1);
    expect(await count(`SELECT count(*)::int AS n FROM redaction_pool_busy`)).toBe(1);
  });

  it('D7: content days never exceed span days (API 400 both ways, and the database CHECK)', async () => {
    const t = await makeApp(db, { logins: false });
    try {
      await pool.query(`INSERT INTO projects (id, name, retention_spans_days, retention_content_days) VALUES ('d7', 'D', 40, 30)`);
      const up = await call(t.app, 'PATCH', '/api/projects/d7', { body: { retentionContentDays: 41 } });
      expect(up.statusCode).toBe(400);
      expect(up.json().code).toBe('RETENTION_CONTENT_TOO_LONG');
      expect(up.json().detail).toMatch(/retentionContentDays \(41\).*retentionSpansDays \(40\)/);
      const down = await call(t.app, 'PATCH', '/api/projects/d7', { body: { retentionSpansDays: 29 } });
      expect(down.statusCode).toBe(400);
      expect(down.json().code).toBe('RETENTION_CONTENT_TOO_LONG');
      const both = await call(t.app, 'PATCH', '/api/projects/d7', { body: { retentionSpansDays: 20, retentionContentDays: 20 } });
      expect(both.statusCode).toBe(200);
      expect(both.json().project).toMatchObject({ retentionSpansDays: 20, retentionContentDays: 20 });
      const audit = (await pool.query(`SELECT detail FROM audit_log WHERE action = 'project_updated' AND target_id = 'd7'`)).rows;
      expect(audit).toEqual([{ detail: { changes: { retentionSpansDays: { from: 40, to: 20 }, retentionContentDays: { from: 30, to: 20 } } } }]);
      await expect(pool.query(`UPDATE projects SET retention_content_days = 21 WHERE id = 'd7'`)).rejects.toMatchObject({ code: '23514' });
      await expect(pool.query(`INSERT INTO projects (id, name, retention_spans_days, retention_content_days) VALUES ('d7b', 'D', 5, 6)`)).rejects.toMatchObject({ code: '23514' });
    } finally { await t.close(); }
  });
});
