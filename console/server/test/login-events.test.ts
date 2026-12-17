/** login_events (done-when 13, E28): one row per login, failed login and logout with the E28 fields; a flood adds at
 *  most what the throttle admits; no row holds a password. */

import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { call, login, makeApp, PASSWORD, seedUser, truncateAll, type TestApp } from './helpers/app.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

describeDb('login_events', () => {
  let db: TestDb;
  let t: TestApp;
  beforeAll(async () => { db = await createTestDb(); t = await makeApp(db); });
  afterEach(async () => { await truncateAll(t.pool); });
  afterAll(async () => { await t.close(); await db.drop(); });

  it('a login, a failed login and a logout each write one row with the E28 fields', async () => {
    const id = await seedUser(t.pool, { email: 'm@example.com' });
    await call(t.app, 'POST', '/api/auth/login', { body: { email: 'M@example.com', password: 'wrong password!' }, remoteAddress: '198.51.100.5' });
    await call(t.app, 'POST', '/api/auth/login', { body: { email: 'ghost@example.com', password: 'wrong password!' }, remoteAddress: '198.51.100.5' });
    const c = await login(t.app, 'm@example.com', PASSWORD, { remoteAddress: '198.51.100.5' });
    await call(t.app, 'POST', '/api/auth/logout', { cookie: c, remoteAddress: '198.51.100.5' });
    const rows = (await t.pool.query('SELECT outcome, user_id, email_typed, host(ip) AS ip, request_id, at FROM login_events ORDER BY id')).rows;
    expect(rows.map(({ outcome, user_id, email_typed, ip }) => ({ outcome, user_id, email_typed, ip }))).toEqual([
      { outcome: 'login_failed', user_id: id, email_typed: 'M@example.com', ip: '198.51.100.5' },
      { outcome: 'login_failed', user_id: null, email_typed: 'ghost@example.com', ip: '198.51.100.5' },
      { outcome: 'login', user_id: id, email_typed: 'm@example.com', ip: '198.51.100.5' },
      { outcome: 'logout', user_id: id, email_typed: null, ip: '198.51.100.5' },
    ]);
    for (const r of rows) {
      expect(r.request_id).toMatch(/^[0-9a-f-]{36}$/);
      expect(r.at).toBeInstanceOf(Date);
    }
    expect(new Set(rows.map((r) => r.request_id)).size).toBe(4);
  });

  it('200 failed attempts from one IP with 200 different emails add at most 50 rows; no row holds a password', async () => {
    for (let i = 0; i < 200; i++) await call(t.app, 'POST', '/api/auth/login', { body: { email: `u${i}@example.com`, password: `secret-password-${i}` }, remoteAddress: '203.0.113.50' });
    const all = (await t.pool.query('SELECT * FROM login_events')).rows;
    expect(all).toHaveLength(50);
    const text = JSON.stringify(all);
    expect(text).not.toMatch(/secret-password/);
  });
});
