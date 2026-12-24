/** Stage 9.4, S6 (screen contract §21.7; sketch reach.js:265-292, variant A): the System page's "OpenTelemetry ingest"
 *  section (five KPIs, the decode line, the per-project table, the root sweep line) and "Project deletes in progress". */
import type { SystemResponse } from '@/api/types';
import { num } from '@/format';

export type SysOtlp = NonNullable<SystemResponse['otlp']>;
export type SysOtlpProject = SysOtlp['projects'][number];
export type SysPurge = NonNullable<SystemResponse['projectPurge']>;
export type SysPurgeRow = SysPurge['projects'][number];

/** every refusal of one project today: invalid + project mismatch + own limit + install limit */
export const rejectedOf = (p: SysOtlpProject): number => p.rejectedInvalid + p.rejectedMismatch + p.rejectedProjectCap + p.rejectedInstallCap;
const sum = (o: SysOtlp, f: (p: SysOtlpProject) => number): number => o.projects.reduce((a, p) => a + f(p), 0);

export interface Kpi { key: string; label: string; value: string; sub: string }
export function otlpKpis(o: SysOtlp): Kpi[] {
  return [
    { key: 'spans', label: 'OTLP spans today', value: num(o.installToday), sub: `of ${num(o.caps.spansPerDayTotal)} install-wide` },
    { key: 'cap', label: 'Per-project limit', value: num(o.caps.spansPerDay), sub: `floor ${num(o.caps.spansPerDayFloor)} each · UTC day` },
    { key: 'rejected', label: 'Rejected today', value: num(sum(o, rejectedOf)), sub: 'all reasons' },
    { key: 'waiting', label: 'Waiting for a root', value: num(sum(o, (p) => p.waitingForRoot)), sub: 'spans, all projects' },
    { key: 'fallbacks', label: 'Cost fallbacks', value: num(sum(o, (p) => p.costFallbacks)), sub: 'Steward cost refused, table price used' },
  ];
}

/** the decode line's parts (§21.7 item 2, not drawn: §21.11 gap 11); `warn` = above 0 since this instance started */
export function decodeParts(o: SysOtlp): { text: string; warn: boolean }[] {
  const d = o.decode;
  return [
    { text: `Decoding: ${num(d.workers)} workers, ${num(d.limitMb)} MB each`, warn: false },
    { text: `${num(d.queued)} waiting`, warn: false },
    { text: `${num(d.queueFull)} refused, queue full (503)`, warn: d.queueFull > 0 },
    { text: `${num(d.outOfMemory)} ran out of memory (413)`, warn: d.outOfMemory > 0 },
    { text: `${num(sum(o, (p) => p.sanitized))} sanitized today`, warn: false },
  ];
}

/** the "Daily limit" cell: own limit hit, else the install-wide limit's refusals, else none */
export function dailyLimit(p: SysOtlpProject): string | null {
  if (p.rejectedProjectCap > 0) return 'own limit';
  if (p.rejectedInstallCap > 0) return `install limit: ${num(p.rejectedInstallCap)}`;
  return null;
}

/** the root sweep's last pass ("re-pointed 12 spans, 41 still waiting", gap 13) */
export const passText = (l: { repointed: number; stillWaiting: number }): string => `re-pointed ${num(l.repointed)} span${l.repointed === 1 ? '' : 's'}, ${num(l.stillWaiting)} still waiting`;

/** one purge row's State pill: a failed batch that will be retried reads "retrying" (gap 15), else the state */
export function purgePill(r: SysPurgeRow): { status: string; label: string; title?: string } {
  if (r.retrying) return { status: 'warn', label: 'retrying' };
  if (r.state === 'needs_manual_vacuum') return { status: 'warn', label: 'needs a manual VACUUM', title: 'The Console’s role may not vacuum: an operator runs VACUUM on spans, usage and content as their owner.' };
  if (r.state === 'waiting_for_database_cleanup') return { status: 'neutral', label: 'waiting for database cleanup', title: 'Every row is deleted; the id stays reserved until the database vacuum has run.' };
  return { status: 'running', label: 'deleting' };
}

/** the "Left" cell (gap 15): "about {n} rows left"; nothing left = "—" */
export const leftText = (r: SysPurgeRow): string | null => (r.rowsLeft > 0 ? `about ${num(r.rowsLeft)} rows left` : null);
