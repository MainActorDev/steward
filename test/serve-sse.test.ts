/** steward serve S2 chunk C (plan D18, D22, `references/http-serving.md`): the hand-written SSE writer. A 1 MiB cap on
 *  the server-side buffer closes a stream whose client never reads (forced fill, not a timed window); `: ping` every
 *  15 s (scaled here); `id:` only where the caller puts one, including an id-only block for a stored row boundary. */

import { describe, expect, it, afterEach } from 'vitest';
import net from 'node:net';
import Fastify, { type FastifyInstance } from 'fastify';
import { openSse, SSE_MAX_BUFFER_BYTES, SSE_PING_MS, type SseStream, type SseOptions } from '../src/serve/sse.ts';

const apps: FastifyInstance[] = [];
afterEach(async () => { await Promise.all(apps.splice(0).map((a) => a.close())); });

async function serve(route: (s: SseStream) => void | Promise<void>, o: SseOptions = {}): Promise<{ port: number; streams: SseStream[] }> {
  const app = Fastify({ logger: false });
  apps.push(app);
  const streams: SseStream[] = [];
  app.get('/s', (req, reply) => { const s = openSse(req, reply, o); streams.push(s); void route(s); });
  await app.listen({ host: '127.0.0.1', port: 0 });
  const a = app.server.address();
  return { port: typeof a === 'object' && a ? a.port : 0, streams };
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(cond: () => boolean, ms = 5_000): Promise<void> {
  const end = Date.now() + ms;
  while (!cond()) { if (Date.now() > end) throw new Error('timed out'); await sleep(5); }
}

describe('openSse', () => {
  it('defaults: 1 MiB buffer cap, 15 s ping', () => {
    expect([SSE_MAX_BUFFER_BYTES, SSE_PING_MS]).toEqual([1_048_576, 15_000]);
  });

  it('headers, retry, events with and without id, an id-only block, then end', async () => {
    const { port } = await serve((s) => {
      s.send('run.start', { runId: 'r' }, 1);
      s.send('text.delta', { delta: 'he' });
      s.send('text.delta', { delta: 'llo' });
      s.markId(3);
      s.send('run.end', { ok: true }, 4);
      s.end();
    }, { headers: { 'x-request-id': 'abc' } });
    const res = await fetch(`http://127.0.0.1:${port}/s`);
    expect(res.headers.get('content-type')).toBe('text/event-stream; charset=utf-8');
    expect(res.headers.get('cache-control')).toBe('no-store, no-transform');
    expect(res.headers.get('x-accel-buffering')).toBe('no');
    expect(res.headers.get('x-request-id')).toBe('abc');
    expect(await res.text()).toBe([
      'retry: 3000', '',
      'id: 1', 'event: run.start', 'data: {"runId":"r"}', '',
      'event: text.delta', 'data: {"delta":"he"}', '',
      'event: text.delta', 'data: {"delta":"llo"}', '',
      'id: 3', '',
      'id: 4', 'event: run.end', 'data: {"ok":true}', '', '',
    ].join('\n'));
  });

  it('pings with a comment line on its interval', async () => {
    const { port, streams } = await serve(() => {}, { pingMs: 40 });
    const res = await fetch(`http://127.0.0.1:${port}/s`);
    const reader = res.body!.getReader();
    let text = '';
    while ((text.match(/: ping/g) ?? []).length < 2) text += new TextDecoder().decode((await reader.read()).value);
    streams[0]!.end();
    await reader.cancel();
    expect(text.startsWith('retry: 3000\n\n')).toBe(true);
  });

  it('a client that never reads: the stream is destroyed once its backlog stays past the cap (forced fill; review M2: after the stall window, or at 16 × the cap)', async () => {
    const chunk = 'x'.repeat(64 * 1024);
    let peak = 0;
    const { port, streams } = await serve(async (s) => {
      while (!s.closed) {
        s.send('text.delta', { delta: chunk });
        peak = Math.max(peak, s.bufferedBytes());
        await new Promise((r) => setImmediate(r));
      }
    }, { maxBufferBytes: 256 * 1024, stallMs: 50 });
    const sock = net.connect(port, '127.0.0.1');
    sock.on('error', () => {});
    await new Promise((r) => sock.once('connect', r));
    sock.write('GET /s HTTP/1.1\r\nHost: x\r\n\r\n');
    sock.pause(); // never reads
    await until(() => streams[0]?.closed === true, 10_000);
    expect(streams[0]!.closeReason()).toBe('buffer');
    expect(peak).toBeLessThanOrEqual(16 * 256 * 1024 + 70 * 1024);
    sock.destroy();
  });

  it('a client that goes away closes the stream and stops the ping (no writes after close)', async () => {
    const { port, streams } = await serve(() => {}, { pingMs: 20 });
    const ac = new AbortController();
    const res = await fetch(`http://127.0.0.1:${port}/s`, { signal: ac.signal });
    await res.body!.getReader().read();
    ac.abort();
    await until(() => streams[0]?.closed === true);
    expect(streams[0]!.closeReason()).toBe('client');
    expect(streams[0]!.send('x', {})).toBe(false);
  });
});
