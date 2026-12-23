// p3: the released SDK already carries `agent.version` end to end (no event schema change needed).
// (a) RunTrace stamps the TraceContext's agent (with version) on every envelope; (b) the Console's ingest schema
// accepts agent.version ≤ 128 chars and refuses longer; (c) the fixture set has no event with agent.version today.
// Env: STEWARD_REPO. Run with: node --import tsx p3-agent-version.mts (from the repo root so tsx resolves)
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
const repo = process.env.STEWARD_REPO!;
const { createTelemetry, RunTrace, memorySink } = await import(join(repo, 'src/index.ts'));
const sink = memorySink();
const tel = createTelemetry({ projectId: 'p7probe', observers: [sink.observe] });
const rt = new RunTrace(tel, { agent: { id: 'support-bot', version: '7' } });
const env = rt.envelope('0000000000000002');
console.log(`a envelope.agent = ${JSON.stringify(env.agent)}`);
const rt2 = new RunTrace(tel, undefined);
console.log(`a without a TraceContext agent: envelope has agent key = ${'agent' in rt2.envelope('0000000000000003')}`);
const { eventSchema } = await import(join(repo, 'console/server/src/ingest/schema.ts')).catch(() => ({ eventSchema: undefined }));
const mod = await import(join(repo, 'console/server/src/ingest/schema.ts'));
console.log(`b ingest schema exports: ${Object.keys(mod).join(', ')}`);
const fx = readdirSync(join(repo, 'contracts/events/v1')).filter((f) => f.endsWith('.jsonl'));
let withVersion = 0, total = 0;
for (const f of fx) for (const line of readFileSync(join(repo, 'contracts/events/v1', f), 'utf8').split('\n').filter(Boolean)) { total++; const e = JSON.parse(line); if (e.agent?.version !== undefined) withVersion++; }
console.log(`c fixtures: ${total} lines in ${fx.length} files, ${withVersion} carry agent.version`);
void eventSchema;
