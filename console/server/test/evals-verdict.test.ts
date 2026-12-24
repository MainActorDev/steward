/** The pure verdict function (phase-8 plan D5, D6, D26; §13 items 4, 13, 15, 16 at the unit level — the store tests
 *  replay the p10/p10r3/p10r4 sequences against the database in chunk B). Reason lines match the 8.1 contract
 *  fixture `contracts/evals/v1/answer.json` word for word. */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { canonicalGate, computeVerdict, gateEtag, NULL_GATE_ETAG, runFacts, type Baseline, type Gate } from '../src/evals/verdict.ts';

const gate = (g: Partial<Gate> = {}): Gate => ({ onMissingBaseline: 'pass', ...g });
const vsProd = (o: Partial<NonNullable<Gate['baseline']>> = {}): NonNullable<Gate['baseline']> => ({ alias: 'prod', ref: 'refs/heads/main', maxPassRateDrop: 0, noNewFailures: true, ...o });
const cases = (n: number, failing: string[] = [], scores?: (i: number) => Record<string, number>) =>
  Array.from({ length: n }, (_, i) => ({ id: `c${i + 1}`, pass: !failing.includes(`c${i + 1}`), ...(scores ? { scores: scores(i) } : {}) }));
const found = (passing: string[], total = 10, o: Partial<Extract<Baseline, { kind: 'found' }>> = {}): Baseline =>
  ({ kind: 'found', runId: '7d0c4a52-91b3-4c7e-8f2a-3b4c5d6e7f80', alias: 'prod', version: '7', ref: 'refs/heads/main', cases: total, passed: passing.length, passing: new Set(passing), ...o });
const all10 = Array.from({ length: 10 }, (_, i) => `c${i + 1}`);

describe('computeVerdict', () => {
  it('no gate → none, no reasons (recorded only)', () => {
    expect(computeVerdict(null, runFacts(cases(3, ['c1'])), { kind: 'none' })).toEqual({ verdict: 'none', reasons: [], baseline: null, newlyFailing: [] });
  });

  it('the contract answer: rate under minPassRate + one newly failing case → exactly the fixture\'s reasons and baseline', () => {
    const answer = JSON.parse(readFileSync(fileURLToPath(new URL('../../../contracts/evals/v1/answer.json', import.meta.url)), 'utf8'));
    const run = runFacts([{ id: 'password-reset', pass: true, scores: { exact: 1 } }, { id: 'refund-policy', pass: false, scores: { exact: 0 } }]);
    // a drop of up to 1 allowed, so only the two fixture reasons fire
    const v = computeVerdict(gate({ minPassRate: 0.9, baseline: vsProd({ maxPassRateDrop: 1 }) }), run, found(['password-reset', 'refund-policy'], 2, { runId: answer.baseline.runId }));
    expect(v.verdict).toBe(answer.verdict);
    expect(v.reasons).toEqual(answer.reasons);
    expect(v.baseline).toEqual({ runId: answer.baseline.runId, alias: 'prod', version: '7', ref: 'refs/heads/main', passRate: 1 });
    expect(run.scoreMeans).toEqual(answer.scoreMeans);
  });

  it('minPassRate: equal passes (no float edge), below fails', () => {
    expect(computeVerdict(gate({ minPassRate: 0.85 }), runFacts(cases(20, ['c1', 'c2', 'c3'])), { kind: 'none' }).verdict).toBe('pass');
    const v = computeVerdict(gate({ minPassRate: 0.85 }), runFacts(cases(10, ['c4', 'c9'])), { kind: 'none' });
    expect(v).toMatchObject({ verdict: 'fail', reasons: ["pass rate 80% is below the minimum 85%"] });
  });

  it('minScores: a mean under its minimum fails; a score no case carries fails with its own reason', () => {
    const run = runFacts(cases(10, [], (i) => ({ exact: i < 9 ? 1 : 0 })));
    expect(run.scoreMeans['exact']).toBeCloseTo(0.9);
    expect(computeVerdict(gate({ minScores: { exact: 0.95, judge: 0.5 } }), run, { kind: 'none' }).reasons).toEqual([
      "exact mean 0.90 is below 0.95",
      'judge: no case carries this score (the gate needs a mean of 0.50)',
    ]);
    expect(computeVerdict(gate({ minScores: { exact: 0.9 } }), run, { kind: 'none' }).verdict).toBe('pass');
  });

  it('p10: c4 + c9 failing vs prod (v7) all passing → three reasons; only c9 failing at equal rate still fails (newly failing)', () => {
    const v = computeVerdict(gate({ minPassRate: 0.85, baseline: vsProd() }), runFacts(cases(10, ['c4', 'c9'])), found(all10));
    expect(v.verdict).toBe('fail');
    expect(v.reasons).toEqual([
      "pass rate 80% is below the minimum 85%",
      'pass rate dropped 20 pts vs the baseline (max 0)',
      '2 cases fail that passed on the baseline',
    ]);
    expect(v.newlyFailing).toEqual(['c4', 'c9']);
    const base = found(all10.filter((c) => c !== 'c4'));
    const w = computeVerdict(gate({ baseline: vsProd() }), runFacts(cases(10, ['c9'])), base);
    expect(w.reasons).toEqual(['1 case fails that passed on the baseline']);
  });

  it('maxPassRateDrop allows a drop up to its value; noNewFailures off ignores new failures but still reports them', () => {
    const v = computeVerdict(gate({ baseline: vsProd({ maxPassRateDrop: 0.1, noNewFailures: false }) }), runFacts(cases(10, ['c3'])), found(all10));
    expect(v).toMatchObject({ verdict: 'pass', reasons: [], newlyFailing: ['c3'] });
    expect(computeVerdict(gate({ baseline: vsProd({ maxPassRateDrop: 0.1, noNewFailures: false }) }), runFacts(cases(10, ['c3', 'c4'])), found(all10)).verdict).toBe('fail');
  });

  it('more than 20 newly failing ids → the first 20 and "and N more"', () => {
    const ids = Array.from({ length: 25 }, (_, i) => `c${i + 1}`);
    const v = computeVerdict(gate({ baseline: vsProd({ maxPassRateDrop: 1 }) }), runFacts(cases(30, ids)), found(Array.from({ length: 30 }, (_, i) => `c${i + 1}`), 30));
    expect(v.reasons).toEqual(['25 cases fail that passed on the baseline']);
  });

  it('missing baseline: onMissingBaseline pass → pass with the note; fail → fail with the same line', () => {
    const miss: Baseline = { kind: 'missing', agentId: 'support-bot', alias: 'prod', version: '8', ref: 'refs/heads/main' };
    expect(computeVerdict(gate({ baseline: vsProd() }), runFacts(cases(3)), miss)).toEqual({ verdict: 'pass', reasons: ['gate cannot resolve its baseline: no passing run of support-bot v8 (prod) on refs/heads/main yet; on missing baseline = pass; the first passing gated run on that ref becomes the baseline'], baseline: null, newlyFailing: [] });
    expect(computeVerdict(gate({ baseline: vsProd(), onMissingBaseline: 'fail' }), runFacts(cases(3)), miss).verdict).toBe('fail');
  });

  it('W3: an unresolvable baseline fails whatever onMissingBaseline says', () => {
    for (const why of ['the run has no agent id', 'agent writr not found', 'alias canary not found on agent writer']) {
      expect(computeVerdict(gate({ baseline: vsProd() }), runFacts(cases(3)), { kind: 'unresolvable', why })).toMatchObject({ verdict: 'fail', reasons: [`gate cannot resolve its baseline: ${why}`] });
    }
  });

  it('reasons from the thresholds come before a pass-verdict note; fails list order is stable', () => {
    const v = computeVerdict(gate({ minPassRate: 1, baseline: vsProd() }), runFacts(cases(2, ['c1'])), { kind: 'missing', agentId: 'support-bot', alias: 'prod', version: '7', ref: 'refs/heads/main' });
    expect(v.reasons).toEqual(["pass rate 50% is below the minimum 100%", 'gate cannot resolve its baseline: no passing run of support-bot v7 (prod) on refs/heads/main yet; on missing baseline = pass; the first passing gated run on that ref becomes the baseline']);
  });
});

describe('gate ETag (D25)', () => {
  it('null → md5(\'null\') = the 0009 column default; key order does not change the ETag; a value does', () => {
    expect(gateEtag(null)).toBe(NULL_GATE_ETAG);
    const a = gateEtag({ minPassRate: 0.9, onMissingBaseline: 'pass', baseline: vsProd() });
    const b = gateEtag({ baseline: { noNewFailures: true, maxPassRateDrop: 0, ref: 'refs/heads/main', alias: 'prod' }, onMissingBaseline: 'pass', minPassRate: 0.9 });
    expect(a).toBe(b);
    expect(a).not.toBe(gateEtag({ minPassRate: 0.91, onMissingBaseline: 'pass', baseline: vsProd() }));
    expect(canonicalGate({ onMissingBaseline: 'fail', minPassRate: 1 })).toBe('{"minPassRate":1,"onMissingBaseline":"fail"}');
  });
});
