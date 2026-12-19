// Phase-4 planning probe P1 (model of the seams, not the seams). Run from the steward repo root:
//   node --import tsx <this file> <repo>
// 1. Does an allow-only interceptor change the span events (decision notes)? (hooks.ts:136, loop.ts:213)
// 2. What does today's Console validator do with a `content` item? (console/server/src/ingest/validate.ts:27-29)
// 3. How big is a serialised content event whose text is 64 KiB? (ITEM_MAX_BYTES, validate.ts:22)
const repo = process.argv[2]!;
const { runLoop } = await import(`${repo}/src/loop.ts`);
const { MockProvider } = await import(`${repo}/src/provider/mock.ts`);
const { createTelemetry } = await import(`${repo}/src/telemetry/hooks.ts`);
const { memorySink } = await import(`${repo}/src/telemetry/sinks/sqlite.ts`);
const { validate } = await import(`${repo}/console/server/src/ingest/validate.ts`);
const { ITEM_MAX_BYTES } = await import(`${repo}/console/server/src/ingest/schema.ts`);

const script = () => [
  { kind: 'assistant', content: null, toolCalls: [{ id: 'c1', type: 'function', function: { name: 'echo', arguments: '{"x":"v"}' } }], usage: { promptTokens: 100, completionTokens: 20 } },
  { kind: 'assistant', content: 'done', usage: { promptTokens: 1000, completionTokens: 50 } },
];
const echo = { name: 'echo', description: 'echo', parameters: { type: 'object' }, async execute(a: Record<string, unknown>) { return `result:${String(a['x'])}`; } };

async function run(interceptors: unknown[]) {
  const m = memorySink();
  const tel = createTelemetry({ projectId: 'p4', observers: [m.observe], interceptors: interceptors as never });
  const events: unknown[] = [];
  const res = await runLoop('sys', 'hello', { provider: new MockProvider(script()), tools: [echo], telemetry: tel, onEvent: (e: unknown) => events.push(e) });
  return { res: { ...res, wallMs: 0 }, ends: m.events.filter((e: { type: string }) => e.type.endsWith('.end')).map((e: { type: string; decisions?: unknown }) => ({ type: e.type, decisions: e.decisions ?? null })), onEvent: events };
}

const seen: string[] = [];
const allowOnly = {
  name: 'steward.content',
  beforeModelCall: (_c: unknown, v: { messages: unknown[] }) => { seen.push(`beforeModel:${v.messages.length}`); return { action: 'allow' }; },
  afterModelCall: () => { seen.push('afterModel'); return { action: 'allow' }; },
  beforeToolCall: () => { seen.push('beforeTool'); return { action: 'allow' }; },
  afterToolCall: () => { seen.push('afterTool'); return { action: 'allow' }; },
};
const throwing = { name: 'steward.content', beforeModelCall: () => { throw new Error('redactor bug'); } };

const off = await run([]);
const on = await run([allowOnly]);
console.log('1a. ends without interceptor:', JSON.stringify(off.ends));
console.log('1b. ends with allow-only interceptor:', JSON.stringify(on.ends));
console.log('1c. LoopResult equal:', JSON.stringify(off.res) === JSON.stringify(on.res), '| onEvent equal:', JSON.stringify(off.onEvent) === JSON.stringify(on.onEvent));
console.log('1d. hook calls seen:', seen.join(' '));
let thrown = 'no throw';
try { await run([throwing]); } catch (e) { thrown = (e as Error).message; }
console.log('1e. a capture hook that throws:', thrown);

const contentItem = { v: 1, type: 'content', ts: Date.now(), projectId: 'p4', traceId: 'a'.repeat(32), spanId: 'b'.repeat(16), runId: 'c'.repeat(16), kind: 'tool.result', seq: 0, text: 'sk-ant-api03-SECRET', bytes: 19, truncated: false };
const v = validate([contentItem], 'p4');
console.log('2. today\'s validator on a content item: valid', v.valid.length, 'unknown', v.unknown.length, 'rejected', v.rejected.length, '-> raw json stored:', v.unknown[0]?.json.includes('SECRET'));

const kib64 = 64 * 1024;
for (const [label, ch] of [['plain a', 'a'], ['newlines', '\n'], ['quotes', '"'], ['control \\u0001', '\u0001'], ['emoji (4 B)', '😀']] as const) {
  const text = ch.repeat(Math.floor(kib64 / Buffer.byteLength(ch)));
  const json = JSON.stringify({ ...contentItem, text, bytes: Buffer.byteLength(text) });
  const r = validate([JSON.parse(json)], 'p4');
  console.log(`3. text ${label}: text ${Buffer.byteLength(text)} B -> item ${Buffer.byteLength(json)} B (limit ${ITEM_MAX_BYTES}) -> today: ${r.rejected[0]?.code ?? (r.unknown.length ? 'unknown(raw)' : 'valid')}`);
}
