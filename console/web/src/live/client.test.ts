import { describe, expect, it } from 'vitest';
import { backoffMs, SseParser, startLive, type LiveEnv, type LiveEvent, type LiveState } from './client';

// ---------------------------------------------------------------------------------------------- fakes
/** one browser profile: a lock manager and a broadcast bus shared by its tabs */
function profile(opts: { locks?: boolean } = {}) {
  const queue: { run: () => Promise<unknown>; signal?: AbortSignal; resolve: (v: unknown) => void; reject: (e: unknown) => void }[] = [];
  let held = false;
  const pump = (): void => {
    if (held) return;
    const next = queue.shift();
    if (!next) return;
    held = true;
    void next.run().then(next.resolve, next.reject).finally(() => { held = false; pump(); });
  };
  const locks = {
    request(_name: string, o: { signal?: AbortSignal }, cb: () => Promise<unknown>) {
      return new Promise((resolve, reject) => {
        const item = { run: cb, signal: o.signal, resolve, reject };
        o.signal?.addEventListener('abort', () => { const i = queue.indexOf(item); if (i >= 0) { queue.splice(i, 1); reject(new DOMException('aborted', 'AbortError')); } });
        queue.push(item);
        pump();
      });
    },
  } as unknown as LockManager;
  const members = new Set<{ onmessage: ((ev: MessageEvent) => void) | null }>();
  const channel = () => {
    const ch = {
      onmessage: null as ((ev: MessageEvent) => void) | null,
      postMessage(data: unknown) {
        const copy = structuredClone(data);
        for (const m of members) if (m !== ch) queueMicrotask(() => m.onmessage?.({ data: copy } as MessageEvent));
      },
      close() { members.delete(ch); },
    };
    members.add(ch);
    return ch;
  };
  return { locks: opts.locks === false ? null : locks, channel };
}

/** a controllable server: each fetch gets the next scripted answer */
type Answer = { status: number; headers?: Record<string, string>; chunks?: string[]; hang?: boolean };
function server(answers: Answer[]) {
  const calls: number[] = [];
  const open: ReadableStreamDefaultController<Uint8Array>[] = [];
  const fetchFn = (async (_url: string, init?: RequestInit) => {
    calls.push(calls.length);
    const a = answers.shift() ?? { status: 200, hang: true, chunks: [] };
    if (a.status !== 200) return new Response(JSON.stringify({ code: 'X', status: a.status }), { status: a.status, headers: a.headers ?? {} });
    const enc = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        open.push(c);
        for (const ch of a.chunks ?? []) c.enqueue(enc.encode(ch));
        if (!a.hang) c.close();
        init?.signal?.addEventListener('abort', () => { try { c.error(new DOMException('aborted', 'AbortError')); } catch { /* closed */ } });
      },
    });
    return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  }) as typeof fetch;
  return { fetchFn, calls, open };
}

function clock() {
  let now = 1_000_000;
  const timers: { at: number; fn: () => void; id: number }[] = [];
  let id = 0;
  return {
    now: () => now,
    setTimeout: (fn: () => void, ms: number) => { timers.push({ at: now + ms, fn, id: ++id }); return id; },
    clearTimeout: (t: unknown) => { const i = timers.findIndex((x) => x.id === t); if (i >= 0) timers.splice(i, 1); },
    pending: () => timers.map((t) => t.at - now),
    async advance(ms: number) {
      now += ms;
      for (const t of [...timers].sort((a, b) => a.at - b.at)) if (t.at <= now) { timers.splice(timers.indexOf(t), 1); t.fn(); }
      await settle();
    },
  };
}

const settle = async (): Promise<void> => { for (let i = 0; i < 30; i++) await new Promise((r) => setTimeout(r, 0)); };
const HELLO = 'id: b-1\nevent: hello\ndata: {"bootId":"b","heartbeatMs":25000}\n\n';
const runs = (p: Record<string, string[] | null>, n = 2): string => `id: b-${n}\nevent: runs\ndata: ${JSON.stringify({ projects: p })}\n\n`;

function tab(p: ReturnType<typeof profile>, srv: ReturnType<typeof server>, clk: ReturnType<typeof clock>) {
  const events: LiveEvent[] = [];
  const states: LiveState[] = [];
  const env: LiveEnv = { fetch: srv.fetchFn, locks: p.locks, channel: p.channel as LiveEnv['channel'], now: clk.now, setTimeout: clk.setTimeout, clearTimeout: clk.clearTimeout };
  const c = startLive({ env, onEvent: (e) => events.push(e), onState: (s) => states.push(s) });
  return { c, events, states };
}

// ---------------------------------------------------------------------------------------------- tests
describe('SseParser', () => {
  it('parses events split across chunks, skips comments, joins data lines', () => {
    const p = new SseParser();
    expect(p.push('id: b-1\nevent: hel')).toEqual([]);
    expect(p.push('lo\ndata: {"bootId":"b"}\n\n: ping\n\n')).toEqual([{ event: 'hello', data: '{"bootId":"b"}', id: 'b-1' }]);
    expect(p.push('event: runs\r\ndata: {"a":\r\ndata: 1}\r\n\r\n')).toEqual([{ event: 'runs', data: '{"a":\n1}', id: null }]);
  });
});

describe('live client (one Web Lock + one BroadcastChannel per browser, P26)', () => {
  it('three tabs share ONE stream; every tab gets every event', async () => {
    const p = profile(); const clk = clock();
    const srv = server([{ status: 200, hang: true, chunks: [HELLO, runs({ 'support-bot': ['r1'], kb: null })] }]);
    const tabs = [tab(p, srv, clk), tab(p, srv, clk), tab(p, srv, clk)];
    await settle();
    expect(srv.calls.length).toBe(1);
    for (const t of tabs) {
      expect(t.events.map((e) => e.type)).toEqual(['hello', 'runs']);
      expect(t.events[1]).toEqual({ type: 'runs', projects: { 'support-bot': ['r1'], kb: null } });
    }
    expect(tabs[2]!.states.at(-1)?.status).toBe('live');
    for (const t of tabs) t.c.stop();
  });

  it('the approvals event (6.2 D12) reaches every tab with its projects', async () => {
    const p = profile(); const clk = clock();
    const ap = `id: b-3\nevent: approvals\ndata: ${JSON.stringify({ projects: { 'support-bot': true } })}\n\n`;
    const srv = server([{ status: 200, hang: true, chunks: [HELLO, ap] }]);
    const tabs = [tab(p, srv, clk), tab(p, srv, clk)];
    await settle();
    for (const t of tabs) expect(t.events.at(-1)).toEqual({ type: 'approvals', projects: { 'support-bot': true } });
    for (const t of tabs) t.c.stop();
  });

  it('closing the leader hands the stream to another tab', async () => {
    const p = profile(); const clk = clock();
    const srv = server([{ status: 200, hang: true, chunks: [HELLO] }, { status: 200, hang: true, chunks: [HELLO, runs({ a: ['x'] })] }]);
    const a = tab(p, srv, clk); const b = tab(p, srv, clk);
    await settle();
    expect(srv.calls.length).toBe(1);
    a.c.stop();
    await settle();
    expect(srv.calls.length).toBe(2);
    expect(b.events.map((e) => e.type)).toEqual(['hello', 'hello', 'runs']);
    b.c.stop();
  });

  it('401 → every tab is told signed-out and nobody reconnects', async () => {
    const p = profile(); const clk = clock();
    const srv = server([{ status: 401 }]);
    const a = tab(p, srv, clk); const b = tab(p, srv, clk);
    await settle();
    a.c.stop(); b.c.stop();
    await clk.advance(120_000);
    expect(a.events).toEqual([{ type: 'signed-out' }]);
    expect(b.events).toEqual([{ type: 'signed-out' }]);
    expect(srv.calls.length).toBeLessThanOrEqual(2);
  });

  it('bye signed-out ends like 401', async () => {
    const p = profile(); const clk = clock();
    const srv = server([{ status: 200, hang: true, chunks: [HELLO, 'event: bye\ndata: {"reason":"signed-out"}\n\n'] }]);
    const a = tab(p, srv, clk);
    await settle();
    expect(a.events.map((e) => e.type)).toEqual(['hello', 'signed-out']);
    await clk.advance(120_000);
    expect(srv.calls.length).toBe(1);
    a.c.stop();
  });

  it('503 waits Retry-After, then reconnects', async () => {
    const p = profile(); const clk = clock();
    const srv = server([{ status: 503, headers: { 'retry-after': '7' } }, { status: 200, hang: true, chunks: [HELLO] }]);
    const a = tab(p, srv, clk);
    await settle();
    expect(a.c.state).toEqual({ status: 'paused', retryAt: clk.now() + 7000, reason: 'busy' });
    await clk.advance(6_999);
    expect(srv.calls.length).toBe(1);
    await clk.advance(1);
    expect(srv.calls.length).toBe(2);
    expect(a.c.state.status).toBe('live');
    a.c.stop();
  });

  it('network ends back off 2, 4, 8 s (the real next attempt), and a stream that said hello resets it', async () => {
    const p = profile(); const clk = clock();
    const srv = server([{ status: 500 }, { status: 500 }, { status: 500 }, { status: 200, chunks: [HELLO] }, { status: 500 }]);
    const a = tab(p, srv, clk);
    await settle();
    expect(clk.pending()).toEqual([2000]);
    await clk.advance(2000);
    expect(clk.pending()).toEqual([4000]);
    await clk.advance(4000);
    expect(clk.pending()).toEqual([8000]);
    await clk.advance(8000); // 4th: hello, then the stream ends → back to 2 s
    expect(clk.pending()).toEqual([2000]);
    expect(a.c.state).toMatchObject({ status: 'paused', reason: 'network' });
    a.c.stop();
  });

  it('bye shutdown backs off; Reconnect from a follower tab wakes the leader now', async () => {
    const p = profile(); const clk = clock();
    const srv = server([{ status: 200, chunks: [HELLO, 'event: bye\ndata: {"reason":"shutdown"}\n\n'], hang: true }, { status: 200, hang: true, chunks: [HELLO] }]);
    const leader = tab(p, srv, clk); const follower = tab(p, srv, clk);
    await settle();
    expect(follower.c.state).toMatchObject({ status: 'paused', reason: 'shutdown' });
    follower.c.reconnect();
    await settle();
    expect(srv.calls.length).toBe(2);
    expect(follower.c.state.status).toBe('live');
    leader.c.stop(); follower.c.stop();
  });

  it('without Web Locks each tab reads its own stream (fallback)', async () => {
    const p = profile({ locks: false }); const clk = clock();
    const srv = server([{ status: 200, hang: true, chunks: [HELLO] }, { status: 200, hang: true, chunks: [HELLO] }]);
    const a = tab(p, srv, clk); const b = tab(p, srv, clk);
    await settle();
    expect(srv.calls.length).toBe(2);
    a.c.stop(); b.c.stop();
  });

  it('backoff caps at 60 s', () => {
    expect([0, 1, 2, 3, 4, 5, 6, 20].map(backoffMs)).toEqual([2000, 4000, 8000, 16000, 32000, 60000, 60000, 60000]);
  });
});
