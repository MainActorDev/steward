/** A7: every `/api` route called as {none, member, admin}; the status class must match the route table of plan §5.9.
 *  The table below is the plan's; the test also fails when a registered route is missing from it (or the reverse). */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import type { RouteRole } from '../src/app.ts';
import { call, login, makeApp, seedUser, type TestApp } from './helpers/app.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';
import { randomBytes } from 'node:crypto';
import { SecretKeys } from '../src/webhooks/box.ts';
import { saveWebhook } from '../src/webhooks/store.ts';

const MATRIX_KEYS = new SecretKeys(randomBytes(32));

const EVAL_RUN = '00000000-0000-4000-8000-000000000001';
interface State { projectId: string; keyId: string; serveKeyId: string; pendingUserId: string; memberId: string; n: number; approvalId: string }
/** `ok`: the status a passing actor gets when it is not 2xx (the live route on an app whose stream cap is 0 answers 503
 *  LIVE_STREAMS_FULL after the role check: a hijacked stream cannot be injected) */
interface Row { method: string; path: string; role: RouteRole; req: (s: State) => { url: string; body?: unknown; headers?: Record<string, string> }; ok?: number }

const PW = 'correct horse battery staple';
/** a run with a 16-hex id (the content routes check the id's shape) */
const RUN_HEX = '000000000000a001';

/** plan §5.9 "Routes and roles (the A7 table)", extended by the phase-3 plan §8 (stage 3.1 rows) */
export const ROUTE_TABLE: Row[] = [
  { method: 'POST', path: '/api/auth/login', role: 'public', req: () => ({ url: '/api/auth/login', body: {} }) },
  { method: 'POST', path: '/api/auth/setup', role: 'public', req: () => ({ url: '/api/auth/setup', body: {} }) },
  { method: 'POST', path: '/api/auth/accept-invite', role: 'public', req: () => ({ url: '/api/auth/accept-invite', body: {} }) },
  { method: 'POST', path: '/api/auth/reset', role: 'public', req: () => ({ url: '/api/auth/reset', body: {} }) },
  { method: 'POST', path: '/api/auth/logout', role: 'session', req: () => ({ url: '/api/auth/logout' }) },
  { method: 'GET', path: '/api/auth/me', role: 'session', req: () => ({ url: '/api/auth/me' }) },
  { method: 'POST', path: '/api/auth/password', role: 'session', req: () => ({ url: '/api/auth/password', body: { currentPassword: PW, newPassword: PW } }) },
  { method: 'GET', path: '/api/users', role: 'member', req: () => ({ url: '/api/users' }) },
  { method: 'GET', path: '/api/projects', role: 'member', req: () => ({ url: '/api/projects' }) },
  { method: 'GET', path: '/api/projects/:id', role: 'member', req: (s) => ({ url: `/api/projects/${s.projectId}` }) },
  { method: 'GET', path: '/api/projects/:id/otlp', role: 'member', req: (s) => ({ url: `/api/projects/${s.projectId}/otlp` }) },
  { method: 'GET', path: '/api/projects/:id/keys', role: 'member', req: (s) => ({ url: `/api/projects/${s.projectId}/keys` }) },
  { method: 'GET', path: '/api/audit', role: 'member', req: () => ({ url: '/api/audit' }) },
  { method: 'POST', path: '/api/users', role: 'admin', req: (s) => ({ url: '/api/users', body: { email: `new${s.n}@example.com`, name: 'New' } }) },
  { method: 'POST', path: '/api/users/:id/invite', role: 'admin', req: (s) => ({ url: `/api/users/${s.pendingUserId}/invite` }) },
  { method: 'PATCH', path: '/api/users/:id', role: 'admin', req: (s) => ({ url: `/api/users/${s.memberId}`, body: { name: `Member ${s.n}` } }) },
  { method: 'POST', path: '/api/sessions/revoke-all', role: 'admin', req: () => ({ url: '/api/sessions/revoke-all' }) },
  { method: 'POST', path: '/api/projects', role: 'admin', req: (s) => ({ url: '/api/projects', body: { id: `p${s.n}`, name: 'P' } }) },
  { method: 'PATCH', path: '/api/projects/:id', role: 'admin', req: (s) => ({ url: `/api/projects/${s.projectId}`, body: { name: `P ${s.n}` } }) },
  { method: 'DELETE', path: '/api/projects/:id', role: 'admin', req: (s) => ({ url: `/api/projects/${s.projectId}`, body: { confirm: s.projectId } }) },
  { method: 'POST', path: '/api/projects/:id/keys', role: 'admin', req: (s) => ({ url: `/api/projects/${s.projectId}/keys`, body: { label: 'ci' } }) },
  { method: 'PATCH', path: '/api/projects/:id/keys/:keyId', role: 'admin', req: (s) => ({ url: `/api/projects/${s.projectId}/keys/${s.serveKeyId}`, body: { runsPerMinute: 60 + s.n } }) },
  { method: 'POST', path: '/api/projects/:id/keys/:keyId/revoke', role: 'admin', req: (s) => ({ url: `/api/projects/${s.projectId}/keys/${s.keyId}/revoke` }) },
  // phase-3 plan §8 (stage 3.1): every new route is a member read
  { method: 'GET', path: '/api/projects/:id/delete-preview', role: 'member', req: (s) => ({ url: `/api/projects/${s.projectId}/delete-preview` }) },
  { method: 'GET', path: '/api/projects/:id/runs', role: 'member', req: (s) => ({ url: `/api/projects/${s.projectId}/runs` }) },
  { method: 'GET', path: '/api/projects/:id/agents', role: 'member', req: (s) => ({ url: `/api/projects/${s.projectId}/agents` }) },
  { method: 'GET', path: '/api/projects/:id/runs/:runId/trace', role: 'member', req: (s) => ({ url: `/api/projects/${s.projectId}/runs/r1/trace` }) },
  { method: 'GET', path: '/api/projects/:id/sessions', role: 'member', req: (s) => ({ url: `/api/projects/${s.projectId}/sessions` }) },
  { method: 'GET', path: '/api/projects/:id/sessions/:sessionId', role: 'member', req: (s) => ({ url: `/api/projects/${s.projectId}/sessions/${encodeURIComponent('sess/1%')}` }) },
  { method: 'GET', path: '/api/projects/:id/errors', role: 'member', req: (s) => ({ url: `/api/projects/${s.projectId}/errors` }) },
  { method: 'GET', path: '/api/projects/:id/usage', role: 'member', req: (s) => ({ url: `/api/projects/${s.projectId}/usage` }) },
  { method: 'GET', path: '/api/live', role: 'member', req: () => ({ url: '/api/live' }), ok: 503 },
  { method: 'GET', path: '/api/system', role: 'member', req: () => ({ url: '/api/system' }) },
  // stage 4.2 (phase-4 plan §9)
  { method: 'GET', path: '/api/projects/:id/spans/:spanId/content', role: 'member', req: (s) => ({ url: `/api/projects/${s.projectId}/spans/${RUN_HEX}/content` }) },
  { method: 'GET', path: '/api/projects/:id/runs/:runId/content/delete-preview', role: 'member', req: (s) => ({ url: `/api/projects/${s.projectId}/runs/${RUN_HEX}/content/delete-preview` }) },
  { method: 'GET', path: '/api/projects/:id/sessions/:sessionId/content/delete-preview', role: 'member', req: (s) => ({ url: `/api/projects/${s.projectId}/sessions/${encodeURIComponent('sess/1%')}/content/delete-preview` }) },
  { method: 'GET', path: '/api/projects/:id/content/delete-preview', role: 'member', req: (s) => ({ url: `/api/projects/${s.projectId}/content/delete-preview` }) },
  { method: 'DELETE', path: '/api/projects/:id/runs/:runId/content', role: 'admin', req: (s) => ({ url: `/api/projects/${s.projectId}/runs/${RUN_HEX}/content`, body: { confirm: RUN_HEX } }) },
  { method: 'DELETE', path: '/api/projects/:id/sessions/:sessionId/content', role: 'admin', req: (s) => ({ url: `/api/projects/${s.projectId}/sessions/${encodeURIComponent('sess/1%')}/content`, body: { confirm: 'sess/1%' } }) },
  { method: 'DELETE', path: '/api/projects/:id/content', role: 'admin', req: (s) => ({ url: `/api/projects/${s.projectId}/content`, body: { confirm: s.projectId } }) },
  { method: 'POST', path: '/api/projects/:id/redaction-rules/test', role: 'admin', req: (s) => ({ url: `/api/projects/${s.projectId}/redaction-rules/test`, body: { rules: [{ name: 'r', pattern: 'secret-\\d+', flags: '' }], sample: 'secret-1' } }) },
  { method: 'PUT', path: '/api/projects/:id/redaction-rules', role: 'admin', req: (s) => ({ url: `/api/projects/${s.projectId}/redaction-rules`, body: { rules: [{ name: 'r', pattern: 'secret-\\d+', flags: '' }] } }) },
  // stage 5.2 (R16)
  { method: 'POST', path: '/api/projects/:id/webhook/test', role: 'admin', req: (s) => ({ url: `/api/projects/${s.projectId}/webhook/test`, body: {} }) },
  { method: 'GET', path: '/api/projects/:id/budget', role: 'member', req: (s) => ({ url: `/api/projects/${s.projectId}/budget` }) },
  { method: 'PATCH', path: '/api/projects/:id/budget', role: 'admin', req: (s) => ({ url: `/api/projects/${s.projectId}/budget`, body: { softUsd: 1, hardUsd: 2 } }) },
  { method: 'GET', path: '/api/projects/:id/webhook', role: 'member', req: (s) => ({ url: `/api/projects/${s.projectId}/webhook` }) },
  { method: 'PUT', path: '/api/projects/:id/webhook', role: 'admin', req: (s) => ({ url: `/api/projects/${s.projectId}/webhook`, body: { url: 'https://93.184.215.14/hook' } }) },
  { method: 'DELETE', path: '/api/projects/:id/webhook', role: 'admin', ok: 204, req: (s) => ({ url: `/api/projects/${s.projectId}/webhook` }) },
  { method: 'POST', path: '/api/projects/:id/webhook/secret', role: 'admin', req: (s) => ({ url: `/api/projects/${s.projectId}/webhook/secret`, body: {} }) },
  { method: 'GET', path: '/api/projects/:id/webhook/deliveries', role: 'member', req: (s) => ({ url: `/api/projects/${s.projectId}/webhook/deliveries` }) },
  // stage 6.2 (phase-6 plan §10): the inbox is a member read; deciding is an admin action (C4, D13)
  { method: 'GET', path: '/api/projects/:id/approvals', role: 'member', req: (s) => ({ url: `/api/projects/${s.projectId}/approvals?state=decided` }) },
  { method: 'POST', path: '/api/projects/:id/approvals/:approvalId/decision', role: 'admin', req: (s) => ({ url: `/api/projects/${s.projectId}/approvals/${s.approvalId}/decision`, body: { decision: 'approve' } }) },  // stage 7.2 (phase-7 plan §10): members read agents, versions and history; admins create versions and move aliases
  { method: 'GET', path: '/api/projects/:id/agents/:agentId', role: 'member', req: (s) => ({ url: `/api/projects/${s.projectId}/agents/bot` }) },
  { method: 'GET', path: '/api/projects/:id/agents/:agentId/versions/:version', role: 'member', req: (s) => ({ url: `/api/projects/${s.projectId}/agents/bot/versions/1` }) },
  { method: 'GET', path: '/api/projects/:id/agents/:agentId/aliases/:alias/moves', role: 'member', req: (s) => ({ url: `/api/projects/${s.projectId}/agents/bot/aliases/prod/moves` }) },
  { method: 'POST', path: '/api/projects/:id/agents/:agentId/versions', role: 'admin', req: (s) => ({ url: `/api/projects/${s.projectId}/agents/bot/versions`, body: { config: { systemPrompt: `p${s.n}`, model: 'm', tools: [], params: {} } } }), ok: 201 },
  // stage 9.2 (phase-9 plan §10): the price table — members read, admins edit and import
  { method: 'GET', path: '/api/model-prices', role: 'member', req: () => ({ url: '/api/model-prices' }) },
  { method: 'GET', path: '/api/model-prices/unpriced', role: 'member', req: () => ({ url: '/api/model-prices/unpriced' }) },
  { method: 'PUT', path: '/api/model-prices/:model', role: 'admin', req: () => ({ url: '/api/model-prices/gpt-x', body: { inputPerMTok: 1, outputPerMTok: 2 } }) },
  { method: 'DELETE', path: '/api/model-prices/:model', role: 'admin', req: () => ({ url: '/api/model-prices/gpt-x' }) },
  { method: 'POST', path: '/api/model-prices/import', role: 'admin', req: () => ({ url: '/api/model-prices/import?dryRun=1', body: { 'gpt-y': { input_cost_per_token: 1e-6, output_cost_per_token: 2e-6 } } }) },
  // stage 8.2 (phase-8 plan §10): members read every eval route
  { method: 'GET', path: '/api/projects/:id/evals', role: 'member', req: (s) => ({ url: `/api/projects/${s.projectId}/evals` }) },
  { method: 'GET', path: '/api/projects/:id/evals/:suite', role: 'member', req: (s) => ({ url: `/api/projects/${s.projectId}/evals/s1` }) },
  { method: 'GET', path: '/api/projects/:id/evals/:suite/runs', role: 'member', req: (s) => ({ url: `/api/projects/${s.projectId}/evals/s1/runs` }) },
  { method: 'GET', path: '/api/projects/:id/evals/:suite/runs/:runId', role: 'member', req: (s) => ({ url: `/api/projects/${s.projectId}/evals/s1/runs/${EVAL_RUN}` }) },
  { method: 'GET', path: '/api/projects/:id/evals/:suite/runs/:runId/cases', role: 'member', req: (s) => ({ url: `/api/projects/${s.projectId}/evals/s1/runs/${EVAL_RUN}/cases` }) },
  { method: 'GET', path: '/api/projects/:id/evals/:suite/cases', role: 'member', req: (s) => ({ url: `/api/projects/${s.projectId}/evals/s1/cases?id=c1` }) },
  // admins change gates, test a draft gate, preview and delete suites (D15, D27, E2); each is re-made by prepare()
  { method: 'PUT', path: '/api/projects/:id/evals/:suite/gate', role: 'admin', req: (s) => ({ url: `/api/projects/${s.projectId}/evals/g${s.n}/gate`, body: { gate: { minPassRate: 0.5 } }, headers: { 'if-none-match': '*' } }), ok: 201 },
  { method: 'POST', path: '/api/projects/:id/evals/:suite/gate/test', role: 'admin', req: (s) => ({ url: `/api/projects/${s.projectId}/evals/s1/gate/test`, body: { gate: { minPassRate: 0.5 } } }) },
  { method: 'GET', path: '/api/projects/:id/evals/:suite/delete-preview', role: 'admin', req: (s) => ({ url: `/api/projects/${s.projectId}/evals/s1/delete-preview` }) },
  { method: 'DELETE', path: '/api/projects/:id/evals/:suite', role: 'admin', req: (s) => ({ url: `/api/projects/${s.projectId}/evals/s1`, headers: { 'if-match': '"37a6259cc0c1dae299a7866489dff0bd"' } }) },
  { method: 'PUT', path: '/api/projects/:id/agents/:agentId/aliases/:alias', role: 'admin', req: (s) => ({ url: `/api/projects/${s.projectId}/agents/bot/aliases/prod`, body: { version: 1, expectedVersion: 1 } }) },
];

const ACTORS = ['none', 'member', 'admin'] as const;
type ActorName = (typeof ACTORS)[number];

/** the status class the route table allows: 'ok' = anything but 401/403 */
function expected(role: RouteRole, actor: ActorName): 'ok' | 401 | 403 {
  if (role === 'public') return 'ok';
  if (actor === 'none') return 401;
  if (role === 'admin' && actor === 'member') return 403;
  return 'ok';
}

describeDb('A7: the role matrix', () => {
  let db: TestDb;
  let t: TestApp;
  const s: State = { projectId: 'p1', keyId: '0123456789abcdef', serveKeyId: 'fedcba9876543210', pendingUserId: '', memberId: '', n: 0, approvalId: '' };

  beforeAll(async () => {
    db = await createTestDb();
    t = await makeApp(db, { secrets: MATRIX_KEYS }, { liveMaxStreams: 0 });
    await seedUser(t.pool, { email: 'admin@example.com', role: 'admin', password: PW });
    s.memberId = await seedUser(t.pool, { email: 'member@example.com', role: 'member', password: PW });
    s.pendingUserId = await seedUser(t.pool, { email: 'pending@example.com', role: 'member', password: null });
  });
  afterAll(async () => { await t.close(); await db.drop(); });

  /** puts back what an admin call may have changed: the project, its key, a fresh session per actor */
  async function prepare(): Promise<Record<ActorName, string | null>> {
    s.n++;
    await t.pool.query(`INSERT INTO projects (id, name) VALUES ($1, 'P') ON CONFLICT DO NOTHING`, [s.projectId]);
    await saveWebhook(t.pool, MATRIX_KEYS, s.projectId, new URL('https://hooks.example.com/x'));
    await t.pool.query(
      `INSERT INTO project_keys (id, project_id, secret_sha256, label, scope, created_by_label) VALUES ($1, $2, $3, 'k', 'ingest', 'test')
       ON CONFLICT (id) DO UPDATE SET revoked_at = NULL`, [s.keyId, s.projectId, createHash('sha256').update('x').digest()]);
    await t.pool.query(
      `INSERT INTO project_keys (id, project_id, secret_sha256, label, scope, created_by_label) VALUES ($1, $2, $3, 's', 'serve', 'test')
       ON CONFLICT (id) DO UPDATE SET revoked_at = NULL`, [s.serveKeyId, s.projectId, createHash('sha256').update('y').digest()]);
    // one run in a session (with `/` and `%` in its id: URL-encoded), for the trace and session reads
    await t.pool.query(`INSERT INTO spans (project_id, span_id, trace_id, run_id, session_id, kind, name, status, started_at, ended_at)
      VALUES ($1, 'r1', 't1', 'r1', 'sess/1%', 'run', 'agent.run', 'ok', now(), now()), ($1, $2, 't2', $2, 'sess/1%', 'run', 'agent.run', 'ok', now(), now()) ON CONFLICT DO NOTHING`, [s.projectId, RUN_HEX]);
    // stage 6.2: a fresh pending approval, so an admin's decision is a 200
    s.approvalId = (await t.pool.query(`INSERT INTO approvals (project_id, span_id, run_id, trace_id, tool, args, args_sha256, args_bytes, args_redactions, args_truncated, expires_at)
      VALUES ($1, lpad(to_hex($2::int), 16, '0'), 'r1', 't1', 'send_email', '{}', '\\x00', 2, 0, false, now() + interval '10 minutes') RETURNING id`, [s.projectId, s.n])).rows[0].id as string;
    // stage 8.2: an eval suite with one run (fixed id) holding one case, for the eval reads
    await t.pool.query(`INSERT INTO eval_suites (project_id, suite) VALUES ($1, 's1') ON CONFLICT DO NOTHING`, [s.projectId]);
    await t.pool.query(`INSERT INTO eval_runs (project_id, suite, id, run_key, body_sha256, cases, passed, verdict, verdict_detail)
      VALUES ($1, 's1', $2, 'matrix-run-key', repeat('a', 64), 1, 1, 'none', '{"reasons":[],"gate":null,"gateSetAt":null,"baseline":null,"newlyFailing":[]}') ON CONFLICT DO NOTHING`, [s.projectId, EVAL_RUN]);
    await t.pool.query(`INSERT INTO eval_results (project_id, run_id, case_id, pass) VALUES ($1, $2, 'c1', true) ON CONFLICT DO NOTHING`, [s.projectId, EVAL_RUN]);
    // stage 7.2: an agent with version 1 and `prod` on it (re-made after an admin's project delete)
    await t.pool.query(`INSERT INTO agents (project_id, agent_id, next_version) VALUES ($1, 'bot', 2) ON CONFLICT DO NOTHING`, [s.projectId]);
    await t.pool.query(`INSERT INTO agent_versions (project_id, agent_id, version, config, config_sha256, config_bytes, created_by_label)
      VALUES ($1, 'bot', 1, '{}', $2, 2, 'seed') ON CONFLICT DO NOTHING`, [s.projectId, '0'.repeat(64)]);
    await t.pool.query(`INSERT INTO agent_aliases (project_id, agent_id, alias, version, etag, updated_by_label) VALUES ($1, 'bot', 'prod', 1, $2, 'seed') ON CONFLICT DO NOTHING`, [s.projectId, '0'.repeat(32)]);
    return { none: null, member: await login(t.app, 'member@example.com', PW), admin: await login(t.app, 'admin@example.com', PW) };
  }

  it('the table lists exactly the registered /api routes, with the same roles', () => {
    const registered = t.app.routeTable.filter((r) => r.url.startsWith('/api') && r.method !== 'HEAD').map((r) => `${r.method} ${r.url} ${r.role}`).sort();
    expect(registered).toEqual(ROUTE_TABLE.map((r) => `${r.method} ${r.path} ${r.role}`).sort());
  });

  for (const row of ROUTE_TABLE) {
    it(`${row.method} ${row.path} (${row.role})`, async () => {
      const got: Record<string, number> = {};
      const want: Record<string, string | number> = {};
      for (const actor of ACTORS) {
        const cookies = await prepare();
        const { url, body, headers } = row.req(s);
        const r = await call(t.app, row.method, url, { body, cookie: cookies[actor], ...(headers ? { headers } : {}) });
        const e = expected(row.role, actor);
        want[actor] = e;
        got[actor] = r.statusCode;
        if (e === 'ok') expect([401, 403], `${actor}: ${r.body}`).not.toContain(r.statusCode);
        else expect(r.statusCode, `${actor}: ${r.body}`).toBe(e);
        if (e === 'ok' && row.role !== 'public' && row.ok !== undefined) expect(r.statusCode, `${actor}: ${r.body}`).toBe(row.ok);
        else if (e === 'ok' && row.role !== 'public') expect(r.statusCode, `${actor}: ${r.body}`).toBeLessThan(300);
      }
    });
  }
});

describe('A7: a route without a role', () => {
  it('stops the app at registration (covered in app.test.ts); the table here has no route without a role', () => {
    expect(ROUTE_TABLE.every((r) => ['public', 'session', 'member', 'admin'].includes(r.role))).toBe(true);
  });
});
