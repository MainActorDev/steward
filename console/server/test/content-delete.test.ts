/** Content deletes (phase-4 plan §12.2 done-when 6, K18, D9, owner Q1): a run delete removes its subtree's content only
 *  (a sibling run in the same trace keeps its content); a session delete; the project-wide delete; previews equal the
 *  deleted counts; `confirm` mismatch → 400; a member → 403; audit rows; CSRF (no Sec-Fetch-Site and no Origin → 403). */

import { afterAll, beforeAll, expect, it } from 'vitest';
import { call, login, makeApp, seedUser, type TestApp } from './helpers/app.ts';
import { noLimit, seedKey } from './helpers/ingest.ts';
import { id16, item, post, runStart, setContent, toolStart, type Env } from './helpers/content.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';
import { ContentDeleteCounts, ContentPreview } from '../src/read/schemas.ts';

describeDb('content deletes', () => {
  let db: TestDb;
  let t: TestApp;
  let admin: string;
  let member: string;
  beforeAll(async () => {
    db = await createTestDb();
    t = await makeApp(db, {}, { ingestBucket: noLimit() });
    await seedUser(t.pool, { email: 'admin@example.com', role: 'admin' });
    await seedUser(t.pool, { email: 'member@example.com', role: 'member' });
    admin = await login(t.app, 'admin@example.com');
    member = await login(t.app, 'member@example.com');
  });
  afterAll(async () => { await t.close(); await db.drop(); });

  /** root R (session s1) → tool T → child C; sibling S in the same trace and session; X in another session */
  const R = id16(1); const T = id16(2); const C = id16(3); const S = id16(4); const X = id16(5);
  const seed = async (p: string): Promise<void> => {
    const { key } = await seedKey(t.pool, p);
    await setContent(t.pool, p, true);
    const e: Env = { projectId: p, sessionId: 's1', ts: Date.now() - 60_000 };
    await post(t.app, key, [runStart(e, R), toolStart(e, T, R), runStart(e, C, T), runStart(e, S), runStart({ ...e, sessionId: 's2' }, X)], [
      item(e, id16(11), R, { text: 'root 1' }), item(e, id16(12), R, { text: 'root 2!' }),
      item(e, id16(13), C, { text: 'child' }), item(e, id16(14), S, { text: 'sibling' }),
      item({ ...e, sessionId: 's2' }, id16(15), X, { text: 'other session' }),
    ]);
  };
  const texts = async (p: string) => (await t.pool.query(`SELECT text FROM content WHERE project_id = $1 ORDER BY text`, [p])).rows.map((r) => r.text);

  it('run delete: the subtree only; preview = deleted counts; audited; tombstones for each run of the subtree', async () => {
    await seed('d1');
    const pv = await call(t.app, 'GET', `/api/projects/d1/runs/${R}/content/delete-preview`, { cookie: member });
    expect(pv.statusCode).toBe(200);
    expect(ContentPreview.parse(pv.json())).toEqual({ items: 3, bytes: 6 + 7 + 5, runs: 2, redactions: 0, deleted: null, backupKeepDays: 14 });
    const r = await call(t.app, 'DELETE', `/api/projects/d1/runs/${R}/content`, { cookie: admin, body: { confirm: R } });
    expect(r.statusCode, r.body).toBe(200);
    expect(ContentDeleteCounts.parse(r.json())).toEqual({ items: 3, bytes: 18, runs: 2 });
    // 4.3: after the delete the preview names it (the run peek's "Deleted by …"), for the root and a sub-run
    const after = ContentPreview.parse((await call(t.app, 'GET', `/api/projects/d1/runs/${R}/content/delete-preview`, { cookie: member })).json());
    expect(after).toMatchObject({ items: 0, runs: 2, deleted: { by: 'admin <admin@example.com>', scope: 'run' } });
    expect(ContentPreview.parse((await call(t.app, 'GET', `/api/projects/d1/runs/${C}/content/delete-preview`, { cookie: member })).json()).deleted).toMatchObject({ scope: 'run' });
    expect(ContentPreview.parse((await call(t.app, 'GET', `/api/projects/d1/runs/${S}/content/delete-preview`, { cookie: member })).json()).deleted).toBeNull();
    expect(await texts('d1')).toEqual(['other session', 'sibling']);
    expect((await t.pool.query(`SELECT run_id, scope FROM content_tombstones WHERE project_id = 'd1' ORDER BY run_id`)).rows).toEqual([{ run_id: R, scope: 'run' }, { run_id: C, scope: 'run' }]);
    const a = (await t.pool.query(`SELECT actor_label, target_type, target_id, detail FROM audit_log WHERE action = 'content_deleted'`)).rows;
    expect(a).toEqual([{ actor_label: 'admin <admin@example.com>', target_type: 'run', target_id: R, detail: { projectId: 'd1', runIds: [R, C], items: 3, bytes: 18 } }]);
  });

  it('session delete: the session\'s runs; preview = deleted counts; a session tombstone', async () => {
    await seed('d2');
    const pv = await call(t.app, 'GET', '/api/projects/d2/sessions/s1/content/delete-preview', { cookie: member });
    expect(pv.json()).toEqual({ items: 4, bytes: 6 + 7 + 5 + 7, runs: 3, redactions: 0, deleted: null, backupKeepDays: 14 });
    const r = await call(t.app, 'DELETE', '/api/projects/d2/sessions/s1/content', { cookie: admin, body: { confirm: 's1' } });
    expect(r.json()).toEqual({ items: 4, bytes: 25, runs: 3 });
    expect(ContentPreview.parse((await call(t.app, 'GET', '/api/projects/d2/sessions/s1/content/delete-preview', { cookie: member })).json()))
      .toMatchObject({ items: 0, deleted: { by: 'admin <admin@example.com>', scope: 'session' } });
    expect(await texts('d2')).toEqual(['other session']);
    expect((await t.pool.query(`SELECT session_id FROM content_session_tombstones WHERE project_id = 'd2'`)).rows).toEqual([{ session_id: 's1' }]);
    expect((await t.pool.query(`SELECT target_type, target_id FROM audit_log WHERE action = 'content_deleted' AND detail->>'projectId' = 'd2'`)).rows).toEqual([{ target_type: 'session', target_id: 's1' }]);
  });

  it('the project-wide delete (Q1): every item, tombstones for every run that had content, audited content_purged', async () => {
    await seed('d3');
    const pv = await call(t.app, 'GET', '/api/projects/d3/content/delete-preview', { cookie: member });
    expect(pv.json()).toEqual({ items: 5, bytes: 6 + 7 + 5 + 7 + 13, runs: 4, backupKeepDays: 14 });
    expect((await call(t.app, 'DELETE', '/api/projects/d3/content', { cookie: admin, body: { confirm: 'd2' } })).statusCode).toBe(400);
    const r = await call(t.app, 'DELETE', '/api/projects/d3/content', { cookie: admin, body: { confirm: 'd3' } });
    expect(r.json()).toEqual({ items: 5, bytes: 38, runs: 4 });
    expect(await texts('d3')).toEqual([]);
    expect((await t.pool.query(`SELECT count(*)::int AS n FROM content_tombstones WHERE project_id = 'd3' AND scope = 'project'`)).rows[0].n).toBe(4);
    expect((await t.pool.query(`SELECT detail FROM audit_log WHERE action = 'content_purged'`)).rows).toEqual([{ detail: { projectId: 'd3', items: 5, bytes: 38, runs: 4 } }]);
  });

  it('4.3: the previews sum the values redacted (app + Console) over the subtree / session', async () => {
    const { key } = await seedKey(t.pool, 'd5');
    await setContent(t.pool, 'd5', true);
    const e: Env = { projectId: 'd5', sessionId: 's9', ts: Date.now() - 60_000 };
    await post(t.app, key, [runStart(e, R), toolStart(e, T, R), runStart(e, C, T)], [
      item(e, id16(21), R, { text: 'key sk-ant-api03-' + 'A'.repeat(40) + ' here' }), item(e, id16(22), C, { text: '[REDACTED:api_key] and [REDACTED:card]', redactions: 2 }),
    ]);
    const pv = ContentPreview.parse((await call(t.app, 'GET', `/api/projects/d5/runs/${R}/content/delete-preview`, { cookie: member })).json());
    expect(pv).toMatchObject({ items: 2, runs: 2, deleted: null });
    expect(pv.redactions).toBe(3);
    const ps = ContentPreview.parse((await call(t.app, 'GET', '/api/projects/d5/sessions/s9/content/delete-preview', { cookie: member })).json());
    expect(ps.redactions).toBe(3);
  });

  it('4.3 (D19): every preview carries STEWARD_CONSOLE_BACKUP_KEEP for the dialogs\' backups line', async () => {
    await seed('d6');
    const other = await makeApp(db, { backupKeep: 3 });
    try {
      const adm = await login(other.app, 'admin@example.com');
      for (const u of [`/api/projects/d6/runs/${R}/content/delete-preview`, '/api/projects/d6/sessions/s1/content/delete-preview', '/api/projects/d6/content/delete-preview']) {
        expect((await call(other.app, 'GET', u, { cookie: adm })).json().backupKeepDays, u).toBe(3);
      }
    } finally { await other.close(); }
  });

  it('confirm mismatch → 400; a member → 403; no Sec-Fetch-Site and no Origin → 403 CSRF; unknown run → 404', async () => {
    await seed('d4');
    expect((await call(t.app, 'DELETE', `/api/projects/d4/runs/${R}/content`, { cookie: admin, body: { confirm: S } })).statusCode).toBe(400);
    expect((await call(t.app, 'DELETE', `/api/projects/d4/runs/${R}/content`, { cookie: admin, body: {} })).statusCode).toBe(400);
    expect((await call(t.app, 'DELETE', `/api/projects/d4/runs/${R}/content`, { cookie: member, body: { confirm: R } })).statusCode).toBe(403);
    expect((await call(t.app, 'DELETE', '/api/projects/d4/sessions/s1/content', { cookie: member, body: { confirm: 's1' } })).statusCode).toBe(403);
    expect((await call(t.app, 'DELETE', '/api/projects/d4/content', { cookie: member, body: { confirm: 'd4' } })).statusCode).toBe(403);
    const csrf = await call(t.app, 'DELETE', `/api/projects/d4/runs/${R}/content`, { cookie: admin, body: { confirm: R }, headers: { 'sec-fetch-site': '' } });
    expect(csrf.statusCode).toBe(403);
    expect(csrf.json().code).toBe('CSRF');
    expect((await call(t.app, 'DELETE', `/api/projects/d4/runs/${id16(99)}/content`, { cookie: admin, body: { confirm: id16(99) } })).statusCode).toBe(404);
    expect(await texts('d4')).toHaveLength(5);
    expect((await t.pool.query(`SELECT count(*)::int AS n FROM audit_log WHERE detail->>'projectId' = 'd4'`)).rows[0].n).toBe(0);
  });
});
