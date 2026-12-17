/** Pruning (E38) beyond what each job writes: the newest `keep` daily dumps, empty leftovers, `.part` files, the newest
 *  3 pre-migration dumps, and `steward_restore_check_<yyyymmddhhmmss>` databases older than 1 day (a crashed check). */

import { existsSync, readdirSync, statSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import type { Pool } from 'pg';

export const DAILY_RE = /^steward-console\.\d{8}\.dump$/;
export const PRE_MIGRATION_RE = /^pre-migration\.\d{4}-\d{4}\.\d{14}\.dump$/;
export const PRE_MIGRATION_KEEP = 3;
export const RESTORE_CHECK_PREFIX = 'steward_restore_check_';
const RESTORE_CHECK_RE = /^steward_restore_check_(\d{14})$/;

/** keeps the newest `keep` non-empty files matching `re` (names sort by date); deletes empty ones; returns what went */
export function pruneFiles(dir: string, re: RegExp, keep: number): string[] {
  if (!existsSync(dir)) return [];
  const all = readdirSync(dir).filter((f) => re.test(f)).sort();
  const empty = all.filter((f) => statSync(join(dir, f)).size === 0);
  const full = all.filter((f) => !empty.includes(f));
  const gone = [...empty, ...full.slice(0, Math.max(0, full.length - keep))];
  for (const f of gone) unlinkSync(join(dir, f));
  return gone;
}

/** `.part` files left by a crash (a running dump's own part file is skipped) */
export function pruneParts(dir: string, except: string | null = null): string[] {
  if (!existsSync(dir)) return [];
  const gone = readdirSync(dir).filter((f) => f.endsWith('.part') && join(dir, f) !== except);
  for (const f of gone) unlinkSync(join(dir, f));
  return gone;
}

const stampTime = (s: string): number => Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8), +s.slice(8, 10), +s.slice(10, 12), +s.slice(12, 14));

/** drops restore-check databases whose name stamp is more than a day before `now`; one that cannot be dropped is
 *  reported, not thrown */
export async function dropStaleRestoreChecks(pool: Pool, now: Date): Promise<{ dropped: string[]; failed: string[] }> {
  const rows = (await pool.query<{ datname: string }>(`SELECT datname FROM pg_database WHERE datname LIKE 'steward\\_restore\\_check\\_%' ORDER BY datname`)).rows;
  const out = { dropped: [] as string[], failed: [] as string[] };
  for (const { datname } of rows) {
    const m = RESTORE_CHECK_RE.exec(datname);
    if (!m || now.getTime() - stampTime(m[1]!) <= 24 * 3_600_000) continue;
    try {
      await pool.query(`DROP DATABASE IF EXISTS ${datname} WITH (FORCE)`);
      out.dropped.push(datname);
    } catch {
      out.failed.push(datname);
    }
  }
  return out;
}
