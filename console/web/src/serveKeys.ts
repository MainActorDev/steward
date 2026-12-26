/** Serve keys on the project keys table (steward serve S5; screen contract §22.4, sketch `src/serve.js` `?v10=a`):
 *  the limits summary under the label, the budget pill with its hard-limit sentence, the month's spend, and the health
 *  cell as one line of text (it truncates at 110 px with the full text in the title). Fed by the key answer's S4
 *  fields (`budgetSoftUsd`, `budgetHardUsd`, `runsPerMinute`, `concurrentRuns`, `budgetState`, `refusedUntil`,
 *  `spentUsd`). */
import type { KeyRow } from './api/types';
import { rel, usd } from './format';
import { healthCell } from './keyHealth';

const usdWhole = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 0, maximumFractionDigits: 0 });

/** a limit in the summary: whole dollars drop the cents ("$20"), anything else through the shared formatter */
export function limitUsd(v: number): string {
  return Number.isInteger(v) ? usdWhole.format(v) : (usd(v) as string);
}

/** "$20 / month" then "60 runs/min · 4 at once"; only a soft limit "$15 / month (alert only)"; none "No limits" */
export function limitsLines(k: Pick<KeyRow, 'budgetSoftUsd' | 'budgetHardUsd' | 'runsPerMinute' | 'concurrentRuns'>): string[] {
  const money = k.budgetHardUsd !== null ? `${limitUsd(k.budgetHardUsd)} / month` : k.budgetSoftUsd !== null ? `${limitUsd(k.budgetSoftUsd)} / month (alert only)` : '';
  const rate = [k.runsPerMinute !== null ? `${k.runsPerMinute} runs/min` : '', k.concurrentRuns !== null ? `${k.concurrentRuns} at once` : ''].filter(Boolean).join(' · ');
  const lines = [money, rate].filter(Boolean);
  return lines.length ? lines : ['No limits'];
}

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "1 Jan 2027" (UTC) */
export function dayMonYear(iso: string): string {
  const d = new Date(iso);
  return `${d.getUTCDate()} ${MON[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** the budget pill of a live serve key: soft → "Over soft limit"; hard → "Hard limit reached" + "runs refused until
 *  {refusedUntil}"; otherwise none (the released Active / Revoked pills stay) */
export function keyPill(k: Pick<KeyRow, 'scope' | 'revokedAt' | 'budgetState' | 'refusedUntil'>): { status: string; label: string; until: string | null } | null {
  if (k.scope !== 'serve' || k.revokedAt) return null;
  if (k.budgetState === 'soft') return { status: 'warn', label: 'Over soft limit', until: null };
  if (k.budgetState === 'hard') return { status: 'failed', label: 'Hard limit reached', until: k.refusedUntil ? `runs refused until ${dayMonYear(k.refusedUntil)}` : null };
  return null;
}

/** "Spend this month: $16.42": a serve key's (revoked too) month spend, the Status cell's last line (owner ruling STACK,
 *  D33 extended: no Spend column); `null` for ingest and evals keys (no line, as a run without an error code) */
export function spendAmount(k: Pick<KeyRow, 'scope' | 'spentUsd'>): string | null {
  return k.scope !== 'serve' || k.spentUsd === null ? null : (usd(k.spentUsd) as string);
}
export function spendLine(k: Pick<KeyRow, 'scope' | 'spentUsd'>): string | null {
  const a = spendAmount(k);
  return a === null ? null : `Spend this month: ${a}`;
}

/** the health cell's text, as the cell renders it (the truncated cell's title) */
export function healthText(k: Pick<KeyRow, 'scope' | 'revokedAt' | 'lastUsedAt' | 'health'>, now: number = Date.now()): string {
  if (k.scope === 'evals' && !k.revokedAt) return 'posts eval runs only';
  if (k.scope === 'serve') return !k.revokedAt && k.lastUsedAt ? `last checked ${rel(k.lastUsedAt, now).text}` : '—';
  const h = healthCell(k);
  return h.kind === 'none' ? '—' : h.text;
}

/** the Edit limits dialog's fields, in the `PATCH /api/projects/:id/keys/:keyId` body's names */
export const LIMIT_FIELDS = ['budgetSoftUsd', 'budgetHardUsd', 'runsPerMinute', 'concurrentRuns'] as const;
export type LimitField = (typeof LIMIT_FIELDS)[number];
const MONEY: readonly LimitField[] = ['budgetSoftUsd', 'budgetHardUsd'];

/** a stored limit in its input ("" = no limit) */
export function limitText(v: number | null): string { return v === null ? '' : String(v); }

/** the dialog's inputs → the PATCH body: empty = `null` (no limit), a number as a number; anything else is sent as typed
 *  and the server names the field (`not_a_number`): the server is the one check */
export function limitsBody(vals: Record<LimitField, string>): Record<LimitField, number | string | null> {
  const one = (t: string): number | string | null => {
    const s = t.trim();
    if (s === '') return null;
    // a decimal number with an optional exponent ("1e12", "2.5E-3"): what the server reads as a finite JSON number (review
    // S5 L3); "1,000", "0x10", "Infinity" or an overflow ("1e999") go as typed and the server answers not_a_number
    if (!/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(s)) return s;
    const n = Number(s);
    return Number.isFinite(n) ? n : s;
  };
  return Object.fromEntries(LIMIT_FIELDS.map((f) => [f, one(vals[f])])) as Record<LimitField, number | string | null>;
}

/** a `400 VALIDATION` field rule (server `FieldRule`) → the message under that field (contract §22.4; the drawn ones are
 *  "above_hard", "min_1", "whole_number"; the rest is copy for undrawn cases in the same wording) */
export function ruleMessage(field: LimitField, rule: string): string {
  const money = MONEY.includes(field);
  switch (rule) {
    case 'above_hard': return 'The soft limit must not be above the hard limit.';
    case 'min_0': return 'Must be 0 or more.';
    case 'min_1': return 'Must be 1 or more.';
    case 'whole_number': return 'Must be a whole number.';
    case 'max': return money ? 'Must be at most 999,999,999.999999.' : 'Must be at most 1,000,000.';
    case 'max_6_decimals': return 'Use at most 6 decimals.';
    case 'not_a_number': return 'Must be a number.';
    default: return 'Check this value.';
  }
}
