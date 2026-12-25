/** A database owned by a fresh non-superuser role with only LOGIN and CREATEDB (E35), migrated as that role: what the
 *  Compose init script creates. Its password holds `@ & : / # ?` and a quote, percent-encoded in the URL (E25, E40).
 *  The backup, restore-check and A5 tests run as this role, in CI too (plan §5.11 done-when 6). Needs a
 *  STEWARD_TEST_PG role that may create roles (the CI action's user is a superuser). */

import { randomBytes } from 'node:crypto';
import { inject } from 'vitest';
import { Client } from 'pg';
import { createPool } from '../../src/db/pool.ts';
import { migrate } from '../../src/db/migrate.ts';
import { urlForDatabase } from './pg-decision.ts';

export const HOSTILE_PASSWORD = "p@ss&w:rd/x#y?z'q";

export interface RoleDb { role: string; database: string; url: string; drop(): Promise<void> }

async function admin<T>(fn: (c: Client) => Promise<T>): Promise<T> {
  const c = new Client({ connectionString: inject('pgAdminUrl')! });
  await c.connect();
  try { return await fn(c); } finally { await c.end(); }
}

export async function createRoleDb(o: { password?: string; migrationsDir?: string } = {}): Promise<RoleDb> {
  const id = `steward_test_${inject('pgRunId')}_r${randomBytes(4).toString('hex')}`;
  const password = o.password ?? HOSTILE_PASSWORD;
  await admin(async (c) => {
    await c.query(`CREATE ROLE ${id} LOGIN CREATEDB NOSUPERUSER PASSWORD '${password.replace(/'/g, "''")}'`);
    await c.query(`CREATE DATABASE ${id} OWNER ${id}`);
  });
  const u = new URL(urlForDatabase(inject('pgAdminUrl')!, id));
  u.username = id;
  u.password = encodeURIComponent(password);
  const url = u.toString();
  const pool = createPool(url, { max: 2 });
  try { await migrate(pool, o.migrationsDir); } finally { await pool.end(); }
  return {
    role: id, database: id, url,
    drop: () => admin(async (c) => {
      const owned = await c.query<{ datname: string }>(`SELECT d.datname FROM pg_database d JOIN pg_roles r ON r.oid = d.datdba WHERE r.rolname = $1`, [id]);
      for (const { datname } of owned.rows) await c.query(`DROP DATABASE IF EXISTS "${datname}" WITH (FORCE)`);
      await c.query(`DROP ROLE IF EXISTS ${id}`);
    }),
  };
}
