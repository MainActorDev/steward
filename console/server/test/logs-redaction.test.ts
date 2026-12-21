/** Logs never hold a password, cookie, session id, token or key (done-when 12). The real bin runs with logins on through
 *  first start, setup, login, invite, reset and key creation; its whole stdout and stderr (pino and the claim writer)
 *  are scanned. The only secret allowed is the single claim-token line of the E33 writer, matched by its prefix. */

import { afterEach, expect, it } from 'vitest';
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { buildApp } from '../src/app.ts';
import { CLAIM_PREFIX } from '../src/accounts/claim-output.ts';
import { createPool } from '../src/db/pool.ts';
import { closedPort } from './helpers/net.ts';
import { login, seedUser, testConfig } from './helpers/app.ts';
import { createTestDb, describeDb } from './helpers/pg.ts';

const CWD = fileURLToPath(new URL('..', import.meta.url));
const children: ChildProcess[] = [];
afterEach(() => { for (const c of children.splice(0)) if (c.exitCode === null) c.kill('SIGKILL'); });

describeDb('logs carry no secrets', () => {
  it('the real bin: first start → setup → login → invite → accept → reset → key; only the claim line holds a secret', async () => {
    const db = await createTestDb({ migrated: false });
    try {
      const port = await closedPort();
      const base = `http://127.0.0.1:${port}`;
      const env = { PATH: process.env['PATH'] ?? '', HOME: process.env['HOME'] ?? '', DATABASE_URL: db.url, STEWARD_CONSOLE_LOGINS: 'on', STEWARD_CONSOLE_HOST: '127.0.0.1', STEWARD_CONSOLE_PORT: String(port), STEWARD_CONSOLE_PUBLIC_URL: base, STEWARD_CONSOLE_LOG_LEVEL: 'info' };
      const child = spawn(process.execPath, ['--import', 'tsx', 'bin/steward-console.ts'], { cwd: CWD, env, stdio: ['ignore', 'pipe', 'pipe'] });
      children.push(child);
      let out = '';
      child.stdout!.on('data', (b: Buffer) => { out += b.toString(); });
      child.stderr!.on('data', (b: Buffer) => { out += b.toString(); });
      const t0 = Date.now();
      while (!out.includes('Server listening at') && Date.now() - t0 < 20_000 && child.exitCode === null) await new Promise((r) => setTimeout(r, 50));
      expect(out).toContain('Server listening at');

      const claim = new RegExp(`^${CLAIM_PREFIX}([A-Za-z0-9_-]{43}) `, 'm').exec(out)![1]!;
      let cookie = '';
      const api = async (method: string, path: string, body?: unknown): Promise<{ status: number; json: any; setCookie: string | null }> => {
        const r = await fetch(`${base}${path}`, {
          method, headers: { ...(method === 'GET' ? {} : { 'content-type': 'application/json', origin: base }), ...(cookie ? { cookie: `__Host-steward_session=${cookie}` } : {}) },
          ...(method === 'GET' ? {} : { body: JSON.stringify(body ?? {}) }),
        });
        const text = await r.text();
        return { status: r.status, json: text ? JSON.parse(text) : null, setCookie: r.headers.get('set-cookie') };
      };
      const secrets: Record<string, string> = {};
      const adminPw = secrets['admin password'] = 'Admin-Password-Zebra-1';
      const userPw = secrets['user password'] = 'User-Password-Quokka-2';
      const resetPw = secrets['reset password'] = 'Reset-Password-Narwhal-3';

      expect((await api('POST', '/api/auth/setup', { token: claim, email: 'owner@example.com', name: 'Owner', password: adminPw })).status).toBe(201);
      const li = await api('POST', '/api/auth/login', { email: 'owner@example.com', password: adminPw });
      expect(li.status).toBe(200);
      cookie = secrets['session cookie'] = /__Host-steward_session=([^;]+)/.exec(li.setCookie!)![1]!;
      secrets['session id (sha256 hex)'] = createHash('sha256').update(cookie).digest('hex');
      await api('POST', '/api/auth/login', { email: 'owner@example.com', password: `${adminPw}-wrong` });
      const inv = await api('POST', '/api/users', { email: 'member@example.com', name: 'Member' });
      expect(inv.status).toBe(201);
      secrets['invite token'] = /#token=(.+)$/.exec(inv.json.invite.url)![1]!;
      expect((await api('POST', '/api/auth/accept-invite', { token: secrets['invite token'], password: userPw })).status).toBe(204);
      const { stdout: cliOut } = await promisify(execFile)(process.execPath, ['--import', 'tsx', 'bin/steward-console.ts', 'admin', 'reset', 'member@example.com'], { cwd: CWD, env, timeout: 15_000 });
      secrets['reset token'] = /#token=(\S+)/.exec(cliOut)![1]!;
      expect((await api('POST', '/api/auth/reset', { token: secrets['reset token'], password: resetPw })).status).toBe(204);
      expect((await api('POST', '/api/projects', { id: 'app', name: 'App' })).status).toBe(201);
      const key = await api('POST', '/api/projects/app/keys', { label: 'ci' });
      expect(key.status).toBe(201);
      secrets['project key'] = key.json.secret;
      secrets['project key secret'] = key.json.secret.slice(21);
      expect((await api('POST', '/api/auth/logout')).status).toBe(204);

      const exited = new Promise<void>((r) => child.once('exit', () => r()));
      child.kill('SIGTERM');
      await exited;

      for (const [what, value] of Object.entries(secrets)) expect(out.includes(value), `${what} found in the log`).toBe(false);
      const claimLines = out.split('\n').filter((l) => l.includes(claim));
      expect(claimLines).toHaveLength(1);
      expect(claimLines[0]!.startsWith(CLAIM_PREFIX)).toBe(true);
      expect(out.split('\n').filter((l) => l.startsWith(CLAIM_PREFIX))).toHaveLength(1);
      // a second start with an admin prints no token
    } finally {
      await db.drop();
    }
  }, 60_000);

  it('a route that logs its request headers: cookie and set-cookie are redacted', async () => {
    const db = await createTestDb();
    const pool = createPool(db.url, { max: 2 });
    const lines: string[] = [];
    const app = buildApp({ config: testConfig(db, { logLevel: 'info' }), pool, logStream: { write: (l) => { lines.push(l); } } });
    app.get('/debug-headers', async (req, reply) => { req.log.info({ headers: req.headers }, 'headers'); reply.header('set-cookie', 'x=leaked-set-cookie'); req.log.info({ headers: reply.getHeaders() }, 'reply headers'); return {}; });
    try {
      await app.ready();
      await seedUser(pool, { email: 'm@example.com' });
      const cookie = await login(app, 'm@example.com');
      await app.inject({ url: '/debug-headers', headers: { cookie: `__Host-steward_session=${cookie}`, authorization: 'Bearer stw_secret' } });
      const text = lines.join('');
      expect(text).toContain('"msg":"headers"');
      expect(text).not.toContain(cookie);
      expect(text).not.toContain('stw_secret');
      expect(text).not.toContain('leaked-set-cookie');
    } finally {
      await app.close(); await pool.end(); await db.drop();
    }
  });

  // stage 4.2 (K20, N3): a database error that reaches the error handler is logged by its code only — a failed cast's
  // primary message quotes its input, and a raised error's DETAIL can hold a stored value
  it('database errors in any route: logged by SQLSTATE code only, never message or detail', async () => {
    const db = await createTestDb();
    const pool = createPool(db.url, { max: 2 });
    const lines: string[] = [];
    const app = buildApp({ config: testConfig(db, { logLevel: 'trace' }), pool, logStream: { write: (l) => { lines.push(l); } } });
    const PLANT = 'planted-cast-value-3e9a';
    app.get('/debug-cast', async () => (await pool.query('SELECT $1::integer AS n', [PLANT])).rows);
    app.get('/debug-detail', async () => (await pool.query(`DO $$ BEGIN RAISE EXCEPTION 'x' USING DETAIL = '${PLANT}-detail'; END $$`)).rows);
    try {
      await app.ready();
      expect((await app.inject({ url: '/debug-cast' })).statusCode).toBe(500);
      expect((await app.inject({ url: '/debug-detail' })).statusCode).toBe(500);
      const text = lines.join('');
      expect(text).toContain('"code":"22P02"');
      expect(text).toContain('"code":"P0001"');
      expect(text).not.toContain(PLANT);
    } finally {
      await app.close(); await pool.end(); await db.drop();
    }
  });
});
