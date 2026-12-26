/** The sketch's formatters (sketches/console/src/core.js:34-64) ported 1:1 as plain functions: they return text (and a
 *  `title` where the sketch puts the exact value in one); components render them. Every number is `en-US`, every
 *  absolute time UTC. */

const usdFmt = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 });
const usdSmall = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 4, maximumFractionDigits: 4 });
const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });
const full = new Intl.NumberFormat('en-US');

/** USD, 4 decimals under $1 (core.js:36); null stays null (unpriced is never $0.00) */
export function usd(v: number | null | undefined): string | null {
  if (v === null || v === undefined) return null;
  return Math.abs(v) < 1 ? usdSmall.format(v) : usdFmt.format(v);
}

export function num(n: number): string { return full.format(n); }

/** tokens: compact from 10,000 (`12.4K`), the exact count in the title (core.js:45) */
export function tok(n: number | null | undefined): { text: string; title: string | null } {
  if (n === null || n === undefined) return { text: '—', title: null };
  return { text: n >= 10_000 ? compact.format(n) : full.format(n), title: `${full.format(n)} tokens` };
}

/** durations: ms under 1 s, s with 2/1 decimals under 1 min, then `Xm SSs`, `Xh Ym` (core.js:46) */
export function dur(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return '—';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(ms < 10_000 ? 2 : 1)} s`;
  const m = Math.floor(ms / 60_000);
  const s = Math.floor((ms % 60_000) / 1000);
  if (m < 60) return `${m}m ${String(s).padStart(2, '0')}s`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

/** absolute UTC, seconds precision: `2026-12-18 10:04:05 UTC` (core.js:47) */
export function abs(iso: string | null | undefined): string {
  return iso ? new Date(iso).toISOString().replace('T', ' ').replace(/\.\d+Z$/, ' UTC') : '—';
}

/** relative time for lists, absolute in the title (core.js:48-53) */
export function rel(iso: string | null | undefined, now: number = Date.now()): { text: string; title: string | null } {
  if (!iso) return { text: '—', title: null };
  const d = now - Date.parse(iso);
  const a = Math.abs(d);
  const fut = d < 0;
  const t = a < 60_000 ? `${Math.max(1, Math.round(a / 1000))} s` : a < 3_600_000 ? `${Math.round(a / 60_000)} min` : a < 86_400_000 ? `${Math.round(a / 3_600_000)} h` : `${Math.round(a / 86_400_000)} d`;
  return { text: fut ? `in ${t}` : `${t} ago`, title: abs(iso) };
}

/** bytes in powers of 1000 (core.js:54) */
export function bytes(n: number | null | undefined): string {
  if (n === null || n === undefined) return '—';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  let v = n;
  while (v >= 1000 && i < u.length - 1) { v /= 1000; i++; }
  return `${v.toFixed(v < 10 && i ? 1 : 0)} ${u[i]}`;
}

/** middle truncation of ids: `7c1e…a9f2` (core.js:55) */
export function mid(id: string, keep = 4): string {
  return id && id.length > keep * 2 + 1 ? `${id.slice(0, keep)}…${id.slice(-keep)}` : id;
}

/** middle truncation of a name to `max` characters, keeping its last `tail` (where names that share a prefix differ:
 *  "serve (nightl…, eu-west-1)"; steward serve S5, review M1). For places CSS can't cut in the middle (a select's options). */
export function midText(s: string, max: number, tail = 12): string {
  return s.length <= max ? s : `${s.slice(0, Math.max(1, max - 1 - tail))}…${s.slice(-tail)}`;
}

/** a share as a percentage: 1 decimal under 1 % (core.js:57) */
export function pct(v: number): string { return `${(v * 100).toFixed(v < 0.01 ? 1 : 0)}%`; }

/** change against the previous period (core.js:58-64); the range names the period (plan §10.7 row 28) */
export function delta(cur: number, prev: number, rangeDays: number, goodWhenDown = true): { text: string; tone: 'warn' | 'good' | 'neutral' } | null {
  if (!prev) return null;
  const d = (cur - prev) / prev;
  const up = d > 0;
  const sign = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 0, signDisplay: 'exceptZero' }).format(d);
  const tone = Math.abs(d) < 0.02 ? 'neutral' : up === goodWhenDown ? 'warn' : 'good';
  return { text: `${sign} vs previous ${rangeDays} d`, tone };
}

/** the cost cell's parts (core.js:37-41): `unpriced` when no priced row exists, else the amount plus the unpriced count */
export function costCell(cost: number | null | undefined, unpricedCalls: number, compactPlus = false): { kind: 'unpriced' } | { kind: 'priced'; text: string; title: string; plus: string | null; plusTitle: string | null; plusSr: string | null } {
  if (cost === null || cost === undefined) return { kind: 'unpriced' };
  return {
    kind: 'priced',
    text: usd(cost)!,
    title: `${cost} USD`,
    // compact (runs table D33, trace): a muted "+N"; the full count in the title and, for screen readers, in words
    plus: unpricedCalls ? (compactPlus ? `+${unpricedCalls}` : ` + ${unpricedCalls} unpriced`) : null,
    plusTitle: unpricedCalls ? (compactPlus ? `${unpricedCalls} unpriced calls: model calls without a price, not included in the cost` : `${unpricedCalls} model call(s) without a price are not included`) : null,
    plusSr: unpricedCalls && compactPlus ? `+ ${unpricedCalls} unpriced calls` : null,
  };
}
