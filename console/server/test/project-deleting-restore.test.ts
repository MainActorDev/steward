/** phase-9 D19 (site 7): `steward-console restore` re-applies the current database's content deletes to the restored
 *  one — but never into a project the restored database holds as being deleted (its rows are about to go; the
 *  re-apply's `EXISTS (… projects …)` gains `deleting_at IS NULL`). */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { restoreCommand } from '../src/cli.ts';
import { createPool } from '../src/db/pool.ts';
import { dumpTo } from '../src/jobs/pg-tools.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

describeDb('restore skips content deletes of a project being deleted', () => {
  let db: TestDb;
  let dir: string;
  beforeAll(async () => { db = await createTestDb(); dir = mkdtempSync(join(tmpdir(), 'steward-b92-restore-')); }, 60_000);
  afterAll(async () => { await db.drop(); rmSync(dir, { recursive: true, force: true }); });

  it('a run and a session delete made after the dump: re-applied for a live project, skipped for a deleting one', async () => {
    const p = createPool(db.url, { max: 1 });
    try {
      await p.query(`INSERT INTO projects (id, name) VALUES ('live', 'L'), ('gone', 'G')`);
      await p.query(`UPDATE projects SET deleting_at = now() WHERE id = 'gone'`);
      await p.query(`INSERT INTO project_purge (project_id) VALUES ('gone')`);
    } finally { await p.end(); }
    const file = join(dir, 'd.dump');
    await dumpTo(file, db.url, {});
    const q = createPool(db.url, { max: 1 });
    try {
      for (const project of ['live', 'gone']) {
        await q.query(`INSERT INTO content_tombstones (project_id, run_id, deleted_at, actor_label, scope) VALUES ($1, '00000000000000a1', now(), 'Ana', 'run')`, [project]);
        await q.query(`INSERT INTO content_session_tombstones (project_id, session_id, deleted_at, actor_label) VALUES ($1, 's1', now(), 'Ana')`, [project]);
      }
    } finally { await q.end(); }
    const out: string[] = [];
    const code = await restoreCommand(file, true, { DATABASE_URL: db.url, PATH: process.env['PATH'] }, (s) => out.push(s));
    expect(code, out.join('')).toBe(0);
    const r = createPool(db.url, { max: 1 });
    try {
      expect((await r.query(`SELECT project_id FROM content_tombstones ORDER BY 1`)).rows).toEqual([{ project_id: 'live' }]);
      expect((await r.query(`SELECT project_id FROM content_session_tombstones ORDER BY 1`)).rows).toEqual([{ project_id: 'live' }]);
    } finally { await r.end(); }
  }, 120_000);
});
