/** The HTTP app: problem JSON, the 1 MiB body limit, the /api role guard, log redaction. No database. */

import { DEFAULT_REDACT } from '../src/config.ts';
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp, type AppDeps } from '../src/app.ts';
import { createPool } from '../src/db/pool.ts';
import { HttpProblem } from '../src/http/problem.ts';

const apps: FastifyInstance[] = [];
afterEach(async () => { await Promise.all(apps.splice(0).map((a) => a.close())); });

function make(extra: Partial<AppDeps> = {}): FastifyInstance {
  const pool = createPool('postgres://x:y@127.0.0.1:1/x');
  const a = buildApp({ config: { databaseUrl: 'postgres://x:y@127.0.0.1:1/x', host: '127.0.0.1', port: 0, logins: false, logLevel: 'info', publicUrl: 'http://127.0.0.1:7430', trustProxy: [], backupDir: null, backupKeep: 14, skipPreMigrationDump: false, jobs: true, diskBudgetGb: null, redact: DEFAULT_REDACT }, pool, logStream: { write: () => undefined }, ...extra });
  a.addHook('onClose', async () => { await pool.end(); });
  apps.push(a);
  return a;
}

describe('problem JSON (RFC 9457)', () => {
  it('an unknown route → 404 NOT_FOUND problem', async () => {
    const r = await make().inject({ url: '/nope?secret=1' });
    expect(r.statusCode).toBe(404);
    expect(r.headers['content-type']).toBe('application/problem+json; charset=utf-8');
    expect(r.json()).toEqual({ type: 'about:blank', title: 'Not Found', status: 404, code: 'NOT_FOUND', detail: 'no route GET /nope', requestId: r.headers['x-request-id'] });
  });

  it('an HttpProblem thrown by a route keeps its status, code, detail and headers', async () => {
    const a = make();
    a.get('/t', async () => { throw new HttpProblem(409, 'PROJECT_EXISTS', 'already there', { 'x-why': 'test' }); });
    const r = await a.inject({ url: '/t' });
    expect(r.statusCode).toBe(409);
    expect(r.headers['x-why']).toBe('test');
    expect(r.json()).toEqual({ type: 'about:blank', title: 'Conflict', status: 409, code: 'PROJECT_EXISTS', detail: 'already there', requestId: r.headers['x-request-id'] });
  });

  it('an unexpected error → 500 INTERNAL without its message', async () => {
    const a = make();
    a.get('/boom', async () => { throw new Error('database password is hunter2'); });
    const r = await a.inject({ url: '/boom' });
    expect(r.statusCode).toBe(500);
    expect(r.json()).toEqual({ type: 'about:blank', title: 'Internal Server Error', status: 500, code: 'INTERNAL', detail: 'internal error', requestId: r.headers['x-request-id'] });
    expect(r.body).not.toContain('hunter2');
  });

  it('a body over 1 MiB → 413 BODY_TOO_LARGE', async () => {
    const a = make();
    a.post('/echo', async (req) => ({ n: JSON.stringify(req.body).length }));
    const r = await a.inject({ method: 'POST', url: '/echo', payload: JSON.stringify({ x: 'y'.repeat(1024 * 1024) }), headers: { 'content-type': 'application/json' } });
    expect(r.statusCode).toBe(413);
    expect(r.json()).toMatchObject({ code: 'BODY_TOO_LARGE' });
    const ok = await a.inject({ method: 'POST', url: '/echo', payload: JSON.stringify({ x: 'y'.repeat(1000) }), headers: { 'content-type': 'application/json' } });
    expect(ok.statusCode).toBe(200);
  });

  it('an unsupported content type → 415; malformed JSON → 400 INVALID_REQUEST', async () => {
    const a = make();
    a.post('/echo', async () => ({ ok: true }));
    expect((await a.inject({ method: 'POST', url: '/echo', payload: 'x', headers: { 'content-type': 'application/x-thing' } })).json()).toMatchObject({ status: 415, code: 'UNSUPPORTED_MEDIA_TYPE' });
    expect((await a.inject({ method: 'POST', url: '/echo', payload: '{bad', headers: { 'content-type': 'application/json' } })).json()).toMatchObject({ status: 400, code: 'INVALID_REQUEST' });
  });
});

describe('every /api route declares a role (the guard stage 1.3 builds on)', () => {
  it('an /api route without config.role stops the app at startup', async () => {
    const a = make();
    const start = async () => { await a.register(async (i) => { i.get('/api/projects', async () => []); }); await a.ready(); };
    await expect(start()).rejects.toThrow(/GET \/api\/projects has no role/);
  });

  it('an unknown role is refused too', async () => {
    const a = make();
    const start = async () => { await a.register(async (i) => { i.get('/api/x', { config: { role: 'root' as never } }, async () => []); }); await a.ready(); };
    await expect(start()).rejects.toThrow(/has no role/);
  });

  it('/api routes with a role, and routes outside /api, start fine', async () => {
    const a = make();
    await a.register(async (i) => {
      i.get('/api/me', { config: { role: 'session' } }, async () => ({}));
      i.get('/apiary', async () => ({}));
    });
    await expect(a.ready()).resolves.toBeDefined();
  });
});

describe('logs', () => {
  it('authorization, cookie and set-cookie never reach a log line', async () => {
    const lines: string[] = [];
    const a = make({ logStream: { write: (l: string) => { lines.push(l); } } });
    a.get('/t', async (req, reply) => {
      req.log.info({ headers: req.headers }, 'headers seen');
      req.log.info({ req: { headers: req.headers } }, 'request seen');
      reply.header('set-cookie', 'sid=cookie-secret-3');
      req.log.info({ res: { headers: reply.getHeaders() } }, 'response seen');
      return { ok: true };
    });
    const r = await a.inject({ url: '/t', headers: { authorization: 'Bearer stw_0123456789abcdef_key-secret-1', cookie: 'sid=cookie-secret-2' } });
    expect(r.statusCode).toBe(200);
    const all = lines.join('');
    expect(all).toContain('headers seen');
    expect(all).toContain('[Redacted]');
    for (const s of ['key-secret-1', 'cookie-secret-2', 'cookie-secret-3']) expect(all).not.toContain(s);
  });
});
