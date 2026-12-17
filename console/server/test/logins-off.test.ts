/** Logins off (done-when 7, E9): `/api` acts as `local` without a cookie; a non-loopback Host on /api → 421; `/v1`
 *  and the health routes are not Host-checked. */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.ts';
import { createPool } from '../src/db/pool.ts';
import { isLoopbackHostHeader } from '../src/http/local-host.ts';
import type { Pool } from 'pg';
import { call, testConfig } from './helpers/app.ts';
import { genEvents, postEvents, seedKey } from './helpers/ingest.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

describe('isLoopbackHostHeader (port 7430)', () => {
  it.each(['localhost', 'localhost:7430', 'LOCALHOST:7430', 'app.localhost', 'a.b.localhost:7430', '127.0.0.1', '127.0.0.2', '127.255.255.255:7430', '[::1]', '[::1]:7430'])('%s passes', (h) => {
    expect(isLoopbackHostHeader(h, 7430)).toBe(true);
  });
  it.each([undefined, '', 'evil.example', 'evil.example:7430', 'localhost:9999', 'localhost.evil.example', '.localhost', 'evillocalhost', '128.0.0.1', '127.0.0.256', '0.0.0.0', '[::2]', '[::ffff:127.0.0.1]', '127.0.0.1:7430:1', 'user@localhost'])('%s → refused', (h) => {
    expect(isLoopbackHostHeader(h, 7430)).toBe(false);
  });
});

describeDb('logins off through the app', () => {
  let db: TestDb;
  let app: FastifyInstance;
  let pool: Pool;
  beforeAll(async () => {
    db = await createTestDb();
    pool = createPool(db.url, { max: 3 });
    app = buildApp({ config: testConfig(db, { logins: false, publicUrl: 'http://127.0.0.1:7430' }), pool });
    app.addHook('onClose', async () => { await pool.end(); });
    await app.ready();
  });
  afterAll(async () => { await app.close(); await db.drop(); });

  it('/api works as the local actor without a cookie; changes are audited as "local (logins off)"', async () => {
    const me = await call(app, 'GET', '/api/auth/me');
    expect(me.json()).toEqual({ logins: false, actor: { kind: 'local', label: 'local (logins off)', role: 'admin' }, user: null });
    const r = await call(app, 'POST', '/api/projects', { body: { id: 'local-app', name: 'Local' } });
    expect(r.statusCode, r.body).toBe(201);
    const a = await app.inject({ url: '/api/audit', headers: { host: 'localhost:7430' } });
    expect(a.json().entries[0]).toMatchObject({ action: 'project_created', actorLabel: 'local (logins off)' });
  });

  it.each(['evil.example:7430', 'evil.example', 'localhost:9999'])('/api with Host %s → 421 MISDIRECTED', async (host) => {
    const r = await call(app, 'GET', '/api/projects', { headers: { host } });
    expect(r.statusCode).toBe(421);
    expect(r.json()).toMatchObject({ code: 'MISDIRECTED' });
  });

  it.each(['localhost:7430', 'app.localhost', '127.0.0.2', '[::1]:7430'])('/api with Host %s passes', async (host) => {
    expect((await call(app, 'GET', '/api/projects', { headers: { host } })).statusCode).toBe(200);
  });

  it('/v1 and the health routes are not Host-checked: /v1/events with a valid key and Host: evil.example is stored (200)', async () => {
    const { key } = await seedKey(pool, 'local-app');
    const [ev] = await genEvents(1, 1, 'local-app');
    const v1 = await postEvents(app, key, [ev], { headers: { host: 'evil.example' } });
    expect(v1.statusCode, v1.body).toBe(200);
    expect((await pool.query('SELECT count(*)::int AS n FROM spans')).rows[0].n).toBe(1);
    expect((await app.inject({ url: '/healthz', headers: { host: 'evil.example' } })).statusCode).toBe(200);
  });

  it('the account routes say logins are off', async () => {
    for (const url of ['/api/auth/login', '/api/auth/setup', '/api/auth/accept-invite', '/api/auth/reset']) {
      const r = await call(app, 'POST', url, { body: {} });
      expect(r.statusCode, url).toBe(400);
      expect(r.json().detail).toMatch(/logins are off/);
    }
  });

  it('CSRF still applies with logins off (a cross-site page cannot post to the local Console)', async () => {
    const r = await call(app, 'POST', '/api/projects', { body: { id: 'x', name: 'X' }, headers: { 'sec-fetch-site': 'cross-site' } });
    expect(r.statusCode).toBe(403);
  });
});
