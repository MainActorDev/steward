/** OTLP numbers on the project read (S1) and System (S6, S9) (phase-9 §6.5; stage 9.2), through the real routes:
 *  admitted, invalid, waiting, Steward-scope and dropped-content spans show up as counts (never names or text); the
 *  System row validates against the response schema, lists caps and today's install total, hides a project being
 *  deleted, and shows the root sweep's last run; OTLP off → the project read's endpoint is null. */

import { availableParallelism } from 'node:os';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { DEFAULT_OTLP } from '../src/config.ts';
import { systemOtlp } from '../src/otlp/stats.ts';
import { createRootSweeper } from '../src/otlp/sweep.ts';
import { SystemResponse } from '../src/read/schemas.ts';
import { call, makeApp, type TestApp } from './helpers/app.ts';
import { noLimit, seedKey } from './helpers/ingest.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

const ns = (msAgo: number): string => String(BigInt(Date.now() - msAgo) * 1_000_000n);
const span = (id: string, o: { trace?: string; parent?: string; attrs?: Record<string, string | number> } = {}) => ({
  traceId: o.trace ?? 'ab'.repeat(16), spanId: id, ...(o.parent ? { parentSpanId: o.parent } : {}), name: 'secret-span-name', startTimeUnixNano: ns(2_000), endTimeUnixNano: ns(1_000),
  attributes: Object.entries(o.attrs ?? {}).map(([key, v]) => ({ key, value: typeof v === 'number' ? { intValue: v } : { stringValue: v } })),
});

describeDb('OTLP stats: project read and System', () => {
  let db: TestDb;
  let t: TestApp;
  let key: string;
  beforeAll(async () => {
    db = await createTestDb();
    t = await makeApp(db, { logins: false }, { ingestBucket: noLimit() });
    key = (await seedKey(t.pool, 'pa')).key;
    await seedKey(t.pool, 'pz');
  }, 60_000);
  afterAll(async () => { await t.close(); await db.drop(); });

  const send = async (scope: string, spans: unknown[]): Promise<void> => {
    const r = await t.app.inject({ method: 'POST', url: '/otlp/v1/traces', headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
      payload: JSON.stringify({ resourceSpans: [{ scopeSpans: [{ scope: { name: scope }, spans }] }] }) });
    expect(r.statusCode).toBe(200);
  };

  it('counts on the project read and System; the System row matches its schema; a deleting project is hidden', async () => {
    await send('app', [
      span('00000000000000a1'),
      span('00000000000000b1', { trace: 'cd'.repeat(16), parent: '00000000000000ff', attrs: { 'gen_ai.input.messages': 'secret prompt' } }), // waits; prompt dropped (switch off)
      span('0000000000000000'), // invalid id → rejected
    ]);
    await send('steward', [span('00000000000000c1', { trace: 'ef'.repeat(16), attrs: { 'gen_ai.operation.name': 'invoke_agent', 'steward.run.id': '00000000000000c1' } })]);
    const read = await call(t.app, 'GET', '/api/projects/pa');
    expect(read.statusCode).toBe(200);
    expect(read.json().otlp).toEqual({
      enabled: true, endpoint: 'https://console.test/otlp', spansToday: 3, rejectedToday: { invalid: 1, projectCap: 0, installCap: 0 },
      contentDroppedToday: 1, attrsTooDeepToday: 0, sanitizedToday: 0, waitingForRoot: { spans: 1, costUsd: 0 }, stewardScopeSeen: true,
      caps: { spansPerDay: DEFAULT_OTLP.spansPerDay, spansPerDayFloor: DEFAULT_OTLP.spansPerDayFloor },
    });
    expect(read.body).not.toMatch(/secret-span-name|secret prompt/);

    const sys = await call(t.app, 'GET', '/api/system');
    expect(sys.statusCode).toBe(200);
    const parsed = SystemResponse.parse(sys.json());
    expect(parsed.otlp).toEqual({
      enabled: true, caps: { spansPerDay: DEFAULT_OTLP.spansPerDay, spansPerDayTotal: DEFAULT_OTLP.spansPerDayTotal, spansPerDayFloor: DEFAULT_OTLP.spansPerDayFloor },
      installToday: 3,
      projects: [{ projectId: 'pa', spans: 3, rejected: 1, rejectedProjectCap: 0, rejectedInstallCap: 0, costFallbacks: 0, attrsTooDeep: 0, contentDropped: 1, sanitized: 0, waitingForRoot: 1 }],
      rootSweep: { lastRun: null, lastError: null, waiting: null },
      decode: { workers: Math.max(1, Math.min(2, availableParallelism())), limitMb: 256, queued: 0, queueFull: 0, outOfMemory: 0 },
    });
    expect(sys.body).not.toMatch(/secret-span-name|secret prompt/);

    // the root sweep's last run (this instance's sweeper)
    const sw = createRootSweeper({ pool: t.pool });
    await sw.runOnce();
    const withSweep = await systemOtlp(t.pool, { config: DEFAULT_OTLP, now: new Date(), jobs: false, sweeper: sw });
    expect([typeof withSweep.rootSweep.lastRun, withSweep.rootSweep.lastError, withSweep.rootSweep.waiting]).toEqual(['string', null, 'jobs_off']);

    // a project being deleted leaves the System OTLP row
    await t.pool.query(`UPDATE projects SET deleting_at = now() WHERE id = 'pa'`);
    expect((await systemOtlp(t.pool, { config: DEFAULT_OTLP, now: new Date(), jobs: true, sweeper: null })).projects).toEqual([]);
    await t.pool.query(`UPDATE projects SET deleting_at = NULL WHERE id = 'pa'`);
  });

  it('OTLP off: the project read says so (endpoint null)', async () => {
    const off = await makeApp(db, { logins: false, otlp: { ...DEFAULT_OTLP, enabled: false } }, { ingestBucket: noLimit() });
    try {
      expect((await call(off.app, 'GET', '/api/projects/pz')).json().otlp).toMatchObject({ enabled: false, endpoint: null, spansToday: 0, stewardScopeSeen: false });
    } finally { await off.close(); }
  });
});
