/** Login throttling (done-when 6): the 6th failed login for one (IP, email) within 15 min and the 51st for one IP → 429
 *  with Retry-After, before any lookup or hash; X-Forwarded-For counts only from STEWARD_CONSOLE_TRUST_PROXY. */

import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { argon2Stats } from '../src/accounts/passwords.ts';
import { LoginThrottle } from '../src/http/throttle.ts';
import { call, makeApp, PASSWORD, seedUser, truncateAll, type TestApp } from './helpers/app.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

describe('LoginThrottle', () => {
  it('5 per (IP, email), 50 per IP, in a 15-minute window', () => {
    const th = new LoginThrottle();
    const t0 = 1_000_000;
    for (let i = 0; i < 5; i++) { expect(th.retryAfter('1.1.1.1', 'a@x', t0 + i)).toBeNull(); th.fail('1.1.1.1', 'a@x', t0 + i); }
    expect(th.retryAfter('1.1.1.1', 'A@X', t0 + 10)).toBe(900);
    expect(th.retryAfter('1.1.1.1', 'b@x', t0 + 10)).toBeNull();
    expect(th.retryAfter('2.2.2.2', 'a@x', t0 + 10)).toBeNull();
    expect(th.retryAfter('1.1.1.1', 'a@x', t0 + 15 * 60_000)).toBeNull();
    for (let i = 0; i < 45; i++) th.fail('1.1.1.1', `u${i}@x`, t0 + 100);
    expect(th.retryAfter('1.1.1.1', 'new@x', t0 + 200)).not.toBeNull();
    expect(th.retryAfter('3.3.3.3', 'new@x', t0 + 200)).toBeNull();
  });
});

describeDb('login throttling through the app', () => {
  let db: TestDb;
  let t: TestApp;
  let clock = new Date('2027-01-04T10:00:00Z');
  beforeAll(async () => { db = await createTestDb(); t = await makeApp(db, { trustProxy: ['10.0.0.0/8'] }, { now: () => clock, throttle: new LoginThrottle() }); });
  afterEach(async () => { await truncateAll(t.pool); });
  afterAll(async () => { await t.close(); await db.drop(); });

  const attempt = (email: string, password: string, o: { ip?: string; xff?: string } = {}) =>
    call(t.app, 'POST', '/api/auth/login', { body: { email, password }, remoteAddress: o.ip ?? '198.51.100.7', ...(o.xff ? { headers: { 'x-forwarded-for': o.xff } } : {}) });

  it('the 6th failed attempt for one (IP, email) → 429 with Retry-After, even with the right password, without hashing', async () => {
    await seedUser(t.pool, { email: 'm@example.com' });
    for (let i = 0; i < 5; i++) expect((await attempt('m@example.com', 'wrong password!!')).statusCode).toBe(401);
    const before = argon2Stats.calls;
    const r = await attempt('m@example.com', PASSWORD);
    expect(r.statusCode).toBe(429);
    expect(r.json()).toMatchObject({ code: 'RATE_LIMITED' });
    expect(Number(r.headers['retry-after'])).toBeGreaterThan(0);
    expect(argon2Stats.calls).toBe(before);
    expect((await attempt('m@example.com', PASSWORD, { ip: '198.51.100.8' })).statusCode).toBe(200);
    clock = new Date(clock.getTime() + 15 * 60_000 + 1);
    expect((await attempt('m@example.com', PASSWORD)).statusCode).toBe(200);
  });

  it('the 51st failed attempt from one IP (different emails) → 429', async () => {
    const ip = '198.51.100.20';
    for (let i = 0; i < 50; i++) expect((await attempt(`u${i}@example.com`, 'wrong password!!', { ip })).statusCode).toBe(401);
    expect((await attempt('another@example.com', 'wrong password!!', { ip })).statusCode).toBe(429);
  });

  it('X-Forwarded-For counts only when the peer is inside STEWARD_CONSOLE_TRUST_PROXY', async () => {
    await attempt('x@example.com', 'wrong password!!', { ip: '10.1.2.3', xff: '203.0.113.9' });
    await attempt('y@example.com', 'wrong password!!', { ip: '198.51.100.30', xff: '203.0.113.9' });
    const ips = (await t.pool.query<{ email_typed: string; ip: string }>('SELECT email_typed, host(ip) AS ip FROM login_events ORDER BY id')).rows;
    expect(ips).toEqual([{ email_typed: 'x@example.com', ip: '203.0.113.9' }, { email_typed: 'y@example.com', ip: '198.51.100.30' }]);
  });
});
