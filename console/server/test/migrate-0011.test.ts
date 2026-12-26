/** Migration 0011 serve callers (steward serve plan §7, §12d, §17; stage S4). On a 0010 database with data, as the
 *  Console's role shape: 0011 adds `usage.serve_key_id` and `spans.serve_key_id` (existing rows read NULL: no released
 *  row names a serve caller), the two partial indexes (the per-key spend read's `INCLUDE (cost_usd, budgeted)`, r3 M3),
 *  and a serve key's monthly budget and rate limits on `project_keys` with one CHECK for the server-made shapes (a 0
 *  hard limit is allowed: the owner's S4 decision 4). The 0.8.1 set (0001–0010) then refuses the database with
 *  `DB_NEWER_THAN_CODE`. `migrate --down-to 0010` lists the serve keys whose limits it drops BEFORE the down file runs
 *  (log and the one `migrated_down` audit row), keeps every usage and span row with its cost, leaves
 *  `pg_dump --schema-only` identical to 0010's, and 0011 applies again cleanly. */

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
import { describeDb } from './helpers/pg.ts';
import { createRoleDb, type RoleDb } from './helpers/role.ts';

const REAL = fileURLToPath(new URL('../migrations/', import.meta.url));
const TOOLS = {};

function migrationsDir(n: number): string {
  const d = mkdtempSync(join(process.env['TMPDIR'] ?? tmpdir(), 'steward-migrations-'));
  for (const f of readdirSync(REAL).filter((f) => /^\d{4}_[a-z0-9_]+(\.down)?\.sql$/.test(f) && Number(f.slice(0, 4)) <= n)) writeFileSync(join(d, f), readFileSync(join(REAL, f)));
  return d;
}

async function schemaOf(url: string): Promise<string> {
  const s = await pgTool('pg_dump', ['--schema-only', '--no-owner', '--no-privileges'], url, TOOLS);
  return s.split('\n').filter((l) => !/^\\(un)?restrict /.test(l)).join('\n');
}

const n = async (pool: Pool, sql: string, p: unknown[] = []): Promise<number> => Number((await pool.query(sql, p)).rows[0].n);
const SERVE = 'bbbbbbbbbbbbbbb1';
const SERVE2 = 'bbbbbbbbbbbbbbb2';
const INGEST = 'aaaaaaaaaaaaaaa1';

/** a project with an ingest key, two serve keys, a run span and its usage row */
async function seed(pool: Pool): Promise<void> {
  await pool.query(`INSERT INTO projects (id, name) VALUES ('pa', 'A')`);
  await pool.query(`INSERT INTO project_keys (id, project_id, secret_sha256, label, scope, created_by_label) VALUES
    ($1, 'pa', '\\x01', 'app', 'ingest', 'Ana'), ($2, 'pa', '\\x02', 'web', 'serve', 'Ana'), ($3, 'pa', '\\x03', 'cli', 'serve', 'Ana')`, [INGEST, SERVE, SERVE2]);
  await pool.query(`INSERT INTO spans (project_id, span_id, trace_id, run_id, kind, name, status, started_at, ended_at, attrs)
    VALUES ('pa', 'c000000000000001', $1, 'c000000000000001', 'run', 'support', 'ok', now(), now(), $2)`, ['f'.repeat(32), JSON.stringify({ caller: { keyId: SERVE } })]);
  await pool.query(`INSERT INTO usage (project_id, span_id, trace_id, run_id, model, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, priced, ts)
    VALUES ('pa', 'c000000000000002', $1, 'c000000000000001', 'gpt-x', 10, 0, 0, 5, 0.25, true, now())`, ['f'.repeat(32)]);
}

it('the real set ends at 0011_serve_callers and ships down files for 0009, 0010 and 0011', () => {
  expect(listMigrations(REAL).map((m) => m.name).at(-1)).toBe('0011_serve_callers');
  expect(readdirSync(REAL).filter((f) => f.endsWith('.down.sql')).sort()).toEqual(['0009_evals.down.sql', '0010_reach.down.sql', '0011_serve_callers.down.sql']);
});

it('0011 carries two CHECKs, on server-made shapes only (no CHECK on request text, D16)', () => {
  const sql = readFileSync(join(REAL, '0011_serve_callers.sql'), 'utf8').split('\n').filter((l) => !l.startsWith('--')).join('\n');
  expect(sql.match(/CHECK/g)).toHaveLength(2);
  expect(sql).toContain('ADD CONSTRAINT project_keys_serve_limits CHECK');
  expect(sql).toContain("threshold text NOT NULL CHECK (threshold IN ('soft', 'hard'))");
});

describeDb('migration 0011 on a 0010 database with data, as the Console role', () => {
  let rdb: RoleDb;
  let pool: Pool;
  let upTo10: string;
  let at10: string;
  beforeAll(async () => {
    upTo10 = migrationsDir(10);
    rdb = await createRoleDb({ migrationsDir: upTo10 });
    pool = createPool(rdb.url, { max: 2 });
    await seed(pool);
    at10 = await schemaOf(rdb.url);
  }, 120_000);
  afterAll(async () => { await pool.end(); await rdb.drop(); rmSync(upTo10, { recursive: true, force: true }); });

  describe('up', () => {
    beforeAll(async () => { expect((await migrate(pool)).ran).toEqual(['0011_serve_callers']); }, 60_000);

    it('adds the columns (released rows read NULL) and the two partial indexes; nothing else changes', async () => {
      expect(await n(pool, `SELECT count(*) AS n FROM usage WHERE serve_key_id IS NULL AND cost_usd = 0.25`)).toBe(1);
      expect(await n(pool, `SELECT count(*) AS n FROM spans WHERE serve_key_id IS NULL`)).toBe(1);
      expect(await n(pool, `SELECT count(*) AS n FROM project_keys WHERE budget_soft_usd IS NULL AND budget_hard_usd IS NULL AND runs_per_minute IS NULL AND concurrent_runs IS NULL`)).toBe(3);
      // the per-key alerts (one per key per threshold per month) and the delivery's key
      expect(await n(pool, `SELECT count(*) AS n FROM serve_key_alerts`)).toBe(0);
      expect(await n(pool, `SELECT count(*) AS n FROM webhook_deliveries WHERE serve_key_id IS NOT NULL`)).toBe(0);
      const pk = (await pool.query(`SELECT pg_get_constraintdef(oid) AS d FROM pg_constraint WHERE conname = 'serve_key_alerts_pkey'`)).rows[0].d;
      expect(pk).toBe('PRIMARY KEY (key_id, period, threshold)');
      const idx = Object.fromEntries((await pool.query(`SELECT indexname, indexdef FROM pg_indexes WHERE indexname IN ('usage_serve_key', 'spans_serve_key')`)).rows.map((r: { indexname: string; indexdef: string }) => [r.indexname, r.indexdef]));
      expect(idx).toEqual({
        usage_serve_key: 'CREATE INDEX usage_serve_key ON public.usage USING btree (project_id, serve_key_id, received_at) INCLUDE (cost_usd, budgeted) WHERE (serve_key_id IS NOT NULL)',
        spans_serve_key: "CREATE INDEX spans_serve_key ON public.spans USING btree (project_id, serve_key_id, started_at DESC, span_id) WHERE ((kind = 'run'::text) AND (serve_key_id IS NOT NULL))",
      });
    });

    it('the CHECK takes a serve key\'s limits (a 0 hard limit too) and refuses bad shapes and limits on other scopes', async () => {
      await pool.query(`UPDATE project_keys SET budget_soft_usd = 15, budget_hard_usd = 20, runs_per_minute = 60, concurrent_runs = 4 WHERE id = $1`, [SERVE]);
      await pool.query(`UPDATE project_keys SET budget_soft_usd = 0, budget_hard_usd = 0 WHERE id = $1`, [SERVE2]);
      for (const [id, set] of [
        [SERVE2, 'budget_hard_usd = -1, budget_soft_usd = NULL'],
        [SERVE2, 'budget_soft_usd = 5, budget_hard_usd = 4'],
        [SERVE2, 'runs_per_minute = 0'],
        [SERVE2, 'concurrent_runs = 0'],
        [INGEST, 'budget_hard_usd = 10'],
        [INGEST, 'runs_per_minute = 5'],
      ] as const) {
        await expect(pool.query(`UPDATE project_keys SET ${set} WHERE id = $1`, [id]), `${id} ${set}`).rejects.toMatchObject({ code: '23514', constraint: 'project_keys_serve_limits' });
      }
      await pool.query(`UPDATE project_keys SET budget_soft_usd = NULL, budget_hard_usd = NULL WHERE id = $1`, [SERVE2]);
    });

    it('the 0.8.1 set refuses the database: DB_NEWER_THAN_CODE', async () => {
      const err = await migrate(pool, upTo10).then(() => null, (e: unknown) => e);
      expect(err).toBeInstanceOf(MigrateError);
      expect((err as MigrateError).code).toBe('DB_NEWER_THAN_CODE');
      expect((err as Error).message).toMatch(/0011/);
    });

    describe('down to 0010', () => {
      it('lists the serve keys whose limits it drops, first; keeps every usage and span row with its cost; one audit row', async () => {
        await pool.query(`UPDATE usage SET serve_key_id = $1`, [SERVE]);
        await pool.query(`UPDATE spans SET serve_key_id = $1`, [SERVE]);
        // a key alert and its delivery, beside a project alert's delivery for the same period and threshold
        await pool.query(`INSERT INTO serve_key_alerts (project_id, key_id, period, threshold, limit_usd, spent_usd) VALUES ('pa', $1, date_trunc('month', now())::date, 'soft', 1, 2)`, [SERVE]);
        await pool.query(`INSERT INTO webhook_deliveries (id, project_id, alert_period, threshold, status, body, serve_key_id) VALUES
          ('00000000-0000-4000-8000-000000000001', 'pa', date_trunc('month', now())::date, 'soft', 'delivered', '{"type":"budget.threshold_crossed","data":{"serveKeyId":"x"}}', $1),
          ('00000000-0000-4000-8000-000000000002', 'pa', date_trunc('month', now())::date, 'soft', 'delivered', '{"type":"budget.threshold_crossed","data":{}}', NULL)`, [SERVE]);
        let listed: string[] | null = null;
        const r = await migrateDown({
          databaseUrl: rdb.url, target: 10, backupDir: null, noDump: true, force: true, tools: TOOLS,
          onKeyLimitsList: (ks) => { listed = ks.map((k) => `${k.projectId}/${k.id}`); },
        });
        expect(listed).toEqual([`pa/${SERVE}`]);
        expect(r.reverted).toEqual(['0011_serve_callers']);
        expect(r.droppedKeyLimits).toEqual([{ id: SERVE, projectId: 'pa' }]);
        expect(r.deletedServeKeys).toEqual([]); // 0010 stays: its serve keys stay too
        expect(await n(pool, `SELECT count(*) AS n FROM project_keys WHERE scope = 'serve'`)).toBe(2);
        expect(await n(pool, `SELECT count(*) AS n FROM usage WHERE cost_usd = 0.25`)).toBe(1);
        expect(await n(pool, `SELECT count(*) AS n FROM spans WHERE attrs->'caller'->>'keyId' = $1`, [SERVE])).toBe(1);
        // the key alert's delivery stays in the message log but is no longer an alert's (0.8.1 would show it as the
        // project's soft alert's delivery otherwise); the project's keeps its period and threshold
        expect((await pool.query(`SELECT id, alert_period IS NULL AS np, threshold FROM webhook_deliveries ORDER BY id`)).rows).toEqual([
          { id: '00000000-0000-4000-8000-000000000001', np: true, threshold: null },
          { id: '00000000-0000-4000-8000-000000000002', np: false, threshold: 'soft' },
        ]);
        const audit = (await pool.query(`SELECT detail FROM audit_log WHERE action = 'migrated_down' ORDER BY id DESC LIMIT 1`)).rows[0].detail;
        expect(audit).toEqual({ from: '0011', to: '0010', reverted: ['0011_serve_callers'], dump: null, deletedEvalKeys: [], droppedKeyLimits: [`pa/${SERVE}`], forced: true });
      }, 60_000);

      it('the schema is byte-identical to 0010\'s (pg_dump --schema-only), and 0011 applies again cleanly', async () => {
        expect(await schemaOf(rdb.url)).toBe(at10);
        expect((await migrate(pool)).ran).toEqual(['0011_serve_callers']);
      }, 60_000);

      it('the CLI prints the serve keys whose limits it dropped', async () => {
        await pool.query(`UPDATE project_keys SET runs_per_minute = 30 WHERE id = $1`, [SERVE2]);
        const printed: string[] = [];
        const { migrateDownCommand } = await import('../src/cli.ts');
        const code = await migrateDownCommand('0010', { noDump: true, force: true }, { DATABASE_URL: rdb.url, PATH: process.env['PATH'] ?? '' }, (s) => { printed.push(s); });
        expect(code).toBe(0);
        expect(printed.at(-1)).toMatch(new RegExp(`serve key limits dropped: pa/${SERVE2}\\n$`));
      }, 60_000);
    });
  });
});
