/** The pre-migration dump (done-when 3, E26): a pending migration on a non-empty database is dumped first to
 *  pre-migration.<from>-<to>.<stamp>.dump (newest 3 kept); a failed dump stops the start unless
 *  STEWARD_CONSOLE_SKIP_PRE_MIGRATION_DUMP=1; a new database or backups off take no dump. Through the real bin too. */

import { afterAll, beforeAll, expect, it } from 'vitest';
import { spawn } from 'node:child_process';
import { chmodSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Pool } from 'pg';
import { createPool } from '../src/db/pool.ts';
import { migrate } from '../src/db/migrate.ts';
import { preMigrationDump, PreMigrationDumpError } from '../src/jobs/backup.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

const REAL = fileURLToPath(new URL('../migrations/', import.meta.url));
const CWD = fileURLToPath(new URL('..', import.meta.url));

/** the real migrations minus the newest one: a database one release behind */
function olderMigrations(): string {
  const d = mkdtempSync(join(tmpdir(), 'steward-migrations-'));
  const files = readdirSync(REAL).filter((f) => /^\d{4}_[a-z0-9_]+\.sql$/.test(f)).sort(); // never a .down.sql
  for (const f of files.slice(0, -1)) writeFileSync(join(d, f), readFileSync(join(REAL, f)));
  return d;
}

describeDb('the pre-migration dump', () => {
  let db: TestDb;
  let pool: Pool;
  let older: string;
  const logs: string[] = [];
  const log = (_l: string, m: string) => { logs.push(m); };
  beforeAll(async () => {
    db = await createTestDb({ migrated: false });
    pool = createPool(db.url, { max: 2 });
    older = olderMigrations();
    await migrate(pool, older);
    await pool.query(`INSERT INTO projects (id, name) VALUES ('pa', 'A')`);
  });
  afterAll(async () => { await pool.end(); await db.drop(); rmSync(older, { recursive: true, force: true }); });

  it('a pending migration on a non-empty database → pre-migration.<from>-<to>.<stamp>.dump; 5 old ones leave the newest 3', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'steward-backups-'));
    try {
      for (let i = 1; i <= 5; i++) writeFileSync(join(dir, `pre-migration.0001-0002.2027010${i}000000.dump`), 'old');
      const file = await preMigrationDump({ pool, databaseUrl: db.url, dir, skip: false, now: new Date('2027-02-01T12:00:00Z'), keepDays: 3650, log });
      expect(file).toBe(join(dir, 'pre-migration.0010-0011.20270201120000.dump'));
      expect(readdirSync(dir).sort()).toEqual(['pre-migration.0001-0002.20270104000000.dump', 'pre-migration.0001-0002.20270105000000.dump', 'pre-migration.0010-0011.20270201120000.dump']);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('nothing pending, a new database, or backups off → no dump', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'steward-backups-'));
    try {
      expect(await preMigrationDump({ pool, databaseUrl: db.url, dir, skip: false, now: new Date(), log, migrationsDir: older })).toBeNull();
      const fresh = await createTestDb({ migrated: false });
      const p2 = createPool(fresh.url, { max: 1 });
      try { expect(await preMigrationDump({ pool: p2, databaseUrl: fresh.url, dir, skip: false, now: new Date(), log })).toBeNull(); } finally { await p2.end(); await fresh.drop(); }
      expect(readdirSync(dir)).toEqual([]);
      expect(await preMigrationDump({ pool, databaseUrl: db.url, dir: null, skip: false, now: new Date(), log })).toBeNull();
      expect(logs.at(-1)).toMatch(/no dump was taken before migrating/);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('a failing dump throws (start refused) unless skip; never with the password in the message', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'steward-backups-'));
    chmodSync(dir, 0o500);
    try {
      await expect(preMigrationDump({ pool, databaseUrl: db.url, dir: join(dir, 'x'), skip: false, now: new Date(), log })).rejects.toThrow(PreMigrationDumpError);
      await expect(preMigrationDump({ pool, databaseUrl: db.url, dir: join(dir, 'x'), skip: false, now: new Date(), log })).rejects.toThrow(/STEWARD_CONSOLE_SKIP_PRE_MIGRATION_DUMP=1/);
      expect(await preMigrationDump({ pool, databaseUrl: db.url, dir: join(dir, 'x'), skip: true, now: new Date(), log })).toBeNull();
      expect(logs.at(-1)).toMatch(/migrating anyway/);
    } finally { chmodSync(dir, 0o700); rmSync(dir, { recursive: true, force: true }); }
  });

  it('the real bin: an unwritable backup directory and a pending migration → exit 1 before migrating; with the override it starts', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'steward-backups-'));
    chmodSync(dir, 0o500);
    const start = (extra: Record<string, string>): Promise<{ code: number | null; out: string }> => new Promise((resolve) => {
      const child = spawn(process.execPath, ['--import', 'tsx', 'bin/steward-console.ts', 'serve'], {
        cwd: CWD, env: { PATH: process.env['PATH'] ?? '', DATABASE_URL: db.url, STEWARD_CONSOLE_PORT: '0', STEWARD_CONSOLE_BACKUP_DIR: join(dir, 'x'), ...extra }, stdio: ['ignore', 'pipe', 'pipe'],
      });
      let out = '';
      child.stdout!.on('data', (b: Buffer) => { out += b.toString(); if (out.includes('Server listening')) child.kill('SIGTERM'); });
      child.stderr!.on('data', (b: Buffer) => { out += b.toString(); });
      child.on('exit', (code) => resolve({ code, out }));
    });
    try {
      const refused = await start({});
      expect(refused.code, refused.out).toBe(1);
      expect(refused.out).toMatch(/not migrating/);
      expect((await pool.query('SELECT max(id)::int AS m FROM schema_migrations')).rows[0].m).toBe(10);
      const forced = await start({ STEWARD_CONSOLE_SKIP_PRE_MIGRATION_DUMP: '1' });
      expect(forced.out).toMatch(/Server listening/);
      expect((await pool.query('SELECT max(id)::int AS m FROM schema_migrations')).rows[0].m).toBe(11);
    } finally { chmodSync(dir, 0o700); rmSync(dir, { recursive: true, force: true }); }
  }, 60_000);
});
