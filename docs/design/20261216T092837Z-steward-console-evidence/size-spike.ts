// Spike: how many bytes one run costs in the existing SQLite trace store.
// Usage (from the steward repo root): node --import tsx <this file> <runs> <hops>
import { mkdtempSync, statSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { runLoop, type LoopTool } from '../../../src/loop.ts';
import { MockProvider, type ScriptedTurn } from '../../../src/provider/mock.ts';
import { createTelemetry } from '../../../src/telemetry/hooks.ts';
import { SqliteTelemetrySink } from '../../../src/telemetry/sinks/sqlite.ts';

const RUNS = Number(process.argv[2] ?? 2000);
const HOPS = Number(process.argv[3] ?? 8); // model calls per run; each non-final hop calls 2 tools
const dir = mkdtempSync(join(tmpdir(), 'console-size-'));
const path = join(dir, 'spike.db');
const sink = new SqliteTelemetrySink(path);
const tool = (name: string): LoopTool => ({ name, description: name, parameters: { type: 'object' }, execute: async () => 'x'.repeat(2000) });
const tools = [tool('search_files'), tool('read_file')];
const script = (): ScriptedTurn[] => [
  ...Array.from({ length: HOPS - 1 }, (_, h) => ({
    kind: 'assistant' as const, content: null,
    toolCalls: [0, 1].map((i) => ({ id: `c${h}_${i}`, type: 'function' as const, function: { name: tools[i]!.name, arguments: '{"q":"abc"}' } })),
    usage: { promptTokens: 3000, completionTokens: 200, cacheReadTokens: 2000 },
  })),
  { kind: 'assistant' as const, content: 'done', usage: { promptTokens: 3000, completionTokens: 400 } },
];
const PRICES = { 'mock-model': { inputPerMTok: 3, outputPerMTok: 15, cacheReadPerMTok: 0.3 } };
for (let r = 0; r < RUNS; r++) {
  await runLoop('s', 'u', {
    provider: new MockProvider(script()), tools, budget: { maxHops: HOPS + 2 },
    telemetry: createTelemetry({ projectId: `p${r % 10}`, observers: [sink.observe], prices: PRICES }),
    trace: { sessionId: `sess_${r % 50}`, agent: { id: 'writer' } },
  } as Parameters<typeof runLoop>[2]);
}
const db = new Database(path);
const counts = db.prepare("SELECT (SELECT COUNT(*) FROM steward_spans) AS spans, (SELECT COUNT(*) FROM steward_usage) AS usage").get() as { spans: number; usage: number };
db.exec('VACUUM'); db.close();
const bytes = statSync(path).size;
console.log(JSON.stringify({ runs: RUNS, hopsPerRun: HOPS, ...counts, spansPerRun: counts.spans / RUNS, dbBytes: bytes, bytesPerRun: Math.round(bytes / RUNS) }));
rmSync(dir, { recursive: true, force: true });
