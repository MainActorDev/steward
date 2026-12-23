/** Projects: admins create, rename, change retention and delete (cascade, audited with key ids and row counts, E23);
 *  the `projects.id` CHECK equals the SDK's PROJECT_ID_RE. */

import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { PROJECT_ID_RE } from '@mainactordev/steward/telemetry/hooks';
import { call, login, makeApp, seedUser, truncateAll, type TestApp } from './helpers/app.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

describeDb('projects', () => {
  let db: TestDb;
  let t: TestApp;
  let admin: string;
  beforeAll(async () => { db = await createTestDb(); t = await makeApp(db); });
  afterEach(async () => { await truncateAll(t.pool); });
  afterAll(async () => { await t.close(); await db.drop(); });

  async function signIn(): Promise<void> {
    await seedUser(t.pool, { email: 'admin@example.com', role: 'admin' });
    admin = await login(t.app, 'admin@example.com');
  }
  const post = (body: unknown) => call(t.app, 'POST', '/api/projects', { cookie: admin, body });

  it('the projects.id CHECK pattern equals PROJECT_ID_RE.source from the SDK', async () => {
    const r = await t.pool.query<{ def: string }>("SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conrelid = 'projects'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%id ~%'");
    const pattern = /~ '(.*)'::text/.exec(r.rows[0]!.def)![1];
    expect(pattern).toBe(PROJECT_ID_RE.source);
  });

  it('create (defaults: spans 365 days, usage forever), list, get; a duplicate → 409; a bad id → 400', async () => {
    await signIn();
    const r = await post({ id: 'billing-bot', name: 'Billing bot' });
    expect(r.statusCode, r.body).toBe(201);
    expect(r.json().project).toMatchObject({ id: 'billing-bot', name: 'Billing bot', retentionSpansDays: 365, retentionUsageDays: null });
    expect((await call(t.app, 'GET', '/api/projects', { cookie: admin })).json().projects.map((p: { id: string }) => p.id)).toEqual(['billing-bot']);
    expect((await call(t.app, 'GET', '/api/projects/billing-bot', { cookie: admin })).statusCode).toBe(200);
    expect((await call(t.app, 'GET', '/api/projects/nope', { cookie: admin })).statusCode).toBe(404);
    const dup = await post({ id: 'billing-bot', name: 'Again' });
    expect(dup.statusCode).toBe(409);
    expect(dup.json()).toMatchObject({ code: 'PROJECT_EXISTS' });
    for (const id of ['Billing', '-x', '', 'a'.repeat(65), 'a b']) expect((await post({ id, name: 'x' })).statusCode, id).toBe(400);
    expect((await post({ id: 'x', name: 'x', retentionSpansDays: 0 })).statusCode).toBe(400);
  });

  it('PATCH changes name and retention; the audit row holds old → new; an unchanged PATCH writes no row', async () => {
    await signIn();
    await post({ id: 'app', name: 'App' });
    const r = await call(t.app, 'PATCH', '/api/projects/app', { cookie: admin, body: { name: 'App 2', retentionUsageDays: 400 } });
    expect(r.json().project).toMatchObject({ name: 'App 2', retentionUsageDays: 400, retentionSpansDays: 365 });
    await call(t.app, 'PATCH', '/api/projects/app', { cookie: admin, body: { name: 'App 2' } });
    const rows = (await t.pool.query("SELECT detail FROM audit_log WHERE action = 'project_updated'")).rows;
    expect(rows).toEqual([{ detail: { changes: { name: { from: 'App', to: 'App 2' }, retentionUsageDays: { from: null, to: 400 } } } }]);
    expect((await call(t.app, 'PATCH', '/api/projects/app', { cookie: admin, body: { retentionUsageDays: null } })).json().project.retentionUsageDays).toBeNull();
    expect((await call(t.app, 'PATCH', '/api/projects/app', { cookie: admin, body: {} })).statusCode).toBe(400);
  });

  it('DELETE needs { confirm: <id> }; it cascades to keys and audits key ids, labels and row counts', async () => {
    await signIn();
    await post({ id: 'app', name: 'App' });
    const k1 = (await call(t.app, 'POST', '/api/projects/app/keys', { cookie: admin, body: { label: 'ci' } })).json().key;
    const k2 = (await call(t.app, 'POST', '/api/projects/app/keys', { cookie: admin, body: { label: 'prod' } })).json().key;
    expect((await call(t.app, 'DELETE', '/api/projects/app', { cookie: admin, body: { confirm: 'other' } })).statusCode).toBe(400);
    const r = await call(t.app, 'DELETE', '/api/projects/app', { cookie: admin, body: { confirm: 'app' } });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json()).toEqual({ deleted: 'app', rows: { agent_alias_moves: 0, agent_aliases: 0, agent_versions: 0, agents: 0, approvals: 0, budget_alerts: 0, content: 0, content_session_tombstones: 0, content_tombstones: 0, eval_case_details: 0, eval_purge_runs: 0, eval_results: 0, eval_runs: 0, eval_suites: 0, ingest_rejections: 0, project_keys: 2, project_webhooks: 0, redaction_blame: 0, spans: 0, unknown_events: 0, usage: 0, webhook_deliveries: 0 } });
    expect((await t.pool.query('SELECT 1 FROM project_keys')).rowCount).toBe(0);
    const detail = (await t.pool.query("SELECT detail FROM audit_log WHERE action = 'project_deleted'")).rows[0].detail;
    expect(detail).toMatchObject({ name: 'App', rows: { agent_alias_moves: 0, agent_aliases: 0, agent_versions: 0, agents: 0, approvals: 0, budget_alerts: 0, content: 0, content_session_tombstones: 0, content_tombstones: 0, eval_case_details: 0, eval_purge_runs: 0, eval_results: 0, eval_runs: 0, eval_suites: 0, ingest_rejections: 0, project_keys: 2, project_webhooks: 0, redaction_blame: 0, spans: 0, unknown_events: 0, usage: 0, webhook_deliveries: 0 } });
    expect(detail.keys).toHaveLength(2);
    expect(detail.keys).toEqual(expect.arrayContaining([{ id: k1.id, label: 'ci' }, { id: k2.id, label: 'prod' }]));
    expect((await call(t.app, 'DELETE', '/api/projects/app', { cookie: admin, body: { confirm: 'app' } })).statusCode).toBe(404);
  });
});
