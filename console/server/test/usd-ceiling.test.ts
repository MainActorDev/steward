/** A huge but valid cost (FOLLOW-UPS, found in the phase-9 plan review): `/v1/events` accepts any finite `cost.usd ≥ 0`,
 *  so two `Number.MAX_VALUE` costs sum in `numeric` to a 309-digit number that no JSON number can carry. Up to 0.8.0
 *  every USD value read from such a sum became `Infinity`, which JSON writes as `null`: the budget block's `spentUsd`
 *  went out as `null`, the SDK's budget guard refused that block as unreadable and allowed every model call (the hard
 *  stop was off for the project), and the usage, runs, sessions and trace reads showed the priced calls as unpriced.
 *  Every USD value the Console sends is now at most `USD_MAX` (999,999,999.999999: 15 significant digits, the most a
 *  JSON number carries exactly at the API's 6 decimals); the budget state still comes from the exact `numeric`
 *  comparison. */

import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { budgetDenyNote, consoleExporter, createTelemetry, LoopError, MockProvider, runLoop, type StewardEvent } from '@mainactordev/steward';
import { usd, USD_MAX } from '../src/budget/spend.ts';
import { money } from '../src/read/sql.ts';
import { addMoney } from '../src/read/subtree.ts';
import { RunsResponse, SessionsResponse, TraceResponse, UsageResponse } from '../src/read/schemas.ts';
import { genEvents, postEvents, seedKey, type Ev } from './helpers/ingest.ts';
import { readFixture, type ReadFixture } from './helpers/read-fixture.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

/** the sum of two `Number.MAX_VALUE` costs as PostgreSQL's `numeric` writes it (node-pg sends 1.7976931348623157e+308) */
const HUGE = (2n * 17976931348623157n * 10n ** 292n).toString();

describe('USD values never leave the Console as a non-finite number', () => {
  it('USD_MAX is the largest 6-decimal amount a JSON number carries exactly (15 significant digits)', () => {
    expect(String(USD_MAX)).toBe('999999999.999999');
    expect(String(999_999_999.999998)).toBe('999999999.999998'); // the step below it stays distinct
    expect(String(9_007_199_254.740991)).toBe('9007199254.740992'); // above, 6-decimal values no longer survive
  });
  it('usd(): exact up to USD_MAX, USD_MAX above it', () => {
    expect(HUGE.length).toBe(309);
    expect(usd(HUGE)).toBe(USD_MAX);
    expect(usd('999999999.999999')).toBe(USD_MAX);
    expect(usd('999999999.999998')).toBe(999_999_999.999998);
    expect(usd('999999999.9999995')).toBe(USD_MAX); // rounds up past the ceiling
    expect(usd('1000000000')).toBe(USD_MAX);
    expect(usd(Number.MAX_VALUE)).toBe(USD_MAX);
    expect(usd('123456.7890123456789')).toBe(123456.789012); // unchanged below
  });
  it('money() and addMoney(): the same ceiling; null stays null', () => {
    expect(money(HUGE)).toBe(USD_MAX);
    expect(money(String(Number.MAX_VALUE))).toBe(USD_MAX);
    expect(money('0.1234565')).toBe(0.123457);
    expect(money(null)).toBe(null);
    expect(addMoney(USD_MAX, USD_MAX)).toBe(USD_MAX);
    expect(addMoney(Number.MAX_VALUE, Number.MAX_VALUE)).toBe(USD_MAX);
    expect(addMoney(1.25, 2.5)).toBe(3.75);
    expect(addMoney(null, 1)).toBe(1);
  });
});

describeDb('a project with a 309-digit spend', () => {
  let db: TestDb;
  let f: ReadFixture;
  let base: string;
  let key: string;
  let runId: string;
  let sessionId: string;
  const P = 'hc';

  beforeAll(async () => {
    db = await createTestDb();
    f = await readFixture(db);
    await f.app.listen({ port: 0, host: '127.0.0.1' });
    base = `http://127.0.0.1:${(f.app.server.address() as AddressInfo).port}`;
    key = (await seedKey(f.pool, P)).key;
    await f.pool.query(`UPDATE projects SET budget_hard_usd = 50 WHERE id = $1`, [P]);
    // one run whose two priced model calls each report Number.MAX_VALUE USD (valid: finite and ≥ 0)
    const ev = await genEvents(1, 2, P);
    for (const e of ev) if (e.type === 'model.end' && (e as Ev & { cost?: { priced: boolean } }).cost?.priced) (e as Record<string, unknown>)['cost'] = { usd: Number.MAX_VALUE, priced: true };
    const r = await postEvents(f.app, key, ev);
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json().accepted).toBe(ev.length);
    runId = (ev.find((e) => e.type === 'run.start') as Ev & { runId: string }).runId;
    sessionId = (ev.find((e) => e.type === 'run.start') as Ev & { sessionId: string }).sessionId;
    const s = (await f.pool.query(`SELECT sum(cost_usd)::text AS s, count(*)::int AS n FROM usage WHERE project_id = $1`, [P])).rows[0];
    expect(s).toEqual({ s: HUGE, n: 2 });
  }, 60_000);
  afterAll(async () => { await f.close(); await db.drop(); });

  const block = { state: 'hard', spentUsd: USD_MAX, softUsd: null, hardUsd: 50, allSpentUsd: USD_MAX };

  it('the ack and GET /v1/budget carry a finite, readable hard block', async () => {
    const r = await postEvents(f.app, key, await genEvents(1, 1, P));
    expect(r.json().budget).toMatchObject(block);
    const g = await f.app.inject({ method: 'GET', url: '/v1/budget', headers: { authorization: `Bearer ${key}` } });
    expect(g.statusCode, g.body).toBe(200);
    expect(g.json().budget).toMatchObject(block);
    expect(budgetDenyNote(g.json().budget)).toEqual({ state: 'hard', spentUsd: USD_MAX, softUsd: null, hardUsd: 50, periodEnd: g.json().budget.periodEnd });
  });

  it('the SDK budget guard stops the next model call with BUDGET_EXCEEDED (it allowed it while the block read null)', async () => {
    const logs: string[] = [];
    const events: StewardEvent[] = [];
    const exp = consoleExporter({ url: `${base}/v1/events`, key, budget: true, flushMs: 60_000, log: (l) => logs.push(l) });
    const telemetry = createTelemetry({ projectId: P, observers: [exp.observe, (e: StewardEvent) => events.push(e)], interceptors: [...exp.interceptors] });
    const r = await runLoop('sys', 'hi', { provider: new MockProvider([{ kind: 'assistant', content: 'x' }]), tools: [], telemetry }).catch((e: unknown) => e);
    await exp.close();
    expect(r instanceof LoopError && r.code === 'BUDGET_EXCEEDED', String(r)).toBe(true);
    expect(exp.stats()).toMatchObject({ budgetState: 'hard', budgetCheckErrors: 0, budgetDenied: 1 });
    const end = [...events].reverse().find((e) => e.type === 'model.end') as unknown as { decisions: Array<{ budget?: unknown }> };
    expect(end.decisions[0]!.budget).toMatchObject({ state: 'hard', spentUsd: USD_MAX, hardUsd: 50 });
  });

  it('the budget page, usage, runs, sessions and trace reads show USD_MAX, not unpriced', async () => {
    const b = await f.get(`/api/projects/${P}/budget`);
    expect(b.statusCode, b.body).toBe(200);
    expect(b.json().budget).toMatchObject(block);

    const u = await f.get(`/api/projects/${P}/usage?range=7d`);
    expect(u.statusCode, u.body).toBe(200);
    const usage = UsageResponse.parse(u.json());
    expect(usage.totals.costUsd).toBe(USD_MAX);
    expect(usage.byModel.find((m) => m.model === 'mock-model')?.costUsd).toBe(USD_MAX);
    expect(usage.days.at(-1)!.byModel.find((m) => m.model === 'mock-model')?.costUsd).toBe(USD_MAX);

    const runs = RunsResponse.parse((await f.get(`/api/projects/${P}/runs`)).json());
    expect(runs.runs.find((x) => x.runId === runId)?.costUsd).toBe(USD_MAX);

    const sessions = SessionsResponse.parse((await f.get(`/api/projects/${P}/sessions`)).json());
    expect(sessions.sessions.find((x) => x.sessionId === sessionId)?.costUsd).toBe(USD_MAX);

    const tr = await f.get(`/api/projects/${P}/runs/${runId}/trace`);
    expect(tr.statusCode, tr.body).toBe(200);
    const trace = TraceResponse.parse(tr.json());
    expect(JSON.stringify(trace)).not.toMatch(/"costUsd":null/);
    expect(JSON.stringify(trace).match(/"costUsd":999999999\.999999[,}]/g)?.length ?? 0).toBeGreaterThanOrEqual(2);
  });
});
