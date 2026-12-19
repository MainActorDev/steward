// Review replay R6 (plan K3 / D16): the capture's model-input delta is a per-run COUNT of messages already captured,
// applied to the value the passive tap sees, which is the FINAL value after deciding interceptors (K2). An app
// interceptor that `modify`s the messages (here: a context trimmer that sends system + the last 3 messages) makes that
// value shorter than the transcript. Which transcript messages never reach a `model.input` item?
// Run from the repo root: node --import tsx r6-delta-after-modify.mts <repo>
const repo = process.argv[2]!;
const { runLoop } = await import(`${repo}/src/loop.ts`);
const { MockProvider } = await import(`${repo}/src/provider/mock.ts`);
const { createTelemetry } = await import(`${repo}/src/telemetry/hooks.ts`);

type Msg = { role: string; content: string | null; tool_calls?: unknown[] };
const call = (i: number) => ({ kind: 'assistant', content: null, toolCalls: [{ id: `c${i}`, type: 'function', function: { name: 'echo', arguments: `{"x":"v${i}"}` } }], usage: { promptTokens: 10, completionTokens: 5 } });
const script = () => [call(1), call(2), call(3), { kind: 'assistant', content: 'done', usage: { promptTokens: 10, completionTokens: 5 } }];
const echo = { name: 'echo', description: 'echo', parameters: { type: 'object' }, async execute(a: Record<string, unknown>) { return `result:${String(a['x'])}`; } };
const label = (m: Msg) => `${m.role}:${m.content ?? (m.tool_calls ? 'tool_calls' : '')}`;

async function run(trim: boolean) {
  const transcriptSeen: string[][] = [];
  const captured: string[] = [];
  let counter = 0; // K3: "a per-run counter" of model-input messages already captured
  const trimmer = { name: 'app.trim', beforeModelCall: (_c: unknown, v: { messages: Msg[]; tools: unknown[] }) => (trim && v.messages.length > 4 ? { action: 'modify', value: { messages: [v.messages[0], ...v.messages.slice(-3)], tools: v.tools } } : { action: 'allow' }) };
  const tap = { name: 'steward.content', beforeModelCall: (_c: unknown, v: { messages: Msg[] }) => {
    // model of the passive tap: sees the final value; captures messages at index >= counter
    for (let i = counter; i < v.messages.length; i++) captured.push(label(v.messages[i]!));
    counter = Math.max(counter, v.messages.length);
    return { action: 'allow' };
  } };
  const tel = createTelemetry({ projectId: 'p4', interceptors: [trimmer, tap] as never });
  const res = await runLoop('sys', 'hello', { provider: new MockProvider(script()), tools: [echo], telemetry: tel });
  const transcript = (res.messages as Msg[]).slice(0, -1).map(label); // every message that was model input at some call
  const missing = transcript.filter((m) => !captured.includes(m));
  return { transcript, captured, missing };
}
for (const trim of [false, true]) {
  const r = await run(trim);
  console.log(`${trim ? 'with' : 'without'} a trimming app interceptor: transcript inputs ${r.transcript.length}, captured ${r.captured.length}, never captured: ${JSON.stringify(r.missing)}`);
}
