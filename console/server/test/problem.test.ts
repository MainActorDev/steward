/** Problem JSON and caching headers (phase-3 plan §9.2 done-when 7, P19): one problem from each of the four places
 *  problems are sent carries `requestId` equal to the response's `x-request-id`; every `/api` answer says
 *  `cache-control: no-store` (the live stream: `no-store, no-transform`, `live.test.ts`). */

import { afterAll, beforeAll, expect, it } from 'vitest';
import { call, login, makeApp, seedUser, type TestApp } from './helpers/app.ts';
import { postEvents } from './helpers/ingest.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

describeDb('problems carry requestId; /api is no-store', () => {
  let db: TestDb;
  let t: TestApp;
  let cookie: string;
  beforeAll(async () => {
    db = await createTestDb();
    t = await makeApp(db, {}, { liveMaxStreams: 0 });
    await seedUser(t.pool, { email: 'm@example.com' });
    cookie = await login(t.app, 'm@example.com');
  });
  afterAll(async () => { await t.close(); await db.drop(); });

  it('the four sources: an /api route, /v1/events, an unknown URL, the live route\'s refusal', async () => {
    const answers = {
      api: await call(t.app, 'GET', '/api/projects/nope/runs', { cookie }),
      v1: await postEvents(t.app, null, [{}]),
      unknown: await call(t.app, 'GET', '/nope'),
      live: await call(t.app, 'GET', '/api/live', { cookie }),
    };
    const want = { api: [404, 'NOT_FOUND'], v1: [401, null], unknown: [404, 'NOT_FOUND'], live: [503, 'LIVE_STREAMS_FULL'] } as const;
    for (const [name, r] of Object.entries(answers)) {
      const [status, code] = want[name as keyof typeof want];
      expect(r.statusCode, name).toBe(status);
      expect(r.headers['content-type'], name).toMatch(/^application\/problem\+json/);
      const id = r.headers['x-request-id'];
      expect(typeof id, name).toBe('string');
      expect(r.json(), name).toMatchObject({ ...(code ? { code } : {}), status, requestId: id });
    }
    expect(answers.live.headers['retry-after']).toBe('10');
    expect(new Set(Object.values(answers).map((r) => r.headers['x-request-id'])).size).toBe(4);
  });

  it('every /api answer, success or refusal, says cache-control: no-store; every answer has x-request-id', async () => {
    for (const [url, c] of [['/api/projects', cookie], ['/api/system', cookie], ['/api/auth/me', null], ['/api/projects/x/usage', cookie], ['/api/live', cookie]] as const) {
      const r = await call(t.app, 'GET', url, { cookie: c });
      expect(r.headers['cache-control'], url).toBe('no-store');
      expect(r.headers['x-request-id'], url).toBeTruthy();
    }
    const h = await call(t.app, 'GET', '/healthz');
    expect(h.headers['x-request-id']).toBeTruthy();
  });
});
