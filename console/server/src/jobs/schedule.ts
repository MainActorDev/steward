/** The job schedule (E37, N2), UTC, decided by a pure function on an injected clock and the `job_runs` state:
 *  - retention: hourly at minute 17, and at once when the last :17 slot was missed (a run in the 30 minutes before a
 *    slot counts for it);
 *  - backup: daily at 03:00 unless a good dump exists for today, plus a catch-up when the newest good dump is more than
 *    24 h old; either way only when the last ATTEMPT (any outcome) is more than 1 h old;
 *  - restore check: Sunday 04:00, plus a catch-up when the last good check is more than 7 days old; only when the last
 *    attempt (a `skipped` run counts) is more than 6 h old;
 *  - with backups off neither backup nor restore check is scheduled.
 *  A slot counts as reached when its time has passed since the last attempt, so a tick that misses the exact minute
 *  (a slow tick, a restart) still runs it. The model of this rule: `research/…/schedule-probe.mts`. */

import type { JobName, JobState } from './runs.ts';

const MIN = 60_000;
const H = 60 * MIN;
const D = 24 * H;

/** the most recent time ≤ now that is `hour:minute` UTC (and, when given, on weekday `day`, 0 = Sunday) */
export function lastSlot(now: Date, hour: number | null, minute: number, day: number | null = null): Date {
  const d = new Date(now);
  d.setUTCSeconds(0, 0);
  d.setUTCMinutes(minute);
  if (hour !== null) d.setUTCHours(hour);
  if (d > now) d.setTime(d.getTime() - (hour === null ? H : D));
  if (day !== null) while (d.getUTCDay() !== day) d.setTime(d.getTime() - D);
  return d;
}

const startOfDay = (now: Date): Date => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
const before = (t: Date | null, ref: Date): boolean => t === null || t < ref;
const olderThan = (t: Date | null, now: Date, ms: number): boolean => t === null || now.getTime() - t.getTime() > ms;

export const RULES = {
  retention: { minGapMs: 30 * MIN },
  backup: { minGapMs: 1 * H, staleAfterMs: 24 * H },
  restore_check: { minGapMs: 6 * H, staleAfterMs: 7 * D },
} as const;

export function isDue(job: JobName, s: JobState, now: Date, backupsOn: boolean): boolean {
  if (job === 'retention') {
    // the last :17 slot counts as done by any attempt in the 30 minutes before it (a start at 10:00 covers 10:17)
    const slot = lastSlot(now, null, 17);
    return before(s.lastAttempt, new Date(slot.getTime() - RULES.retention.minGapMs));
  }
  if (!backupsOn) return false;
  const rule = RULES[job];
  if (!olderThan(s.lastAttempt, now, rule.minGapMs)) return false;
  const stale = olderThan(s.lastGood, now, rule.staleAfterMs);
  if (job === 'backup') {
    const slot = lastSlot(now, 3, 0);
    return stale || (before(s.lastAttempt, slot) && before(s.lastGood, startOfDay(now)));
  }
  const slot = lastSlot(now, 4, 0, 0);
  return stale || before(s.lastAttempt, slot);
}

export const JOBS: readonly JobName[] = ['retention', 'backup', 'restore_check'];
