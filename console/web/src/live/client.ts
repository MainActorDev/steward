/** The browser-wide live client (phase-3 plan P26, D9; protocol §9.6). One stream per browser profile for all
 *  projects: the tabs elect a leader with ONE Web Lock named `steward-live`; the leader reads `GET /api/live` with
 *  `fetch()` (status and `Retry-After` visible, unlike `EventSource`) and forwards every event and its own connection
 *  state over ONE `BroadcastChannel('steward-live')`; every tab (the leader too) hands events to its own listener,
 *  which keeps only what it shows. Closing the leader tab releases the lock and another tab takes over.
 *  Reconnects are ours: network end or `bye` `shutdown` → backoff 2, 4, 8 … 60 s; 503 → `Retry-After`; 401 or `bye`
 *  `signed-out` → every tab is told `signed-out` (the app goes to `/login?next=…&expired=1`) and nobody reconnects.
 *  Without Web Locks each tab reads its own stream (the documented fallback, plan §16). */

import { parseRetryAfter } from '@/api/client';
import type { LiveRunsEvent } from '@/api/types';

export const LIVE_NAME = 'steward-live';
export const BACKOFF_MS = [2_000, 4_000, 8_000, 16_000, 32_000, 60_000] as const;

export type LiveEvent =
  | { type: 'hello'; bootId: string; heartbeatMs: number }
  | { type: 'runs'; projects: LiveRunsEvent['projects'] }
  /** 6.2 D12: an approval of these projects was created, decided, cancelled, expired or reported too late */
  | { type: 'approvals'; projects: Record<string, true> }
  | { type: 'signed-out' };

/** `live`: a stream is open; `paused`: the next attempt is at `retryAt` (epoch ms); `connecting`: an attempt is running */
export type LiveState = { status: 'connecting' } | { status: 'live'; since: number } | { status: 'paused'; retryAt: number; reason: 'network' | 'shutdown' | 'busy' } | { status: 'stopped' };

type Wire = { kind: 'event'; event: LiveEvent } | { kind: 'state'; state: LiveState } | { kind: 'state?' } | { kind: 'reconnect' };

export interface LiveEnv {
  fetch: typeof fetch;
  locks: LockManager | null;
  channel: (name: string) => Pick<BroadcastChannel, 'postMessage' | 'close'> & { onmessage: ((ev: MessageEvent) => void) | null };
  now: () => number;
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (t: unknown) => void;
}

export function browserEnv(): LiveEnv {
  return {
    fetch: (...a) => fetch(...a),
    locks: typeof navigator !== 'undefined' && 'locks' in navigator ? navigator.locks : null,
    channel: (name) => new BroadcastChannel(name),
    now: () => Date.now(),
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (t) => clearTimeout(t as ReturnType<typeof setTimeout>),
  };
}

export interface SseMessage { event: string; data: string; id: string | null }

/** Incremental `text/event-stream` parser: feed chunks, get whole messages (comments and `retry:` are ignored). */
export class SseParser {
  private buf = '';
  push(chunk: string): SseMessage[] {
    this.buf += chunk.replace(/\r\n?/g, '\n');
    const out: SseMessage[] = [];
    let i: number;
    while ((i = this.buf.indexOf('\n\n')) >= 0) {
      const block = this.buf.slice(0, i);
      this.buf = this.buf.slice(i + 2);
      let event = 'message';
      let id: string | null = null;
      const data: string[] = [];
      for (const line of block.split('\n')) {
        if (line === '' || line.startsWith(':')) continue;
        const c = line.indexOf(':');
        const field = c < 0 ? line : line.slice(0, c);
        const value = c < 0 ? '' : line.slice(c + 1).replace(/^ /, '');
        if (field === 'event') event = value;
        else if (field === 'data') data.push(value);
        else if (field === 'id') id = value;
      }
      if (data.length) out.push({ event, data: data.join('\n'), id });
    }
    return out;
  }
}

/** the wait before attempt `n` (0-based) after a network end or a `shutdown` */
export function backoffMs(n: number): number { return BACKOFF_MS[Math.min(n, BACKOFF_MS.length - 1)]!; }

export interface LiveClient {
  /** ask the leader to reconnect now (the "Reconnect" button) */
  reconnect(): void;
  stop(): void;
  readonly state: LiveState;
}

export interface LiveOptions {
  url?: string;
  onEvent: (e: LiveEvent) => void;
  onState?: (s: LiveState) => void;
  env?: LiveEnv;
}

export function startLive(o: LiveOptions): LiveClient {
  const env = o.env ?? browserEnv();
  const url = o.url ?? '/api/live';
  const channel = env.channel(LIVE_NAME);
  const abort = new AbortController();
  let state: LiveState = { status: 'connecting' };
  let leader = false;
  let wake: (() => void) | null = null;
  let stopped = false;

  const setState = (s: LiveState, broadcast: boolean): void => {
    state = s;
    o.onState?.(s);
    if (broadcast) channel.postMessage({ kind: 'state', state: s } satisfies Wire);
  };
  const deliver = (e: LiveEvent, broadcast: boolean): void => {
    if (broadcast) channel.postMessage({ kind: 'event', event: e } satisfies Wire);
    o.onEvent(e);
  };

  channel.onmessage = (ev: MessageEvent) => {
    const w = ev.data as Wire;
    if (w.kind === 'event') o.onEvent(w.event);
    else if (w.kind === 'state' && !leader) setState(w.state, false);
    else if (w.kind === 'state?' && leader) channel.postMessage({ kind: 'state', state } satisfies Wire);
    else if (w.kind === 'reconnect' && leader) wake?.();
  };

  /** sleeps until `ms` passed, `reconnect()` or `stop()`; resolves true when woken early */
  const sleep = (ms: number): Promise<boolean> => new Promise((resolve) => {
    const t = env.setTimeout(() => { wake = null; resolve(false); }, ms);
    wake = () => { env.clearTimeout(t); wake = null; resolve(true); };
    abort.signal.addEventListener('abort', () => wake?.(), { once: true });
  });

  /** one connection; returns how it ended */
  const connect = async (): Promise<{ end: 'network' | 'shutdown' } | { end: 'signed-out' } | { end: 'busy'; waitMs: number } | { end: 'stopped' }> => {
    let res: Response;
    try {
      res = await env.fetch(url, { headers: { accept: 'text/event-stream' }, credentials: 'same-origin', cache: 'no-store', signal: abort.signal });
    } catch {
      return abort.signal.aborted ? { end: 'stopped' } : { end: 'network' };
    }
    if (res.status === 401) return { end: 'signed-out' };
    if (res.status === 503 || res.status === 429) return { end: 'busy', waitMs: (parseRetryAfter(res.headers.get('retry-after')) ?? 10) * 1000 };
    if (!res.ok || !res.body) return { end: 'network' };
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    const parser = new SseParser();
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) return { end: 'network' };
        for (const m of parser.push(value)) {
          let data: Record<string, unknown> = {};
          try { data = JSON.parse(m.data) as Record<string, unknown>; } catch { continue; }
          if (m.event === 'hello') {
            setState({ status: 'live', since: env.now() }, true);
            deliver({ type: 'hello', bootId: String(data['bootId'] ?? ''), heartbeatMs: Number(data['heartbeatMs'] ?? 0) }, true);
          } else if (m.event === 'runs') {
            deliver({ type: 'runs', projects: (data['projects'] ?? {}) as LiveRunsEvent['projects'] }, true);
          } else if (m.event === 'approvals') {
            deliver({ type: 'approvals', projects: (data['projects'] ?? {}) as Record<string, true> }, true);
          } else if (m.event === 'bye') {
            void reader.cancel().catch(() => undefined);
            return data['reason'] === 'signed-out' ? { end: 'signed-out' } : { end: 'shutdown' };
          }
        }
      }
    } catch {
      return abort.signal.aborted ? { end: 'stopped' } : { end: 'network' };
    }
  };

  const lead = async (): Promise<void> => {
    leader = true;
    let attempt = 0;
    while (!stopped) {
      setState({ status: 'connecting' }, true);
      const r = await connect();
      if (r.end === 'stopped' || stopped) break;
      if (r.end === 'signed-out') {
        setState({ status: 'stopped' }, true);
        deliver({ type: 'signed-out' }, true);
        break;
      }
      // a stream that reached `hello` starts the backoff over
      if (state.status === 'live') attempt = 0;
      const wait = r.end === 'busy' ? r.waitMs : backoffMs(attempt);
      attempt = r.end === 'busy' ? 0 : attempt + 1;
      setState({ status: 'paused', retryAt: env.now() + wait, reason: r.end === 'busy' ? 'busy' : r.end }, true);
      await sleep(wait);
    }
    leader = false;
  };

  if (env.locks) {
    // the lock is held while `lead` runs; aborting the request (stop) releases it or drops a pending request
    void env.locks.request(LIVE_NAME, { signal: abort.signal }, () => lead()).catch(() => undefined);
    channel.postMessage({ kind: 'state?' } satisfies Wire);
  } else {
    void lead();
  }

  return {
    reconnect() {
      if (leader) wake?.();
      else channel.postMessage({ kind: 'reconnect' } satisfies Wire);
    },
    stop() {
      if (stopped) return;
      stopped = true;
      abort.abort();
      wake?.();
      channel.onmessage = null;
      channel.close();
      setState({ status: 'stopped' }, false);
    },
    get state() { return state; },
  };
}
