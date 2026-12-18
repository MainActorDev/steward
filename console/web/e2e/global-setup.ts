/** Starts the Console twice on a scratch database and seeds it through the HTTP API (as an admin would):
 *  logins on (`ON_URL`) and logins off (`OFF_URL`, same database, local mode). Writes the admin's and the member's
 *  storage states and `seed.json`. Needs STEWARD_TEST_PG (a role that may CREATE DATABASE) and a built `dist/`. */
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { chromium, type APIRequestContext, type FullConfig } from '@playwright/test';
import { ADMIN_STATE, MEMBER_STATE, OFF_PORT, OFF_URL, ON_PORT, ON_URL, PASSWORD, SEED_FILE, STATE_DIR, type Seed } from './fixtures/env.ts';

const SERVER = fileURLToPath(new URL('../../server/', import.meta.url));
const WEB_DIST = fileURLToPath(new URL('../dist/', import.meta.url));
const EVENTS = fileURLToPath(new URL('../../../contracts/events/v1/tree.jsonl', import.meta.url));
// `pg` is the server package's dependency (the web package adds none, plan §14): resolve it from there
const pg = createRequire(`${SERVER}package.json`)('pg') as { Client: new (o: { connectionString: string }) => { connect(): Promise<void>; query(q: string): Promise<unknown>; end(): Promise<void> } };

declare global { var __stewardE2e: { procs: ChildProcess[]; db: string; admin: string } | undefined }

function dbUrl(admin: string, db: string): string { const u = new URL(admin); u.pathname = `/${db}`; return u.toString(); }

function start(env: Record<string, string>, name: string): Promise<{ proc: ChildProcess; claim: string | null }> {
  return new Promise((resolve, reject) => {
    const proc = spawn(process.execPath, ['--import', 'tsx', 'bin/steward-console.ts', 'serve'], {
      cwd: SERVER, env: { ...process.env, ...env, STEWARD_CONSOLE_JOBS: 'off', STEWARD_CONSOLE_LOG_LEVEL: 'warn', STEWARD_CONSOLE_WEB_DIR: WEB_DIST }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    let claim: string | null = null;
    const timer = setTimeout(() => { proc.kill('SIGKILL'); reject(new Error(`${name} did not start in 60 s:\n${out}`)); }, 60_000);
    const onData = (b: Buffer): void => {
      out += b.toString();
      const m = /STEWARD CONSOLE CLAIM TOKEN: (\S+)/.exec(out);
      if (m) claim = m[1]!;
    };
    proc.stdout!.on('data', onData);
    proc.stderr!.on('data', onData);
    proc.once('exit', (code) => { clearTimeout(timer); reject(new Error(`${name} exited (${code}):\n${out}`)); });
    const port = Number(env['STEWARD_CONSOLE_PORT']);
    const poll = async (): Promise<void> => {
      try {
        const r = await fetch(`http://127.0.0.1:${port}/readyz`);
        if (r.ok) { clearTimeout(timer); proc.removeAllListeners('exit'); resolve({ proc, claim }); return; }
      } catch { /* not yet */ }
      setTimeout(() => { void poll(); }, 250);
    };
    void poll();
  });
}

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
  const on = await start({ DATABASE_URL: url, STEWARD_CONSOLE_PORT: String(ON_PORT), STEWARD_CONSOLE_LOGINS: 'on', STEWARD_CONSOLE_PUBLIC_URL: ON_URL }, 'console (logins on)');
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
  await ok(a.post('/api/projects/code-review/keys', { headers, data: { label: 'github actions' } }), 'key 4');
  // one real run through ingest (the key's last use, the project's last event, the key's ingest health)
  const src = readFileSync(EVENTS, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Record<string, unknown> & { ts: number });
  const t0 = src[0]!.ts;
  const now = Date.now() - 60_000;
  const events = src.map((e) => ({ ...e, projectId: 'support-bot', ts: now + (e.ts - t0) }));
  const ing = await fetch(`${ON_URL}/v1/events`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${prod.secret}` }, body: JSON.stringify({ events, exporter: { name: '@mainactordev/steward', version: '0.4.0' } }) });
  if (!ing.ok) throw new Error(`ingest: ${ing.status} ${await ing.text()}`);
  await ok(a.patch('/api/projects/support-bot', { headers, data: { retentionSpansDays: 365 } }), 'project update');

  const seed: Seed = {
    admin: { id: '', email: 'ana@example.org', name: 'Ana Lima' },
    member: { id: chen.user.id, email: 'chen@example.org', name: 'Chen Wei' },
    inviteUrl: dana.invite.url,
    project: 'support-bot',
    claimToken: on.claim,
  };
  writeFileSync(SEED_FILE, JSON.stringify(seed, null, 2));
  await browser.close();
}
