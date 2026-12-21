/** The daily backup (E10, E25, E37, DC10): one `pg_dump` of the whole database whose row counts are taken in the dump's
 *  own snapshot (`BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY` → `pg_export_snapshot()` → count every table →
 *  `pg_dump --snapshot`), so the weekly restore check can compare exactly. Written as
 *  `steward-console.<YYYYMMDD>.dump` via `.part` + rename; the newest `keep` stay; empty leftovers and stale `.part`
 *  files go; the backup volume's free bytes are recorded (System page, phase 3). */

import { mkdirSync, statfsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { Pool, PoolClient } from 'pg';
import { dumpTo, scrub, type ToolOptions } from './pg-tools.ts';
import { pruneDaily, pruneParts, prunePreMigration } from './prune.ts';
import { stampOf } from './pg-tools.ts';
import { pendingMigrations } from '../db/migrate.ts';
import type { RunOutcome } from './runs.ts';

export interface BackupOptions { pool: Pool; databaseUrl: string; dir: string; keep: number; now: Date; tools?: ToolOptions }

export const dailyName = (now: Date): string => `steward-console.${now.toISOString().slice(0, 10).replace(/-/g, '')}.dump`;

/** row counts of every table of the current schema, in the caller's transaction (its snapshot) */
export async function countTables(c: PoolClient | Pool): Promise<Record<string, number>> {
  const tables = (await c.query<{ t: string }>(
    `SELECT table_name AS t FROM information_schema.tables WHERE table_schema = current_schema() AND table_type = 'BASE TABLE' ORDER BY table_name`)).rows;
  const out: Record<string, number> = {};
  for (const { t } of tables) out[t] = Number((await c.query<{ n: string }>(`SELECT count(*) AS n FROM "${t.replace(/"/g, '""')}"`)).rows[0]!.n);
  return out;
}

export function freeBytes(dir: string): number | null {
  try { const s = statfsSync(dir); return Number(s.bavail) * Number(s.bsize); } catch { return null; }
}

export async function runBackup(o: BackupOptions): Promise<RunOutcome> {
  const file = join(o.dir, dailyName(o.now));
  try {
    mkdirSync(o.dir, { recursive: true, mode: 0o700 });
    const strays = pruneParts(o.dir);
    const client = await o.pool.connect();
    let counts: Record<string, number>;
    let broken = false;
    try {
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      await client.query('SET LOCAL statement_timeout = 0');
      const snapshot = (await client.query<{ s: string }>('SELECT pg_export_snapshot() AS s')).rows[0]!.s;
      counts = await countTables(client);
      await dumpTo(file, o.databaseUrl, { ...o.tools, snapshot });
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => { broken = true; });
      throw err;
    } finally {
      client.release(broken);
    }
    // D19: only after this dump succeeded — daily dumps by count and age (never the newest), pre-migration dumps by age
    const pruned = [...strays, ...pruneDaily(o.dir, o.keep, o.now), ...prunePreMigration(o.dir, o.keep, o.now)];
    return { result: 'ok', details: { file, bytes: statSync(file).size, counts, pruned, freeBytes: freeBytes(o.dir) } };
  } catch (err) {
    return { result: 'failed', details: { file, error: scrub((err as Error).message, o.databaseUrl), freeBytes: freeBytes(o.dir) } };
  }
}

// ------------------------------------------------------------------------------------------- pre-migration dump (E26)

export class PreMigrationDumpError extends Error {
  constructor(message: string) { super(message); this.name = 'PreMigrationDumpError'; }
}

export const preMigrationName = (from: number, to: number, now: Date): string =>
  `pre-migration.${String(from).padStart(4, '0')}-${String(to).padStart(4, '0')}.${stampOf(now)}.dump`;

/** before `migrate`: when a migration is pending on a database that already holds one, dump it to
 *  `pre-migration.<from>-<to>.<stamp>.dump` and keep the newest 3. A failed dump throws `PreMigrationDumpError` unless
 *  `skip` (STEWARD_CONSOLE_SKIP_PRE_MIGRATION_DUMP=1), which only logs. Returns the file written, or why none was. */
export async function preMigrationDump(o: {
  pool: Pool; databaseUrl: string; dir: string | null; skip: boolean; now: Date; migrationsDir?: string; tools?: ToolOptions;
  /** D19: pre-migration dumps older than this many days are pruned after the new one is written (`STEWARD_CONSOLE_BACKUP_KEEP`) */
  keepDays?: number;
  log: (level: 'info' | 'warn', msg: string, extra?: Record<string, unknown>) => void;
}): Promise<string | null> {
  const p = await pendingMigrations(o.pool, o.migrationsDir);
  if (p.pending.length === 0 || p.from === 0) return null; // nothing to migrate, or a new database: nothing to save
  if (o.dir === null) { o.log('warn', 'backups are off (STEWARD_CONSOLE_BACKUP_DIR is not set): no dump was taken before migrating', { from: p.from, to: p.to }); return null; }
  const file = join(o.dir, preMigrationName(p.from, p.to, o.now));
  try {
    mkdirSync(o.dir, { recursive: true, mode: 0o700 });
    await dumpTo(file, o.databaseUrl, o.tools ?? {});
  } catch (err) {
    const msg = `the dump before migrating ${p.from} → ${p.to} failed: ${scrub((err as Error).message, o.databaseUrl)}`;
    if (!o.skip) throw new PreMigrationDumpError(`${msg}; not migrating. Fix the backup directory, or set STEWARD_CONSOLE_SKIP_PRE_MIGRATION_DUMP=1 to migrate without it`);
    o.log('warn', `${msg}; migrating anyway (STEWARD_CONSOLE_SKIP_PRE_MIGRATION_DUMP=1)`);
    return null;
  }
  const pruned = prunePreMigration(o.dir, o.keepDays ?? 14, o.now);
  o.log('info', `dumped the database before migrating ${p.from} → ${p.to}`, { file, pruned });
  return file;
}
