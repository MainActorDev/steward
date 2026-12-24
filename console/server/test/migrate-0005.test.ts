/** Migration 0005 (phase-4 plan §12.2 done-when 1, K14, K15, D7): on a database holding 0001–0004 and the A2 small seed
 *  (a 0.1.1 database), the pre-migration dump is taken first, then 0005 adds the content tables and the project columns.
 *  Existing projects get content off, `[]` rules and min(30, span days) content days (the LEAST update runs before the
 *  CHECK, so a 20-day project gets 20, not a failed migration); the old rejection-code constraint is asserted by name
 *  before 0005 drops and re-adds it; a project created after it with 7 span days gets 7 content days (201, not 500). */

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
import { call, makeApp } from './helpers/app.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

const REAL = fileURLToPath(new URL('../migrations/', import.meta.url));

describeDb('migration 0005 on a 0.1.1 database with data', () => {
  let db: TestDb;
  let pool: Pool;
  let upTo4: string;
  let upTo5: string; // 0006 (stage 5.2) exists now: this test stops at 0005
  let backups: string;
  beforeAll(async () => {
    db = await createTestDb({ migrated: false });
    pool = createPool(db.url, { max: 2 });
    upTo4 = mkdtempSync(join(tmpdir(), 'steward-migrations-'));
    for (const f of readdirSync(REAL).filter((f) => /^000[1-4]_.*\.sql$/.test(f))) writeFileSync(join(upTo4, f), readFileSync(join(REAL, f)));
    upTo5 = mkdtempSync(join(tmpdir(), 'steward-migrations-'));
    for (const f of readdirSync(REAL).filter((f) => /^000[1-5]_.*\.sql$/.test(f))) writeFileSync(join(upTo5, f), readFileSync(join(REAL, f)));
    backups = mkdtempSync(join(tmpdir(), 'steward-backups-'));
    await migrate(pool, upTo4);
    await pool.query(seedSql('small'));
    await pool.query(`INSERT INTO projects (id, name, retention_spans_days) VALUES ('twenty', 'T', 20), ('long', 'L', 400)`);
  }, 120_000);
  afterAll(async () => { await pool.end(); await db.drop(); rmSync(upTo4, { recursive: true, force: true }); rmSync(upTo5, { recursive: true, force: true }); rmSync(backups, { recursive: true, force: true }); });

  it('dump first, the constraint name checked, then 0005: content off, [] rules, min(30, span days)', async () => {
    const before = (await pool.query('SELECT count(*)::int AS n FROM spans')).rows[0].n as number;
    expect(before).toBeGreaterThan(1000);
    // the name 0005 drops (a different name would make the migration fail)
    expect((await pool.query(`SELECT conname FROM pg_constraint WHERE conrelid = 'ingest_rejections'::regclass AND contype = 'c'`)).rows.map((r) => r.conname)).toEqual(['ingest_rejections_code_check']);
    const file = await preMigrationDump({ pool, databaseUrl: db.url, dir: backups, skip: false, now: new Date('2027-03-01T12:00:00Z'), migrationsDir: upTo5, log: () => undefined });
    expect(file).toBe(join(backups, 'pre-migration.0004-0005.20270301120000.dump'));
    const t0 = performance.now();
    const { ran } = await migrate(pool, upTo5);
    const ms = Math.round(performance.now() - t0);
    expect(ran).toEqual(['0005_content']);
    process.stdout.write(`migration 0005 on the A2 small seed (${before} spans): ${ms} ms\n`);

    const rows = (await pool.query(`SELECT id, retention_spans_days, content_enabled, retention_content_days, redaction_rules, redaction_failed_at FROM projects ORDER BY id`)).rows;
    expect(rows.length).toBeGreaterThan(2);
    for (const r of rows) {
      expect(r.content_enabled).toBe(false);
      expect(r.redaction_rules).toEqual([]);
      expect(r.redaction_failed_at).toBeNull();
      expect(r.retention_content_days).toBe(Math.min(30, r.retention_spans_days));
    }
    expect(rows.find((r) => r.id === 'twenty').retention_content_days).toBe(20);
    expect(rows.find((r) => r.id === 'long').retention_content_days).toBe(30);
    expect((await pool.query('SELECT count(*)::int AS n FROM spans')).rows[0].n).toBe(before);
    for (const t of ['content', 'content_tombstones', 'content_session_tombstones', 'redaction_blame', 'redaction_pool_busy']) {
      expect((await pool.query(`SELECT count(*)::int AS n FROM ${t}`)).rows[0].n).toBe(0);
    }
    // the rebuilt CHECK takes the new codes and still refuses others
    await pool.query(`INSERT INTO project_keys (id, project_id, secret_sha256, label, scope, created_by_label) VALUES ('00000000000000c5', 'twenty', '\\x00', 'k', 'ingest', 'a')`);
    const key = { id: '00000000000000c5', project_id: 'twenty' };
    await pool.query(`INSERT INTO ingest_rejections (key_id, item_sha256, project_id, code) VALUES ($1, '\\x01', $2, 'CONTENT_OFF')`, [key.id, key.project_id]);
    await expect(pool.query(`INSERT INTO ingest_rejections (key_id, item_sha256, project_id, code) VALUES ($1, '\\x02', $2, 'NOPE')`, [key.id, key.project_id])).rejects.toMatchObject({ code: '23514' });
    // D7 in the database too
    await expect(pool.query(`UPDATE projects SET retention_content_days = 21 WHERE id = 'twenty'`)).rejects.toMatchObject({ code: '23514' });
    expect((await pool.query(`SELECT indexname FROM pg_indexes WHERE tablename IN ('content', 'ingest_rejections') ORDER BY 1`)).rows.map((r) => r.indexname))
      .toEqual(expect.arrayContaining(['content_pkey', 'content_received', 'content_run', 'content_session', 'ingest_rejections_project_code']));
  }, 120_000);

  it('POST /api/projects with retentionSpansDays 7 → 201 with 7 content days; 365 → 30', async () => {
    // stage 9.2: the app reads `projects.deleting_at` (0010), and a Console never serves a database below its own
    // migrations (it migrates at boot), so the rest of the chain runs first; the 0005 rule under test still holds
    await migrate(pool);
    const t = await makeApp(db, { logins: false });
    try {
      const a = await call(t.app, 'POST', '/api/projects', { body: { id: 'seven', name: 'Seven', retentionSpansDays: 7 } });
      expect(a.statusCode).toBe(201);
      expect(a.json().project).toMatchObject({ retentionSpansDays: 7, retentionContentDays: 7, contentEnabled: false, redactionRules: [] });
      const b = await call(t.app, 'POST', '/api/projects', { body: { id: 'year', name: 'Year' } });
      expect(b.json().project).toMatchObject({ retentionSpansDays: 365, retentionContentDays: 30 });
      const c = await call(t.app, 'POST', '/api/projects', { body: { id: 'given', name: 'G', retentionSpansDays: 10, retentionContentDays: 3 } });
      expect(c.json().project).toMatchObject({ retentionContentDays: 3 });
      const d = await call(t.app, 'POST', '/api/projects', { body: { id: 'bad', name: 'B', retentionSpansDays: 10, retentionContentDays: 11 } });
      expect(d.statusCode).toBe(400);
      expect(d.json().code).toBe('RETENTION_CONTENT_TOO_LONG');
    } finally { await t.close(); }
  });
});
