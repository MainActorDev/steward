/** Runs once per test run: decides about Postgres (pg-decision.ts) and, when there is one, builds a template database
 *  migrated with the real migrations, which every test file clones (`CREATE DATABASE … TEMPLATE …`). */

import { randomBytes } from 'node:crypto';
import { Client } from 'pg';
import type { TestProject } from 'vitest/node';
import { pgDecision, urlForDatabase } from './pg-decision.ts';
import { createPool } from '../../src/db/pool.ts';
import { migrate } from '../../src/db/migrate.ts';

declare module 'vitest' {
  export interface ProvidedContext {
    pgAdminUrl: string | null;
    pgTemplate: string | null;
    /** every database this run creates starts with steward_test_<runId>_ (lower case and digits only) */
    pgRunId: string;
  }
}

export default async function setup(project: TestProject): Promise<(() => Promise<void>) | void> {
  const runId = randomBytes(4).toString('hex');
  project.provide('pgRunId', runId);
  const d = pgDecision(process.env);
  if (d.kind === 'fail') throw new Error(d.reason);
  if (d.kind === 'skip') {
    project.provide('pgAdminUrl', null);
    project.provide('pgTemplate', null);
    return;
  }
  const template = `steward_test_${runId}_tpl`;
  const admin = new Client({ connectionString: d.url });
  await admin.connect();
  try {
    await admin.query(`CREATE DATABASE ${template}`);
  } finally {
    await admin.end();
  }
  const pool = createPool(urlForDatabase(d.url, template), { max: 2 });
  try { await migrate(pool); } finally { await pool.end(); }
  project.provide('pgAdminUrl', d.url);
  project.provide('pgTemplate', template);
  return async () => {
    const c = new Client({ connectionString: d.url });
    await c.connect();
    try {
      const left = await c.query<{ datname: string }>(`SELECT datname FROM pg_database WHERE datname LIKE $1`, [`steward\\_test\\_${runId}\\_%`]);
      for (const r of left.rows) await c.query(`DROP DATABASE IF EXISTS ${r.datname} WITH (FORCE)`);
      // roles of test/helpers/role.ts (and any database they still own, e.g. a restore-check scratch database)
      const roles = await c.query<{ rolname: string }>(`SELECT rolname FROM pg_roles WHERE rolname LIKE $1`, [`steward\\_test\\_${runId}\\_r%`]);
      for (const { rolname } of roles.rows) {
        const owned = await c.query<{ datname: string }>(`SELECT d.datname FROM pg_database d JOIN pg_roles r ON r.oid = d.datdba WHERE r.rolname = $1`, [rolname]);
        for (const o of owned.rows) await c.query(`DROP DATABASE IF EXISTS "${o.datname}" WITH (FORCE)`);
        await c.query(`DROP ROLE IF EXISTS ${rolname}`);
      }
    } finally {
      await c.end();
    }
  };
}
