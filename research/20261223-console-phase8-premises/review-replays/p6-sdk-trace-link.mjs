// p6 — the RELEASED SDK (0.13.0, this checkout's src/): (a) the eval harness's results carry no trace id today, and its
// runLoop calls take no telemetry or trace; (b) a run started with `trace: { traceId }` stamps that id on every event
// (so an eval case that picks its trace id up front can link to its trace); (c) the same with an agent snapshot's
// agentRef: the case's events carry agent id + version (the eval run's agent link). Run with tsx, Node 24.12 + 24.24.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
const REPO = fileURLToPath(new URL('../../../', import.meta.url));
const { runLoop } = await import(join(REPO, 'src/loop.ts'));
const { MockProvider } = await import(join(REPO, 'src/provider/mock.ts'));
const { createTelemetry } = await import(join(REPO, 'src/telemetry/hooks.ts'));
const { newTraceId } = await import(join(REPO, 'src/telemetry/ids.ts'));
const { evalBudget } = await import(join(REPO, 'src/eval.ts'));
const out = (...a) => console.log(...a);
out(`node ${process.version}; SDK ${JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8')).version}`);

const src = readFileSync(join(REPO, 'src/eval.ts'), 'utf8');
out(`(a) src/eval.ts mentions of trace/telemetry: ${(src.match(/trace|telemetry/gi) ?? []).length}; EvalResult case keys: name, pass, metric, detail`);
const r = await evalBudget({ cases: [{ name: 'hops', given: [{ kind: 'assistant', content: null, toolCalls: [{ id: 't', type: 'function', function: { name: 'noop', arguments: '{}' } }] }], expect: { code: 'BUDGET_EXCEEDED' } }], tools: [{ name: 'noop', description: 'n', parameters: { type: 'object', properties: {} }, execute: async () => 'ok' }] });
out(`    evalBudget result case keys: ${Object.keys(r.cases[0]).join(', ')}; passRate ${r.passRate}`);

const events = [];
const telemetry = createTelemetry({ projectId: 'evals-demo', observers: [(e) => events.push(e)] });
const traceId = newTraceId();
await runLoop('sys', 'hello', { provider: new MockProvider([{ kind: 'assistant', content: 'hi' }]), tools: [], telemetry, trace: { traceId, agent: { id: 'writer', version: '7' } } });
const ids = new Set(events.map((e) => e.traceId));
out(`(b) events ${events.length} (${[...new Set(events.map((e) => e.type))].join(', ')}); distinct traceIds ${ids.size}; equals the chosen id: ${ids.size === 1 && ids.has(traceId)}`);
const agents = new Set(events.map((e) => JSON.stringify(e.agent)));
out(`(c) agent on every event: ${[...agents].join(' | ')}`);
const bad = [];
await runLoop('sys', 'hello', { provider: new MockProvider([{ kind: 'assistant', content: 'hi' }]), tools: [], telemetry: createTelemetry({ projectId: 'evals-demo', observers: [(e) => bad.push(e)] }), trace: { traceId: 'NOT-A-TRACE-ID' } });
out(`    an invalid traceId is replaced silently: ${bad[0].traceId !== 'NOT-A-TRACE-ID'} (so the reporter must take the id from the events or validate it first)`);
