/** The weekly restore check (A5, E10, E38): restores the newest good dump into a scratch database
 *  `steward_restore_check_<yyyymmddhhmmss>` (digits only: an unquoted name folds letters to lower case), counts every
 *  table, compares with the counts the backup recorded in the dump's snapshot, and drops the scratch database. Runs as
 *  the Console's own role, which needs `CREATEDB` and nothing more (E35). Stale scratch databases of a crashed check are
 *  dropped first. No good dump yet → `skipped` (an attempt: throttled like any other, N2). */

import { existsSync } from 'node:fs';
import { Client, type Pool } from 'pg';
import { countTables } from './backup.ts';
import { pgTool, scrub, stampOf, type ToolOptions } from './pg-tools.ts';
import { dropStaleRestoreChecks, RESTORE_CHECK_PREFIX } from './prune.ts';
import { lastGoodDetails, type RunOutcome } from './runs.ts';

export interface RestoreCheckOptions { pool: Pool; databaseUrl: string; now: Date; tools?: ToolOptions }

export const scratchName = (now: Date): string => `${RESTORE_CHECK_PREFIX}${stampOf(now)}`;

/** the database URL with another database name (the URL passed the E40 rule, so this is exact) */
export function urlFor(databaseUrl: string, database: string): string {
  const u = new URL(databaseUrl);
  u.pathname = `/${database}`;
  return u.toString();
}

export async function runRestoreCheck(o: RestoreCheckOptions): Promise<RunOutcome> {
  const stale = await dropStaleRestoreChecks(o.pool, o.now);
  const last = await lastGoodDetails(o.pool, 'backup');
  const file = typeof last?.['file'] === 'string' ? last['file'] : null;
  const recorded = last?.['counts'] as Record<string, number> | undefined;
  if (!file || !recorded) return { result: 'skipped', details: { reason: 'no good backup yet', staleDropped: stale.dropped } };
  if (!existsSync(file)) return { result: 'failed', details: { file, error: 'the newest good dump is missing from the backup directory', staleDropped: stale.dropped } };
  const database = scratchName(o.now);
  try {
    await o.pool.query(`CREATE DATABASE ${database}`);
  } catch (err) {
    const code = (err as { code?: string }).code;
    const error = code === '42501'
      ? 'permission denied to create database: the Console role needs CREATEDB (ALTER ROLE steward_console CREATEDB)'
      : scrub((err as Error).message, o.databaseUrl);
    return { result: 'failed', details: { file, database, error, staleDropped: stale.dropped } };
  }
  try {
    await pgTool('pg_restore', ['--no-owner', '--exit-on-error', `--dbname=${database}`, file], o.databaseUrl, { ...o.tools, database });
    const c = new Client({ connectionString: urlFor(o.databaseUrl, database), application_name: 'steward-console restore check' });
    await c.connect();
    let counts: Record<string, number>;
    try { counts = await countTables(c as unknown as Pool); } finally { await c.end(); }
    const differ = Object.keys({ ...recorded, ...counts }).filter((t) => recorded[t] !== counts[t]).sort();
    return differ.length === 0
      ? { result: 'ok', details: { file, database, counts, staleDropped: stale.dropped } }
      : { result: 'failed', details: { file, database, counts, recorded, differ, error: `restored counts differ from the dump's: ${differ.join(', ')}`, staleDropped: stale.dropped } };
  } catch (err) {
    return { result: 'failed', details: { file, database, error: scrub((err as Error).message, o.databaseUrl), staleDropped: stale.dropped } };
  } finally {
    await o.pool.query(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`).catch(() => undefined);
  }
}
