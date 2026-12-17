/** The migrator (plan E12; done-when 2) against a real Postgres. */

import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, writeFileSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Pool } from 'pg';
import { createPool } from '../src/db/pool.ts';
import { listMigrations, migrate, MigrateError } from '../src/db/migrate.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

const FIXTURES = fileURLToPath(new URL('./fixtures/migrations/', import.meta.url));
const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => { for (const f of cleanup.splice(0).reverse()) await f(); });

async function emptyDb(): Promise<{ db: TestDb; pool: Pool }> {
  const db = await createTestDb({ migrated: false });
  const pool = createPool(db.url, { max: 4 });
  cleanup.push(() => db.drop(), () => pool.end());
  return { db, pool };
}

function dirWith(files: Record<string, string>): string {
  const d = mkdtempSync(join(tmpdir(), 'steward-migrations-'));
  for (const [f, sql] of Object.entries(files)) writeFileSync(join(d, f), sql);
  return d;
}

describe('listMigrations', () => {
  it('reads NNNN_name.sql in id order and ignores other files', () => {
    expect(listMigrations(FIXTURES).map((m) => [m.id, m.name])).toEqual([[1, '0001_first'], [2, '0002_second']]);
  });
  it('refuses a .sql file with a bad name, and two files with one id', () => {
    expect(() => listMigrations(dirWith({ '1_x.sql': 'select 1' }))).toThrow(MigrateError);
    expect(() => listMigrations(dirWith({ '0001_a.sql': 'select 1', '0001_b.sql': 'select 1' }))).toThrow(/share id 0001/);
  });
  it('the real migrations directory is valid', () => {
    expect(() => listMigrations(fileURLToPath(new URL('../migrations/', import.meta.url)))).not.toThrow();
  });
});

describeDb('migrate (Postgres)', () => {
  it('applies every migration in order, records them, and a second run applies nothing', async () => {
    const { pool } = await emptyDb();
    expect(await migrate(pool, FIXTURES)).toEqual({ ran: ['0001_first', '0002_second'], applied: 2 });
    expect((await pool.query('SELECT id, name FROM schema_migrations ORDER BY id')).rows).toEqual([{ id: 1, name: '0001_first' }, { id: 2, name: '0002_second' }]);
    expect((await pool.query('SELECT count(*)::int AS n FROM fixture_two')).rows[0]).toEqual({ n: 1 });
    expect(await migrate(pool, FIXTURES)).toEqual({ ran: [], applied: 2 });
  });

  it('two migrators started together both succeed and apply each migration once', async () => {
    const { pool } = await emptyDb();
    const pause = () => new Promise<void>((r) => setTimeout(r, 300)); // widen the race window
    const results = await Promise.allSettled([migrate(pool, FIXTURES, { afterLock: pause }), migrate(pool, FIXTURES, { afterLock: pause })]);
    const failures = results.filter((r) => r.status === 'rejected').map((r) => String((r as PromiseRejectedResult).reason?.code ?? (r as PromiseRejectedResult).reason));
    expect(failures).toEqual([]);
    const ran = results.flatMap((r) => (r.status === 'fulfilled' ? r.value.ran : []));
    expect(ran.sort()).toEqual(['0001_first', '0002_second']);
    expect((await pool.query('SELECT count(*)::int AS n FROM schema_migrations')).rows[0]).toEqual({ n: 2 });
  });

  it('a database holding an unknown migration id refuses: DB_NEWER_THAN_CODE, nothing applied', async () => {
    const { pool } = await emptyDb();
    await migrate(pool, dirWith({}));
    await pool.query("INSERT INTO schema_migrations (id, name) VALUES (9, '0009_from_a_newer_build')");
    const err = await migrate(pool, FIXTURES).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(MigrateError);
    expect((err as MigrateError).code).toBe('DB_NEWER_THAN_CODE');
    expect((err as Error).message).toMatch(/0009/);
    expect((await pool.query("SELECT to_regclass('fixture_one') AS t")).rows[0]).toEqual({ t: null });
  });

  it('a failing migration rolls back the whole run (earlier migrations of the same run too)', async () => {
    const { pool } = await emptyDb();
    const dir = dirWith({ '0003_broken.sql': 'CREATE TABLE fixture_three (id integer); SELECT * FROM no_such_table;' });
    copyFileSync(join(FIXTURES, '0001_first.sql'), join(dir, '0001_first.sql'));
    const err = await migrate(pool, dir).catch((e: unknown) => e);
    expect((err as MigrateError).code).toBe('MIGRATION_FAILED');
    expect((err as Error).message).toMatch(/0003_broken/);
    expect((await pool.query("SELECT to_regclass('fixture_one') AS a, to_regclass('fixture_three') AS b, to_regclass('schema_migrations') AS m")).rows[0]).toEqual({ a: null, b: null, m: null });
  });

  it('applies only what is new when the build gains a migration', async () => {
    const { pool } = await emptyDb();
    const dir = dirWith({});
    copyFileSync(join(FIXTURES, '0001_first.sql'), join(dir, '0001_first.sql'));
    expect((await migrate(pool, dir)).ran).toEqual(['0001_first']);
    expect(await migrate(pool, FIXTURES)).toEqual({ ran: ['0002_second'], applied: 2 });
  });
});
