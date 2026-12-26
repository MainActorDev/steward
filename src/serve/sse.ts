/** steward serve — the SSE writer (plan D18, D22; WHATWG HTML §9.2; the Console's live view).
 *
 *  - `send(type, data, id?)` writes one event; `id:` only when given. The run API gives ids at stored-row boundaries
 *    only (see ./coalesce.ts), and `markId(n)` writes an id-only block, which moves the client's last event id without
 *    dispatching an event, so a re-join's `Last-Event-ID` always names a stored row.
 *  - `: ping` every 15 s keeps every hop's idle timer alive; `retry: 3000` first.
 *  - Backpressure (review M2): while the socket wants a drain, new blocks wait in a queue and go out on `'drain'`;
 *    producers that can wait (the replay of stored rows) await `drained()`. The cap (1 MiB) counts the unread backlog
 *    (Node's buffer plus the queue) of a reader that has STALLED: past the cap with no drain for `stallMs` (2 s), or past
 *    16 × the cap at once, the socket is destroyed (`closeReason() === 'buffer'`). A fast reader of a large replay or a
 *    burst is never cut; a client that never reads is (p5: 1.89 MB in 6 s without a cap).
 *  - `Cache-Control: no-store, no-transform` (a proxy that compresses SSE holds events back) and
 *    `X-Accel-Buffering: no` (nginx). */

import type { FastifyReply, FastifyRequest } from 'fastify';

export const SSE_MAX_BUFFER_BYTES = 1_048_576;
export const SSE_PING_MS = 15_000;
export const SSE_RETRY_MS = 3_000;
/** how long a backlog over the cap may wait for a drain before the stream is cut */
export const SSE_STALL_MS = 2_000;
/** a backlog this many times the cap is cut at once (bounded memory whatever the timing) */
export const SSE_HARD_FACTOR = 16;

export interface SseOptions {
  maxBufferBytes?: number;
  pingMs?: number;
  retryMs?: number;
  stallMs?: number;
  /** extra headers (e.g. `x-request-id`), written with the status line */
  headers?: Record<string, string>;
}

export type SseCloseReason = 'end' | 'client' | 'buffer';

export interface SseStream {
  /** false when the stream is closed (nothing written) */
  send(type: string, data: unknown, id?: number): boolean;
  /** an id-only block: the client's last event id becomes `id`, no event fires */
  markId(id: number): boolean;
  /** the unread backlog: the bytes Node still holds for this socket plus the queued blocks */
  bufferedBytes(): number;
  /** true while the unread backlog is over the cap (a producer that can wait should await `drained()`) */
  backlogged(): boolean;
  /** resolves when the backlog is back under the cap (or the stream is closed) */
  drained(): Promise<void>;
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
    if (stall !== null) clearTimeout(stall);
    queue.length = 0;
    queued = 0;
    const w = waiters; waiters = []; for (const fn of w) fn();
    for (const fn of listeners) { try { fn(r); } catch { /* a listener never breaks the stream's own cleanup */ } }
  };
  const stallMs = o.stallMs ?? SSE_STALL_MS;
  const queue: string[] = [];
  let queued = 0;
  let stall: ReturnType<typeof setTimeout> | null = null;
  let waiters: (() => void)[] = [];
  const backlog = (): number => res.writableLength + queued;
  const cut = (): void => { close('buffer'); res.destroy(); };
  const settle = (): void => {
    if (backlog() <= cap) { const w = waiters; waiters = []; for (const fn of w) fn(); }
    if (stall !== null && backlog() <= cap) { clearTimeout(stall); stall = null; }
  };
  const check = (): void => {
    if (reason !== null) return;
    if (backlog() > cap * SSE_HARD_FACTOR) { cut(); return; }
    if (backlog() > cap && stall === null) { stall = setTimeout(() => { stall = null; if (backlog() > cap) cut(); }, stallMs); stall.unref(); }
  };
  const flush = (): void => {
    while (queue.length > 0 && reason === null && !res.writableNeedDrain) {
      const t = queue.shift()!;
      queued -= t.length;
      res.write(t);
    }
    settle();
  };
  res.on('drain', () => { if (stall !== null) { clearTimeout(stall); stall = null; } flush(); check(); });
  const write = (text: string): boolean => {
    if (reason !== null) return false;
    if (queue.length > 0 || res.writableNeedDrain) { queue.push(text); queued += text.length; } else res.write(text);
    check();
    return reason === null;
  };
  const ping = setInterval(() => { write(': ping\n\n'); }, o.pingMs ?? SSE_PING_MS);
  ping.unref();
  req.raw.socket.once('close', () => close('client'));
  res.once('close', () => close('client'));
  write(`retry: ${o.retryMs ?? SSE_RETRY_MS}\n\n`);
  return {
    send: (type, data, id) => write(`${id !== undefined ? `id: ${id}\n` : ''}event: ${type}\ndata: ${JSON.stringify(data)}\n\n`),
    markId: (id) => write(`id: ${id}\n\n`),
    bufferedBytes: backlog,
    backlogged: () => backlog() > cap,
    drained: () => (reason !== null || backlog() <= cap ? Promise.resolve() : new Promise<void>((r) => { waiters.push(r); })),
    get closed() { return reason !== null; },
    closeReason: () => reason,
    onClose: (fn) => { if (reason !== null) fn(reason); else listeners.push(fn); },
    end: () => {
      if (reason !== null) return;
      // what is still queued goes out before the end
      const rest = queue.join('');
      queue.length = 0; queued = 0;
      close('end');
      if (rest !== '') res.write(rest);
      res.end();
    },
  };
}
