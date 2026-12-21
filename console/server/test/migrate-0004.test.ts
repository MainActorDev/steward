/** Migration 0004 (phase-3 plan §9.2 done-when 8, §9.4): on a database holding 0001–0003 and the A2 small seed, the
 *  pre-migration dump is taken first, then 0004 creates `usage_ts` and `usage_session`; the time it takes is printed
 *  (plain CREATE INDEX inside the migration transaction, arc E12). */

import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { Pool } from 'pg';
import { createPool } from '../src/db/pool.ts';
import { migrate } from '../src/db/migrate.ts';
import { preMigrationDump } from '../src/jobs/backup.ts';
import { seedSql } from '../bench/a2.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

const REAL = fileURLToPath(new URL('../migrations/', import.meta.url));

describeDb('migration 0004 on a database with data', () => {
  let db: TestDb;
  let pool: Pool;
  let upTo3: string;
  let upTo4: string; // 0005 (stage 4.2) exists now: this test stops at 0004
  let backups: string;
  beforeAll(async () => {
    db = await createTestDb({ migrated: false });
    pool = createPool(db.url, { max: 2 });
    upTo3 = mkdtempSync(join(tmpdir(), 'steward-migrations-'));
    for (const f of readdirSync(REAL).filter((f) => /^000[1-3]_.*\.sql$/.test(f))) writeFileSync(join(upTo3, f), readFileSync(join(REAL, f)));
    upTo4 = mkdtempSync(join(tmpdir(), 'steward-migrations-'));
    for (const f of readdirSync(REAL).filter((f) => /^000[1-4]_.*\.sql$/.test(f))) writeFileSync(join(upTo4, f), readFileSync(join(REAL, f)));
    backups = mkdtempSync(join(tmpdir(), 'steward-backups-'));
    await migrate(pool, upTo3);
    await pool.query(seedSql('small'));
  }, 120_000);
  afterAll(async () => { await pool.end(); await db.drop(); rmSync(upTo3, { recursive: true, force: true }); rmSync(upTo4, { recursive: true, force: true }); rmSync(backups, { recursive: true, force: true }); });

  it('dump first (pre-migration.0003-0004.*), then 0004 applies and creates usage_ts and usage_session', async () => {
    const usageRows = (await pool.query('SELECT count(*)::int AS n FROM usage')).rows[0].n;
    expect(usageRows).toBeGreaterThan(1000);
    expect((await pool.query(`SELECT count(*)::int AS n FROM pg_indexes WHERE indexname IN ('usage_ts', 'usage_session')`)).rows[0].n).toBe(0);
    const file = await preMigrationDump({ pool, databaseUrl: db.url, dir: backups, skip: false, now: new Date('2027-02-01T12:00:00Z'), migrationsDir: upTo4, log: () => undefined });
    expect(file).toBe(join(backups, 'pre-migration.0003-0004.20270201120000.dump'));
    const t0 = performance.now();
    const { ran } = await migrate(pool, upTo4);
    const ms = Math.round(performance.now() - t0);
    expect(ran).toEqual(['0004_read_indexes']);
    const idx = (await pool.query(`SELECT indexname, indexdef FROM pg_indexes WHERE tablename = 'usage' AND indexname IN ('usage_ts', 'usage_session') ORDER BY 1`)).rows;
    expect(idx.map((r: { indexdef: string }) => r.indexdef.replace(/ ON public\./, ' ON '))).toEqual([
      'CREATE INDEX usage_session ON usage USING btree (project_id, session_id)',
      'CREATE INDEX usage_ts ON usage USING btree (project_id, ts)',
    ]);
    process.stdout.write(`migration 0004 on the A2 small seed (${usageRows} usage rows): ${ms} ms\n`);
    expect((await pool.query('SELECT count(*)::int AS n FROM usage')).rows[0].n).toBe(usageRows);
  }, 120_000);
});
