/** Sessions (done-when 4): the cookie's attributes, SHA-256 storage, the 7-day sliding expiry written at most once a
 *  minute, a new session at every login, logout, disabled users and "sign out everyone". */

import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { call, login, makeApp, seedUser, sessionCookie, truncateAll, type TestApp } from './helpers/app.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

const DAY = 86_400_000;

describeDb('sessions', () => {
  let db: TestDb;
  let t: TestApp;
  let clock = new Date('2027-01-04T10:00:00Z');
  beforeAll(async () => { db = await createTestDb(); t = await makeApp(db, {}, { now: () => clock }); });
  afterEach(async () => { await truncateAll(t.pool); clock = new Date('2027-01-04T10:00:00Z'); });
  afterAll(async () => { await t.close(); await db.drop(); });

  const me = (cookie: string | null) => call(t.app, 'GET', '/api/auth/me', { cookie });

  it('login sets __Host-steward_session (Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=604800); only its SHA-256 is stored', async () => {
    await seedUser(t.pool, { email: 'm@example.com' });
    const r = await call(t.app, 'POST', '/api/auth/login', { body: { email: 'M@Example.com', password: 'correct horse battery staple' } });
    expect(r.statusCode, r.body).toBe(200);
    const header = String(r.headers['set-cookie']);
    expect(header).toMatch(/^__Host-steward_session=[A-Za-z0-9_-]{43}; Max-Age=604800; Path=\/; HttpOnly; Secure; SameSite=Lax$/);
    const value = sessionCookie(r)!;
    const rows = (await t.pool.query<{ id: Buffer; expires_at: Date }>('SELECT id, expires_at FROM sessions')).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]!.id.equals(createHash('sha256').update(value).digest())).toBe(true);
    expect(rows[0]!.expires_at.getTime()).toBe(clock.getTime() + 7 * DAY);
    expect((await me(value)).json()).toMatchObject({ logins: true, actor: { kind: 'user', role: 'member' }, user: { email: 'm@example.com' } });
  });

  it('sliding expiry: written at most once a minute, the cookie re-sent when it is; 7 idle days → 401', async () => {
    await seedUser(t.pool, { email: 'm@example.com' });
    const c = await login(t.app, 'm@example.com');
    clock = new Date(clock.getTime() + 30_000);
    const early = await me(c);
    expect(early.statusCode).toBe(200);
    expect(early.headers['set-cookie']).toBeUndefined();
    clock = new Date(clock.getTime() + 60_000);
    const later = await me(c);
    expect(String(later.headers['set-cookie'])).toContain('Max-Age=604800');
    const row = (await t.pool.query<{ last_seen_at: Date; expires_at: Date }>('SELECT last_seen_at, expires_at FROM sessions')).rows[0]!;
    expect(row.last_seen_at.getTime()).toBe(clock.getTime());
    expect(row.expires_at.getTime()).toBe(clock.getTime() + 7 * DAY);
    clock = new Date(clock.getTime() + 7 * DAY + 1000);
    expect((await me(c)).statusCode).toBe(401);
  });

  it('every login makes a new session and deletes the one the old cookie named', async () => {
    await seedUser(t.pool, { email: 'm@example.com' });
    const first = await login(t.app, 'm@example.com');
    const second = await login(t.app, 'm@example.com', undefined, { cookie: first });
    expect(second).not.toBe(first);
    expect((await me(first)).statusCode).toBe(401);
    expect((await me(second)).statusCode).toBe(200);
    expect((await t.pool.query('SELECT 1 FROM sessions')).rowCount).toBe(1);
  });

  it('logout deletes the session and clears the cookie', async () => {
    await seedUser(t.pool, { email: 'm@example.com' });
    const c = await login(t.app, 'm@example.com');
    const r = await call(t.app, 'POST', '/api/auth/logout', { cookie: c });
    expect(r.statusCode).toBe(204);
    expect(String(r.headers['set-cookie'])).toMatch(/^__Host-steward_session=; Max-Age=0; Path=\/; HttpOnly; Secure; SameSite=Lax$/);
    expect((await me(c)).statusCode).toBe(401);
    expect((await t.pool.query('SELECT 1 FROM sessions')).rowCount).toBe(0);
  });

  it('disabling a user deletes their sessions; enabling does not bring them back', async () => {
    await seedUser(t.pool, { email: 'admin@example.com', role: 'admin' });
    const id = await seedUser(t.pool, { email: 'm@example.com' });
    const admin = await login(t.app, 'admin@example.com');
    const m1 = await login(t.app, 'm@example.com');
    const m2 = await login(t.app, 'm@example.com');
    const r = await call(t.app, 'PATCH', `/api/users/${id}`, { cookie: admin, body: { disabled: true } });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json().user).toMatchObject({ disabled: true });
    expect((await t.pool.query('SELECT 1 FROM sessions WHERE user_id = $1', [id])).rowCount).toBe(0);
    expect((await me(m1)).statusCode).toBe(401);
    expect((await me(m2)).statusCode).toBe(401);
    expect((await call(t.app, 'POST', '/api/auth/login', { body: { email: 'm@example.com', password: 'correct horse battery staple' } })).statusCode).toBe(401);
    expect((await call(t.app, 'PATCH', `/api/users/${id}`, { cookie: admin, body: { disabled: false } })).json().user).toMatchObject({ disabled: false });
    expect((await me(m1)).statusCode).toBe(401);
  });

  it('"sign out everyone" deletes every session, the caller\'s too', async () => {
    await seedUser(t.pool, { email: 'admin@example.com', role: 'admin' });
    await seedUser(t.pool, { email: 'm@example.com' });
    const admin = await login(t.app, 'admin@example.com');
    const m = await login(t.app, 'm@example.com');
    const r = await call(t.app, 'POST', '/api/sessions/revoke-all', { cookie: admin });
    expect(r.json()).toEqual({ deleted: 2 });
    expect((await me(admin)).statusCode).toBe(401);
    expect((await me(m)).statusCode).toBe(401);
  });

  it('the last enabled admin cannot be demoted or disabled (409 LAST_ADMIN); with two admins one can go', async () => {
    const a = await seedUser(t.pool, { email: 'admin@example.com', role: 'admin' });
    const admin = await login(t.app, 'admin@example.com');
    for (const body of [{ role: 'member' }, { disabled: true }]) {
      const r = await call(t.app, 'PATCH', `/api/users/${a}`, { cookie: admin, body });
      expect(r.statusCode).toBe(409);
      expect(r.json()).toMatchObject({ code: 'LAST_ADMIN' });
    }
    const b = await seedUser(t.pool, { email: 'b@example.com', role: 'admin' });
    expect((await call(t.app, 'PATCH', `/api/users/${b}`, { cookie: admin, body: { role: 'member' } })).statusCode).toBe(200);
    expect((await call(t.app, 'PATCH', `/api/users/${a}`, { cookie: admin, body: { role: 'member' } })).statusCode).toBe(409);
  });
});
