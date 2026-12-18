/** Live updates (plan §11.2 item 2, P26, D9): a batch moves a run into "Running now" and then to the finished rows
 *  without a reload; seven tabs on seven projects share ONE stream over plain HTTP/1.1, each tab refetches only for its
 *  own project, and closing the leader hands the stream over; a stopped server pauses the line with the real backoff
 *  (2, 4, 8 s) and a restart reconnects; revoking every session sends the tab to sign-in; a 503 waits its Retry-After.
 *  The stop/restart and revoke tests start their own Console (revoke-all signs out everybody: its own database). */
import type { ChildProcess } from 'node:child_process';
import { chromium, type Page } from '@playwright/test';
import { OFF_URL, ON_PORT, ON_URL, PASSWORD } from './fixtures/env.ts';
import { runEvents, Rnd, type Ev } from './fixtures/seed-runs.ts';
import { dbUrl, pg, start } from './fixtures/server.ts';
import { AS_MEMBER, expect, seed, test } from './fixtures/test.ts';

test.describe.configure({ mode: 'serial' });

const rnd = new Rnd(Date.now() % 100_000);
async function post(base: string, secret: string, events: Ev[]): Promise<void> {
  const res = await fetch(`${base}/v1/events`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${secret}` }, body: JSON.stringify({ events }) });
  if (!res.ok) throw new Error(`ingest ${res.status}: ${await res.text()}`);
}
/** a short finished run of `agent` in `project`, split into its start and the rest */
function oneRun(project: string, agent: string): { runId: string; start: Ev[]; end: Ev[] } {
  const r = runEvents(rnd, project, Date.now(), { s: 0, e: 900, agent, hops: 1, children: [] });
  return { runId: r.runId, start: r.events.filter((e) => e.type === 'run.start'), end: r.events.filter((e) => e.type !== 'run.start') };
}
const runsRequests = (p: Page): { n: number } => {
  const c = { n: 0 };
  p.on('request', (r) => { if (/^\/api\/projects\/[^/]+\/runs$/.test(new URL(r.url()).pathname)) c.n++; });
  return c;
};

test('a batch: the run shows in "Running now" and then moves to the finished rows, no reload (member)', async ({ browser }) => {
  const ctx = await browser.newContext({ ...AS_MEMBER, baseURL: ON_URL });
  const page = await ctx.newPage();
  await page.goto('/p/support-bot/runs');
  await expect(page.locator('[data-live="live"]')).toBeVisible();
  const loads: string[] = [];
  page.on('framenavigated', (f) => { if (f === page.mainFrame()) loads.push(f.url()); });
  const run = oneRun('support-bot', 'live-check');
  await post(ON_URL, seed().secrets['support-bot']!, run.start);
  await expect(page.locator(`[data-running] tr[data-run="${run.runId}"]`)).toBeVisible({ timeout: 2_000 });
  await post(ON_URL, seed().secrets['support-bot']!, run.end);
  await expect(page.locator(`[data-finished] tr[data-run="${run.runId}"]`)).toBeVisible({ timeout: 2_000 });
  await expect(page.locator(`[data-running] tr[data-run="${run.runId}"]`)).toHaveCount(0);
  expect(loads).toEqual([]);
  await ctx.close();
});

test('seven tabs on seven projects over HTTP/1.1: one stream; only the named project\'s tab refetches; leader hand-over', async ({ browser }) => {
  test.setTimeout(90_000);
  const h = { origin: OFF_URL, 'content-type': 'application/json' };
  // logins off: everyone acts as the local admin; two more projects make seven, one key for project 4 (live-one)
  for (const id of ['live-one', 'live-two']) {
    const r = await fetch(`${OFF_URL}/api/projects`, { method: 'POST', headers: h, body: JSON.stringify({ id, name: id, retentionSpansDays: 30 }) });
    expect([200, 201, 409]).toContain(r.status);
  }
  // project 4 is one of the two made here (the seeded ones stay as the other specs expect them)
  const projects = ['support-bot', 'code-review', 'docs-search', 'live-one', 'kb-assistant-staging-eu-west', 'nightly-evals', 'live-two'];
  const key = (await (await fetch(`${OFF_URL}/api/projects/live-one/keys`, { method: 'POST', headers: h, body: JSON.stringify({ label: `live ${Date.now()}` }) })).json()) as { secret: string };
  const ctx = await browser.newContext({ storageState: { cookies: [], origins: [] }, baseURL: OFF_URL });
  const pages: Page[] = [];
  const counts: { n: number }[] = [];
  for (const p of projects) {
    const page = await ctx.newPage();
    counts.push(runsRequests(page));
    const t0 = Date.now();
    await page.goto(`/p/${p}/runs`);
    await expect(page.locator('main h1')).toHaveText('Runs');
    expect(Date.now() - t0, `tab ${p} loads`).toBeLessThan(5_000);
    pages.push(page);
  }
  for (const page of pages) await expect(page.locator('[data-live="live"]')).toBeVisible();
  const sys = async (): Promise<{ live: { open: number } }> => (await (await fetch(`${OFF_URL}/api/system`)).json()) as { live: { open: number } };
  await expect.poll(async () => (await sys()).live.open).toBe(1);
  // an API call from tab 7 answers while the stream is open (HTTP/1.1: six connections per host)
  const t1 = Date.now();
  expect(await pages[6]!.evaluate(async () => (await fetch('/api/projects')).status)).toBe(200);
  expect(Date.now() - t1).toBeLessThan(3_000);
  await pages[6]!.waitForTimeout(600);
  const before = counts.map((c) => c.n);
  const run = oneRun('live-one', 'live-check');
  await post(OFF_URL, key.secret, run.start);
  await expect(pages[3]!.locator(`tr[data-run="${run.runId}"]`)).toBeVisible({ timeout: 2_000 });
  await pages[0]!.waitForTimeout(1_000);
  const after = counts.map((c) => c.n);
  expect(after[3]! - before[3]!).toBeGreaterThan(0);
  for (const i of [0, 1, 2, 4, 5, 6]) expect(after[i]! - before[i]!, `tab ${projects[i]} refetched`).toBe(0);
  // closing the tabs one by one (the leader among them): the stream moves, still one, and the last tab still updates
  for (const i of [0, 1, 2]) await pages[i]!.close();
  await expect.poll(async () => (await sys()).live.open, { timeout: 15_000 }).toBe(1);
  await expect(pages[3]!.locator('[data-live="live"]')).toBeVisible({ timeout: 15_000 });
  await post(OFF_URL, key.secret, run.end);
  await expect(pages[3]!.locator(`[data-finished] tr[data-run="${run.runId}"]`)).toBeVisible({ timeout: 4_000 });
  await ctx.close();
});

test.describe('own servers', () => {
  const procs: ChildProcess[] = [];
  test.afterAll(() => { for (const p of procs) p.kill('SIGKILL'); });

  test('server stopped: "Live updates paused" counting down 2, 4, 8 s; restarted: live again and refetched', async ({ browser }) => {
    test.setTimeout(90_000);
    const port = ON_PORT + 5;
    const env = { DATABASE_URL: seed().db, STEWARD_CONSOLE_PORT: String(port), STEWARD_CONSOLE_LOGINS: 'off' };
    let srv = await start(env, 'console (live restart)');
    procs.push(srv.proc);
    const ctx = await browser.newContext({ storageState: { cookies: [], origins: [] }, baseURL: `http://127.0.0.1:${port}` });
    const page = await ctx.newPage();
    await page.goto('/p/support-bot/runs');
    await expect(page.locator('[data-live="live"]')).toBeVisible();
    const seen: number[] = [];
    const watch = setInterval(() => {
      void page.locator('[data-live="paused"]').textContent({ timeout: 100 }).then((t) => {
        const m = /Reconnecting in (\d+) s/.exec(t ?? '');
        if (m) seen.push(Number(m[1]));
      }).catch(() => undefined);
    }, 200);
    srv.proc.kill('SIGKILL');
    await expect(page.locator('[data-live="paused"]')).toContainText('Live updates paused', { timeout: 10_000 });
    // three failed attempts: the countdown starts at 2, then 4, then 8 s (the real waits)
    await expect.poll(() => Math.max(0, ...seen), { timeout: 20_000 }).toBe(8);
    clearInterval(watch);
    const peaks = seen.filter((v, i) => i === 0 || v > seen[i - 1]!);
    expect(peaks.slice(0, 3)).toEqual([2, 4, 8]);
    let refetched = 0;
    page.on('request', (r) => { if (r.url().includes('/api/projects/support-bot/runs')) refetched++; });
    srv = await start(env, 'console (live restart, again)');
    procs.push(srv.proc);
    await expect(page.locator('[data-live="live"]')).toBeVisible({ timeout: 15_000 });
    await expect.poll(() => refetched).toBeGreaterThan(0);
    await ctx.close();
  });

  test('a 503 LIVE_STREAMS_FULL waits its Retry-After before the next attempt', async ({ browser }) => {
    const ctx = await browser.newContext({ storageState: { cookies: [], origins: [] }, baseURL: OFF_URL });
    const page = await ctx.newPage();
    const at: number[] = [];
    await page.route('**/api/live', async (route) => {
      at.push(Date.now());
      if (at.length === 1) await route.fulfill({ status: 503, headers: { 'retry-after': '3', 'content-type': 'application/problem+json' }, body: JSON.stringify({ type: 'about:blank', title: 'busy', status: 503, code: 'LIVE_STREAMS_FULL', detail: 'too many live streams' }) });
      else await route.fallback();
    });
    await page.goto('/p/support-bot/runs');
    await expect(page.locator('[data-live="paused"]')).toContainText(/Reconnecting in [23] s/);
    await expect(page.locator('[data-live="live"]')).toBeVisible({ timeout: 8_000 });
    expect(at.length).toBeGreaterThanOrEqual(2);
    expect(at[1]! - at[0]!).toBeGreaterThanOrEqual(2_900);
    await ctx.close();
  });

  test('revoking every session moves the open tab to sign-in, "session expired"', async () => {
    test.setTimeout(90_000);
    const admin = process.env['STEWARD_TEST_PG']!;
    const db = `steward_e2e_live_${Date.now()}`;
    const c = new pg.Client({ connectionString: admin });
    await c.connect();
    await c.query(`CREATE DATABASE ${db}`);
    await c.end();
    const port = ON_PORT + 6;
    const url = `http://127.0.0.1:${port}`;
    const srv = await start({ DATABASE_URL: dbUrl(admin, db), STEWARD_CONSOLE_PORT: String(port), STEWARD_CONSOLE_LOGINS: 'on', STEWARD_CONSOLE_PUBLIC_URL: url, STEWARD_CONSOLE_SKIP_PRE_MIGRATION_DUMP: '1' }, 'console (revoke)');
    procs.push(srv.proc);
    const h = { origin: url, 'content-type': 'application/json' };
    expect((await fetch(`${url}/api/auth/setup`, { method: 'POST', headers: h, body: JSON.stringify({ token: srv.claim, name: 'Ana Lima', email: 'ana@example.org', password: PASSWORD }) })).ok).toBe(true);
    const b = await chromium.launch();
    const signIn = async (): Promise<import('@playwright/test').BrowserContext> => {
      const ctx = await b.newContext({ baseURL: url });
      const r = await ctx.request.post('/api/auth/login', { headers: { origin: url }, data: { email: 'ana@example.org', password: PASSWORD } });
      expect(r.ok()).toBe(true);
      return ctx;
    };
    const one = await signIn();
    const page = await one.newPage();
    await page.goto('/admin/projects');
    await expect(page.locator('main h1')).toBeVisible();
    const two = await signIn();
    expect((await two.request.post('/api/sessions/revoke-all', { headers: { origin: url }, data: {} })).ok()).toBe(true);
    await expect(page).toHaveURL(/\/login\?.*expired=1/, { timeout: 35_000 });
    await expect(page.locator('[data-expired]')).toContainText('Your session expired');
    await b.close();
    srv.proc.kill('SIGKILL');
    const d = new pg.Client({ connectionString: admin });
    await d.connect();
    await d.query(`DROP DATABASE IF EXISTS ${db} WITH (FORCE)`);
    await d.end();
  });
});
