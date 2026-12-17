// Probe (r2, review R2): how big is a real exporter request body? Generates the same 40 runs as
// ingest-proto.mts (runLoop + MockProvider, 6 hops, 2 tools, every 5th run unpriced) and measures the
// JSON body the exporter would send per 200-event and per 100-event batch, envelope included.
// Purpose: pick an A1 413 threshold that a full batch exceeds and a half batch fits under.
// Run from the steward worktree root: node --import tsx <this file> [thresholdBytes]
const STEWARD = process.env.STEWARD_REPO ?? process.cwd();
const { runLoop } = await import(STEWARD + '/src/loop.ts');
const { MockProvider } = await import(STEWARD + '/src/provider/mock.ts');
const { createTelemetry } = await import(STEWARD + '/src/telemetry/hooks.ts');
const { memorySink } = await import(STEWARD + '/src/telemetry/sinks/sqlite.ts');
const THRESHOLD = Number(process.argv[2] ?? 40_000);

const sink = memorySink();
const tool = (name: string) => ({ name, description: name, parameters: { type: 'object' }, execute: async () => 'x'.repeat(200) });
const tools = [tool('search_files'), tool('read_file')];
const hops = 6;
const script = () => [
  ...Array.from({ length: hops - 1 }, (_, h) => ({ kind: 'assistant', content: null,
    toolCalls: [0, 1].map((i) => ({ id: `c${h}_${i}`, type: 'function', function: { name: tools[i]!.name, arguments: '{"q":"abc"}' } })),
    usage: { promptTokens: 3000, completionTokens: 200, cacheReadTokens: 2000 } })),
  { kind: 'assistant', content: 'done', usage: { promptTokens: 3000, completionTokens: 400 } },
];
for (let r = 0; r < 40; r++) {
  const prices = r % 5 === 4 ? {} : { 'mock-model': { inputPerMTok: 3, outputPerMTok: 15, cacheReadPerMTok: 0.3 } };
  await runLoop('s', 'u', { provider: new MockProvider(script() as any), tools, budget: { maxHops: hops + 2 },
    telemetry: createTelemetry({ projectId: 'pa', observers: [sink.observe], prices }),
    trace: { sessionId: `sess_${r % 7}`, agent: { id: 'writer' } } } as any);
}
const ev = sink.events as any[];
const sizes = ev.map((e) => Buffer.byteLength(JSON.stringify(e)));
const envelope = { dropped: 0, rejected: 0, sdkVersion: '0.9.0', instanceId: '0123456789abcdef' };
const body = (b: any[]) => Buffer.byteLength(JSON.stringify({ events: b, exporter: envelope }));
const chunks = (n: number) => Array.from({ length: Math.floor(ev.length / n) }, (_, i) => ev.slice(i * n, i * n + n));
const b200 = chunks(200).map(body); const b100 = chunks(100).map(body);
const avg = sizes.reduce((a, b) => a + b, 0) / sizes.length;
console.log(`events ${ev.length}; event bytes avg ${avg.toFixed(0)} min ${Math.min(...sizes)} max ${Math.max(...sizes)}`);
console.log(`200-event bodies: min ${Math.min(...b200)} max ${Math.max(...b200)} (n=${b200.length})`);
console.log(`100-event bodies: min ${Math.min(...b100)} max ${Math.max(...b100)} (n=${b100.length})`);
const ok = Math.min(...b200) > THRESHOLD && Math.max(...b100) < THRESHOLD;
console.log(`threshold ${THRESHOLD} B: every full batch is above it and every half batch below it: ${ok}`);
console.log(`RESULT ${ok ? 'GREEN' : 'RED'}`);
process.exitCode = ok ? 0 : 1;
