import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiProblem, api, loginUrl, parseRetryAfter, safeNext, setUnauthorizedHandler } from './client';
import { fetchBudget, patchBudget } from './queries';

const reply = (status: number, body: unknown, headers: Record<string, string> = {}): Response =>
  new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

describe('api client', () => {
  afterEach(() => { vi.unstubAllGlobals(); setUnauthorizedHandler(null); });

  it('sends writes as application/json with a body (CSRF), reads without one, same-origin credentials', async () => {
    const f = vi.fn(async () => reply(200, { ok: true }));
    vi.stubGlobal('fetch', f);
    await api('/api/projects', { method: 'POST', body: { id: 'a' } });
    await api('/api/sessions/revoke-all', { method: 'POST' });
    await api('/api/projects');
    const calls = f.mock.calls as unknown as [string, RequestInit][];
    expect(calls[0]![1]).toMatchObject({ method: 'POST', credentials: 'same-origin', body: '{"id":"a"}' });
    expect((calls[0]![1].headers as Record<string, string>)['content-type']).toBe('application/json');
    expect(calls[1]![1].body).toBe('{}');
    expect(calls[2]![1].body).toBeUndefined();
    expect((calls[2]![1].headers as Record<string, string>)['content-type']).toBeUndefined();
  });

  it('parses problem JSON with requestId and Retry-After', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => reply(503, { status: 503, code: 'DB_BUSY', detail: 'the database is busy; retry shortly', requestId: 'req-1' }, { 'retry-after': '2' })));
    const err = await api('/api/projects').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiProblem);
    expect(err).toMatchObject({ status: 503, code: 'DB_BUSY', detail: 'the database is busy; retry shortly', requestId: 'req-1', retryAfter: 2 });
  });

  it('a 401 on a session call runs the unauthorized handler once; a sign-in 401 does not', async () => {
    const h = vi.fn();
    setUnauthorizedHandler(h);
    vi.stubGlobal('fetch', vi.fn(async () => reply(401, { status: 401, code: 'UNAUTHENTICATED' })));
    await expect(api('/api/users')).rejects.toMatchObject({ status: 401 });
    expect(h).toHaveBeenCalledTimes(1);
    await expect(api('/api/auth/login', { method: 'POST', body: {}, sessionExpected: false })).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
    expect(h).toHaveBeenCalledTimes(1);
  });

  it('204 resolves undefined; a non-JSON error still becomes a problem with the x-request-id', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => reply(204, null)));
    await expect(api('/api/auth/logout', { method: 'POST' })).resolves.toBeUndefined();
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>bad gateway</html>', { status: 502, headers: { 'x-request-id': 'r9' } })));
    await expect(api('/api/projects')).rejects.toMatchObject({ status: 502, code: 'INTERNAL', requestId: 'r9' });
  });

  it('Retry-After as seconds or an HTTP date', () => {
    expect(parseRetryAfter('10')).toBe(10);
    expect(parseRetryAfter(new Date(61_000).toUTCString(), 1_000)).toBe(60);
    expect(parseRetryAfter(null)).toBeNull();
    expect(parseRetryAfter('soon')).toBeNull();
  });

  it('login URL keeps the page; next never leaves the app', () => {
    expect(loginUrl('/admin/users?x=1', true)).toBe('/login?next=%2Fadmin%2Fusers%3Fx%3D1&expired=1');
    expect(loginUrl('/', false)).toBe('/login');
    expect(safeNext('/admin/audit')).toBe('/admin/audit');
    expect(safeNext('//evil.example')).toBe('/');
    expect(safeNext('https://evil.example')).toBe('/');
    expect(safeNext(undefined)).toBe('/');
  });
});

describe('budget calls (5.3)', () => {
  afterEach(() => { vi.unstubAllGlobals(); });
  it('GET and PATCH /api/projects/:id/budget, the id encoded, limits as the JSON body', async () => {
    const f = vi.fn(async () => reply(200, { softUsd: 40, hardUsd: null }));
    vi.stubGlobal('fetch', f);
    await fetchBudget('a b');
    await patchBudget('a b', { softUsd: 40, hardUsd: null });
    const calls = f.mock.calls as unknown as [string, RequestInit][];
    expect(calls[0]![0]).toBe('/api/projects/a%20b/budget');
    expect(calls[0]![1].method).toBe('GET');
    expect(calls[1]![0]).toBe('/api/projects/a%20b/budget');
    expect(calls[1]![1]).toMatchObject({ method: 'PATCH', body: '{"softUsd":40,"hardUsd":null}' });
  });
});
