/** Audit log (contract §14; sketch admin.js:53-70): words + code, target, summary with the JSON on expand, Older. */
import { READS, stub } from './fixtures/states.ts';
import { AS_ADMIN, AS_MEMBER, expect, test } from './fixtures/test.ts';

test.describe('admin', () => {
  test.use(AS_ADMIN);
  test('entries in words with their codes; the JSON on expand; no Older on the last page', async ({ page }) => {
    await page.goto('/admin/audit');
    const t = page.locator('[data-table="audit"]');
    await expect(t.getByRole('columnheader')).toHaveText(['When', 'Who', 'What', 'Target', 'Details']);
    const created = t.locator('[data-audit="project_created"]').first();
    await expect(created).toContainText('project_created');
    await expect(created.getByRole('cell').nth(1)).toHaveText(/Ana Lima|Ben Okafor/);
    await created.locator('summary').click();
    await expect(created.locator('pre')).toContainText('"retentionSpansDays"');
    await expect(page.getByText('Newest first · 50 per page')).toBeVisible();
    await expect(page.locator('[data-action="older"]')).toBeDisabled();
  });

  test('Older pages with `before` in the URL', async ({ page }) => {
    await page.route(/\/api\/audit/, async (r) => {
      const res = await r.fetch();
      const body = (await res.json()) as { entries: { id: string }[]; next: string | null };
      // the seeded log fits one page: pretend it is cut after 3 entries, so the older page has entries and no next
      const later = new URL(r.request().url()).searchParams.has('before');
      await r.fulfill({ json: later ? { ...body, next: null } : { entries: body.entries.slice(0, 3), next: body.entries[2]!.id } });
    });
    await page.goto('/admin/audit');
    await page.locator('[data-action="older"]').click();
    await expect(page).toHaveURL(/\/admin\/audit\?before=\d+$/);
    await expect(page.locator('[data-action="older"]')).toBeDisabled();
  });
});

test.describe('member', () => {
  test.use(AS_MEMBER);
  test('members read the audit log', async ({ page }) => {
    await page.goto('/admin/audit');
    await expect(page.locator('[data-table="audit"] tbody tr').first()).toBeVisible();
  });
});

test.describe('drawn states', () => {
  test.use(AS_ADMIN);
  test('empty', async ({ page }) => {
    await stub(page, 'empty', READS.audit);
    await page.goto('/admin/audit');
    await expect(page.getByText('Nothing changed yet')).toBeVisible();
  });
  test('loading', async ({ page }) => {
    await stub(page, 'loading', READS.audit);
    await page.goto('/admin/audit');
    await expect(page.locator('.skel').first()).toBeVisible();
  });
  test('error', async ({ page }) => {
    await stub(page, 'error', READS.audit);
    await page.goto('/admin/audit');
    await expect(page.locator('main [data-problem]')).toContainText('500 INTERNAL');
  });
});
