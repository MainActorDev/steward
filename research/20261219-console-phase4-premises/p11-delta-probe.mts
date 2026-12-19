// Phase-4 r3 probe P11 (review M3, L4): a model of the r3 model-input capture rule, not the SDK code, on the REAL
// runLoop. Rule: per run (and, at a run's first call, per session) keep the hashes of the last captured input list BY
// POSITION; a call stores its system message when it differs from the last one, then every message from the first
// position (after the system message) whose hash differs; `seq` = index in the list the provider received.
// (1) r6's trimming interceptor: is every message the provider received captured at least once?
// (2) a 30-turn chat (history passed to each run) with a system prompt that carries the time: items stored under
//     per-run count | positional across the session | positional + system compared separately.
// Run from the repo root: node --import tsx p11-delta-probe.mts <repo> [mutation: none | counter]
import { createHash } from 'node:crypto';
const repo = process.argv[2]!;
const MUT = process.argv[3] ?? 'none';
const { runLoop } = await import(`${repo}/src/loop.ts`);
const { MockProvider } = await import(`${repo}/src/provider/mock.ts`);
const { createTelemetry } = await import(`${repo}/src/telemetry/hooks.ts`);

type Msg = { role: string; content: string | null; tool_calls?: unknown[]; tool_call_id?: string };
const h = (m: Msg) => createHash('sha256').update(JSON.stringify([m.role, m.content, m.tool_calls ?? null, m.tool_call_id ?? null])).digest('hex');
const label = (m: Msg) => `${m.role}:${m.content ?? (m.tool_calls ? 'tool_calls' : '')}`;

type Cap = { last: Map<string, string[]>; stored: string[]; counter: Map<string, number> };
function capture(cap: Cap, key: string, list: Msg[], mode: 'count' | 'positional' | 'positional+system') {
  if (mode === 'count' || MUT === 'counter') {
    const from = cap.counter.get(key) ?? 0;
    for (let i = from; i < list.length; i++) cap.stored.push(label(list[i]!));
    cap.counter.set(key, Math.max(from, list.length));
    return;
  }
  const prev = cap.last.get(key) ?? [];
  const hs = list.map(h);
  let start = 0;
  if (mode === 'positional+system' && list[0]?.role === 'system') {
    if (prev[0] !== hs[0]) cap.stored.push(label(list[0]!));
    start = 1;
  }
  let i = start;
  while (i < hs.length && i < prev.length && hs[i] === prev[i]) i++;
  for (let j = i; j < list.length; j++) cap.stored.push(label(list[j]!));
  cap.last.set(key, hs);
}

const call = (i: number) => ({ kind: 'assistant', content: null, toolCalls: [{ id: `c${i}`, type: 'function', function: { name: 'echo', arguments: `{"x":"v${i}"}` } }], usage: { promptTokens: 10, completionTokens: 5 } });
const echo = { name: 'echo', description: 'echo', parameters: { type: 'object' }, async execute(a: Record<string, unknown>) { return `result:${String(a['x'])}`; } };

// (1) trimmer
for (const trim of [false, true]) {
  const cap: Cap = { last: new Map(), stored: [], counter: new Map() };
  const sent: string[] = [];
  const trimmer = { name: 'app.trim', beforeModelCall: (_c: unknown, v: { messages: Msg[]; tools: unknown[] }) => (trim && v.messages.length > 4 ? { action: 'modify', value: { messages: [v.messages[0], ...v.messages.slice(-3)], tools: v.tools } } : { action: 'allow' }) };
  const tap = { name: 'steward.content', beforeModelCall: (_c: unknown, v: { messages: Msg[] }) => { sent.push(...v.messages.map(label)); capture(cap, 'run', v.messages, 'positional'); return { action: 'allow' }; } };
  const tel = createTelemetry({ projectId: 'p4', interceptors: [trimmer, tap] as never });
  await runLoop('sys', 'hello', { provider: new MockProvider([call(1), call(2), call(3), { kind: 'assistant', content: 'done' }] as never), tools: [echo], telemetry: tel });
  const missing = [...new Set(sent)].filter((m) => !cap.stored.includes(m));
  console.log(`(1) ${trim ? 'with' : 'without'} a trimming app interceptor: distinct messages sent ${new Set(sent).size}, items stored ${cap.stored.length}, never captured: ${JSON.stringify(missing)}`);
}

// (2) a 30-turn chat; each run gets the history; the system prompt carries the time
for (const dated of [false, true]) {
  const res: Record<string, number> = {};
  for (const mode of ['count', 'positional', 'positional+system'] as const) {
    const cap: Cap = { last: new Map(), stored: [], counter: new Map() };
    let history: Msg[] = [];
    for (let t = 1; t <= 30; t++) {
      const sys = dated ? `You are helpful. Now: 2026-12-19T10:${String(t).padStart(2, '0')}` : 'You are helpful.';
      const tap = { name: 'steward.content', beforeModelCall: (_c: unknown, v: { messages: Msg[] }) => { capture(cap, 'session', v.messages, mode); return { action: 'allow' }; } };
      const tel = createTelemetry({ projectId: 'p4', interceptors: [tap] as never });
      const r = await runLoop(sys, `question ${t}`, { provider: new MockProvider([call(t), { kind: 'assistant', content: `answer ${t}` }] as never), tools: [echo], telemetry: tel, history: history as never });
      history = (r.messages as Msg[]).slice(1); // drop the system message; the app keeps the rest as history
    }
    res[mode] = cap.stored.length;
  }
  console.log(`(2) 30-turn chat, system prompt ${dated ? 'WITH the time' : 'stable'}: items stored per-run count ${res['count']} | positional ${res['positional']} | positional + system separate ${res['positional+system']}`);
}
