/** `steward-console restore` keeps content deletes (phase-4 plan §12.2 done-when 12a, D14, D19, K24, review N5):
 *  dump D1; delete a run's content and a session's content; store a new run of that session (started after the
 *  delete); dump D2. Restoring D1 → the deleted content is absent and the tombstones are present (re-applied from the
 *  live database). Restoring D2 → the new run's content is still there (only the session's runs that started at or
 *  before the delete are deleted again). Into an empty database (a disk loss: nothing readable to re-apply) the
 *  restore says the deletes were NOT re-applied. A dump older than migration 0005 restores without touching content. */

import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { restoreCommand } from '../src/cli.ts';
import { createPool } from '../src/db/pool.ts';
import { migrate } from '../src/db/migrate.ts';
import { dumpTo } from '../src/jobs/pg-tools.ts';
import { urlForDatabase } from './helpers/pg-decision.ts';
import { call, makeApp, type TestApp } from './helpers/app.ts';
import { noLimit, seedKey } from './helpers/ingest.ts';
import { id16, item, post, runStart, setContent, type Env } from './helpers/content.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

describeDb('restore re-applies content deletes', () => {
  let db: TestDb;
  let t: TestApp;
  let dir: string;
  beforeAll(async () => {
    db = await createTestDb();
    t = await makeApp(db, { logins: false }, { ingestBucket: noLimit() });
    dir = mkdtempSync(join(tmpdir(), 'steward-restore-'));
  });
  afterAll(async () => { await t.close().catch(() => undefined); await db.drop(); rmSync(dir, { recursive: true, force: true }); });

  const texts = async (url: string): Promise<string[]> => {
    const p = createPool(url, { max: 1 });
    try { return (await p.query(`SELECT text FROM content ORDER BY text`)).rows.map((r) => r.text); } finally { await p.end(); }
  };
  const restore = async (file: string, url: string): Promise<{ code: number; out: string }> => {
    const out: string[] = [];
    const code = await restoreCommand(file, true, { DATABASE_URL: url, PATH: process.env['PATH'] }, (s) => out.push(s));
    return { code, out: out.join('') };
  };

  it('D1 (before the deletes) and D2 (after them, with a new run of the session)', async () => {
    const { key } = await seedKey(t.pool, 'r');
    await setContent(t.pool, 'r', true);
    const past = Date.now() - 60_000;
    const e: Env = { projectId: 'r', ts: past };
    const s: Env = { projectId: 'r', ts: past, sessionId: 'sess' };
    await post(t.app, key, [runStart(e, id16(1)), runStart(s, id16(2)), runStart(e, id16(3))], [
      item(e, id16(11), id16(1), { text: 'run X (deleted by run)' }), item(s, id16(12), id16(2), { text: 'old run of the session' }),
      item(e, id16(13), id16(3), { text: 'untouched run' }),
    ]);
    const d1 = join(dir, 'd1.dump');
    await dumpTo(d1, db.url, {});
    expect((await call(t.app, 'DELETE', `/api/projects/r/runs/${id16(1)}/content`, { body: { confirm: id16(1) } })).statusCode).toBe(200);
    expect((await call(t.app, 'DELETE', '/api/projects/r/sessions/sess/content', { body: { confirm: 'sess' } })).statusCode).toBe(200);
    const later = Date.now() + 2_000;
    const fresh = await post(t.app, key, [runStart({ ...s, ts: later }, id16(4))], [item({ ...s, ts: later }, id16(14), id16(4), { text: 'new run of the session' })]);
    expect(fresh.json().contentRejected).toEqual([]);
    const d2 = join(dir, 'd2.dump');
    await dumpTo(d2, db.url, {});
    await t.close(); // the console service is stopped for a restore

    const r1 = await restore(d1, db.url);
    expect(r1.code, r1.out).toBe(0);
    expect(r1.out).toMatch(/content: re-applied 2 run and 1 session content deletes from the current database \(2 items removed\)/);
    expect(await texts(db.url)).toEqual(['untouched run']);
    const p = createPool(db.url, { max: 1 });
    try {
      expect((await p.query(`SELECT run_id FROM content_tombstones ORDER BY run_id`)).rows.map((x) => x.run_id)).toEqual([id16(1), id16(2)]);
      expect((await p.query(`SELECT session_id FROM content_session_tombstones`)).rows).toEqual([{ session_id: 'sess' }]);
    } finally { await p.end(); }

    const r2 = await restore(d2, db.url);
    expect(r2.code, r2.out).toBe(0);
    expect(await texts(db.url)).toEqual(['new run of the session', 'untouched run']);

    // a disk loss: the restore goes into an empty database; nothing to read, so nothing re-applied — and it says so
    const empty = `${db.name}_empty`;
    const admin = createPool(db.url, { max: 1 });
    try { await admin.query(`CREATE DATABASE ${empty}`); } finally { await admin.end(); }
    const r3 = await restore(d1, urlForDatabase(db.url, empty));
    expect(r3.code, r3.out).toBe(0);
    expect(r3.out).toMatch(/content deletes made after this dump were NOT re-applied/);
    expect(await texts(urlForDatabase(db.url, empty))).toEqual(['old run of the session', 'run X (deleted by run)', 'untouched run']);
    const drop = createPool(db.url, { max: 1 });
    try { await drop.query(`DROP DATABASE ${empty} WITH (FORCE)`); } finally { await drop.end(); }
  }, 120_000);

  it('a pre-0005 dump restores without touching content', async () => {
    const old = await createTestDb({ migrated: false });
    const migs = mkdtempSync(join(tmpdir(), 'steward-migrations-'));
    const target = await createTestDb({ migrated: false });
    try {
      const real = fileURLToPath(new URL('../migrations/', import.meta.url));
      for (const f of readdirSync(real).filter((f) => /^000[1-4]_.*\.sql$/.test(f))) writeFileSync(join(migs, f), readFileSync(join(real, f)));
      const p = createPool(old.url, { max: 1 });
      try { await migrate(p, migs); await p.query(`INSERT INTO projects (id, name) VALUES ('old', 'Old')`); } finally { await p.end(); }
      const f = join(dir, 'pre0005.dump');
      await dumpTo(f, old.url, {});
      const r = await restore(f, target.url);
      expect(r.code, r.out).toBe(0);
      expect(r.out).toMatch(/the dump predates run content \(migration 0005\)/);
      const q = createPool(target.url, { max: 1 });
      try { expect((await q.query(`SELECT to_regclass('content')::text AS t, (SELECT count(*)::int FROM projects) AS n`)).rows[0]).toEqual({ t: null, n: 1 }); } finally { await q.end(); }
    } finally { await old.drop(); await target.drop(); rmSync(migs, { recursive: true, force: true }); }
  }, 60_000);
});
