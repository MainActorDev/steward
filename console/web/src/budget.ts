/** Budgets (phase-5 plan §13b; screen contract §18.1–18.4; sketch budgets.js): the pure parts of the Budgets page —
 *  the meter's scale, the period line, the limits form's checks, and the feature check behind the nav entry. */
import { ApiProblem } from './api/client';
import type { BudgetResponse, BudgetState, DeliveryRow, DeliveryStatus } from './api/types';
import { usd } from './format';

/** a delivery's status pill (budgets.js:96; contract §18.7) */
export const DELIVERY_PILL: Record<DeliveryStatus, { status: string; label: string }> = {
  delivered: { status: 'ok', label: 'Delivered' }, failed: { status: 'failed', label: 'Failed' }, pending: { status: 'warn', label: 'Retrying' },
  sending: { status: 'warn', label: 'Sending' }, refused: { status: 'failed', label: 'Refused (410)' },
};

/** the delivery log's Threshold cell: Soft / Hard, or Test for a `budget.test` message (§18.6) */
export function deliveryThreshold(d: Pick<DeliveryRow, 'type' | 'threshold'>): string {
  if (d.type === 'budget.test') return 'Test';
  if (d.type === 'approval.requested') return 'Approval'; // 6.3 (§11.1 row 11; webhook events, OQ2 = c)
  return d.threshold === 'hard' ? 'Hard' : d.threshold === 'soft' ? 'Soft' : '—';
}

/** the `webhook-id` as the log shows it: `msg_<first 8>…` (budgets.js:120) */
export function messageId(id: string): string {
  return `msg_${id.slice(0, 8)}…`;
}

/** the reason class of a `400 WEBHOOK_URL_REFUSED` (the server puts it in `detail`, 5.2 deviation 12); never a URL */
export const URL_REASONS = ['unparsable', 'not_https', 'blocked_address', 'dns', 'tls'] as const;
export function refusedReason(p: ApiProblem): string | null {
  if (p.status !== 400 || p.code !== 'WEBHOOK_URL_REFUSED') return null;
  const m = /refused: ([a-z_]+)\s*$/.exec(p.detail ?? '');
  return m && (URL_REASONS as readonly string[]).includes(m[1]!) ? m[1]! : 'unknown';
}

/** "Send test webhook" answers in plain English (contract §18.6; 5.2 routes) */
export function testProblemText(p: ApiProblem): string {
  if (p.status === 429) return `One test per 10 seconds per project. Try again in ${p.retryAfter ?? 10} s.`;
  if (p.code === 'WEBHOOK_DISABLED') return 'The webhook is disabled, so no test was sent. Use Change URL (the same URL is fine) to turn deliveries back on.';
  if (p.code === 'SECRET_KEY_MISSING') return 'Webhooks are off on this Console: set STEWARD_CONSOLE_SECRET_KEY and restart.';
  if (p.status === 404) return 'This project has no webhook any more. Reload the page.';
  return `The test was not queued (${p.status} ${p.code}).`;
}

/** `409 WEBHOOK_KEY_UNKNOWN` on rotate (5.2 deviation 13): the stored webhook can't be opened, so save the URL again */
export const KEY_UNKNOWN = { message: 'This webhook was saved under a secret key this Console no longer has.', fix: 'Use Change URL and save the URL again; a new signing secret is shown once.' };

/** the project banner (§8b, contract §18.8 as amended in 5.3): the CURRENT state decides — hard while the answer's
 *  state is `hard` (never dismissible), soft while it is `soft` unless dismissed in this browser for this period. The
 *  period's alert rows only supply text; a raised limit ends "calls stopped" at once, a lowered one starts it at once. */
export function bannerKind(b: BudgetResponse | null, dismissedPeriod: string | null): 'hard' | 'soft' | null {
  if (!b) return null;
  if (b.budget.state === 'hard') return 'hard';
  if (b.budget.state === 'soft' && dismissedPeriod !== periodKey(b.budget.periodStart)) return 'soft';
  return null;
}
/** the period as the dismissal stores it: `2026-12` (UTC) */
export const periodKey = (periodStart: string): string => new Date(periodStart).toISOString().slice(0, 7);
/** per browser, per project (contract §18.8); a view preference like the last used project */
export const dismissKey = (projectId: string): string => `steward.budget.softDismissed.${projectId}`;
export function readDismissed(projectId: string): string | null {
  try { return localStorage.getItem(dismissKey(projectId)); } catch { return null; }
}
export function writeDismissed(projectId: string, period: string): void {
  try { localStorage.setItem(dismissKey(projectId), period); } catch { /* storage blocked: the banner comes back on reload */ }
}

/** a run stopped by the budget guard (contract §18.9) */
export const isBudgetStop = (r: { errorCode: string | null }): boolean => r.errorCode === 'BUDGET_EXCEEDED';

const isUsd = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;

/** The denied model span's box (contract §18.9; sketch budgets.js:160-165): "Denied by <hook>" over
 *  `decision deny · code BUDGET_EXCEEDED · state hard · spent $X of $Y hard`, from the span's first deny note when it
 *  carries the guard's `budget` (SDK 0.16.0). The numbers are what the guard knew when it denied; the soft limit and
 *  the period end are sent but not drawn. `null` (the released callout stays): another kind, status or code, a first
 *  deny note that is not a budget deny, an SDK ≤ 0.15 note without `budget`, or a note the box can't draw. */
export function budgetDenyBox(s: { kind: string; status: string; errorCode: string | null; attrs: Record<string, unknown> }): { hook: string; line: string } | null {
  if (s.kind !== 'model' || s.status !== 'denied' || s.errorCode !== 'BUDGET_EXCEEDED') return null;
  const ds = s.attrs['decisions'];
  if (!Array.isArray(ds)) return null;
  const d = ds.find((x: unknown) => typeof x === 'object' && x !== null && (x as { action?: unknown }).action === 'deny') as Record<string, unknown> | undefined;
  if (!d || typeof d['hook'] !== 'string' || d['code'] !== 'BUDGET_EXCEEDED') return null;
  const b = d['budget'];
  if (typeof b !== 'object' || b === null || Array.isArray(b)) return null;
  const { state, spentUsd, hardUsd } = b as Record<string, unknown>;
  if (state !== 'hard' || !isUsd(spentUsd) || !isUsd(hardUsd)) return null;
  return { hook: d['hook'], line: `decision deny · code ${d['code']} · state ${state} · spent ${usd(spentUsd)} of ${usd(hardUsd)} hard` };
}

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
