/** Retention floor for usage (phase-5 plan D16, R4, N3; §13 done-when 19): with 1-day usage retention, a project WITH
 *  a limit keeps its whole current UTC month (month-to-date spend unchanged) and loses only earlier months; a project
 *  WITHOUT a limit keeps only the last day (the phase-3 promise, plain cutoff). */

import { afterAll, beforeAll, expect, it } from 'vitest';
import type { Pool } from 'pg';
import { createPool } from '../src/db/pool.ts';
import { runRetention } from '../src/jobs/retention.ts';
import { readSpend } from '../src/budget/spend.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

const NOW = new Date('2027-03-20T12:00:00Z');

describeDb('usage retention vs month-to-date spend', () => {
  let db: TestDb;
  let pool: Pool;
  beforeAll(async () => {
    db = await createTestDb();
    pool = createPool(db.url, { max: 3 });
    await pool.query(`INSERT INTO projects (id, name, retention_usage_days, budget_soft_usd, budget_hard_usd) VALUES
      ('lim', 'L', 1, NULL, 50), ('soft', 'S', 1, 5, NULL), ('nolim', 'N', 1, NULL, NULL)`);
    // one priced call per hour from 2027-02-25 to NOW, received on the Console's clock
    for (const p of ['lim', 'soft', 'nolim']) {
      await pool.query(`INSERT INTO usage (project_id, span_id, trace_id, run_id, model, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, priced, ts, received_at)
        SELECT $1, 's' || g, 't', 'r', 'm', 0, 0, 0, 0, 0.01, true, $2::timestamptz, $2::timestamptz - g * interval '1 hour'
          FROM generate_series(0, 24 * 23) g`, [p, NOW]);
    }
  });
  afterAll(async () => { await pool.end(); await db.drop(); });

  const mtd = async (p: string) => (await readSpend(pool, p, NOW))!.spentText;
  const oldest = async (p: string) => (await pool.query(`SELECT min(received_at) AS m FROM usage WHERE project_id = $1`, [p])).rows[0].m as Date;

  it('a limit set → the current UTC month stays; no limit → the plain 1-day cutoff', async () => {
    const before = { lim: await mtd('lim'), soft: await mtd('soft'), nolim: await mtd('nolim') };
    expect(Number(before.lim)).toBeGreaterThan(4);
    const r = await runRetention(pool, NOW, 500);
    expect(r.result).toBe('ok');
    expect(await mtd('lim')).toBe(before.lim);
    expect(await mtd('soft')).toBe(before.soft);
    expect((await oldest('lim')).toISOString()).toBe('2027-03-01T00:00:00.000Z');
    expect((await oldest('soft')).toISOString()).toBe('2027-03-01T00:00:00.000Z');
    // no limit: only the last day (24 h back, the row at exactly NOW - 1 day kept)
    expect((await oldest('nolim')).toISOString()).toBe('2027-03-19T12:00:00.000Z');
    expect(Number(await mtd('nolim'))).toBeCloseTo(0.25, 6);
  });

  it('after the month rolls over the floor moves to the new month: last month follows the plain cutoff', async () => {
    await pool.query(`UPDATE projects SET retention_usage_days = 30 WHERE id = 'lim'`);
    await runRetention(pool, new Date('2027-04-01T00:30:00Z'), 500);
    // least(now - 30 days, April 1st) = March 2nd 00:30 → March 1st's rows go
    expect((await oldest('lim')).toISOString()).toBe('2027-03-02T01:00:00.000Z');
  });
});
