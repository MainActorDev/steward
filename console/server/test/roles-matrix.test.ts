/** A7: every `/api` route called as {none, member, admin}; the status class must match the route table of plan §5.9.
 *  The table below is the plan's; the test also fails when a registered route is missing from it (or the reverse). */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import type { RouteRole } from '../src/app.ts';
import { call, login, makeApp, seedUser, type TestApp } from './helpers/app.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

interface State { projectId: string; keyId: string; pendingUserId: string; memberId: string; n: number }
interface Row { method: string; path: string; role: RouteRole; req: (s: State) => { url: string; body?: unknown } }

const PW = 'correct horse battery staple';

/** plan §5.9 "Routes and roles (the A7 table)" */
export const ROUTE_TABLE: Row[] = [
  { method: 'POST', path: '/api/auth/login', role: 'public', req: () => ({ url: '/api/auth/login', body: {} }) },
  { method: 'POST', path: '/api/auth/setup', role: 'public', req: () => ({ url: '/api/auth/setup', body: {} }) },
  { method: 'POST', path: '/api/auth/accept-invite', role: 'public', req: () => ({ url: '/api/auth/accept-invite', body: {} }) },
  { method: 'POST', path: '/api/auth/reset', role: 'public', req: () => ({ url: '/api/auth/reset', body: {} }) },
  { method: 'POST', path: '/api/auth/logout', role: 'session', req: () => ({ url: '/api/auth/logout' }) },
  { method: 'GET', path: '/api/auth/me', role: 'session', req: () => ({ url: '/api/auth/me' }) },
  { method: 'POST', path: '/api/auth/password', role: 'session', req: () => ({ url: '/api/auth/password', body: { currentPassword: PW, newPassword: PW } }) },
  { method: 'GET', path: '/api/users', role: 'member', req: () => ({ url: '/api/users' }) },
  { method: 'GET', path: '/api/projects', role: 'member', req: () => ({ url: '/api/projects' }) },
  { method: 'GET', path: '/api/projects/:id', role: 'member', req: (s) => ({ url: `/api/projects/${s.projectId}` }) },
  { method: 'GET', path: '/api/projects/:id/keys', role: 'member', req: (s) => ({ url: `/api/projects/${s.projectId}/keys` }) },
  { method: 'GET', path: '/api/audit', role: 'member', req: () => ({ url: '/api/audit' }) },
  { method: 'POST', path: '/api/users', role: 'admin', req: (s) => ({ url: '/api/users', body: { email: `new${s.n}@example.com`, name: 'New' } }) },
  { method: 'POST', path: '/api/users/:id/invite', role: 'admin', req: (s) => ({ url: `/api/users/${s.pendingUserId}/invite` }) },
  { method: 'PATCH', path: '/api/users/:id', role: 'admin', req: (s) => ({ url: `/api/users/${s.memberId}`, body: { name: `Member ${s.n}` } }) },
  { method: 'POST', path: '/api/sessions/revoke-all', role: 'admin', req: () => ({ url: '/api/sessions/revoke-all' }) },
  { method: 'POST', path: '/api/projects', role: 'admin', req: (s) => ({ url: '/api/projects', body: { id: `p${s.n}`, name: 'P' } }) },
  { method: 'PATCH', path: '/api/projects/:id', role: 'admin', req: (s) => ({ url: `/api/projects/${s.projectId}`, body: { name: `P ${s.n}` } }) },
  { method: 'DELETE', path: '/api/projects/:id', role: 'admin', req: (s) => ({ url: `/api/projects/${s.projectId}`, body: { confirm: s.projectId } }) },
  { method: 'POST', path: '/api/projects/:id/keys', role: 'admin', req: (s) => ({ url: `/api/projects/${s.projectId}/keys`, body: { label: 'ci' } }) },
  { method: 'POST', path: '/api/projects/:id/keys/:keyId/revoke', role: 'admin', req: (s) => ({ url: `/api/projects/${s.projectId}/keys/${s.keyId}/revoke` }) },
];

const ACTORS = ['none', 'member', 'admin'] as const;
type ActorName = (typeof ACTORS)[number];

/** the status class the route table allows: 'ok' = anything but 401/403 */
function expected(role: RouteRole, actor: ActorName): 'ok' | 401 | 403 {
  if (role === 'public') return 'ok';
  if (actor === 'none') return 401;
  if (role === 'admin' && actor === 'member') return 403;
  return 'ok';
}

describeDb('A7: the role matrix', () => {
  let db: TestDb;
  let t: TestApp;
  const s: State = { projectId: 'p1', keyId: '0123456789abcdef', pendingUserId: '', memberId: '', n: 0 };

  beforeAll(async () => {
    db = await createTestDb();
    t = await makeApp(db);
    await seedUser(t.pool, { email: 'admin@example.com', role: 'admin', password: PW });
    s.memberId = await seedUser(t.pool, { email: 'member@example.com', role: 'member', password: PW });
    s.pendingUserId = await seedUser(t.pool, { email: 'pending@example.com', role: 'member', password: null });
  });
  afterAll(async () => { await t.close(); await db.drop(); });

  /** puts back what an admin call may have changed: the project, its key, a fresh session per actor */
  async function prepare(): Promise<Record<ActorName, string | null>> {
    s.n++;
    await t.pool.query(`INSERT INTO projects (id, name) VALUES ($1, 'P') ON CONFLICT DO NOTHING`, [s.projectId]);
    await t.pool.query(
      `INSERT INTO project_keys (id, project_id, secret_sha256, label, scope, created_by_label) VALUES ($1, $2, $3, 'k', 'ingest', 'test')
       ON CONFLICT (id) DO UPDATE SET revoked_at = NULL`, [s.keyId, s.projectId, createHash('sha256').update('x').digest()]);
    return { none: null, member: await login(t.app, 'member@example.com', PW), admin: await login(t.app, 'admin@example.com', PW) };
  }

  it('the table lists exactly the registered /api routes, with the same roles', () => {
    const registered = t.app.routeTable.filter((r) => r.url.startsWith('/api') && r.method !== 'HEAD').map((r) => `${r.method} ${r.url} ${r.role}`).sort();
    expect(registered).toEqual(ROUTE_TABLE.map((r) => `${r.method} ${r.path} ${r.role}`).sort());
  });

  for (const row of ROUTE_TABLE) {
    it(`${row.method} ${row.path} (${row.role})`, async () => {
      const got: Record<string, number> = {};
      const want: Record<string, string | number> = {};
      for (const actor of ACTORS) {
        const cookies = await prepare();
        const { url, body } = row.req(s);
        const r = await call(t.app, row.method, url, { body, cookie: cookies[actor] });
        const e = expected(row.role, actor);
        want[actor] = e;
        got[actor] = r.statusCode;
        if (e === 'ok') expect([401, 403], `${actor}: ${r.body}`).not.toContain(r.statusCode);
        else expect(r.statusCode, `${actor}: ${r.body}`).toBe(e);
        if (e === 'ok' && row.role !== 'public') expect(r.statusCode, `${actor}: ${r.body}`).toBeLessThan(300);
      }
    });
  }
});

describe('A7: a route without a role', () => {
  it('stops the app at registration (covered in app.test.ts); the table here has no route without a role', () => {
    expect(ROUTE_TABLE.every((r) => ['public', 'session', 'member', 'admin'].includes(r.role))).toBe(true);
  });
});
