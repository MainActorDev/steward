/** steward serve, review M2: the SSE writer's 1 MiB cap is for readers that stall, not for large answers. An ended run
 *  with ~3 MB of stored events could never be re-joined: the replay wrote 500 rows at once, passed the cap before the
 *  socket could flush and was cut with no event (probe p12). The replay now waits for the reader; a client that never
 *  reads is still cut once its backlog passes the cap. */

import { describe, expect, it, afterEach } from 'vitest';
import net from 'node:net';
import { closeServeApps, serveApp, sse, until } from './helpers/serve-app.ts';

afterEach(closeServeApps);

const DELTA = 'z'.repeat(3_000);

describe('review M2: SSE backpressure', () => {
  it('a fast reader re-joins an ended run with ~3 MB of stored events and gets every event and run.end', async () => {
    const app = await serveApp([{ kind: 'text', deltas: Array.from({ length: 1_000 }, () => DELTA) }]);
    const w = await app.call('POST', '/v1/runs', 'a', { agent: 'support', input: 'big', mode: 'wait' });
    const id = w.json['run'].id as string;
    expect(w.json['run'].answer.length).toBe(3_000_000);
    await until(() => !app.m.isLive(id));
    const r = await fetch(`${app.base}/v1/runs/${id}/events`, { headers: { authorization: 'Bearer a' } });
    expect(r.status).toBe(200);
    const blocks = sse(await r.text());
    const text = blocks.filter((b) => b.event === 'text.delta').map((b) => (b.data as { delta: string }).delta).join('');
    expect(text.length).toBe(3_000_000);
    expect(blocks.some((b) => b.event === 'run.end')).toBe(true);
  });

  it('a client that never reads the replay is cut once its backlog passes the cap; its stream slot is freed', async () => {
    // 12 MB: more than the kernel's socket buffers on a loopback link absorb (the probe saw ~6 MB), so Node holds the rest
    const app = await serveApp([{ kind: 'text', deltas: Array.from({ length: 1_500 }, () => 'z'.repeat(8_000)) }], { routes: { sseStallMs: 50 } });
    const w = await app.call('POST', '/v1/runs', 'a', { agent: 'support', input: 'big', mode: 'wait' });
    const id = w.json['run'].id as string;
    await until(() => !app.m.isLive(id));
    const sock = net.connect(Number(new URL(app.base).port), '127.0.0.1');
    sock.on('error', () => {});
    await new Promise((r) => sock.once('connect', r));
    sock.write(`GET /v1/runs/${id}/events HTTP/1.1\r\nHost: x\r\nAuthorization: Bearer a\r\n\r\n`);
    sock.pause(); // never reads
    let closed = false;
    sock.once('close', () => { closed = true; });
    await until(() => app.limits.counts().streams === 1);
    // the server gives up on the stalled reader: its slot is freed while the client still has not read
    await until(() => app.limits.counts().streams === 0, 15_000);
    // reading now: what arrives is what was in flight, cut short — no run.end, far less than the 12 MB replay
    let got = '';
    sock.on('data', (b: Buffer) => { got += b.toString('latin1'); });
    sock.resume();
    await until(() => closed, 15_000);
    expect(got).not.toContain('event: run.end');
    expect(got.length).toBeLessThan(12_000_000);
  });
});
