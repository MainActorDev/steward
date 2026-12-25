/** The background project delete (phase-9 plan §5.1 D19, §3 item 13 sites 1–2; r3-q3; stage 9.2).
 *  - above 200,000 `spans` + `usage` + `content` rows the delete route queues the purge in one transaction: the
 *    project disappears from the list and `GET /api/projects/:id` (404), its keys are revoked (ingest 401 at once), its
 *    pending webhook messages are gone, re-creating the id answers `409 PROJECT_DELETING`; audited
 *    `project_delete_queued`;
 *  - the purge loop deletes the rows in batches, then the project row, audited `project_purged`; the id is free again;
 *  - at or below the threshold the released synchronous delete stays. */

import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createProjectPurger, purgeProjectBatch } from '../src/jobs/project-purge.ts';
import { BACKGROUND_DELETE_ROWS } from '../src/projects/projects.ts';
import { call, makeApp, type TestApp } from './helpers/app.ts';
import { noLimit, postEvents, seedKey } from './helpers/ingest.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';
import { startReceiver } from './helpers/receiver.ts';
import { SecretKeys } from '../src/webhooks/box.ts';
import { saveWebhook } from '../src/webhooks/store.ts';
import { createWebhookSender } from '../src/jobs/webhooks.ts';
import { contentSettings } from '../src/content/write.ts';
import { tx } from '../src/db/pool.ts';
import { queueProjectDelete } from '../src/projects/projects.ts';

const KEYS = new SecretKeys(randomBytes(32));

describeDb('background project delete (D19)', () => {
  let db: TestDb;
  let t: TestApp;
  beforeAll(async () => { db = await createTestDb(); t = await makeApp(db, { logins: false }, { ingestBucket: noLimit() }); }, 60_000);
  afterAll(async () => { await t.close(); await db.drop(); });
  const n = async (sql: string, p: unknown[] = []): Promise<number> => Number((await t.pool.query(sql, p)).rows[0].n);

  async function seedRows(project: string, spans: number): Promise<void> {
    await t.pool.query(`INSERT INTO spans (project_id, span_id, trace_id, run_id, kind, name, status, started_at, ended_at)
      SELECT $1, lpad(to_hex(g), 16, '0'), lpad(to_hex(g), 32, '0'), lpad(to_hex(g), 16, '0'), 'span', 'op', 'ok', now(), now() FROM generate_series(1, $2) g`, [project, spans]);
  }

  it('a large project: queued, hidden, keys revoked, deliveries dropped, id held; the loop purges it in batches', async () => {
    const { key } = await seedKey(t.pool, 'big');
    await seedRows('big', BACKGROUND_DELETE_ROWS + 1);
    await t.pool.query(`INSERT INTO webhook_deliveries (id, project_id, status, body) VALUES ($1, 'big', 'pending', '{}'), ($2, 'big', 'delivered', '{}')`, [randomUUID(), randomUUID()]);
    const d = await call(t.app, 'DELETE', '/api/projects/big', { body: { confirm: 'big' } });
    expect([d.statusCode, JSON.parse(d.body).queued]).toEqual([200, true]);
    expect(await n(`SELECT count(*) AS n FROM project_purge WHERE project_id = 'big'`)).toBe(1);
    // 9.4 (§21.11 gap 15): the route stores the spans + usage + content rows it counted (System's "rows left")
    expect(await n(`SELECT queued_rows AS n FROM project_purge WHERE project_id = 'big'`)).toBe(BACKGROUND_DELETE_ROWS + 1);
    // site 1 and 2: lists and reads
    expect((JSON.parse((await call(t.app, 'GET', '/api/projects')).body) as { projects: { id: string }[] }).projects.map((p) => p.id)).not.toContain('big');
    expect((await call(t.app, 'GET', '/api/projects/big')).statusCode).toBe(404);
    expect((await call(t.app, 'GET', '/api/projects/big/runs')).statusCode).toBe(404);
    // keys revoked: ingest refuses at once
    expect((await postEvents(t.app, key, [])).statusCode).toBe(401);
    // queued deliveries dropped (the delivered one stays until the cascade)
    expect((await t.pool.query(`SELECT status FROM webhook_deliveries WHERE project_id = 'big'`)).rows).toEqual([{ status: 'delivered' }]);
    // the id is held until the purge finishes
    const again = await call(t.app, 'POST', '/api/projects', { body: { id: 'big', name: 'Big' } });
    expect([again.statusCode, JSON.parse(again.body).code]).toEqual([409, 'PROJECT_DELETING']);
    expect((await t.pool.query(`SELECT action FROM audit_log WHERE target_id = 'big' ORDER BY id`)).rows).toEqual([{ action: 'project_delete_queued' }]);

    // §3 item 13: EVERY /api/projects/:id… route answers as for a missing project (webhook settings, budget view,
    // content reads and deletes, runs, sessions, keys, evals, agents, …), whatever the method
    const routes = t.app.routeTable.filter((r) => r.url.startsWith('/api/projects/:id') && r.method !== 'HEAD');
    expect(routes.length).toBeGreaterThan(30);
    const open: string[] = [];
    for (const r of routes) {
      const url = r.url.replace(':id', 'big').replace(/:[A-Za-z]+/g, (p) => (p === ':runId' || p === ':spanId' ? '000000000000a001' : p === ':keyId' ? '0123456789abcdef' : 'x1'));
      const res = await call(t.app, r.method, url, { body: { confirm: 'big' } });
      if (res.statusCode !== 404) open.push(`${r.method} ${r.url} → ${res.statusCode}`);
    }
    expect(open).toEqual([]);

    // the loop: block-range batches (project-purge-cursor.test.ts), each its own transaction, each under its own 60 s statement timeout
    // (the pool's default is the 10 s request limit); a statement trigger records the timeout the purge's statement saw
    await t.pool.query(`CREATE TABLE b92_purge_timeout (v text)`);
    await t.pool.query(`CREATE FUNCTION b92_purge_seen() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN INSERT INTO b92_purge_timeout VALUES (current_setting('statement_timeout')); RETURN NULL; END $$`);
    await t.pool.query(`CREATE TRIGGER b92_purge_seen AFTER DELETE ON spans FOR EACH STATEMENT EXECUTE FUNCTION b92_purge_seen()`);
    const first = await purgeProjectBatch(t.pool, { blocks: 1_024 });
    expect(first).toMatchObject({ projectId: 'big', done: false, phase: 'blocks' });
    expect(first!.rows).toBeGreaterThan(0);
    expect((await t.pool.query(`SELECT DISTINCT v FROM b92_purge_timeout`)).rows).toEqual([{ v: '1min' }]);
    const rest = await createProjectPurger({ pool: t.pool, blocks: 1_024, pauseMs: 0 }).drain();
    expect(rest).toMatchObject({ rows: BACKGROUND_DELETE_ROWS + 1 - first!.rows, projects: 1 });
    expect(await n(`SELECT count(*) AS n FROM spans WHERE project_id = 'big'`)).toBe(0);
    expect(await n(`SELECT count(*) AS n FROM projects WHERE id = 'big'`)).toBe(0);
    expect(await n(`SELECT count(*) AS n FROM project_purge`)).toBe(0);
    expect((await t.pool.query(`SELECT action, actor_label FROM audit_log WHERE target_id = 'big' ORDER BY id`)).rows.map((r) => r.action)).toEqual(['project_delete_queued', 'project_purged']);
    expect((await call(t.app, 'POST', '/api/projects', { body: { id: 'big', name: 'Big' } })).statusCode).toBe(201);
    expect(await purgeProjectBatch(t.pool)).toBeNull();
  }, 120_000);

  it('sites 3, 4, 5, 8: System hides its rows and keys and lists it as being deleted; the sender sends nothing for it; content settings read as off', async () => {
    const rx = await startReceiver();
    try {
      await seedKey(t.pool, 'sys');
      await t.pool.query(`UPDATE projects SET redaction_failed_at = now(), redaction_failed_rule = 'r1' WHERE id = 'sys'`);
      await saveWebhook(t.pool, KEYS, 'sys', rx.url('/sys'));
      await t.pool.query(`UPDATE projects SET content_enabled = true WHERE id = 'sys'`);
      const sys = async () => JSON.parse((await call(t.app, 'GET', '/api/system')).body) as { redaction: { projectId: string }[]; keys: { projectId: string }[]; projectPurge: { projects: { projectId: string; name: string; rowsLeft: number; retrying: boolean; state: string; lastError: unknown }[] } };
      const before = await sys();
      expect([before.redaction.some((x) => x.projectId === 'sys'), before.keys.some((x) => x.projectId === 'sys'), before.projectPurge.projects]).toEqual([true, true, []]);
      expect((await contentSettings(t.pool, 'sys')).enabled).toBe(true);

      await t.pool.query(`UPDATE projects SET name = 'Support desk' WHERE id = 'sys'`); // a name that is not the id
      await tx(t.pool, (c) => queueProjectDelete(c, 'sys', 250_000));
      const after = await sys();
      expect(after.redaction.some((x) => x.projectId === 'sys')).toBe(false); // site 3
      expect(after.keys.some((x) => x.projectId === 'sys')).toBe(false); // site 4
      expect(after.projectPurge.projects).toEqual([{ projectId: 'sys', name: expect.any(String), queuedAt: expect.any(String), rowsLeft: 250_000, retrying: false, state: 'deleting', lastError: null }]); // S6
      // 9.4 (§21.11 gaps 14, 15): the hidden project's name, rows left = queued − purged (never below 0), retrying = a failed batch
      expect(after.projectPurge.projects[0]!.name).toBe('Support desk');
      await t.pool.query(`UPDATE project_purge SET purged_rows = 40_000, last_error = 'DB_BUSY', last_error_at = now() WHERE project_id = 'sys'`);
      expect((await sys()).projectPurge.projects.map((x) => [x.rowsLeft, x.retrying, x.lastError])).toEqual([[210_000, true, { at: expect.any(String), code: 'DB_BUSY' }]]);
      await t.pool.query(`UPDATE project_purge SET purged_rows = 260_000, last_error = 'EPURGE_VACUUM_DENIED', vacuum_wait_since = now() WHERE project_id = 'sys'`);
      expect((await sys()).projectPurge.projects.map((x) => [x.rowsLeft, x.retrying, x.state])).toEqual([[0, false, 'needs_manual_vacuum']]);
      await t.pool.query(`UPDATE project_purge SET last_error = NULL, last_error_at = NULL, vacuum_wait_since = NULL WHERE project_id = 'sys'`);
      expect((await contentSettings(t.pool, 'sys')).enabled).toBe(false); // site 8: content is dropped like a missing project's
      // site 5: a delivery queued after the delete (none should exist; proves the claim skips the project anyway)
      await t.pool.query(`INSERT INTO webhook_deliveries (id, project_id, status, body, next_attempt_at) VALUES ($1, 'sys', 'pending', '{}', now() - interval '1 minute')`, [randomUUID()]);
      const s = createWebhookSender({ pool: t.pool, keys: KEYS, now: () => new Date(Date.now() + 1_000), send: rx.send, jitter: () => 0 });
      await s.round();
      expect(rx.got).toEqual([]);
      expect((await t.pool.query(`SELECT status FROM webhook_deliveries WHERE project_id = 'sys'`)).rows).toEqual([{ status: 'pending' }]);
      await createProjectPurger({ pool: t.pool, pauseMs: 0 }).drain();
    } finally { await rx.close(); }
  });

  it('at or below the threshold the released synchronous delete stays', async () => {
    await seedKey(t.pool, 'small');
    await seedRows('small', 10);
    const d = await call(t.app, 'DELETE', '/api/projects/small', { body: { confirm: 'small' } });
    expect([d.statusCode, JSON.parse(d.body).queued]).toEqual([200, undefined]);
    expect(await n(`SELECT count(*) AS n FROM projects WHERE id = 'small'`)).toBe(0);
    expect(await n(`SELECT count(*) AS n FROM project_purge`)).toBe(0);
  });
});
