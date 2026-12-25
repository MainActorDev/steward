/** Static serving of the built web app (phase-3 plan P12, P13; §10.2 item 5): page routes get index.html with
 *  `no-cache` and the CSP, `/assets/*` are immutable, missing assets and unknown `/api` paths stay 404 problem JSON,
 *  no build → the API only with one log line. No database. */

import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.ts';
import type { Config } from '../src/config.ts';
import { DEFAULT_REDACT } from '../src/config.ts';
import { createPool } from '../src/db/pool.ts';
import { CSP, IMMUTABLE, NO_CACHE, wantsShell } from '../src/web.ts';

const INDEX = '<!doctype html><html><head><script type="module" src="/assets/index-abc123.js"></script></head><body><div id="app"></div></body></html>';
let dir: string;
const apps: FastifyInstance[] = [];
const lines: string[] = [];

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'steward-web-'));
  mkdirSync(join(dir, 'assets'));
  writeFileSync(join(dir, 'index.html'), INDEX);
  writeFileSync(join(dir, 'assets', 'index-abc123.js'), 'console.log(1)');
  writeFileSync(join(dir, 'assets', 'index-abc123.css'), 'body{}');
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));
afterEach(async () => { await Promise.all(apps.splice(0).map((a) => a.close())); lines.length = 0; });

async function make(over: Partial<Config> = {}, noWeb = false): Promise<FastifyInstance> {
  const pool = createPool('postgres://x:***@127.0.0.1:1/x');
  const config: Config = { databaseUrl: 'postgres://x:***@127.0.0.1:1/x', host: '127.0.0.1', port: 0, logins: false, logLevel: 'info', publicUrl: 'http://127.0.0.1:7430', trustProxy: [], backupDir: null, backupKeep: 14, skipPreMigrationDump: false, jobs: true, diskBudgetGb: null, redact: DEFAULT_REDACT, ...(noWeb ? {} : { webDir: dir }), ...over };
  const a = buildApp({ config, pool, logStream: { write: (l: string) => { lines.push(l); } } });
  a.addHook('onClose', async () => { await pool.end(); });
  apps.push(a);
  await a.ready();
  return a;
}

const HTML = { accept: 'text/html,application/xhtml+xml', host: '127.0.0.1' };

describe('static serving (P13)', () => {
  it('page routes answer index.html with no-cache, the CSP and the security headers', async () => {
    const a = await make();
    for (const url of ['/', '/login', '/setup', '/invite', '/reset', '/admin/projects', '/admin/projects/support-bot', '/admin/users', '/admin/audit', '/p/support-bot/runs', '/anything/else']) {
      const r = await a.inject({ url, headers: HTML });
      expect(r.statusCode, url).toBe(200);
      expect(r.headers['content-type'], url).toMatch(/^text\/html/);
      expect(r.body, url).toBe(INDEX);
      expect(r.headers['cache-control'], url).toBe(NO_CACHE);
      expect(r.headers['content-security-policy'], url).toBe(CSP);
      expect(r.headers['x-content-type-options'], url).toBe('nosniff');
      expect(r.headers['referrer-policy'], url).toBe('strict-origin-when-cross-origin');
    }
  });

  it('the CSP is the plan\'s P12 policy, exactly', () => {
    expect(CSP).toBe("default-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'self'");
  });

  it('/index.html itself is no-cache, never immutable', async () => {
    const r = await (await make()).inject({ url: '/index.html' });
    expect(r.statusCode).toBe(200);
    expect(r.headers['cache-control']).toBe(NO_CACHE);
    expect(r.headers['content-security-policy']).toBe(CSP);
  });

  it('/assets/* are immutable for a year, with the security headers', async () => {
    const a = await make();
    for (const url of ['/assets/index-abc123.js', '/assets/index-abc123.css']) {
      const r = await a.inject({ url });
      expect(r.statusCode, url).toBe(200);
      expect(r.headers['cache-control'], url).toBe(IMMUTABLE);
      expect(r.headers['content-security-policy'], url).toBe(CSP);
      expect(r.headers['x-content-type-options'], url).toBe('nosniff');
    }
    expect((await a.inject({ url: '/assets/index-abc123.js' })).headers['content-type']).toMatch(/javascript/);
  });

  it('a missing asset is a 404 problem, never the app shell', async () => {
    const r = await (await make()).inject({ url: '/assets/missing.js', headers: HTML });
    expect(r.statusCode).toBe(404);
    expect(r.headers['content-type']).toMatch(/^application\/problem\+json/);
    expect(r.json()).toMatchObject({ code: 'NOT_FOUND' });
  });

  it('unknown /api, /v1 and /otlp paths stay 404 problem JSON, even when the client accepts HTML', async () => {
    const a = await make();
    for (const url of ['/api/nope', '/api', '/v1/nope']) {
      const r = await a.inject({ url, headers: HTML });
      expect(r.statusCode, url).toBe(404);
      expect(r.headers['content-type'], url).toMatch(/^application\/problem\+json/);
      expect(r.headers['content-security-policy'], url).toBeUndefined();
    }
    // stage 9.2: `/otlp` is the OTLP receiver's scope now; its 404 is a `google.rpc.Status` in OTLP/JSON (phase-9 §6.3),
    // still never the app shell
    for (const url of ['/otlp/v1/traces', '/otlp/v1/metrics', '/otlp/nope']) {
      const r = await a.inject({ url, headers: HTML });
      expect(r.statusCode, url).toBe(404);
      expect(r.headers['content-type'], url).toBe('application/json');
      expect(r.json(), url).toMatchObject({ code: 5 });
      expect(r.headers['content-security-policy'], url).toBeUndefined();
    }
  });

  it('a JSON-only client and a non-GET method get the 404 problem, not the shell', async () => {
    const a = await make();
    expect((await a.inject({ url: '/admin/users', headers: { accept: 'application/json', host: '127.0.0.1' } })).statusCode).toBe(404);
    expect((await a.inject({ method: 'POST', url: '/admin/users', headers: HTML, payload: '{}' })).statusCode).toBe(404);
  });

  it('HEAD on a page route answers like GET without a body', async () => {
    const r = await (await make()).inject({ method: 'HEAD', url: '/admin/users', headers: HTML });
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-security-policy']).toBe(CSP);
  });

  it('the API keeps its own headers (no CSP, no-store)', async () => {
    const r = await (await make()).inject({ url: '/healthz' });
    expect(r.statusCode).toBe(200);
    const api = await (await make()).inject({ url: '/api/auth/me', headers: { host: '127.0.0.1' } });
    expect(api.headers['cache-control']).toBe('no-store');
    expect(api.headers['content-security-policy']).toBeUndefined();
  });

  it('no index.html → the API only, one log line, page routes 404', async () => {
    const empty = mkdtempSync(join(tmpdir(), 'steward-web-empty-'));
    try {
      const a = await make({ webDir: empty });
      const r = await a.inject({ url: '/admin/users', headers: HTML });
      expect(r.statusCode).toBe(404);
      const notBuilt = lines.filter((l) => l.includes('the web app is not built'));
      expect(notBuilt).toHaveLength(1);
      expect(notBuilt[0]).toContain(empty);
    } finally { rmSync(empty, { recursive: true, force: true }); }
  });

  it('no webDir (tests, benches) → the API only and no log line', async () => {
    const a = await make({}, true);
    expect((await a.inject({ url: '/', headers: HTML })).statusCode).toBe(404);
    expect(lines.filter((l) => l.includes('not built'))).toHaveLength(0);
  });

  it('wantsShell: the fallback rule', () => {
    const r = (method: string, url: string, accept?: string) => ({ method, url, headers: accept === undefined ? {} : { accept } });
    expect(wantsShell(r('GET', '/admin/users', 'text/html'))).toBe(true);
    expect(wantsShell(r('GET', '/admin/users', '*/*'))).toBe(true);
    expect(wantsShell(r('GET', '/admin/users'))).toBe(true);
    expect(wantsShell(r('GET', '/admin/users', 'application/json'))).toBe(false);
    expect(wantsShell(r('GET', '/apiary', 'text/html'))).toBe(true);
    expect(wantsShell(r('GET', '/api?x=1', 'text/html'))).toBe(false);
    expect(wantsShell(r('GET', '/assets', 'text/html'))).toBe(false);
    expect(wantsShell(r('DELETE', '/admin/users', 'text/html'))).toBe(false);
  });
});
