/** Backups by age (phase-4 plan §12.2 done-when 12a, D19, K24, review H3 + N5; `STEWARD_CONSOLE_BACKUP_KEEP` = 14):
 *  dumps can hold content, so every kind is bounded by age while backups run — a pre-migration dump stamped 15 days
 *  ago goes at the next SUCCESSFUL backup run, one stamped 13 days ago stays, and the count rule still keeps at most 3;
 *  daily dumps stamped 15 and 13 days ago → the 15-day one goes; a failed run (the dump tool exits 1) removes nothing;
 *  a lone daily dump 20 days old is removed by a successful run (the new dump is the newest) and kept by a failed one;
 *  `preMigrationDump` applies the same age rule after writing its dump. */

import { chmodSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { Pool } from 'pg';
import { createPool } from '../src/db/pool.ts';
import { dailyName, preMigrationDump, runBackup } from '../src/jobs/backup.ts';
import { migrate } from '../src/db/migrate.ts';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { dumpStamp, pruneDaily, prunePreMigration } from '../src/jobs/prune.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

const NOW = new Date('2027-06-20T03:00:00Z');
const DAY = 86_400_000;
const stamp14 = (daysAgo: number): string => new Date(NOW.getTime() - daysAgo * DAY).toISOString().replace(/[-:T]/g, '').slice(0, 14);
const pre = (daysAgo: number, from = 4): string => `pre-migration.${String(from).padStart(4, '0')}-${String(from + 1).padStart(4, '0')}.${stamp14(daysAgo)}.dump`;
const daily = (daysAgo: number): string => dailyName(new Date(NOW.getTime() - daysAgo * DAY));

const dirs: string[] = [];
const scratch = (files: string[]): string => {
  const d = mkdtempSync(join(tmpdir(), 'steward-prune-age-'));
  dirs.push(d);
  for (const f of files) writeFileSync(join(d, f), 'dump');
  return d;
};
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

describe('the age rules (no database)', () => {
  it('names carry their stamps', () => {
    expect(dumpStamp('steward-console.20270605.dump')).toBe(Date.UTC(2027, 5, 5));
    expect(dumpStamp('pre-migration.0004-0005.20270605120000.dump')).toBe(Date.UTC(2027, 5, 5, 12));
    expect(dumpStamp('notes.txt')).toBeNull();
  });

  it('pre-migration: 15 days old goes, 13 stays; the newest 3 within age; the newest goes too when old', () => {
    const d = scratch([pre(15, 1), pre(13, 2), pre(10, 3), pre(9, 4), pre(8, 5)]);
    expect(prunePreMigration(d, 14, NOW).sort()).toEqual([pre(15, 1), pre(13, 2)].sort());
    expect(readdirSync(d).sort()).toEqual([pre(10, 3), pre(9, 4), pre(8, 5)].sort());
    const lone = scratch([pre(20)]);
    expect(prunePreMigration(lone, 14, NOW)).toEqual([pre(20)]);
  });

  it('daily: 15 days old goes, 13 stays; the newest is never removed by age', () => {
    const d = scratch([daily(15), daily(13), daily(1)]);
    expect(pruneDaily(d, 14, NOW)).toEqual([daily(15)]);
    const lone = scratch([daily(20)]);
    expect(pruneDaily(lone, 14, NOW)).toEqual([]);
    const byCount = scratch([daily(5), daily(4), daily(3), daily(2), daily(1)]);
    expect(pruneDaily(byCount, 3, NOW)).toEqual([daily(5), daily(4), daily(3)]); // count keeps 3; age (3 days) takes the 3-day-old one too
    const countOnly = scratch([daily(5), daily(4), daily(3), daily(2), daily(1)]);
    expect(pruneDaily(countOnly, 2, new Date(NOW.getTime() - 10 * DAY))).toEqual([daily(5), daily(4), daily(3)]); // dumps "from the future": count only
  });
});

describeDb('the daily backup job prunes by age, after a successful dump only', () => {
  let db: TestDb;
  let pool: Pool;
  let failBin: string;
  beforeAll(async () => {
    db = await createTestDb();
    pool = createPool(db.url, { max: 2 });
    failBin = mkdtempSync(join(tmpdir(), 'steward-failbin-'));
    writeFileSync(join(failBin, 'pg_dump'), '#!/bin/sh\necho "pg_dump: error: simulated" >&2\nexit 1\n');
    chmodSync(join(failBin, 'pg_dump'), 0o755);
  });
  afterAll(async () => { await pool.end(); await db.drop(); rmSync(failBin, { recursive: true, force: true }); });

  it('a successful run: pre-migration 15 days → gone, 13 → kept; daily 15 → gone, 13 → kept', async () => {
    const d = scratch([pre(15, 1), pre(13, 2), daily(15), daily(13)]);
    const r = await runBackup({ pool, databaseUrl: db.url, dir: d, keep: 14, now: NOW });
    expect(r.result).toBe('ok');
    expect((r.details['pruned'] as string[]).sort()).toEqual([pre(15, 1), daily(15)].sort());
    expect(readdirSync(d).sort()).toEqual([pre(13, 2), daily(13), dailyName(NOW)].sort());
  });

  it('a failed run (the dump tool exits 1) removes nothing', async () => {
    const files = [pre(15, 1), pre(13, 2), daily(15), daily(13)];
    const d = scratch(files);
    const r = await runBackup({ pool, databaseUrl: db.url, dir: d, keep: 14, now: NOW, tools: { bin: failBin } });
    expect(r.result).toBe('failed');
    expect(readdirSync(d).sort()).toEqual([...files].sort());
  });

  it('one daily dump, 20 days old: a successful run keeps the new one and removes it; a failed run keeps it', async () => {
    const failed = scratch([daily(20)]);
    expect((await runBackup({ pool, databaseUrl: db.url, dir: failed, keep: 14, now: NOW, tools: { bin: failBin } })).result).toBe('failed');
    expect(readdirSync(failed)).toEqual([daily(20)]);
    const ok = scratch([daily(20)]);
    expect((await runBackup({ pool, databaseUrl: db.url, dir: ok, keep: 14, now: NOW })).result).toBe('ok');
    expect(readdirSync(ok)).toEqual([dailyName(NOW)]);
  });

  it('a nested directory is untouched (only matching dump names are pruned)', async () => {
    const d = scratch([daily(30)]);
    mkdirSync(join(d, 'keep-me'));
    writeFileSync(join(d, 'keep-me', daily(30)), 'x');
    await runBackup({ pool, databaseUrl: db.url, dir: d, keep: 14, now: NOW });
    expect(readdirSync(join(d, 'keep-me'))).toEqual([daily(30)]);
  });
});

describeDb('the pre-migration dump prunes by age after writing', () => {
  it('a database one migration behind: the new pre-migration dump is written, 15 days old goes, 13 stays', async () => {
    const db = await createTestDb({ migrated: false });
    const pool = createPool(db.url, { max: 2 });
    const real = fileURLToPath(new URL('../migrations/', import.meta.url));
    const older = mkdtempSync(join(tmpdir(), 'steward-migrations-'));
    try {
      const files = readdirSync(real).filter((f) => /^\d{4}_.*\.sql$/.test(f)).sort();
      for (const f of files.slice(0, -1)) writeFileSync(join(older, f), readFileSync(join(real, f)));
      await migrate(pool, older);
      await pool.query(`INSERT INTO projects (id, name) VALUES ('p', 'P')`);
      const d = scratch([pre(15, 1), pre(13, 2)]);
      const file = await preMigrationDump({ pool, databaseUrl: db.url, dir: d, skip: false, now: NOW, keepDays: 14, log: () => undefined });
      expect(readdirSync(d).sort()).toEqual([pre(13, 2), file!.split('/').at(-1)!].sort());
    } finally { await pool.end(); await db.drop(); rmSync(older, { recursive: true, force: true }); }
  });
});
