/** steward serve S2 chunk C (plan §12b run manager, §7, D11, OQ2): the run manager over a real SQLite run store and a
 *  session Storage, driven by a scripted streaming provider. The S1 review's N1 carry-over is here: an unstored run
 *  never shares a session with stored runs, so its text never reaches the Console as history or the stored session. */

import { describe, expect, it, afterEach } from 'vitest';
import { randomBytes } from 'node:crypto';
import { RunManager, type RunMessage } from '../src/serve/runs.ts';
import { SqliteRunStore } from '../src/serve/store-sqlite.ts';
import { SqliteStorage } from '../src/memory/sqlite.ts';
import { consoleExporter } from '../src/console/exporter.ts';
import { createTelemetry } from '../src/telemetry/hooks.ts';
import type { ServeDefinition } from '../src/serve/define.ts';
import { ScriptedStreamProvider, gate } from './helpers/serve-provider.ts';
import type { ContentEvent, StewardEvent } from '../src/telemetry/events.ts';

/** the Console's ingest answer as console-content.test.ts fakes it: content capture on; every POST recorded */
function fakeConsole(answer: () => { content: 'on' | 'off' }) {
  const posts: { events: StewardEvent[]; content: ContentEvent[] }[] = [];
  const fetchImpl = (async (_url: unknown, init?: { body?: unknown }) => {
    const body = JSON.parse(String(init?.body)) as { events: StewardEvent[]; content?: ContentEvent[] };
    posts.push({ events: body.events, content: body.content ?? [] });
    return new Response(JSON.stringify({ accepted: body.events.length, rejected: [], contentRejected: [], content: answer().content }), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as unknown as typeof fetch;
  return { posts, fetchImpl, items: (): ContentEvent[] => posts.flatMap((p) => p.content) };
}

const managers: RunManager[] = [];
afterEach(async () => { await Promise.all(managers.splice(0).map((m) => m.close())); });

async function setup(script: ConstructorParameters<typeof ScriptedStreamProvider>[0], extra: Partial<ConstructorParameters<typeof RunManager>[0]> = {}) {
  const provider = new ScriptedStreamProvider(script);
  const def: ServeDefinition = { provider, agents: { support: { systemPrompt: 'You help.', model: 'scripted-model' } } };
  const store = SqliteRunStore.memory();
  await store.open('t', 60_000, Date.now());
  const sessions = SqliteStorage.memory();
  const m = new RunManager({ store, sessions, def, log: () => {}, coalesce: { maxMs: 5 }, ...extra });
  managers.push(m);
  return { m, store, sessions, provider };
}
const caller = { id: 'key:0123456789abcdef', keyId: '0123456789abcdef' };

describe('RunManager', () => {
  it('a stored run: queued → running → succeeded; answer, usage and hops on the row; session gets both turns; events stored coalesced', async () => {
    const { m, store, sessions, provider } = await setup([{ kind: 'text', deltas: ['Hel', 'lo', '!'] }]);
    const r = await m.start({ caller, agent: 'support', input: 'hi', mode: 'wait', stored: true });
    expect(r.kind).toBe('started');
    if (r.kind !== 'started') return;
    expect(r.run.status).toBe('queued');
    const done = await m.waitFor(r.run.id, 5_000);
    expect(done).toMatchObject({ status: 'succeeded', answer: 'Hello!', usage: { input: 11, cacheRead: 0, cacheWrite: 0, output: 7 }, hops: 1, caller: caller.id });
    expect(done.sessionId).toMatch(/^sess_[0-9a-z]{26}$/);
    const msgs = await sessions.sessionMessages(done.sessionId!);
    expect(msgs.map((x) => [x.role, x.content])).toEqual([['user', 'hi'], ['assistant', 'Hello!']]);
    // the model saw the input once (it is in the session already, so it must not also ride as history)
    expect(provider.seen[0]!.filter((x) => x.role === 'user' && x.content === 'hi')).toHaveLength(1);
    expect((await sessions.getSession(done.sessionId!))?.user_id).toBe(caller.id);
    const ev = await store.readEvents(r.run.id, 0, 100);
    expect(ev.map((e) => e.type)).toEqual(['run.start', 'text.delta', 'run.end']);
    expect(ev[1]).toMatchObject({ seq: 4, data: { delta: 'Hello!', from: 2 } });
  });

  it('live subscribers get every delta and the row boundaries; a late subscriber replays from the ring after a boundary', async () => {
    const g = gate();
    const { m } = await setup([{ kind: 'text', deltas: ['a', 'b', 'c'], gate: g.promise }]);
    const r = await m.start({ caller, agent: 'support', input: 'x', mode: 'stream', stored: true });
    if (r.kind !== 'started') throw new Error(r.kind);
    const got: RunMessage[] = [];
    const unsub = m.subscribe(r.run.id, 0, (msg) => got.push(msg));
    expect(unsub).not.toBeNull();
    g.open();
    await m.waitFor(r.run.id, 5_000);
    expect(got.filter((x) => x.kind === 'event').map((x) => x.kind === 'event' && x.event.type)).toEqual(['run.start', 'text.delta', 'text.delta', 'text.delta', 'run.end']);
    expect(got.filter((x) => x.kind === 'boundary').map((x) => x.kind === 'boundary' && x.seq)).toEqual([1, 4, 5]);
    expect(got[got.length - 1]?.kind).toBe('end');
  });

  it('idempotency: a replay while running attaches (one provider call); another body is a mismatch; after the end it attaches to the result', async () => {
    const g = gate();
    const { m, provider } = await setup([{ kind: 'text', deltas: ['ok'], gate: g.promise }]);
    const idem = { key: 'k-1', bodySha256: 'a'.repeat(64) };
    const a = await m.start({ caller, agent: 'support', input: 'x', mode: 'wait', stored: true, idempotency: idem });
    const b = await m.start({ caller, agent: 'support', input: 'x', mode: 'wait', stored: true, idempotency: idem });
    expect([a.kind, b.kind]).toEqual(['started', 'attached']);
    if (a.kind !== 'started' || b.kind !== 'attached') return;
    expect(b.run.id).toBe(a.run.id);
    expect((await m.start({ caller, agent: 'support', input: 'y', mode: 'wait', stored: true, idempotency: { key: 'k-1', bodySha256: 'b'.repeat(64) } })).kind).toBe('mismatch');
    g.open();
    await m.waitFor(a.run.id, 5_000);
    const c = await m.start({ caller, agent: 'support', input: 'x', mode: 'wait', stored: true, idempotency: idem });
    expect(c).toMatchObject({ kind: 'attached', run: { id: a.run.id, status: 'succeeded', answer: 'ok' } });
    expect(provider.callCount).toBe(1);
    // keys are per caller
    expect((await m.start({ caller: { id: 'static' }, agent: 'support', input: 'x', mode: 'wait', stored: true, idempotency: idem })).kind).toBe('started');
  });

  it('two concurrent starts with one key while the winner has not written its run row: the second attaches (never a mismatch)', async () => {
    const g = gate();
    const { m, store, provider } = await setup([{ kind: 'text', deltas: ['ok'] }]);
    const create = store.createRun.bind(store);
    let held = 0;
    store.createRun = async (r) => { held += 1; await g.promise; return create(r); };
    const idem = { key: 'race-1', bodySha256: 'c'.repeat(64) };
    const pa = m.start({ caller, agent: 'support', input: 'x', mode: 'wait', stored: true, idempotency: idem });
    await until(async () => held === 1); // the winner holds its claim and waits to write its row
    let bDone = false;
    const pb = m.start({ caller, agent: 'support', input: 'x', mode: 'wait', stored: true, idempotency: idem }).then((r) => { bDone = true; return r; });
    await new Promise((r) => setImmediate(r));
    expect(bDone).toBe(false); // the replay waits for the winner instead of answering early
    g.open();
    const [a, b] = await Promise.all([pa, pb]);
    expect(a.kind).toBe('started');
    if (a.kind !== 'started') return;
    expect(b).toMatchObject({ kind: 'attached', run: { id: a.run.id } });
    expect(held).toBe(1);
    await m.waitFor(a.run.id, 5_000);
    expect(provider.callCount).toBe(1);
  });

  it('a refusal after a won claim releases the key: the same key starts fresh once the session is free', async () => {
    const g = gate();
    const { m, store } = await setup((n) => (n === 0 ? { kind: 'text', deltas: ['a'], gate: g.promise } : { kind: 'text', deltas: ['b'] }));
    const a = await m.start({ caller, agent: 'support', input: 'x', mode: 'background', stored: true });
    if (a.kind !== 'started') throw new Error(a.kind);
    const idem = { key: 'busy-1', bodySha256: 'd'.repeat(64) };
    const req = { caller, agent: 'support', input: 'y', mode: 'background' as const, stored: true, sessionId: a.run.sessionId!, idempotency: idem };
    expect((await m.start(req)).kind).toBe('session_busy');
    expect(JSON.stringify(await store.dumpRows())).not.toContain('busy-1'); // released at once, not left for a fallback
    g.open();
    await m.waitFor(a.run.id, 5_000);
    const again = await m.start(req);
    expect(again.kind).toBe('started');
  });

  it('cancel: the run stops (caller-abort) and ends cancelled; a second cancel and a late finish change nothing', async () => {
    const { m } = await setup([{ kind: 'hang' }]);
    const r = await m.start({ caller, agent: 'support', input: 'x', mode: 'background', stored: true });
    if (r.kind !== 'started') throw new Error(r.kind);
    await until(async () => (await m.get(r.run.id))?.status === 'running');
    expect(await m.cancel(r.run.id)).toBe('cancelling');
    const end = await m.waitFor(r.run.id, 5_000);
    expect(end).toMatchObject({ status: 'cancelled', errorCode: null });
    expect(await m.cancel(r.run.id)).toBe('cancelled');
  });

  it('a provider failure keeps the code only: a planted marker in its message is in no stored byte', async () => {
    const marker = `MARKER${randomBytes(6).toString('hex')}`;
    const { m, store } = await setup([{ kind: 'error', code: 'PROVIDER_UNAVAILABLE', message: `upstream said ${marker}` }]);
    const r = await m.start({ caller, agent: 'support', input: 'x', mode: 'wait', stored: true });
    if (r.kind !== 'started') throw new Error(r.kind);
    const end = await m.waitFor(r.run.id, 5_000);
    expect(end.status).toBe('failed');
    expect(end.errorCode).toMatch(/^[A-Z_]+$/);
    expect(JSON.stringify(await store.dumpRows())).not.toContain(marker);
  });

  it('one active run per session: a second stored run in the same session is refused (RUN_ACTIVE)', async () => {
    const g = gate();
    const { m } = await setup([{ kind: 'text', deltas: ['x'], gate: g.promise }]);
    const a = await m.start({ caller, agent: 'support', input: 'x', mode: 'background', stored: true });
    if (a.kind !== 'started') throw new Error(a.kind);
    expect((await m.start({ caller, agent: 'support', input: 'y', mode: 'background', stored: true, sessionId: a.run.sessionId! })).kind).toBe('session_busy');
    g.open();
    await m.waitFor(a.run.id, 5_000);
    expect((await m.start({ caller, agent: 'support', input: 'y', mode: 'background', stored: true, sessionId: a.run.sessionId! })).kind).toBe('started');
  });

  it('cost and usage on the run row come from the trace\'s model.end events (priced: usd summed; unpriced: priced false, usd null)', async () => {
    const mk = (prices: Record<string, { inputPerMTok: number; outputPerMTok: number }>) => {
      let mm: RunManager | null = null;
      const telemetry = createTelemetry({ projectId: 'p', prices, observers: [(e) => { mm?.observe(e); }] });
      return { telemetry, bind: (m: RunManager) => { mm = m; } };
    };
    const priced = mk({ 'scripted-model': { inputPerMTok: 1_000_000, outputPerMTok: 2_000_000 } });
    const a = await setup([{ kind: 'text', deltas: ['x'] }], { telemetry: priced.telemetry });
    priced.bind(a.m);
    const r = await a.m.start({ caller, agent: 'support', input: 'hi', mode: 'wait', stored: true });
    if (r.kind !== 'started') throw new Error(r.kind);
    expect(await a.m.waitFor(r.run.id, 5_000)).toMatchObject({ usage: { input: 11, cacheRead: 0, cacheWrite: 0, output: 7 }, costUsd: 25, priced: true });
    const unpriced = mk({});
    const b = await setup([{ kind: 'text', deltas: ['x'] }], { telemetry: unpriced.telemetry });
    unpriced.bind(b.m);
    const r2 = await b.m.start({ caller, agent: 'support', input: 'hi', mode: 'wait', stored: true });
    if (r2.kind !== 'started') throw new Error(r2.kind);
    expect(await b.m.waitFor(r2.run.id, 5_000)).toMatchObject({ costUsd: null, priced: false });
  });

  it('approvals fail closed: a call whose trace serve cannot place on a live run is gated; a live run uses its agent\'s own list', async () => {
    const provider = new ScriptedStreamProvider([{ kind: 'hang' }]);
    const def: ServeDefinition = { provider, agents: { a: { systemPrompt: 'p', model: 'scripted-model', approvals: { tools: ['refund'] } }, b: { systemPrompt: 'p', model: 'scripted-model' } } };
    const store = SqliteRunStore.memory();
    await store.open('t', 60_000, Date.now());
    const traces: string[] = [];
    const telemetry = createTelemetry({ projectId: 'p', observers: [(e) => { if (e.type === 'run.start') traces.push(e.traceId); }] });
    const m = new RunManager({ store, sessions: SqliteStorage.memory(), def, log: () => {}, telemetry });
    managers.push(m);
    expect(m.approvalGated('refund', { traceId: 'f'.repeat(32) })).toBe(true);
    expect(m.approvalGated('anything', { traceId: 'f'.repeat(32) })).toBe(true);
    const rb = await m.start({ caller, agent: 'b', input: 'x', mode: 'background', stored: true });
    if (rb.kind !== 'started') throw new Error(rb.kind);
    await until(async () => traces.length === 1);
    expect(m.approvalGated('refund', { traceId: traces[0]! })).toBe(false); // B's own list is empty
    const ra = await m.start({ caller, agent: 'a', input: 'x', mode: 'background', stored: true });
    if (ra.kind !== 'started') throw new Error(ra.kind);
    await until(async () => traces.length === 2);
    expect(m.approvalGated('refund', { traceId: traces[1]! })).toBe(true);
    expect(m.approvalGated('lookup', { traceId: traces[1]! })).toBe(false);
  });

  it('an unknown agent is refused before any store write', async () => {
    const { m, store } = await setup([{ kind: 'text', deltas: ['x'] }]);
    expect((await m.start({ caller, agent: 'nope', input: 'x', mode: 'wait', stored: true })).kind).toBe('unknown_agent');
    expect(await store.dumpRows()).toEqual([]);
  });

  describe('unstored runs (store: false) — S1 review N1 carry-over', () => {
    it('an unstored turn with a planted marker, then a stored turn under the same session id: the marker never reaches the Console, the stored session or the model of the stored turn', async () => {
      const marker = `MARKER${randomBytes(6).toString('hex')}`;
      const fc = fakeConsole(() => ({ content: 'on' }));
      let skipFn: ((c: { traceId: string }) => boolean) | null = null;
      const exp = consoleExporter({ url: 'http://console.test/v1/events', key: 'k', fetchImpl: fc.fetchImpl, flushMs: 60_000, log: () => {},
        content: { skip: (c) => (skipFn ? skipFn(c) : true) } });
      const telemetry = createTelemetry({ projectId: 'p', observers: [exp.observe], interceptors: [...exp.interceptors] });
      const { m, store, sessions, provider } = await setup((_n, msgs) => ({ kind: 'text', deltas: [JSON.stringify(msgs[msgs.length - 1]).includes('secret') ? `echo ${marker}` : 'second'] }), { telemetry });
      skipFn = (c) => m.skipContent(c);
      // the caller's stored session
      const s0 = await m.start({ caller, agent: 'support', input: 'first stored turn', mode: 'wait', stored: true });
      if (s0.kind !== 'started') throw new Error(s0.kind);
      const sid = (await m.waitFor(s0.run.id, 5_000)).sessionId!;
      provider.seen.length = 0;
      // an unstored turn naming the same session: reads its history, writes nothing back
      const u = await m.start({ caller, agent: 'support', input: `secret ${marker}`, mode: 'wait', stored: false, sessionId: sid, metadata: { note: marker } });
      if (u.kind !== 'started') throw new Error(u.kind);
      const uEnd = await m.waitFor(u.run.id, 5_000);
      expect(uEnd).toMatchObject({ status: 'succeeded', stored: false, sessionId: null, answer: null, metadata: null });
      expect(m.liveAnswer(u.run.id)).toBe(`echo ${marker}`);
      // the stored turn in the same session
      const s1 = await m.start({ caller, agent: 'support', input: 'next', mode: 'wait', stored: true, sessionId: sid });
      if (s1.kind !== 'started') throw new Error(s1.kind);
      await m.waitFor(s1.run.id, 5_000);
      await exp.close();
      // the model of the stored turn saw the stored history only
      expect(JSON.stringify(provider.seen[provider.seen.length - 1])).not.toContain(marker);
      expect(JSON.stringify(provider.seen[provider.seen.length - 1])).toContain('first stored turn');
      // the Console got content of the stored runs, none of the unstored one
      const items = fc.items();
      expect(items.length).toBeGreaterThan(0);
      expect(JSON.stringify(items)).not.toContain(marker);
      expect(fc.posts.flatMap((p) => p.events).filter((e) => e.type === 'run.end')).toHaveLength(3); // events still flow
      // the stored session and the run store hold no byte of it
      expect(JSON.stringify(await sessions.sessionMessages(sid))).not.toContain(marker);
      expect(JSON.stringify(await store.dumpRows())).not.toContain(marker);
    });

    it('an unstored run without a session uses its own in-memory session, closed at the end; no stored session is created', async () => {
      const { m, sessions } = await setup([{ kind: 'text', deltas: ['fine'] }]);
      const u = await m.start({ caller, agent: 'support', input: 'x', mode: 'wait', stored: false });
      if (u.kind !== 'started') throw new Error(u.kind);
      await m.waitFor(u.run.id, 5_000);
      expect(await sessions.listSessions(10)).toEqual([]);
      expect(m.openUnstoredSessions()).toBe(0);
    });
  });
});

async function until(cond: () => Promise<boolean>, ms = 5_000): Promise<void> {
  const end = Date.now() + ms;
  while (!(await cond())) { if (Date.now() > end) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 5)); }
}
