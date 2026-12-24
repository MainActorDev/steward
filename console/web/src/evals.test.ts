/** Evals pure parts (screen contract §20 conventions, §20.4 gate summary, §20.1 URL state and nav). */
import { describe, expect, it } from 'vitest';
import { ApiProblem } from '@/api/client';
import { gateHeaders } from '@/api/queries';
import { switchTarget } from '@/agents';
import { rel } from '@/format';
import { aboutCases, evalPct, evalRel, evalsAvailable, gateSummaryText, NO_GATE_TEXT, pts, score2, shortRef, suiteFilterOf, verdictPill } from '@/evals';
import { NAV, visibleNav } from '@/nav';
import { SUPPORT_GATE } from '@/components/evalsSample';

describe('evals formats', () => {
  it('pass rates: a percentage with at most one decimal; scores two decimals; drops in points', () => {
    expect(evalPct(0.86)).toBe('86%');
    expect(evalPct(0.945)).toBe('94.5%');
    expect(evalPct(1)).toBe('100%');
    expect(evalPct(0)).toBe('0%');
    expect(evalPct(null)).toBe('—');
    expect(score2(0.8)).toBe('0.80');
    expect(score2(0.789)).toBe('0.79');
    expect(pts(0.05)).toBe('5 pts');
    expect(pts(0.025)).toBe('2.5 pts');
    expect(aboutCases(9_190)).toBe('9,200');
  });

  it('a verdict is a pill with an icon and a word, never colour alone', () => {
    expect(verdictPill('pass')).toEqual({ status: 'ok', label: 'Pass' });
    expect(verdictPill('fail')).toEqual({ status: 'error', label: 'Fail' });
    expect(verdictPill('none')).toEqual({ status: 'skipped', label: 'No gate' });
  });
});

describe('gate summary (§20.4): one format everywhere', () => {
  it('the sample gate, in D5 order; the ref drops refs/heads/', () => {
    expect(gateSummaryText(SUPPORT_GATE)).toBe('pass rate ≥ 90% · helpfulness ≥ 0.80 · vs prod on main: drop ≤ 5 pts, no new failures');
  });
  it('each part only when set; another ref kept whole; no gate', () => {
    expect(gateSummaryText({ minPassRate: 0.95, onMissingBaseline: 'pass' })).toBe('pass rate ≥ 95%');
    expect(gateSummaryText({ minScores: { tone: 0.9 }, onMissingBaseline: 'pass' })).toBe('tone ≥ 0.90');
    expect(gateSummaryText({ baseline: { alias: 'prod', ref: 'refs/tags/v1', maxPassRateDrop: 0, noNewFailures: false }, onMissingBaseline: 'fail' })).toBe('vs prod on refs/tags/v1: drop ≤ 0 pts');
    expect(gateSummaryText(null)).toBe(NO_GATE_TEXT);
    expect(shortRef('refs/heads/release/1.2')).toBe('release/1.2');
  });
});

describe('suite page URL state (§20.1)', () => {
  it('range 30 | 90 | 365 (30 by default, as the sketch); ?ver= with ?agent= (written together); a version alone filters nothing', () => {
    expect(suiteFilterOf({})).toEqual({ range: '30', agent: null, version: null });
    expect(suiteFilterOf({ range: '90', agent: 'support-bot', ver: '7' })).toEqual({ range: '90', agent: 'support-bot', version: '7' });
    expect(suiteFilterOf({ range: '7', ver: '7' })).toEqual({ range: '30', agent: null, version: null });
    expect(suiteFilterOf({ agent: 'support-bot' })).toEqual({ range: '30', agent: null, version: null });
  });
});

describe('concurrency headers (§20): the real ETag, never If-Match: *', () => {
  it('a save, clear or delete sends If-Match with the ETag read; only the first gate sends If-None-Match: *', () => {
    expect(gateHeaders({ etag: 'b'.repeat(32) })).toEqual({ 'if-match': `"${'b'.repeat(32)}"` });
    expect(gateHeaders('first')).toEqual({ 'if-none-match': '*' });
  });
});

describe('nav and project switch (§20.1)', () => {
  it('Evals is a Control item shown only with the evals feature, current on every evals page', () => {
    const e = NAV.find((x) => x.id === 'evals')!;
    expect(e.enabled).toBe(true);
    expect(e.path('support-bot')).toBe('/p/support-bot/evals');
    expect(e.matches).toEqual(['evals', 'eval-suite', 'eval-run', 'eval-case']);
    const ids = (f: Set<'evals'> | Set<never>) => visibleNav(undefined, f).flatMap((g) => g.items.map((i) => i.id));
    expect(ids(new Set())).not.toContain('evals');
    expect(ids(new Set(['evals' as const]))).toContain('evals');
  });
  it('the feature check: shown on an answer or another error; hidden on a server without eval routes and while unknown', () => {
    const noRoute = new ApiProblem({ status: 404, code: 'NOT_FOUND', detail: 'no route GET /api/projects/p/evals' });
    expect(evalsAvailable(true, null)).toBe(true);
    expect(evalsAvailable(false, noRoute)).toBe(false);
    expect(evalsAvailable(false, new ApiProblem({ status: 500, code: 'INTERNAL' }))).toBe(true);
    expect(evalsAvailable(false, null)).toBe(false);
    expect(evalsAvailable(false, null, true)).toBe(true);
  });
  it('switching project from a suite, run or case page lands on the new project\'s suites list', () => {
    for (const n of ['eval-suite', 'eval-run', 'eval-case']) expect(switchTarget(n, { projectId: 'a', suite: 's' }, 'b')).toEqual({ name: 'evals', params: { projectId: 'b' } });
    expect(switchTarget('evals', { projectId: 'a' }, 'b')).toEqual({ name: 'evals', params: { projectId: 'b' } });
  });
});

describe('evalRel (owner ruling): "just now" under a minute on eval surfaces; the shared rel is unchanged', () => {
  it('0–59 s → just now (absolute in title); 60 s on as rel; rel itself still says "3 s ago"', () => {
    const now = Date.parse('2026-12-18T09:40:00.000Z');
    const at = (ms: number) => new Date(now - ms).toISOString();
    expect(evalRel(at(3_000), now)).toEqual({ text: 'just now', title: '2026-12-18 09:39:57 UTC' });
    expect(evalRel(at(59_000), now).text).toBe('just now');
    expect(evalRel(at(60_000), now).text).toBe('1 min ago');
    expect(evalRel(at(3 * 86_400_000), now).text).toBe('3 d ago');
    expect(evalRel(null, now).text).toBe('—');
    expect(rel(at(3_000), now).text).toBe('3 s ago');
  });
});
