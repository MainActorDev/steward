/** Migration 0007 (phase-6 plan §7, §13 done-when 1): on a database holding 0001–0006 with data (a 0.3.0 database:
 *  the A2 small seed plus a phase-5 webhook), the pre-migration dump is taken first, then 0007 adds the `approvals`
 *  table, its two partial indexes and `project_webhooks.events`. Existing rows are untouched and an existing webhook
 *  reads `events = {budget}`. Afterwards the 0.3.0 migration set (0001–0006, whose migrator is this repo's unchanged
 *  `src/db/migrate.ts`) refuses the database with `DB_NEWER_THAN_CODE` — p5's rollback finding as a CI check. */

import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { Pool } from 'pg';
import { createPool } from '../src/db/pool.ts';
import { migrate, MigrateError } from '../src/db/migrate.ts';
import { preMigrationDump } from '../src/jobs/backup.ts';
import { seedSql } from '../bench/a2.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

const REAL = fileURLToPath(new URL('../migrations/', import.meta.url));
const TABLES = ['spans', 'usage', 'projects', 'project_keys', 'project_webhooks', 'budget_alerts', 'webhook_deliveries'];

function migrationsUpTo(n: number): string {
  const d = mkdtempSync(join(tmpdir(), 'steward-migrations-'));
  for (const f of readdirSync(REAL).filter((f) => /^\d{4}_.*\.sql$/.test(f) && Number(f.slice(0, 4)) <= n)) writeFileSync(join(d, f), readFileSync(join(REAL, f)));
  return d;
}

describeDb('migration 0007 on a 0.3.0 database with data', () => {
  let db: TestDb;
  let pool: Pool;
  let upTo6: string;
  let upTo7: string;
  let backups: string;
  let project: string;
  beforeAll(async () => {
    db = await createTestDb({ migrated: false });
    pool = createPool(db.url, { max: 2 });
    upTo6 = migrationsUpTo(6);
    upTo7 = migrationsUpTo(7);
    backups = mkdtempSync(join(tmpdir(), 'steward-backups-'));
    await migrate(pool, upTo6);
    await pool.query(seedSql('small'));
    project = (await pool.query(`SELECT id FROM projects ORDER BY id LIMIT 1`)).rows[0].id as string;
    // a phase-5 webhook and one delivery (the boxes are opaque text to the migration)
    await pool.query(`INSERT INTO project_webhooks (project_id, url_box, url_host, secret_box, key_id) VALUES ($1, 'box', 'hooks.example.com', 'box', 'abcd1234')`, [project]);
    await pool.query(`INSERT INTO budget_alerts (project_id, period, threshold, limit_usd, spent_usd) VALUES ($1, '2027-04-01', 'soft', 5, 6)`, [project]);
    await pool.query(`INSERT INTO webhook_deliveries (id, project_id, alert_period, threshold, status, body) VALUES (gen_random_uuid(), $1, '2027-04-01', 'soft', 'delivered', '{"type":"budget.soft"}')`, [project]);
  }, 120_000);
  afterAll(async () => {
    await pool.end(); await db.drop();
    for (const d of [upTo6, upTo7, backups]) rmSync(d, { recursive: true, force: true });
  });

  it('dump first (pre-migration.0006-0007.*), then 0007: rows untouched, approvals empty, the webhook reads {budget}', async () => {
    const before: Record<string, number> = {};
    for (const t of TABLES) before[t] = (await pool.query(`SELECT count(*)::int AS n FROM ${t}`)).rows[0].n as number;
    expect(before['usage']).toBeGreaterThan(1000);
    const file = await preMigrationDump({ pool, databaseUrl: db.url, dir: backups, skip: false, now: new Date('2027-05-01T12:00:00Z'), migrationsDir: upTo7, log: () => undefined });
    expect(file).toBe(join(backups, 'pre-migration.0006-0007.20270501120000.dump'));
    const t0 = performance.now();
    const { ran } = await migrate(pool, upTo7);
    const ms = Math.round(performance.now() - t0);
    expect(ran).toEqual(['0007_approvals']);
    process.stdout.write(`migration 0007 on the A2 small seed (${before['usage']} usage rows): ${ms} ms\n`);

    for (const t of TABLES) expect((await pool.query(`SELECT count(*)::int AS n FROM ${t}`)).rows[0].n).toBe(before[t]);
    expect((await pool.query(`SELECT count(*)::int AS n FROM approvals`)).rows[0].n).toBe(0);
    expect((await pool.query(`SELECT events FROM project_webhooks WHERE project_id = $1`, [project])).rows[0].events).toEqual(['budget']);
    const idx = (await pool.query(`SELECT indexname, indexdef FROM pg_indexes WHERE tablename = 'approvals' ORDER BY indexname`)).rows
      .map((r: { indexname: string; indexdef: string }) => `${r.indexname}: ${r.indexdef.replace(/ ON public\./, ' ON ')}`);
    expect(idx).toEqual([
      'approvals_decided: CREATE INDEX approvals_decided ON approvals USING btree (project_id, decided_at DESC, id DESC) WHERE (decided_at IS NOT NULL)',
      'approvals_pending: CREATE INDEX approvals_pending ON approvals USING btree (project_id, expires_at) WHERE (state = \'pending\'::text)',
      'approvals_pkey: CREATE UNIQUE INDEX approvals_pkey ON approvals USING btree (id)',
      'approvals_project_id_span_id_key: CREATE UNIQUE INDEX approvals_project_id_span_id_key ON approvals USING btree (project_id, span_id)',
    ]);
  }, 120_000);

  it('the 0.3.0 migration set (0001–0006) refuses the migrated database: DB_NEWER_THAN_CODE naming 0007', async () => {
    const err = await migrate(pool, upTo6).then(() => null, (e: unknown) => e);
    expect(err).toBeInstanceOf(MigrateError);
    expect((err as MigrateError).code).toBe('DB_NEWER_THAN_CODE');
    expect((err as Error).message).toMatch(/0007/);
  });

  it('CHECKs: state and outcome lists, one row per (project, span), events a non-empty subset of {budget, approval}', async () => {
    const ins = (over: Record<string, unknown> = {}) => {
      const v = { span: 'aaaaaaaaaaaaaaaa', state: 'pending', outcome: null, ...over };
      return pool.query(`INSERT INTO approvals (project_id, span_id, run_id, trace_id, tool, args, args_sha256, args_bytes, args_redactions, args_truncated, state, expires_at, outcome)
        VALUES ($1, $2, 'bbbbbbbbbbbbbbbb', 'cccccccccccccccccccccccccccccccc', 'send_email', '{}', '\\x00', 2, 0, false, $3, now() + interval '1 minute', $4)`, [project, v.span, v.state, v.outcome]);
    };
    await ins();
    await expect(ins()).rejects.toMatchObject({ code: '23505' });
    await expect(ins({ span: '1111111111111111', state: 'waiting' })).rejects.toMatchObject({ code: '23514' });
    await expect(ins({ span: '2222222222222222', state: 'approved', outcome: 'late' })).rejects.toMatchObject({ code: '23514' });
    await ins({ span: '3333333333333333', state: 'approved', outcome: 'too_late' });
    for (const ok of ['{budget}', '{approval}', '{budget,approval}']) await pool.query(`UPDATE project_webhooks SET events = $2 WHERE project_id = $1`, [project, ok]);
    for (const bad of ['{}', '{other}', '{budget,other}']) {
      await expect(pool.query(`UPDATE project_webhooks SET events = $2 WHERE project_id = $1`, [project, bad])).rejects.toMatchObject({ code: '23514' });
    }
    await expect(pool.query(`UPDATE project_webhooks SET events = NULL WHERE project_id = $1`, [project])).rejects.toMatchObject({ code: '23502' });
    // the project's delete removes its approvals (ON DELETE CASCADE)
    await pool.query(`DELETE FROM projects WHERE id = $1`, [project]);
    expect((await pool.query(`SELECT count(*)::int AS n FROM approvals`)).rows[0].n).toBe(0);
  });
});
