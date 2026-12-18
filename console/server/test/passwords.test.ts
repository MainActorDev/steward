/** Passwords (E2) and the auth body caps (E41, done-when 9). */

import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { argon2Sync, randomBytes } from 'node:crypto';
import { argon2Stats, hashPassword, verifyPassword } from '../src/accounts/passwords.ts';
import { call, login, makeApp, PASSWORD, seedUser, truncateAll, type TestApp } from './helpers/app.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

describe('Argon2id (E2)', () => {
  it('a PHC string with the OWASP parameters and a random salt; right and wrong passwords', async () => {
    const a = await hashPassword(PASSWORD);
    const b = await hashPassword(PASSWORD);
    expect(a).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$[A-Za-z0-9+/]{22}\$[A-Za-z0-9+/]{43}$/);
    expect(a).not.toBe(b);
    expect(await verifyPassword(PASSWORD, a)).toBe(true);
    expect(await verifyPassword(`${PASSWORD}!`, a)).toBe(false);
  });

  it('verify reads the parameters from the stored string (a hash made with other parameters still verifies)', async () => {
    const salt = randomBytes(16);
    const tag = argon2Sync('argon2id', { message: 'rotate me please', nonce: salt, memory: 12_288, passes: 3, parallelism: 1, tagLength: 32 });
    const b64 = (x: Buffer) => x.toString('base64').replace(/=+$/, '');
    const stored = `$argon2id$v=19$m=12288,t=3,p=1$${b64(salt)}$${b64(tag)}`;
    expect(await verifyPassword('rotate me please', stored)).toBe(true);
    expect(await verifyPassword('rotate me pleasE', stored)).toBe(false);
  });

  it('refuses unreadable or out-of-bounds strings without hashing', async () => {
    const n = argon2Stats.calls;
    for (const s of ['', 'plain', '$argon2i$v=19$m=19456,t=2,p=1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', '$argon2id$v=19$m=9999999,t=2,p=1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA']) {
      expect(await verifyPassword('x', s)).toBe(false);
    }
    expect(argon2Stats.calls).toBe(n);
  });
});

describeDb('auth body caps and password changes', () => {
  let db: TestDb;
  let t: TestApp;
  beforeAll(async () => { db = await createTestDb(); t = await makeApp(db); });
  afterEach(async () => { await truncateAll(t.pool); });
  afterAll(async () => { await t.close(); await db.drop(); });

  const loginRaw = (body: unknown) => call(t.app, 'POST', '/api/auth/login', { body });
  /** the body without its `requestId` (unique per request since stage 3.1, P19): the rest must be byte-identical */
  const sameBody = (r: { body: string }): string => r.body.replace(/,"requestId":"[^"]*"/, '');

  it('a 321-character email → 400 INVALID_REQUEST, no login_events row, no hash', async () => {
    const n = argon2Stats.calls;
    const r = await loginRaw({ email: `${'a'.repeat(309)}@example.com`, password: PASSWORD });
    expect(r.statusCode).toBe(400);
    expect(r.json()).toMatchObject({ code: 'INVALID_REQUEST' });
    expect(argon2Stats.calls).toBe(n);
    expect((await t.pool.query('SELECT 1 FROM login_events')).rowCount).toBe(0);
    expect((await loginRaw({ email: `${'a'.repeat(308)}@example.com`, password: PASSWORD })).statusCode).toBe(401);
  });

  it('a 1,025-character password → 400 with no Argon2 run', async () => {
    const n = argon2Stats.calls;
    expect((await loginRaw({ email: 'm@example.com', password: 'p'.repeat(1025) })).statusCode).toBe(400);
    expect(argon2Stats.calls).toBe(n);
  });

  it('an unknown email still costs exactly one verify and gets the same 401 body as a wrong password', async () => {
    await seedUser(t.pool, { email: 'm@example.com' });
    await loginRaw({ email: 'warm@example.com', password: 'x' }); // the dummy hash is made once, lazily
    const n = argon2Stats.calls;
    const unknown = await loginRaw({ email: 'nobody@example.com', password: PASSWORD });
    expect(argon2Stats.calls).toBe(n + 1);
    const wrong = await loginRaw({ email: 'm@example.com', password: 'not the password' });
    expect(unknown.statusCode).toBe(401);
    expect(sameBody(unknown)).toBe(sameBody(wrong));
  });

  it('a disabled user and a user who never set a password get the same 401', async () => {
    await seedUser(t.pool, { email: 'd@example.com', disabled: true });
    await seedUser(t.pool, { email: 'p@example.com', password: null });
    const wrong = await loginRaw({ email: 'zzz@example.com', password: PASSWORD });
    for (const email of ['d@example.com', 'p@example.com']) expect(sameBody(await loginRaw({ email, password: PASSWORD }))).toBe(sameBody(wrong));
  });

  it('a 2 MB body on an auth route → 413 BODY_TOO_LARGE (the auth routes take 16 KiB)', async () => {
    const r = await call(t.app, 'POST', '/api/auth/login', { raw: JSON.stringify({ email: 'm@example.com', password: 'x'.repeat(2_000_000) }) });
    expect(r.statusCode).toBe(413);
    expect(r.json()).toMatchObject({ code: 'BODY_TOO_LARGE' });
    expect((await call(t.app, 'POST', '/api/auth/login', { raw: JSON.stringify({ email: 'm@example.com', pad: 'x'.repeat(17_000) }) })).statusCode).toBe(413);
  });

  it('a member changes only their own password: current password required; their other sessions are deleted', async () => {
    const id = await seedUser(t.pool, { email: 'm@example.com' });
    const here = await login(t.app, 'm@example.com');
    const elsewhere = await login(t.app, 'm@example.com');
    const wrong = await call(t.app, 'POST', '/api/auth/password', { cookie: here, body: { currentPassword: 'not it', newPassword: 'a brand new password' } });
    expect(wrong.statusCode).toBe(400);
    const short = await call(t.app, 'POST', '/api/auth/password', { cookie: here, body: { currentPassword: PASSWORD, newPassword: 'short' } });
    expect(short.statusCode).toBe(400);
    const ok = await call(t.app, 'POST', '/api/auth/password', { cookie: here, body: { currentPassword: PASSWORD, newPassword: 'a brand new password' } });
    expect(ok.statusCode).toBe(204);
    expect((await call(t.app, 'GET', '/api/auth/me', { cookie: here })).statusCode).toBe(200);
    expect((await call(t.app, 'GET', '/api/auth/me', { cookie: elsewhere })).statusCode).toBe(401);
    const hash = (await t.pool.query('SELECT password_hash FROM users WHERE id = $1', [id])).rows[0].password_hash as string;
    expect(hash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    const other = await seedUser(t.pool, { email: 'o@example.com' });
    // no route takes another user's id for a password change; a member cannot PATCH users
    expect((await call(t.app, 'PATCH', `/api/users/${other}`, { cookie: here, body: { name: 'x' } })).statusCode).toBe(403);
  });
});
