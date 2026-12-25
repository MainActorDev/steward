/** Console stage 5.1 — the deny code (plan 20261221T152000Z-butler-console-v1-phase-5, §6.1, D1).
 *  A `beforeModelCall` deny may name a `DenyCode`; the loop keeps it in `model.end`, `run.end` and the `LoopError`.
 *  Without a code the outcome is byte-for-byte the p5 baseline (research/20261221-console-phase5-premises/out/p5-deny-code.v24.12.txt). */

import { describe, expect, it } from 'vitest';
import { runLoop, LoopError, type LoopTool } from '../src/loop.ts';
import { MockProvider } from '../src/provider/mock.ts';
import { createTelemetry, intercept, type Interceptor, type HookCtx } from '../src/telemetry/hooks.ts';
import type { StewardEvent } from '../src/telemetry/events.ts';

const echo: LoopTool = { name: 'echo', description: 'echo', parameters: { type: 'object' }, async execute() { return 'ok'; } };

async function denyRun(decision: Record<string, unknown>, point: 'beforeModelCall' | 'afterModelCall' | 'beforeToolCall' = 'beforeModelCall') {
  const events: StewardEvent[] = [];
  const guard = { name: 'steward.budget', [point]: () => decision } as unknown as Interceptor;
  const telemetry = createTelemetry({ projectId: 'p', observers: [(e) => events.push(e)], interceptors: [guard] });
  const provider = new MockProvider(point === 'beforeToolCall'
    ? [{ kind: 'assistant', content: null, toolCalls: [{ id: 'c1', type: 'function', function: { name: 'echo', arguments: '{}' } }] }, { kind: 'assistant', content: 'done' }]
    : [{ kind: 'assistant', content: 'x' }]);
  let err: LoopError | undefined;
  try { await runLoop('sys', 'hi', { provider, tools: [echo], telemetry }); } catch (e) { err = e as LoopError; }
  const pick = (t: string) => events.filter((e) => e.type === t).map((e) => {
    const x = e as unknown as Record<string, unknown>;
    return { status: x['status'], errorCode: x['errorCode'], decisions: x['decisions'] };
  });
  return { err, modelEnd: pick('model.end'), runEnd: pick('run.end'), toolEnd: pick('tool.end') };
}

describe('deny code (§6.1)', () => {
  it('no code: byte-for-byte the p5 baseline', async () => {
    const r = await denyRun({ action: 'deny', reason: 'monthly hard limit reached' });
    expect(r.err).toBeInstanceOf(LoopError);
    expect([r.err!.name, r.err!.code, r.err!.cause, r.err!.message]).toEqual(['LoopError', 'HOOK_DENIED', 'hook-denied', 'HOOK_DENIED: model call refused by steward.budget: monthly hard limit reached']);
    expect(JSON.stringify(r.modelEnd[0])).toBe('{"status":"denied","errorCode":"HOOK_DENIED","decisions":[{"hook":"steward.budget","action":"deny","reason":"monthly hard limit reached"}]}');
    expect(JSON.stringify(r.runEnd[0])).toBe('{"status":"error","errorCode":"HOOK_DENIED"}');
  });

  it('BUDGET_EXCEEDED: kept in model.end, run.end and the LoopError (cause budget-console)', async () => {
    const r = await denyRun({ action: 'deny', reason: 'monthly hard limit reached', code: 'BUDGET_EXCEEDED' });
    expect([r.err!.code, r.err!.cause, r.err!.message]).toEqual(['BUDGET_EXCEEDED', 'budget-console', 'BUDGET_EXCEEDED: model call refused by steward.budget: monthly hard limit reached']);
    expect(r.modelEnd).toEqual([{ status: 'denied', errorCode: 'BUDGET_EXCEEDED', decisions: [{ hook: 'steward.budget', action: 'deny', reason: 'monthly hard limit reached', code: 'BUDGET_EXCEEDED' }] }]);
    expect(r.runEnd).toEqual([{ status: 'error', errorCode: 'BUDGET_EXCEEDED', decisions: undefined }]);
  });

  it('an explicit HOOK_DENIED: same outcome as no code, the note names the code', async () => {
    const r = await denyRun({ action: 'deny', reason: 'no', code: 'HOOK_DENIED' });
    expect([r.err!.code, r.err!.cause]).toEqual(['HOOK_DENIED', 'hook-denied']);
    expect(r.modelEnd[0]!.decisions).toEqual([{ hook: 'steward.budget', action: 'deny', reason: 'no', code: 'HOOK_DENIED' }]);
    expect(r.runEnd[0]!.errorCode).toBe('HOOK_DENIED');
  });

  it('an unknown code (a JS caller) falls back to HOOK_DENIED and is still a deny', async () => {
    const r = await denyRun({ action: 'deny', reason: 'no', code: 'SOMETHING_ELSE' });
    expect([r.err!.code, r.err!.cause]).toEqual(['HOOK_DENIED', 'hook-denied']);
    expect(r.modelEnd[0]).toEqual({ status: 'denied', errorCode: 'HOOK_DENIED', decisions: [{ hook: 'steward.budget', action: 'deny', reason: 'no' }] });
    expect(r.runEnd[0]!.errorCode).toBe('HOOK_DENIED');
  });

  it('after-call denies keep HOOK_DENIED (D1), the note carries no code', async () => {
    const after = await denyRun({ action: 'deny', reason: 'no', code: 'BUDGET_EXCEEDED' }, 'afterModelCall');
    expect([after.err!.code, after.err!.cause]).toEqual(['HOOK_DENIED', 'hook-denied']);
    expect(after.modelEnd[0]!.errorCode).toBe('HOOK_DENIED');
    expect((after.modelEnd[0]!.decisions as Array<Record<string, unknown>>).every((n) => !('code' in n))).toBe(true);
  });

  it('a beforeToolCall deny keeps its code on the tool span (Console 6.1, D19); the run goes on', async () => {
    const late = await denyRun({ action: 'deny', reason: 'approval timed out', code: 'APPROVAL_TOO_LATE' }, 'beforeToolCall');
    expect(late.err).toBeUndefined();
    expect(late.toolEnd[0]).toEqual({ status: 'denied', errorCode: 'APPROVAL_TOO_LATE', decisions: [{ hook: 'steward.budget', action: 'deny', reason: 'approval timed out', code: 'APPROVAL_TOO_LATE' }] });
    expect(late.runEnd[0]).toEqual({ status: 'ok', errorCode: undefined, decisions: undefined });
    const budget = await denyRun({ action: 'deny', reason: 'no', code: 'BUDGET_EXCEEDED' }, 'beforeToolCall');
    expect(budget.toolEnd[0]).toEqual({ status: 'denied', errorCode: 'BUDGET_EXCEEDED', decisions: [{ hook: 'steward.budget', action: 'deny', reason: 'no', code: 'BUDGET_EXCEEDED' }] });
    const none = await denyRun({ action: 'deny', reason: 'no' }, 'beforeToolCall');
    expect(none.toolEnd[0]).toEqual({ status: 'denied', errorCode: 'HOOK_DENIED', decisions: [{ hook: 'steward.budget', action: 'deny', reason: 'no' }] });
    const unknown = await denyRun({ action: 'deny', reason: 'no', code: 'SOMETHING_ELSE' }, 'beforeToolCall');
    expect(unknown.toolEnd[0]).toEqual({ status: 'denied', errorCode: 'HOOK_DENIED', decisions: [{ hook: 'steward.budget', action: 'deny', reason: 'no' }] });
  });

  it('APPROVAL_TOO_LATE at beforeModelCall is not kept: the run ends HOOK_DENIED', async () => {
    const r = await denyRun({ action: 'deny', reason: 'no', code: 'APPROVAL_TOO_LATE' });
    expect([r.err!.code, r.err!.cause]).toEqual(['HOOK_DENIED', 'hook-denied']);
    expect(r.modelEnd[0]).toEqual({ status: 'denied', errorCode: 'HOOK_DENIED', decisions: [{ hook: 'steward.budget', action: 'deny', reason: 'no' }] });
  });

  // ---------------------------------------------------------------- the budget note (FOLLOW-UPS: the sketch's deny box)
  const NOTE = { state: 'hard', spentUsd: 60.018204, softUsd: 40, hardUsd: 60, periodEnd: '2027-01-01T00:00:00.000Z' };

  it('a BUDGET_EXCEEDED deny keeps a well-formed `budget` on its note (model.end); run.end and the error are unchanged', async () => {
    const r = await denyRun({ action: 'deny', reason: 'monthly hard limit reached', code: 'BUDGET_EXCEEDED', budget: NOTE });
    expect([r.err!.code, r.err!.cause, r.err!.message]).toEqual(['BUDGET_EXCEEDED', 'budget-console', 'BUDGET_EXCEEDED: model call refused by steward.budget: monthly hard limit reached']);
    expect(JSON.stringify(r.modelEnd[0])).toBe('{"status":"denied","errorCode":"BUDGET_EXCEEDED","decisions":[{"hook":"steward.budget","action":"deny","reason":"monthly hard limit reached","code":"BUDGET_EXCEEDED","budget":{"state":"hard","spentUsd":60.018204,"softUsd":40,"hardUsd":60,"periodEnd":"2027-01-01T00:00:00.000Z"}}]}');
    expect(r.runEnd).toEqual([{ status: 'error', errorCode: 'BUDGET_EXCEEDED', decisions: undefined }]);
    const nulls = await denyRun({ action: 'deny', reason: 'r', code: 'BUDGET_EXCEEDED', budget: { ...NOTE, softUsd: null, hardUsd: null } });
    expect((nulls.modelEnd[0]!.decisions as Array<Record<string, unknown>>)[0]!['budget']).toEqual({ ...NOTE, softUsd: null, hardUsd: null });
  });

  it('only the five known fields are copied: an extra field on the budget (free text) never reaches the event', async () => {
    const r = await denyRun({ action: 'deny', reason: 'r', code: 'BUDGET_EXCEEDED', budget: { ...NOTE, key: 'stw_k_secret', note: 'x' } });
    const b = (r.modelEnd[0]!.decisions as Array<Record<string, unknown>>)[0]!['budget'];
    expect(b).toEqual(NOTE);
    expect(JSON.stringify(r.modelEnd)).not.toContain('stw_k_secret');
  });

  it('a malformed budget is dropped and the deny stands (code kept)', async () => {
    const bad: unknown[] = [
      null, 'hard', [NOTE],
      { ...NOTE, state: 'ok' }, { ...NOTE, state: 'soft' }, { ...NOTE, state: undefined },
      { ...NOTE, spentUsd: '60' }, { ...NOTE, spentUsd: Number.NaN }, { ...NOTE, spentUsd: Infinity }, { ...NOTE, spentUsd: -1 },
      { ...NOTE, softUsd: undefined }, { ...NOTE, softUsd: -5 }, { ...NOTE, hardUsd: '60' }, { ...NOTE, hardUsd: Number.NaN },
      { ...NOTE, periodEnd: undefined }, { ...NOTE, periodEnd: 'soon' }, { ...NOTE, periodEnd: 1767225600000 }, { ...NOTE, periodEnd: `2027-01-01T00:00:00.000Z${' '.repeat(64)}` },
      // parseable by Date.parse but over the 64-character cap (free text riding in a date field)
      { ...NOTE, periodEnd: 'Fri Jan 01 2027 00:00:00 GMT+0000 (Coordinated Universal Time with a long trailing comment)' },
    ];
    for (const budget of bad) {
      const r = await denyRun({ action: 'deny', reason: 'r', code: 'BUDGET_EXCEEDED', budget });
      expect(r.err!.code).toBe('BUDGET_EXCEEDED');
      expect(r.modelEnd[0]!.decisions, JSON.stringify(budget)).toEqual([{ hook: 'steward.budget', action: 'deny', reason: 'r', code: 'BUDGET_EXCEEDED' }]);
    }
  });

  it('a budget without the kept BUDGET_EXCEEDED code is dropped (no code, HOOK_DENIED, an after-call deny)', async () => {
    for (const d of [{ action: 'deny', reason: 'r', budget: NOTE }, { action: 'deny', reason: 'r', code: 'HOOK_DENIED', budget: NOTE }, { action: 'deny', reason: 'r', code: 'APPROVAL_TOO_LATE', budget: NOTE }]) {
      const r = await denyRun(d);
      expect((r.modelEnd[0]!.decisions as Array<Record<string, unknown>>).every((n) => !('budget' in n))).toBe(true);
    }
    const after = await denyRun({ action: 'deny', reason: 'r', code: 'BUDGET_EXCEEDED', budget: NOTE }, 'afterModelCall');
    expect((after.modelEnd[0]!.decisions as Array<Record<string, unknown>>).every((n) => !('budget' in n))).toBe(true);
  });

  it('a BUDGET_EXCEEDED deny at beforeToolCall keeps the budget on the tool span', async () => {
    const r = await denyRun({ action: 'deny', reason: 'r', code: 'BUDGET_EXCEEDED', budget: NOTE }, 'beforeToolCall');
    expect(r.toolEnd[0]).toEqual({ status: 'denied', errorCode: 'BUDGET_EXCEEDED', decisions: [{ hook: 'steward.budget', action: 'deny', reason: 'r', code: 'BUDGET_EXCEEDED', budget: NOTE }] });
  });

  it('intercept() keeps the FIRST denying interceptor\'s code', async () => {
    const ctx: HookCtx = { projectId: 'p', traceId: 't', runId: 'r', spanId: 's', hop: 1, signal: new AbortController().signal, deadlineAt: Date.now() + 60_000 };
    const ics: Interceptor[] = [
      { name: 'a', beforeModelCall: () => ({ action: 'allow' }) },
      { name: 'b', beforeModelCall: () => ({ action: 'deny', reason: 'first', code: 'BUDGET_EXCEEDED' }) },
      { name: 'c', beforeModelCall: () => ({ action: 'deny', reason: 'second', code: 'HOOK_DENIED' }) },
    ];
    const out = await intercept(ics, 'beforeModelCall', ctx, { messages: [], tools: [] }, (_c, m: { messages: never[]; tools: never[] }) => m);
    expect(out.ok).toBe(false);
    if (!out.ok) expect([out.hook, out.code, out.reason]).toEqual(['b', 'BUDGET_EXCEEDED', 'first']);
    const thrown = await intercept([{ name: 'x', beforeModelCall: () => { throw new Error('boom'); } }], 'beforeModelCall', ctx, { messages: [], tools: [] }, (_c, m: { messages: never[]; tools: never[] }) => m);
    if (!thrown.ok) expect(thrown.code).toBe('HOOK_DENIED'); else throw new Error('a throw must deny');
  });
});
