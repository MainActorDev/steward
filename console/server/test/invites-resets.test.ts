/** Invites (24 h) and resets (1 h) work once (done-when 8); `steward-console admin reset <email>` prints the link. */

import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { adminReset } from '../src/cli.ts';
import { call, login, makeApp, PUBLIC_URL, seedUser, truncateAll, type TestApp } from './helpers/app.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

const NEW_PW = 'a brand new password';
const tokenOf = (url: string): string => /#token=([A-Za-z0-9_-]{43})$/.exec(url)![1]!;
const CWD = fileURLToPath(new URL('..', import.meta.url));

describeDb('invites and resets', () => {
  let db: TestDb;
  let t: TestApp;
  let clock = new Date('2027-01-04T10:00:00Z');
  let admin: string;
  beforeAll(async () => { db = await createTestDb(); t = await makeApp(db, {}, { now: () => clock }); });
  afterEach(async () => { await truncateAll(t.pool); clock = new Date('2027-01-04T10:00:00Z'); });
  afterAll(async () => { await t.close(); await db.drop(); });

  async function invite(email: string): Promise<{ id: string; url: string }> {
    await seedUser(t.pool, { email: 'admin@example.com', role: 'admin' });
    admin = await login(t.app, 'admin@example.com');
    const r = await call(t.app, 'POST', '/api/users', { cookie: admin, body: { email, name: 'New Person' } });
    expect(r.statusCode, r.body).toBe(201);
    return { id: r.json().user.id, url: r.json().invite.url };
  }
  const accept = (token: string, password = NEW_PW) => call(t.app, 'POST', '/api/auth/accept-invite', { body: { token, password } });
  const reset = (token: string, password = NEW_PW) => call(t.app, 'POST', '/api/auth/reset', { body: { token, password } });
  const env = { DATABASE_URL: '', STEWARD_CONSOLE_LOGINS: 'on', STEWARD_CONSOLE_PUBLIC_URL: PUBLIC_URL };

  it('an invite link works once; the user can then sign in; a second use → 410', async () => {
    const { url } = await invite('new@example.com');
    expect(url).toMatch(/^https:\/\/console\.test\/invite#token=[A-Za-z0-9_-]{43}$/);
    const r = await t.pool.query('SELECT expires_at FROM invites');
    expect(r.rows[0].expires_at.getTime()).toBe(clock.getTime() + 24 * 3_600_000);
    expect((await accept(tokenOf(url))).statusCode).toBe(204);
    const again = await accept(tokenOf(url));
    expect(again.statusCode).toBe(410);
    expect(again.json()).toMatchObject({ code: 'TOKEN_USED_OR_EXPIRED' });
    await login(t.app, 'new@example.com', NEW_PW);
    const actions = (await t.pool.query('SELECT action FROM audit_log ORDER BY id')).rows.map((x) => x.action);
    expect(actions).toEqual(['user_created', 'invite_issued', 'invite_accepted']);
  });

  it('an invite older than 24 h → 410; a password under 12 characters → 400', async () => {
    const { url } = await invite('new@example.com');
    expect((await accept(tokenOf(url), 'short')).statusCode).toBe(400);
    clock = new Date(clock.getTime() + 24 * 3_600_000 + 1);
    expect((await accept(tokenOf(url))).statusCode).toBe(410);
  });

  it('an invite for an email that exists (any case) → 409 EMAIL_TAKEN', async () => {
    await invite('new@example.com');
    const r = await call(t.app, 'POST', '/api/users', { cookie: admin, body: { email: 'NEW@example.com', name: 'Dup' } });
    expect(r.statusCode).toBe(409);
    expect(r.json()).toMatchObject({ code: 'EMAIL_TAKEN' });
  });

  it('re-inviting a pending user replaces the old link; an active user → 409 ALREADY_ACTIVE', async () => {
    const { id, url } = await invite('new@example.com');
    const r = await call(t.app, 'POST', `/api/users/${id}/invite`, { cookie: admin });
    expect(r.statusCode).toBe(200);
    expect((await accept(tokenOf(url))).statusCode).toBe(410);
    expect((await accept(tokenOf(r.json().invite.url))).statusCode).toBe(204);
    const active = await call(t.app, 'POST', `/api/users/${id}/invite`, { cookie: admin });
    expect(active.statusCode).toBe(409);
    expect(active.json()).toMatchObject({ code: 'ALREADY_ACTIVE' });
  });

  it('admin reset: the link (1 h) works once and signs the user out everywhere; unknown email → exit 1', async () => {
    clock = new Date(); // the CLI stamps with the wall clock
    await seedUser(t.pool, { email: 'm@example.com' });
    const session = await login(t.app, 'm@example.com');
    const out: string[] = [];
    expect(await adminReset('M@example.com', { ...env, DATABASE_URL: db.url }, (s) => out.push(s))).toBe(0);
    const url = /https:\/\/console\.test\/reset#token=[A-Za-z0-9_-]{43}/.exec(out.join(''))![0];
    const row = (await t.pool.query('SELECT created_by_label FROM reset_tokens')).rows[0];
    expect(row.created_by_label).toBe('cli');
    expect((await reset(tokenOf(url))).statusCode).toBe(204);
    expect((await reset(tokenOf(url))).statusCode).toBe(410);
    expect((await call(t.app, 'GET', '/api/auth/me', { cookie: session })).statusCode).toBe(401);
    await login(t.app, 'm@example.com', NEW_PW);
    expect((await t.pool.query("SELECT actor_label FROM audit_log WHERE action = 'password_reset_issued'")).rows).toEqual([{ actor_label: 'cli' }]);
    expect(await adminReset('nobody@example.com', { ...env, DATABASE_URL: db.url }, () => undefined)).toBe(1);
  });

  it('a reset link older than 1 h → 410', async () => {
    await seedUser(t.pool, { email: 'm@example.com' });
    const out: string[] = [];
    await adminReset('m@example.com', { ...env, DATABASE_URL: db.url }, (s) => out.push(s));
    // adminReset stamps with the wall clock; move the app clock past its expiry
    const exp = (await t.pool.query('SELECT expires_at FROM reset_tokens')).rows[0].expires_at as Date;
    clock = new Date(exp.getTime() + 1);
    expect((await reset(tokenOf(/https:\S+/.exec(out.join(''))![0]))).statusCode).toBe(410);
  });

  it('a user who never accepted their invite can be reset by the CLI (the real bin) and then sign in', async () => {
    clock = new Date(); // the CLI stamps with the wall clock
    await invite('pending@example.com');
    const { stdout } = await promisify(execFile)(process.execPath, ['--import', 'tsx', 'bin/steward-console.ts', 'admin', 'reset', 'pending@example.com'], {
      cwd: CWD, env: { PATH: process.env['PATH'] ?? '', ...env, DATABASE_URL: db.url }, timeout: 15_000,
    });
    const url = /https:\/\/console\.test\/reset#token=[A-Za-z0-9_-]{43}/.exec(stdout)![0];
    expect((await reset(tokenOf(url))).statusCode).toBe(204);
    await login(t.app, 'pending@example.com', NEW_PW);
  });
});
