import { describe, expect, it } from 'vitest';
import { ApiProblem } from './api/client';
import { budgetDenyBox, budgetInvalidField, budgetRoutesMissing, budgetsAvailable, checkLimits, meterPct, meterScale, monthJustStarted, MSG_ORDER, MSG_POSITIVE, parseLimit, periodLine } from './budget';

describe('budgetDenyBox (contract §18.9, sketch budgets.js:160-165): the denied model span\'s box', () => {
  const NOTE = { state: 'hard', spentUsd: 60.018204, softUsd: 40, hardUsd: 60, periodEnd: '2027-01-01T00:00:00.000Z' };
  const deny = { hook: 'steward.budget', action: 'deny', reason: 'the project\'s monthly hard budget is reached: …', code: 'BUDGET_EXCEEDED', budget: NOTE };
  const s = (o: { kind?: string; status?: string; errorCode?: string | null; decisions?: unknown } = {}) => ({ kind: o.kind ?? 'model', status: o.status ?? 'denied', errorCode: o.errorCode === undefined ? 'BUDGET_EXCEEDED' : o.errorCode, attrs: { decisions: o.decisions === undefined ? [deny] : o.decisions } });

  it('a budget deny with its note (SDK 0.16.0): the sketch\'s exact strings, money through usd()', () => {
    expect(budgetDenyBox(s())).toEqual({ hook: 'steward.budget', line: 'decision deny · code BUDGET_EXCEEDED · state hard · spent $60.02 of $60.00 hard' });
    expect(budgetDenyBox(s({ decisions: [{ ...deny, budget: { ...NOTE, spentUsd: 0.5, hardUsd: 0.25 } }] }))!.line).toBe('decision deny · code BUDGET_EXCEEDED · state hard · spent $0.5000 of $0.2500 hard');
    // the first deny note decides (the loop keeps the first denying interceptor); an allow before it does not matter
    expect(budgetDenyBox(s({ decisions: [{ hook: 'audit', action: 'allow' }, deny] }))!.hook).toBe('steward.budget');
    // the soft limit and the period end are not drawn: they do not change the line
    expect(budgetDenyBox(s({ decisions: [{ ...deny, budget: { ...NOTE, softUsd: null, periodEnd: 'x' } }] }))!.line).toBe('decision deny · code BUDGET_EXCEEDED · state hard · spent $60.02 of $60.00 hard');
  });

  it('no box (the released callout stays): older SDKs, other denials, a malformed note', () => {
    const bad: unknown[] = [
      undefined, null, 'x', [], { ...NOTE, state: 'soft' }, { ...NOTE, spentUsd: '60' }, { ...NOTE, spentUsd: -1 }, { ...NOTE, spentUsd: null },
      { ...NOTE, hardUsd: null }, { ...NOTE, hardUsd: 'sixty' }, { ...NOTE, hardUsd: -2 },
    ];
    for (const budget of bad) expect(budgetDenyBox(s({ decisions: [{ ...deny, budget }] })), JSON.stringify(budget)).toBeNull();
    const { budget: _b, ...old } = deny;
    expect(budgetDenyBox(s({ decisions: [old] }))).toBeNull(); // SDK ≤ 0.15
    expect(budgetDenyBox(s({ decisions: [{ ...deny, code: 'HOOK_DENIED' }] }))).toBeNull();
    expect(budgetDenyBox(s({ decisions: [{ ...deny, action: 'allow' }] }))).toBeNull();
    expect(budgetDenyBox(s({ errorCode: 'HOOK_DENIED' }))).toBeNull();
    expect(budgetDenyBox(s({ status: 'error' }))).toBeNull();
    expect(budgetDenyBox(s({ kind: 'tool' }))).toBeNull(); // the sketch draws it on the denied MODEL span only
    expect(budgetDenyBox(s({ decisions: 'deny' }))).toBeNull();
    expect(budgetDenyBox(s({ decisions: [{ hook: 'quota', action: 'deny', reason: 'r' }, deny] }))).toBeNull(); // the first deny is not the budget's
    expect(budgetDenyBox(s({ decisions: [{ ...deny, hook: 7 }] }))).toBeNull();
  });
});

describe('budget helpers (contract §18.2–18.4)', () => {
  it('one scale: the highest set limit sits at 80 %; past the hard limit the value is capped at 100 %', () => {
    expect(meterScale(40, 60)).toBe(75);
    expect(meterPct(60, meterScale(40, 60))).toBe(80);
    expect(meterPct(40, meterScale(40, 60))).toBeCloseTo(53.33, 2);
    expect(meterPct(500, meterScale(40, 60))).toBe(100);
    expect(meterScale(40, null)).toBe(50);
    expect(meterScale(null, null)).toBe(1);
  });

  it('period line: month name in UTC, the reset date and the viewer-local reset time', () => {
    expect(periodLine('2026-12-01T00:00:00.000Z', '2027-01-01T00:00:00.000Z', 'Asia/Jakarta')).toBe('December 2026 (UTC) · resets 1 Jan 2027, 00:00 UTC (07:00 your time)');
    expect(periodLine('2027-01-01T00:00:00.000Z', '2027-02-01T00:00:00.000Z', 'UTC')).toBe('January 2027 (UTC) · resets 1 Feb 2027, 00:00 UTC (00:00 your time)');
    expect(periodLine('2026-12-01T00:00:00.000Z', '2027-01-01T00:00:00.000Z', 'America/New_York')).toContain('(19:00 your time)');
  });

  it('the month just started: nothing spent, no call, within the first day of the period', () => {
    const start = Date.parse('2027-01-01T00:00:00Z');
    expect(monthJustStarted({ spentUsd: 0, periodStart: '2027-01-01T00:00:00.000Z' }, 0, start + 3_600_000)).toBe(true);
    expect(monthJustStarted({ spentUsd: 0, periodStart: '2027-01-01T00:00:00.000Z' }, 0, start + 2 * 86_400_000)).toBe(false);
    expect(monthJustStarted({ spentUsd: 0, periodStart: '2027-01-01T00:00:00.000Z' }, 3, start + 3_600_000)).toBe(false);
    expect(monthJustStarted({ spentUsd: 0.5, periodStart: '2027-01-01T00:00:00.000Z' }, 0, start + 3_600_000)).toBe(false);
  });

  it('limits: empty clears, > 0 passes, ≤ 0 and text are refused, soft > hard is refused on the soft field', () => {
    expect(parseLimit('')).toEqual({ ok: true, value: null });
    expect(parseLimit(' 40 ')).toEqual({ ok: true, value: 40 });
    expect(parseLimit('$1,250.50')).toEqual({ ok: true, value: 1250.5 });
    expect(parseLimit('0')).toEqual({ ok: false, msg: MSG_POSITIVE });
    expect(parseLimit('-5')).toEqual({ ok: false, msg: MSG_POSITIVE });
    expect(parseLimit('abc')).toEqual({ ok: false, msg: MSG_POSITIVE });
    expect(checkLimits('75', '60')).toEqual({ errors: { soft: MSG_ORDER } });
    expect(checkLimits('40', '0')).toEqual({ errors: { hard: MSG_POSITIVE } });
    expect(checkLimits('40', '60')).toEqual({ softUsd: 40, hardUsd: 60 });
    expect(checkLimits('', '60')).toEqual({ softUsd: null, hardUsd: 60 });
    expect(checkLimits('60', '60')).toEqual({ softUsd: 60, hardUsd: 60 });
  });

  it('a server BUDGET_INVALID lands on the soft field with the contract line', () => {
    expect(budgetInvalidField(new ApiProblem({ status: 400, code: 'BUDGET_INVALID', detail: 'the soft limit must not be above the hard limit' }))).toEqual({ soft: MSG_ORDER });
    expect(budgetInvalidField(new ApiProblem({ status: 400, code: 'BUDGET_INVALID', detail: 'a limit must be a positive number of USD (or null to clear it)' }))).toEqual({ soft: MSG_POSITIVE });
    expect(budgetInvalidField(new ApiProblem({ status: 403, code: 'FORBIDDEN' }))).toBeNull();
  });

  it('feature check: a missing route (\'no route\') hides Budgets; a missing project or a 503 does not', () => {
    const noRoute = new ApiProblem({ status: 404, code: 'NOT_FOUND', detail: 'no route GET /api/projects/a/budget' });
    expect(budgetRoutesMissing(noRoute)).toBe(true);
    expect(budgetRoutesMissing(new ApiProblem({ status: 404, code: 'NOT_FOUND', detail: 'no such project' }))).toBe(false);
    expect(budgetsAvailable(false, noRoute)).toBe(false);
    expect(budgetsAvailable(false, null)).toBe(false);
    expect(budgetsAvailable(true, null)).toBe(true);
    expect(budgetsAvailable(false, new ApiProblem({ status: 503, code: 'DB_BUSY' }))).toBe(true);
  });
});
