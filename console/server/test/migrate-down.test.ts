/** `steward-console migrate --down-to` (phase-8 plan D21, §13 items 22–24, §17; p11, p16, p18).
 *  - 0009 up then down leaves the schema byte-identical to 0008 (`pg_dump --schema-only`), and the 0.5.0 migration set
 *    (0001–0008) then accepts the database (no `DB_NEWER_THAN_CODE`);
 *  - only eval data and keys of scope `evals` are lost; the `migrated_down` audit row lists the deleted key ids;
 *  - `MIGRATION_NO_DOWN` without a down file (nothing changed, no dump taken);
 *  - `CONSOLE_RUNNING` while a presence client holds the shared lock or any `steward-console%` session is connected;
 *    `--force` proceeds; a real `serve` holds the presence connection for its life and the guard sees it;
 *  - the pre-down dump through `dumpTo()`, named `pre-migration.0009-0008.<stamp>.dump` (the released pruning rule's
 *    pattern), never a `.part` left; no location → `DUMP_REQUIRED`; a failing dump → `DUMP_FAILED`, nothing changed. */

import { spawn } from 'node:child_process';
import { chmodSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from 'pg';
import type { Pool } from 'pg';
import { createPool } from '../src/db/pool.ts';
import { migrate } from '../src/db/migrate.ts';
import { MigrateDownError, migrateDown } from '../src/db/migrate-down.ts';
import { openPresence, PRESENCE_APP } from '../src/db/presence.ts';
import { PRE_MIGRATION_RE } from '../src/jobs/prune.ts';
import { pgTool } from '../src/jobs/pg-tools.ts';
import { runCli } from '../src/cli.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';
import { createRoleDb, type RoleDb } from './helpers/role.ts';

const REAL = fileURLToPath(new URL('../migrations/', import.meta.url));
const CWD = fileURLToPath(new URL('..', import.meta.url));
const SHA = 'a'.repeat(64);
/** the PostgreSQL 17 client tools come from PATH (CI: the setup action; locally: put a pg_dump 17 first on PATH) */
const TOOLS = {};

function migrationsDir(n: number, o: { down?: boolean } = {}): string {
  const d = mkdtempSync(join(tmpdir(), 'steward-migrations-'));
  for (const f of readdirSync(REAL).filter((f) => /^\d{4}_[a-z0-9_]+(\.down)?\.sql$/.test(f) && Number(f.slice(0, 4)) <= n)) {
    if (f.endsWith('.down.sql') && o.down === false) continue;
    writeFileSync(join(d, f), readFileSync(join(REAL, f)));
  }
  return d;
}

/** schema only; pg_dump 17.6+ writes a random `\restrict` key per dump */
async function schemaOf(url: string): Promise<string> {
  const s = await pgTool('pg_dump', ['--schema-only', '--no-owner', '--no-privileges'], url, TOOLS);
  return s.split('\n').filter((l) => !/^\\(un)?restrict /.test(l)).join('\n');
}

async function seed(pool: Pool): Promise<void> {
  await pool.query(`INSERT INTO projects (id, name) VALUES ('pa', 'A'), ('pb', 'B')`);
  await pool.query(`INSERT INTO project_keys (id, project_id, secret_sha256, label, scope, created_by_label) VALUES
    ('aaaaaaaaaaaaaaa1', 'pa', '\\x01', 'ci', 'ingest', 'Ana'), ('aaaaaaaaaaaaaaa2', 'pa', '\\x02', 'evals ci', 'evals', 'Ana'),
    ('bbbbbbbbbbbbbbb1', 'pb', '\\x03', 'app', 'ingest', 'Ana')`);
  await pool.query(`INSERT INTO eval_suites (project_id, suite, gate) VALUES ('pa', 's1', '{"minPassRate":0.9}')`);
  const id = (await pool.query(`INSERT INTO eval_runs (project_id, suite, run_key, body_sha256, cases, passed, verdict, verdict_detail) VALUES ('pa', 's1', 'run-key-0001', $1, 1, 1, 'pass', '{}') RETURNING id`, [SHA])).rows[0].id;
  await pool.query(`INSERT INTO eval_results (project_id, run_id, case_id, pass) VALUES ('pa', $1, 'c1', true)`, [id]);
  await pool.query(`INSERT INTO audit_log (actor_label, action, detail) VALUES ('Ana', 'eval_gate_changed', '{}')`);
}

const count = async (pool: Pool, sql: string): Promise<number> => (await pool.query(sql)).rows[0].n as number;
const top = async (pool: Pool): Promise<number> => count(pool, 'SELECT max(id)::int AS n FROM schema_migrations');

describeDb('migrate --down-to 0008 (D21)', () => {
  let upTo8: string;
  let upTo9: string;
  let noDown: string;
  beforeAll(() => { upTo8 = migrationsDir(8); upTo9 = migrationsDir(9); noDown = migrationsDir(9, { down: false }); });
  afterAll(() => { for (const d of [upTo8, upTo9, noDown]) rmSync(d, { recursive: true, force: true }); });

  describe('as the Console\'s role on a database with data (p11 shape)', () => {
    let rdb: RoleDb;
    let pool: Pool;
    let backups: string;
    beforeAll(async () => {
      rdb = await createRoleDb({ migrationsDir: upTo9 }); // migrated to 0009 (the 0.6.0 set; 0010 has its own test)
      pool = createPool(rdb.url, { max: 2 });
      backups = mkdtempSync(join(tmpdir(), 'steward-backups-'));
      await seed(pool);
    }, 120_000);
    afterAll(async () => { await pool.end(); await rdb.drop(); rmSync(backups, { recursive: true, force: true }); });

    it('refuses MIGRATION_NO_DOWN when 0009 ships no down file: nothing changed, no dump', async () => {
      const err = await migrateDown({ databaseUrl: rdb.url, target: 8, backupDir: backups, migrationsDir: noDown, tools: TOOLS }).then(() => null, (e: unknown) => e);
      expect(err).toBeInstanceOf(MigrateDownError);
      expect((err as MigrateDownError).code).toBe('MIGRATION_NO_DOWN');
      expect((err as Error).message).toMatch(/0009/);
      expect(await top(pool)).toBe(9);
      expect(readdirSync(backups)).toEqual([]);
    });

    it('no dump location → DUMP_REQUIRED; an unwritable one → DUMP_FAILED; nothing changed either time', async () => {
      await expect(migrateDown({ databaseUrl: rdb.url, target: 8, backupDir: null, migrationsDir: upTo9, tools: TOOLS })).rejects.toMatchObject({ code: 'DUMP_REQUIRED' });
      const ro = mkdtempSync(join(tmpdir(), 'steward-ro-'));
      chmodSync(ro, 0o500);
      try {
        const err = await migrateDown({ databaseUrl: rdb.url, target: 8, backupDir: null, dumpTo: join(ro, 'x'), force: true, migrationsDir: upTo9, tools: TOOLS }).then(() => null, (e: unknown) => e);
        expect((err as MigrateDownError).code).toBe('DUMP_FAILED');
        expect((err as Error).message).not.toContain(new URL(rdb.url).password);
      } finally { chmodSync(ro, 0o700); rmSync(ro, { recursive: true, force: true }); }
      expect(await top(pool)).toBe(9);
      expect(await count(pool, 'SELECT count(*)::int AS n FROM eval_runs')).toBe(1);
    });

    it('a presence client holding the shared lock → CONSOLE_RUNNING naming it; --force proceeds past the guard', async () => {
      const presence = await openPresence({ databaseUrl: rdb.url });
      try {
        expect(presence.held()).toBe(true);
        const err = await migrateDown({ databaseUrl: rdb.url, target: 8, backupDir: backups, migrationsDir: upTo9, tools: TOOLS }).then(() => null, (e: unknown) => e);
        expect((err as MigrateDownError).code).toBe('CONSOLE_RUNNING');
        expect((err as MigrateDownError).sessions.map((s) => s.applicationName)).toContain(PRESENCE_APP);
        expect((err as Error).message).toMatch(/--force/);
        expect(await top(pool)).toBe(9);
        expect(readdirSync(backups)).toEqual([]);
      } finally { await presence.close(); }
    });

    it('an idle request pool connection (steward-console) → CONSOLE_RUNNING even with no presence lock', async () => {
      // `pool` above is a request pool (application_name steward-console) and has idle clients right now
      await pool.query('SELECT 1');
      await expect(migrateDown({ databaseUrl: rdb.url, target: 8, backupDir: backups, migrationsDir: upTo9, tools: TOOLS })).rejects.toMatchObject({ code: 'CONSOLE_RUNNING' });
    });

    it('with --force: dump first (pre-migration.0009-0008.<stamp>.dump), then only eval data and evals keys are gone; audit row', async () => {
      const before = {
        keys: await count(pool, `SELECT count(*)::int AS n FROM project_keys WHERE scope = 'ingest'`),
        audit: await count(pool, 'SELECT count(*)::int AS n FROM audit_log'),
        projects: await count(pool, 'SELECT count(*)::int AS n FROM projects'),
      };
      const r = await migrateDown({ databaseUrl: rdb.url, target: 8, backupDir: backups, force: true, now: new Date('2027-08-01T10:00:00Z'), migrationsDir: upTo9, tools: TOOLS });
      expect(r.reverted).toEqual(['0009_evals']);
      expect(r.forced.length).toBeGreaterThan(0); // the test's own pool
      expect(r.dump).toBe(join(backups, 'pre-migration.0009-0008.20270801100000.dump'));
      expect(readdirSync(backups)).toEqual(['pre-migration.0009-0008.20270801100000.dump']);
      expect(PRE_MIGRATION_RE.test('pre-migration.0009-0008.20270801100000.dump')).toBe(true);
      expect(statSync(r.dump!).size).toBeGreaterThan(1000);
      expect(r.deletedEvalKeys).toEqual([{ id: 'aaaaaaaaaaaaaaa2', projectId: 'pa' }]);
      expect(await top(pool)).toBe(8);
      for (const t of ['eval_suites', 'eval_runs', 'eval_results', 'eval_case_details', 'eval_purge_runs']) {
        expect((await pool.query(`SELECT to_regclass($1)::text AS t`, [t])).rows[0].t, t).toBeNull();
      }
      expect(await count(pool, `SELECT count(*)::int AS n FROM project_keys WHERE scope = 'ingest'`)).toBe(before.keys);
      expect(await count(pool, `SELECT count(*)::int AS n FROM project_keys`)).toBe(before.keys);
      expect(await count(pool, 'SELECT count(*)::int AS n FROM projects')).toBe(before.projects);
      expect(await count(pool, 'SELECT count(*)::int AS n FROM audit_log')).toBe(before.audit + 1);
      const row = (await pool.query(`SELECT actor_label, action, detail FROM audit_log ORDER BY id DESC LIMIT 1`)).rows[0];
      expect(row).toEqual({ actor_label: 'cli', action: 'migrated_down', detail: { from: '0009', to: '0008', reverted: ['0009_evals'], dump: 'pre-migration.0009-0008.20270801100000.dump', deletedEvalKeys: ['pa/aaaaaaaaaaaaaaa2'], forced: true } });
      // the evals scope is gone from the CHECK; the 0.5.0 set (0001–0008) accepts the database
      await expect(pool.query(`INSERT INTO project_keys (id, project_id, secret_sha256, label, scope, created_by_label) VALUES ('ccccccccccccccc1', 'pa', '\\x04', 'x', 'evals', 'Ana')`)).rejects.toMatchObject({ code: '23514' });
      expect((await migrate(pool, upTo8)).ran).toEqual([]);
      // and the 0.6.0 set re-applies 0009 on the next boot (why the runbook stops every 0.6.0 instance first)
      expect((await migrate(pool, upTo9)).ran).toEqual(['0009_evals']);
    }, 120_000);
  });

  describe('schema round trip (p18)', () => {
    let a: TestDb;
    let b: TestDb;
    beforeAll(async () => {
      a = await createTestDb({ migrated: false });
      b = await createTestDb({ migrated: false });
      for (const [db, dir] of [[a, upTo8], [b, upTo9]] as const) { const p = createPool(db.url, { max: 1 }); try { await migrate(p, dir); } finally { await p.end(); } }
    }, 120_000);
    afterAll(async () => { await a.drop(); await b.drop(); });

    it('0008 vs 0009 up then down: pg_dump --schema-only identical', async () => {
      const at8 = await schemaOf(a.url);
      const at9 = await schemaOf(b.url);
      expect(at9).not.toBe(at8);
      const r = await migrateDown({ databaseUrl: b.url, target: 8, backupDir: null, noDump: true, migrationsDir: upTo9, tools: TOOLS });
      expect(r.dump).toBeNull();
      const back = await schemaOf(b.url);
      expect(back.split('\n').length).toBeGreaterThan(500);
      expect(back).toBe(at8);
    }, 60_000);

    it('BAD_TARGET when nothing is above the target; the CLI: usage → 2, refusal → 1', async () => {
      await expect(migrateDown({ databaseUrl: b.url, target: 8, backupDir: null, noDump: true, migrationsDir: upTo9 })).rejects.toMatchObject({ code: 'BAD_TARGET' });
      expect(await runCli(['migrate'], { DATABASE_URL: b.url })).toBe(2);
      expect(await runCli(['migrate', '--down-to', 'x'], { DATABASE_URL: b.url })).toBe(2);
      expect(await runCli(['migrate', '--down-to', '0008', '--no-dump'], { DATABASE_URL: b.url })).toBe(1); // at 0008 already
    });
  });

  describe('a running Console (the real bin) holds the presence connection for its life (W16, p16)', () => {
    let db: TestDb;
    beforeAll(async () => { db = await createTestDb(); }, 120_000);
    afterAll(async () => { await db.drop(); });

    it('serve → CONSOLE_RUNNING (also after the pool went idle); SIGTERM → the session is gone and the guard passes', async () => {
      const child = spawn(process.execPath, ['--import', 'tsx', 'bin/steward-console.ts', 'serve'], {
        cwd: CWD, stdio: ['ignore', 'pipe', 'pipe'],
        env: { PATH: process.env['PATH'] ?? '', DATABASE_URL: db.url, STEWARD_CONSOLE_PORT: '0', STEWARD_CONSOLE_HOST: '127.0.0.1', STEWARD_CONSOLE_LOGINS: 'off', STEWARD_CONSOLE_JOBS: 'off' },
      });
      let out = '';
      child.stdout!.on('data', (b: Buffer) => { out += b.toString(); });
      child.stderr!.on('data', (b: Buffer) => { out += b.toString(); });
      const exited = new Promise<number | null>((resolve) => child.on('exit', (code) => resolve(code)));
      try {
        for (let i = 0; i < 300 && !out.includes('Server listening'); i++) await new Promise((r) => setTimeout(r, 100));
        expect(out).toMatch(/Server listening/);
        const c = new Client({ connectionString: db.url });
        await c.connect();
        try {
          const names = (await c.query(`SELECT application_name FROM pg_stat_activity WHERE datname = current_database()`)).rows.map((r: { application_name: string }) => r.application_name);
          expect(names).toContain(PRESENCE_APP);
          // drop every idle request-pool client: only the presence connection is left (p16's idle Console)
          await c.query(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = current_database() AND application_name = 'steward-console'`);
        } finally { await c.end(); }
        const err = await migrateDown({ databaseUrl: db.url, target: 8, backupDir: null, noDump: true }).then(() => null, (e: unknown) => e);
        expect((err as MigrateDownError).code).toBe('CONSOLE_RUNNING');
        expect((err as MigrateDownError).sessions.map((s) => s.applicationName)).toEqual([PRESENCE_APP]);
      } finally {
        child.kill('SIGTERM');
        await exited;
      }
      const r = await migrateDown({ databaseUrl: db.url, target: 8, backupDir: null, noDump: true });
      expect(r.reverted).toEqual(['0011_serve_callers', '0010_reach', '0009_evals']); // newest first, the real set
      expect(r.forced).toEqual([]);
    }, 60_000);
  });
});

describeDb('the presence connection re-opens after it is lost', () => {
  let db: TestDb;
  beforeAll(async () => { db = await createTestDb(); }, 120_000);
  afterAll(async () => { await db.drop(); });

  it('terminated → held again within the retry; closed → released', async () => {
    const presence = await openPresence({ databaseUrl: db.url, retryMs: 100 });
    const c = new Client({ connectionString: db.url });
    await c.connect();
    try {
      expect(presence.held()).toBe(true);
      await c.query(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE application_name = $1 AND datname = current_database()`, [PRESENCE_APP]);
      for (let i = 0; i < 50 && presence.held(); i++) await new Promise((r) => setTimeout(r, 20));
      for (let i = 0; i < 100 && !presence.held(); i++) await new Promise((r) => setTimeout(r, 50));
      expect(presence.held()).toBe(true);
      const locks = async (): Promise<number> => (await c.query(`SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'advisory' AND mode = 'ShareLock' AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`)).rows[0].n;
      expect(await locks()).toBe(1);
      await presence.close();
      expect(presence.held()).toBe(false);
      for (let i = 0; i < 50 && (await locks()) > 0; i++) await new Promise((r) => setTimeout(r, 20));
      expect(await locks()).toBe(0);
    } finally { await presence.close(); await c.end(); }
  }, 30_000);
});
