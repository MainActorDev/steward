/** The migrator (plan E12). Numbered SQL files `NNNN_name.sql`, applied in ONE transaction that holds
 *  `pg_advisory_xact_lock`, so two Console processes starting at once apply each migration exactly once; each file
 *  runs in its own savepoint and is recorded in `schema_migrations`. A database that holds a migration id this build
 *  does not know refuses to start (DB_NEWER_THAN_CODE). A process killed mid-run leaves nothing half-applied: the
 *  open transaction rolls back when its connection goes. */

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Pool } from 'pg';

export const MIGRATIONS_DIR = fileURLToPath(new URL('../../migrations/', import.meta.url));
/** 'STEW' — the migration lock; background jobs use another key (stage 1.5) */
export const MIGRATION_LOCK_KEY = 0x5354_4557;

export interface Migration { id: number; name: string; file: string }

export class MigrateError extends Error {
  readonly code: 'DB_NEWER_THAN_CODE' | 'MIGRATION_FAILED' | 'BAD_MIGRATION_FILE';
  constructor(code: MigrateError['code'], message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'MigrateError';
    this.code = code;
  }
}

const FILE = /^(\d{4})_([a-z0-9_]+)\.sql$/;
/** a migration's inverse, `NNNN_name.down.sql` (phase-8 plan D21), run only by `migrate --down-to` */
export const DOWN_SUFFIX = '.down.sql';

/** The migrations a directory holds, sorted by id. Other files are ignored unless they end in .sql; down files
 *  (`NNNN_name.down.sql`) are never applied by `migrate` (see `migrate-down.ts`). */
export function listMigrations(dir: string): Migration[] {
  const out: Migration[] = [];
  for (const f of readdirSync(dir).sort()) {
    if (!f.endsWith('.sql') || f.endsWith(DOWN_SUFFIX)) continue;
    const m = FILE.exec(f);
    if (!m) throw new MigrateError('BAD_MIGRATION_FILE', `migration file name must be NNNN_name.sql: ${f}`);
    const id = Number(m[1]);
    if (out.some((x) => x.id === id)) throw new MigrateError('BAD_MIGRATION_FILE', `two migration files share id ${m[1]}`);
    out.push({ id, name: `${m[1]}_${m[2]}`, file: join(dir, f) });
  }
  return out.sort((a, b) => a.id - b.id);
}

/** what `migrate` would do: the newest applied id (0 = none, or no `schema_migrations` yet) and the known ids not
 *  applied yet; read without the lock (the pre-migration dump decides from it) */
export async function pendingMigrations(pool: Pool, dir: string = MIGRATIONS_DIR): Promise<{ from: number; to: number; pending: number[] }> {
  const known = listMigrations(dir);
  const exists = (await pool.query<{ t: string | null }>(`SELECT to_regclass('schema_migrations')::text AS t`)).rows[0]!.t !== null;
  const done = exists ? new Set((await pool.query<{ id: number }>('SELECT id FROM schema_migrations')).rows.map((r) => r.id)) : new Set<number>();
  const pending = known.filter((m) => !done.has(m.id)).map((m) => m.id);
  return { from: done.size ? Math.max(...done) : 0, to: known.length ? known[known.length - 1]!.id : 0, pending };
}

export interface MigrateHooks {
  /** test seam: runs while the lock is held, before anything is read */
  afterLock?: () => Promise<void>;
}

export async function migrate(pool: Pool, dir: string = MIGRATIONS_DIR, hooks: MigrateHooks = {}): Promise<{ ran: string[]; applied: number }> {
  const known = listMigrations(dir);
  const client = await pool.connect();
  let broken = false;
  try {
    await client.query('BEGIN');
    try {
      await client.query('SET LOCAL statement_timeout = 0');
      await client.query('SELECT pg_advisory_xact_lock($1)', [MIGRATION_LOCK_KEY]);
      await hooks.afterLock?.();
      await client.query('CREATE TABLE IF NOT EXISTS schema_migrations (id integer PRIMARY KEY, name text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())');
      const done = new Set<number>((await client.query<{ id: number }>('SELECT id FROM schema_migrations')).rows.map((r) => r.id));
      const unknown = [...done].filter((id) => !known.some((k) => k.id === id)).sort((a, b) => a - b);
      if (unknown.length > 0) {
        throw new MigrateError('DB_NEWER_THAN_CODE', `the database holds migration(s) ${unknown.map((i) => String(i).padStart(4, '0')).join(', ')} that this Console build does not know; run the newer build, or restore the pre-migration dump`);
      }
      const ran: string[] = [];
      for (const m of known) {
        if (done.has(m.id)) continue;
        await client.query('SAVEPOINT migration');
        try {
          await client.query(readFileSync(m.file, 'utf8'));
        } catch (err) {
          throw new MigrateError('MIGRATION_FAILED', `migration ${m.name} failed: ${(err as Error).message}`, { cause: err });
        }
        await client.query('INSERT INTO schema_migrations (id, name) VALUES ($1, $2)', [m.id, m.name]);
        await client.query('RELEASE SAVEPOINT migration');
        ran.push(m.name);
      }
      await client.query('COMMIT');
      return { ran, applied: done.size + ran.length };
    } catch (err) {
      await client.query('ROLLBACK').catch(() => { broken = true; });
      throw err;
    }
  } finally {
    client.release(broken);
  }
}
