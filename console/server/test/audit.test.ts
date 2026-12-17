/** The audit log (done-when 11): one writer module; the actor's label survives the user being disabled; sign-in
 *  events never go to `audit_log`; members read it newest first, paged. */

import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { call, login, makeApp, seedUser, truncateAll, type TestApp } from './helpers/app.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

const SRC = fileURLToPath(new URL('../src/', import.meta.url));
const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? files(join(dir, f)) : [join(dir, f)]));
const writers = (table: string): string[] =>
  files(SRC).filter((f) => new RegExp(`\\b(INSERT\\s+INTO|UPDATE|DELETE\\s+FROM)\\s+${table}\\b`, 'i').test(readFileSync(f, 'utf8'))).map((f) => relative(SRC, f));

describe('single writers', () => {
  it('exactly one module writes audit_log', () => { expect(writers('audit_log')).toEqual(['accounts/audit.ts']); });
  it('exactly one module writes login_events', () => { expect(writers('login_events')).toEqual(['accounts/login-events.ts']); });
});

describeDb('the audit log', () => {
  let db: TestDb;
  let t: TestApp;
  beforeAll(async () => { db = await createTestDb(); t = await makeApp(db); });
  afterEach(async () => { await truncateAll(t.pool); });
  afterAll(async () => { await t.close(); await db.drop(); });

  it('the actor label survives the actor being disabled; sign-ins are not in audit_log', async () => {
    const aId = await seedUser(t.pool, { email: 'a@example.com', name: 'Alice', role: 'admin' });
    await seedUser(t.pool, { email: 'b@example.com', name: 'Bob', role: 'admin' });
    const a = await login(t.app, 'a@example.com');
    await call(t.app, 'POST', '/api/projects', { cookie: a, body: { id: 'app', name: 'App' } });
    const b = await login(t.app, 'b@example.com');
    expect((await call(t.app, 'PATCH', `/api/users/${aId}`, { cookie: b, body: { disabled: true } })).statusCode).toBe(200);
    await call(t.app, 'POST', '/api/auth/login', { body: { email: 'a@example.com', password: 'wrong wrong wrong' } });
    const rows = (await t.pool.query('SELECT actor_user_id, actor_label, action FROM audit_log ORDER BY id')).rows;
    expect(rows).toEqual([
      { actor_user_id: aId, actor_label: 'Alice <a@example.com>', action: 'project_created' },
      { actor_user_id: expect.any(String), actor_label: 'Bob <b@example.com>', action: 'user_disabled' },
    ]);
    const cols = (await t.pool.query("SELECT column_name FROM information_schema.columns WHERE table_name = 'audit_log'")).rows.map((r) => r.column_name);
    expect(cols).not.toContain('ip');
  });

  it('GET /api/audit: members read it newest first, 2 per page', async () => {
    await seedUser(t.pool, { email: 'a@example.com', role: 'admin' });
    await seedUser(t.pool, { email: 'm@example.com' });
    const a = await login(t.app, 'a@example.com');
    for (const id of ['p1', 'p2', 'p3']) await call(t.app, 'POST', '/api/projects', { cookie: a, body: { id, name: id } });
    const m = await login(t.app, 'm@example.com');
    const p1 = (await call(t.app, 'GET', '/api/audit?limit=2', { cookie: m })).json();
    expect(p1.entries.map((e: { targetId: string }) => e.targetId)).toEqual(['p3', 'p2']);
    const p2 = (await call(t.app, 'GET', `/api/audit?limit=2&before=${p1.next}`, { cookie: m })).json();
    expect(p2.entries.map((e: { targetId: string }) => e.targetId)).toEqual(['p1']);
    expect(p2.next).toBeNull();
    expect((await call(t.app, 'GET', '/api/audit?limit=101', { cookie: m })).statusCode).toBe(400);
  });
});
