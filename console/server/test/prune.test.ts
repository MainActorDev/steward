/** Pruning (done-when 8, E38): 5 pre-migration dumps leave the newest 3; a `.part` file goes; empty daily dumps go;
 *  a restore-check database older than 1 day is dropped, a younger one stays, a foreign one is reported. */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Pool } from 'pg';
import { createPool } from '../src/db/pool.ts';
import { DAILY_RE, dropStaleRestoreChecks, PRE_MIGRATION_KEEP, PRE_MIGRATION_RE, pruneFiles, pruneParts } from '../src/jobs/prune.ts';
import { scratchName } from '../src/jobs/restore-check.ts';
import { createRoleDb, type RoleDb } from './helpers/role.ts';
import { describeDb } from './helpers/pg.ts';

describe('file pruning', () => {
  it('5 pre-migration dumps leave the newest 3; other files are untouched', () => {
    const dir = mkdtempSync(join(tmpdir(), 'steward-prune-'));
    try {
      const names = ['0001-0002.20270101000000', '0002-0003.20270102000000', '0003-0004.20270103000000', '0004-0005.20270104000000', '0005-0006.20270105000000'].map((s) => `pre-migration.${s}.dump`);
      for (const f of [...names, 'steward-console.20270101.dump', 'notes.txt']) writeFileSync(join(dir, f), 'x');
      expect(pruneFiles(dir, PRE_MIGRATION_RE, PRE_MIGRATION_KEEP)).toEqual(names.slice(0, 2));
      expect(readdirSync(dir).sort()).toEqual(['notes.txt', ...names.slice(2), 'steward-console.20270101.dump'].sort());
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('.part files go (except the running one); empty dumps go and do not count toward the kept ones', () => {
    const dir = mkdtempSync(join(tmpdir(), 'steward-prune-'));
    try {
      for (const f of ['steward-console.20270101.dump.part', 'steward-console.20270102.dump.part']) writeFileSync(join(dir, f), 'x');
      expect(pruneParts(dir, join(dir, 'steward-console.20270102.dump.part'))).toEqual(['steward-console.20270101.dump.part']);
      writeFileSync(join(dir, 'steward-console.20270103.dump'), '');
      writeFileSync(join(dir, 'steward-console.20270104.dump'), 'x');
      expect(pruneFiles(dir, DAILY_RE, 1)).toEqual(['steward-console.20270103.dump']);
      expect(pruneFiles(join(dir, 'missing'), DAILY_RE, 1)).toEqual([]);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

describeDb('stale restore-check databases', () => {
  let rdb: RoleDb;
  let pool: Pool;
  beforeAll(async () => { rdb = await createRoleDb(); pool = createPool(rdb.url, { max: 2 }); });
  afterAll(async () => { await pool.end(); await rdb.drop(); });

  it('one older than a day is dropped at the next check; one younger stays', async () => {
    const now = new Date('2032-03-10T04:00:00Z');
    const old = scratchName(new Date('2032-03-09T03:59:00Z'));
    const young = scratchName(new Date('2032-03-09T04:01:00Z'));
    await pool.query(`CREATE DATABASE ${old}`);
    await pool.query(`CREATE DATABASE ${young}`);
    const r = await dropStaleRestoreChecks(pool, now);
    expect(r.dropped).toContain(old);
    expect(r.dropped).not.toContain(young);
    const left = (await pool.query(`SELECT datname FROM pg_database WHERE datname IN ($1, $2)`, [old, young])).rows.map((x) => x.datname);
    expect(left).toEqual([young]);
    await pool.query(`DROP DATABASE ${young}`);
  });
});
