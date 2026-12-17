/** Per-file test databases (plan E16). `describeDb` skips with a visible name when STEWARD_TEST_PG is not set. */

import { randomBytes } from 'node:crypto';
import { describe, inject } from 'vitest';
import { Client } from 'pg';
import { urlForDatabase } from './pg-decision.ts';

export const hasPg = (): boolean => inject('pgAdminUrl') !== null;

/** a describe block that needs Postgres; without STEWARD_TEST_PG its name says SKIPPED and why */
export function describeDb(name: string, fn: () => void): void {
  const on = hasPg();
  describe.skipIf(!on)(on ? name : `${name} — SKIPPED: STEWARD_TEST_PG is not set`, fn);
}

export interface TestDb { name: string; url: string; drop(): Promise<void> }

async function admin<T>(fn: (c: Client) => Promise<T>): Promise<T> {
  const url = inject('pgAdminUrl');
  if (!url) throw new Error('no STEWARD_TEST_PG');
  const c = new Client({ connectionString: url });
  await c.connect();
  try { return await fn(c); } finally { await c.end(); }
}

/** A new database: a clone of the migrated template (default), or an empty one (`migrated: false`). */
export async function createTestDb(o: { migrated?: boolean } = {}): Promise<TestDb> {
  const name = `steward_test_${inject('pgRunId')}_${randomBytes(5).toString('hex')}`;
  const template = o.migrated === false ? 'template0' : inject('pgTemplate');
  await admin(async (c) => {
    for (let attempt = 0; ; attempt++) {
      try { await c.query(`CREATE DATABASE ${name} TEMPLATE ${template}`); return; } catch (err) {
        // 55006: the template is in use by another clone being made right now (another worker)
        if ((err as { code?: string }).code !== '55006' || attempt >= 50) throw err;
        await new Promise((r) => setTimeout(r, 50 + Math.random() * 100));
      }
    }
  });
  const url = urlForDatabase(inject('pgAdminUrl')!, name);
  return { name, url, drop: () => admin(async (c) => { await c.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`); }) };
}
