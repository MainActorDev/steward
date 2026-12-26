/** steward serve — the SSE writer (plan D18, D22; WHATWG HTML §9.2; the Console's live view).
 *
 *  - `send(type, data, id?)` writes one event; `id:` only when given. The run API gives ids at stored-row boundaries
 *    only (see ./coalesce.ts), and `markId(n)` writes an id-only block, which moves the client's last event id without
 *    dispatching an event, so a re-join's `Last-Event-ID` always names a stored row.
 *  - `: ping` every 15 s keeps every hop's idle timer alive; `retry: 3000` first.
 *  - The server-side buffer is capped (1 MiB): a client that never reads would otherwise grow Node's write buffer
 *    without bound (p5: 1.89 MB in 6 s). Past the cap the socket is destroyed (`closeReason() === 'buffer'`).
 *  - `Cache-Control: no-store, no-transform` (a proxy that compresses SSE holds events back) and
 *    `X-Accel-Buffering: no` (nginx). */

import type { FastifyReply, FastifyRequest } from 'fastify';

export const SSE_MAX_BUFFER_BYTES = 1_048_576;
export const SSE_PING_MS = 15_000;
export const SSE_RETRY_MS = 3_000;

export interface SseOptions {
  maxBufferBytes?: number;
  pingMs?: number;
  retryMs?: number;
  /** extra headers (e.g. `x-request-id`), written with the status line */
  headers?: Record<string, string>;
}

export type SseCloseReason = 'end' | 'client' | 'buffer';

export interface SseStream {
  /** false when the stream is closed (nothing written) */
  send(type: string, data: unknown, id?: number): boolean;
  /** an id-only block: the client's last event id becomes `id`, no event fires */
  markId(id: number): boolean;
  /** the bytes Node still holds for this socket */
  bufferedBytes(): number;
  readonly closed: boolean;
  closeReason(): SseCloseReason | null;
  onClose(fn: (reason: SseCloseReason) => void): void;
  /** finish the answer */
  end(): void;
}

export function openSse(req: FastifyRequest, reply: FastifyReply, o: SseOptions = {}): SseStream {
  const cap = o.maxBufferBytes ?? SSE_MAX_BUFFER_BYTES;
  const res = reply.raw;
  reply.hijack();
  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-store, no-transform',
    'x-accel-buffering': 'no',
    connection: 'keep-alive',
    ...(o.headers ?? {}),
  });
  let reason: SseCloseReason | null = null;
  const listeners: ((r: SseCloseReason) => void)[] = [];
  const close = (r: SseCloseReason): void => {
    if (reason !== null) return;
    reason = r;
    clearInterval(ping);
    for (const fn of listeners) { try { fn(r); } catch { /* a listener never breaks the stream's own cleanup */ } }
  };
  const write = (text: string): boolean => {
    if (reason !== null) return false;
    res.write(text);
    if (res.writableLength > cap) {
      close('buffer');
      res.destroy();
      return false;
    }
    return true;
  };
  const ping = setInterval(() => { write(': ping\n\n'); }, o.pingMs ?? SSE_PING_MS);
  ping.unref();
  req.raw.socket.once('close', () => close('client'));
  res.once('close', () => close('client'));
  write(`retry: ${o.retryMs ?? SSE_RETRY_MS}\n\n`);
  return {
    send: (type, data, id) => write(`${id !== undefined ? `id: ${id}\n` : ''}event: ${type}\ndata: ${JSON.stringify(data)}\n\n`),
    markId: (id) => write(`id: ${id}\n\n`),
    bufferedBytes: () => res.writableLength,
    get closed() { return reason !== null; },
    closeReason: () => reason,
    onClose: (fn) => { if (reason !== null) fn(reason); else listeners.push(fn); },
    end: () => { if (reason !== null) return; close('end'); res.end(); },
  };
}
