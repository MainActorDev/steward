/** The System page (contract §15; sketch admin.js:72-93): banners with icon + words, the ingest tiles (the long-poll
 *  tile since 6.3, approvals.js:238), jobs with their next run, ingest health per key, storage, unknown events; degraded, backups
 *  off (logins off: no backup dir), a fresh Console, member (may view, the member note). */
import { OFF_URL } from './fixtures/env.ts';
import { READS, stub, transform } from './fixtures/states.ts';
import { AS_ADMIN, AS_MEMBER, expect, test } from './fixtures/test.ts';

const TILES = ['Events / min', 'Error rate', 'p95 ack', 'DB pool', 'Live streams', 'Long-polls'];

test.describe('admin', () => {
  test.use(AS_ADMIN);

  test('healthy: no banner; tiles in the sketch\'s order with Long-polls (6.3); jobs with next run; keys; storage; unknown events', async ({ page }) => {
    await page.goto('/admin/system');
    await expect(page.locator('main h1')).toHaveText('System');
    await expect(page.locator('[data-checked]')).toHaveText(/^checked \d+ s ago$/);
    await expect(page.locator('[data-banner]')).toHaveCount(0);
    await expect(page.locator('[data-ingest] .kpi-label')).toHaveText(TILES);
    await expect(page.locator('[data-long-polls]')).toBeVisible(); // the 6.3 section (approvals.js:238-241)
    const jobs = page.locator('[data-table="jobs"]');
    await expect(jobs.locator('thead th')).toHaveText(['Job', 'Last run', 'Started', 'Took', 'Last success', 'Next', 'Details']);
    await expect(jobs.locator('tbody tr')).toHaveCount(3);
    await expect(jobs.locator('tr[data-job="backup"]')).toContainText('daily 03:00 UTC');
    await expect(jobs.locator('tr[data-job="backup"]')).toContainText('412 MB');
    await expect(jobs.locator('tr[data-job="restore_check"]')).toContainText('weekly, Sunday 04:00 UTC');
    // hourly at :17: "in N min"; "in N s" in the last minute before :17; "in 1 h" just after :17 (format.ts rel)
    await expect(jobs.locator('tr[data-job="retention"]')).toContainText(/in (\d+ (s|min)|1 h)/);
    const keys = page.locator('[data-table="key-health"]');
    await expect(keys.locator('thead th')).toHaveText(['Project', 'Key', 'Last used', 'Dropped by app', 'Rejected', 'Clock skew', 'SDK', 'Content refused (24 h)', 'Last budget check']);
    const staging = keys.locator('tr', { hasText: 'staging worker' });
    await expect(staging.locator('.t-warning')).toHaveText('214');
    await expect(staging.locator('[data-status="warn"]')).toHaveText('7 min off');
    await expect(page.locator('[data-storage] .kpi-label')).toHaveText(['Database size', 'Backup volume free', 'Disk budget used']);
    const unk = page.locator('[data-table="unknown-events"]');
    await expect(unk.locator('tbody tr', { hasText: 'eval.score' })).toContainText('3');
    await expect(unk.locator('tbody tr', { hasText: 'run.end' })).toContainText('v2');
  });

  test('degraded: each banner is an alert or a status with its icon and words', async ({ page }) => {
    await transform(page, READS.system, (s: { banners: unknown[] }) => ({ ...s, banners: [
      { level: 'danger', code: 'BACKUP_FAILED', detail: { error: 'No space left on device', nextAt: new Date(Date.now() + 1_200_000).toISOString() } },
      { level: 'warning', code: 'DISK_HIGH', detail: { usedPct: 86, budgetSource: 'setting' } },
    ] }));
    await page.goto('/admin/system');
    const b = page.locator('[data-banner]');
    await expect(b).toHaveCount(2);
    await expect(b.nth(0)).toHaveAttribute('role', 'alert');
    await expect(b.nth(0)).toContainText('The last backup failed.');
    await expect(b.nth(1)).toHaveAttribute('role', 'status');
    await expect(b.nth(1)).toContainText('Disk is at 86% of the configured budget.');
    for (const i of [0, 1]) await expect(b.nth(i).locator('svg')).toHaveCount(1);
  });

  test('a fresh Console: no job has run yet', async ({ page }) => {
    await stub(page, 'empty', READS.system);
    await page.goto('/admin/system');
    await expect(page.locator('main')).toContainText('No job has run yet');
  });

  test('database down: the problem block', async ({ page }) => {
    await stub(page, 'unavailable', READS.system);
    await page.goto('/admin/system');
    await expect(page.locator('main [data-problem]')).toContainText('DB_UNAVAILABLE', { timeout: 15_000 });
  });
});

test.describe('member', () => {
  test.use(AS_MEMBER);
  test('may view, with the member note', async ({ page }) => {
    await page.goto('/admin/system');
    await expect(page.locator('[data-member-note]')).toBeVisible();
    await expect(page.locator('[data-table="jobs"] tbody tr')).toHaveCount(3);
  });
});

test.describe('logins off', () => {
  test.use({ storageState: { cookies: [], origins: [] }, baseURL: OFF_URL });
  test('backups off: the banner names the setting; only retention is listed', async ({ page }) => {
    await page.goto('/admin/system');
    const b = page.locator('[data-banner="BACKUPS_OFF"]');
    await expect(b).toContainText('Backups are off.');
    await expect(b).toContainText('STEWARD_CONSOLE_BACKUP_DIR is not set');
    await expect(page.locator('[data-table="jobs"] tbody tr')).toHaveCount(1);
    await expect(page.locator('[data-tile="backup-free"]')).toContainText('backups off');
  });
});
