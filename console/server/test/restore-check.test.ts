/** A5 (done-when 1): the backup dumps a seeded database while a writer keeps inserting, with counts taken in the dump's
 *  snapshot; the restore check, as the non-superuser CREATEDB role, restores it into steward_restore_check_<stamp>,
 *  finds equal counts, records { counts, durationMs, file } in job_runs and drops the scratch database. Also: no dump
 *  yet → skipped; a stale scratch database is dropped; without CREATEDB → failed naming the right; `restore --yes`. */

import { afterAll, beforeAll, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client, type Pool } from 'pg';
import { inject } from 'vitest';
import { restoreCommand } from '../src/cli.ts';
import { createPool } from '../src/db/pool.ts';
import { countTables, runBackup } from '../src/jobs/backup.ts';
import { runRestoreCheck, scratchName, urlFor } from '../src/jobs/restore-check.ts';
import { recordRun } from '../src/jobs/runs.ts';
import { createRoleDb, type RoleDb } from './helpers/role.ts';
import { seedAll, startWriter } from './helpers/seed.ts';
import { describeDb } from './helpers/pg.ts';

describeDb('A5: backup and restore check as the Console role', () => {
  let rdb: RoleDb;
  let pool: Pool;
  let dir: string;
  beforeAll(async () => {
    rdb = await createRoleDb();
    pool = createPool(rdb.url, { max: 4 });
    await seedAll(pool, 20_000);
    dir = mkdtempSync(join(tmpdir(), 'steward-backups-'));
  });
  afterAll(async () => { await pool.end(); await rdb.drop(); rmSync(dir, { recursive: true, force: true }); });

  const scratchDbs = async () => (await pool.query(`SELECT datname FROM pg_database WHERE datname LIKE 'steward\\_restore\\_check\\_%' ORDER BY 1`)).rows.map((r) => r.datname as string);

  it('the role is not a superuser and has CREATEDB (what the test runs as)', async () => {
    expect((await pool.query('SELECT rolsuper, rolcreatedb FROM pg_roles WHERE rolname = current_user')).rows[0]).toEqual({ rolsuper: false, rolcreatedb: true });
  });

  it('no good dump yet → skipped (an attempt, recorded)', async () => {
    const r = await recordRun(pool, 'restore_check', () => new Date('2031-01-05T04:00:00Z'), () => runRestoreCheck({ pool, databaseUrl: rdb.url, now: new Date('2031-01-05T04:00:00Z') }));
    expect(r.result).toBe('skipped');
  });

  it('dump while a writer inserts; the restore check restores, counts equal, records { counts, durationMs, file }, drops the scratch database', async () => {
    const writer = startWriter(pool);
    await new Promise((r) => setTimeout(r, 100));
    const at = new Date('2031-01-06T03:00:00Z');
    const b = await recordRun(pool, 'backup', () => at, () => runBackup({ pool, databaseUrl: rdb.url, dir, keep: 14, now: at }));
    const written = await writer.stop();
    expect(b.result, JSON.stringify(b.details)).toBe('ok');
    expect(written).toBeGreaterThan(0);
    // a stale scratch database left by a crashed check two days ago (owned by the role, as the job would leave it)
    await pool.query(`CREATE DATABASE ${scratchName(new Date('2031-01-04T04:00:00Z'))}`);
    const recent = scratchName(new Date('2031-01-07T00:00:00Z'));
    await pool.query(`CREATE DATABASE ${recent}`);
    const check = new Date('2031-01-07T04:00:00Z');
    const r = await recordRun(pool, 'restore_check', () => check, () => runRestoreCheck({ pool, databaseUrl: rdb.url, now: check }));
    expect(r.result, JSON.stringify(r.details)).toBe('ok');
    const row = (await pool.query(`SELECT result, duration_ms, details FROM job_runs WHERE job = 'restore_check' AND started_at = $1`, [check])).rows[0];
    expect(row.result).toBe('ok');
    expect(row.details).toMatchObject({ file: b.details['file'], database: 'steward_restore_check_20310107040000', staleDropped: ['steward_restore_check_20310104040000'] });
    expect(row.details.counts).toEqual(b.details['counts']);
    expect(typeof row.details.durationMs).toBe('number');
    expect((row.details.counts as Record<string, number>)['spans']).toBeGreaterThanOrEqual(40_000);
    expect(await scratchDbs()).toEqual([recent]); // the one under a day old stays; the checked one is gone
    await pool.query(`DROP DATABASE ${recent}`);
  });

  it('without CREATEDB → failed, naming the missing right', async () => {
    await new Promise((r) => setTimeout(r, 1));
    const admin = new Client({ connectionString: inject('pgAdminUrl')! });
    await admin.connect();
    try {
      await admin.query(`ALTER ROLE ${rdb.role} NOCREATEDB`);
      const r = await runRestoreCheck({ pool, databaseUrl: rdb.url, now: new Date('2031-01-08T04:00:00Z') });
      expect(r.result).toBe('failed');
      expect(String(r.details['error'])).toMatch(/needs CREATEDB/);
    } finally {
      await admin.query(`ALTER ROLE ${rdb.role} CREATEDB`);
      await admin.end();
    }
  });

  it('`restore <file>` refuses without --yes; with --yes restores into an empty database with equal counts', async () => {
    const at = new Date('2031-01-09T03:00:00Z');
    const b = await runBackup({ pool, databaseUrl: rdb.url, dir, keep: 14, now: at });
    expect(b.result).toBe('ok');
    const file = String(b.details['file']);
    const target = `${rdb.database}_restore`;
    await pool.query(`CREATE DATABASE ${target}`);
    const env = { DATABASE_URL: urlFor(rdb.url, target), PATH: process.env['PATH'] };
    expect(await restoreCommand(file, false, env)).toBe(2);
    const out: string[] = [];
    expect(await restoreCommand(file, true, env, (s) => out.push(s))).toBe(0);
    const c = createPool(urlFor(rdb.url, target), { max: 1 });
    try {
      expect(await countTables(c)).toEqual(b.details['counts']);
      expect(out.join('')).toMatch(/spans: \d+/);
      // restoring again over the restored data (--clean --if-exists) gives the same counts
      expect(await restoreCommand(file, true, env, () => undefined)).toBe(0);
      expect(await countTables(c)).toEqual(b.details['counts']);
    } finally { await c.end(); }
    expect(await restoreCommand(join(dir, 'missing.dump'), true, env)).toBe(1);
  });
});
