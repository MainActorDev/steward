/** Console stage 6.1 — the hook context's `signal` and `deadlineAt` (plan 20261222T101016Z-butler-console-v1-phase-6,
 *  §6.1, D1, D2; probes p1 and p7). Done-when 1 (every hook point; p1 A/B bounded), 2 (the loop's post-hook check) and
 *  12 (a `finalAnswer` run with interceptors answers at the wall with a live hook signal). */

import { describe, expect, it } from 'vitest';
import { runLoop, LoopError, type LoopTool } from '../src/loop.ts';
import { MockProvider, type ScriptedTurn } from '../src/provider/mock.ts';
import type { Provider, ProviderMessage, ProviderResponse, ProviderTool } from '../src/provider/types.ts';
import { createTelemetry, MAX_TIMER_MS, type HookCtx, type Interceptor } from '../src/telemetry/hooks.ts';
import type { StewardEvent } from '../src/telemetry/events.ts';
import { budgetGuard } from '../src/console/budget.ts';

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
/** resolves after `ms`, or as soon as `signal` aborts */
const waitOrAbort = (ms: number, signal: AbortSignal) => new Promise<void>((resolve) => {
  if (signal.aborted) { resolve(); return; }
  const t = setTimeout(resolve, ms);
  signal.addEventListener('abort', () => { clearTimeout(t); resolve(); }, { once: true });
});
/** sleeps until `Date.now()` has reached `at` (one timer can fire early; see test/final-answer.test.ts) */
async function sleepUntil(at: number): Promise<void> {
  while (Date.now() < at) await new Promise((r) => setTimeout(r, Math.max(1, at - Date.now())));
}

const toolCall = (id: string, name = 'send', args = '{}'): ScriptedTurn => ({ kind: 'assistant', content: null, toolCalls: [{ id, type: 'function', function: { name, arguments: args } }] });
/** a tool that counts its runs */
function counted(name = 'send', body: (ctx: { deadlineAt?: number }) => Promise<string> = async () => 'sent'): LoopTool & { runs: number } {
  const t = { name, description: name, parameters: { type: 'object' }, runs: 0, async execute(_a: Record<string, unknown>, ctx: { deadlineAt?: number }) { t.runs += 1; return body(ctx); } };
  return t;
}
const toolEnds = (events: StewardEvent[]) => events.filter((e) => e.type === 'tool.end').map((e) => {
  const x = e as unknown as Record<string, unknown>;
  return { status: x['status'], errorCode: x['errorCode'] };
});

interface Seen { point: string; deadlineAt: number; isSignal: boolean; abortedAtStart: boolean; tools?: number }
function recorder(name: string, seen: Seen[], passive = false): Interceptor {
  const rec = (point: string) => (ctx: HookCtx, v: unknown) => {
    seen.push({ point, deadlineAt: ctx.deadlineAt, isSignal: ctx.signal instanceof AbortSignal, abortedAtStart: ctx.signal.aborted, ...(point === 'beforeModelCall' ? { tools: (v as { tools: unknown[] }).tools.length } : {}) });
    return { action: 'allow' as const };
  };
  return { name, ...(passive ? { passive: true as const } : {}), beforeModelCall: rec('beforeModelCall'), afterModelCall: rec('afterModelCall'), beforeToolCall: rec('beforeToolCall'), afterToolCall: rec('afterToolCall') };
}

describe('HookCtx.signal and deadlineAt (D1)', () => {
  it('every hook point, deciding and passive, gets a live signal and deadlineAt = the work deadline', async () => {
    const seen: Seen[] = [];
    const taps: Seen[] = [];
    const telemetry = createTelemetry({ projectId: 'p', interceptors: [recorder('rec', seen), recorder('tap', taps, true)] });
    const t0 = Date.now();
    await runLoop('sys', 'hi', { provider: new MockProvider([toolCall('c1'), { kind: 'assistant', content: 'done' }]), tools: [counted()], telemetry, budget: { wallMs: 60_000 } });
    const t1 = Date.now();
    expect(seen.map((s) => s.point)).toEqual(['beforeModelCall', 'afterModelCall', 'beforeToolCall', 'afterToolCall', 'beforeModelCall', 'afterModelCall']);
    expect(taps.map((s) => s.point)).toEqual(seen.map((s) => s.point));
    for (const s of [...seen, ...taps]) {
      expect(s.isSignal).toBe(true);
      expect(s.abortedAtStart).toBe(false);
      expect(s.deadlineAt).toBeGreaterThanOrEqual(t0 + 60_000);
      expect(s.deadlineAt).toBeLessThanOrEqual(t1 + 60_000);
    }
    expect(new Set(seen.map((s) => s.deadlineAt)).size).toBe(1); // one run, one deadline
  });

  it('with a final answer: normal hooks and tool hooks get workAt (wall − reserve), the final-answer call\'s hooks get the wall', async () => {
    const seen: Seen[] = [];
    const telemetry = createTelemetry({ projectId: 'p', interceptors: [recorder('rec', seen)] });
    const tool = counted('wait', async (ctx) => { await sleepUntil(ctx.deadlineAt!); return 'waited'; });
    const r = await runLoop('sys', 'hi', { provider: new MockProvider([toolCall('c1', 'wait'), { kind: 'assistant', content: 'answer' }]), tools: [tool], telemetry, budget: { wallMs: 1_000 }, finalAnswer: { reserveMs: 400, prompt: 'time is up' } });
    expect(r.stopReason).toBe('budget-wall-answered');
    const finalCall = seen.slice(4);
    expect(seen.map((s) => s.point)).toEqual(['beforeModelCall', 'afterModelCall', 'beforeToolCall', 'afterToolCall', 'beforeModelCall', 'afterModelCall']);
    expect(finalCall[0]!.tools).toBe(0); // the tools-less answer call
    const workAt = seen[0]!.deadlineAt;
    for (const s of seen.slice(0, 4)) expect(s.deadlineAt).toBe(workAt);
    for (const s of finalCall) { expect(s.deadlineAt).toBe(workAt + 400); expect(s.abortedAtStart).toBe(false); }
  });

  it('p1 case A: a hook waiting on its signal ends at the wall (≤ wall + 50 ms), the tool does not run, BUDGET_EXCEEDED', async () => {
    const events: StewardEvent[] = [];
    let endedAt = 0;
    const gate: Interceptor = { name: 'gate', async beforeToolCall(ctx) { await waitOrAbort(3_000, ctx.signal); endedAt = Date.now(); return { action: 'allow' }; } };
    const telemetry = createTelemetry({ projectId: 'p', observers: [(e) => events.push(e)], interceptors: [gate] });
    const tool = counted();
    const t0 = Date.now();
    // the second turn hangs: a model call started with ~1 ms left is cut by the wall, never answered by an instant mock
    const err = await runLoop('sys', 'hi', { provider: new MockProvider([toolCall('c1'), { kind: 'hang' }]), tools: [tool], telemetry, budget: { wallMs: 1_000 } }).catch((e: unknown) => e);
    const ms = Date.now() - t0;
    expect(err).toBeInstanceOf(LoopError);
    expect((err as LoopError).code).toBe('BUDGET_EXCEEDED');
    expect(endedAt - t0).toBeGreaterThanOrEqual(990);
    expect(ms).toBeLessThanOrEqual(1_050);
    expect(tool.runs).toBe(0);
    expect(toolEnds(events)).toEqual([{ status: 'denied', errorCode: 'BUDGET_EXCEEDED' }]);
  });

  it('p1 case B: Stop at 300 ms reaches the waiting hook; the run ends ABORTED ≤ 350 ms and the tool does not run', async () => {
    const events: StewardEvent[] = [];
    let reason: unknown;
    const gate: Interceptor = { name: 'gate', async beforeToolCall(ctx) { await waitOrAbort(3_000, ctx.signal); reason = ctx.signal.reason; return { action: 'allow' }; } };
    const telemetry = createTelemetry({ projectId: 'p', observers: [(e) => events.push(e)], interceptors: [gate] });
    const tool = counted();
    const ac = new AbortController();
    setTimeout(() => ac.abort(new DOMException('stopped', 'AbortError')), 300);
    const t0 = Date.now();
    const err = await runLoop('sys', 'hi', { provider: new MockProvider([toolCall('c1'), { kind: 'assistant', content: 'done' }]), tools: [tool], telemetry, budget: { wallMs: 60_000 }, signal: ac.signal }).catch((e: unknown) => e);
    const ms = Date.now() - t0;
    expect((err as LoopError).code).toBe('ABORTED');
    expect(ms).toBeLessThanOrEqual(350);
    expect((reason as DOMException).message).toBe('stopped'); // the caller's own reason reaches the hook
    expect(tool.runs).toBe(0);
    expect(toolEnds(events)).toEqual([{ status: 'denied', errorCode: 'ABORTED' }]);
    expect((events.find((e) => e.type === 'run.end') as unknown as { status: string }).status).toBe('aborted');
  });
});

describe('the loop checks the run after the tool hooks (D2)', () => {
  it('a hook that ignores its signal and allows after a Stop: the tool does not run', async () => {
    const events: StewardEvent[] = [];
    const gate: Interceptor = { name: 'gate', async beforeToolCall() { await sleep(300); return { action: 'allow' }; } };
    const telemetry = createTelemetry({ projectId: 'p', observers: [(e) => events.push(e)], interceptors: [gate] });
    const tool = counted();
    const ac = new AbortController();
    setTimeout(() => ac.abort(), 100);
    const err = await runLoop('sys', 'hi', { provider: new MockProvider([toolCall('c1'), { kind: 'assistant', content: 'done' }]), tools: [tool], telemetry, signal: ac.signal }).catch((e: unknown) => e);
    expect((err as LoopError).code).toBe('ABORTED');
    expect(tool.runs).toBe(0);
    expect(toolEnds(events)).toEqual([{ status: 'denied', errorCode: 'ABORTED' }]);
  });

  it('a hook that ignores its signal and allows after the wall: the tool does not run; the observation says why', async () => {
    const events: StewardEvent[] = [];
    const gate: Interceptor = { name: 'gate', async beforeToolCall() { await sleep(500); return { action: 'allow' }; } };
    const telemetry = createTelemetry({ projectId: 'p', observers: [(e) => events.push(e)], interceptors: [gate] });
    const tool = counted();
    const err = await runLoop('sys', 'hi', { provider: new MockProvider([toolCall('c1'), { kind: 'hang' }]), tools: [tool], telemetry, budget: { wallMs: 300 } }).catch((e: unknown) => e);
    expect((err as LoopError).code).toBe('BUDGET_EXCEEDED');
    expect(tool.runs).toBe(0);
    expect(toolEnds(events)).toEqual([{ status: 'denied', errorCode: 'BUDGET_EXCEEDED' }]);
    const toolMsg = (err as LoopError).partial.find((m) => m.role === 'tool');
    expect(toolMsg?.content).toBe('error: wall budget reached before the tool ran');
  });

  it('with a final answer, a tool hook that allows after the work time: the tool does not run and the run still answers', async () => {
    const gate: Interceptor = { name: 'gate', async beforeToolCall() { await sleep(400); return { action: 'allow' }; } };
    const telemetry = createTelemetry({ projectId: 'p', interceptors: [gate] });
    const tool = counted();
    const r = await runLoop('sys', 'hi', { provider: new MockProvider([toolCall('c1'), { kind: 'assistant', content: 'answer' }]), tools: [tool], telemetry, budget: { wallMs: 1_000 }, finalAnswer: { reserveMs: 700, prompt: 'time is up' } });
    expect(r.stopReason).toBe('budget-wall-answered');
    expect(tool.runs).toBe(0);
  });

  it('no deciding tool hook: a tool after the wall runs as today (a run without hooks is unchanged)', async () => {
    const events: StewardEvent[] = [];
    // two calls in one hop; the first sleeps past the wall; with no beforeToolCall hook the second still runs (today)
    const twoCalls: ScriptedTurn = { kind: 'assistant', content: null, toolCalls: [{ id: 'c1', type: 'function', function: { name: 'slow', arguments: '{}' } }, { id: 'c2', type: 'function', function: { name: 'send', arguments: '{}' } }] };
    const slow = counted('slow', async () => { await sleep(250); return 'slow'; });
    const send = counted();
    const telemetry = createTelemetry({ projectId: 'p', observers: [(e) => events.push(e)], interceptors: [{ name: 'model-only', beforeModelCall: () => ({ action: 'allow' }) }] });
    await runLoop('sys', 'hi', { provider: new MockProvider([twoCalls, { kind: 'hang' }]), tools: [slow, send], telemetry, budget: { wallMs: 200 } }).catch(() => undefined);
    expect([slow.runs, send.runs]).toEqual([1, 1]);
    expect(toolEnds(events)).toEqual([{ status: 'ok', errorCode: undefined }, { status: 'ok', errorCode: undefined }]);
  });

  it('with a deciding tool hook, the second call of a hop after the wall gets an aborted signal (no throw) and does not run', async () => {
    const seen: boolean[] = [];
    const gate: Interceptor = { name: 'gate', beforeToolCall(ctx) { seen.push(ctx.signal.aborted); return { action: 'allow' }; } };
    const twoCalls: ScriptedTurn = { kind: 'assistant', content: null, toolCalls: [{ id: 'c1', type: 'function', function: { name: 'slow', arguments: '{}' } }, { id: 'c2', type: 'function', function: { name: 'send', arguments: '{}' } }] };
    const slow = counted('slow', async () => { await sleep(250); return 'slow'; });
    const send = counted();
    const telemetry = createTelemetry({ projectId: 'p', interceptors: [gate] });
    const err = await runLoop('sys', 'hi', { provider: new MockProvider([twoCalls, { kind: 'hang' }]), tools: [slow, send], telemetry, budget: { wallMs: 200 } }).catch((e: unknown) => e);
    expect((err as LoopError).code).toBe('BUDGET_EXCEEDED');
    expect(seen).toEqual([false, true]);
    expect([slow.runs, send.runs]).toEqual([1, 0]);
  });
});

describe('hook timers at their edges (D1 clamp, done-when 12)', () => {
  it('a fractional wall: the hook timer is a whole number of ms (no RangeError)', async () => {
    const telemetry = createTelemetry({ projectId: 'p', interceptors: [recorder('rec', [])] });
    const r = await runLoop('sys', 'hi', { provider: new MockProvider([toolCall('c1'), { kind: 'assistant', content: 'done' }]), tools: [counted()], telemetry, budget: { wallMs: 60_000.5 } });
    expect(r.answer).toBe('done');
  });

  it('a wall of 2^32 ms: the hooks get a live signal (no RangeError), still live after 20 ms (2^31 would fire after 1 ms)', async () => {
    let sig: AbortSignal | undefined;
    let deadlineAt = 0;
    const probe: Interceptor = { name: 'probe', async beforeModelCall(ctx) { sig = ctx.signal; deadlineAt = ctx.deadlineAt; await sleep(20); return { action: 'allow' }; } };
    const telemetry = createTelemetry({ projectId: 'p', interceptors: [probe] });
    const t0 = Date.now();
    const r = await runLoop('sys', 'hi', { provider: new MockProvider([{ kind: 'assistant', content: 'done' }]), tools: [], telemetry, budget: { wallMs: 2 ** 32 } });
    expect(r.answer).toBe('done');
    expect(sig?.aborted).toBe(false);
    expect(deadlineAt - t0).toBeGreaterThan(MAX_TIMER_MS);
  });

  it('p7 case C: a finalAnswer run with the real budget guard and a probe hook answers at the wall; the final call\'s hook signal is live', async () => {
    const budgetBody = { budget: { state: 'ok', spentUsd: 1, softUsd: null, hardUsd: 100, periodStart: '2026-12-01', periodEnd: '2099-01-01' } };
    const guard = budgetGuard({ url: 'http://console.invalid/v1/budget', key: 'k', fetchImpl: (async () => new Response(JSON.stringify(budgetBody), { status: 200, headers: { 'content-type': 'application/json' } })) as typeof fetch, now: Date.now, log: () => {}, signal: new AbortController().signal });
    const seen: { finalAbortedAfter5ms?: boolean; finalDeadline?: number; workDeadline?: number } = {};
    const probe: Interceptor = { name: 'probe', async beforeModelCall(ctx, v) {
      if (v.tools.length === 0) { seen.finalDeadline = ctx.deadlineAt; await sleep(5); seen.finalAbortedAfter5ms = ctx.signal.aborted; }
      else seen.workDeadline = ctx.deadlineAt;
      return { action: 'allow' };
    } };
    const telemetry = createTelemetry({ projectId: 'p', interceptors: [guard.interceptor, probe] });
    // a model that calls a tool on every hop until the work time is used (p7: 100 ms per call, a 150 ms tool)
    const provider: Provider = { model: 'mock-model', async complete(_m: ProviderMessage[], tools: ProviderTool[], o: { remainingMs: number; signal?: AbortSignal }): Promise<ProviderResponse> {
      await new Promise<void>((res, rej) => { const t = setTimeout(res, 100); o.signal?.addEventListener('abort', () => { clearTimeout(t); rej(o.signal!.reason); }, { once: true }); });
      if (tools.length > 0) return { message: { role: 'assistant', content: null, tool_calls: [{ id: `c${Math.random()}`, type: 'function', function: { name: 'noop', arguments: '{}' } }] }, finishReason: 'tool_calls', usage: { promptTokens: 1, completionTokens: 1 } };
      return { message: { role: 'assistant', content: 'final answer' }, finishReason: 'stop', usage: { promptTokens: 1, completionTokens: 1 } };
    } };
    const noop = counted('noop', async () => { await sleep(150); return 'ok'; });
    const r = await runLoop('sys', 'hi', { provider, tools: [noop], telemetry, budget: { wallMs: 2_000, maxHops: 50 }, finalAnswer: { prompt: 'answer now', reserveMs: 800 } });
    expect(r.stopReason).toBe('budget-wall-answered');
    expect(r.answer).toBe('final answer');
    expect(seen.finalAbortedAfter5ms).toBe(false);
    expect(seen.finalDeadline! - seen.workDeadline!).toBe(800);
  });
});
