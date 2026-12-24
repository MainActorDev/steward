/** The `evals` key scope (phase-8 plan D14, §13 item 17, §6.4): an admin creates a key of scope `ingest` (default, the
 *  released body) or `evals`; the keys list and the audit row carry the scope; an `evals` key is refused with the
 *  released `403 KEY_SCOPE` on every released `/v1` route (events, budget, approvals, agents), and a route that names
 *  `keyScope: 'evals'` refuses an `ingest` key with "create a key of scope evals". `POST /v1/evals` itself is tested
 *  in the 8.2 route tests (chunk B). */

import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { authenticateKey } from '../src/ingest/key-auth.ts';
import { HttpProblem } from '../src/http/problem.ts';
import { call, login, makeApp, seedUser, truncateAll, type TestApp } from './helpers/app.ts';
import { seedKey } from './helpers/ingest.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

describeDb('the evals key scope (D14)', () => {
  let db: TestDb;
  let t: TestApp;
  let admin: string;
  beforeAll(async () => { db = await createTestDb(); t = await makeApp(db); });
  afterEach(async () => { await truncateAll(t.pool); });
  afterAll(async () => { await t.close(); await db.drop(); });

  const signIn = async (): Promise<void> => {
    await seedUser(t.pool, { email: 'admin@example.com', role: 'admin' });
    admin = await login(t.app, 'admin@example.com');
    expect((await call(t.app, 'POST', '/api/projects', { cookie: admin, body: { id: 'app', name: 'app' } })).statusCode).toBe(201);
  };

  it('create: scope evals → an evals key; no scope → ingest (released body); another scope → 400; list and audit carry the scope', async () => {
    await signIn();
    const e = await call(t.app, 'POST', '/api/projects/app/keys', { cookie: admin, body: { label: 'ci evals', scope: 'evals' } });
    expect(e.statusCode, e.body).toBe(201);
    expect(e.json().key).toMatchObject({ label: 'ci evals', scope: 'evals' });
    const i = await call(t.app, 'POST', '/api/projects/app/keys', { cookie: admin, body: { label: 'app' } });
    expect(i.json().key.scope).toBe('ingest');
    // stage 9.3 made `serve` a scope (serve-keys.test.ts); a name outside the list is still refused
    const bad = await call(t.app, 'POST', '/api/projects/app/keys', { cookie: admin, body: { label: 'x', scope: 'otlp' } });
    expect(bad.statusCode).toBe(400);
    const list = (await call(t.app, 'GET', '/api/projects/app/keys', { cookie: admin })).json().keys as { label: string; scope: string }[];
    expect(list.map((k) => [k.label, k.scope])).toEqual([['ci evals', 'evals'], ['app', 'ingest']]);
    const audit = (await t.pool.query(`SELECT detail FROM audit_log WHERE action = 'key_created' ORDER BY id`)).rows.map((r: { detail: { scope: string } }) => r.detail.scope);
    expect(audit).toEqual(['evals', 'ingest']);
  });

  it('an evals key on every released /v1 route → 403 KEY_SCOPE (released text); the ingest key passes the key check', async () => {
    const ev = await seedKey(t.pool, 'pa', { scope: 'evals' });
    const ing = await seedKey(t.pool, 'pa');
    const routes: [string, string, unknown?][] = [
      ['POST', '/v1/events', { events: [] }],
      ['GET', '/v1/budget'],
      ['POST', '/v1/approvals', {}],
      ['GET', '/v1/approvals/0123456789abcdef'],
      ['DELETE', '/v1/approvals/0123456789abcdef'],
      ['GET', '/v1/agents/bot/aliases/prod'],
    ];
    for (const [method, url, body] of routes) {
      const headers = { authorization: `Bearer ${ev.key}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) };
      const r = await t.app.inject({ method: method as 'GET', url, headers, ...(body !== undefined ? { payload: JSON.stringify(body) } : {}) });
      expect(r.statusCode, `${method} ${url}`).toBe(403);
      expect(r.json(), `${method} ${url}`).toMatchObject({ code: 'KEY_SCOPE', detail: 'this key may not be used for ingest' });
      const ok = await t.app.inject({ method: method as 'GET', url, headers: { ...headers, authorization: `Bearer ${ing.key}` }, ...(body !== undefined ? { payload: JSON.stringify(body) } : {}) });
      expect(ok.statusCode, `${method} ${url} ingest`).not.toBe(403);
      expect(ok.statusCode, `${method} ${url} ingest`).not.toBe(401);
    }
  });

  it('a route that needs scope evals refuses an ingest key: 403 KEY_SCOPE "create a key of scope evals"; an evals key passes', async () => {
    const ev = await seedKey(t.pool, 'pa', { scope: 'evals' });
    const ing = await seedKey(t.pool, 'pa');
    const err = await authenticateKey(t.pool, `Bearer ${ing.key}`, 'evals').then(() => null, (e: unknown) => e);
    expect(err).toBeInstanceOf(HttpProblem);
    expect(err).toMatchObject({ status: 403, code: 'KEY_SCOPE', message: 'this key may not post eval runs; create a key of scope evals' });
    expect(await authenticateKey(t.pool, `Bearer ${ev.key}`, 'evals')).toEqual({ id: ev.keyId, projectId: 'pa' });
  });
});
