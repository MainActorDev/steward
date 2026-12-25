/** OTLP numbers on the project read (S1) and System (S6, S9) (phase-9 §6.5; stage 9.2), through the real routes:
 *  admitted, invalid, waiting, Steward-scope and dropped-content spans show up as counts (never names or text); the
 *  System row validates against the response schema, lists caps and today's install total, hides a project being
 *  deleted, and shows the root sweep's last run; OTLP off → the project read's endpoint is null. */

import { availableParallelism } from 'node:os';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { DEFAULT_OTLP } from '../src/config.ts';
import { systemOtlp } from '../src/otlp/stats.ts';
import { createRootSweeper } from '../src/otlp/sweep.ts';
import { ProjectOtlp, SystemResponse } from '../src/read/schemas.ts';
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

  const send = async (scope: string, spans: unknown[], resource?: Record<string, string>): Promise<void> => {
    const res = resource ? { resource: { attributes: Object.entries(resource).map(([k, v]) => ({ key: k, value: { stringValue: v } })) } } : {};
    const r = await t.app.inject({ method: 'POST', url: '/otlp/v1/traces', headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
      payload: JSON.stringify({ resourceSpans: [{ ...res, scopeSpans: [{ scope: { name: scope }, spans }] }] }) });
    expect(r.statusCode).toBe(200);
  };

  it('counts on the project read and System; the System row matches its schema; a deleting project is hidden', async () => {
    await send('app', [
      span('00000000000000a1'),
      span('00000000000000b1', { trace: 'cd'.repeat(16), parent: '00000000000000ff', attrs: { 'gen_ai.input.messages': 'secret prompt' } }), // waits; prompt dropped (switch off)
      span('0000000000000000'), // invalid id → rejected
    ]);
    // 9.4 (§21.11 gap 2): a resource naming another project is counted apart from invalid spans
    await send('app', [span('00000000000000d1'), span('00000000000000d2')], { 'steward.project.id': 'pz' });
    // 9.4 (gap 12): a priced usage row under the waiting placeholder (the writer prices from the table; set it by SQL)
    await t.pool.query(`INSERT INTO usage (project_id, span_id, trace_id, run_id, session_id, model, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, priced, ts, received_at, budgeted)
      VALUES ('pa', '00000000000000b2', '${'cd'.repeat(16)}', 'otlp:${'cd'.repeat(16)}', NULL, 'm', 1, 0, 0, 1, 0.0213, true, now(), now(), false)`);
    await send('steward', [span('00000000000000c1', { trace: 'ef'.repeat(16), attrs: { 'gen_ai.operation.name': 'invoke_agent', 'steward.run.id': '00000000000000c1' } })]);
    // 9.4 (owner ruling): its own read, `GET /api/projects/:id/otlp`; the project answer no longer carries it
    expect(Object.keys((await call(t.app, 'GET', '/api/projects/pa')).json())).toEqual(['project']);
    const read = await call(t.app, 'GET', '/api/projects/pa/otlp');
    expect(read.statusCode).toBe(200);
    expect(read.json()).toEqual({
      enabled: true, endpoint: 'https://console.test/otlp', spansToday: 3, rejectedToday: { invalid: 1, mismatch: 2, projectCap: 0, installCap: 0 },
      contentDroppedToday: 1, attrsTooDeepToday: 0, sanitizedToday: 0, waitingForRoot: { spans: 1, costUsd: 0.0213 }, stewardScopeSeen: true,
      caps: { spansPerDay: DEFAULT_OTLP.spansPerDay, spansPerDayTotal: DEFAULT_OTLP.spansPerDayTotal, spansPerDayFloor: DEFAULT_OTLP.spansPerDayFloor },
      installToday: 3, serviceNames: [],
    });
    expect(ProjectOtlp.parse(read.json())).toEqual(read.json());
    expect(read.body).not.toMatch(/secret-span-name|secret prompt/);

    const sys = await call(t.app, 'GET', '/api/system');
    expect(sys.statusCode).toBe(200);
    const parsed = SystemResponse.parse(sys.json());
    expect(parsed.otlp).toEqual({
      enabled: true, caps: { spansPerDay: DEFAULT_OTLP.spansPerDay, spansPerDayTotal: DEFAULT_OTLP.spansPerDayTotal, spansPerDayFloor: DEFAULT_OTLP.spansPerDayFloor },
      installToday: 3,
      projects: [{ projectId: 'pa', name: expect.any(String), spans: 3, rejectedInvalid: 1, rejectedMismatch: 2, rejectedProjectCap: 0, rejectedInstallCap: 0, costFallbacks: 0, attrsTooDeep: 0, contentDropped: 1, sanitized: 0, waitingForRoot: 1, waitingCostUsd: 0.0213 }],
      rootSweep: { lastRun: null, lastError: null, waiting: null, lastPass: null },
      decode: { workers: Math.max(1, Math.min(2, availableParallelism())), limitMb: 256, queued: 0, queueFull: 0, outOfMemory: 0 },
    });
    expect(sys.body).not.toMatch(/secret-span-name|secret prompt/);

    // the root sweep's last run (this instance's sweeper)
    const sw = createRootSweeper({ pool: t.pool });
    await sw.runOnce();
    const withSweep = await systemOtlp(t.pool, { config: DEFAULT_OTLP, now: new Date(), jobs: false, sweeper: sw });
    expect([typeof withSweep.rootSweep.lastRun, withSweep.rootSweep.lastError, withSweep.rootSweep.waiting]).toEqual(['string', null, 'jobs_off']);
    // 9.4 (gap 13): the pass's counts — the rootless span stays waiting, nothing to re-point
    expect(withSweep.rootSweep.lastPass).toEqual({ repointed: 0, stillWaiting: 1 });
    expect(parsed.otlp!.projects[0]!.name).toBe((await t.pool.query(`SELECT name FROM projects WHERE id = 'pa'`)).rows[0].name);

    // a project being deleted leaves the System OTLP row
    await t.pool.query(`UPDATE projects SET deleting_at = now() WHERE id = 'pa'`);
    expect((await systemOtlp(t.pool, { config: DEFAULT_OTLP, now: new Date(), jobs: true, sweeper: null })).projects).toEqual([]);
    await t.pool.query(`UPDATE projects SET deleting_at = NULL WHERE id = 'pa'`);
  });

  it('OTLP off: the project read says so (endpoint null)', async () => {
    const off = await makeApp(db, { logins: false, otlp: { ...DEFAULT_OTLP, enabled: false } }, { ingestBucket: noLimit() });
    try {
      expect((await call(off.app, 'GET', '/api/projects/pz/otlp')).json()).toMatchObject({ enabled: false, endpoint: null, spansToday: 0, stewardScopeSeen: false });
    } finally { await off.close(); }
  });
});
