/** Console stage 4.1 (plan 20261219T000000Z-butler-console-v1-phase-4, D2/K2): passive interceptors.
 *  A passive interceptor runs after every deciding interceptor, with the final value, only when the call was allowed;
 *  its return value is ignored, it is never awaited, a throw or a rejected promise is counted in
 *  `telemetry.stats().tapErrors` (never a deny), and it adds no decision note to any span. */

import { describe, expect, it } from 'vitest';
import { runLoop, type LoopTool } from '../src/loop.ts';
import { MockProvider, type ScriptedTurn } from '../src/provider/mock.ts';
import { createTelemetry, type Interceptor } from '../src/telemetry/hooks.ts';
import { memorySink } from '../src/telemetry/sinks/sqlite.ts';
import type { StewardEvent } from '../src/telemetry/events.ts';

const script = (): ScriptedTurn[] => [
  { kind: 'assistant', content: null, toolCalls: [{ id: 'c1', type: 'function', function: { name: 'echo', arguments: '{"x":"v"}' } }] },
  { kind: 'assistant', content: 'done' },
];
const echo = (): LoopTool => ({ name: 'echo', description: 'echo', parameters: { type: 'object' }, async execute(a) { return `result:${String(a['x'])}`; } });

/** a passive tap recording what each point received */
function tap(calls: string[], extra: Partial<Interceptor> = {}): Interceptor {
  return {
    name: 'tap', passive: true,
    beforeModelCall: (_c, v) => { calls.push(`bm:${v.messages.map((m) => m.content ?? '').join('|')}`); return { action: 'deny', reason: 'ignored' }; },
    afterModelCall: (_c, v) => { calls.push(`am:${v.message.content ?? 'tool_calls'}`); return { action: 'deny', reason: 'ignored' }; },
    beforeToolCall: (_c, v) => { calls.push(`bt:${JSON.stringify(v.args)}`); return { action: 'deny', reason: 'ignored' }; },
    afterToolCall: (_c, v) => { calls.push(`at:${v.result}:${v.isError}`); return { action: 'deny', reason: 'ignored' }; },
    ...extra,
  };
}

const modifier: Interceptor = {
  name: 'app.modify',
  beforeModelCall: (_c, v) => ({ action: 'modify', value: { messages: [...v.messages, { role: 'user', content: 'added' }], tools: v.tools } }),
  beforeToolCall: () => ({ action: 'modify', value: { args: { x: 'changed' } } }),
  afterToolCall: (_c, v) => ({ action: 'modify', value: { result: `${v.result}+mod` } }),
};

async function run(interceptors: Interceptor[], provider = new MockProvider(script())) {
  const m = memorySink();
  const telemetry = createTelemetry({ projectId: 'p', observers: [m.observe], interceptors });
  const r = await runLoop('sys', 'hi', { provider, tools: [echo()], telemetry });
  return { r, events: m.events, telemetry };
}

describe('passive interceptors (D2, K2)', () => {
  it('see the final value after a modifying interceptor; their own answer (even deny) is ignored', async () => {
    const calls: string[] = [];
    const { r } = await run([modifier, tap(calls)]);
    expect(r.answer).toBe('done');
    expect(calls).toContain('bm:sys|hi|added');
    expect(calls).toContain('bt:{"x":"changed"}');
    expect(calls).toContain('at:result:changed+mod:false');
    expect(calls).toContain('am:done');
  });

  it('are not called when a deciding interceptor denies (model call and tool call)', async () => {
    const calls: string[] = [];
    const denyTool: Interceptor = { name: 'gate', beforeToolCall: () => ({ action: 'deny', reason: 'no' }) };
    await run([tap(calls), denyTool]);
    expect(calls.some((c) => c.startsWith('bt:') || c.startsWith('at:'))).toBe(false);
    const calls2: string[] = [];
    const denyModel: Interceptor = { name: 'quota', beforeModelCall: () => ({ action: 'deny', reason: 'over' }) };
    await expect(run([denyModel, tap(calls2)])).rejects.toThrow(/HOOK_DENIED/);
    expect(calls2).toEqual([]);
    const calls3: string[] = [];
    const denyAnswer: Interceptor = { name: 'filter', afterModelCall: () => ({ action: 'deny', reason: 'bad answer' }) };
    await expect(run([denyAnswer, tap(calls3)])).rejects.toThrow(/HOOK_DENIED/);
    expect(calls3.filter((c) => c.startsWith('am:'))).toEqual([]);
    expect(calls3.filter((c) => c.startsWith('bm:'))).toHaveLength(1); // the allowed before-call still ran
  });

  it('a throw and a rejected promise are counted in tapErrors; the run completes', async () => {
    const thrower: Interceptor = { name: 'boom', passive: true, beforeModelCall: () => { throw new Error('tap bug'); } };
    const rejecter: Interceptor = { name: 'reject', passive: true, afterToolCall: () => Promise.reject(new Error('async tap bug')) };
    const { r, telemetry, events } = await run([thrower, rejecter]);
    expect(r.answer).toBe('done');
    await new Promise((res) => setImmediate(res)); // the rejection's .catch runs on a later microtask
    expect(telemetry.stats().tapErrors).toBe(3); // two model calls + one tool result
    expect(events.find((e) => e.type === 'run.end')).toMatchObject({ status: 'ok' });
  });

  it('add no decision note to any span', async () => {
    const { events } = await run([tap([])]);
    const ends = events.filter((e): e is Extract<StewardEvent, { type: 'model.end' | 'tool.end' }> => e.type === 'model.end' || e.type === 'tool.end');
    expect(ends.length).toBe(3);
    for (const e of ends) expect(e.decisions).toBeUndefined();
    const { events: withDecider } = await run([tap([]), { name: 'ok', beforeToolCall: () => ({ action: 'allow' }) }]);
    const tool = withDecider.find((e) => e.type === 'tool.end') as Extract<StewardEvent, { type: 'tool.end' }>;
    expect(tool.decisions).toEqual([{ hook: 'ok', action: 'allow' }]);
  });

  it('a never-resolving passive hook does not delay the run', async () => {
    const slow: Interceptor = {
      name: 'slow', passive: true,
      beforeModelCall: () => new Promise(() => undefined), afterModelCall: () => new Promise(() => undefined),
      beforeToolCall: () => new Promise(() => undefined), afterToolCall: () => new Promise(() => undefined),
    };
    const t0 = Date.now();
    const out = await Promise.race([run([slow]).then((x) => x.r.answer), new Promise<string>((res) => setTimeout(() => res('timed out'), 2_000))]);
    expect(out).toBe('done');
    expect(Date.now() - t0).toBeLessThan(2_000);
  });

  it('registration order (passive first or last) gives the same calls', async () => {
    const order = (passiveFirst: boolean) => {
      const calls: string[] = [];
      const decider: Interceptor = {
        name: 'decider',
        beforeModelCall: (_c, v) => { calls.push(`decider:${v.messages.length}`); return { action: 'modify', value: { messages: v.messages.slice(0, 2), tools: v.tools } }; },
      };
      const t = tap(calls);
      return { calls, list: passiveFirst ? [t, decider] : [decider, t] };
    };
    const a = order(true); const b = order(false);
    await run(a.list); await run(b.list);
    expect(a.calls).toEqual(b.calls);
    expect(a.calls[0]).toBe('decider:2');
    expect(a.calls[1]).toBe('bm:sys|hi');
  });

  it('stats() carries tapErrors 0 without passive interceptors; names stay unique across both kinds', () => {
    expect(createTelemetry({ projectId: 'p' }).stats()).toEqual({ events: 0, observerErrors: 0, tapErrors: 0, invalidCallers: 0 });
    expect(() => createTelemetry({ projectId: 'p', interceptors: [{ name: 'a' }, { name: 'a', passive: true }] })).toThrow(/duplicate/);
  });
});
