/** A11 retention (done-when 4): one run removes every class past its age, measured on the Console's clock, and keeps
 *  what must stay: audit_log of any age, usage while retention_usage_days is NULL, a row whose app `ts` is two years
 *  old but `received_at` is today. Deletes go in batches (5,000; a smaller batch here proves the loop). */

import { afterAll, beforeAll, expect, it } from 'vitest';
import type { Pool } from 'pg';
import { createPool } from '../src/db/pool.ts';
import { runRetention } from '../src/jobs/retention.ts';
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
    await pool.query(`INSERT INTO projects (id, name, retention_spans_days, retention_usage_days) VALUES ('short', 'S', 7, 30), ('long', 'L', 365, NULL)`);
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
});
