/** Migration 0006 (phase-5 plan §7, §13 done-when 1): on a database holding 0001–0005 and the A2 small seed (a 0.2.0
 *  database), the pre-migration dump is taken first, then 0006 adds the budget columns, the alert, webhook, delivery and
 *  settings tables and the covering index. Existing rows are untouched; every project starts with no limits; the
 *  limit CHECKs refuse ≤ 0 and soft > hard. */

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
const TABLES = ['spans', 'usage', 'projects', 'project_keys', 'unknown_events', 'ingest_rejections'];

describeDb('migration 0006 on a 0.2.0 database with data', () => {
  let db: TestDb;
  let pool: Pool;
  let upTo5: string;
  let upTo6: string; // later migrations (if any) are not this test's business
  let backups: string;
  beforeAll(async () => {
    db = await createTestDb({ migrated: false });
    pool = createPool(db.url, { max: 2 });
    upTo5 = mkdtempSync(join(tmpdir(), 'steward-migrations-'));
    upTo6 = mkdtempSync(join(tmpdir(), 'steward-migrations-'));
    for (const f of readdirSync(REAL).filter((f) => /^000[1-5]_.*\.sql$/.test(f))) writeFileSync(join(upTo5, f), readFileSync(join(REAL, f)));
    for (const f of readdirSync(REAL).filter((f) => /^000[1-6]_.*\.sql$/.test(f))) writeFileSync(join(upTo6, f), readFileSync(join(REAL, f)));
    backups = mkdtempSync(join(tmpdir(), 'steward-backups-'));
    await migrate(pool, upTo5);
    await pool.query(seedSql('small'));
  }, 120_000);
  afterAll(async () => {
    await pool.end(); await db.drop();
    for (const d of [upTo5, upTo6, backups]) rmSync(d, { recursive: true, force: true });
  });

  it('dump first (pre-migration.0005-0006.*), then 0006: rows untouched, no limits, new tables empty, covering index', async () => {
    const before: Record<string, number> = {};
    for (const t of TABLES) before[t] = (await pool.query(`SELECT count(*)::int AS n FROM ${t}`)).rows[0].n as number;
    expect(before['usage']).toBeGreaterThan(1000);
    const sumBefore = (await pool.query(`SELECT coalesce(sum(cost_usd), 0)::text AS s FROM usage`)).rows[0].s as string;
    const file = await preMigrationDump({ pool, databaseUrl: db.url, dir: backups, skip: false, now: new Date('2027-04-01T12:00:00Z'), migrationsDir: upTo6, log: () => undefined });
    expect(file).toBe(join(backups, 'pre-migration.0005-0006.20270401120000.dump'));
    const t0 = performance.now();
    const { ran } = await migrate(pool, upTo6);
    const ms = Math.round(performance.now() - t0);
    expect(ran).toEqual(['0006_budgets_webhooks']);
    process.stdout.write(`migration 0006 on the A2 small seed (${before['usage']} usage rows): ${ms} ms\n`);

    for (const t of TABLES) expect((await pool.query(`SELECT count(*)::int AS n FROM ${t}`)).rows[0].n).toBe(before[t]);
    expect((await pool.query(`SELECT coalesce(sum(cost_usd), 0)::text AS s FROM usage`)).rows[0].s).toBe(sumBefore);
    const limits = (await pool.query(`SELECT count(*)::int AS n FROM projects WHERE budget_soft_usd IS NOT NULL OR budget_hard_usd IS NOT NULL`)).rows[0].n;
    expect(limits).toBe(0);
    for (const t of ['budget_alerts', 'project_webhooks', 'webhook_deliveries', 'console_settings']) {
      expect((await pool.query(`SELECT count(*)::int AS n FROM ${t}`)).rows[0].n).toBe(0);
    }
    const idx = (await pool.query(`SELECT indexdef FROM pg_indexes WHERE indexname = 'usage_received_cost'`)).rows.map((r: { indexdef: string }) => r.indexdef.replace(/ ON public\./, ' ON '));
    expect(idx).toEqual(['CREATE INDEX usage_received_cost ON usage USING btree (project_id, received_at) INCLUDE (cost_usd, priced)']);
    expect((await pool.query(`SELECT count(*)::int AS n FROM pg_indexes WHERE indexname = 'usage_received'`)).rows[0].n).toBe(1);
    expect((await pool.query(`SELECT count(*)::int AS n FROM project_keys WHERE last_budget_check_at IS NOT NULL`)).rows[0].n).toBe(0);
  }, 120_000);

  it('limit CHECKs: > 0 each, soft ≤ hard; one console_settings row only', async () => {
    const id = (await pool.query(`SELECT id FROM projects ORDER BY id LIMIT 1`)).rows[0].id as string;
    await pool.query(`UPDATE projects SET budget_soft_usd = 5, budget_hard_usd = 10 WHERE id = $1`, [id]);
    await pool.query(`UPDATE projects SET budget_soft_usd = 10, budget_hard_usd = 10 WHERE id = $1`, [id]);
    await pool.query(`UPDATE projects SET budget_soft_usd = NULL, budget_hard_usd = 0.5 WHERE id = $1`, [id]);
    for (const [s, h] of [[0, null], [null, -1], [11, 10]]) {
      await expect(pool.query(`UPDATE projects SET budget_soft_usd = $2, budget_hard_usd = $3 WHERE id = $1`, [id, s, h])).rejects.toMatchObject({ code: '23514' });
    }
    await pool.query(`INSERT INTO console_settings (singleton, current_key_id, key_id_set_at) VALUES (true, 'abcd1234', now())`);
    await expect(pool.query(`INSERT INTO console_settings (singleton) VALUES (false)`)).rejects.toMatchObject({ code: '23514' });
    await expect(pool.query(`INSERT INTO console_settings (singleton) VALUES (true)`)).rejects.toMatchObject({ code: '23505' });
    await expect(pool.query(`INSERT INTO webhook_deliveries (id, project_id, status, body) VALUES (gen_random_uuid(), $1, 'nope', '{}')`, [id])).rejects.toMatchObject({ code: '23514' });
  });
});
