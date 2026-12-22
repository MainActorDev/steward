/** Console stage 6.1, review V14 (plan 20261222T101016Z-butler-console-v1-phase-6, §6.1, §8, done-when 13; probe p7 D/E).
 *  The loop's wall signals were `AbortSignal.timeout(remainingMs)`: from 2^31 ms Node sets the timer to 1 ms (with a
 *  `TimeoutOverflowWarning`), so the run failed `BUDGET_EXCEEDED` almost at once; from 2^32 ms the call throws a
 *  `RangeError`. Every loop timer now goes through `clampMs` (≤ 2^31−1 ms, ~24.8 days). */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runLoop, type LoopTool } from '../src/loop.ts';
import type { Provider, ProviderMessage, ProviderResponse, ProviderTool } from '../src/provider/types.ts';
import { MAX_TIMER_MS, clampMs, createTelemetry } from '../src/telemetry/hooks.ts';

/** answers after `ms` (or rejects with the signal's reason when it aborts first): a tool call while tools are offered
 *  and `toolFirst` is set, else the text answer */
function slowProvider(ms: number, toolFirst = false): Provider & { calls: number } {
  let calls = 0;
  return {
    model: 'mock-model',
    get calls() { return calls; },
    async complete(_m: ProviderMessage[], tools: ProviderTool[], opts: { remainingMs: number; signal?: AbortSignal }): Promise<ProviderResponse> {
      calls += 1;
      await new Promise<void>((resolve, reject) => {
        const t = setTimeout(resolve, ms);
        opts.signal?.addEventListener('abort', () => { clearTimeout(t); reject(opts.signal!.reason); }, { once: true });
      });
      if (toolFirst && calls === 1 && tools.length > 0) {
        return { message: { role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'wait', arguments: '{}' } }] }, finishReason: 'tool_calls', usage: { promptTokens: 1, completionTokens: 1 } };
      }
      return { message: { role: 'assistant', content: 'done' }, finishReason: 'stop', usage: { promptTokens: 1, completionTokens: 1 } };
    },
  };
}

/** sleeps until `Date.now()` has reached `at` (one timer can fire early; see test/final-answer.test.ts) */
async function sleepUntil(at: number): Promise<void> {
  while (Date.now() < at) await new Promise((r) => setTimeout(r, Math.max(1, at - Date.now())));
}

const waitTool: LoopTool = { name: 'wait', description: 'waits until the work deadline', parameters: { type: 'object' }, async execute(_a, ctx) { await sleepUntil(ctx.deadlineAt ?? Date.now()); return 'waited'; } };

let warnings: string[] = [];
const onWarning = (w: Error): void => { warnings.push(w.name); };
beforeEach(() => { warnings = []; process.on('warning', onWarning); });
afterEach(() => { process.off('warning', onWarning); });

describe('wall ceiling (V14)', () => {
  it('wallMs = 2^31 with a 100 ms provider answers (released: BUDGET_EXCEEDED after ~1 ms)', async () => {
    const t0 = Date.now();
    const r = await runLoop('sys', 'hi', { provider: slowProvider(100), tools: [], budget: { wallMs: 2 ** 31 } });
    expect(r.answer).toBe('done');
    expect(Date.now() - t0).toBeGreaterThanOrEqual(90);
    await new Promise((r) => setTimeout(r, 5));
    expect(warnings).not.toContain('TimeoutOverflowWarning');
  });

  it('wallMs = 2^31 with telemetry answers too, and run.end is ok', async () => {
    const ends: string[] = [];
    const telemetry = createTelemetry({ projectId: 'p', observers: [(e) => { if (e.type === 'run.end') ends.push(e.status); }] });
    const r = await runLoop('sys', 'hi', { provider: slowProvider(100), tools: [], budget: { wallMs: 2 ** 31 }, telemetry });
    expect(r.answer).toBe('done');
    expect(ends).toEqual(['ok']);
  });

  it('wallMs = 2^32 answers (released: RangeError from AbortSignal.timeout)', async () => {
    const r = await runLoop('sys', 'hi', { provider: slowProvider(50), tools: [], budget: { wallMs: 2 ** 32 } });
    expect(r.answer).toBe('done');
  });

  it('a final-answer call with more than 2^31 ms left answers (the second wall signal)', async () => {
    const provider = slowProvider(100, true);
    // work time 300 ms, then the answer call has ~2^31 + 700 ms left
    const r = await runLoop('sys', 'hi', {
      provider, tools: [waitTool], budget: { wallMs: 2 ** 31 + 1_000 },
      finalAnswer: { reserveMs: 2 ** 31 + 700, prompt: 'time is up' },
    });
    expect(r.stopReason).toBe('budget-wall-answered');
    expect(r.answer).toBe('done');
    expect(provider.calls).toBe(2);
  });
});

describe('clampMs', () => {
  it('whole ms in [0, 2^31−1]: negative → 0, fractional → floor, NaN → 0, too long or Infinity → the ceiling', () => {
    expect(MAX_TIMER_MS).toBe(2_147_483_647);
    expect([-5, -0.5, 0, 0.9, 1.5, 1000, MAX_TIMER_MS, 2 ** 31, 2 ** 32, Infinity, -Infinity, Number.NaN].map(clampMs))
      .toEqual([0, 0, 0, 0, 1, 1000, MAX_TIMER_MS, MAX_TIMER_MS, MAX_TIMER_MS, MAX_TIMER_MS, 0, 0]);
    // every value it returns is a delay AbortSignal.timeout takes without a throw
    for (const v of [-1, 2 ** 32, Infinity, Number.NaN, 0.5]) expect(() => AbortSignal.timeout(clampMs(v))).not.toThrow();
  });
});
