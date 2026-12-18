import { describe, expect, it } from 'vitest';
import type { SystemResponse } from './api/types';
import { errorMeaning, UNKNOWN_TITLE } from './api/errorCodes';
import { bannerTexts, jobSummary, nextText, scheduleShort, shownJobs } from './system';

const NOW = Date.parse('2026-12-18T09:40:00.000Z');
const iso = (ms: number): string => new Date(ms).toISOString();
const H = 3_600_000;

describe('System banners (sketch admin.js:79-81 on /api/system)', () => {
  it('failed + stale backup make one line, as the sketch writes it; the next attempt "within the hour"', () => {
    const b = bannerTexts([
      { level: 'danger', code: 'BACKUP_FAILED', detail: { error: 'pg_dump: error: could not write to output file: No space left on device', nextAt: iso(NOW + 20 * 60_000) } },
      { level: 'warning', code: 'BACKUP_STALE', detail: { lastOkAt: iso(NOW - 31 * H), nextAt: iso(NOW + 20 * 60_000) } },
    ], NOW);
    expect(b).toEqual([{ level: 'danger', code: 'BACKUP_FAILED', title: 'The last backup failed and the newest good dump is 31 h old.', body: 'pg_dump could not write to the backup volume (No space left on device). Free space on the volume; the next attempt runs within the hour.' }]);
    // any other error is shown as it came
    expect(bannerTexts([{ level: 'danger', code: 'BACKUP_FAILED', detail: { error: 'pg_dump: connection refused', nextAt: null } }], NOW)[0]!.body).toBe('pg_dump: connection refused. The next attempt runs when the job is due.');
  });
  it('each other banner, with the setting name and the real numbers', () => {
    const b = bannerTexts([
      { level: 'warning', code: 'BACKUPS_OFF', detail: { setting: 'STEWARD_CONSOLE_BACKUP_DIR' } },
      { level: 'danger', code: 'RESTORE_CHECK_FAILED', detail: { error: 'restored row counts differ (spans)' } },
      { level: 'warning', code: 'RETENTION_MISSED', detail: { error: 'canceling statement due to statement timeout' } },
      { level: 'warning', code: 'DISK_HIGH', detail: { usedPct: 86.2, budgetSource: 'setting' } },
      { level: 'warning', code: 'BACKUP_STALE', detail: { lastOkAt: null, nextAt: iso(NOW + 5 * H) } },
    ], NOW);
    expect(b.map((x) => x.title)).toEqual([
      'Backups are off.', 'The weekly restore check failed: restored row counts differ (spans).', 'Retention missed 2 runs in a row.', 'Disk is at 86% of the configured budget.', 'No backup has succeeded yet.',
    ]);
    expect(b[0]!.body).toBe('STEWARD_CONSOLE_BACKUP_DIR is not set, so no daily dump and no restore check run. Set it in console.env and restart.');
    expect(b[2]!.body).toBe('Data grows past the retention policy until it succeeds. Last error: canceling statement due to statement timeout.');
    expect(b[4]!.body).toBe('The next attempt runs at 2026-12-18 14:40:00 UTC.');
  });
  it('next attempt words', () => {
    expect(nextText(iso(NOW + 59 * 60_000), NOW)).toBe('within the hour');
    expect(nextText(null, NOW)).toBe('when the job is due');
  });
});

describe('jobs', () => {
  const job = (j: SystemResponse['jobs'][number]['job'], details: Record<string, unknown>, enabled = true): SystemResponse['jobs'][number] => ({ job: j, schedule: 's', enabled, last: { startedAt: iso(NOW), endedAt: iso(NOW), result: 'ok', durationMs: 1, details }, lastOkAt: null, nextAt: null });
  it('summaries per job (admin.js:87)', () => {
    expect(jobSummary(job('backup', { file: 'steward-console.20261218.dump', bytes: 412_000_000 }))).toBe('steward-console.20261218.dump · 412 MB');
    expect(jobSummary(job('restore_check', { counts: { spans: 318_220 } }))).toBe('counts equal (318,220 spans)');
    expect(jobSummary(job('retention', { deleted: { spans: 412, login_events: 3, ingest_rejections: 0 } }))).toBe('deleted 412 spans, 3 login_events');
    expect(jobSummary(job('retention', { deleted: {} }))).toBe('deleted nothing');
  });
  it('backups off: only retention is listed', () => {
    expect(shownJobs([job('backup', {}, false), job('restore_check', {}, false), job('retention', {})]).map((j) => j.job)).toEqual(['retention']);
  });
});

describe('schedule words', () => {
  it('drops the catch-up clause (kept in the title)', () => {
    expect(scheduleShort('daily 03:00 UTC (catch-up when the newest good dump is over 24 h old)')).toBe('daily 03:00 UTC');
    expect(scheduleShort('hourly at :17 UTC')).toBe('hourly at :17 UTC');
  });
});

describe('error codes', () => {
  it('the SDK codes have a meaning; an unknown code has none (shown raw); no code is its own group', () => {
    expect(errorMeaning('TOOL_THREW')).toBe('the tool raised an exception');
    expect(errorMeaning('HOOK_DENIED')).toBe('an interceptor denied the call');
    expect(errorMeaning('X_INVENTORY_UPSTREAM_SCHEMA_CHANGED')).toBeNull();
    expect(errorMeaning(null)).toBe('the span failed without sending a code');
    expect(UNKNOWN_TITLE).toBe('unknown code (sent by a newer SDK or the app)');
  });
});
