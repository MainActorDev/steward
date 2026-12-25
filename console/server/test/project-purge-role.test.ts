/** The purge's fallback VACUUM under the roles the Console really runs as (stage 9.2, owner review). Deployed (Compose
 *  init script, docs "External PostgreSQL"), the Console's role `steward_console` is LOGIN CREATEDB NOSUPERUSER, owns
 *  the database and migrates it at boot, so it owns every table: its VACUUM vacuums. A role that owns neither the
 *  tables nor the database (e.g. tables restored by another role into a database someone else owns) gets only a
 *  WARNING from VACUUM and the table is skipped: the purge must then say so (`EPURGE_VACUUM_DENIED`), never wait
 *  silently. */

import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { inject } from 'vitest';
import { Client } from 'pg';
import type { Pool } from 'pg';
import { createPool } from '../src/db/pool.ts';
import { createProjectPurger } from '../src/jobs/project-purge.ts';
import { describeDb } from './helpers/pg.ts';
import { createRoleDb, type RoleDb } from './helpers/role.ts';

async function admin<T>(url: string, fn: (c: Client) => Promise<T>): Promise<T> {
  const c = new Client({ connectionString: url });
  await c.connect();
  try { return await fn(c); } finally { await c.end(); }
}

describeDb('project purge: the fallback VACUUM under the deployed role and a non-owner role', () => {
  let db: RoleDb;
  let pool: Pool;
  beforeAll(async () => { db = await createRoleDb(); pool = createPool(db.url, { max: 3 }); }, 60_000);
  afterAll(async () => { await pool.end(); await db.drop(); });

  async function queue(p: Pool, id: string): Promise<void> {
    await p.query(`INSERT INTO projects (id, name, deleting_at) VALUES ($1, $1, now())`, [id]);
    await p.query(`INSERT INTO spans (project_id, span_id, trace_id, run_id, kind, name, status, started_at, ended_at)
      SELECT $1, lpad(to_hex(g), 16, '0'), lpad(to_hex(g), 32, '0'), lpad(to_hex(g), 16, '0'), 'span', 'op', 'ok', now(), now() FROM generate_series(1, 500) g`, [id]);
    await p.query(`INSERT INTO project_purge (project_id) VALUES ($1)`, [id]);
  }
  const vacuumed = async () => (await pool.query(`SELECT relname, greatest(last_vacuum, last_autovacuum) AS v FROM pg_stat_user_tables WHERE relname IN ('spans', 'usage', 'content') ORDER BY 1`)).rows as { relname: string; v: Date | null }[];

  it('as deployed (the role owns the database and, having migrated it, every table): the fallback VACUUM vacuums all three tables and the id is freed', async () => {
    const owners = (await pool.query(`SELECT DISTINCT tableowner FROM pg_tables WHERE tablename IN ('spans', 'usage', 'content')`)).rows;
    expect(owners).toEqual([{ tableowner: db.role }]);
    expect((await pool.query(`SELECT rolsuper, rolcreatedb FROM pg_roles WHERE rolname = current_user`)).rows).toEqual([{ rolsuper: false, rolcreatedb: true }]);
    await queue(pool, 'own');
    const t0 = new Date();
    const purger = createProjectPurger({ pool, blocks: 16, pauseMs: 0, noWaitRows: 0, vacuumWaitMs: 0 });
    expect(await purger.drain()).toMatchObject({ projects: 0 }); // the clean sweep, then the purge's own VACUUM
    for (const r of await vacuumed()) expect(r.v!.getTime(), r.relname).toBeGreaterThanOrEqual(t0.getTime());
    expect((await pool.query(`SELECT last_error FROM project_purge`)).rows).toEqual([{ last_error: null }]);
    expect(await purger.drain()).toMatchObject({ projects: 1 });
  }, 60_000);

  it('a role that owns neither the tables nor the database: VACUUM skips them, and the purge stores EPURGE_VACUUM_DENIED instead of waiting silently', async () => {
    const other = `${db.role}_x`;
    const pw = randomBytes(8).toString('hex');
    const adminUrl = inject('pgAdminUrl')!;
    const u = new URL(adminUrl); u.pathname = `/${db.database}`;
    await admin(adminUrl, (c) => c.query(`CREATE ROLE ${other} LOGIN NOSUPERUSER PASSWORD '${pw}'`));
    try {
      await admin(u.toString(), async (c) => {
        await c.query(`GRANT USAGE ON SCHEMA public TO ${other}`);
        await c.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${other}`);
        await c.query(`GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO ${other}`);
      });
      const ou = new URL(u.toString()); ou.username = other; ou.password = pw;
      const op = createPool(ou.toString(), { max: 3 });
      try {
        await queue(op, 'notown');
        const before = await vacuumed();
        const purger = createProjectPurger({ pool: op, blocks: 16, pauseMs: 0, noWaitRows: 0, vacuumWaitMs: 0 });
        expect(await purger.drain()).toMatchObject({ projects: 0 });
        expect(await vacuumed()).toEqual(before); // nothing was vacuumed
        expect((await op.query(`SELECT last_error, vacuum_wait_since IS NOT NULL AS waiting FROM project_purge WHERE project_id = 'notown'`)).rows)
          .toEqual([{ last_error: 'EPURGE_VACUUM_DENIED', waiting: true }]);
        expect(await purger.drain()).toMatchObject({ projects: 0 }); // the id stays reserved
        // the operator runs VACUUM as the owner: the next run frees the id
        await pool.query('VACUUM spans, usage, content');
        expect(await purger.drain()).toMatchObject({ projects: 1 });
      } finally { await op.end(); }
    } finally {
      await admin(u.toString(), (c) => c.query(`DROP OWNED BY ${other}`));
      await admin(adminUrl, (c) => c.query(`DROP ROLE IF EXISTS ${other}`));
    }
  }, 60_000);
});
