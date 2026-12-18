/** The next job time (phase-3 plan P24): `nextDue` derived from the scheduler's own `isDue`. No database. */

import { describe, expect, it } from 'vitest';
import { isDue, nextDue } from '../src/jobs/schedule.ts';
import type { JobName, JobState } from '../src/jobs/runs.ts';

const MIN = 60_000;
const H = 60 * MIN;
const D = 24 * H;

describe('nextDue (P24): the earliest minute at which isDue holds', () => {
  const T = new Date(Date.UTC(2026, 11, 16, 10, 0, 30)); // Wednesday 10:00:30
  const cases: [string, JobName, JobState, boolean][] = [
    ['backup, normal (good dump today)', 'backup', { lastAttempt: new Date(Date.UTC(2026, 11, 16, 3, 0)), lastGood: new Date(Date.UTC(2026, 11, 16, 3, 0)) }, true],
    ['backup, stale (good dump 2 days old, attempt 2 days old)', 'backup', { lastAttempt: new Date(T.getTime() - 2 * D), lastGood: new Date(T.getTime() - 2 * D) }, true],
    ['backup, failing (attempt 20 min ago failed, good dump 2 days old)', 'backup', { lastAttempt: new Date(T.getTime() - 20 * MIN), lastGood: new Date(T.getTime() - 2 * D) }, true],
    ['restore check, normal', 'restore_check', { lastAttempt: new Date(Date.UTC(2026, 11, 13, 4, 0)), lastGood: new Date(Date.UTC(2026, 11, 13, 4, 0)) }, true],
    ['retention, normal', 'retention', { lastAttempt: new Date(Date.UTC(2026, 11, 16, 9, 17)), lastGood: new Date(Date.UTC(2026, 11, 16, 9, 17)) }, true],
  ];
  it.each(cases)('%s: isDue true at nextAt, false a minute before (when nextAt is in the future)', (_n, job, s, on) => {
    const at = nextDue(job, s, T, on)!;
    expect(at).not.toBeNull();
    expect(at.getTime() % MIN).toBe(0);
    expect(at.getTime()).toBeGreaterThanOrEqual(T.getTime());
    expect(isDue(job, s, at, on)).toBe(true);
    if (at.getTime() - MIN >= T.getTime()) expect(isDue(job, s, new Date(at.getTime() - MIN), on)).toBe(false);
  });
  it('a failing backup is next tried within the hour, not tomorrow 03:00', () => {
    const at = nextDue('backup', cases[2]![2], T, true)!;
    expect(at.getTime() - T.getTime()).toBeLessThanOrEqual(H);
    expect(at.toISOString()).toBe('2026-12-16T10:41:00.000Z');
  });
  it('normal backup → tomorrow 03:00; retention → 10:17; restore check → Sunday 04:00', () => {
    expect(nextDue('backup', cases[0]![2], T, true)!.toISOString()).toBe('2026-12-17T03:00:00.000Z');
    expect(nextDue('retention', cases[4]![2], T, true)!.toISOString()).toBe('2026-12-16T10:17:00.000Z');
    expect(nextDue('restore_check', cases[3]![2], T, true)!.toISOString()).toBe('2026-12-20T04:00:00.000Z');
  });
  it('backups off: backup and restore check are null; retention still runs', () => {
    expect(nextDue('backup', cases[1]![2], T, false)).toBeNull();
    expect(nextDue('restore_check', cases[3]![2], T, false)).toBeNull();
    expect(nextDue('retention', cases[4]![2], T, false)).not.toBeNull();
  });
});
