/** Usage (phase-3 plan §9.2 done-when 3): N whole UTC days by the app's time `ts` incl. empty days, totals and the
 *  previous range equal fixture folds, money null when nothing is priced (never 0). */

import { afterAll, beforeAll, expect, it } from 'vitest';
import { UsageResponse } from '../src/read/schemas.ts';
import { seedKey } from './helpers/ingest.ts';
import { expected, instance, post, readFixture, type Expected, type ReadFixture } from './helpers/read-fixture.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

const DAY = 86_400_000;

describeDb('read: usage', () => {
  let db: TestDb;
  let f: ReadFixture;
  let x: Expected;
  beforeAll(async () => {
    db = await createTestDb();
    f = await readFixture(db);
    x = expected(f.events, f.now.getTime(), f.receivedAt);
  });
  afterAll(async () => { await f.close(); await db.drop(); });

  const usage = async (project: string, range?: string): Promise<UsageResponse> => {
    const r = await f.get(`/api/projects/${project}/usage${range ? `?range=${range}` : ''}`);
    expect(r.statusCode, r.body).toBe(200);
    return UsageResponse.parse(r.json());
  };

  it.each([['7d', 7], ['30d', 30], ['90d', 90]] as const)('%s: exactly N UTC days ending today incl. empty ones; totals, previous, by model and by agent equal the fold', async (range, n) => {
    const u = await usage(f.projectId, range);
    const now = f.now.getTime();
    const today = Math.floor(now / DAY) * DAY;
    const from = today - (n - 1) * DAY;
    expect(u.days).toHaveLength(n);
    expect(u.days[0]!.day).toBe(new Date(from).toISOString().slice(0, 10));
    expect(u.days.at(-1)!.day).toBe(new Date(today).toISOString().slice(0, 10));
    expect(u.days.some((d) => d.byModel.length === 0)).toBe(true);
    expect(u.from).toBe(new Date(from).toISOString());
    expect(u.to).toBe(new Date(today + DAY).toISOString());
    const inRange = x.usage.filter((r) => r.ts >= from && r.ts < today + DAY);
    const prev = x.usage.filter((r) => r.ts >= from - n * DAY && r.ts < from);
    const sum = (rs: typeof inRange) => {
      const priced = rs.filter((r) => r.costUsd !== null);
      return { calls: rs.length, tokens: rs.reduce((a, r) => a + r.tokens, 0), costUsd: priced.length ? Math.round(priced.reduce((a, r) => a + r.costUsd!, 0) * 1e6) / 1e6 : null, unpricedCalls: rs.length - priced.length };
    };
    expect(u.totals).toMatchObject(sum(inRange));
    expect(u.totals.inputTokens).toBe(inRange.reduce((a, r) => a + r.input, 0));
    expect(u.totals.unpricedTokens).toBe(inRange.filter((r) => r.costUsd === null).reduce((a, r) => a + r.tokens, 0));
    expect(u.previous).toEqual(sum(prev));
    for (const d of u.days) {
      const rows = inRange.filter((r) => new Date(r.ts).toISOString().slice(0, 10) === d.day);
      expect(d.byModel.reduce((a, m) => a + m.calls, 0), d.day).toBe(rows.length);
    }
    for (const m of u.byModel) expect(m, m.model).toMatchObject(sum(inRange.filter((r) => r.model === m.model && r.provider === m.provider)));
    expect(u.byAgent.reduce((a, g) => a + g.calls, 0)).toBe(inRange.length);
    expect(u.range).toBe(range);
  });

  it('default range 30d; an unknown range → 400', async () => {
    expect((await usage(f.projectId)).range).toBe('30d');
    expect((await f.get(`/api/projects/${f.projectId}/usage?range=1y`)).statusCode).toBe(400);
  });

  it('a range where every call is unpriced: costUsd null everywhere and unpricedCalls = calls', async () => {
    const { key } = await seedKey(f.pool, 'unp');
    await post(f, key, instance('tree', { i: 70, projectId: 'unp', at: f.now.getTime() - 3_600_000 }));
    const u = await usage('unp', '7d');
    expect(u.totals.calls).toBe(2);
    expect(u.totals.costUsd).toBeNull();
    expect(u.totals.unpricedCalls).toBe(2);
    expect(u.days.flatMap((d) => d.byModel).every((m) => m.costUsd === null && m.unpricedCalls === m.calls)).toBe(true);
    expect([...u.byModel, ...u.byAgent].every((m) => m.costUsd === null)).toBe(true);
    expect(u.previous.costUsd).toBeNull();
  });

  it('the window is by the app\'s time ts, not received_at: a call sent today with ts 20 days ago lands 20 days ago', async () => {
    const { key } = await seedKey(f.pool, 'skw');
    await post(f, key, instance('tree', { i: 71, projectId: 'skw', at: f.now.getTime() - 20 * DAY }));
    const u7 = await usage('skw', '7d');
    expect(u7.totals.calls).toBe(0);
    expect(u7.previous.calls).toBe(0);
    const u30 = await usage('skw', '30d');
    expect(u30.totals.calls).toBe(2);
  });
});
