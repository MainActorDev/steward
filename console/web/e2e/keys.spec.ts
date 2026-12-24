/** The project page (contract §12; sketch admin.js:18-41, :108-115): keys with ingest health, key-once dialog,
 *  revoke, connect snippet, settings, delete with the delete preview; member and logins off. */
import { OFF_URL, ON_URL } from './fixtures/env.ts';
import { READS, stub } from './fixtures/states.ts';
import { AS_ADMIN, AS_MEMBER, expect, test } from './fixtures/test.ts';

// 8.3 (sketch evals.js:401, S11): Scope after Key id
const KEY_COLS = ['Label', 'Key id', 'Scope', 'Status', 'Last used', 'Ingest health', 'Created by'];

test.describe('admin', () => {
  test.use(AS_ADMIN);
  test('keys with ingest health and status; connect; settings; danger zone', async ({ page }) => {
    await page.goto('/admin/projects/support-bot');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Support assistant');
    const t = page.locator('[data-table="keys"]');
    await expect(t.getByRole('columnheader')).toHaveText([...KEY_COLS, 'Actions']);
    const prod = t.locator('tr', { hasText: 'production api' });
    await expect(prod.locator('[data-status="active"]')).toHaveText('Active');
    await expect(prod.locator('[data-health]')).toContainText('ok');
    await expect(prod.getByRole('cell').nth(3)).not.toHaveText('never');
    await expect(t.locator('tr', { hasText: 'laptop (old)' }).locator('[data-status="revoked"]')).toContainText('Revoked');
    await expect(t.locator('tr', { hasText: 'laptop (old)' }).getByRole('button', { name: 'Revoke' })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Connect an app' })).toBeVisible();
    await expect(page.locator('.connect')).toContainText(`${ON_URL}/v1/events`);
    await expect(page.locator('.connect')).toContainText('support-bot');
    await expect(page.getByLabel('Keep cost rows (usage)')).toHaveValue('forever');
    await expect(page.locator('[data-action="delete-project"]')).toBeVisible();
  });

  test('create key → the key-once dialog; revoke it', async ({ page }) => {
    await page.goto('/admin/projects/code-review');
    await page.locator('[data-action="new-key"]').click();
    const dlg = page.getByRole('dialog', { name: 'Create key' });
    await dlg.getByRole('button', { name: 'Create key' }).click();
    await expect(dlg.getByText('Enter a label.')).toBeVisible();
    await dlg.getByLabel('Label').fill('e2e worker');
    await dlg.getByRole('button', { name: 'Create key' }).click();
    const once = page.getByRole('dialog', { name: 'Key created' });
    await expect(once.getByText('Copy this key now.')).toBeVisible();
    const secret = await once.locator('[data-secret]').innerText();
    expect(secret).toMatch(/^stw_/);
    await once.getByRole('button', { name: 'Done' }).click();
    const row = page.locator('[data-table="keys"] tr', { hasText: 'e2e worker' });
    await expect(row).toBeVisible();
    await expect(page.locator('body')).not.toContainText(secret);
    await row.getByRole('button', { name: 'Revoke' }).click();
    const rv = page.getByRole('dialog');
    await rv.getByRole('button', { name: /Revoke/ }).last().click();
    await expect(row.locator('[data-status="revoked"]')).toBeVisible();
  });

  test('settings: "forever" sends null and saves', async ({ page }) => {
    // its own project: the seeded ones are read by other specs
    const id = `e2e-set-${Date.now()}`;
    expect((await page.request.post('/api/projects', { headers: { origin: ON_URL }, data: { id, name: 'Settings', retentionUsageDays: 730 } })).status()).toBe(201);
    await page.goto(`/admin/projects/${id}`);
    await expect(page.getByLabel('Keep cost rows (usage)')).toHaveValue('730');
    await page.getByLabel('Keep cost rows (usage)').fill('forever');
    const req = page.waitForRequest((r) => r.method() === 'PATCH' && r.url().endsWith(`/api/projects/${id}`));
    await page.getByRole('button', { name: 'Save changes' }).click();
    expect((await req).postDataJSON()).toMatchObject({ retentionUsageDays: null });
    await expect(page.getByText('Saved. The change is in the audit log.')).toBeVisible();
  });

  test('delete: the preview counts, type-to-confirm, then gone', async ({ page }) => {
    const id = `e2e-del-${Date.now()}`;
    const r = await page.request.post('/api/projects', { headers: { origin: ON_URL }, data: { id, name: 'Throwaway' } });
    expect(r.status()).toBe(201);
    await page.request.post(`/api/projects/${id}/keys`, { headers: { origin: ON_URL }, data: { label: 'k' } });
    await page.goto(`/admin/projects/${id}`);
    await page.locator('[data-action="delete-project"]').click();
    const dlg = page.getByRole('dialog', { name: 'Delete project?' });
    await expect(dlg.locator('[data-delete-preview]')).toContainText('1 key');
    const ok = dlg.getByRole('button', { name: 'Delete project' });
    await expect(ok).toBeDisabled();
    await dlg.getByLabel(`Type ${id} to confirm`).fill(id);
    await expect(ok).toBeEnabled();
    await ok.click();
    await expect(page).toHaveURL(/\/admin\/projects$/);
    await expect(page.locator(`[data-project="${id}"]`)).toHaveCount(0);
  });
});

test.describe('member', () => {
  test.use(AS_MEMBER);
  test('reads keys and settings; no Create key, Revoke, Save or Delete', async ({ page }) => {
    await page.goto('/admin/projects/support-bot');
    await expect(page.locator('[data-table="keys"] tbody tr').first()).toBeVisible();
    await expect(page.locator('[data-member-note]')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Create key' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Revoke' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Save changes' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Delete project' })).toHaveCount(0);
    await expect(page.getByLabel('Name')).toBeDisabled();
  });
});

test.describe('logins off', () => {
  test.use({ baseURL: OFF_URL });
  test('admin rights in local mode', async ({ page }) => {
    await page.goto('/admin/projects/support-bot');
    await expect(page.locator('[data-action="new-key"]')).toBeVisible();
    await expect(page.locator('.connect')).toContainText(`${OFF_URL}/v1/events`);
  });
});

test.describe('drawn states', () => {
  test.use(AS_ADMIN);
  test('empty keys: what a key is for, Create key', async ({ page }) => {
    await stub(page, 'empty', READS.project);
    await page.goto('/admin/projects/support-bot');
    await expect(page.getByText('No keys for this project')).toBeVisible();
  });
  test('loading keys: the skeleton, and only the Keys section', async ({ page }) => {
    await stub(page, 'loading', READS.project);
    await page.goto('/admin/projects/support-bot');
    await expect(page.locator('.skel').first()).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Settings' })).toHaveCount(0);
  });
  test('error keys: the problem block', async ({ page }) => {
    await stub(page, 'error', READS.project);
    await page.goto('/admin/projects/support-bot');
    await expect(page.locator('main [data-problem]')).toContainText('500 INTERNAL');
  });
  test('an unknown project: 404 problem', async ({ page }) => {
    await page.goto('/admin/projects/no-such-project');
    await expect(page.locator('main [data-problem]')).toContainText('404 NOT_FOUND');
  });
});
