/** Starts the Console twice on a scratch database and seeds it through the HTTP API (as an admin would):
 *  logins on (`ON_URL`) and logins off (`OFF_URL`, same database, local mode). Writes the admin's and the member's
 *  storage states and `seed.json`. Needs STEWARD_TEST_PG (a role that may CREATE DATABASE) and a built `dist/`. */
import type { ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { chromium, type APIRequestContext, type FullConfig } from '@playwright/test';
import { ADMIN_STATE, MEMBER_STATE, OFF_PORT, OFF_URL, ON_PORT, ON_URL, PASSWORD, SEED_FILE, STATE_DIR, type Seed } from './fixtures/env.ts';
import { contentSeed } from './fixtures/seed-content.ts';
import { monitoringSeed, runEvents, Rnd, type Ev } from './fixtures/seed-runs.ts';
import { dbUrl, pg, start, WEB_DIST } from './fixtures/server.ts';

declare global { var __stewardE2e: { procs: ChildProcess[]; db: string; admin: string } | undefined }

async function ok<T>(r: Promise<import('@playwright/test').APIResponse>, what: string): Promise<T> {
  const res = await r;
  if (!res.ok()) throw new Error(`${what}: ${res.status()} ${await res.text()}`);
  return (res.status() === 204 ? undefined : await res.json()) as T;
}

export default async function globalSetup(_config: FullConfig): Promise<void> {
  const admin = process.env['STEWARD_TEST_PG'];
  if (!admin) throw new Error('STEWARD_TEST_PG is not set: the e2e gate needs a Postgres role that may CREATE DATABASE');
  if (!existsSync(`${WEB_DIST}index.html`)) throw new Error(`no ${WEB_DIST}index.html: run the build first (pnpm --filter @mainactordev/steward-console-web build)`);
  mkdirSync(STATE_DIR, { recursive: true });
  const db = `steward_e2e_${Date.now()}`;
  const c = new pg.Client({ connectionString: admin });
  await c.connect();
  await c.query(`CREATE DATABASE ${db}`);
  await c.end();
  const url = dbUrl(admin, db);
  const procs: ChildProcess[] = [];
  globalThis.__stewardE2e = { procs, db, admin };
  // logins on: backups on (a scratch directory; jobs stay off, the job history is seeded below) and a disk budget,
  // so its System page is the sketch's healthy one; logins off (same database) has backups off (admin.js:80)
  const backups = `${STATE_DIR}backups`;
  mkdirSync(backups, { recursive: true });
  const on = await start({ DATABASE_URL: url, STEWARD_CONSOLE_PORT: String(ON_PORT), STEWARD_CONSOLE_LOGINS: 'on', STEWARD_CONSOLE_PUBLIC_URL: ON_URL, STEWARD_CONSOLE_BACKUP_DIR: backups, STEWARD_CONSOLE_SKIP_PRE_MIGRATION_DUMP: '1', STEWARD_CONSOLE_DISK_BUDGET_GB: '2000',
    // 5.3: webhooks on for the budget journeys (jobs stay off, so nothing is ever sent; budget.spec.ts)
    STEWARD_CONSOLE_SECRET_KEY: randomBytes(32).toString('base64') }, 'console (logins on)');
  procs.push(on.proc);
  if (!on.claim) throw new Error('the logins-on Console printed no claim token');
  const off = await start({ DATABASE_URL: url, STEWARD_CONSOLE_PORT: String(OFF_PORT), STEWARD_CONSOLE_LOGINS: 'off' }, 'console (logins off)');
  procs.push(off.proc);

  const browser = await chromium.launch();
  const headers = { origin: ON_URL };
  const session = async (email: string, file: string | null): Promise<APIRequestContext> => {
    const ctx = await browser.newContext({ baseURL: ON_URL });
    await ok(ctx.request.post('/api/auth/login', { headers, data: { email, password: PASSWORD } }), `login ${email}`);
    if (file) await ctx.storageState({ path: file });
    return ctx.request;
  };
  const anon = (await browser.newContext({ baseURL: ON_URL })).request;
  await ok(anon.post('/api/auth/setup', { headers, data: { token: on.claim, name: 'Ana Lima', email: 'ana@example.org', password: PASSWORD } }), 'setup');
  const a = await session('ana@example.org', ADMIN_STATE);
  type Inv = { user: { id: string; name: string; email: string }; invite: { url: string } };
  const addUser = (name: string, email: string, role: 'admin' | 'member'): Promise<Inv> => ok<Inv>(a.post('/api/users', { headers, data: { name, email, role } }), `add ${email}`);
  const join = async (inv: Inv): Promise<void> => {
    const token = new URLSearchParams(new URL(inv.invite.url).hash.slice(1)).get('token');
    await ok(anon.post('/api/auth/accept-invite', { headers, data: { token, password: PASSWORD } }), `accept ${inv.user.email}`);
  };
  // the sketch's people (sketches/console/src/data.js:55-62)
  const ben = await addUser('Ben Okafor', 'ben@example.org', 'admin'); await join(ben);
  const chen = await addUser('Chen Wei', 'chen@example.org', 'member'); await join(chen);
  const eli = await addUser('Eli Park', 'eli@example.org', 'member'); await join(eli);
  await ok(a.patch(`/api/users/${eli.user.id}`, { headers, data: { disabled: true } }), 'disable eli');
  const max = await addUser('Maximiliana Vandenberghe-Oyelaran', 'maximiliana.vandenberghe-oyelaran@research-partners.example.org', 'member'); await join(max);
  const dana = await addUser('Dana Novak', 'dana@example.org', 'member');
  await session('chen@example.org', MEMBER_STATE);

  // the sketch's projects (data.js:30-36)
  const projects: [string, string, number, number | null][] = [
    ['support-bot', 'Support assistant', 365, null], ['code-review', 'Code review bot', 180, null], ['docs-search', 'Docs search', 365, 730],
    ['nightly-evals', 'Nightly evals', 90, null], ['kb-assistant-staging-eu-west', 'Knowledge-base assistant (staging, EU west, experimental retrieval pipeline)', 30, 365],
  ];
  for (const [id, name, retentionSpansDays, retentionUsageDays] of projects) await ok(a.post('/api/projects', { headers, data: { id, name, retentionSpansDays, retentionUsageDays } }), `project ${id}`);
  type Created = { key: { id: string }; secret: string };
  const prod = await ok<Created>(a.post('/api/projects/support-bot/keys', { headers, data: { label: 'production api' } }), 'key');
  await ok(a.post('/api/projects/support-bot/keys', { headers, data: { label: 'staging worker' } }), 'key 2');
  const old = await ok<Created>(a.post('/api/projects/support-bot/keys', { headers, data: { label: 'laptop (old)' } }), 'key 3');
  await ok(a.post(`/api/projects/support-bot/keys/${old.key.id}/revoke`, { headers, data: {} }), 'revoke');
  const gh = await ok<Created>(a.post('/api/projects/code-review/keys', { headers, data: { label: 'github actions' } }), 'key 4');
  // the monitoring seed (stage 3.3): real events through ingest, shaped like the sketch's sample data (seed-runs.ts)
  const now = Date.now();
  const post = async (secret: string, events: unknown[], exporter?: Record<string, unknown>): Promise<void> => {
    for (let i = 0; i < events.length; i += 900) {
      const res = await fetch(`${ON_URL}/v1/events`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${secret}` }, body: JSON.stringify({ events: events.slice(i, i + 900), ...(exporter ? { exporter } : {}) }) });
      if (!res.ok) throw new Error(`ingest: ${res.status} ${await res.text()}`);
    }
  };
  const mon = monitoringSeed('support-bot', now);
  const all: Ev[] = [...mon.history, ...mon.runs].flatMap((r) => r.events).sort((x, y) => x.ts - y.ts);
  await post(prod.secret, all, { dropped: 0, rejected: 2, sdkVersion: '0.9.3', instanceId: 'prod-1' });
  await post(prod.secret, mon.unknown);
  // run content (4.3): the switch on, the sketch's two rules, then the items (every one must be stored)
  await ok(a.patch('/api/projects/support-bot', { headers, data: { contentEnabled: true } }), 'content on');
  await ok(a.put('/api/projects/support-bot/redaction-rules', { headers, data: { rules: [
    { name: 'customer_no', pattern: '\\bCN-\\d{4}-\\d{4}\\b', flags: '' }, { name: 'internal_host', pattern: '\\b[a-z0-9-]+\\.internal\\.example\\b', flags: 'i' },
  ] } }), 'rules');
  const cs = contentSeed('support-bot', mon.featured, mon.runs);
  for (let i = 0; i < cs.items.length; i += 60) {
    const res = await fetch(`${ON_URL}/v1/events`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${prod.secret}` }, body: JSON.stringify({ events: [], content: cs.items.slice(i, i + 60) }) });
    const body = await res.json() as { contentRejected?: unknown[] };
    if (!res.ok || (body.contentRejected ?? []).length) throw new Error(`content ingest: ${res.status} ${JSON.stringify(body).slice(0, 600)}`);
  }
  // a few runs in two other projects, so the switcher's projects differ (nightly-evals and kb-assistant stay empty)
  const r2 = new Rnd(7);
  await post(gh.secret, Array.from({ length: 4 }, (_, i) => runEvents(r2, 'code-review', now - (26 + i * 40) * 60_000, { s: 0, e: 12_000, agent: 'reviewer', hops: 1, children: [{ kind: 'model', hop: 1, model: 'gpt-4.1', s: 100, e: 9_000, u: [4000, 0, 0, 300] }] }).events).flat());
  // what ingest cannot age on its own: the abandoned run was received 26 h ago (the writer stamps received_at
  // with the database clock); the job history of a healthy Console; key health as the sketch draws it (data.js:46-47)
  const sql = new pg.Client({ connectionString: url });
  await sql.connect();
  await sql.query(`UPDATE spans SET received_at = now() - interval '26 hours 5 minutes' WHERE project_id = 'support-bot' AND trace_id = '${mon.abandoned.traceId}'`);
  const day = new Date(now).toISOString().slice(0, 10).replace(/-/g, '');
  await sql.query(`INSERT INTO job_runs (job, started_at, ended_at, result, duration_ms, details) VALUES
    ('backup', now() - interval '6 hours 40 minutes', now() - interval '6 hours 40 minutes' + interval '48.2 seconds', 'ok', 48200, '{"file":"steward-console.${day}.dump","bytes":412000000,"pruned":1,"freeBytes":61200000000}'),
    ('restore_check', now() - interval '4 days 5 hours 40 minutes', now() - interval '4 days 5 hours 40 minutes' + interval '212 seconds', 'ok', 212000, '{"file":"steward-console.dump","database":"steward_restore_check","counts":{"spans":318220,"usage":97402},"staleDropped":0}'),
    ('retention', now() - interval '23 minutes', now() - interval '23 minutes' + interval '1.84 seconds', 'ok', 1840, '{"deleted":{"spans":412,"login_events":3,"ingest_rejections":0,"unknown_events":0},"batches":1}')`);
  await sql.query(`UPDATE project_keys SET skew_ms = 1200, skew_seen_at = now() WHERE id = '${prod.key.id}'`);
  await sql.query(`UPDATE project_keys SET skew_ms = 800, skew_seen_at = now() WHERE id = '${gh.key.id}'`);
  const staging = (await sql.query(`SELECT id FROM project_keys WHERE project_id = 'support-bot' AND label = 'staging worker'`)) as unknown as { rows: { id: string }[] };
  await sql.query(`UPDATE project_keys SET last_used_at = now() - interval '3 hours', skew_ms = 431000, skew_seen_at = now() - interval '3 hours',
    exporter_stats = jsonb_build_object('staging-1', jsonb_build_object('dropped', 214, 'rejected', 0, 'sdkVersion', '0.9.1', 'at', now() - interval '3 hours')) WHERE id = '${staging.rows[0]!.id}'`);
  await sql.end();
  await ok(a.patch('/api/projects/support-bot', { headers, data: { retentionSpansDays: 365 } }), 'project update');

  const seed: Seed = {
    admin: { id: '', email: 'ana@example.org', name: 'Ana Lima' },
    member: { id: chen.user.id, email: 'chen@example.org', name: 'Chen Wei' },
    inviteUrl: dana.invite.url,
    project: 'support-bot',
    claimToken: on.claim,
    featured: { runId: mon.featured.runId, traceId: mon.featured.traceId },
    running: mon.running.map((r) => r.runId),
    abandoned: mon.abandoned.runId,
    secrets: { 'support-bot': prod.secret, 'code-review': gh.secret },
    db: url,
    content: cs.refs,
  };
  writeFileSync(SEED_FILE, JSON.stringify(seed, null, 2));
  await browser.close();
}
