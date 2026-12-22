/** Budgets (phase-5 plan §13b; screen contract §18.1–18.4; sketch budgets.js): the pure parts of the Budgets page —
 *  the meter's scale, the period line, the limits form's checks, and the feature check behind the nav entry. */
import { ApiProblem } from './api/client';
import type { BudgetState } from './api/types';

/** one scale for every state (budgets.js:71): the highest set limit sits at 80 %, so spend past the hard limit fills the
 *  bar beyond its marker; with no limit the scale is 1 (there is no bar then) */
export function meterScale(softUsd: number | null, hardUsd: number | null): number {
  return Math.max(hardUsd ?? 0, softUsd ?? 0) * 1.25 || 1;
}

/** a value's position on the bar in % (0–100, two decimals) */
export function meterPct(v: number, top: number): number {
  return Math.round(Math.min(100, Math.max(0, (v / top) * 100)) * 100) / 100;
}

/** the state pill: status for StatusPill (budgets.js:75, :82) and the word */
export const STATE_PILL: Record<BudgetState, { status: string; label: string }> = {
  ok: { status: 'ok', label: 'Under the soft limit' },
  soft: { status: 'warn', label: 'Over the soft limit' },
  hard: { status: 'failed', label: 'Over the hard limit' },
  none: { status: 'none', label: 'No budget set' },
};

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });

/** "December 2026 (UTC) · resets 1 Jan 2027, 00:00 UTC (07:00 your time)" (budgets.js:84-89; contract §18.2); the
 *  local time is the viewer's own zone (`timeZone` for tests) */
export function periodLine(periodStart: string, periodEnd: string, timeZone?: string): string {
  const s = new Date(periodStart);
  const e = new Date(periodEnd);
  const local = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', ...(timeZone ? { timeZone } : {}) }).format(e);
  return `${MONTH.format(s)} (UTC) · resets ${e.getUTCDate()} ${MON[e.getUTCMonth()]} ${e.getUTCFullYear()}, 00:00 UTC (${local} your time)`;
}

/** the month boundary just passed (contract §11.1 row 4): nothing spent and no call yet, within the period's first day */
export function monthJustStarted(b: { spentUsd: number; periodStart: string }, calls: number, now: number = Date.now()): boolean {
  return b.spentUsd === 0 && calls === 0 && now - Date.parse(b.periodStart) < 86_400_000;
}

export const MSG_ORDER = 'The soft limit must not be above the hard limit.';
export const MSG_POSITIVE = 'Limits are greater than $0.';

/** a USD field: empty → null (no limit); a number > 0; anything else is refused with the contract's line */
export function parseLimit(text: string): { ok: true; value: number | null } | { ok: false; msg: string } {
  const t = text.trim().replace(/^\$/, '').replace(/,/g, '');
  if (t === '') return { ok: true, value: null };
  if (!/^\d+(\.\d+)?$/.test(t) && !/^\.\d+$/.test(t)) return { ok: false, msg: MSG_POSITIVE };
  const v = Number(t);
  return v > 0 && Number.isFinite(v) ? { ok: true, value: v } : { ok: false, msg: MSG_POSITIVE };
}

/** the form's checks before `PATCH` (the server answers the same as `400 BUDGET_INVALID`, §13c) */
export function checkLimits(soft: string, hard: string): { softUsd: number | null; hardUsd: number | null } | { errors: { soft?: string; hard?: string } } {
  const s = parseLimit(soft);
  const h = parseLimit(hard);
  const errors: { soft?: string; hard?: string } = {};
  if (!s.ok) errors.soft = s.msg;
  if (!h.ok) errors.hard = h.msg;
  if (s.ok && h.ok && s.value !== null && h.value !== null && s.value > h.value) errors.soft = MSG_ORDER;
  if (errors.soft || errors.hard || !s.ok || !h.ok) return { errors };
  return { softUsd: s.value, hardUsd: h.value };
}

/** a server answer `400 BUDGET_INVALID` on the field it names (the detail is fixed text, webhooks/routes.ts) */
export function budgetInvalidField(p: ApiProblem): { soft?: string; hard?: string } | null {
  if (p.status !== 400 || p.code !== 'BUDGET_INVALID') return null;
  return /soft limit must not be above/.test(p.detail ?? '') ? { soft: MSG_ORDER } : { soft: MSG_POSITIVE };
}

/** the server has no budget routes (a Console before 0.3.0): its catch-all answers `404 NOT_FOUND` "no route …"
 *  (app.ts setNotFoundHandler), unlike a missing project ("no such project"). Plan 13b break: the nav must not show
 *  Budgets then. */
export function budgetRoutesMissing(err: unknown): boolean {
  return err instanceof ApiProblem && err.status === 404 && /^no route /.test(err.detail ?? '');
}

/** the nav's Budgets entry: shown once the budget answered, or failed for another reason (the page shows that
 *  problem); hidden while unknown and when the server has no budget routes */
export function budgetsAvailable(isSuccess: boolean, error: unknown): boolean {
  return isSuccess || (error !== null && error !== undefined && !budgetRoutesMissing(error));
}
