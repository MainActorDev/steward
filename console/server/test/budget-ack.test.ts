/** The ack's `budget` block and `GET /v1/budget` (phase-5 plan §6.3, D3, D4, D13, D15, R15; §13 done-when 2, 13, 20):
 *  the spend includes the batch just stored; USD values are JSON numbers rounded to 6 decimals (tested at a value with
 *  more than 6); states none/ok/soft/hard with `>=` at the limit; a forced query failure answers 200 without `budget`
 *  and stores the events once; the period comes from PostgreSQL's clock in the same statement, so a pinned
 *  2026-12-31T23:59:59.999Z files under December and 2027-01-01T00:00:00Z under January, in any session time zone. */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeApp, type TestApp } from './helpers/app.ts';
import { counts, genEvents, noLimit, postEvents, seedKey, type Ev } from './helpers/ingest.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';
import { gte, readSpend, stateOf, usd } from '../src/budget/spend.ts';

describe('usd() and gte()', () => {
  it('rounds numeric text to 6 decimals, half away from zero, exactly', () => {
    expect(usd('0.1234565')).toBe(0.123457);
    expect(usd('0.1234564999')).toBe(0.123456);
    expect(usd('12.0000005')).toBe(12.000001);
    expect(usd('0')).toBe(0);
    expect(usd('5')).toBe(5);
    expect(usd('123456.7890123456789')).toBe(123456.789012);
    expect(usd(1.5)).toBe(1.5);
    expect(() => usd('1e5')).toThrow();
  });
  it('compares numeric text exactly at the limit', () => {
    expect(gte('10', '10.000')).toBe(true);
    expect(gte('9.9999999999', '10')).toBe(false);
    expect(gte('10.0000000001', '10')).toBe(true);
    expect(gte('0.1', '0.09')).toBe(true);
    expect(stateOf({ spentText: '5', softText: '5', hardText: '10' })).toBe('soft');
    expect(stateOf({ spentText: '10', softText: '5', hardText: '10' })).toBe('hard');
    expect(stateOf({ spentText: '4.999999', softText: '5', hardText: null })).toBe('ok');
    expect(stateOf({ spentText: '99', softText: null, hardText: null })).toBe('none');
  });
});

describeDb('ack budget block and GET /v1/budget', () => {
  let db: TestDb;
  let t: TestApp;
  let failing: TestApp;
  let ev: Ev[];
  let fail = false;
  beforeAll(async () => {
    db = await createTestDb();
    t = await makeApp(db, {}, { ingestBucket: noLimit() });
    failing = await makeApp(db, {}, {
      ingestBucket: noLimit(),
      readSpend: async (pool, id, at) => { if (fail) throw Object.assign(new Error('forced'), { code: '57014' }); const { readSpend: r } = await import('../src/budget/spend.ts'); return r(pool, id, at); },
    });
    ev = await genEvents(2, 2, 'pa');
  }, 60_000);
  afterAll(async () => { await failing.close(); await t.close(); await db.drop(); });

  const getBudget = (app: TestApp, key: string) => app.app.inject({ method: 'GET', url: '/v1/budget', headers: { authorization: `Bearer ${key}` } });
  const mtd = async (p: string): Promise<string> => (await t.pool.query(`SELECT coalesce(sum(cost_usd), 0)::text AS s FROM usage WHERE project_id = $1`, [p])).rows[0].s;

  it('no limits → state none; the spend includes the batch just stored; GET answers the same block', async () => {
    const { key } = await seedKey(t.pool, 'pa');
    // earlier spend this month with more than 6 decimals
    await t.pool.query(`INSERT INTO usage (project_id, span_id, trace_id, run_id, model, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, priced, ts)
      VALUES ('pa', 'old1', 't', 'r', 'm', 0, 0, 0, 0, 0.1234567, true, now())`);
    const r = await postEvents(t.app, key, ev);
    expect(r.statusCode, r.body).toBe(200);
    const after = await mtd('pa');
    expect(Number(after)).toBeGreaterThan(0.1234567); // the batch added priced usage
    const b = r.json().budget;
    expect(b).toEqual({
      // stage 9.2 (OQ6 c): the block gains the optional allSpentUsd; with Steward-only spend both are the same
      state: 'none', spentUsd: usd(after), softUsd: null, hardUsd: null, allSpentUsd: usd(after),
      periodStart: expect.stringMatching(/^\d{4}-\d{2}-01T00:00:00\.000Z$/), periodEnd: expect.stringMatching(/^\d{4}-\d{2}-01T00:00:00\.000Z$/),
    });
    expect(Number.isFinite(b.spentUsd)).toBe(true);
    expect(String(b.spentUsd).split('.')[1]?.length ?? 0).toBeLessThanOrEqual(6);
    const now = new Date();
    expect(b.periodStart).toBe(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString());
    expect(b.periodEnd).toBe(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString());
    const g = await getBudget(t, key);
    expect(g.statusCode, g.body).toBe(200);
    expect(g.json()).toEqual({ budget: b });
  });

  it('only the 7-decimal row: spentUsd is rounded to 6 decimals', async () => {
    const { key } = await seedKey(t.pool, 'round');
    await t.pool.query(`INSERT INTO usage (project_id, span_id, trace_id, run_id, model, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, priced, ts)
      VALUES ('round', 'a', 't', 'r', 'm', 0, 0, 0, 0, 0.1234567, true, now()), ('round', 'b', 't', 'r', 'm', 0, 0, 0, 0, NULL, false, now())`);
    await t.pool.query(`UPDATE projects SET budget_soft_usd = 0.1000001, budget_hard_usd = 1.23456789 WHERE id = 'round'`);
    const g = (await getBudget(t, key)).json().budget;
    expect(g).toMatchObject({ state: 'soft', spentUsd: 0.123457, softUsd: 0.1, hardUsd: 1.234568 });
    const s = await readSpend(t.pool, 'round');
    expect(s).toMatchObject({ calls: 2, unpricedCalls: 1 });
  });

  it('ok → soft → hard with >= at the limit, the ack reflecting each batch', async () => {
    const { key } = await seedKey(t.pool, 'lim');
    const events = await genEvents(1, 2, 'lim');
    await t.pool.query(`UPDATE projects SET budget_soft_usd = 1000, budget_hard_usd = 2000 WHERE id = 'lim'`);
    const a = (await postEvents(t.app, key, events)).json().budget;
    expect(a.state).toBe('ok');
    const spent = await mtd('lim');
    expect(a.spentUsd).toBe(usd(spent));
    await t.pool.query(`UPDATE projects SET budget_soft_usd = $1, budget_hard_usd = NULL WHERE id = 'lim'`, [spent]);
    expect((await getBudget(t, key)).json().budget.state).toBe('soft');
    await t.pool.query(`UPDATE projects SET budget_hard_usd = $1 WHERE id = 'lim'`, [spent]);
    expect((await getBudget(t, key)).json().budget).toMatchObject({ state: 'hard', hardUsd: usd(spent) });
  });

  it('D15: a failed budget query → 200 without budget, events stored once; GET answers 503', async () => {
    const { key } = await seedKey(failing.pool, 'flaky');
    const events = await genEvents(1, 2, 'flaky');
    fail = true;
    try {
      const before = failing.app.budgetMetrics.summary().errors;
      const r = await postEvents(failing.app, key, events);
      expect(r.statusCode, r.body).toBe(200);
      expect(r.json()).not.toHaveProperty('budget');
      expect(r.json()).toMatchObject({ accepted: events.length, rejected: [] });
      expect(failing.app.budgetMetrics.summary().errors).toBe(before + 1);
      const c1 = await counts(failing.pool, 'flaky');
      expect(c1.spans).toBeGreaterThan(0);
      const g = await getBudget(failing, key);
      expect(g.statusCode).toBe(503);
      expect(g.json().code).toBe('DB_UNAVAILABLE');
      expect(await counts(failing.pool, 'flaky')).toEqual(c1);
    } finally { fail = false; }
    const ok = await postEvents(failing.app, key, events);
    expect(ok.json().budget.state).toBe('none');
  });

  it('GET /v1/budget needs a valid key and no content-type', async () => {
    const r = await t.app.inject({ method: 'GET', url: '/v1/budget' });
    expect(r.statusCode).toBe(401);
    const { key } = await seedKey(t.pool, 'pa');
    expect((await getBudget(t, key)).statusCode).toBe(200);
  });

  it('R15: a pinned clock files 23:59:59.999 under December and 00:00 under January, in any session time zone', async () => {
    await t.pool.query(`INSERT INTO projects (id, name) VALUES ('edge', 'E')`);
    await t.pool.query(`INSERT INTO usage (project_id, span_id, trace_id, run_id, model, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, priced, ts, received_at)
      VALUES ('edge', 'dec', 't', 'r', 'm', 0, 0, 0, 0, 1, true, now(), '2026-12-31T23:59:59.999Z'), ('edge', 'jan', 't', 'r', 'm', 0, 0, 0, 0, 2, true, now(), '2027-01-01T00:00:00Z'),
             ('edge', 'nov', 't', 'r', 'm', 0, 0, 0, 0, 4, true, now(), '2026-11-30T23:59:59.999Z')`);
    for (const tz of ['UTC', 'Asia/Jakarta', 'America/Los_Angeles']) {
      const c = await t.pool.connect();
      try {
        await c.query(`SET TIME ZONE '${tz}'`);
        const dec = (await readSpend(c, 'edge', new Date('2026-12-31T23:59:59.999Z')))!;
        expect(dec.period).toBe('2026-12-01');
        expect(dec.periodStart.toISOString()).toBe('2026-12-01T00:00:00.000Z');
        expect(dec.periodEnd.toISOString()).toBe('2027-01-01T00:00:00.000Z');
        expect(dec.spentText).toBe('3'); // dec + jan (received at or after the December start), not November
        const jan = (await readSpend(c, 'edge', new Date('2027-01-01T00:00:00Z')))!;
        expect(jan.period).toBe('2027-01-01');
        expect(jan.spentText).toBe('2');
      } finally { await c.query('RESET TIME ZONE'); c.release(); }
    }
  });
});
