/** The schedule (E37, N2; done-when 7) on an injected clock, minute ticks, in the model of `schedule-probe.mts`: the
 *  rule decides from the last attempt (any outcome) and the last good run, as the runner reads them from job_runs. */

import { describe, expect, it } from 'vitest';
import { isDue, lastSlot } from '../src/jobs/schedule.ts';
import type { JobName, JobResult, JobState } from '../src/jobs/runs.ts';

const MIN = 60_000;
const H = 60 * MIN;
const D = 24 * H;
const T0 = Date.UTC(2026, 11, 16, 10, 0); // a Wednesday, 10:00 UTC

interface Sim { start: number; minutes: number; backupsOn: boolean; outcome: Partial<Record<JobName, (now: number) => JobResult>>; state?: Partial<Record<JobName, Partial<JobState>>> }

/** one job at a time, in the runner's order; returns every run started */
function simulate(o: Sim): { job: JobName; at: number; outcome: JobResult }[] {
  const st: Record<JobName, JobState> = {
    backup: { lastAttempt: null, lastGood: null, ...o.state?.backup },
    restore_check: { lastAttempt: null, lastGood: null, ...o.state?.restore_check },
    retention: { lastAttempt: null, lastGood: null, ...o.state?.retention },
  };
  const runs: { job: JobName; at: number; outcome: JobResult }[] = [];
  for (let m = 0; m <= o.minutes; m++) {
    const now = new Date(o.start + m * MIN);
    for (const job of ['backup', 'restore_check', 'retention'] as const) {
      if (!isDue(job, st[job], now, o.backupsOn)) continue;
      const out = (o.outcome[job] ?? (() => 'ok'))(now.getTime());
      st[job] = { lastAttempt: now, lastGood: out === 'ok' ? now : st[job].lastGood };
      runs.push({ job, at: now.getTime(), outcome: out });
      break; // one job per tick
    }
  }
  return runs;
}
const n = (rs: { job: string; outcome: string }[], job: JobName, o?: JobResult) => rs.filter((r) => r.job === job && (!o || r.outcome === o)).length;
const hhmm = (t: number) => new Date(t).toISOString().slice(11, 16);
const ago = (ms: number) => new Date(T0 - ms);

describe('lastSlot', () => {
  it('daily, hourly and weekly slots', () => {
    expect(lastSlot(new Date(T0), 3, 0).toISOString()).toBe('2026-12-16T03:00:00.000Z');
    expect(lastSlot(new Date(Date.UTC(2026, 11, 16, 2, 59)), 3, 0).toISOString()).toBe('2026-12-15T03:00:00.000Z');
    expect(lastSlot(new Date(T0), null, 17).toISOString()).toBe('2026-12-16T09:17:00.000Z');
    expect(lastSlot(new Date(T0), 4, 0, 0).toISOString()).toBe('2026-12-13T04:00:00.000Z');
  });
});

describe('the schedule (E37, N2)', () => {
  it('last good dump 30 h ago → exactly one dump on the next tick, none on the tick after; the next at 03:00', () => {
    const r = simulate({ start: T0, minutes: 18 * 60, backupsOn: true, outcome: {}, state: { backup: { lastGood: ago(30 * H), lastAttempt: ago(30 * H) }, restore_check: { lastGood: ago(D), lastAttempt: ago(D) }, retention: { lastAttempt: ago(10 * MIN), lastGood: ago(10 * MIN) } } });
    expect(r.filter((x) => x.job === 'backup').map((x) => hhmm(x.at))).toEqual(['10:00', '03:00']);
    expect(r[0]).toMatchObject({ job: 'backup', at: T0 });
  });

  it('a start at 10:00 with no dump today and none in the last 24 h dumps once (and never twice that day)', () => {
    const r = simulate({ start: T0, minutes: 13 * 60, backupsOn: true, outcome: {}, state: { backup: { lastGood: ago(25 * H), lastAttempt: ago(25 * H) } } });
    expect(n(r, 'backup')).toBe(1);
  });

  it('a catch-up dump at 02:00 is the day\'s dump: the 03:00 slot does not dump again that day', () => {
    const start = Date.UTC(2026, 11, 16, 2, 0);
    const r = simulate({ start, minutes: 3 * 60, backupsOn: true, outcome: {}, state: { backup: { lastGood: new Date(start - 25 * H), lastAttempt: new Date(start - 25 * H) } } });
    expect(r.filter((x) => x.job === 'backup').map((x) => hhmm(x.at))).toEqual(['02:00']);
  });

  it('two days missed (server off) → one catch-up dump, not one per missed day', () => {
    const r = simulate({ start: T0, minutes: 120, backupsOn: true, outcome: {}, state: { backup: { lastGood: ago(3 * D), lastAttempt: ago(3 * D) } } });
    expect(n(r, 'backup')).toBe(1);
  });

  it('retention runs once per hour (at :17, and at once after a start)', () => {
    const r = simulate({ start: T0, minutes: 6 * 60, backupsOn: false, outcome: {} });
    expect(r.filter((x) => x.job === 'retention').map((x) => hhmm(x.at))).toEqual(['10:00', '11:17', '12:17', '13:17', '14:17', '15:17']);
  });

  it('the restore check runs on Sunday 04:00 in a healthy week, and catches up when the last good one is > 7 days old', () => {
    const healthy = simulate({ start: T0, minutes: 7 * 24 * 60, backupsOn: true, outcome: {}, state: { backup: { lastGood: ago(2 * H), lastAttempt: ago(2 * H) }, restore_check: { lastGood: ago(D), lastAttempt: ago(D) } } });
    const rc = healthy.filter((x) => x.job === 'restore_check');
    expect(rc).toHaveLength(1);
    expect(new Date(rc[0]!.at).toISOString()).toBe('2026-12-20T04:00:00.000Z');
    expect(n(healthy, 'backup')).toBe(7);
    const late = simulate({ start: T0, minutes: 10, backupsOn: true, outcome: {}, state: { backup: { lastGood: ago(H), lastAttempt: ago(H) }, restore_check: { lastGood: ago(8 * D), lastAttempt: ago(8 * D) } } });
    expect(n(late, 'restore_check')).toBe(1);
  });

  it('N2: an unwritable backup directory over 3 h → at most 3 backup attempts', () => {
    const r = simulate({ start: T0, minutes: 180, backupsOn: true, outcome: { backup: () => 'failed' }, state: { backup: { lastGood: ago(30 * H) }, restore_check: { lastGood: ago(D), lastAttempt: ago(D) } } });
    expect(n(r, 'backup')).toBeGreaterThanOrEqual(2);
    expect(n(r, 'backup')).toBeLessThanOrEqual(3);
  });

  it('N2: no dump yet over 24 h → at most 4 skipped restore-check rows', () => {
    const r = simulate({ start: T0, minutes: 24 * 60, backupsOn: true, outcome: { backup: () => 'failed', restore_check: () => 'skipped' } });
    expect(n(r, 'restore_check', 'skipped')).toBeGreaterThanOrEqual(1);
    expect(n(r, 'restore_check', 'skipped')).toBeLessThanOrEqual(4);
  });

  it('backups off → no backup or restore-check run in a simulated week (retention still runs)', () => {
    const r = simulate({ start: T0, minutes: 7 * 24 * 60, backupsOn: false, outcome: {} });
    expect(n(r, 'backup') + n(r, 'restore_check')).toBe(0);
    expect(n(r, 'retention')).toBeGreaterThan(160);
  });
});
