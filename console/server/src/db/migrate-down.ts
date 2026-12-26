/** `steward-console migrate --down-to <id>` (phase-8 plan D21, §17, review W2, W16, W19; p11, p16).
 *
 *  Order: (1) every applied migration above the target must ship `NNNN_name.down.sql`, else `MIGRATION_NO_DOWN`
 *  (nothing touched, no dump); (2) the CONSOLE_RUNNING guard, unless `force`: the presence key is taken EXCLUSIVELY
 *  with `pg_try_advisory_lock` (a running Console holds it shared, `presence.ts`) and `pg_stat_activity` must list no
 *  other `steward-console%` session in this database — the lock is kept until the command ends, so a Console that
 *  starts meanwhile cannot take its presence; (3) the pre-down dump through the released `dumpTo()` (credentials as
 *  `PG*` env, never argv; `.part` then rename; scrubbed error text), named `pre-migration.<from>-<to>.<stamp>.dump`
 *  so the released pruning and the System page's dump list cover it — nothing is pruned here, so the upgrade's own
 *  pre-migration dump (the fallback) is never removed by a down; no backup dir and no `dumpTo` → `DUMP_REQUIRED`
 *  unless `noDump`; (4) one transaction under the migration lock: the applied set is re-read, the keys of scope
 *  `evals` (when 0009 is reverted) and, when 0010 is reverted, the keys of scope `serve` and the projects queued for
 *  purge with their row counts are listed (ids and projects only), each down file runs newest first in its own savepoint and its
 *  `schema_migrations` row is removed, and one `migrated_down` audit row records ids, the dump's file name and the
 *  deleted key ids. The caller logs one line from the result. */

import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { Client, type ClientConfig } from 'pg';
import { audit, CLI_ACTOR } from '../accounts/audit.ts';
import { preMigrationName } from '../jobs/backup.ts';
import { dumpTo, scrub, type ToolOptions } from '../jobs/pg-tools.ts';
import { DOWN_SUFFIX, listMigrations, MIGRATION_LOCK_KEY, MIGRATIONS_DIR } from './migrate.ts';
import { PRESENCE_LOCK_KEY } from './presence.ts';

export const DOWN_APP = 'steward-console migrate';

export type MigrateDownCode = 'MIGRATION_NO_DOWN' | 'CONSOLE_RUNNING' | 'DUMP_REQUIRED' | 'DUMP_FAILED' | 'BAD_TARGET' | 'MIGRATION_FAILED';

export class MigrateDownError extends Error {
  readonly code: MigrateDownCode;
  /** CONSOLE_RUNNING: the other sessions (pid, application name, client address) */
  readonly sessions: ConsoleSession[];
  constructor(code: MigrateDownCode, message: string, o: { cause?: unknown; sessions?: ConsoleSession[] } = {}) {
    super(message, o.cause !== undefined ? { cause: o.cause } : undefined);
    this.name = 'MigrateDownError';
    this.code = code;
    this.sessions = o.sessions ?? [];
  }
}

export interface ConsoleSession { pid: number; applicationName: string; clientAddr: string | null }

export interface MigrateDownOptions {
  databaseUrl: string;
  target: number;
  /** the backup directory (`STEWARD_CONSOLE_BACKUP_DIR`); `dumpTo` wins when both are set */
  backupDir: string | null;
  dumpTo?: string | null;
  noDump?: boolean;
  force?: boolean;
  now?: Date;
  migrationsDir?: string;
  tools?: ToolOptions;
  /** test seam: runs inside the transaction after the down files, before COMMIT */
  beforeCommit?: (c: Client) => Promise<void>;
  /** called with the queued purges (0010's down) BEFORE the down file deletes them, so the CLI prints them first */
  onPurgeList?: (projects: { projectId: string; rows: number }[]) => void;
  /** called with the serve keys whose limits or budget 0011's down drops, BEFORE it runs (steward serve plan §17) */
  onKeyLimitsList?: (keys: { id: string; projectId: string }[]) => void;
}

export interface MigrateDownResult {
  from: number;
  to: number;
  reverted: string[];
  dump: string | null;
  deletedEvalKeys: { id: string; projectId: string }[];
  /** 0010's down (phase-9 §17): the `serve` keys it deletes, listed before it runs */
  deletedServeKeys: { id: string; projectId: string }[];
  /** 0010's down (r4 R4): projects queued for the background purge, deleted outright by the down step, with the
   *  spans + usage + content rows the cascade removes (about 4 s per 1 M rows) */
  purgedProjects: { projectId: string; rows: number }[];
  /** 0011's down (steward serve plan §17): the serve keys whose budget or rate limits it drops, listed before it runs */
  droppedKeyLimits: { id: string; projectId: string }[];
  forced: ConsoleSession[];
}

/** Other Console sessions in this database (the command's own connection excluded). Any `steward-console%` name
 *  counts: the request pool, the jobs lock, the presence connection, a restore check. */
export async function consoleSessions(c: Client): Promise<ConsoleSession[]> {
  const r = await c.query<{ pid: number; application_name: string; client_addr: string | null }>(
    `SELECT pid, application_name, client_addr::text FROM pg_stat_activity
      WHERE datname = current_database() AND pid <> pg_backend_pid() AND application_name LIKE 'steward-console%'
      ORDER BY pid`,
  );
  return r.rows.map((x) => ({ pid: x.pid, applicationName: x.application_name, clientAddr: x.client_addr }));
}

const pad = (n: number): string => String(n).padStart(4, '0');

export async function migrateDown(o: MigrateDownOptions): Promise<MigrateDownResult> {
  const dir = o.migrationsDir ?? MIGRATIONS_DIR;
  if (!Number.isInteger(o.target) || o.target < 0 || o.target > 9999) throw new MigrateDownError('BAD_TARGET', 'the target must be a migration id (0000–9999)');
  const known = listMigrations(dir);
  const c = new Client({ connectionString: o.databaseUrl, connectionTimeoutMillis: 5_000, application_name: DOWN_APP } as ClientConfig);
  await c.connect();
  try {
    const has = (await c.query<{ t: string | null }>(`SELECT to_regclass('schema_migrations')::text AS t`)).rows[0]!.t !== null;
    const applied = has ? (await c.query<{ id: number }>('SELECT id FROM schema_migrations ORDER BY id')).rows.map((r) => r.id) : [];
    const from = applied.length ? Math.max(...applied) : 0;
    const above = applied.filter((id) => id > o.target).sort((a, b) => b - a);
    if (above.length === 0) throw new MigrateDownError('BAD_TARGET', `the database is at ${pad(from)}; nothing above ${pad(o.target)} to revert`);
    const downFiles = new Map<number, { name: string; file: string }>();
    const missing: number[] = [];
    for (const id of above) {
      const m = known.find((k) => k.id === id);
      const file = m ? join(dir, `${m.name}${DOWN_SUFFIX}`) : null;
      if (!m || !file || !existsSync(file)) missing.push(id);
      else downFiles.set(id, { name: m.name, file });
    }
    if (missing.length > 0) {
      throw new MigrateDownError('MIGRATION_NO_DOWN', `migration(s) ${missing.map(pad).join(', ')} ship no down file; nothing was changed. Restore the pre-migration dump with the older image instead (docs/console.md#rollback)`);
    }

    // a missing dump location is a usage error: refused before anything else runs
    const target = o.dumpTo ?? o.backupDir;
    if (!o.noDump && !target) throw new MigrateDownError('DUMP_REQUIRED', 'no dump location: set STEWARD_CONSOLE_BACKUP_DIR or pass --dump-to <dir> (or --no-dump to skip the dump)');

    // (2) the guard: the exclusive presence lock (session level, kept until the connection ends) + the session list
    const forced: ConsoleSession[] = [];
    const free = (await c.query<{ ok: boolean }>('SELECT pg_try_advisory_lock($1) AS ok', [PRESENCE_LOCK_KEY])).rows[0]!.ok;
    const sessions = await consoleSessions(c);
    if (!free || sessions.length > 0) {
      if (!o.force) {
        const list = sessions.length ? sessions.map((s) => `pid ${s.pid} ${s.applicationName}${s.clientAddr ? ` from ${s.clientAddr}` : ''}`).join('; ') : 'a Console holds the presence lock';
        throw new MigrateDownError('CONSOLE_RUNNING', `a Console is connected to this database (${list}); stop every Console instance first, or pass --force`, { sessions });
      }
      forced.push(...sessions);
    }

    // (3) the pre-down dump
    let dump: string | null = null;
    if (!o.noDump && target) {
      dump = join(target, preMigrationName(from, o.target, o.now ?? new Date()));
      try {
        mkdirSync(target, { recursive: true, mode: 0o700 });
        await dumpTo(dump, o.databaseUrl, o.tools ?? {});
      } catch (err) {
        throw new MigrateDownError('DUMP_FAILED', `the dump before reverting ${pad(from)} → ${pad(o.target)} failed: ${scrub((err as Error).message, o.databaseUrl)}; nothing was changed`);
      }
    }

    // (4) one transaction under the migration lock
    await c.query('BEGIN');
    try {
      await c.query('SET LOCAL statement_timeout = 0');
      await c.query('SELECT pg_advisory_xact_lock($1)', [MIGRATION_LOCK_KEY]);
      const now = new Set((await c.query<{ id: number }>('SELECT id FROM schema_migrations')).rows.map((r) => r.id));
      const todo = [...now].filter((id) => id > o.target).sort((a, b) => b - a);
      if (todo.some((id) => !downFiles.has(id))) throw new MigrateDownError('MIGRATION_NO_DOWN', 'the applied migrations changed while the command ran; nothing was changed');
      const keysTable = (await c.query<{ ok: boolean }>(`SELECT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'project_keys_scope_check' AND pg_get_constraintdef(oid) LIKE '%evals%') AS ok`)).rows[0]!.ok;
      // only 0009's down deletes evals keys: a down to 0009 (0010 only) must not report them as deleted
      const deletedEvalKeys = keysTable && todo.includes(9)
        ? (await c.query<{ id: string; project_id: string }>(`SELECT id, project_id FROM project_keys WHERE scope = 'evals' ORDER BY project_id, id`)).rows.map((r) => ({ id: r.id, projectId: r.project_id }))
        : [];
      // 0010 reach: list the serve keys and the queued purges (with their row counts) before the down file runs
      const reach = todo.includes(10);
      const deletedServeKeys = reach
        ? (await c.query<{ id: string; project_id: string }>(`SELECT id, project_id FROM project_keys WHERE scope = 'serve' ORDER BY project_id, id`)).rows.map((r) => ({ id: r.id, projectId: r.project_id }))
        : [];
      const purgedProjects = reach
        ? (await c.query<{ project_id: string; rows: string }>(
          `SELECT q.project_id,
                  ((SELECT count(*) FROM spans s WHERE s.project_id = q.project_id)
                 + (SELECT count(*) FROM usage u WHERE u.project_id = q.project_id)
                 + (SELECT count(*) FROM content x WHERE x.project_id = q.project_id))::text AS rows
             FROM project_purge q ORDER BY q.project_id`)).rows.map((r) => ({ projectId: r.project_id, rows: Number(r.rows) }))
        : [];
      if (reach) o.onPurgeList?.(purgedProjects);
      // 0011 serve callers: list the serve keys whose limits or budget the down file drops
      const callers = todo.includes(11);
      const droppedKeyLimits = callers
        ? (await c.query<{ id: string; project_id: string }>(
          `SELECT id, project_id FROM project_keys
            WHERE budget_soft_usd IS NOT NULL OR budget_hard_usd IS NOT NULL OR runs_per_minute IS NOT NULL OR concurrent_runs IS NOT NULL
            ORDER BY project_id, id`)).rows.map((r) => ({ id: r.id, projectId: r.project_id }))
        : [];
      if (callers) o.onKeyLimitsList?.(droppedKeyLimits);
      const reverted: string[] = [];
      for (const id of todo) {
        const d = downFiles.get(id)!;
        await c.query('SAVEPOINT down');
        try {
          await c.query(readFileSync(d.file, 'utf8'));
        } catch (err) {
          throw new MigrateDownError('MIGRATION_FAILED', `the down file of ${d.name} failed (${(err as { code?: string }).code ?? 'error'}); nothing was changed`, { cause: err });
        }
        await c.query('DELETE FROM schema_migrations WHERE id = $1', [id]);
        await c.query('RELEASE SAVEPOINT down');
        reverted.push(d.name);
      }
      await audit(c, CLI_ACTOR, {
        action: 'migrated_down',
        detail: {
          from: pad(from), to: pad(o.target), reverted,
          dump: dump ? basename(dump) : null,
          deletedEvalKeys: deletedEvalKeys.map((k) => `${k.projectId}/${k.id}`),
          ...(reach ? { deletedServeKeys: deletedServeKeys.map((k) => `${k.projectId}/${k.id}`), purgedProjects: purgedProjects.map((p) => ({ project: p.projectId, rows: p.rows })) } : {}),
          ...(callers ? { droppedKeyLimits: droppedKeyLimits.map((k) => `${k.projectId}/${k.id}`) } : {}),
          ...(forced.length ? { forced: true } : {}),
        },
      });
      await o.beforeCommit?.(c);
      await c.query('COMMIT');
      return { from, to: o.target, reverted, dump, deletedEvalKeys, deletedServeKeys, purgedProjects, droppedKeyLimits, forced };
    } catch (err) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw err;
    }
  } finally {
    await c.end().catch(() => undefined);
  }
}
