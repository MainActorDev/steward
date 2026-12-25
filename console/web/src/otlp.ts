/** S1 "Send traces with OpenTelemetry" (screen contract §21.2; sketch reach.js:150-187): the pure parts — which state the
 *  section is in, the "Rejected today" reasons line, and the callouts with their exact copy, in the sketch's order
 *  (daily limit, install-wide limit, Steward exporter, Steward hit the hard limit). The project answer's `otlp` block
 *  feeds all of it; the budget answer adds the hard-limit callout. */
import type { BudgetResponse, ProjectOtlp } from '@/api/types';
import { num, usd } from '@/format';

export type OtlpView = 'off' | 'empty' | 'receiving';

/** `off` = the endpoint is off on this Console; `empty` = nothing today, nothing waiting, no refusal */
export function otlpView(o: ProjectOtlp): OtlpView {
  if (!o.enabled) return 'off';
  const r = o.rejectedToday;
  const rejected = r.invalid + r.mismatch + r.projectCap + r.installCap;
  return o.spansToday === 0 && o.waitingForRoot.spans === 0 && rejected === 0 ? 'empty' : 'receiving';
}

export function rejectedTotal(o: ProjectOtlp): number {
  const r = o.rejectedToday;
  return r.invalid + r.mismatch + r.projectCap + r.installCap;
}

/** the non-zero reasons, joined " · " (sketch order: own limit, install-wide limit, invalid, project mismatch). Owner
 *  ruling (9.4): "{n} invalid", not the sketch's "invalid ids" — the class also holds bad times and text and spans past
 *  10,000 in one request */
export function rejectedReasons(o: ProjectOtlp): string {
  const r = o.rejectedToday;
  const parts: string[] = [];
  if (r.projectCap > 0) parts.push(`${num(r.projectCap)} over the daily limit`);
  if (r.installCap > 0) parts.push(`${num(r.installCap)} over the install-wide limit`);
  if (r.invalid > 0) parts.push(`${num(r.invalid)} invalid`);
  if (r.mismatch > 0) parts.push(`${num(r.mismatch)} project mismatch`);
  return parts.join(' · ');
}

/** the reasons line's `title` (the sketch's own help pattern on that line): the reasons, plus what "invalid" covers */
export function rejectedTitle(o: ProjectOtlp): string {
  const line = rejectedReasons(o);
  if (o.rejectedToday.invalid === 0) return line;
  return `${line}. Invalid: span or trace ids, start or end times, or text the Console refuses, or spans past 10,000 in one request.`;
}

export interface OtlpCallout { tone: 'warning' | 'info'; key: 'cap' | 'install' | 'steward' | 'hard'; title: string; body: string }

/** S1's callouts, sketch order. `budget` (optional): the hard-limit callout shows when the state is `hard` and OTLP spend
 *  arrived this month (all spend above the stoppable spend); the service is named only when exactly one sent this month */
export function otlpCallouts(o: ProjectOtlp, budget?: BudgetResponse['budget'] | null): OtlpCallout[] {
  const out: OtlpCallout[] = [];
  if (!o.enabled) return out;
  const r = o.rejectedToday;
  if (r.projectCap > 0) {
    out.push({ tone: 'warning', key: 'cap', title: `Daily span limit reached for this project (${num(o.caps.spansPerDay)}).`,
      body: `${num(r.projectCap)} spans were refused today; the app logs one warning per refused batch. Resets at 00:00 UTC. An admin raises the limit with STEWARD_CONSOLE_OTLP_SPANS_PER_DAY.` });
  }
  if (r.installCap > 0) {
    out.push({ tone: 'warning', key: 'install', title: `${num(r.installCap)} spans refused today: install-wide limit.`,
      body: `This Console accepts ${num(o.caps.spansPerDayTotal)} OpenTelemetry spans a day across all projects; every project keeps its first ${num(o.caps.spansPerDayFloor)}. Resets at 00:00 UTC.` });
  }
  if (o.stewardScopeSeen) {
    out.push({ tone: 'info', key: 'steward', title: 'This project receives spans from Steward’s own OTLP exporter.',
      body: 'Steward apps should use consoleExporter: it gives the live view, budget stop and approvals.' });
  }
  const all = budget?.allSpentUsd;
  if (budget && budget.state === 'hard' && typeof all === 'number' && all > budget.spentUsd) {
    const hard = budget.hardUsd !== null && budget.hardUsd !== undefined ? ` (${usd(budget.hardUsd)})` : '';
    const one = o.serviceNames.length === 1 ? o.serviceNames[0]! : null;
    out.push({ tone: 'warning', key: 'hard', title: 'Budget reached by Steward spend; OpenTelemetry apps keep running.',
      body: one !== null
        ? `Steward apps in this project are stopped at the hard limit${hard}. ${one} sends with OpenTelemetry, so the Console cannot stop it; its spend still counts for alerts.`
        : `Steward apps in this project are stopped at the hard limit${hard}. Apps that send with OpenTelemetry keep running: the Console cannot stop them; their spend still counts for alerts.` });
  }
  return out;
}

export const CONTENT_ON = 'Content is on for this project: prompts sent by OTLP apps are kept 30 days, redacted by this Console’s rules only (the app has no Steward SDK).';
export const CONTENT_OFF = 'Content is off for this project: prompts sent by OTLP apps are dropped.';
export const NOT_GET = 'OpenTelemetry apps get no live “running now” view, no hard budget stop, no approvals and no agent versions.';
export const EMPTY_TEXT = 'No OpenTelemetry span received yet. Set these variables in the app, then send a request: the counters below start moving within a minute.';

export const envSnippet = (endpoint: string): string =>
  `OTEL_EXPORTER_OTLP_ENDPOINT=${endpoint}\nOTEL_EXPORTER_OTLP_HEADERS=Authorization=Bearer%20<key>\nOTEL_METRICS_EXPORTER=none\nOTEL_LOGS_EXPORTER=none`;

/** S9 (contract §21.10, OQ6 c; sketch reach.js:322-335 variant A): the budget card with two meters. It replaces the
 *  released single meter only when the answer carries `allSpentUsd` and it differs from `spentUsd`; null = the released
 *  card stands. One scale for both meters: max(all, hard) × 1.12 (the soft limit when no hard one is set). */
export interface SplitMeter { label: string; value: number; limit: number | null; limitWord: 'soft limit' | 'hard limit'; pct: number; markPct: number | null; valueText: string }
export interface BudgetSplit {
  all: number; pill: { status: string; label: string } | null; allMeter: SplitMeter; stopMeter: SplitMeter | null; otlpOnly: boolean; otlpUsd: number;
  /** owner ruling (D22): "Over the hard limit" → the note starts with the released card's stop sentence */
  stopped: boolean;
}
/** the released budget card's hard-limit sentence (BudgetBar.vue), word for word */
export const STOP_SENTENCE = 'Model calls are stopped for apps using the budget guard, until the limit is raised or the month ends (UTC).';
export function budgetSplit(b: BudgetResponse['budget']): BudgetSplit | null {
  const all = b.allSpentUsd;
  if (typeof all !== 'number' || all === b.spentUsd) return null;
  const top = Math.max(all, b.spentUsd, b.hardUsd ?? b.softUsd ?? 0) * 1.12 || 1;
  const pc = (v: number): number => Math.round(Math.min(100, Math.max(0, (v / top) * 100)) * 100) / 100;
  const meter = (label: string, value: number, limit: number | null, limitWord: SplitMeter['limitWord']): SplitMeter => ({
    label, value, limit, limitWord, pct: pc(value), markPct: limit === null ? null : pc(limit),
    valueText: limit === null ? usd(value)! : `${usd(value)} of the ${limitWord} ${usd(limit)}`,
  });
  const otlpOnly = b.spentUsd === 0;
  return {
    all,
    pill: b.state === 'hard' ? { status: 'failed', label: 'Over the hard limit' } : b.state === 'soft' ? { status: 'warn', label: 'Over the soft limit' } : null,
    allMeter: meter('All spend', all, b.softUsd, 'soft limit'),
    stopMeter: otlpOnly ? null : meter('Stoppable spend (Steward apps)', b.spentUsd, b.hardUsd, 'hard limit'),
    otlpOnly, otlpUsd: Math.max(0, Math.round((all - b.spentUsd) * 1e6) / 1e6),
    stopped: b.state === 'hard',
  };
}
