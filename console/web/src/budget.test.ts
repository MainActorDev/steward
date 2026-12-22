import { describe, expect, it } from 'vitest';
import { ApiProblem } from './api/client';
import { budgetInvalidField, budgetRoutesMissing, budgetsAvailable, checkLimits, meterPct, meterScale, monthJustStarted, MSG_ORDER, MSG_POSITIVE, parseLimit, periodLine } from './budget';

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
