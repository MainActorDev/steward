/** Pruning (E38) beyond what each job writes: the newest `keep` daily dumps, empty leftovers, `.part` files, the newest
 *  3 pre-migration dumps, and `steward_restore_check_<yyyymmddhhmmss>` databases older than 1 day (a crashed check).
 *  Stage 4.2 (phase-4 plan D19, K24, review H3 + N5): dumps hold run content, so every dump is also bounded by AGE —
 *  daily dumps whose name stamp is older than `STEWARD_CONSOLE_BACKUP_KEEP` days go (never the newest daily dump, so a
 *  stopped backup job keeps its last good dump), and so do pre-migration dumps (the newest 3 kept within that age).
 *  The callers prune only after a dump SUCCEEDED (a failed or skipped run prunes nothing). */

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

const DAY = 86_400_000;
const DAILY_STAMP = /^steward-console\.(\d{4})(\d{2})(\d{2})\.dump$/;
const PRE_STAMP = /^pre-migration\.\d{4}-\d{4}\.(\d{14})\.dump$/;

/** the time a dump's name stamps (daily: that UTC day's start; pre-migration: the second), or null */
export function dumpStamp(name: string): number | null {
  const d = DAILY_STAMP.exec(name);
  if (d) return Date.UTC(+d[1]!, +d[2]! - 1, +d[3]!);
  const p = PRE_STAMP.exec(name);
  return p ? stampTime(p[1]!) : null;
}

const tooOld = (name: string, keepDays: number, now: Date): boolean => { const t = dumpStamp(name); return t !== null && now.getTime() - t > keepDays * DAY; };

/** D19 daily dumps: empty ones; beyond the newest `keep`; and any older than `keep` days — never the newest dump */
export function pruneDaily(dir: string, keep: number, now: Date): string[] {
  if (!existsSync(dir)) return [];
  const all = readdirSync(dir).filter((f) => DAILY_RE.test(f)).sort();
  const empty = all.filter((f) => statSync(join(dir, f)).size === 0);
  const full = all.filter((f) => !empty.includes(f));
  const newest = full[full.length - 1];
  const byCount = full.slice(0, Math.max(0, full.length - keep));
  const byAge = full.filter((f) => f !== newest && tooOld(f, keep, now));
  const gone = [...new Set([...empty, ...byCount, ...byAge])];
  for (const f of gone) unlinkSync(join(dir, f));
  return gone;
}

/** D19 pre-migration dumps: empty ones; beyond the newest 3; and any older than `keepDays` (the newest included: a
 *  pre-migration dump only serves a rollback in the days after an upgrade) */
export function prunePreMigration(dir: string, keepDays: number, now: Date): string[] {
  if (!existsSync(dir)) return [];
  const gone = pruneFiles(dir, PRE_MIGRATION_RE, PRE_MIGRATION_KEEP);
  const old = readdirSync(dir).filter((f) => PRE_MIGRATION_RE.test(f) && tooOld(f, keepDays, now));
  for (const f of old) unlinkSync(join(dir, f));
  return [...gone, ...old];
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
