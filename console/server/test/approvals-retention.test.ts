/** Approval retention (phase-6 plan D20, §13 done-when 9; p9 case c as a test): a row is deleted when the time it
 *  ended (`coalesce(decided_at, expires_at)`) is older than the project's content retention capped at 30 days, or 30
 *  days when content storage is off. A 7-day-content project loses rows ended 8, 29 and 31 days ago; a 60-day one keeps
 *  8 and 29 and loses 31; a content-off project (its content days set to 7) keeps 8 and 29 and loses 31. An unread
 *  expired row (no `decided_at`) counts from its expiry; a pending row stays. */

import { afterAll, beforeAll, expect, it } from 'vitest';
import type { Pool } from 'pg';
import { createPool } from '../src/db/pool.ts';
import { runRetention } from '../src/jobs/retention.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

describeDb('approval retention (D20)', () => {
  let db: TestDb;
  let pool: Pool;
  beforeAll(async () => {
    db = await createTestDb();
    pool = createPool(db.url, { max: 2 });
    await pool.query(`INSERT INTO projects (id, name, content_enabled, retention_content_days) VALUES
      ('c7', 'c7', true, 7), ('c60', 'c60', true, 60), ('off7', 'off7', false, 7)`);
  });
  afterAll(async () => { await pool.end(); await db.drop(); });

  it('p9 c: deleted c7-8, c7-29, c7-31, c60-31, off7-31 (+ an unread expired c60 row from 31 days); kept c60-8, c60-29, off7-8, off7-29 and a pending row', async () => {
    const now = new Date();
    let n = 0;
    const span = (): string => (++n).toString(16).padStart(16, '0');
    const rows: [string, number][] = [['c7', 8], ['c7', 29], ['c7', 31], ['c60', 8], ['c60', 29], ['c60', 31], ['off7', 8], ['off7', 29], ['off7', 31]];
    for (const [p, d] of rows) {
      await pool.query(`INSERT INTO approvals (project_id, span_id, run_id, trace_id, tool, args, args_sha256, args_bytes, args_redactions, args_truncated, state, expires_at, decided_at)
        VALUES ($1, $2, 'bbbbbbbbbbbbbbbb', $3, $4, '{}', '\\x00', 2, 0, false, 'approved', $5::timestamptz - make_interval(days => $6) + interval '1 minute', $5::timestamptz - make_interval(days => $6))`,
        [p, span(), 'c'.repeat(32), `${p}-${d}`, now, d]);
    }
    // an unread expired row: still `pending`, no decided_at, expired 31 days ago (counts from its expiry)
    await pool.query(`INSERT INTO approvals (project_id, span_id, run_id, trace_id, tool, args, args_sha256, args_bytes, args_redactions, args_truncated, expires_at)
      VALUES ('c60', $1, 'bbbbbbbbbbbbbbbb', $2, 'c60-unread-31', '{}', '\\x00', 2, 0, false, $3::timestamptz - interval '31 days')`, [span(), 'c'.repeat(32), now]);
    // a live pending row
    await pool.query(`INSERT INTO approvals (project_id, span_id, run_id, trace_id, tool, args, args_sha256, args_bytes, args_redactions, args_truncated, expires_at)
      VALUES ('c7', $1, 'bbbbbbbbbbbbbbbb', $2, 'c7-pending', '{}', '\\x00', 2, 0, false, $3::timestamptz + interval '10 minutes')`, [span(), 'c'.repeat(32), now]);
    const out = await runRetention(pool, now, 2);
    const left = (await pool.query(`SELECT tool FROM approvals ORDER BY tool`)).rows.map((r: { tool: string }) => r.tool);
    expect(left).toEqual(['c60-29', 'c60-8', 'c7-pending', 'off7-29', 'off7-8']);
    expect(JSON.stringify(out)).toMatch(/"approvals":6/);
  });
});
