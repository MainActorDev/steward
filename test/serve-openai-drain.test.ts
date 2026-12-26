/** steward serve S3 chunk B: the shutdown drain as an OpenAI client sees it (plan §12b drain, §6.3 errors). Parked plain
 *  creates answer 503 `server_shutting_down` at drain start; every adapter path refuses in OpenAI's error shape during
 *  the window; an open stream is not cut at drain start: its run finishes (`response.completed`) or is interrupted at
 *  the window's end (`response.incomplete`, `steward.stopReason: 'restarted'`). Gates, no sleeps. */

import { describe, expect, it, afterEach } from 'vitest';
import OpenAI from 'openai';
import { closeServeApps, serveApp, until, type ServeApp } from './helpers/serve-app.ts';
import { gate } from './helpers/serve-provider.ts';

afterEach(closeServeApps);

const client = (app: ServeApp) => new OpenAI({ apiKey: 'a', baseURL: `${app.base}/v1`, maxRetries: 0 });
type Ev = { type: string; sequence_number: number; response?: Record<string, unknown> };

describe('the drain, OpenAI-shaped', () => {
  it('a parked plain create answers 503 server_shutting_down at drain start (the client\'s own error class), Retry-After and Connection: close', async () => {
    const app = await serveApp([{ kind: 'hang' }], { openaiRoutes: true, routes: { drainMs: 200 } });
    const parked = fetch(`${app.base}/v1/responses`, { method: 'POST', headers: { authorization: 'Bearer a', 'content-type': 'application/json' }, body: JSON.stringify({ model: 'support', input: 'x' }) });
    await until(() => app.limits.counts().waiters === 1);
    const t0 = Date.now();
    const closing = app.http.close();
    const r = await parked;
    expect(Date.now() - t0).toBeLessThan(150);
    expect([r.status, r.headers.get('retry-after'), r.headers.get('connection'), r.headers.get('content-type')]).toEqual([503, '1', 'close', 'application/json; charset=utf-8']);
    expect(await r.json()).toEqual({ error: { message: 'The server is shutting down; retry on another instance.', type: 'server_error', param: null, code: 'server_shutting_down' } });
    await closing;
  });

  it('during the window every adapter path refuses in OpenAI shape; the client raises InternalServerError', async () => {
    const g = gate();
    const app = await serveApp([{ kind: 'text', deltas: ['done'], gate: g.promise }], { openaiRoutes: true, routes: { drainMs: 5_000 } });
    const bg = await client(app).responses.create({ model: 'support', input: 'x', background: true });
    const closing = app.http.close();
    let refused: unknown = null;
    await until(async () => { refused = await client(app).responses.create({ model: 'support', input: 'y' }).then(() => null, (e: unknown) => e); return (refused as { status?: number } | null)?.status === 503; });
    expect([(refused as object).constructor.name, (refused as { code?: string }).code, (refused as { type?: string }).type]).toEqual(['InternalServerError', 'server_shutting_down', 'server_error']);
    const models = await client(app).models.list().then(() => null, (e: unknown) => e as { status?: number; code?: string });
    expect([models?.status, models?.code]).toEqual([503, 'server_shutting_down']);
    g.open();
    await closing;
    expect((await app.store.getRun(bg.id))?.status).toBe('succeeded');
  });

  it('an open stream is not cut at drain start: a run that finishes in the window ends response.completed', async () => {
    const g = gate();
    const app = await serveApp([{ kind: 'text', deltas: ['fin', 'ished'], gate: g.promise }], { openaiRoutes: true, routes: { drainMs: 5_000 } });
    const st = await client(app).responses.create({ model: 'support', input: 'x', stream: true });
    const ev: Ev[] = [];
    let closing: Promise<unknown> | null = null;
    for await (const e of st) {
      ev.push(e as Ev);
      if ((e as Ev).type === 'response.in_progress') { closing = app.http.close(); await until(() => app.runRoutes.isDraining()); g.open(); }
    }
    await closing;
    expect(ev.at(-1)?.type).toBe('response.completed');
    expect(ev.filter((e) => e.type === 'response.output_text.delta').length).toBe(2);
  });

  it('a stream whose run outlives the window ends response.incomplete with steward.stopReason restarted (reason null)', async () => {
    const app = await serveApp([{ kind: 'hang' }], { openaiRoutes: true, routes: { drainMs: 50 } });
    const st = await client(app).responses.create({ model: 'support', input: 'x', stream: true });
    const ev: Ev[] = [];
    let closing: Promise<unknown> | null = null;
    for await (const e of st) {
      ev.push(e as Ev);
      if ((e as Ev).type === 'response.in_progress') closing = app.http.close();
    }
    await closing;
    expect(ev.map((e) => e.type)).toEqual(['response.created', 'response.in_progress', 'response.incomplete']);
    expect(ev.at(-1)!.response).toMatchObject({ status: 'incomplete', incomplete_details: { reason: null }, steward: { stopReason: 'restarted' } });
    expect((await app.store.getRun(String(ev[0]!.response!['id'])))?.status).toBe('interrupted');
  });
});
