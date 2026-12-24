/** Migration 0009 (phase-8 plan §7, §13 done-when 1, 5, 11; D10, D14, D18, D19, D24, D25): on a database holding
 *  0001–0008 with data (a 0.5.0 database: the A2 small seed plus an agent), the pre-migration dump is taken first
 *  (`pre-migration.0008-0009.*`), then 0009 adds the five eval tables, the immutability trigger, the partial index
 *  `spans_runs_prod` and widens the key-scope CHECK. Existing rows are untouched. The 0.5.0 migration set (0001–0008)
 *  then refuses the database with `DB_NEWER_THAN_CODE` (p3). The trigger is tested as the Console's role shape (a
 *  non-superuser that owns the tables): a changing `UPDATE` → `P0001`, a no-op `UPDATE` passes (the idempotent
 *  upsert's form), `session_replication_role` → `42501`. Case tables are loose (no FK, D10); CHECKs sit only on
 *  identifiers and server-made values (D18). */

import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { Pool } from 'pg';
import { createPool } from '../src/db/pool.ts';
import { listMigrations, migrate, MigrateError } from '../src/db/migrate.ts';
import { preMigrationDump } from '../src/jobs/backup.ts';
import { seedSql } from '../bench/a2.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';
import { createRoleDb, type RoleDb } from './helpers/role.ts';

const REAL = fileURLToPath(new URL('../migrations/', import.meta.url));
const TABLES = ['spans', 'usage', 'projects', 'project_keys', 'approvals', 'agents', 'agent_versions'];
const EVAL_TABLES = ['eval_suites', 'eval_runs', 'eval_results', 'eval_case_details', 'eval_purge_runs'];
const SHA = 'a'.repeat(64);
const NULL_ETAG = '37a6259cc0c1dae299a7866489dff0bd'; // md5('null')

function migrationsUpTo(n: number): string {
  const d = mkdtempSync(join(tmpdir(), 'steward-migrations-'));
  for (const f of readdirSync(REAL).filter((f) => /^\d{4}_[a-z0-9_]+\.sql$/.test(f) && Number(f.slice(0, 4)) <= n)) writeFileSync(join(d, f), readFileSync(join(REAL, f)));
  return d;
}

async function seedEvalRun(pool: Pool, project: string, suite = 's1', runKey = 'run-key-0001'): Promise<string> {
  await pool.query(`INSERT INTO eval_suites (project_id, suite) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [project, suite]);
  const id = (await pool.query(`INSERT INTO eval_runs (project_id, suite, run_key, body_sha256, cases, passed, verdict, verdict_detail)
    VALUES ($1, $2, $3, $4, 2, 1, 'none', '{}') RETURNING id`, [project, suite, runKey, SHA])).rows[0].id as string;
  await pool.query(`INSERT INTO eval_results (project_id, run_id, case_id, pass) VALUES ($1, $2, 'c1', true), ($1, $2, 'c2', false)`, [project, id]);
  await pool.query(`INSERT INTO eval_case_details (project_id, run_id, case_id, metric, detail) VALUES ($1, $2, 'c2', 'm', 'd')`, [project, id]);
  return id;
}

it('listMigrations never lists a down file; the real set ends at 0009 and ships 0009_evals.down.sql', () => {
  const ids = listMigrations(REAL).map((m) => m.name);
  expect(ids.at(-1)).toBe('0009_evals');
  expect(ids.some((n) => n.includes('down'))).toBe(false);
  expect(readdirSync(REAL).filter((f) => f.endsWith('.down.sql'))).toEqual(['0009_evals.down.sql']);
});

describeDb('migration 0009 on a 0.5.0 database with data', () => {
  let db: TestDb;
  let pool: Pool;
  let upTo8: string;
  let upTo9: string;
  let backups: string;
  let project: string;
  beforeAll(async () => {
    db = await createTestDb({ migrated: false });
    pool = createPool(db.url, { max: 2 });
    upTo8 = migrationsUpTo(8);
    upTo9 = migrationsUpTo(9);
    backups = mkdtempSync(join(tmpdir(), 'steward-backups-'));
    await migrate(pool, upTo8);
    await pool.query(seedSql('small'));
    project = (await pool.query(`SELECT id FROM projects ORDER BY id LIMIT 1`)).rows[0].id as string;
    await pool.query(`INSERT INTO agents (project_id, agent_id, next_version) VALUES ($1, 'bot', 2)`, [project]);
    await pool.query(`INSERT INTO agent_versions (project_id, agent_id, version, config, config_sha256, config_bytes, created_by_label) VALUES ($1, 'bot', 1, '{}', $2, 2, 'Ana')`, [project, SHA]);
  }, 120_000);
  afterAll(async () => {
    await pool.end(); await db.drop();
    for (const d of [upTo8, upTo9, backups]) rmSync(d, { recursive: true, force: true });
  });

  it('dump first (pre-migration.0008-0009.*), then 0009: rows untouched, the eval tables empty, indexes and triggers exist', async () => {
    const before: Record<string, number> = {};
    for (const t of TABLES) before[t] = (await pool.query(`SELECT count(*)::int AS n FROM ${t}`)).rows[0].n as number;
    expect(before['spans']).toBeGreaterThan(100);
    const file = await preMigrationDump({ pool, databaseUrl: db.url, dir: backups, skip: false, now: new Date('2027-07-01T12:00:00Z'), migrationsDir: upTo9, log: () => undefined });
    expect(file).toBe(join(backups, 'pre-migration.0008-0009.20270701120000.dump'));
    const t0 = performance.now();
    const { ran } = await migrate(pool, upTo9);
    const ms = Math.round(performance.now() - t0);
    expect(ran).toEqual(['0009_evals']);
    process.stdout.write(`migration 0009 on the A2 small seed (${before['spans']} spans): ${ms} ms\n`);
    for (const t of TABLES) expect((await pool.query(`SELECT count(*)::int AS n FROM ${t}`)).rows[0].n, t).toBe(before[t]);
    for (const t of EVAL_TABLES) expect((await pool.query(`SELECT count(*)::int AS n FROM ${t}`)).rows[0].n, t).toBe(0);
    const idx = (await pool.query(`SELECT indexname FROM pg_indexes WHERE tablename = ANY($1) OR indexname = 'spans_runs_prod' ORDER BY indexname`, [EVAL_TABLES])).rows.map((r: { indexname: string }) => r.indexname);
    expect(idx).toEqual([
      'eval_case_details_pkey', 'eval_case_details_received', 'eval_purge_runs_pkey', 'eval_purge_runs_queue',
      'eval_results_pkey', 'eval_results_received', 'eval_runs_baseline', 'eval_runs_pkey', 'eval_runs_project_id_run_key_key',
      'eval_runs_received', 'eval_runs_suite_time', 'eval_runs_versions', 'eval_suites_pkey', 'spans_runs_prod',
    ]);
    // E8 (owner-approved addition): the version index covers (…, agent_version, git_ref, received_at DESC) for every verdict
    const versions = (await pool.query(`SELECT indexdef FROM pg_indexes WHERE indexname = 'eval_runs_versions'`)).rows[0].indexdef as string;
    expect(versions).toMatch(/\(project_id, suite, agent_id, agent_version, git_ref, received_at DESC\)$/);
    const trig = (await pool.query(`SELECT tgname FROM pg_trigger WHERE tgrelid = ANY(ARRAY['eval_runs'::regclass, 'eval_results'::regclass]) AND NOT tgisinternal ORDER BY 1`)).rows.map((r: { tgname: string }) => r.tgname);
    expect(trig).toEqual(['eval_results_no_update', 'eval_runs_no_update']);
  }, 120_000);

  it('the 0.5.0 migration set (0001–0008) refuses the migrated database: DB_NEWER_THAN_CODE naming 0009', async () => {
    const err = await migrate(pool, upTo8).then(() => null, (e: unknown) => e);
    expect(err).toBeInstanceOf(MigrateError);
    expect((err as MigrateError).code).toBe('DB_NEWER_THAN_CODE');
    expect((err as Error).message).toMatch(/0009/);
  });

  it('D14: the key scope CHECK takes ingest and evals, nothing else', async () => {
    const def = (await pool.query(`SELECT pg_get_constraintdef(oid) AS d FROM pg_constraint WHERE conname = 'project_keys_scope_check'`)).rows[0].d as string;
    expect(def).toBe("CHECK ((scope = ANY (ARRAY['ingest'::text, 'evals'::text])))");
  });

  it('D18: CHECKs only on identifiers and server-made values; no NOT NULL on a request-text column', async () => {
    const checks = (await pool.query(`SELECT conrelid::regclass::text AS t, pg_get_constraintdef(oid) AS d FROM pg_constraint WHERE conrelid = ANY($1::regclass[]) AND contype = 'c' ORDER BY 1, 2`, [EVAL_TABLES])).rows.map((r: { t: string; d: string }) => `${r.t}: ${r.d}`);
    expect(checks).toEqual([
      "eval_runs: CHECK ((body_sha256 ~ '^[0-9a-f]{64}$'::text))",
      'eval_runs: CHECK ((cases >= 0))',
      'eval_runs: CHECK ((passed >= 0))',
      "eval_runs: CHECK ((verdict = ANY (ARRAY['pass'::text, 'fail'::text, 'none'::text])))",
      "eval_suites: CHECK ((gate_etag ~ '^[0-9a-f]{32}$'::text))",
      "eval_suites: CHECK ((suite ~ '^[a-z0-9][a-z0-9._-]{0,127}$'::text))",
    ]);
    const nullable = (await pool.query(`SELECT table_name || '.' || column_name AS c FROM information_schema.columns
      WHERE table_name = ANY($1) AND is_nullable = 'YES' ORDER BY 1`, [EVAL_TABLES])).rows.map((r: { c: string }) => r.c);
    for (const c of ['eval_case_details.detail', 'eval_case_details.metric', 'eval_runs.git_ref', 'eval_runs.git_sha', 'eval_runs.agent_version', 'eval_runs.agent_id', 'eval_runs.trace_project', 'eval_suites.gate']) expect(nullable, c).toContain(c);
  });

  it('D10: eval_results, eval_case_details and eval_purge_runs have no FK (loose); runs cascade from their suite', async () => {
    const fks = (await pool.query(`SELECT conrelid::regclass::text AS t, pg_get_constraintdef(oid) AS d FROM pg_constraint WHERE conrelid = ANY($1::regclass[]) AND contype = 'f' ORDER BY 1`, [EVAL_TABLES])).rows.map((r: { t: string; d: string }) => `${r.t}: ${r.d}`);
    expect(fks).toEqual([
      'eval_runs: FOREIGN KEY (project_id, suite) REFERENCES eval_suites(project_id, suite) ON DELETE CASCADE',
      'eval_suites: FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE',
    ]);
  });

  it('D25: a suite inserted without an ETag gets md5(\'null\') (the auto-create insert never names it)', async () => {
    await pool.query(`INSERT INTO eval_suites (project_id, suite) VALUES ($1, 'etag-default')`, [project]);
    const r = (await pool.query(`SELECT gate, gate_etag, md5('null') AS m FROM eval_suites WHERE project_id = $1 AND suite = 'etag-default'`, [project])).rows[0];
    expect(r).toEqual({ gate: null, gate_etag: NULL_ETAG, m: NULL_ETAG });
  });

  it('D24: the default runs predicate is answered from spans_runs_prod', async () => {
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      await c.query('SET LOCAL enable_seqscan = off');
      const plan = (await c.query(`EXPLAIN SELECT span_id FROM spans WHERE project_id = $1 AND kind = 'run' AND (session_id IS NULL OR session_id NOT LIKE 'eval:%') ORDER BY started_at DESC, span_id LIMIT 50`, [project])).rows.map((r: { 'QUERY PLAN': string }) => r['QUERY PLAN']).join('\n');
      expect(plan).toMatch(/spans_runs_prod/);
      await c.query('ROLLBACK');
    } finally { c.release(); }
  });
  it('D10: projectRowCounts skips the loose case tables and the purge queue; approxEvalCases = sum(cases) of this project only (W20b)', async () => {
    const { projectRowCounts, approxEvalCases } = await import('../src/projects/projects.ts');
    await seedEvalRun(pool, project, 'preview', 'run-key-prev1');
    await pool.query(`INSERT INTO eval_purge_runs (project_id, run_id, cases) VALUES ($1, gen_random_uuid(), 500), ('other-project', gen_random_uuid(), 7)`, [project]);
    const rows = await projectRowCounts(pool, project);
    for (const t of ['eval_results', 'eval_case_details', 'eval_purge_runs']) expect(rows, t).not.toHaveProperty(t);
    expect(rows).toMatchObject({ eval_suites: 2, eval_runs: 1 });
    expect(await approxEvalCases(pool, project)).toBe(2); // the queued 500 are a pending purge, not this project's runs
    expect(await approxEvalCases(pool, 'no-such-project')).toBe(0);
  });
});

describeDb('eval_runs and eval_results are immutable for the Console\'s role (D19, done-when 5)', () => {
  let rdb: RoleDb;
  let pool: Pool;
  let runId: string;
  beforeAll(async () => {
    rdb = await createRoleDb();
    pool = createPool(rdb.url, { max: 2 });
    await pool.query(`INSERT INTO projects (id, name) VALUES ('pa', 'A')`);
    runId = await seedEvalRun(pool, 'pa');
  }, 120_000);
  afterAll(async () => { await pool.end(); await rdb.drop(); });

  it('the role owns the eval tables and is not a superuser', async () => {
    const r = (await pool.query(`SELECT rolsuper, pg_get_userbyid(c.relowner) = current_user AS owns FROM pg_roles, pg_class c WHERE rolname = current_user AND c.relname = 'eval_runs'`)).rows[0];
    expect(r).toEqual({ rolsuper: false, owns: true });
  });

  it('a changing UPDATE fails P0001 on both tables; the rows are unchanged', async () => {
    for (const set of [`verdict = 'pass'`, `passed = 2`, `verdict_detail = '{"x":1}'`, `baseline_run_id = gen_random_uuid()`, `git_ref = 'refs/heads/x'`]) {
      await expect(pool.query(`UPDATE eval_runs SET ${set} WHERE project_id = 'pa' AND id = $1`, [runId]), set).rejects.toMatchObject({ code: 'P0001' });
    }
    for (const set of ['pass = true', `scores = '{"a":1}'`, `trace_id = 'x'`]) {
      await expect(pool.query(`UPDATE eval_results SET ${set} WHERE project_id = 'pa' AND run_id = $1 AND case_id = 'c2'`, [runId]), set).rejects.toMatchObject({ code: 'P0001' });
    }
    const row = (await pool.query(`SELECT verdict, passed FROM eval_runs WHERE id = $1`, [runId])).rows[0];
    expect(row).toEqual({ verdict: 'none', passed: 1 });
    expect((await pool.query(`SELECT pass FROM eval_results WHERE run_id = $1 AND case_id = 'c2'`, [runId])).rows[0].pass).toBe(false);
  });

  it('a no-op UPDATE passes (the upsert form: ON CONFLICT (project_id, run_key) DO UPDATE SET run_key = EXCLUDED.run_key)', async () => {
    const r = await pool.query(`INSERT INTO eval_runs (project_id, suite, run_key, body_sha256, cases, passed, verdict, verdict_detail)
      VALUES ('pa', 's1', 'run-key-0001', $1, 2, 1, 'none', '{}')
      ON CONFLICT (project_id, run_key) DO UPDATE SET run_key = EXCLUDED.run_key RETURNING id, (xmax = 0) AS created`, [SHA]);
    expect(r.rows[0]).toEqual({ id: runId, created: false });
  });

  it('deletes are allowed (retention, purge); the role cannot skip the trigger with session_replication_role (42501)', async () => {
    const c = await pool.connect();
    try {
      await expect(c.query(`SET session_replication_role = replica`)).rejects.toMatchObject({ code: '42501' });
    } finally { c.release(); }
    const d = await pool.query(`DELETE FROM eval_results WHERE project_id = 'pa' AND run_id = $1`, [runId]);
    expect(d.rowCount).toBe(2);
  });
});
