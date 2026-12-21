/** /healthz and /readyz (done-when 3), and the pool's 503 mapping (E24). */

import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Pool, PoolClient } from 'pg';
import { buildApp } from '../src/app.ts';
import type { Config } from '../src/config.ts';
import { DEFAULT_REDACT } from '../src/config.ts';
import { createPool } from '../src/db/pool.ts';
import { migrate } from '../src/db/migrate.ts';
import { closedPort } from './helpers/net.ts';
import { createTestDb, describeDb } from './helpers/pg.ts';

const FIXTURES = fileURLToPath(new URL('./fixtures/migrations/', import.meta.url));
const REAL = fileURLToPath(new URL('../migrations/', import.meta.url));
const config = (databaseUrl: string): Config => ({ databaseUrl, host: '127.0.0.1', port: 0, logins: false, logLevel: 'silent', publicUrl: 'http://127.0.0.1:7430', trustProxy: [], backupDir: null, backupKeep: 14, skipPreMigrationDump: false, jobs: true, diskBudgetGb: null, redact: DEFAULT_REDACT });
const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => { for (const f of cleanup.splice(0).reverse()) await f(); });

function app(pool: Pool, migrationsDir: string) {
  const a = buildApp({ config: config('postgres://x@127.0.0.1/x'), pool, migrationsDir });
  cleanup.push(() => a.close());
  return a;
}

describe('health without a database', () => {
  it('/healthz is 200 even when Postgres is down; /readyz is 503 DB_UNAVAILABLE with Retry-After', async () => {
    const pool = createPool(`postgres://x:y@127.0.0.1:${await closedPort()}/x`);
    cleanup.push(() => pool.end());
    const a = app(pool, REAL);
    expect((await a.inject({ url: '/healthz' })).json()).toEqual({ status: 'ok' });
    const r = await a.inject({ url: '/readyz' });
    expect(r.statusCode).toBe(503);
    expect(r.headers['content-type']).toBe('application/problem+json; charset=utf-8');
    expect(r.headers['retry-after']).toBe('1');
    expect(r.json()).toMatchObject({ status: 503, code: 'DB_UNAVAILABLE', title: 'Service Unavailable' });
  });
});

describeDb('readiness (Postgres)', () => {
  async function db(): Promise<Pool> {
    const t = await createTestDb({ migrated: false });
    const pool = createPool(t.url, { max: 2 });
    cleanup.push(() => t.drop(), () => pool.end());
    return pool;
  }

  it('/readyz is 200 once every known migration is applied', async () => {
    const pool = await db();
    await migrate(pool, FIXTURES);
    const r = await app(pool, FIXTURES).inject({ url: '/readyz' });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ status: 'ready', migrations: 2 });
  });

  it('/readyz is 503 NOT_READY while a migration is pending', async () => {
    const pool = await db();
    const older = mkdtempSync(join(tmpdir(), 'steward-migrations-'));
    copyFileSync(join(FIXTURES, '0001_first.sql'), join(older, '0001_first.sql'));
    await migrate(pool, older);
    const r = await app(pool, FIXTURES).inject({ url: '/readyz' });
    expect(r.statusCode).toBe(503);
    expect(r.json()).toMatchObject({ code: 'NOT_READY', detail: '1 migration(s) pending' });
  });

  it('/readyz is 503 NOT_READY before the migrator ever ran', async () => {
    const pool = await db();
    const r = await app(pool, FIXTURES).inject({ url: '/readyz' });
    expect(r.statusCode).toBe(503);
    expect(r.json()).toMatchObject({ code: 'NOT_READY' });
  });

  it('a pool with no free client for 2 s answers 503 DB_BUSY with Retry-After: 2', async () => {
    const t = await createTestDb();
    const pool = createPool(t.url, { max: 1 });
    cleanup.push(() => t.drop(), () => pool.end());
    const held: PoolClient = await pool.connect();
    cleanup.push(async () => held.release());
    const started = Date.now();
    const r = await app(pool, REAL).inject({ url: '/readyz' });
    expect(Date.now() - started).toBeGreaterThanOrEqual(1_900);
    expect(r.statusCode).toBe(503);
    expect(r.headers['retry-after']).toBe('2');
    expect(r.json()).toMatchObject({ code: 'DB_BUSY' });
  });
});
