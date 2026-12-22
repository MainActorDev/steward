/** The approvals store (phase-6 plan §13 done-when 2, 6, 16; D5, D6, D10, D19) on the real schema:
 *  - 50 concurrent creates of one span, 20 rounds → every answer has a row, one id per round, exactly one `created`
 *    (p3b; the `DO NOTHING` + re-select form answered with no row 14–17 % of the time);
 *  - the expiry is computed and clamped on the Console's clock (45 min → 30 min, 0 → 1 s);
 *  - lazy expiry: a pending row past its expiry reads `expired` and is written once (`decided_at = expires_at`);
 *  - cancel: pending → cancelled, a decided or expired row unchanged;
 *  - the too-late report: `outcome` on approved/edited only, decision kept, idempotent;
 *  - every function answers null for another project's id. */

import { afterAll, beforeAll, expect, it } from 'vitest';
import type { Pool } from 'pg';
import { createPool } from '../src/db/pool.ts';
import { argsSha256, cancelApproval, createApproval, readApproval, reportTooLate, sameCall, v1Answer, type NewApproval } from '../src/approvals/store.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

let spanSeq = 0;
const span = (): string => (0x1000000000000 + ++spanSeq).toString(16).padStart(16, '0');
const call = (over: Partial<NewApproval> = {}): NewApproval => ({
  projectId: 'pa', spanId: span(), runId: 'bbbbbbbbbbbbbbbb', traceId: 'c'.repeat(32), sessionId: null, tool: 'send_email',
  args: '{"to":"a@example.com"}', argsSha256: argsSha256('{"to":"a@example.com"}'), argsRedactions: 0, argsTruncated: false, expiresInMs: 60_000, ...over,
});

describeDb('approvals store', () => {
  let db: TestDb;
  let pool: Pool;
  beforeAll(async () => {
    db = await createTestDb();
    pool = createPool(db.url, { max: 60, waitMs: 10_000 });
    await pool.query(`INSERT INTO projects (id, name) VALUES ('pa', 'A'), ('pb', 'B')`);
  });
  afterAll(async () => { await pool.end(); await db.drop(); });

  it('D5: 20 rounds × 50 concurrent creates of one span → 0 empty answers, one id and one `created` per round', async () => {
    let empty = 0;
    for (let round = 0; round < 20; round++) {
      const a = call();
      const out = await Promise.all(Array.from({ length: 50 }, () => createApproval(pool, a).catch(() => null)));
      empty += out.filter((o) => o === null || !o.row).length;
      const ids = new Set(out.map((o) => o?.row.id));
      expect(ids.size).toBe(1);
      expect(out.filter((o) => o?.created).length).toBe(1);
    }
    expect(empty).toBe(0);
    expect((await pool.query(`SELECT count(*)::int AS n FROM approvals`)).rows[0].n).toBe(20);
  }, 60_000);

  it('D5: a resend of the same call is the same row; `sameCall` tells a different tool, run or args apart', async () => {
    const a = call();
    const first = await createApproval(pool, a);
    const again = await createApproval(pool, { ...a, args: 'ignored on conflict' });
    expect(first.created).toBe(true);
    expect(again.created).toBe(false);
    expect(again.row.id).toBe(first.row.id);
    expect(again.row.args).toBe(a.args);
    expect(sameCall(again.row, a)).toBe(true);
    expect(sameCall(again.row, { ...a, tool: 'other' })).toBe(false);
    expect(sameCall(again.row, { ...a, runId: 'dddddddddddddddd' })).toBe(false);
    expect(sameCall(again.row, { ...a, argsSha256: argsSha256('{"to":"b@example.com"}') })).toBe(false);
  });

  it('D6: expires_at = now() + clamp(expiresInMs, 1 s, 30 min) on the Console clock', async () => {
    const secs = async (ms: number): Promise<number> => {
      const { row } = await createApproval(pool, call({ expiresInMs: ms }));
      return (await pool.query(`SELECT extract(epoch FROM expires_at - created_at)::float8 AS s FROM approvals WHERE id = $1`, [row.id])).rows[0].s as number;
    };
    expect(await secs(45 * 60_000)).toBeCloseTo(1_800, 3);
    expect(await secs(0)).toBeCloseTo(1, 3);
    expect(await secs(90_000)).toBeCloseTo(90, 3);
    expect(await secs(Number.MAX_SAFE_INTEGER)).toBeCloseTo(1_800, 3);
  });

  it('D10: a pending row past its expiry reads `expired`, is written once, and ends at its expiry time', async () => {
    const { row } = await createApproval(pool, call());
    await pool.query(`UPDATE approvals SET expires_at = now() - interval '1 second' WHERE id = $1`, [row.id]);
    // the read reports `expired` even before the write (the SELECT's own predicate)
    expect((await pool.query(`SELECT state FROM approvals WHERE id = $1`, [row.id])).rows[0].state).toBe('pending');
    const first = await readApproval(pool, 'pa', row.id, { touch: false });
    expect(first).toMatchObject({ changed: true, row: { state: 'expired' } });
    const stored = (await pool.query(`SELECT state, decided_at = expires_at AS at_expiry FROM approvals WHERE id = $1`, [row.id])).rows[0];
    expect(stored).toEqual({ state: 'expired', at_expiry: true });
    expect(await readApproval(pool, 'pa', row.id, { touch: false })).toMatchObject({ changed: false, row: { state: 'expired' } });
    expect(v1Answer(first!.row)).toEqual({ id: row.id, state: 'expired', expiresAt: first!.row.expiresAt.toISOString() });
  });

  it('D11: the poll writes last_polled_at at most once per 10 s; a read with touch: false never does', async () => {
    const { row } = await createApproval(pool, call());
    await readApproval(pool, 'pa', row.id, { touch: false });
    expect((await pool.query(`SELECT last_polled_at FROM approvals WHERE id = $1`, [row.id])).rows[0].last_polled_at).toBeNull();
    await readApproval(pool, 'pa', row.id, { touch: true });
    const t1 = (await pool.query(`SELECT last_polled_at FROM approvals WHERE id = $1`, [row.id])).rows[0].last_polled_at as Date;
    expect(t1).toBeInstanceOf(Date);
    await readApproval(pool, 'pa', row.id, { touch: true });
    expect((await pool.query(`SELECT last_polled_at FROM approvals WHERE id = $1`, [row.id])).rows[0].last_polled_at).toEqual(t1);
    await pool.query(`UPDATE approvals SET last_polled_at = now() - interval '11 seconds' WHERE id = $1`, [row.id]);
    await readApproval(pool, 'pa', row.id, { touch: true });
    const t2 = (await pool.query(`SELECT last_polled_at > now() - interval '2 seconds' AS fresh FROM approvals WHERE id = $1`, [row.id])).rows[0].fresh;
    expect(t2).toBe(true);
  });

  it('cancel: pending → cancelled (decided_at set); an expired or decided row is unchanged; repeat is quiet', async () => {
    const { row } = await createApproval(pool, call());
    expect(await cancelApproval(pool, 'pa', row.id)).toEqual({ state: 'cancelled', changed: true });
    expect(await cancelApproval(pool, 'pa', row.id)).toEqual({ state: 'cancelled', changed: false });
    expect((await pool.query(`SELECT decided_at IS NOT NULL AS d FROM approvals WHERE id = $1`, [row.id])).rows[0].d).toBe(true);

    const late = (await createApproval(pool, call())).row;
    await pool.query(`UPDATE approvals SET expires_at = now() - interval '1 second' WHERE id = $1`, [late.id]);
    expect(await cancelApproval(pool, 'pa', late.id)).toEqual({ state: 'expired', changed: true });

    const decided = (await createApproval(pool, call())).row;
    await pool.query(`UPDATE approvals SET state = 'approved', decided_at = now(), decider_label = 'Ann' WHERE id = $1`, [decided.id]);
    expect(await cancelApproval(pool, 'pa', decided.id)).toEqual({ state: 'approved', changed: false });
  });

  it('D19: the too-late report sets outcome on approved/edited only, keeps the decision, is idempotent', async () => {
    const mk = async (state: string): Promise<string> => {
      const { row } = await createApproval(pool, call());
      if (state !== 'pending') await pool.query(`UPDATE approvals SET state = $2, decided_at = now(), decider_label = 'Ann', edited_args = CASE WHEN $2 = 'edited' THEN '{"to":"b"}'::jsonb END WHERE id = $1`, [row.id, state]);
      return row.id;
    };
    const outcome = async (id: string): Promise<{ state: string; outcome: string | null }> => (await pool.query(`SELECT state, outcome FROM approvals WHERE id = $1`, [id])).rows[0];
    for (const s of ['approved', 'edited']) {
      const id = await mk(s);
      expect(await reportTooLate(pool, 'pa', id)).toEqual({ state: s, changed: true });
      expect(await reportTooLate(pool, 'pa', id)).toEqual({ state: s, changed: false });
      expect(await outcome(id)).toEqual({ state: s, outcome: 'too_late' });
    }
    for (const s of ['pending', 'denied', 'cancelled']) {
      const id = await mk(s);
      expect(await reportTooLate(pool, 'pa', id)).toEqual({ state: s, changed: false });
      expect(await outcome(id)).toEqual({ state: s, outcome: null });
    }
    const edited = await mk('edited');
    const r = await readApproval(pool, 'pa', edited, { touch: false });
    expect(v1Answer(r!.row)).toEqual({ id: edited, state: 'edited', expiresAt: r!.row.expiresAt.toISOString(), decision: { by: 'Ann', editedArgs: { to: 'b' } } });
  });

  it('another project\'s id → null from every function, and nothing changes', async () => {
    const { row } = await createApproval(pool, call());
    expect(await readApproval(pool, 'pb', row.id, { touch: true })).toBeNull();
    expect(await cancelApproval(pool, 'pb', row.id)).toBeNull();
    await pool.query(`UPDATE approvals SET state = 'approved', decided_at = now() WHERE id = $1`, [row.id]);
    expect(await reportTooLate(pool, 'pb', row.id)).toBeNull();
    expect((await pool.query(`SELECT state, outcome, last_polled_at FROM approvals WHERE id = $1`, [row.id])).rows[0]).toEqual({ state: 'approved', outcome: null, last_polled_at: null });
  });
});
