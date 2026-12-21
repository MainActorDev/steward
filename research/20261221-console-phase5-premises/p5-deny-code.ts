// p5: how the loop treats a deny that carries a `code` today (Decision has no code field yet).
// Run from the repo root: node --import tsx research/20261221-console-phase5-premises/p5-deny-code.ts
import { runLoop } from '../../src/loop.ts';
import { MockProvider } from '../../src/provider/mock.ts';
import { createTelemetry, type Interceptor } from '../../src/telemetry/hooks.ts';
import type { StewardEvent } from '../../src/telemetry/events.ts';

const events: StewardEvent[] = [];
const guard = { name: 'steward.budget', beforeModelCall: () => ({ action: 'deny', reason: 'monthly hard limit reached', code: 'BUDGET_EXCEEDED' }) } as unknown as Interceptor;
const telemetry = createTelemetry({ projectId: 'p', observers: [(e) => events.push(e)], interceptors: [guard] });
try {
  const r = await runLoop('sys', 'hi', { provider: new MockProvider([{ kind: 'assistant', content: 'x' }]), tools: [], telemetry });
  console.log('resolved (unexpected)', r);
} catch (e) {
  const err = e as { name: string; code: string; cause?: unknown; message: string };
  console.log('thrown:', err.name, '| code:', err.code, '| cause:', err.cause, '| message:', err.message);
}
for (const e of events) {
  const x = e as unknown as Record<string, unknown>;
  if (x.type === 'model.end' || x.type === 'run.end') console.log(x.type, JSON.stringify({ status: x.status, errorCode: x.errorCode, decisions: x.decisions }));
}
