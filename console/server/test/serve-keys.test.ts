/** The `serve` key scope (phase-9 plan §3 item 8, D13, D14, §6.5 "key create accepts `scope: 'serve'`", §13b; stage
 *  9.3): an admin creates, lists and revokes a `serve` key on the released keys routes (audited as today, members may
 *  not); a `serve` key is refused `403 KEY_SCOPE` with D14's text by every `/v1` route and by `/otlp` (whatever scope
 *  the route takes), and the refusal writes nothing for the key; `/api` ignores keys (p13). The `ingest` and `evals`
 *  refusal texts stay the released ones. `POST /v1/serve/authorize` itself: `serve-authorize.test.ts`. */

import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { DEFAULT_OTLP } from '../src/config.ts';
import { authenticateKey, SERVE_KEY_REFUSAL } from '../src/ingest/key-auth.ts';
import { KEY_SCOPES } from '../src/projects/keys.ts';
import { call, login, makeApp, seedUser, truncateAll, type TestApp } from './helpers/app.ts';
import { noLimit, seedKey } from './helpers/ingest.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

const D14 = 'this key is a serve key: give it to callers of steward serve; it cannot send data';

describeDb('the serve key scope (D14)', () => {
  let db: TestDb;
  let t: TestApp;
  beforeAll(async () => { db = await createTestDb(); t = await makeApp(db, { otlp: { ...DEFAULT_OTLP } }, { ingestBucket: noLimit() }); }, 60_000);
  afterEach(async () => { await truncateAll(t.pool); });
  afterAll(async () => { await t.close(); await db.drop(); });

  const signIn = async (role: 'admin' | 'member', email: string): Promise<string> => {
    await seedUser(t.pool, { email, role });
    return login(t.app, email);
  };

  it('the scope list and the refusal text are the plan\'s', () => {
    expect(KEY_SCOPES).toEqual(['ingest', 'evals', 'serve']);
    expect(SERVE_KEY_REFUSAL).toBe(D14);
  });

  it('an admin creates a serve key (shown once, audited with its scope), lists it and revokes it (audited); a member may not create one', async () => {
    const admin = await signIn('admin', 'admin@example.com');
    expect((await call(t.app, 'POST', '/api/projects', { cookie: admin, body: { id: 'app', name: 'app' } })).statusCode).toBe(201);
    const c = await call(t.app, 'POST', '/api/projects/app/keys', { cookie: admin, body: { label: 'serve callers', scope: 'serve' } });
    expect(c.statusCode, c.body).toBe(201);
    const { key, secret } = c.json() as { key: { id: string; scope: string; label: string; revokedAt: string | null }; secret: string };
    expect(key).toMatchObject({ label: 'serve callers', scope: 'serve', revokedAt: null });
    expect(secret).toMatch(new RegExp(`^stw_${key.id}_[A-Za-z0-9_-]{43}$`));
    const row = (await t.pool.query(`SELECT scope, secret_sha256 FROM project_keys WHERE id = $1`, [key.id])).rows[0];
    expect(row.scope).toBe('serve');
    expect(Buffer.from(row.secret_sha256).toString('utf8')).not.toContain(secret.slice(21));

    const list = (await call(t.app, 'GET', '/api/projects/app/keys', { cookie: admin })).json().keys as { id: string; scope: string }[];
    expect(list.map((k) => [k.id, k.scope])).toEqual([[key.id, 'serve']]);
    expect(JSON.stringify(list)).not.toContain(secret.slice(21));

    const r = await call(t.app, 'POST', `/api/projects/app/keys/${key.id}/revoke`, { cookie: admin, body: {} });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json().key.revokedAt).not.toBeNull();
    const audit = (await t.pool.query(`SELECT action, detail FROM audit_log WHERE action IN ('key_created', 'key_revoked') ORDER BY id`)).rows;
    expect(audit.map((a: { action: string; detail: Record<string, unknown> }) => [a.action, a.detail['scope'] ?? null])).toEqual([['key_created', 'serve'], ['key_revoked', null]]);

    const member = await signIn('member', 'member@example.com');
    const m = await call(t.app, 'POST', '/api/projects/app/keys', { cookie: member, body: { label: 'x', scope: 'serve' } });
    expect(m.statusCode).toBe(403);
    expect(await t.pool.query(`SELECT 1 FROM project_keys WHERE label = 'x'`).then((q) => q.rowCount)).toBe(0);
  });

  it('a scope outside the list is still 400; no scope is still ingest (the released body)', async () => {
    const admin = await signIn('admin', 'admin@example.com');
    await call(t.app, 'POST', '/api/projects', { cookie: admin, body: { id: 'app', name: 'app' } });
    expect((await call(t.app, 'POST', '/api/projects/app/keys', { cookie: admin, body: { label: 'x', scope: 'otlp' } })).statusCode).toBe(400);
    expect((await call(t.app, 'POST', '/api/projects/app/keys', { cookie: admin, body: { label: 'x', scope: 'SERVE' } })).statusCode).toBe(400);
    expect((await call(t.app, 'POST', '/api/projects/app/keys', { cookie: admin, body: { label: 'y' } })).json().key.scope).toBe('ingest');
  });

  it('a serve key on every /v1 route (incl. /v1/evals) → 403 KEY_SCOPE with the D14 text; nothing is written for it', async () => {
    const sv = await seedKey(t.pool, 'pa', { scope: 'serve' });
    const routes: [string, string, unknown?][] = [
      ['POST', '/v1/events', { events: [] }],
      ['GET', '/v1/budget'],
      ['POST', '/v1/approvals', {}],
      ['GET', '/v1/approvals/0123456789abcdef'],
      ['DELETE', '/v1/approvals/0123456789abcdef'],
      ['GET', '/v1/agents/bot/aliases/prod'],
      ['POST', '/v1/evals', {}],
    ];
    for (const [method, url, body] of routes) {
      const headers = { authorization: `Bearer ${sv.key}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) };
      const r = await t.app.inject({ method: method as 'GET', url, headers, ...(body !== undefined ? { payload: JSON.stringify(body) } : {}) });
      expect(r.statusCode, `${method} ${url}`).toBe(403);
      expect(r.json(), `${method} ${url}`).toMatchObject({ code: 'KEY_SCOPE', detail: D14 });
    }
    const k = (await t.pool.query(`SELECT last_used_at, last_budget_check_at, rejected_total FROM project_keys WHERE id = $1`, [sv.keyId])).rows[0];
    expect(k).toEqual({ last_used_at: null, last_budget_check_at: null, rejected_total: '0' });
  });

  it('a serve key on /otlp → 403 Status { code: 7, message: D14 } in JSON and protobuf; nothing stored', async () => {
    const sv = await seedKey(t.pool, 'pa', { scope: 'serve' });
    const j = await t.app.inject({ method: 'POST', url: '/otlp/v1/traces', payload: '{}', headers: { authorization: `Bearer ${sv.key}`, 'content-type': 'application/json' } });
    expect(j.statusCode).toBe(403);
    expect(JSON.parse(j.body)).toEqual({ code: 7, message: D14 });
    const p = await t.app.inject({ method: 'POST', url: '/otlp/v1/traces', payload: Buffer.alloc(0), headers: { authorization: `Bearer ${sv.key}`, 'content-type': 'application/x-protobuf' } });
    expect(p.statusCode).toBe(403);
    expect(p.rawPayload.includes(Buffer.from(D14))).toBe(true);
    expect((await t.pool.query(`SELECT count(*)::int AS n FROM spans`)).rows[0].n).toBe(0);
    expect((await t.pool.query(`SELECT count(*)::int AS n FROM otlp_daily`)).rows[0].n).toBe(0);
  });

  it('the key check itself: a serve key is refused for both route scopes with the D14 text; ingest and evals keep the released texts', async () => {
    const sv = await seedKey(t.pool, 'pa', { scope: 'serve' });
    const ing = await seedKey(t.pool, 'pa');
    const ev = await seedKey(t.pool, 'pa', { scope: 'evals' });
    for (const scope of ['ingest', 'evals'] as const) {
      const err = await authenticateKey(t.pool, `Bearer ${sv.key}`, scope).then(() => null, (e: unknown) => e);
      expect(err, scope).toMatchObject({ status: 403, code: 'KEY_SCOPE', message: D14 });
    }
    expect(await authenticateKey(t.pool, `Bearer ${ev.key}`, 'ingest').then(() => null, (e: unknown) => e)).toMatchObject({ status: 403, message: 'this key may not be used for ingest' });
    expect(await authenticateKey(t.pool, `Bearer ${ing.key}`, 'evals').then(() => null, (e: unknown) => e)).toMatchObject({ status: 403, message: 'this key may not post eval runs; create a key of scope evals' });
    // a revoked serve key is a plain 401 (revocation is checked before scope, as released)
    const rv = await seedKey(t.pool, 'pa', { scope: 'serve', revoked: true });
    expect(await authenticateKey(t.pool, `Bearer ${rv.key}`, 'ingest').then(() => null, (e: unknown) => e)).toMatchObject({ status: 401, code: 'KEY_INVALID' });
  });

  it('every registered key route (/v1 and /otlp, from the route table) refuses a serve key with the D14 text; the table of key routes and caller scopes is pinned', async () => {
    const sv = await seedKey(t.pool, 'pa', { scope: 'serve' });
    const keyRoutes = t.app.routeTable.filter((r) => (r.url.startsWith('/v1/') || r.url.startsWith('/otlp/')) && r.method !== 'HEAD').map((r) => `${r.method} ${r.url}`).sort();
    // §10 + earlier phases: every key route and the caller scope it takes (a new key route must be added here)
    const SCOPES: Record<string, 'ingest' | 'evals'> = {
      'POST /v1/events': 'ingest', 'GET /v1/budget': 'ingest', 'POST /v1/approvals': 'ingest', 'GET /v1/approvals/:id': 'ingest',
      'DELETE /v1/approvals/:id': 'ingest', 'GET /v1/agents/:agentId/aliases/:alias': 'ingest',
      'POST /v1/evals': 'evals', 'POST /v1/serve/authorize': 'ingest', 'POST /otlp/v1/traces': 'ingest',
    };
    expect(keyRoutes).toEqual(Object.keys(SCOPES).sort());
    for (const route of keyRoutes) {
      const [method, path] = route.split(' ') as [string, string];
      const url = path.replace(':agentId', 'bot').replace(':alias', 'prod').replace(':id', '0123456789abcdef');
      const body = method === 'GET' || method === 'DELETE' ? undefined : '{}';
      const r = await t.app.inject({ method: method as 'GET', url, headers: { authorization: `Bearer ${sv.key}`, ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { payload: body } : {}) });
      expect(r.statusCode, route).toBe(403);
      if (path.startsWith('/otlp/')) expect(JSON.parse(r.body), route).toEqual({ code: 7, message: D14 });
      else expect(r.json(), route).toMatchObject({ code: 'KEY_SCOPE', detail: D14 });
    }
  });

  it('/api ignores a serve key: the session rule decides (p13)', async () => {
    const sv = await seedKey(t.pool, 'pa', { scope: 'serve' });
    const r = await call(t.app, 'GET', '/api/projects', { headers: { authorization: `Bearer ${sv.key}` } });
    expect(r.statusCode).toBe(401);
    expect(r.json().code).toBe('UNAUTHENTICATED');
  });
});
