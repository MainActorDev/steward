/** Run-page pure parts (screen contract §20.12): title time, verdict banner, the baseline line from the run's gate
 *  snapshot (owner-approved G2, G3), and the case Trace cell (plan 13b break: "run not stored" stays unclickable). */
import { describe, expect, it } from 'vitest';
import { baselineLine, runTitleTime, shortGitRef, traceCell, verdictBanner } from '@/evals';
import { SUPPORT_GATE } from '@/components/evalsSample';

describe('run page parts (§20.12)', () => {
  it('title time: absolute UTC without the zone word; the Git cell drops refs/heads/ and /merge', () => {
    expect(runTitleTime('2026-12-18T09:15:00.000Z')).toBe('2026-12-18 09:15:00');
    expect(shortGitRef('refs/pull/412/merge')).toBe('refs/pull/412');
    expect(shortGitRef('refs/heads/main')).toBe('main');
  });

  it('the verdict banner: tone and "Failed the gate · 86% (172 of 200 cases)"', () => {
    expect(verdictBanner({ verdict: 'fail', passRate: 0.86, passed: 172, cases: 200 })).toEqual({ tone: 'danger', title: 'Failed the gate · 86% (172 of 200 cases)' });
    expect(verdictBanner({ verdict: 'pass', passRate: 0.93, passed: 186, cases: 200 })).toEqual({ tone: 'success', title: 'Passed the gate · 93% (186 of 200 cases)' });
    expect(verdictBanner({ verdict: 'none', passRate: 0.906, passed: 58, cases: 64 }).title).toBe('No gate: recorded only · 90.6% (58 of 64 cases)');
    expect(verdictBanner({ verdict: 'fail', passRate: 0.95, passed: 950, cases: 1000 }).title).toBe('Failed the gate · 95% (950 of 1,000 cases)');
  });

  it('the baseline line: no rule, none yet (alias version at post time), found (time and pass rate)', () => {
    expect(baselineLine({ gate: { minPassRate: 0.95, onMissingBaseline: 'pass' }, baseline: null, agentId: 'refund-agent', aliasVersion: null })).toEqual({ kind: 'norule' });
    expect(baselineLine({ gate: null, baseline: null, agentId: null, aliasVersion: null })).toEqual({ kind: 'norule' });
    expect(baselineLine({ gate: SUPPORT_GATE, baseline: null, agentId: 'support-bot', aliasVersion: '7' })).toEqual({ kind: 'none', agentId: 'support-bot', version: '7', alias: 'prod', ref: 'refs/heads/main' });
    const b = { runId: 'b1', alias: 'prod', version: '7', ref: 'refs/heads/main', passRate: 0.93, receivedAt: '2026-12-18T07:35:00.000Z' };
    expect(baselineLine({ gate: SUPPORT_GATE, baseline: b, agentId: 'support-bot', aliasVersion: '7' })).toEqual({ kind: 'found', ...b });
  });

  it('the Trace cell: Open run · run in another project · run not stored (no link) · no trace', () => {
    const c = { traceId: 'ab'.repeat(16), runId: 'run_1', runStored: true };
    expect(traceCell(c, 'support-bot', 'support-bot')).toEqual({ kind: 'open', href: '/p/support-bot/runs/run_1' });
    expect(traceCell(c, 'support-bot', 'eval-sandbox')).toEqual({ kind: 'xproj', href: '/p/eval-sandbox/runs/run_1', project: 'eval-sandbox' });
    expect(traceCell({ ...c, runStored: false }, 'support-bot', 'support-bot')).toEqual({ kind: 'notstored' });
    expect(traceCell(c, 'support-bot', null)).toEqual({ kind: 'notstored' });
    expect(traceCell({ ...c, runId: null, traceId: null }, 'support-bot', 'support-bot')).toEqual({ kind: 'none' });
  });
});
