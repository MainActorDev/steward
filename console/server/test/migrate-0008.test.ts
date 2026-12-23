/** Migration 0008 (phase-7 plan §7, §13 done-when 1 and 5, D3, D20): on a database holding 0001–0007 with data (a
 *  0.4.0 database: the A2 small seed plus an approval), the pre-migration dump is taken first, then 0008 adds the four
 *  agent tables, the immutability trigger and the history index. Existing rows are untouched. Afterwards the 0.4.0
 *  migration set (0001–0007, whose migrator is this repo's unchanged `src/db/migrate.ts`) refuses the database with
 *  `DB_NEWER_THAN_CODE` — p5's rollback finding as a CI check. The trigger is tested as the Console's role shape
 *  (a non-superuser that owns the tables, `createRoleDb`): `UPDATE` → `P0001`, and the role cannot skip it with
 *  `session_replication_role` (`42501`). No CHECK on a content column (D20). The project delete cascades through all
 *  four tables, including an alias that points at a version (p1 part 4). */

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
import { createRoleDb, type RoleDb } from './helpers/role.ts';

const REAL = fileURLToPath(new URL('../migrations/', import.meta.url));
const TABLES = ['spans', 'usage', 'projects', 'project_keys', 'approvals'];
const AGENT_TABLES = ['agents', 'agent_versions', 'agent_aliases', 'agent_alias_moves'];
const SHA = 'a'.repeat(64);
const ETAG = 'b'.repeat(32);

function migrationsUpTo(n: number): string {
  const d = mkdtempSync(join(tmpdir(), 'steward-migrations-'));
  for (const f of readdirSync(REAL).filter((f) => /^\d{4}_.*\.sql$/.test(f) && Number(f.slice(0, 4)) <= n)) writeFileSync(join(d, f), readFileSync(join(REAL, f)));
  return d;
}

/** one agent with versions 1..n and an alias `prod` on version 1 plus one history row */
async function seedAgent(pool: Pool, project: string, n = 2): Promise<void> {
  await pool.query(`INSERT INTO agents (project_id, agent_id, next_version) VALUES ($1, 'bot', $2)`, [project, n + 1]);
  for (let v = 1; v <= n; v++) {
    await pool.query(`INSERT INTO agent_versions (project_id, agent_id, version, config, config_sha256, config_bytes, created_by_label) VALUES ($1, 'bot', $2, '{"model":"m"}', $3, 13, 'Ana')`, [project, v, SHA]);
  }
  await pool.query(`INSERT INTO agent_aliases (project_id, agent_id, alias, version, etag, updated_by_label) VALUES ($1, 'bot', 'prod', 1, $2, 'Ana')`, [project, ETAG]);
  await pool.query(`INSERT INTO agent_alias_moves (project_id, agent_id, alias, from_version, to_version, by_label) VALUES ($1, 'bot', 'prod', NULL, 1, 'Ana')`, [project]);
}

describeDb('migration 0008 on a 0.4.0 database with data', () => {
  let db: TestDb;
  let pool: Pool;
  let upTo7: string;
  let upTo8: string;
  let backups: string;
  let project: string;
  beforeAll(async () => {
    db = await createTestDb({ migrated: false });
    pool = createPool(db.url, { max: 2 });
    upTo7 = migrationsUpTo(7);
    upTo8 = migrationsUpTo(8);
    backups = mkdtempSync(join(tmpdir(), 'steward-backups-'));
    await migrate(pool, upTo7);
    await pool.query(seedSql('small'));
    project = (await pool.query(`SELECT id FROM projects ORDER BY id LIMIT 1`)).rows[0].id as string;
    await pool.query(`INSERT INTO approvals (project_id, span_id, run_id, trace_id, tool, args, args_sha256, args_bytes, args_redactions, args_truncated, state, expires_at)
      VALUES ($1, 'aaaaaaaaaaaaaaaa', 'bbbbbbbbbbbbbbbb', 'cccccccccccccccccccccccccccccccc', 'send_email', '{}', '\\x00', 2, 0, false, 'pending', now() + interval '1 minute')`, [project]);
  }, 120_000);
  afterAll(async () => {
    await pool.end(); await db.drop();
    for (const d of [upTo7, upTo8, backups]) rmSync(d, { recursive: true, force: true });
  });

  it('dump first (pre-migration.0007-0008.*), then 0008: rows untouched, the four agent tables empty, the index and trigger exist', async () => {
    const before: Record<string, number> = {};
    for (const t of TABLES) before[t] = (await pool.query(`SELECT count(*)::int AS n FROM ${t}`)).rows[0].n as number;
    expect(before['usage']).toBeGreaterThan(1000);
    const file = await preMigrationDump({ pool, databaseUrl: db.url, dir: backups, skip: false, now: new Date('2027-06-01T12:00:00Z'), migrationsDir: upTo8, log: () => undefined });
    expect(file).toBe(join(backups, 'pre-migration.0007-0008.20270601120000.dump'));
    const t0 = performance.now();
    const { ran } = await migrate(pool, upTo8);
    const ms = Math.round(performance.now() - t0);
    expect(ran).toEqual(['0008_agents']);
    process.stdout.write(`migration 0008 on the A2 small seed (${before['usage']} usage rows): ${ms} ms\n`);

    for (const t of TABLES) expect((await pool.query(`SELECT count(*)::int AS n FROM ${t}`)).rows[0].n).toBe(before[t]);
    for (const t of AGENT_TABLES) expect((await pool.query(`SELECT count(*)::int AS n FROM ${t}`)).rows[0].n, t).toBe(0);
    const idx = (await pool.query(`SELECT indexname FROM pg_indexes WHERE tablename = ANY($1) ORDER BY indexname`, [AGENT_TABLES])).rows.map((r: { indexname: string }) => r.indexname);
    expect(idx).toEqual(['agent_alias_moves_by_alias', 'agent_alias_moves_pkey', 'agent_aliases_pkey', 'agent_versions_pkey', 'agents_pkey']);
    const trig = (await pool.query(`SELECT tgname FROM pg_trigger WHERE tgrelid = 'agent_versions'::regclass AND NOT tgisinternal`)).rows.map((r: { tgname: string }) => r.tgname);
    expect(trig).toEqual(['agent_versions_no_update']);
  }, 120_000);

  it('the 0.4.0 migration set (0001–0007) refuses the migrated database: DB_NEWER_THAN_CODE naming 0008', async () => {
    const err = await migrate(pool, upTo7).then(() => null, (e: unknown) => e);
    expect(err).toBeInstanceOf(MigrateError);
    expect((err as MigrateError).code).toBe('DB_NEWER_THAN_CODE');
    expect((err as Error).message).toMatch(/0008/);
  });

  it('D20: no CHECK on a content column of agent_versions; the kept CHECKs are on server-made values only', async () => {
    const checks = (await pool.query(`SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conrelid = 'agent_versions'::regclass AND contype = 'c' ORDER BY 1`)).rows.map((r: { def: string }) => r.def);
    expect(checks).toEqual(["CHECK ((config_sha256 ~ '^[0-9a-f]{64}$'::text))", 'CHECK ((version >= 1))']);
    // no FK on created_by_user_id (D3: an ON DELETE SET NULL FK would UPDATE an immutable row)
    const fks = (await pool.query(`SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conrelid = 'agent_versions'::regclass AND contype = 'f'`)).rows.map((r: { def: string }) => r.def);
    expect(fks).toEqual(['FOREIGN KEY (project_id, agent_id) REFERENCES agents(project_id, agent_id) ON DELETE CASCADE']);
  });

  it('an alias to a missing version and deleting a version an alias points at fail 23503; the project delete cascades through all four tables', async () => {
    await seedAgent(pool, project);
    await expect(pool.query(`INSERT INTO agent_aliases (project_id, agent_id, alias, version, etag, updated_by_label) VALUES ($1, 'bot', 'staging', 9, $2, 'Ana')`, [project, ETAG])).rejects.toMatchObject({ code: '23503' });
    await expect(pool.query(`DELETE FROM agent_versions WHERE project_id = $1 AND agent_id = 'bot' AND version = 1`, [project])).rejects.toMatchObject({ code: '23503' });
    await pool.query(`DELETE FROM projects WHERE id = $1`, [project]);
    for (const t of AGENT_TABLES) expect((await pool.query(`SELECT count(*)::int AS n FROM ${t}`)).rows[0].n, t).toBe(0);
  });
});

describeDb('agent_versions is immutable for the Console\'s role (D3, done-when 5)', () => {
  let rdb: RoleDb;
  let pool: Pool;
  beforeAll(async () => {
    rdb = await createRoleDb();
    pool = createPool(rdb.url, { max: 2 });
    await pool.query(`INSERT INTO projects (id, name) VALUES ('pa', 'A')`);
    await seedAgent(pool, 'pa');
  }, 120_000);
  afterAll(async () => { await pool.end(); await rdb.drop(); });

  it('the role owns the tables and is not a superuser', async () => {
    const r = (await pool.query(`SELECT rolsuper, pg_get_userbyid(c.relowner) = current_user AS owns FROM pg_roles, pg_class c WHERE rolname = current_user AND c.relname = 'agent_versions'`)).rows[0];
    expect(r).toEqual({ rolsuper: false, owns: true });
  });

  it('every UPDATE fails P0001 (config, note, version, label); the row is unchanged', async () => {
    for (const set of [`config = '{"model":"x"}'`, `note = 'x'`, `config_bytes = 1`, `created_by_label = 'Mallory'`, `version = 7`]) {
      await expect(pool.query(`UPDATE agent_versions SET ${set} WHERE project_id = 'pa' AND agent_id = 'bot' AND version = 2`), set).rejects.toMatchObject({ code: 'P0001' });
    }
    const row = (await pool.query(`SELECT config, note, created_by_label FROM agent_versions WHERE project_id = 'pa' AND agent_id = 'bot' AND version = 2`)).rows[0];
    expect(row).toEqual({ config: { model: 'm' }, note: null, created_by_label: 'Ana' });
  });

  it('the role cannot skip the trigger with session_replication_role (42501)', async () => {
    const c = await pool.connect();
    try {
      await expect(c.query(`SET session_replication_role = replica`)).rejects.toMatchObject({ code: '42501' });
    } finally { c.release(); }
  });
});
