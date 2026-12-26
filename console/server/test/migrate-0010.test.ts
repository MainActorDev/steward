/** Migration 0010 reach (phase-9 plan §7, §17, §3 item 10; r3 + r4 additions). On a 0009 database with data, as
 *  the Console's role shape (a non-superuser that owns the tables): 0010 adds `model_prices`, `otlp_daily` (with the r4
 *  cap counters), `project_purge`, `projects.deleting_at`, `usage.budgeted` (existing rows read `true`: released spend
 *  stays budgeted) and widens the key-scope CHECK to `serve`; the 0.6.0 set (0001–0009) then refuses the database
 *  with `DB_NEWER_THAN_CODE` (L4). `migrate --down-to 0009` lists the `serve` keys and every queued purge with its
 *  row counts BEFORE the down file runs (r4 R4), deletes those projects, keeps OTLP spans/usage of other projects,
 *  leaves `pg_dump --schema-only` identical to 0009's, and only 0009's down reports `evals` keys (a down to 0009 used to
 *  report every evals key as deleted: a bug the plan's file list missed). Up again is clean (p12, r3-q9). */

import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Pool } from 'pg';
import { createPool } from '../src/db/pool.ts';
import { listMigrations, migrate, MigrateError } from '../src/db/migrate.ts';
import { migrateDown } from '../src/db/migrate-down.ts';
import { pgTool } from '../src/jobs/pg-tools.ts';
import { runCli } from '../src/cli.ts';
import { describeDb } from './helpers/pg.ts';
import { createRoleDb, type RoleDb } from './helpers/role.ts';

const REAL = fileURLToPath(new URL('../migrations/', import.meta.url));
const TOOLS = {};

function migrationsDir(n: number): string {
  const d = mkdtempSync(join(tmpdir(), 'steward-migrations-'));
  for (const f of readdirSync(REAL).filter((f) => /^\d{4}_[a-z0-9_]+(\.down)?\.sql$/.test(f) && Number(f.slice(0, 4)) <= n)) writeFileSync(join(d, f), readFileSync(join(REAL, f)));
  return d;
}

async function schemaOf(url: string): Promise<string> {
  const s = await pgTool('pg_dump', ['--schema-only', '--no-owner', '--no-privileges'], url, TOOLS);
  return s.split('\n').filter((l) => !/^\\(un)?restrict /.test(l)).join('\n');
}

const n = async (pool: Pool, sql: string, p: unknown[] = []): Promise<number> => Number((await pool.query(sql, p)).rows[0].n);

/** two projects with spans, usage and content; pq will be queued for purge */
async function seed(pool: Pool): Promise<void> {
  await pool.query(`INSERT INTO projects (id, name) VALUES ('pa', 'A'), ('pq', 'Q')`);
  await pool.query(`INSERT INTO project_keys (id, project_id, secret_sha256, label, scope, created_by_label) VALUES
    ('aaaaaaaaaaaaaaa1', 'pa', '\\x01', 'app', 'ingest', 'Ana'), ('aaaaaaaaaaaaaaa2', 'pa', '\\x02', 'ci', 'evals', 'Ana')`);
  for (const p of ['pa', 'pq']) {
    for (let i = 0; i < 3; i++) {
      const span = `${p === 'pa' ? 'a' : 'b'}${String(i).padStart(15, '0')}`;
      await pool.query(`INSERT INTO spans (project_id, span_id, trace_id, run_id, kind, name, status, started_at, ended_at, attrs)
        VALUES ($1, $2, $3, $2, 'span', 'GET /x', 'ok', now(), now(), '{"source":"otlp"}')`, [p, span, 'f'.repeat(32)]);
      await pool.query(`INSERT INTO usage (project_id, span_id, trace_id, run_id, model, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, priced, ts)
        VALUES ($1, $2, $3, $2, 'gpt-x', 10, 0, 0, 5, 0.001, true, now())`, [p, span, 'f'.repeat(32)]);
    }
    await pool.query(`INSERT INTO content (project_id, span_id, kind, seq, trace_id, run_id, text, bytes, stored_bytes, truncated, redactions_sdk, redactions_console, ts)
      VALUES ($1, $2, 'input', 0, $3, $2, 'hi', 2, 2, false, 0, 0, now())`, [p, `${p === 'pa' ? 'a' : 'b'}${'0'.repeat(15)}`, 'f'.repeat(32)]);
  }
}

it('the real set holds 0010_reach with its down file (0011 has its own test)', () => {
  expect(listMigrations(REAL).map((m) => m.name)).toContain('0010_reach');
  expect(readdirSync(REAL)).toContain('0010_reach.down.sql');
});

it('0010 carries no CHECK on request text (D16): only server-made lists (the key scope; 9.4: how a price was written)', () => {
  const sql = readFileSync(join(REAL, '0010_reach.sql'), 'utf8').split('\n').filter((l) => !l.startsWith('--')).join('\n');
  expect(sql.match(/CHECK/g)).toHaveLength(2);
  expect(sql).toContain(`CHECK (scope IN ('ingest', 'evals', 'serve'))`);
  expect(sql).toContain(`CHECK (updated_via IN ('manual', 'import'))`);
});

describeDb('migration 0010 on a 0009 database with data, as the Console role', () => {
  let rdb: RoleDb;
  let pool: Pool;
  let upTo9: string;
  let upTo10: string;
  let at9: string;
  beforeAll(async () => {
    upTo9 = migrationsDir(9);
    upTo10 = migrationsDir(10); // 0010 alone on top of 0009: the real set goes on to 0011
    rdb = await createRoleDb({ migrationsDir: upTo9 });
    pool = createPool(rdb.url, { max: 2 });
    await seed(pool);
    at9 = await schemaOf(rdb.url);
  }, 120_000);
  afterAll(async () => { await pool.end(); await rdb.drop(); rmSync(upTo9, { recursive: true, force: true }); rmSync(upTo10, { recursive: true, force: true }); });

  describe('up', () => {
    beforeAll(async () => { expect((await migrate(pool, upTo10)).ran).toEqual(['0010_reach']); }, 60_000);

    it('adds the tables and columns; existing usage stays budgeted; nothing else changes', async () => {
      for (const t of ['model_prices', 'otlp_daily', 'project_purge']) expect(await n(pool, `SELECT count(*) AS n FROM ${t}`)).toBe(0);
      expect(await n(pool, `SELECT count(*) AS n FROM usage WHERE budgeted`)).toBe(6);
      expect(await n(pool, `SELECT count(*) AS n FROM projects WHERE deleting_at IS NULL`)).toBe(2);
      expect(await n(pool, `SELECT count(*) AS n FROM spans`)).toBe(6);
      const cols = (await pool.query(`SELECT column_name FROM information_schema.columns WHERE table_name = 'otlp_daily' ORDER BY ordinal_position`)).rows.map((r: { column_name: string }) => r.column_name);
      expect(cols).toEqual(['project_id', 'day', 'spans', 'rejected_invalid', 'rejected_mismatch', 'rejected_project_cap', 'rejected_install_cap', 'content_dropped', 'cost_fallbacks', 'attrs_too_deep', 'steward_scope', 'sanitized']);
      // stage 9.3: the spend read's covering index carries budgeted (budget-spend-plan.test.ts); the down file restores 0006's
      expect((await pool.query(`SELECT indexdef FROM pg_indexes WHERE indexname = 'usage_received_cost'`)).rows[0].indexdef)
        .toBe('CREATE INDEX usage_received_cost ON public.usage USING btree (project_id, received_at) INCLUDE (cost_usd, priced, budgeted)');
    });

    it('the scope CHECK takes serve and still refuses anything else', async () => {
      await pool.query(`INSERT INTO project_keys (id, project_id, secret_sha256, label, scope, created_by_label) VALUES ('aaaaaaaaaaaaaaa3', 'pa', '\\x03', 'serve', 'serve', 'Ana')`);
      await expect(pool.query(`INSERT INTO project_keys (id, project_id, secret_sha256, label, scope, created_by_label) VALUES ('aaaaaaaaaaaaaaa4', 'pa', '\\x04', 'x', 'otlp', 'Ana')`)).rejects.toMatchObject({ code: '23514' });
    });

    it('a model price row takes any numeric (validated in the route) and NULL cache prices', async () => {
      await pool.query(`INSERT INTO model_prices (model, input_per_mtok, output_per_mtok, updated_by_label) VALUES ('gpt-x', 2.5, 10, 'Ana')`);
      expect((await pool.query(`SELECT cache_read_per_mtok FROM model_prices`)).rows[0].cache_read_per_mtok).toBeNull();
    });

    it('9.4: updated_via defaults to manual, takes import and refuses anything else', async () => {
      expect((await pool.query(`SELECT updated_via FROM model_prices WHERE model = 'gpt-x'`)).rows[0].updated_via).toBe('manual');
      await pool.query(`INSERT INTO model_prices (model, input_per_mtok, output_per_mtok, updated_by_label, updated_via) VALUES ('gpt-y', 1, 1, 'Ana', 'import')`);
      await expect(pool.query(`INSERT INTO model_prices (model, input_per_mtok, output_per_mtok, updated_by_label, updated_via) VALUES ('gpt-z', 1, 1, 'Ana', 'api')`)).rejects.toMatchObject({ code: '23514' });
    });

    it('the 0.6.0 set refuses the database: DB_NEWER_THAN_CODE (L4)', async () => {
      const err = await migrate(pool, upTo9).then(() => null, (e: unknown) => e);
      expect(err).toBeInstanceOf(MigrateError);
      expect((err as MigrateError).code).toBe('DB_NEWER_THAN_CODE');
      expect((err as Error).message).toMatch(/0010/);
    });

    describe('down to 0009 with a queued purge', () => {
      let out = '';
      beforeAll(async () => {
        await pool.query(`UPDATE projects SET deleting_at = now() WHERE id = 'pq'`);
        await pool.query(`INSERT INTO project_purge (project_id) VALUES ('pq')`);
      });

      it('lists serve keys and the queued project with its row counts first; deletes it; keeps the other project\'s OTLP rows; evals keys untouched and not reported', async () => {
        // force: the test's own pool is a `steward-console` session; --no-dump keeps the test fast
        const lines: string[] = [];
        let listedBeforeDelete: number | null = null;
        const r = await migrateDown({
          databaseUrl: rdb.url, target: 9, backupDir: null, noDump: true, force: true, tools: TOOLS,
          onPurgeList: (ps) => { lines.push(...ps.map((p) => `${p.projectId}:${p.rows}`)); },
          beforeCommit: async (c) => { listedBeforeDelete = Number((await c.query(`SELECT count(*) AS n FROM projects WHERE id = 'pq'`)).rows[0].n); },
        });
        expect(lines).toEqual(['pq:7']); // 3 spans + 3 usage + 1 content
        expect(listedBeforeDelete).toBe(0); // gone by the end of the down file, inside the same transaction
        expect(r.reverted).toEqual(['0010_reach']);
        expect(r.deletedServeKeys).toEqual([{ id: 'aaaaaaaaaaaaaaa3', projectId: 'pa' }]);
        expect(r.purgedProjects).toEqual([{ projectId: 'pq', rows: 7 }]);
        expect(r.deletedEvalKeys).toEqual([]); // 0009 stays: its evals keys are not deleted and must not be reported
        expect(await n(pool, `SELECT count(*) AS n FROM project_keys WHERE scope = 'evals'`)).toBe(1);
        expect(await n(pool, `SELECT count(*) AS n FROM project_keys WHERE scope = 'serve'`)).toBe(0);
        expect(await n(pool, `SELECT count(*) AS n FROM spans WHERE project_id = 'pa'`)).toBe(3);
        expect(await n(pool, `SELECT count(*) AS n FROM usage WHERE project_id = 'pa'`)).toBe(3);
        expect(await n(pool, `SELECT count(*) AS n FROM content WHERE project_id = 'pa'`)).toBe(1);
        expect(await n(pool, `SELECT count(*) AS n FROM spans WHERE project_id = 'pq'`)).toBe(0);
        const audit = (await pool.query(`SELECT detail FROM audit_log WHERE action = 'migrated_down' ORDER BY id DESC LIMIT 1`)).rows[0].detail;
        expect(audit).toEqual({ from: '0010', to: '0009', reverted: ['0010_reach'], dump: null, deletedEvalKeys: [], deletedServeKeys: ['pa/aaaaaaaaaaaaaaa3'], purgedProjects: [{ project: 'pq', rows: 7 }], forced: true });
        out = lines.join();
      }, 60_000);

      it('the schema is byte-identical to 0009\'s (pg_dump --schema-only), and 0010 applies again cleanly', async () => {
        expect(out).toBe('pq:7');
        // pq was deleted, pa's rows are unchanged; the schema dump ignores rows
        expect(await schemaOf(rdb.url)).toBe(at9);
        expect((await migrate(pool, upTo10)).ran).toEqual(['0010_reach']);
      }, 60_000);

      it('the CLI prints each queued project before deleting it, and the serve keys it deleted', async () => {
        await pool.query(`INSERT INTO projects (id, name, deleting_at) VALUES ('pz', 'Z', now())`);
        await pool.query(`INSERT INTO project_purge (project_id) VALUES ('pz')`);
        const printed: string[] = [];
        const { migrateDownCommand } = await import('../src/cli.ts');
        const code = await migrateDownCommand('0009', { noDump: true, force: true }, { DATABASE_URL: rdb.url, PATH: process.env['PATH'] ?? '' }, (s) => { printed.push(s); });
        expect(code).toBe(0);
        expect(printed[0]).toBe('migrate: project pz is queued for deletion; deleting it now (0 spans + usage + content rows)\n');
        expect(printed.at(-1)).toMatch(/keys of scope evals deleted: none; keys of scope serve deleted: none; queued project deletions finished: pz\n$/);
        expect(await runCli(['migrate', '--down-to', '0009', '--no-dump', '--force'], { DATABASE_URL: rdb.url })).toBe(1); // at 0009 already: BAD_TARGET
      }, 60_000);
    });
  });
});
