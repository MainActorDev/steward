/** Console stage 4.1 (plan 20261219T000000Z-butler-console-v1-phase-4, 11.2-3): content capture — positional model input
 *  (D16), the session prefix, deferred redaction (K3), the size cut (K5), the window rule end to end (D5), sanitising
 *  (D17), hold until ack (D3, K6) and the queue limits (K7). Every assertion reads the bodies a fake Console received. */

import { describe, expect, it } from 'vitest';
import { randomBytes } from 'node:crypto';
import { consoleExporter, type ConsoleExporter, type ConsoleExporterOptions } from '../src/console/exporter.ts';
import { RUN_LISTS_MAX, type ContentOptions } from '../src/console/content.ts';
import { REDACT_WINDOW, sanitizeText } from '../src/console/redact.ts';
import { runLoop, type LoopDeps, type LoopTool } from '../src/loop.ts';
import { MockProvider, type ScriptedTurn } from '../src/provider/mock.ts';
import type { Provider, ProviderMessage, ProviderTool } from '../src/provider/types.ts';
import { createTelemetry, type HookCtx, type Interceptor, type Telemetry } from '../src/telemetry/hooks.ts';
import type { ContentEvent, StewardEvent } from '../src/telemetry/events.ts';
import { SqliteStorage } from '../src/memory/sqlite.ts';
import { spawnTool } from '../src/orchestrate/supervisor.ts';
import { alnum, pem } from './helpers/planted-secrets.ts';

// ------------------------------------------------------------------------------------------------ a fake Console
export interface Post { raw: string; events: StewardEvent[]; content: ContentEvent[] }
export interface Answer { status?: number; content?: 'on' | 'off' | null; contentRejected?: Array<{ index: number; code: string }> }

export function fakeConsole(answer: (p: Post, n: number) => Answer = () => ({ content: 'on' })) {
  const posts: Post[] = [];
  const fetchImpl = (async (_url: unknown, init?: { body?: unknown }) => {
    const raw = String(init?.body);
    const body = JSON.parse(raw) as { events: StewardEvent[]; content?: ContentEvent[] };
    const p: Post = { raw, events: body.events, content: body.content ?? [] };
    posts.push(p);
    const a = answer(p, posts.length);
    const out = { accepted: p.events.length, rejected: [], contentRejected: a.contentRejected ?? [], ...(a.content ? { content: a.content } : {}) };
    return new Response(JSON.stringify(out), { status: a.status ?? 200, headers: { 'content-type': 'application/json' } });
  }) as unknown as typeof fetch;
  return { posts, fetchImpl, items: (): ContentEvent[] => posts.flatMap((p) => p.content) };
}

export function setup(content: true | ContentOptions = true, answer?: (p: Post, n: number) => Answer, extra: Partial<ConsoleExporterOptions> = {}, appInterceptors: Interceptor[] = []) {
  const fc = fakeConsole(answer);
  const logs: string[] = [];
  const exp = consoleExporter({ url: 'http://console.test/v1/events', key: 'k', fetchImpl: fc.fetchImpl, flushMs: 60_000, log: (l) => logs.push(l), content, ...extra });
  const telemetry = createTelemetry({ projectId: 'p', observers: [exp.observe], interceptors: [...appInterceptors, ...exp.interceptors] });
  return { fc, exp, telemetry, logs };
}

/** direct hook calls emit no telemetry, so nothing would carry the first ack: one event + flush puts the state at `on` */
export async function prime(exp: ConsoleExporter): Promise<void> {
  exp.observe({ v: 1, ts: 1, projectId: 'p', traceId: 'a'.repeat(32), spanId: 'e'.repeat(16), runId: 'e'.repeat(16), type: 'tool.end', name: 't', hop: 1, tool: 'x', status: 'ok', argBytes: 1, resultBytes: 1, ms: 1 });
  await exp.flush();
}

const toolCall = (i: number, name = 'echo', args = `{"x":"v${i}"}`): ScriptedTurn => ({ kind: 'assistant', content: null, toolCalls: [{ id: `c${i}`, type: 'function', function: { name, arguments: args } }] });
const echo = (): LoopTool => ({ name: 'echo', description: 'echo', parameters: { type: 'object' }, async execute(a) { return `result:${String(a['x'])}`; } });
const inputs = (items: ContentEvent[]) => items.filter((i) => i.kind === 'model.input');
const bySpan = (items: ContentEvent[]) => {
  const m = new Map<string, ContentEvent[]>();
  for (const i of items) m.set(i.spanId, [...(m.get(i.spanId) ?? []), i]);
  return [...m.values()];
};

/** records every list the provider received */
class Recording implements Provider {
  readonly model = 'mock-model';
  readonly lists: ProviderMessage[][] = [];
  constructor(private readonly inner: Provider, private readonly onCall?: () => void) {}
  async complete(messages: ProviderMessage[], tools: ProviderTool[], opts: Parameters<Provider['complete']>[2]) {
    this.onCall?.();
    this.lists.push(messages.map((m) => ({ ...m })));
    return this.inner.complete(messages, tools, opts);
  }
}

// direct calls into the capture's hook (full control over the lists)
let spanSeq = 0;
const sid = (): string => (++spanSeq).toString(16).padStart(16, '0');
const ctx = (runId: string, sessionId?: string): HookCtx => ({ projectId: 'p', traceId: 'a'.repeat(32), runId, spanId: sid(), hop: 1, signal: new AbortController().signal, deadlineAt: Date.now() + 60_000, ...(sessionId !== undefined ? { sessionId } : {}) });
const msg = (role: ProviderMessage['role'], content: string): ProviderMessage => ({ role, content });
function input(exp: ConsoleExporter, c: HookCtx, messages: ProviderMessage[]): HookCtx {
  const ic = exp.interceptors[0]!;
  void ic.beforeModelCall!(c, { messages, tools: [] });
  return c;
}
const seqsOf = (items: ContentEvent[], spanId: string) => inputs(items).filter((i) => i.spanId === spanId).map((i) => i.seq);

describe('model input by position (D16, M3)', () => {
  it('first call stores system + user; the second only the assistant and tool messages, seq = index in the sent list, with a prefix item', async () => {
    const { exp, telemetry, fc } = setup();
    await runLoop('sys', 'hello', { provider: new MockProvider([toolCall(1), { kind: 'assistant', content: 'done' }]), tools: [echo()], telemetry });
    await exp.close();
    const spans = bySpan(fc.items().filter((i) => i.kind.startsWith('model.input')));
    expect(spans).toHaveLength(2);
    expect(spans[0]!.map((i) => [i.kind, i.seq, i.role, i.text])).toEqual([['model.input', 0, 'system', 'sys'], ['model.input', 1, 'user', 'hello']]);
    expect(spans[1]!.map((i) => [i.kind, i.seq, i.role])).toEqual([['model.input.prefix', 0, undefined], ['model.input', 2, 'assistant'], ['model.input', 3, 'tool']]);
    const [prefix, asst, tool] = spans[1]!;
    expect(prefix).toMatchObject({ text: '', prefixCount: 2, prefixSpanId: spans[0]![0]!.spanId, prefixRunId: spans[0]![0]!.runId });
    expect(asst!.toolCalls).toEqual([{ id: 'c1', name: 'echo', arguments: '{"x":"v1"}' }]);
    expect(tool).toMatchObject({ toolCallId: 'c1', text: 'result:v1' });
    const outputs = fc.items().filter((i) => i.kind === 'model.output');
    expect(outputs.map((o) => [o.seq, o.role, o.text])).toEqual([[0, 'assistant', ''], [0, 'assistant', 'done']]);
  });

  it("with a trimming app interceptor (r6's shape) every message the provider received is captured at least once", async () => {
    const trimmer: Interceptor = { name: 'app.trim', beforeModelCall: (_c, v) => (v.messages.length > 4 ? { action: 'modify', value: { messages: [v.messages[0]!, ...v.messages.slice(-3)], tools: v.tools } } : { action: 'allow' }) };
    const { exp, telemetry, fc } = setup(true, undefined, {}, [trimmer]);
    const provider = new Recording(new MockProvider([toolCall(1), toolCall(2), toolCall(3), { kind: 'assistant', content: 'done' }]));
    await runLoop('sys', 'hello', { provider, tools: [echo()], telemetry });
    await exp.close();
    const key = (role: string, text: string) => `${role}:${text}`;
    const sent = new Set(provider.lists.flat().map((m) => key(m.role, m.content ?? '')));
    const stored = new Set(inputs(fc.items()).map((i) => key(i.role!, i.text)));
    expect([...sent].filter((s) => !stored.has(s))).toEqual([]);
  });

  it('a reordered list is stored again from the first difference', async () => {
    const { exp, fc } = setup();
    await prime(exp);
    const A = msg('user', 'a'); const B = msg('assistant', 'b'); const C = msg('user', 'c'); const S = msg('system', 's');
    const c1 = input(exp, ctx('1'.repeat(16)), [S, A, B, C]);
    const c2 = input(exp, ctx('1'.repeat(16)), [S, B, A, C]);
    await exp.close();
    expect(seqsOf(fc.items(), c1.spanId)).toEqual([0, 1, 2, 3]);
    expect(seqsOf(fc.items(), c2.spanId)).toEqual([1, 2, 3]);
  });

  it('a changed system message is stored on its own; the rest is still compared by position', async () => {
    const { exp, fc } = setup();
    await prime(exp);
    const A = msg('user', 'a'); const B = msg('assistant', 'b');
    input(exp, ctx('2'.repeat(16)), [msg('system', 's1'), A, B]);
    const c2 = input(exp, ctx('2'.repeat(16)), [msg('system', 's2'), A, B, msg('user', 'c')]);
    await exp.close();
    expect(seqsOf(fc.items(), c2.spanId)).toEqual([0, 3]);
    expect(fc.items().find((i) => i.spanId === c2.spanId && i.kind === 'model.input.prefix')).toMatchObject({ prefixCount: 2 });
  });

  it('p11: a 30-turn chat whose system prompt carries the time stores ≤ 150 items, not 1,860', async () => {
    const { exp, telemetry, fc } = setup();
    let history: ProviderMessage[] = [];
    for (let t = 1; t <= 30; t++) {
      const sys = `You are helpful. Now: 2026-12-19T10:${String(t).padStart(2, '0')}`;
      const r = await runLoop(sys, `question ${t}`, { provider: new MockProvider([toolCall(t), { kind: 'assistant', content: `answer ${t}` }]), tools: [echo()], telemetry, history, trace: { sessionId: 'chat' } });
      history = r.messages.slice(1);
    }
    await exp.close();
    const n = inputs(fc.items()).length;
    expect(n).toBeLessThanOrEqual(150);
    expect(n).toBeGreaterThanOrEqual(120);
  });

  it('tool.args equals the arguments the tool received, even when the tool changes its args object (L6)', async () => {
    const { exp, telemetry, fc } = setup();
    let seen = '';
    const mutating: LoopTool = { name: 'echo', description: 'e', parameters: { type: 'object' }, async execute(a) { seen = JSON.stringify(a, null, 2); a['x'] = 'mutated'; a['extra'] = 1; return 'ok'; } };
    await runLoop('s', 'u', { provider: new MockProvider([toolCall(1), { kind: 'assistant', content: 'done' }]), tools: [mutating], telemetry });
    await exp.close();
    const args = fc.items().find((i) => i.kind === 'tool.args')!;
    expect(args.text).toBe(seen);
    expect(args.text).not.toContain('mutated');
    expect(fc.items().find((i) => i.kind === 'tool.result')).toMatchObject({ text: 'ok', seq: 0 });
  });
});

describe('the session prefix (D16)', () => {
  it("a second run of the session with the first run's transcript as history stores only the new user message", async () => {
    const { exp, telemetry, fc } = setup();
    const r1 = await runLoop('sys', 'first', { provider: new MockProvider([toolCall(1), { kind: 'assistant', content: 'one' }]), tools: [echo()], telemetry, trace: { sessionId: 's1' } });
    const history = r1.messages.slice(1);
    const before = fc.items().length;
    await exp.flush();
    const r2 = await runLoop('sys', 'second', { provider: new MockProvider([{ kind: 'assistant', content: 'two' }]), tools: [echo()], telemetry, trace: { sessionId: 's1' }, history });
    await exp.close();
    void before;
    const run2 = fc.items().filter((i) => i.runId !== fc.items()[0]!.runId);
    expect(inputs(run2).map((i) => [i.seq, i.text])).toEqual([[history.length + 1, 'second']]);
    expect(run2.find((i) => i.kind === 'model.input.prefix')).toMatchObject({ prefixCount: history.length + 1 });
    expect(r2.answer).toBe('two');
  });

  it('a compacted history is stored in full; an identical short message at a new position is stored; a run without sessionId stores everything', async () => {
    const { exp, fc } = setup();
    await prime(exp);
    const S = msg('system', 'sys');
    input(exp, ctx('3'.repeat(16), 's2'), [S, msg('user', 'u1'), msg('assistant', 'ok')]);
    const compacted = input(exp, ctx('4'.repeat(16), 's2'), [S, msg('user', 'summary of earlier turns'), msg('assistant', 'ok'), msg('user', 'next')]);
    const shifted = input(exp, ctx('5'.repeat(16), 's2'), [S, msg('user', 'u0'), msg('user', 'summary of earlier turns'), msg('assistant', 'ok')]);
    const noSession = input(exp, ctx('6'.repeat(16)), [S, msg('user', 'u1'), msg('assistant', 'ok')]);
    // the same short messages again, each at a new position: every one is stored (a set of hashes would skip them all)
    input(exp, ctx('a'.repeat(16), 's5'), [S, msg('user', 'u1'), msg('assistant', 'ok')]);
    const moved = input(exp, ctx('b'.repeat(16), 's5'), [S, msg('assistant', 'ok'), msg('user', 'u1'), msg('assistant', 'ok')]);
    await exp.close();
    expect(seqsOf(fc.items(), moved.spanId)).toEqual([1, 2, 3]);
    expect(seqsOf(fc.items(), compacted.spanId)).toEqual([1, 2, 3]);
    expect(seqsOf(fc.items(), shifted.spanId)).toEqual([1, 2, 3]);
    expect(seqsOf(fc.items(), noSession.spanId)).toEqual([0, 1, 2]);
  });

  it('an item rejected in an ack clears the session prefix: the next run stores the history again', async () => {
    let rejectNext = true;
    const { exp, fc } = setup(true, (p) => {
      if (p.content.length > 0 && rejectNext) { rejectNext = false; return { content: 'on', contentRejected: [{ index: 0, code: 'REDACTION_BUSY' }] }; }
      return { content: 'on' };
    });
    await prime(exp);
    const S = msg('system', 'sys'); const H = [msg('user', 'q1'), msg('assistant', 'a1')];
    input(exp, ctx('7'.repeat(16), 's3'), [S, ...H]);
    await exp.flush();
    expect(exp.stats()).toMatchObject({ contentRejected: 1, rejected: 1 });
    const next = input(exp, ctx('8'.repeat(16), 's3'), [S, ...H, msg('user', 'q2')]);
    await exp.close();
    expect(seqsOf(fc.items(), next.spanId)).toEqual([0, 1, 2, 3]);
  });

  it('two parallel runs of one session never skip a message that differs from the other run’s at that position', async () => {
    const { exp, telemetry, fc } = setup();
    const history: ProviderMessage[] = [msg('user', 'q0'), msg('assistant', 'a0')];
    const pa = new Recording(new MockProvider([toolCall(1), { kind: 'assistant', content: 'A done' }]));
    const pb = new Recording(new MockProvider([toolCall(2), toolCall(3), { kind: 'assistant', content: 'B done' }]));
    await Promise.all([
      runLoop('sys', 'from A', { provider: pa, tools: [echo()], telemetry, history, trace: { sessionId: 'par' } }),
      runLoop('sys', 'from B', { provider: pb, tools: [echo()], telemetry, history, trace: { sessionId: 'par' } }),
    ]);
    await exp.close();
    const key = (m: { role: string; content?: string | null; text?: string }) => `${m.role}:${m.content ?? m.text ?? ''}`;
    const stored = new Set(inputs(fc.items()).map((i) => key({ role: i.role!, text: i.text })));
    // every message each run sent that is not a repeat of the other run's message at the same position was captured
    const sent = [...pa.lists, ...pb.lists].flat().map(key);
    const firstOfSession = new Set([key(msg('system', 'sys')), ...history.map(key)]);
    expect(sent.filter((s) => !stored.has(s) && !firstOfSession.has(s))).toEqual([]);
    expect(stored.has('user:from A')).toBe(true);
    expect(stored.has('user:from B')).toBe(true);
  });
});

describe('where the work runs (K3) and what is captured', () => {
  it('the provider call starts before a 50 ms app redact function runs (redaction is deferred)', async () => {
    const order: string[] = [];
    const busy = (ms: number) => { const t = performance.now(); while (performance.now() - t < ms) { /* spin */ } };
    const { exp, telemetry } = setup({ redact: (t) => { order.push('redact'); busy(50); return t; } });
    const provider = new Recording(new MockProvider([{ kind: 'assistant', content: 'done' }]), () => order.push('provider'));
    await runLoop('s', 'u', { provider, tools: [], telemetry });
    await exp.close();
    expect(order[0]).toBe('provider');
    expect(order.filter((o) => o === 'redact').length).toBeGreaterThan(0);
  });

  it('the final-answer call is captured', async () => {
    const { exp, telemetry, fc } = setup();
    const wait: LoopTool = { name: 'wait', description: 'w', parameters: { type: 'object' }, async execute(_a, c) { const at = c.deadlineAt ?? Date.now(); while (Date.now() < at) await new Promise((r) => setTimeout(r, Math.max(1, at - Date.now()))); return 'waited'; } };
    const r = await runLoop('sys', 'go', { provider: new MockProvider([toolCall(1, 'wait', '{}'), { kind: 'assistant', content: 'final words' }]), tools: [wait], telemetry, budget: { wallMs: 600 }, finalAnswer: { reserveMs: 400, prompt: 'Time is up.' } });
    await exp.close();
    expect(r.stopReason).toBe('budget-wall-answered');
    expect(inputs(fc.items()).some((i) => i.text === 'Time is up.')).toBe(true);
    expect(fc.items().some((i) => i.kind === 'model.output' && i.text === 'final words')).toBe(true);
  });

  it('a spawned child has its own list', async () => {
    const storage = SqliteStorage.memory();
    try {
      await storage.createSession({ id: 'parent_1', title: 'p' });
      const { exp, telemetry, fc } = setup();
      const tool = spawnTool({ provider: () => new MockProvider([{ kind: 'assistant', content: 'child done' }]), storage, tools: [], parentSessionId: 'parent_1', telemetry });
      const parent = new MockProvider([
        { kind: 'assistant', content: null, toolCalls: [{ id: 's1', type: 'function', function: { name: 'agent.spawn', arguments: JSON.stringify({ goals: [{ goal: 'a', prompt: 'do a' }, { goal: 'b', prompt: 'do b' }] }) } }] },
        { kind: 'assistant', content: 'all done' },
      ]);
      await runLoop('sup', 'go', { provider: parent, tools: [tool], telemetry, trace: { sessionId: 'parent_1' } });
      await exp.close();
      const runs = new Set(fc.items().map((i) => i.runId));
      expect(runs.size).toBe(3);
      for (const run of runs) {
        const first = inputs(fc.items()).filter((i) => i.runId === run);
        expect(first[0]!.seq, run).toBe(0);
        expect(first.some((i) => i.role === 'user'), run).toBe(true);
      }
    } finally {
      storage.close();
    }
  });

  it("run.end clears the run's list", async () => {
    const { exp, fc } = setup();
    await prime(exp);
    const L = [msg('system', 's'), msg('user', 'u')];
    const run = '9'.repeat(16);
    input(exp, ctx(run), L);
    exp.observe({ v: 1, ts: 1, projectId: 'p', traceId: 'a'.repeat(32), spanId: run, runId: run, type: 'run.end', name: 'agent.run', status: 'ok', hops: 1, ms: 1 });
    const again = input(exp, ctx(run), L);
    await exp.close();
    expect(seqsOf(fc.items(), again.spanId)).toEqual([0, 1]);
  });

  it('LRU caps: the 10,001st run evicts the oldest run’s list, the 1,001st session the oldest session’s', async () => {
    const { exp, fc } = setup(true, undefined, { maxQueue: 100_000 }, []);
    await prime(exp);
    const L = [msg('system', 's'), msg('user', 'u')];
    const runId = (i: number) => i.toString(16).padStart(16, '0');
    for (let i = 1; i <= 10_001; i++) input(exp, ctx(runId(i)), L);
    await exp.flush();
    const evicted = input(exp, ctx(runId(1)), L);
    const kept = input(exp, ctx(runId(10_001)), L);
    for (let i = 1; i <= 1_001; i++) input(exp, ctx(runId(20_000 + i), `sess-${i}`), L);
    await exp.flush();
    const evictedS = input(exp, ctx(runId(40_001), 'sess-1'), L);
    const keptS = input(exp, ctx(runId(40_002), 'sess-1001'), L);
    await exp.close();
    expect(seqsOf(fc.items(), evicted.spanId)).toEqual([0, 1]);
    expect(seqsOf(fc.items(), kept.spanId)).toEqual([]);
    expect(seqsOf(fc.items(), evictedS.spanId)).toEqual([0, 1]);
    expect(seqsOf(fc.items(), keptS.spanId)).toEqual([]);
  }, 60_000);

  it('images become placeholders (D12); the picture bytes never leave the app', async () => {
    const { exp, telemetry, fc } = setup();
    const data = randomBytes(300).toString('base64');
    await runLoop('s', 'look', { provider: new MockProvider([{ kind: 'assistant', content: 'a cat' }]), tools: [], telemetry, images: [{ type: 'image', data, mimeType: 'image/png', name: 'cat.png' }] } as LoopDeps);
    await exp.close();
    const user = inputs(fc.items()).find((i) => i.role === 'user')!;
    expect(user.text).toBe('look\n[image: cat.png]');
    expect(fc.posts.some((p) => p.raw.includes(data))).toBe(false);
  });
});

const ITEM_MAX = 65_536;
const resultScript = (): ScriptedTurn[] => [toolCall(1), { kind: 'assistant', content: 'done' }];
async function toolResultItem(result: string, content: true | ContentOptions = true) {
  const { exp, telemetry, fc } = setup(content);
  const tool: LoopTool = { name: 'echo', description: 'e', parameters: { type: 'object' }, async execute() { return result; } };
  await runLoop('s', 'u', { provider: new MockProvider(resultScript()), tools: [tool], telemetry });
  await exp.close();
  const item = fc.items().find((i) => i.kind === 'tool.result')!;
  const raw = fc.posts.map((p) => p.raw).join('\n');
  return { item, raw, exp, fc };
}
const insideMarker = (t: string) => /\[REDACTED:[a-z_]*$/.test(t);

describe('size cut (K5) and the window rule end to end (D5)', () => {
  it('a 200 KiB result → serialised item ≤ 65,536 B, truncated, bytes = the original size', async () => {
    const big = 'word '.repeat(200 * 1024 / 5);
    const { item } = await toolResultItem(big);
    expect(Buffer.byteLength(JSON.stringify(item))).toBeLessThanOrEqual(ITEM_MAX);
    expect(item.truncated).toBe(true);
    expect(item.bytes).toBe(200 * 1024);
  });

  it.each([
    ['quotes', '"'.repeat(80_000)],
    ['newlines', '\n'.repeat(80_000)],
    ['control characters', '\u0001'.repeat(80_000)],
    ['emoji', '\uD83D\uDE00'.repeat(40_000)],
    ['mixed', 'a"\n\u0002\uD83D\uDE00 '.repeat(15_000)],
  ])('%s: the serialised item fits and holds no lone surrogate', async (_n, text) => {
    const { item } = await toolResultItem(text);
    expect(Buffer.byteLength(JSON.stringify(item))).toBeLessThanOrEqual(ITEM_MAX);
    expect(Buffer.byteLength(JSON.stringify(item))).toBeGreaterThan(ITEM_MAX - 300);
    expect(sanitizeText(item.text).sanitized).toBe(0);
    expect(item.truncated).toBe(true);
  });

  it('a PEM key across the 64 KiB cut never leaves the app', async () => {
    const key = pem(2400);
    const { raw, item } = await toolResultItem(`${'x'.repeat(64 * 1024 - 600)}\n${key}\n tail`);
    expect(raw.includes(key.slice(200, 260))).toBe(false);
    expect(item.text.endsWith('[REDACTED:private_key]') || !item.text.includes('BEGIN')).toBe(true);
  });

  it('an API key across the 64 KiB cut: redacted before the cut, so no prefix of it is posted', async () => {
    const key = ['sk', alnum(40)].join('-');
    const { raw, item } = await toolResultItem(`${'.'.repeat(65_190)}${key}${'.'.repeat(2_000)}`);
    expect(item.truncated).toBe(true);
    expect(raw.includes(key.slice(0, 6))).toBe(false);
  });

  it("r5's shape: four PEM keys, then a quoted password and a card number split by the window edge → neither fragment is posted", async () => {
    const cases = [
      () => { const v = alnum(14); return { s: `"pass${'word'}": "${v}"`, valueAt: 13, cutInside: 25 }; },
      () => ({ s: 'card 4111 1111 1111 1111 ok', valueAt: 5, cutInside: 17 }),
    ];
    for (const mk of cases) {
      const { s, valueAt, cutInside } = mk();
      const fragment = s.slice(valueAt, cutInside);
      const head = Array.from({ length: 4 }, () => pem(2400)).join('\n');
      const fillerLen = REDACT_WINDOW - cutInside - head.length - 1;
      const text = `${head}\n${'word '.repeat(Math.ceil(fillerLen / 5)).slice(0, fillerLen)}${s}${' tail'.repeat(2000)}`;
      const { raw } = await toolResultItem(text);
      expect(raw.includes(fragment), fragment).toBe(false);
    }
  });

  it('the size cut never ends inside a marker (p10 r4: no whitespace, 23-char keys + two U+0001; 20 offsets → 0/20)', async () => {
    let inside = 0;
    for (let k = 0; k < 20; k++) {
      const unit = () => `sk-${alnum(20)}\u0001\u0001`;
      const text = '.'.repeat(k) + '\u0001\u0001' + Array.from({ length: 3000 }, unit).join('');
      const { item } = await toolResultItem(text);
      expect(Buffer.byteLength(JSON.stringify(item))).toBeLessThanOrEqual(ITEM_MAX);
      if (insideMarker(item.text)) inside += 1;
    }
    expect(inside).toBe(0);
  }, 60_000);

  it('U+0000 and a lone surrogate → posted as U+FFFD, sanitized 2, and the item is still redacted', async () => {
    const key = ['sk', alnum(30)].join('-');
    const { item, raw, exp } = await toolResultItem(`a\u0000b ${key} \uD800c`);
    expect(item.text).toBe('a\uFFFDb [REDACTED:api_key] \uFFFDc');
    expect(item).toMatchObject({ sanitized: 2, redactions: 1 });
    expect(raw.includes('\\u0000')).toBe(false);
    expect(raw.includes(key)).toBe(false);
    expect(exp.stats().contentSanitized).toBe(4); // the tool.result item and the same text as the next call's model.input
  });

  it("an app redact function that throws or returns a number drops the item (contentErrors), never sends it unredacted", async () => {
    const secret = `customer-${alnum(20)}`;
    for (const redact of [() => { throw new Error('bug'); }, (() => 7) as unknown as (t: string) => string]) {
      const { exp, telemetry, fc } = setup({ redact });
      const tool: LoopTool = { name: 'echo', description: 'e', parameters: { type: 'object' }, async execute() { return secret; } };
      const r = await runLoop('s', 'u', { provider: new MockProvider(resultScript()), tools: [tool], telemetry });
      await exp.close();
      expect(r.answer).toBe('done');
      expect(fc.posts.some((p) => p.raw.includes(secret))).toBe(false);
      expect(fc.items()).toEqual([]);
      expect(exp.stats().contentErrors).toBeGreaterThan(0);
    }
  });
});

describe('hold until ack (D3, K6) and the queue limits (K7)', () => {
  it('a one-loop script that calls close() right away gets its content posted after the close-time ack says on', async () => {
    const { exp, telemetry, fc } = setup();
    await runLoop('s', 'u', { provider: new MockProvider([{ kind: 'assistant', content: 'done' }]), tools: [], telemetry });
    await exp.close();
    expect(fc.posts[0]!.content).toEqual([]);
    expect(fc.items().map((i) => i.kind)).toEqual(['model.input', 'model.input', 'model.output']);
    expect(exp.stats()).toMatchObject({ contentState: 'on', contentSent: 3, contentHeld: 0, contentQueued: 0 });
  });

  it('a content-only batch is sent with events: []', async () => {
    const { exp, telemetry, fc } = setup();
    await runLoop('s', 'u', { provider: new MockProvider([{ kind: 'assistant', content: 'done' }]), tools: [], telemetry });
    await exp.close();
    expect(fc.posts[1]!.raw.startsWith('{"events":[],"content":[')).toBe(true);
    expect(exp.stats()).toMatchObject({ batches: 1, contentBatches: 1 });
  });

  it('hold → on releases in order', async () => {
    const { exp, telemetry, fc } = setup();
    await runLoop('s', 'u1', { provider: new MockProvider([toolCall(1), { kind: 'assistant', content: 'done' }]), tools: [echo()], telemetry });
    await exp.flush(); // drain → held; the events' ack says on → released
    expect(fc.items().map((i) => `${i.kind}:${i.seq}`)).toEqual([
      'model.input:0', 'model.input:1', 'model.output:0', 'tool.args:0', 'tool.result:0', 'model.input.prefix:0', 'model.input:2', 'model.input:3', 'model.output:0',
    ]);
    await exp.close();
  });

  it('→ off discards the hold and stops capturing: the app function is never called again', async () => {
    let calls = 0;
    const { exp, telemetry, fc } = setup({ redact: (t) => { calls += 1; return t; } }, () => ({ content: 'off' }));
    await runLoop('s', 'u', { provider: new MockProvider([{ kind: 'assistant', content: 'done' }]), tools: [], telemetry });
    await exp.flush();
    expect(exp.stats()).toMatchObject({ contentState: 'off', contentHeld: 0, contentSkipped: 3, contentDropped: 0 });
    const before = calls;
    await runLoop('s', 'u', { provider: new MockProvider([toolCall(1), { kind: 'assistant', content: 'done' }]), tools: [echo()], telemetry });
    await exp.close();
    expect(calls).toBe(before);
    expect(fc.items()).toEqual([]);
  });

  it('→ unsupported (an answer without `content`) discards, stops and logs once', async () => {
    const { exp, telemetry, fc, logs } = setup(true, () => ({ content: null }));
    for (let i = 0; i < 3; i++) {
      await runLoop('s', 'u', { provider: new MockProvider([{ kind: 'assistant', content: 'done' }]), tools: [], telemetry });
      await exp.flush();
    }
    await exp.close();
    expect(fc.posts.length).toBe(3);
    expect(fc.items()).toEqual([]);
    expect(logs.filter((l) => l.includes('does not store run content'))).toHaveLength(1);
    expect(exp.stats().contentState).toBe('unsupported');
  });

  it('the state is re-read on every ack: an admin turning content on later is honoured from the next call', async () => {
    let on = false;
    const { exp, telemetry, fc } = setup(true, () => ({ content: on ? 'on' : 'off' }));
    await runLoop('s', 'before', { provider: new MockProvider([{ kind: 'assistant', content: 'x' }]), tools: [], telemetry });
    await exp.flush();
    on = true;
    await runLoop('s', 'while off', { provider: new MockProvider([{ kind: 'assistant', content: 'y' }]), tools: [], telemetry });
    await exp.flush(); // this ack says on
    await runLoop('s', 'after', { provider: new MockProvider([{ kind: 'assistant', content: 'z' }]), tools: [], telemetry });
    await exp.close();
    expect(fc.items().filter((i) => i.role === 'user').map((i) => i.text)).toEqual(['after']);
  });

  it('holdBytes overflow drops the oldest held items (counted)', async () => {
    const { exp, telemetry, fc } = setup({ holdBytes: 4_000 });
    for (let i = 0; i < 6; i++) await runLoop('s', `q${i} ${'x'.repeat(900)}`, { provider: new MockProvider([{ kind: 'assistant', content: `a${i}` }]), tools: [], telemetry });
    expect(exp.stats().contentDropped).toBe(0);
    await exp.flush();
    const dropped = exp.stats().contentDropped;
    expect(dropped).toBeGreaterThan(0);
    const users = fc.items().filter((i) => i.role === 'user').map((i) => i.text.slice(0, 2));
    expect(users.at(-1)).toBe('q5');
    expect(users).not.toContain('q0');
    await exp.close();
  });

  it('maxContentBytes overflow drops the oldest content item, counted in dropped and contentDropped', async () => {
    let down = false;
    const { exp, telemetry } = setup({ maxContentBytes: 40_000 }, () => (down ? { status: 503 } : { content: 'on' }), { sleep: () => new Promise(() => undefined) });
    await runLoop('s', 'warm', { provider: new MockProvider([{ kind: 'assistant', content: 'x' }]), tools: [], telemetry });
    await exp.flush();
    down = true;
    for (let i = 0; i < 10; i++) await runLoop('s', `q${i} ${'y'.repeat(8_000)}`, { provider: new MockProvider([{ kind: 'assistant', content: 'z' }]), tools: [], telemetry });
    void exp.flush();
    await new Promise((r) => setTimeout(r, 20));
    const s = exp.stats();
    expect(s.contentQueuedBytes).toBeLessThanOrEqual(40_000);
    expect(s.contentDropped).toBeGreaterThan(0);
    expect(s.dropped).toBe(s.contentDropped);
    await exp.close(50);
  });

  it('a burst past maxQueue drops content first, and a telemetry event only when no content is queued (L7)', async () => {
    const { exp, telemetry } = setup(true, (p, n) => (n === 1 ? { content: 'on' } : { status: 503 }), { sleep: () => new Promise(() => undefined), batchSize: 100_000, maxQueue: 10_000 });
    await runLoop('s', 'warm', { provider: new MockProvider([{ kind: 'assistant', content: 'x' }]), tools: [], telemetry });
    await exp.flush(); // state on; the released content is the next (failing) POST's head
    const inFlight = exp.stats().contentQueued;
    // one more content item, then 10,000 telemetry events
    await runLoop('s', 'one more', { provider: new MockProvider([{ kind: 'assistant', content: 'x' }]), tools: [], telemetry });
    void exp.flush(); // runs the deferred capture now; the exporter is in a (never-ending) backoff, so the promise stays pending
    const ev = (i: number): StewardEvent => ({ v: 1, ts: 1, projectId: 'p', traceId: 'a'.repeat(32), spanId: i.toString(16).padStart(16, '0'), runId: 'f'.repeat(16), type: 'tool.end', name: 't', hop: 1, tool: 'x', status: 'ok', argBytes: 1, resultBytes: 1, ms: 1 });
    const queuedEvents = exp.stats().queued;
    for (let i = 0; i < 10_000 - queuedEvents; i++) exp.observe(ev(i));
    const s = exp.stats();
    expect(s.queued).toBe(10_000 - (s.contentQueued));
    expect(s.contentQueued).toBeLessThanOrEqual(inFlight + 3);
    expect(s.dropped).toBe(s.contentDropped);
    expect(s.contentDropped).toBeGreaterThan(0);
    // no content left: the next overflow drops a telemetry event
    exp.observe(ev(99_999));
    expect(exp.stats()).toMatchObject({ dropped: s.dropped + 1, contentDropped: s.contentDropped, queued: 10_000 });
    await exp.close(50);
  });
});

export type { Telemetry };

describe('per-run content skip (steward serve S1, r4 N2b)', () => {
  const twoRuns = async (telemetry: Telemetry): Promise<void> => {
    for (const sessionId of ['keep', 'skip']) {
      await runLoop('sys', `hello ${sessionId}`, { provider: new MockProvider([toolCall(1), { kind: 'assistant', content: 'done' }]), tools: [echo()], telemetry, trace: { sessionId, agent: { id: 'writer' } } });
    }
  };

  it('skip is asked once per run at run.start; a true sends no content item of that run; the other run is captured', async () => {
    const asked: Array<{ runId: string; traceId: string; sessionId?: string; agent?: unknown }> = [];
    const { fc, exp, telemetry, logs } = setup({ skip: (c) => { asked.push(c); return c.sessionId === 'skip'; } });
    await twoRuns(telemetry);
    await exp.close();
    expect(asked).toHaveLength(2); // two runs, each with two model calls and a tool call: still one question per run
    const starts = fc.posts.flatMap((p) => p.events).filter((e) => e.type === 'run.start');
    expect(asked.map((a) => a.runId)).toEqual(starts.map((e) => e.runId));
    expect(asked[0]).toEqual({ runId: starts[0]!.runId, traceId: starts[0]!.traceId, sessionId: 'keep', agent: { id: 'writer' } });
    const items = fc.items();
    expect(items.length).toBeGreaterThan(0);
    expect(new Set(items.map((i) => i.sessionId))).toEqual(new Set(['keep']));
    expect(JSON.stringify(items)).not.toContain('hello skip');
    expect(fc.posts.flatMap((p) => p.events).filter((e) => e.type === 'run.end')).toHaveLength(2); // events still flow
    expect(logs).toEqual([]);
  });

  it('a throw counts as true (fail closed) and is logged once; a non-boolean answer is treated the same', async () => {
    for (const skip of [
      (c: { sessionId?: string }) => { if (c.sessionId === 'skip') throw new Error('boom'); return false; },
      (c: { sessionId?: string }) => (c.sessionId === 'skip' ? (Promise.resolve(false) as unknown as boolean) : false),
    ]) {
      const { fc, exp, telemetry, logs } = setup({ skip });
      await twoRuns(telemetry);
      await twoRuns(telemetry);
      await exp.close();
      expect(new Set(fc.items().map((i) => i.sessionId))).toEqual(new Set(['keep']));
      expect(logs.filter((l) => /content\.skip/.test(l))).toHaveLength(1);
    }
  });

  it('without the exporter observer, the question is asked at the run\'s first captured call, still once per run', async () => {
    const fc = fakeConsole();
    const asked: string[] = [];
    const exp = consoleExporter({ url: 'http://console.test/v1/events', key: 'k', fetchImpl: fc.fetchImpl, flushMs: 60_000, log: () => undefined, content: { skip: (c) => { asked.push(c.runId); return c.sessionId === 'skip'; } } });
    await prime(exp);
    const telemetry = createTelemetry({ projectId: 'p', interceptors: [...exp.interceptors] });
    await twoRuns(telemetry);
    await exp.close();
    expect(asked).toHaveLength(2);
    expect(new Set(fc.items().map((i) => i.sessionId))).toEqual(new Set(['keep']));
  });

  it('a non-function skip throws at app start', () => {
    expect(() => consoleExporter({ url: 'http://console.test/v1/events', key: 'k', content: { skip: true as unknown as () => boolean } })).toThrow(/content\.skip/);
  });
});

describe('the skip answer is pinned for the whole run (review L5)', () => {
  const runStart = (runId: string) => ({ v: 1 as const, ts: 1, projectId: 'p', traceId: 'a'.repeat(32), spanId: runId, runId, type: 'run.start' as const, name: 'agent.run' });
  const N = RUN_LISTS_MAX + 50; // more runs alive at once than the old cache held

  it('with more live runs than RUN_LISTS_MAX, the first run is still asked once and stays skipped', async () => {
    let asked = 0;
    const askedFor = new Map<string, number>();
    // a stateful skip, as serve's would be: the oldest run is unstored, but a second question would get `false`
    const skip = (c: { runId: string }): boolean => { asked++; const n = (askedFor.get(c.runId) ?? 0) + 1; askedFor.set(c.runId, n); return c.runId === ids[0] && n === 1; };
    const { fc, exp } = setup({ skip });
    await prime(exp);
    const ids = Array.from({ length: N }, (_, i) => (i + 1).toString(16).padStart(16, '0'));
    for (const id of ids) exp.observe(runStart(id));
    expect(asked).toBe(N);
    input(exp, ctx(ids[0]!), [msg('system', 'sys'), msg('user', 'UNSTORED-TURN-TEXT')]);
    await exp.flush();
    expect(asked).toBe(N); // not asked again: the answer lives with the run, not in an evictable cache
    expect(JSON.stringify(fc.items())).not.toContain('UNSTORED-TURN-TEXT');
    await exp.close();
  }, 60_000);

  it('without the observer (no run.end) a run\'s answer is kept until its deadline has passed, never evicted while it runs', async () => {
    let asked = 0;
    const fc = fakeConsole();
    const exp = consoleExporter({ url: 'http://console.test/v1/events', key: 'k', fetchImpl: fc.fetchImpl, flushMs: 60_000, log: () => undefined, content: { skip: (c) => { asked++; return c.runId === '0'.repeat(15) + '1' && asked === 1; } } });
    await prime(exp);
    const ids = Array.from({ length: N }, (_, i) => (i + 1).toString(16).padStart(16, '0'));
    for (const id of ids) input(exp, ctx(id), [msg('user', `t-${id}`)]);
    expect(asked).toBe(N);
    input(exp, ctx(ids[0]!), [msg('user', 'UNSTORED-AGAIN')]);
    await exp.flush();
    expect(asked).toBe(N);
    expect(JSON.stringify(fc.items())).not.toContain('UNSTORED-AGAIN');
    await exp.close();
  }, 60_000);
});
