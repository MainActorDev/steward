/** An app on a per-file test database, with JSON + same-origin headers by default, and sign-in helpers. */

import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import type { Pool } from 'pg';
import { buildApp, type AppDeps } from '../../src/app.ts';
import { DEFAULT_REDACT, type Config } from '../../src/config.ts';
import { createPool } from '../../src/db/pool.ts';
import { hashPassword } from '../../src/accounts/passwords.ts';
import { SESSION_COOKIE } from '../../src/accounts/sessions.ts';
import type { TestDb } from './pg.ts';

export const PUBLIC_URL = 'https://console.test';
export const PASSWORD = 'correct horse battery staple';
export const SAME_ORIGIN = { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' } as const;

export function testConfig(db: TestDb | null, over: Partial<Config> = {}): Config {
  return { databaseUrl: db?.url ?? 'postgres://x:y@127.0.0.1:1/x', host: '127.0.0.1', port: 7430, logins: true, logLevel: 'silent', publicUrl: PUBLIC_URL, trustProxy: [], backupDir: null, backupKeep: 14, skipPreMigrationDump: false, jobs: true, diskBudgetGb: null, redact: DEFAULT_REDACT, ...over };
}

export interface TestApp { app: FastifyInstance; pool: Pool; close(): Promise<void> }

export async function makeApp(db: TestDb, over: Partial<Config> = {}, deps: Partial<AppDeps> = {}): Promise<TestApp> {
  const pool = createPool(db.url, { max: 5 });
  const app = buildApp({ config: testConfig(db, over), pool, ...deps });
  await app.ready();
  return { app, pool, close: async () => { await app.close(); await pool.end(); } };
}

export async function truncateAll(pool: Pool): Promise<void> {
  await pool.query('TRUNCATE users, sessions, invites, reset_tokens, setup_tokens, audit_log, login_events, projects, project_keys, spans, usage, unknown_events, ingest_rejections CASCADE');
}

export interface CallOptions { body?: unknown; cookie?: string | null; headers?: Record<string, string>; raw?: string; remoteAddress?: string }

/** one request; state-changing methods send JSON (`{}` by default) with Sec-Fetch-Site: same-origin */
export function call(app: FastifyInstance, method: string, url: string, o: CallOptions = {}): Promise<LightMyRequestResponse> {
  const write = !['GET', 'HEAD', 'OPTIONS'].includes(method);
  const headers: Record<string, string> = { host: 'localhost:7430', ...(write ? SAME_ORIGIN : {}), ...(o.cookie ? { cookie: `${SESSION_COOKIE}=${o.cookie}` } : {}), ...o.headers };
  return app.inject({
    method: method as 'GET', url, headers,
    ...(write ? { payload: o.raw ?? JSON.stringify(o.body ?? {}) } : {}),
    ...(o.remoteAddress ? { remoteAddress: o.remoteAddress } : {}),
  });
}

export async function seedUser(pool: Pool, u: { email: string; name?: string; role?: 'admin' | 'member'; password?: string | null; disabled?: boolean }): Promise<string> {
  const hash = u.password === null ? null : await hashPassword(u.password ?? PASSWORD);
  const r = await pool.query<{ id: string }>('INSERT INTO users (email, name, role, password_hash, disabled_at) VALUES ($1, $2, $3, $4, $5) RETURNING id', [u.email, u.name ?? u.email.split('@')[0], u.role ?? 'member', hash, u.disabled ? new Date() : null]);
  return r.rows[0]!.id;
}

/** the session cookie value from a response's Set-Cookie, or null */
export function sessionCookie(r: LightMyRequestResponse): string | null {
  const c = r.cookies.find((x) => x.name === SESSION_COOKIE);
  return c && c.value !== '' ? c.value : null;
}

export async function login(app: FastifyInstance, email: string, password = PASSWORD, o: CallOptions = {}): Promise<string> {
  const r = await call(app, 'POST', '/api/auth/login', { ...o, body: { email, password } });
  if (r.statusCode !== 200) throw new Error(`login ${email} → ${r.statusCode} ${r.body}`);
  return sessionCookie(r)!;
}
