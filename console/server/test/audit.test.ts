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

  it('newest first by number, not by text: ids crossing 9 → 10 keep their order on a page and across pages', async () => {
    // `SELECT id::text … ORDER BY id` sorted by the text column (Postgres resolves ORDER BY to the output column first):
    // 9 came between 90 and 89, and from id 100 on the newest row fell off the first page (CI: the serve journey's
    // 'Changed a key's limits' row, id 100, was not among the 50 rows the audit page read)
    await seedUser(t.pool, { email: 'a@example.com', role: 'admin' });
    const a = await login(t.app, 'a@example.com');
    await t.pool.query(`SELECT setval(pg_get_serial_sequence('audit_log', 'id'), 5)`);
    const ids = Array.from({ length: 12 }, (_, i) => `q${String(i + 1).padStart(2, '0')}`);
    for (const id of ids) expect((await call(t.app, 'POST', '/api/projects', { cookie: a, body: { id, name: id } })).statusCode).toBe(201);
    // and rows written at the same instant (one transaction) keep their write order: the id decides, not the time
    await t.pool.query(`INSERT INTO audit_log (actor_label, action, target_type, target_id, detail)
      SELECT 'test', 'project_created', 'project', 'r' || n, '{}'::jsonb FROM generate_series(1, 3) n ORDER BY n`);
    const newest = ['r3', 'r2', 'r1', ...[...ids].reverse()];
    const all = (await call(t.app, 'GET', '/api/audit?limit=50', { cookie: a })).json();
    expect(all.entries.map((e: { id: string }) => e.id)).toEqual(Array.from({ length: 15 }, (_, i) => String(20 - i)));
    expect(all.entries.map((e: { targetId: string }) => e.targetId)).toEqual(newest);
    const seen: string[] = [];
    let before: string | null = null;
    do {
      const pg: { entries: { targetId: string }[]; next: string | null } = (await call(t.app, 'GET', `/api/audit?limit=5${before ? `&before=${before}` : ''}`, { cookie: a })).json();
      seen.push(...pg.entries.map((e: { targetId: string }) => e.targetId));
      before = pg.next;
    } while (before);
    expect(seen).toEqual(newest);
  });
});
