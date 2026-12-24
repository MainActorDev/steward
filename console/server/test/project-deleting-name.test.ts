/** Stage 9.4 (owner ruling, a narrowing of phase-9 D19 for the picked design, S1 "This project is being deleted"):
 *  for a project queued for the background purge, ONLY `GET /api/projects/:id` answers `404 PROJECT_DELETING` with the
 *  extension members `name` and `queuedAt` (nothing else beyond the released problem members); a caller without a
 *  session gets 401 and never sees them (the check runs after the session and role check); every other
 *  `/api/projects/:id…` route keeps the plain `404 NOT_FOUND`, and a project that is merely missing does too. */

import { afterAll, beforeAll, expect, it } from 'vitest';
import { tx } from '../src/db/pool.ts';
import { queueProjectDelete } from '../src/projects/projects.ts';
import { call, login, makeApp, seedUser, truncateAll, type TestApp } from './helpers/app.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

describeDb('PROJECT_DELETING on the project read only', () => {
  let db: TestDb;
  let t: TestApp;
  let member: string;
  beforeAll(async () => {
    db = await createTestDb();
    t = await makeApp(db);
    await truncateAll(t.pool);
    await seedUser(t.pool, { email: 'member@example.com', role: 'member' });
    member = await login(t.app, 'member@example.com');
    await t.pool.query(`INSERT INTO projects (id, name) VALUES ('nightly-evals', 'Nightly evals')`);
    await tx(t.pool, (c) => queueProjectDelete(c, 'nightly-evals', 2_140_000));
  }, 60_000);
  afterAll(async () => { await t.close(); await db.drop(); });

  it('GET /api/projects/:id: 404 PROJECT_DELETING with exactly name and queuedAt as extension members', async () => {
    const r = await call(t.app, 'GET', '/api/projects/nightly-evals', { cookie: member });
    expect(r.statusCode).toBe(404);
    const b = r.json();
    expect(Object.keys(b).sort()).toEqual(['code', 'detail', 'name', 'queuedAt', 'requestId', 'status', 'title', 'type']);
    const queued = (await t.pool.query(`SELECT queued_at FROM project_purge WHERE project_id = 'nightly-evals'`)).rows[0].queued_at as Date;
    expect(b).toMatchObject({ status: 404, code: 'PROJECT_DELETING', name: 'Nightly evals', queuedAt: queued.toISOString() });
  });

  it('no session: 401, the name never shows', async () => {
    const r = await t.app.inject({ method: 'GET', url: '/api/projects/nightly-evals', headers: { host: 'localhost:7430' } });
    expect(r.statusCode).toBe(401);
    expect(r.body).not.toContain('Nightly evals');
  });

  it('every other project route keeps the plain 404; a missing project too', async () => {
    for (const u of ['/api/projects/nightly-evals/otlp', '/api/projects/nightly-evals/keys', '/api/projects/nightly-evals/runs', '/api/projects/nightly-evals/budget', '/api/projects/nightly-evals/agents']) {
      const r = await call(t.app, 'GET', u, { cookie: member });
      expect([u, r.statusCode, r.json().code], r.body).toEqual([u, 404, 'NOT_FOUND']);
      expect(r.body).not.toContain('Nightly evals');
    }
    const gone = await call(t.app, 'GET', '/api/projects/never-was', { cookie: member });
    expect([gone.statusCode, gone.json().code]).toEqual([404, 'NOT_FOUND']);
  });
});
