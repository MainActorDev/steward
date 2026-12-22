/** The System page's words (sketch admin.js:73-93 on the server's /api/system, plan §9.5, P20, P24): each banner as the
 *  sketch writes it, filled from the banner's own detail; the backup's "failed" and "stale" banners become one line when
 *  both are true, as the sketch draws them; the jobs' detail summaries. Pure; unit-tested. */
import type { SystemResponse } from './api/types';
import { abs, bytes, num } from './format';

type Banner = SystemResponse['banners'][number];
type Job = SystemResponse['jobs'][number];
export interface BannerText { level: 'danger' | 'warning'; code: string; title: string; body: string; key?: string; link?: { text: string; to: string } }
type Redaction = SystemResponse['redaction'][number];

const H = 3_600_000;
const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
const sentence = (s: string): string => (/[.!?]$/.test(s) ? s : `${s}.`);

/** when the scheduler tries next: "within the hour" for a retry inside 60 min (admin.js:79), else the absolute time */
export function nextText(nextAt: unknown, now: number): string {
  const n = str(nextAt);
  if (!n) return 'when the job is due';
  const ms = Date.parse(n) - now;
  return ms <= H ? 'within the hour' : `at ${abs(n)}`;
}

export function hoursOld(iso: unknown, now: number): string | null {
  const s = str(iso);
  return s ? `${Math.max(1, Math.round((now - Date.parse(s)) / H))} h` : null;
}

/** the 24-hour refusals of a project's content, as the sketch counts them (content.js:289,350) */
export function refusedLine(r: Pick<Redaction, 'refused24h'>): { total: number; text: string } {
  const c = r.refused24h;
  return { total: c.failed + c.busy + c.budget, text: `${num(c.failed)} timed out, ${num(c.busy)} waited too long, ${num(c.budget)} over its redaction time` };
}

export function bannerTexts(banners: readonly Banner[], now: number, redaction: readonly Redaction[] = []): BannerText[] {
  const failed = banners.find((b) => b.code === 'BACKUP_FAILED');
  const stale = banners.find((b) => b.code === 'BACKUP_STALE');
  const out: BannerText[] = [];
  for (const b of banners) {
    const d = b.detail;
    if (b.code === 'BACKUPS_OFF') out.push({ level: b.level, code: b.code, title: 'Backups are off.', body: `${str(d['setting']) ?? 'STEWARD_CONSOLE_BACKUP_DIR'} is not set, so no daily dump and no restore check run. Set it in console.env and restart.` });
    else if (b.code === 'BACKUP_FAILED') {
      const age = stale ? hoursOld(stale.detail['lastOkAt'], now) : null;
      const title = stale ? (age ? `The last backup failed and the newest good dump is ${age} old.` : 'The last backup failed and no backup has succeeded yet.') : 'The last backup failed.';
      const err = str(d['error']);
      // a full volume, the common case, in the sketch's words with its fix (admin.js:79); any other error raw
      const body = err && /no space left on device/i.test(err)
        ? `pg_dump could not write to the backup volume (No space left on device). Free space on the volume; the next attempt runs ${nextText(d['nextAt'], now)}.`
        : `${err ? `${sentence(err)} ` : ''}The next attempt runs ${nextText(d['nextAt'], now)}.`;
      out.push({ level: 'danger', code: b.code, title, body });
    } else if (b.code === 'BACKUP_STALE') {
      if (failed) continue; // said in the failed line
      const age = hoursOld(d['lastOkAt'], now);
      out.push({ level: b.level, code: b.code, title: age ? `The newest good dump is ${age} old.` : 'No backup has succeeded yet.', body: `The next attempt runs ${nextText(d['nextAt'], now)}.` });
    } else if (b.code === 'RESTORE_CHECK_FAILED') {
      const err = str(d['error']);
      out.push({ level: b.level, code: b.code, title: `The weekly restore check failed${err ? `: ${err.replace(/[.]$/, '')}` : ''}.`, body: 'Restore the newest dump into a scratch database by hand and compare; see the runbook.' });
    } else if (b.code === 'RETENTION_MISSED') {
      const err = str(d['error']);
      out.push({ level: b.level, code: b.code, title: 'Retention missed 2 runs in a row.', body: `Data grows past the retention policy until it succeeds.${err ? ` Last error: ${sentence(err)}` : ''}` });
    } else if (b.code === 'DISK_HIGH') {
      const pct = typeof d['usedPct'] === 'number' ? Math.round(d['usedPct']) : null;
      out.push({ level: b.level, code: b.code, title: `Disk is at ${pct ?? '≥ 80'}% of the ${d['budgetSource'] === 'setting' ? 'configured budget' : 'backup volume'}.`, body: 'Lower retention, or grow the disk.' });
    } else if (b.code === 'REDACTION_LIMITED') {
      // one banner per limited project (OD1; sketch content.js:350), with the project's own 24-hour counts
      for (const pid of Array.isArray(d['projects']) ? (d['projects'] as unknown[]).filter((x): x is string => typeof x === 'string') : []) {
        const r = redaction.find((x) => x.projectId === pid);
        const why = r?.rule ? `: rule ${r.rule} timed out` : '';
        const c = r ? refusedLine(r) : null;
        out.push({
          level: b.level, code: b.code, key: `${b.code}:${pid}`, title: `Redaction is limited for project ${pid}${why}.`,
          body: `${c ? `Content of ${num(c.total)} batches was not stored in the last 24 h (${c.text}). ` : ''}Spans and cost were stored. Other projects are not affected.`,
          link: { text: "Open the project's rules", to: `/admin/projects/${encodeURIComponent(pid)}?section=content` },
        });
      }
    } else if (b.code === 'WEBHOOK_FAILING' || b.code === 'WEBHOOK_DISABLED') {
      // one banner per project (5.3, contract §18.10), linking to its Budgets page where the webhook lives
      for (const pid of Array.isArray(d['projects']) ? (d['projects'] as unknown[]).filter((x): x is string => typeof x === 'string') : []) {
        const failing = b.code === 'WEBHOOK_FAILING';
        out.push({
          level: 'danger', code: b.code, key: `${b.code}:${pid}`,
          title: failing ? `A webhook is failing: ${pid}'s last 3 deliveries failed.` : `A webhook was disabled: ${pid}'s receiver answered 410 Gone.`,
          body: failing ? "Alerts are still recorded on the project's budget." : 'Open its webhook and use Change URL (the same URL is fine) to turn deliveries back on.',
          link: { text: `Open ${pid}'s webhook`, to: `/p/${encodeURIComponent(pid)}/budgets` },
        });
      }
    }
  }
  return out;
}

type Webhooks = SystemResponse['webhooks'];
/** the "Budgets and webhooks" rows (5.3, contract §18.10): words and tone per row; never a key or key id */
export function budgetRows(w: Webhooks, q: SystemResponse['budgetQuery']): { secretKey: { text: string; warn: boolean; rotate: boolean }; sender: { text: string; warn: boolean }; budgetQuery: string } {
  const secretKey = w.secretKey === 'missing'
    ? { text: 'not set — webhooks off', warn: true, rotate: false }
    : w.unknownKeyWebhooks > 0
      ? { text: `set, ${num(w.unknownKeyWebhooks)} ${w.unknownKeyWebhooks === 1 ? 'webhook' : 'webhooks'} under an unknown key id`, warn: true, rotate: true }
      : { text: 'set', warn: false, rotate: false };
  const sender = w.sender === 'running'
    ? { text: `running on this instance · ${num(w.inFlight)} of ${num(w.cap)} in flight`, warn: false }
    : w.sender === 'no_key' ? { text: 'off — the secret key is not set', warn: true } : { text: 'jobs off on this instance — no webhooks are sent from here', warn: true };
  const budgetQuery = q.p99Ms === null ? `no budget queries in the last 5 min · ${num(q.errors)} errors` : `p99 ${q.p99Ms} ms (last 5 min) · ${num(q.errors)} errors`;
  return { secretKey, sender, budgetQuery };
}

/** a job row's details summary (admin.js:87): the dump and its size, the restore check's counts, what retention deleted */
export function jobSummary(j: Pick<Job, 'job' | 'last'>): string {
  const d = j.last?.details ?? {};
  if (j.job === 'backup') return [str(d['file']), typeof d['bytes'] === 'number' ? bytes(d['bytes']) : null].filter(Boolean).join(' · ') || '—';
  if (j.job === 'restore_check') {
    const c = d['counts'] as Record<string, unknown> | undefined;
    return typeof c?.['spans'] === 'number' ? `counts equal (${num(c['spans'])} spans)` : 'counts equal';
  }
  const del = (d['deleted'] ?? {}) as Record<string, unknown>;
  const parts = Object.entries(del).filter(([, v]) => typeof v === 'number' && v > 0).map(([k, v]) => `${num(v as number)} ${k}`);
  return parts.length ? `deleted ${parts.join(', ')}` : 'deleted nothing';
}

/** the jobs shown: the enabled ones (backups off: retention only, as admin.js:86 draws it) */
export const shownJobs = (jobs: readonly Job[]): Job[] => jobs.filter((j) => j.enabled);

/** the schedule as the sketch writes it (admin.js:86 "daily 03:00 UTC"): the rule without its catch-up clause, which
 *  stays in the cell's title */
export const scheduleShort = (s: string): string => s.replace(/\s*\(.*\)\s*$/, '');
