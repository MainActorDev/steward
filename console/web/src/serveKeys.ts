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

/** "Spend this month": a serve key's (revoked too) month spend; "—" for ingest and evals keys */
export function spendCell(k: Pick<KeyRow, 'scope' | 'spentUsd'>): { text: string; title: string | null } {
  if (k.scope !== 'serve' || k.spentUsd === null) return { text: '—', title: 'only serve keys have their own spend' };
  return { text: usd(k.spentUsd) as string, title: null };
}

/** the health cell's text, as the cell renders it (the truncated cell's title) */
export function healthText(k: Pick<KeyRow, 'scope' | 'revokedAt' | 'lastUsedAt' | 'health'>, now: number = Date.now()): string {
  if (k.scope === 'evals' && !k.revokedAt) return 'posts eval runs only';
  if (k.scope === 'serve') return !k.revokedAt && k.lastUsedAt ? `last checked ${rel(k.lastUsedAt, now).text}` : '—';
  const h = healthCell(k);
  return h.kind === 'none' ? '—' : h.text;
}
