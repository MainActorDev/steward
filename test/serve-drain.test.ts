/** steward serve S2 chunk C (plan §12b drain, r3 M4, §15 row "answer parked waits at shutdown"): closing the server
 *  stops admitting (503 SERVE_DRAINING), answers parked waiters 503 + Retry-After + Connection: close, ends streams
 *  with run.status, lets runs finish for drainMs, then aborts the rest: stored → interrupted (SERVE_RESTARTED,
 *  resumable), unstored → failed SERVE_RESTARTED. Never cancelled. Scaled drain windows, gates instead of sleeps. */

import { describe, expect, it, afterEach } from 'vitest';
import { request, Agent } from 'node:http';
import { closeServeApps, serveApp, sse, until } from './helpers/serve-app.ts';
import { gate } from './helpers/serve-provider.ts';

afterEach(closeServeApps);

const body = { agent: 'support', input: 'x' } as const;

/** a raw request that reports its status, headers and body even when the server sends Connection: close; it asks for
 *  keep-alive, so a `connection: close` in the answer is the server's own decision */
function raw(base: string, method: string, path: string, payload?: unknown): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; text: string }> {
  return new Promise((resolve, reject) => {
    const u = new URL(path, base);
    const data = payload === undefined ? undefined : JSON.stringify(payload);
    const agent = new Agent({ keepAlive: true });
    const r = request({ host: u.hostname, port: u.port, path: u.pathname + u.search, method, agent,
      headers: { authorization: 'Bearer a', ...(data !== undefined ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) } : {}) } }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (c: string) => { text += c; });
      res.on('end', () => { agent.destroy(); resolve({ status: res.statusCode ?? 0, headers: res.headers, text }); });
      res.on('error', reject);
    });
    r.on('error', reject);
    if (data !== undefined) r.write(data);
    r.end();
  });
}

describe('shutdown drain', () => {
  it('parked waiters (a wait create and GET …/wait) answer 503 SERVE_DRAINING + Retry-After + Connection: close at once', async () => {
    const { base, call, http, limits } = await serveApp([{ kind: 'hang' }, { kind: 'hang' }], { routes: { drainMs: 200 } });
    const bg = await call('POST', '/v1/runs', 'a', { ...body, mode: 'background' });
    const parkedGet = raw(base, 'GET', `/v1/runs/${bg.json['run'].id}/wait?timeoutMs=50000`);
    const parkedCreate = raw(base, 'POST', '/v1/runs', { ...body, mode: 'wait' });
    await until(() => limits.counts().waiters === 2);
    const t0 = Date.now();
    const closing = http.close();
    for (const r of [await parkedGet, await parkedCreate]) {
      expect([r.status, r.headers['retry-after'], r.headers['connection']]).toEqual([503, '1', 'close']);
      expect(JSON.parse(r.text)).toMatchObject({ code: 'SERVE_DRAINING' });
    }
    expect(Date.now() - t0).toBeLessThan(150); // answered at drain start, not after the drain window
    await closing;
  });

  it('during the drain window new creates and joins get 503 SERVE_DRAINING; a run that finishes in the window succeeds', async () => {
    const g = gate();
    const { base, call, http, store } = await serveApp([{ kind: 'text', deltas: ['done'], gate: g.promise }], { routes: { drainMs: 5_000 } });
    const bg = await call('POST', '/v1/runs', 'a', { ...body, mode: 'background' });
    const id = bg.json['run'].id as string;
    const closing = http.close();
    let refused: { status: number; text: string } | null = null;
    await until(async () => { refused = await raw(base, 'POST', '/v1/runs', { ...body, mode: 'background' }).catch(() => null); return refused?.status === 503; });
    expect(JSON.parse(refused!.text)).toMatchObject({ code: 'SERVE_DRAINING' });
    expect((await raw(base, 'GET', `/v1/runs/${id}/events`)).status).toBe(503);
    expect((await raw(base, 'GET', '/readyz')).status).toBe(503);
    const other = await raw(base, 'POST', '/v1/sessions', { agent: 'support' }); // every /v1 route, not only creates
    expect([other.status, JSON.parse(other.text).code, other.headers['connection']]).toEqual([503, 'SERVE_DRAINING', 'close']);
    expect((await raw(base, 'GET', '/healthz')).status).toBe(200);
    g.open();
    await closing;
    expect((await store.getRun(id))?.status).toBe('succeeded');
  });

  it('runs still going at the end of the window: stored → interrupted SERVE_RESTARTED (resumable), unstored → failed SERVE_RESTARTED; never cancelled', async () => {
    const { call, base, http, store, limits, m } = await serveApp([{ kind: 'hang' }, { kind: 'hang' }], { routes: { drainMs: 50 } });
    const stored = await call('POST', '/v1/runs', 'a', { ...body, mode: 'background' });
    const unstored = raw(base, 'POST', '/v1/runs', { ...body, mode: 'wait', store: false });
    await until(() => limits.counts().waiters === 1);
    await http.close();
    expect((await unstored).status).toBe(503);
    const s = await store.getRun(stored.json['run'].id);
    expect([s?.status, s?.errorCode, s?.endedAt, s?.stopReason]).toEqual(['interrupted', 'SERVE_RESTARTED', null, 'restarted']);
    const all = (await store.listRuns('key:aaaaaaaaaaaaaaaa', { limit: 10 })).runs;
    const u = all.find((r) => !r.stored);
    expect([u?.status, u?.errorCode]).toEqual(['failed', 'SERVE_RESTARTED']);
    expect(all.some((r) => r.status === 'cancelled')).toBe(false);
    expect(m.isLive(stored.json['run'].id)).toBe(false);
    expect(m.isSessionBusy(s!.sessionId!)).toBe(false);
  });

  it('an open stream gets run.status then closes at drain start', async () => {
    const { base, call, http, limits } = await serveApp([{ kind: 'hang' }], { routes: { drainMs: 100 } });
    const bg = await call('POST', '/v1/runs', 'a', { ...body, mode: 'background' });
    const stream = raw(base, 'GET', `/v1/runs/${bg.json['run'].id}/events`);
    await until(() => limits.counts().streams === 1);
    const t0 = Date.now();
    const closing = http.close();
    const r = await stream;
    expect(Date.now() - t0).toBeLessThan(90);
    const ev = sse(r.text).filter((b) => b.event);
    expect(ev.at(-1)).toMatchObject({ event: 'run.status', data: { status: 'running', draining: true } });
    await closing;
  });
});
