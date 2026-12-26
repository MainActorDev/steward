/** The drawn states that a seeded server cannot show on demand (phase-3 plan §10.8 G4): `empty`, `loading`, `error`
 *  and the contract's problem answers, stubbed with `page.route()` on the page's own `/api` reads, so no test-only
 *  code ships in the image. Writes and `/api/auth/me` pass through unless a test stubs them itself. */
import type { Page, Route } from '@playwright/test';

export type State = 'normal' | 'empty' | 'loading' | 'error' | 'unavailable' | 'busy' | 'forbidden';
export const REQUEST_ID = 'req_e2e_0b7c1f';

export function problem(status: number, code: string, detail: string, headers: Record<string, string> = {}): Parameters<Route['fulfill']>[0] {
  return {
    status,
    contentType: 'application/problem+json',
    headers: { 'x-request-id': REQUEST_ID, ...headers },
    body: JSON.stringify({ type: 'about:blank', title: code, status, code, detail, requestId: REQUEST_ID }),
  };
}

const ZERO = { calls: 0, inputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 0, tokens: 0, costUsd: null, unpricedCalls: 0, unpricedTokens: 0 };

async function emptyFor(route: Route, path: string): Promise<unknown> {
  if (path === '/api/projects') return { projects: [] };
  // the monitoring reads (stage 3.3)
  if (/^\/api\/projects\/[^/]+\/runs$/.test(path)) return { runs: [], running: [], runningTotal: 0, next: null, prev: null };
  if (/^\/api\/projects\/[^/]+\/agents$/.test(path)) return { agents: [] };
  if (/\/trace$/.test(path)) { const real = (await (await route.fetch()).json()) as Record<string, unknown>; return { ...real, spans: [] }; }
  if (/^\/api\/projects\/[^/]+\/sessions$/.test(path)) return { sessions: [], runsWithoutSession: 0, next: null, prev: null };
  if (/^\/api\/projects\/[^/]+\/errors$/.test(path)) return { from: new Date(Date.now() - 86_400_000).toISOString(), to: new Date().toISOString(), groups: [], truncated: false };
  if (/^\/api\/projects\/[^/]+\/usage$/.test(path)) {
    const real = (await (await route.fetch()).json()) as { days: { day: string }[] };
    return { ...real, totals: ZERO, previous: { calls: 0, tokens: 0, costUsd: null, unpricedCalls: 0 }, days: real.days.map((d) => ({ day: d.day, byModel: [] })), byModel: [], byAgent: [] };
  }
  if (path === '/api/system') {
    // a Console that just started: no job has run, nothing received yet (admin.js:84-91 `fresh`)
    const real = (await (await route.fetch()).json()) as { jobs: Record<string, unknown>[]; ingest: Record<string, unknown> };
    return { ...real, banners: [], jobs: real.jobs.map((j) => ({ ...j, last: null, lastOkAt: null })), unknownEvents: [], ingest: { ...real.ingest, eventsPerMin: 0, requests: 0, errorRate: null, p95AckMs: null } };
  }
  if (/^\/api\/projects\/[^/]+\/keys$/.test(path)) return { keys: [] };
  if (path === '/api/audit') return { entries: [], next: null };
  if (path === '/api/users') {
    // a Console always has its admin: "empty" = you are the only user
    const real = (await (await route.fetch()).json()) as { users: { email: string }[] };
    return { users: real.users.filter((u) => u.email === 'ana@example.org') };
  }
  return (await route.fetch()).json();
}

/** stubs the GETs matching `paths` with `state` (`normal` stubs nothing) */
export async function stub(page: Page, state: State, paths: RegExp): Promise<void> {
  if (state === 'normal') return;
  await page.route((u) => paths.test(u.pathname), async (route) => {
    if (route.request().method() !== 'GET') { await route.fallback(); return; }
    if (state === 'loading') return; // never answered: the skeleton stays
    if (state === 'error') { await route.fulfill(problem(500, 'INTERNAL', 'The Console hit an unexpected error.')); return; }
    // 503 with Retry-After (the client retries twice after Retry-After seconds, then shows the problem)
    if (state === 'unavailable') { await route.fulfill(problem(503, 'DB_UNAVAILABLE', 'the database did not answer', { 'retry-after': '1' })); return; }
    // the sketch's runs error (core.js:137): DB_BUSY with Retry-After (the client retries twice, then shows it)
    if (state === 'busy') { await route.fulfill(problem(503, 'DB_BUSY', 'The database is busy; retry shortly.', { 'retry-after': '2' })); return; }
    // the 403 problem page (sketch core.js C.forbidden)
    if (state === 'forbidden') { await route.fulfill(problem(403, 'FORBIDDEN', 'admins only')); return; }
    const url = new URL(route.request().url());
    // steward serve S5: the Usage page's "By caller" read (`usage?by=serve_key`) in an empty range has no rows
    if (/^\/api\/projects\/[^/]+\/usage$/.test(url.pathname) && url.searchParams.get('by') === 'serve_key') {
      const real = (await (await route.fetch()).json()) as Record<string, unknown>;
      await route.fulfill({ json: { ...real, byServeKey: [] } });
      return;
    }
    await route.fulfill({ json: await emptyFor(route, url.pathname) });
  });
}

/** the page's own reads per screen (the shell's `me` and the live stream stay real) */
export const READS = {
  projects: /^\/api\/projects$/,
  project: /^\/api\/projects\/[^/]+\/keys$/,
  users: /^\/api\/users$/,
  audit: /^\/api\/audit$/,
  runs: /^\/api\/projects\/[^/]+\/(runs|agents)$/,
  trace: /^\/api\/projects\/[^/]+\/runs\/[^/]+\/trace$/,
  sessions: /^\/api\/projects\/[^/]+\/sessions$/,
  errors: /^\/api\/projects\/[^/]+\/errors$/,
  usage: /^\/api\/projects\/[^/]+\/usage$/,
  system: /^\/api\/system$/,
} as const;

/** rewrites a real answer (the drawn extra states that are a change of real data: all unpriced, degraded) */
export async function transform(page: Page, paths: RegExp, fn: (body: never) => unknown): Promise<void> {
  await page.route((u) => paths.test(u.pathname), async (route) => {
    if (route.request().method() !== 'GET') { await route.fallback(); return; }
    // steward serve S5: the Usage page also reads `usage?by=serve_key` ("By caller"), another shape: left as served
    if (new URL(route.request().url()).searchParams.has('by')) { await route.fallback(); return; }
    const real = (await (await route.fetch()).json()) as never;
    await route.fulfill({ json: fn(real) });
  });
}

/** the live stream refused with 503 + Retry-After (the sketch's "live stream lost": "Reconnecting in 8 s") */
export async function liveLost(page: Page, retryAfter = 8): Promise<void> {
  await page.route('**/api/live', (r) => r.fulfill(problem(503, 'LIVE_STREAMS_FULL', 'too many live streams', { 'retry-after': String(retryAfter) })));
}
