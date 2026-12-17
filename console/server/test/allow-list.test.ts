/** A3 (routes half): with logins on, every registered route without credentials answers 401/403 unless it is on the
 *  allow-list (`GET /healthz`, `GET /readyz`, `POST /api/auth/{login, setup, accept-invite, reset}`); setup works only
 *  while no admin exists. */

import { afterAll, beforeAll, expect, it } from 'vitest';
import { call, makeApp, seedUser, type TestApp } from './helpers/app.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

const ALLOW = ['GET /healthz', 'GET /readyz', 'POST /api/auth/login', 'POST /api/auth/setup', 'POST /api/auth/accept-invite', 'POST /api/auth/reset'];

describeDb('A3: the unauthenticated allow-list', () => {
  let db: TestDb;
  let t: TestApp;
  beforeAll(async () => { db = await createTestDb(); t = await makeApp(db); });
  afterAll(async () => { await t.close(); await db.drop(); });

  it('every registered route without credentials: 401/403 unless allow-listed', async () => {
    await seedUser(t.pool, { email: 'admin@example.com', role: 'admin' });
    const routes = t.app.routeTable.filter((r) => r.method !== 'HEAD');
    expect(routes.length).toBeGreaterThan(20);
    const open: string[] = [];
    for (const r of routes) {
      const url = r.url.replace(':keyId', '0123456789abcdef').replace(':id', 'x');
      const res = await call(t.app, r.method, url, { body: {} });
      if (![401, 403].includes(res.statusCode)) open.push(`${r.method} ${r.url}`);
    }
    expect(open.sort()).toEqual([...ALLOW].sort());
  });

  it('setup is refused (409 ALREADY_CLAIMED) once an admin exists, before any token check', async () => {
    const r = await call(t.app, 'POST', '/api/auth/setup', { body: { token: 'x', email: 'a@b.c', name: 'A', password: 'long enough password' } });
    expect(r.statusCode).toBe(409);
    expect(r.json()).toMatchObject({ code: 'ALREADY_CLAIMED' });
  });
});
