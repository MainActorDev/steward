// p1: what a waiting beforeToolCall hook sees today (no signal, no deadline), and the planned HookCtx.signal model.
import { runLoop } from '../../../../../src/loop.ts';
import { MockProvider } from '../../../../../src/provider/mock.ts';
import { createTelemetry } from '../../../../../src/telemetry/hooks.ts';

const call = { id: 'c1', type: 'function' as const, function: { name: 'send_email', arguments: '{"to":"a@example.com"}' } };
const tools = [{ name: 'send_email', description: 'x', parameters: { type: 'object' }, execute: async () => 'sent' }];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function today(label: string, budgetWall: number, stopAfter: number | null, hookWait: number) {
  const seen: { ctxKeys?: string[]; hasSignal?: boolean } = {};
  const tel = createTelemetry({ projectId: 'p6', interceptors: [{ name: 'gate', async beforeToolCall(ctx) { seen.ctxKeys = Object.keys(ctx).sort(); seen.hasSignal = 'signal' in ctx; await sleep(hookWait); return { action: 'allow' }; } }] });
  const ac = new AbortController();
  if (stopAfter !== null) setTimeout(() => ac.abort(), stopAfter);
  const t0 = Date.now();
  let outcome: string;
  try { const r = await runLoop('s', 'u', { provider: new MockProvider([{ kind: 'assistant', content: null, toolCalls: [call] }, { kind: 'assistant', content: 'done' }]), tools, telemetry: tel, budget: { wallMs: budgetWall }, signal: ac.signal }); outcome = `ok answer=${r.answer}`; }
  catch (e: any) { outcome = `${e.code} cause=${e.cause}`; }
  console.log(JSON.stringify({ case: label, wallMs: budgetWall, stopAfterMs: stopAfter, hookWaitMs: hookWait, runEndedAfterMs: Date.now() - t0, outcome, hookCtxKeys: seen.ctxKeys, hookCtxHasSignal: seen.hasSignal }));
}

// planned model: the hook gets signal = any(caller, timeout(deadlineAt - now)); expiry = min(30 min, deadlineAt - now)
async function planned(label: string, wallLeft: number, stopAfter: number | null) {
  const ac = new AbortController();
  if (stopAfter !== null) setTimeout(() => ac.abort(new DOMException('stopped', 'AbortError')), stopAfter);
  const deadlineAt = Date.now() + wallLeft;
  const signal = AbortSignal.any([ac.signal, AbortSignal.timeout(Math.max(0, deadlineAt - Date.now()))]);
  const expiresInMs = Math.min(30 * 60_000, deadlineAt - Date.now());
  const t0 = Date.now();
  const why = await new Promise<string>((resolve) => {
    const t = setTimeout(() => resolve('decision-never-came'), 60_000);
    signal.addEventListener('abort', () => { clearTimeout(t); resolve(ac.signal.aborted ? 'caller-stop' : 'deadline'); }, { once: true });
  });
  console.log(JSON.stringify({ case: label, wallLeftMs: wallLeft, stopAfterMs: stopAfter, expiresInMs, waitEndedAfterMs: Date.now() - t0, why }));
}

await today('A today: hook waits 3 s, wall 1 s', 1000, null, 3000);
await today('B today: hook waits 3 s, Stop at 300 ms', 60_000, 300, 3000);
await today('C today: hook waits 300 ms (baseline)', 60_000, null, 300);
await planned('D planned: wall 1 s left, no stop', 1000, null);
await planned('E planned: Stop at 300 ms', 60_000, 300);
await planned('F planned: wall 45 min left -> expiry capped at 30 min (not waited)', 45 * 60_000, 50);
