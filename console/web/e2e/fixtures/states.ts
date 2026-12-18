/** The drawn states that a seeded server cannot show on demand (phase-3 plan §10.8 G4): `empty`, `loading`, `error`
 *  and the contract's problem answers, stubbed with `page.route()` on the page's own `/api` reads, so no test-only
 *  code ships in the image. Writes and `/api/auth/me` pass through unless a test stubs them itself. */
import type { Page, Route } from '@playwright/test';

export type State = 'normal' | 'empty' | 'loading' | 'error' | 'unavailable' | 'forbidden';
export const REQUEST_ID = 'req_e2e_0b7c1f';

export function problem(status: number, code: string, detail: string, headers: Record<string, string> = {}): Parameters<Route['fulfill']>[0] {
  return {
    status,
    contentType: 'application/problem+json',
    headers: { 'x-request-id': REQUEST_ID, ...headers },
    body: JSON.stringify({ type: 'about:blank', title: code, status, code, detail, requestId: REQUEST_ID }),
  };
}

async function emptyFor(route: Route, path: string): Promise<unknown> {
  if (path === '/api/projects') return { projects: [] };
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
    // the 403 problem page (sketch core.js C.forbidden)
    if (state === 'forbidden') { await route.fulfill(problem(403, 'FORBIDDEN', 'admins only')); return; }
    await route.fulfill({ json: await emptyFor(route, new URL(route.request().url()).pathname) });
  });
}

/** the page's own reads per screen (the shell's `me` and the live stream stay real) */
export const READS = {
  projects: /^\/api\/projects$/,
  project: /^\/api\/projects\/[^/]+\/keys$/,
  users: /^\/api\/users$/,
  audit: /^\/api\/audit$/,
} as const;
