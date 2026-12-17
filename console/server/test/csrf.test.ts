/** CSRF (done-when 5): a state-changing /api request passes only as application/json with Sec-Fetch-Site:
 *  same-origin, or, without that header, with Origin equal to STEWARD_CONSOLE_PUBLIC_URL's origin. */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkCsrf } from '../src/http/csrf.ts';
import { HttpProblem } from '../src/http/problem.ts';
import { call, login, makeApp, PUBLIC_URL, seedUser, type TestApp } from './helpers/app.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

const verdict = (method: string, headers: Record<string, string>): string => {
  try { checkCsrf(method, headers, PUBLIC_URL); return 'pass'; } catch (err) { return (err as HttpProblem).code; }
};

describe('checkCsrf', () => {
  const json = { 'content-type': 'application/json' };
  it.each([
    ['same-origin + JSON', { ...json, 'sec-fetch-site': 'same-origin' }, 'pass'],
    ['same-origin + JSON with charset', { 'content-type': 'application/json; charset=utf-8', 'sec-fetch-site': 'same-origin' }, 'pass'],
    ['Sec-Fetch-Site: none', { ...json, 'sec-fetch-site': 'none' }, 'CSRF'],
    ['Sec-Fetch-Site: same-site', { ...json, 'sec-fetch-site': 'same-site' }, 'CSRF'],
    ['Sec-Fetch-Site: cross-site', { ...json, 'sec-fetch-site': 'cross-site' }, 'CSRF'],
    ['cross-site even with the right Origin', { ...json, 'sec-fetch-site': 'cross-site', origin: PUBLIC_URL }, 'CSRF'],
    ['no Sec-Fetch-Site, Origin = public URL', { ...json, origin: PUBLIC_URL }, 'pass'],
    ['no Sec-Fetch-Site, another Origin', { ...json, origin: 'https://evil.example' }, 'CSRF'],
    ['no Sec-Fetch-Site, Origin with a trailing slash', { ...json, origin: `${PUBLIC_URL}/` }, 'CSRF'],
    ['no Sec-Fetch-Site, no Origin', { ...json }, 'CSRF'],
    ['text/plain (a form post)', { 'content-type': 'text/plain', 'sec-fetch-site': 'same-origin' }, 'CSRF'],
    ['form-urlencoded', { 'content-type': 'application/x-www-form-urlencoded', origin: PUBLIC_URL }, 'CSRF'],
    ['no content type', { 'sec-fetch-site': 'same-origin' }, 'CSRF'],
  ])('POST %s → %s', (_n, headers, want) => {
    expect(verdict('POST', headers)).toBe(want);
  });

  it('GET, HEAD and OPTIONS are not checked; PATCH and DELETE are', () => {
    for (const m of ['GET', 'HEAD', 'OPTIONS']) expect(verdict(m, {})).toBe('pass');
    for (const m of ['PATCH', 'DELETE', 'PUT']) expect(verdict(m, {})).toBe('CSRF');
  });
});

describeDb('CSRF through the app', () => {
  let db: TestDb;
  let t: TestApp;
  let admin: string;
  beforeAll(async () => {
    db = await createTestDb();
    t = await makeApp(db);
    await seedUser(t.pool, { email: 'admin@example.com', role: 'admin' });
    admin = await login(t.app, 'admin@example.com');
  });
  afterAll(async () => { await t.close(); await db.drop(); });

  it('403 CSRF before anything changes; the Origin fallback passes', async () => {
    const bad = await call(t.app, 'POST', '/api/projects', { cookie: admin, body: { id: 'a', name: 'A' }, headers: { 'sec-fetch-site': 'cross-site' } });
    expect(bad.statusCode).toBe(403);
    expect(bad.json()).toMatchObject({ code: 'CSRF' });
    expect((await t.pool.query('SELECT 1 FROM projects')).rowCount).toBe(0);
    const viaOrigin = await t.app.inject({ method: 'POST', url: '/api/projects', headers: { 'content-type': 'application/json', origin: PUBLIC_URL, cookie: `__Host-steward_session=${admin}` }, payload: { id: 'a', name: 'A' } });
    expect(viaOrigin.statusCode, viaOrigin.body).toBe(201);
  });

  it('the login form is covered too (login CSRF)', async () => {
    const r = await call(t.app, 'POST', '/api/auth/login', { body: { email: 'admin@example.com', password: 'correct horse battery staple' }, headers: { 'sec-fetch-site': 'none' } });
    expect(r.statusCode).toBe(403);
  });
});
