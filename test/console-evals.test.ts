import { describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { evalAuthoring, evalBudget, evalRetrieval, type EvalResult } from '../src/eval.ts';
import { MockProvider, type ScriptedTurn } from '../src/provider/mock.ts';
import { createTelemetry } from '../src/telemetry/hooks.ts';
import type { StewardEvent } from '../src/telemetry/events.ts';
import type { LoopTool } from '../src/loop.ts';
import {
  EVAL_BODY_MAX_BYTES, EvalLocalError, buildEvalRuns, checkRunBody, cutText, fitBody, parseResultsFile, writeResults,
  type EvalRunBody,
} from '../src/console/evals.ts';

/** Console phase 8, stage 8.1 (SDK 0.14.0): harness trace links (Done-when 1, 12, 15) and the results body / fit step
 *  (2, 4, 13). The reporter and the CLI are covered further down as they land. */

const noop: LoopTool = { name: 'noop', description: 'n', parameters: { type: 'object', properties: {} }, execute: async () => 'ok' };
const loopForever: ScriptedTurn[] = Array.from({ length: 10 }, (_, i) => ({ kind: 'assistant' as const, content: null, toolCalls: [{ id: `t${i}`, type: 'function' as const, function: { name: 'noop', arguments: '{}' } }] }));
const answer = (text: string): ScriptedTurn[] => [{ kind: 'assistant', content: text }];

function collect() {
  const events: StewardEvent[] = [];
  const telemetry = createTelemetry({ projectId: 'evals-test', observers: [(e) => { events.push(e); }] });
  return { events, telemetry };
}

describe('harness trace links (8.1 items 1, 12, 15)', () => {
  it('runs each loop case with a fresh traceId/runId, the eval session and name, and the agent on every event', async () => {
    const { events, telemetry } = collect();
    const r = await evalAuthoring({
      suite: 'authoring-a',
      runKey: 'run-key-0001',
      telemetry,
      agent: { id: 'support-agent', version: '7' },
      cases: [
        { name: 'first', provider: new MockProvider(answer('ok')), tools: [], judge: () => ({ errors: [], scores: { exact: 1 } }) },
        { name: 'second', id: 'case-2', provider: new MockProvider(answer('bad')), tools: [], judge: () => ['missing steps'] },
      ],
    });
    expect(r.suite).toBe('authoring-a');
    expect(r.runKey).toBe('run-key-0001');
    const [a, b] = r.cases;
    expect(a!.id).toBe('first');
    expect(b!.id).toBe('case-2');
    expect(a!.scores).toEqual({ exact: 1 });
    expect(a!.traceId).toMatch(/^[0-9a-f]{32}$/);
    expect(a!.runId).toMatch(/^[0-9a-f]{16}$/);
    expect(a!.traceId).not.toBe(b!.traceId);
    for (const c of [a!, b!]) {
      const mine = events.filter((e) => e.traceId === c.traceId);
      expect(mine.length).toBeGreaterThanOrEqual(4);
      for (const e of mine) {
        expect(e.runId).toBe(c.runId);
        expect(e.sessionId).toBe('eval:run-key-0001');
        expect(e.agent).toEqual({ id: 'support-agent', version: '7' });
      }
      const start = mine.find((e) => e.type === 'run.start');
      expect(start && start.type === 'run.start' ? start.name : '').toBe(`eval authoring-a/${c.id}`);
      expect(start!.spanId).toBe(c.runId);
    }
    // every event belongs to a case (no stray runs)
    expect(new Set(events.map((e) => e.traceId))).toEqual(new Set([a!.traceId, b!.traceId]));
  });

  it('budget cases are traced too; without telemetry no ids and no events (D24)', async () => {
    const { events, telemetry } = collect();
    const traced = await evalBudget({ telemetry, cases: [{ name: 'hops', given: loopForever, expect: { code: 'BUDGET_EXCEEDED' } }], tools: [noop] });
    expect(traced.cases[0]!.pass).toBe(true);
    expect(traced.cases[0]!.traceId).toMatch(/^[0-9a-f]{32}$/);
    expect(events.every((e) => e.traceId === traced.cases[0]!.traceId && e.sessionId === `eval:${traced.runKey}`)).toBe(true);
    expect(events.find((e) => e.type === 'run.start')).toBeDefined();

    const before = events.length;
    const plain = await evalBudget({ cases: [{ name: 'hops', given: loopForever, expect: { code: 'BUDGET_EXCEEDED' } }], tools: [noop] });
    expect(plain.cases[0]).toEqual({ name: 'hops', id: 'hops', pass: true, metric: expect.any(String), detail: expect.any(String) });
    expect(plain.suite).toBe('budget');
    expect(events.length).toBe(before);
  });

  it('retrieval carries no trace; suite names default to the family and are checked', async () => {
    const r = await evalRetrieval({ retrieve: async () => [{ ref: 'kb-1', content: 'reset password' }], cases: [{ name: 'q', given: 'x', expect: 'reset' }] });
    expect(r.suite).toBe('retrieval');
    expect(r.runKey).toMatch(/^[0-9a-f-]{36}$/);
    expect(r.cases[0]).toEqual({ name: 'q', id: 'q', pass: true, metric: expect.any(String), detail: '' });
    await expect(evalRetrieval({ suite: 'Bad Suite', retrieve: async () => [], cases: [] })).rejects.toThrow(TypeError);
    await expect(evalRetrieval({ runKey: 'short', retrieve: async () => [], cases: [] })).rejects.toThrow(TypeError);
  });

  it('a judge that returns a plain error list still works (released shape)', async () => {
    const r = await evalAuthoring({ cases: [{ name: 'x', provider: new MockProvider(answer('ok')), tools: [], judge: () => [] }] });
    expect(r.passed).toBe(true);
    expect(r.cases[0]!.scores).toBeUndefined();
    expect(r.cases[0]!.traceId).toBeUndefined();
  });
});

const result = (suite: string, cases: EvalResult['cases'], runKey = 'rk-00000001'): EvalResult => ({ suite, cases, passRate: 1, passed: true, runKey });

describe('results body and fit step (8.1 items 2, 4, 13, 15)', () => {
  it('builds one D1 body per suite with meta, merges same-suite results, drops passing text', () => {
    const runs = buildEvalRuns([
      result('a', [{ name: 'one', pass: true, metric: 'm', detail: 'd', traceId: 'a'.repeat(32), runId: 'b'.repeat(16), scores: { exact: 1 } }]),
      result('a', [{ name: 'two', pass: false, metric: 'm2', detail: 'd2' }]),
      result('b', [{ name: 'one', pass: false, metric: 'mb', detail: '' }], 'rk-00000002'),
    ], { git: { sha: 'abcdef1', ref: 'refs/heads/main' }, agent: { id: 'support-agent', version: '3', alias: 'prod' } });
    expect(runs).toHaveLength(2);
    expect(runs[0]).toEqual({
      runKey: 'rk-00000001', suite: 'a', git: { sha: 'abcdef1', ref: 'refs/heads/main' }, agent: { id: 'support-agent', version: '3', alias: 'prod' },
      cases: [
        { id: 'one', pass: true, scores: { exact: 1 }, traceId: 'a'.repeat(32), runId: 'b'.repeat(16) },
        { id: 'two', pass: false, metric: 'm2', detail: 'd2' },
      ],
    });
    expect(runs[1]!.runKey).toBe('rk-00000002');
    expect(runs[1]!.cases).toEqual([{ id: 'one', pass: false, metric: 'mb' }]);
  });

  it('refuses duplicate case ids in one suite (also across merged results)', () => {
    expect(() => buildEvalRuns([result('a', [{ name: 'x', pass: true, metric: '', detail: '' }]), result('a', [{ name: 'x', pass: false, metric: '', detail: '' }])]))
      .toThrow(expect.objectContaining({ code: 'EVAL_DUPLICATE_CASE', path: 'cases[1].id' }));
  });

  it('refuses a secret in an identifier by path and class, never echoing it; redacts free text', () => {
    const key = 'sk-' + 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6';
    let err: unknown;
    try { buildEvalRuns([result('a', [{ name: `case ${key}`, pass: true, metric: '', detail: '' }])]); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(EvalLocalError);
    expect((err as EvalLocalError).code).toBe('EVAL_SECRET');
    expect((err as EvalLocalError).message).not.toContain(key);
    expect((err as EvalLocalError).message).toContain('cases[0].id');
    const [run] = buildEvalRuns([result('a', [{ name: 'c', pass: false, metric: `m ${key}`, detail: `model said "${key}"\u0000` }])]);
    expect(JSON.stringify(run)).not.toContain(key);
    expect(run!.cases[0]!.detail).toContain('[REDACTED:');
    expect(run!.cases[0]!.detail).toContain('\uFFFD');
  });

  it('refuses poison identifiers and out-of-range scores locally', () => {
    const base: EvalRunBody = { runKey: 'rk-00000001', suite: 'a', cases: [{ id: 'x', pass: true }] };
    expect(() => checkRunBody({ ...base, cases: [{ id: 'a\u0000', pass: true }] })).toThrow(/U\+0000/);
    expect(() => checkRunBody({ ...base, cases: [{ id: '\ud800', pass: true }] })).toThrow(/lone surrogate/);
    expect(() => checkRunBody({ ...base, cases: [{ id: 'x', pass: true, scores: { exact: 1.5 } }] })).toThrow(/\[0, 1\]/);
    expect(() => checkRunBody({ ...base, cases: [{ id: 'x', pass: true, scores: Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`s${i}`, 0])) }] })).toThrow(/at most 8/);
    expect(() => checkRunBody({ ...base, cases: [] })).toThrow(expect.objectContaining({ code: 'EVAL_NO_CASES' }));
    expect(() => checkRunBody({ ...base, cases: Array.from({ length: 1001 }, (_, i) => ({ id: `c${i}`, pass: true })) })).toThrow(/at most 1000/);
  });

  it('cuts text by code points with an ellipsis', () => {
    expect(cutText('abcdef', 4)).toBe('abc…');
    expect(cutText('\u{1F600}'.repeat(5), 3)).toBe('\u{1F600}\u{1F600}…');
    expect(cutText('abc', 3)).toBe('abc');
  });

  // p5's worst cases: 1,000 cases with 128-emoji ids, 8 long score names and text at the limits
  const four = '\u{1F600}';
  const worstScores = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [String(i).padStart(32, 'x'), 0.12345678901234568]));
  const worstRun = (text: (i: number) => string, pass = false): EvalRunBody => ({
    runKey: 'r'.repeat(64), suite: 's'.repeat(128), git: { sha: 'a'.repeat(40), ref: four.repeat(200) },
    agent: { id: 'a'.repeat(128), version: four.repeat(128), alias: 'a'.repeat(32) },
    cases: Array.from({ length: 1000 }, (_, i) => ({ id: `${String(i).padStart(4, '0')}${four.repeat(124)}`, pass, scores: worstScores, traceId: 'ab'.repeat(16), metric: text(i), detail: text(i) })),
  });

  it('fits p5 worst cases under 1 MiB by shortening failing text evenly (4-byte and control-char text)', () => {
    for (const t of [() => four.repeat(1000), () => '\u001f'.repeat(1000)]) {
      const f = fitBody(worstRun(t));
      expect(f.bytes).toBeLessThanOrEqual(EVAL_BODY_MAX_BYTES);
      expect(Buffer.byteLength(JSON.stringify(f.body))).toBe(f.bytes);
      expect(f.shortened).toBe(true);
      const lens = new Set(f.body.cases.map((c) => (c.detail ?? '').length));
      expect(lens.size).toBe(1); // evenly
      expect(f.body.cases[0]!.detail?.endsWith('…') ?? true).toBe(true);
    }
    // passing cases lose their text and fit without shortening
    const p = fitBody(worstRun(() => four.repeat(1000), true));
    expect(p.shortened).toBe(false);
    expect(p.body.cases.every((c) => c.metric === undefined && c.detail === undefined)).toBe(true);
  });

  it('refuses locally when even text-free the run is over the limit', () => {
    const f = () => fitBody(worstRun(() => 'x'), 500_000);
    expect(f).toThrow(expect.objectContaining({ code: 'EVAL_TOO_LARGE' }));
  });

  it('caps metric at 200 and detail at 1,000 code points even when the body is small', () => {
    const f = fitBody({ runKey: 'rk-00000001', suite: 'a', cases: [{ id: 'x', pass: false, metric: 'm'.repeat(300), detail: 'd'.repeat(2000) }] });
    expect([...f.body.cases[0]!.metric!].length).toBe(200);
    expect([...f.body.cases[0]!.detail!].length).toBe(1000);
  });

  it('writeResults writes the envelope; a second write keeps the runKey; parse re-checks and re-fits', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'steward-evals-'));
    try {
      const results = [result('a', [{ name: 'x', pass: false, metric: 'm', detail: 'd' }], 'rk-stable-01')];
      const path = join(dir, 'sub', 'eval-results.json');
      await writeResults(path, results, { git: { sha: 'abcdef1' } });
      const first = readFileSync(path, 'utf8');
      await writeResults(path, results, { git: { sha: 'abcdef1' } });
      expect(readFileSync(path, 'utf8')).toBe(first);
      const parsed = parseResultsFile(first);
      expect(parsed.runs[0]!.runKey).toBe('rk-stable-01');
      expect(parsed.runs[0]!.git).toEqual({ sha: 'abcdef1' });
      expect(() => parseResultsFile('{')).toThrow(expect.objectContaining({ code: 'EVAL_INVALID' }));
      expect(() => parseResultsFile('{"stewardEvalResults":1,"runs":[]}')).toThrow(expect.objectContaining({ code: 'EVAL_NO_CASES' }));
      const twice = JSON.stringify({ stewardEvalResults: 1, runs: [JSON.parse(first).runs[0], JSON.parse(first).runs[0]] });
      expect(() => parseResultsFile(twice)).toThrow(/one run per suite/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
