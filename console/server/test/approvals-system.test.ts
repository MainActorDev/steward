/** The System page's long-poll row and the ingest metrics (phase-6 plan §6.4, §13 done-when 11):
 *  - `/api/system` `longPolls { open, cap, perProjectCap, byProject }` from the waiter registry, caps from config;
 *  - the approval routes never reach the ingest metrics (a 25 s poll would otherwise read as a 25 s ack). */

import { afterAll, beforeAll, expect, it } from 'vitest';
import { call, makeApp, type TestApp } from './helpers/app.ts';
import { noLimit, seedKey } from './helpers/ingest.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';
import { SystemResponse } from '../src/read/schemas.ts';

describeDb('approvals on the System page and outside the ingest metrics', () => {
  let db: TestDb;
  let t: TestApp;
  const keys: Record<string, string> = {};
  beforeAll(async () => {
    db = await createTestDb();
    t = await makeApp(db, { logins: false, approvalWaits: { max: 7, perProject: 3 } }, { ingestBucket: noLimit() });
    for (const p of ['pa', 'pb']) keys[p] = (await seedKey(t.pool, p)).key;
  });
  afterAll(async () => { await t.close(); await db.drop(); });

  const v1 = (p: string, method: string, url: string, body?: unknown) => t.app.inject({
    method: method as 'GET', url, headers: { authorization: `Bearer ${keys[p]}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
    ...(body !== undefined ? { payload: JSON.stringify(body) } : {}),
  });
  let n = 0;
  const create = async (p: string): Promise<string> => {
    const r = await v1(p, 'POST', '/v1/approvals', { spanId: (0x7000 + ++n).toString(16).padStart(16, '0'), runId: 'b'.repeat(16), traceId: 'c'.repeat(32), tool: 't', args: '{}', argsRedactions: 0, argsTruncated: false, expiresInMs: 60_000 });
    expect(r.statusCode, r.body).toBe(201);
    return r.json().id as string;
  };

  it('longPolls: open against both caps, per project (busiest first); the approval routes leave the ingest metrics untouched', async () => {
    const before = t.app.ingestMetrics.summary().total;
    const polls: Promise<unknown>[] = [];
    for (const [p, k] of [['pa', 2], ['pb', 1]] as const) for (let i = 0; i < k; i++) { const id = await create(p); polls.push(v1(p, 'GET', `/v1/approvals/${id}?wait=5`)); }
    const end = Date.now() + 3_000;
    while (t.app.approvalWaiters.counts().open < 3 && Date.now() < end) await new Promise((r) => setTimeout(r, 10));
    const s = await call(t.app, 'GET', '/api/system');
    expect(s.statusCode, s.body).toBe(200);
    SystemResponse.parse(s.json());
    expect(s.json().longPolls).toEqual({ open: 3, cap: 7, perProjectCap: 3, byProject: [{ projectId: 'pa', open: 2 }, { projectId: 'pb', open: 1 }] });
    t.app.approvalWaiters.endAll('wake');
    await Promise.all(polls);
    const id = await create('pa');
    await v1('pa', 'DELETE', `/v1/approvals/${id}`);
    await v1('pa', 'GET', `/v1/approvals/${id}`);
    expect(t.app.ingestMetrics.summary().total).toEqual(before);
    expect((await call(t.app, 'GET', '/api/system')).json().longPolls).toMatchObject({ open: 0, byProject: [] });
  });
});
