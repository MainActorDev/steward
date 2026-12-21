/** A3 (routes half): with logins on, every registered route without credentials answers 401/403 unless it is on the
 *  allow-list (`GET /healthz`, `GET /readyz`, `POST /api/auth/{login, setup, accept-invite, reset}`, and since stage
 *  3.2 the app shell and its static assets: `GET /index.html`, `GET /assets/*` and the page routes the SPA fallback
 *  answers); setup works only while no admin exists; the public shell holds no data. */

import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { call, makeApp, seedUser, type TestApp } from './helpers/app.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

const ALLOW = ['GET /healthz', 'GET /readyz', 'POST /api/auth/login', 'POST /api/auth/setup', 'POST /api/auth/accept-invite', 'POST /api/auth/reset'];

describeDb('A3: the unauthenticated allow-list', () => {
  let db: TestDb;
  let t: TestApp;
  beforeAll(async () => { db = await createTestDb(); t = await makeApp(db); });
  afterAll(async () => { await t.close(); await db.drop(); });

  it('every registered route without credentials: 401/403 unless allow-listed', async () => {
    await seedUser(t.pool, { email: 'admin@example.com', role: 'admin' });
    const routes = t.app.routeTable.filter((r) => r.method !== 'HEAD');
    expect(routes.length).toBeGreaterThan(20);
    const open: string[] = [];
    for (const r of routes) {
      const url = r.url.replace(':keyId', '0123456789abcdef').replace(':id', 'x').replace(':runId', 'r').replace(':sessionId', 's');
      const res = await call(t.app, r.method, url, { body: {} });
      if (![401, 403].includes(res.statusCode)) open.push(`${r.method} ${r.url}`);
    }
    expect(open.sort()).toEqual([...ALLOW].sort());
  });

  it('logins off: a request with a foreign Host is 421 on every stage-3.1 read, the live route included (E9)', async () => {
    const off = await makeApp(db, { logins: false });
    try {
      for (const url of ['/api/live', '/api/system', '/api/projects/x/runs', '/api/projects/x/runs/r/trace', '/api/projects/x/sessions', '/api/projects/x/sessions/s',
        '/api/projects/x/errors', '/api/projects/x/usage', '/api/projects/x/agents', '/api/projects/x/delete-preview',
        // stage 4.2
        '/api/projects/x/spans/0000000000000001/content', '/api/projects/x/runs/0000000000000001/content/delete-preview',
        '/api/projects/x/sessions/s/content/delete-preview', '/api/projects/x/content/delete-preview']) {
        const r = await call(off.app, 'GET', url, { headers: { host: 'evil.example' } });
        expect(r.statusCode, url).toBe(421);
      }
      for (const [method, url, body] of [
        ['DELETE', '/api/projects/x/runs/0000000000000001/content', { confirm: '0000000000000001' }], ['DELETE', '/api/projects/x/sessions/s/content', { confirm: 's' }],
        ['DELETE', '/api/projects/x/content', { confirm: 'x' }], ['PUT', '/api/projects/x/redaction-rules', { rules: [] }],
      ] as const) {
        const r = await call(off.app, method, url, { body, headers: { host: 'evil.example' } });
        expect(r.statusCode, `${method} ${url}`).toBe(421);
      }
    } finally { await off.close(); }
  });

  it('stage 3.2: with the web app built, the app shell and its assets are the only additions, and hold no data', async () => {
    // the real build when present (CI's web job, a developer's dist), else the source shell (same markup)
    const web = fileURLToPath(new URL('../../web/', import.meta.url));
    const built = join(web, 'dist', 'index.html');
    const shell = readFileSync(existsSync(built) ? built : join(web, 'index.html'), 'utf8');
    const dir = mkdtempSync(join(tmpdir(), 'steward-a3-web-'));
    mkdirSync(join(dir, 'assets'));
    writeFileSync(join(dir, 'index.html'), shell);
    writeFileSync(join(dir, 'assets', 'index-0a1b2c3d.js'), 'export {}');
    const w = await makeApp(db, { webDir: dir });
    try {
      const routes = w.app.routeTable.filter((r) => r.method !== 'HEAD');
      const open: string[] = [];
      for (const r of routes) {
        const url = r.url.replace(':keyId', '0123456789abcdef').replace(':id', 'x').replace(':runId', 'r').replace(':sessionId', 's');
        const res = await call(w.app, r.method, url, { body: {} });
        if (![401, 403].includes(res.statusCode)) open.push(`${r.method} ${r.url}`);
      }
      expect(open.sort()).toEqual([...ALLOW, 'GET /index.html', 'GET /assets/index-0a1b2c3d.js'].sort());
      // page routes (the SPA fallback) answer the shell without credentials; it carries no data
      for (const url of ['/', '/login', '/setup', '/admin/projects', '/admin/users', '/admin/audit', '/admin/projects/x']) {
        const r = await call(w.app, 'GET', url, { headers: { accept: 'text/html' } });
        expect(r.statusCode, url).toBe(200);
        expect(r.body, url).toBe(shell);
      }
      expect(shell).not.toMatch(/application\/json|__INITIAL|window\.__/);
      expect(shell).not.toMatch(/[{[]\s*"/);
      expect(shell).not.toMatch(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/);
      expect(shell).not.toMatch(/[^\s@"]+@[^\s@"]+\.[a-z]{2,}/);
      expect(shell).not.toMatch(/stw_[0-9a-f]{16}/);
      // and the unknown /api path is still a 401/404 problem, never the shell
      expect((await call(w.app, 'GET', '/api/nope', { headers: { accept: 'text/html' } })).headers['content-type']).toMatch(/problem\+json/);
    } finally { await w.close(); rmSync(dir, { recursive: true, force: true }); }
  });

  it('setup is refused (409 ALREADY_CLAIMED) once an admin exists, before any token check', async () => {
    const r = await call(t.app, 'POST', '/api/auth/setup', { body: { token: 'x', email: 'a@b.c', name: 'A', password: 'long enough password' } });
    expect(r.statusCode).toBe(409);
    expect(r.json()).toMatchObject({ code: 'ALREADY_CLAIMED' });
  });
});
