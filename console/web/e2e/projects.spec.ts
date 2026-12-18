/** Projects & keys list (contract §12; sketch admin.js:9-16, :106) for admin, member and logins off, plus the drawn
 *  states and 409 PROJECT_EXISTS. */
import { OFF_URL } from './fixtures/env.ts';
import { READS, REQUEST_ID, stub } from './fixtures/states.ts';
import { AS_ADMIN, AS_MEMBER, expect, settled, test } from './fixtures/test.ts';

const COLS = ['Project', 'Id', 'Active keys', 'Last event', 'Retention', 'Created'];

test.describe('admin', () => {
  test.use(AS_ADMIN);
  test('the table, its columns and the seeded projects; a row opens with Enter', async ({ page }) => {
    await page.goto('/admin/projects');
    const t = page.locator('[data-table="projects"]');
    await expect(t.getByRole('columnheader')).toHaveText(COLS);
    await expect(t.locator('tbody tr')).toHaveCount(await t.locator('tbody tr').count());
    expect(await t.locator('tbody tr').count()).toBeGreaterThanOrEqual(5);
    const sb = t.locator('[data-project="support-bot"]');
    await expect(sb.getByRole('cell').nth(2)).toHaveText('2');
    await expect(sb.getByRole('cell').nth(3)).not.toHaveText('never');
    await expect(sb.getByRole('cell').nth(4)).toHaveText('spans 365 d · usage forever');
    await expect(t.locator('[data-project="docs-search"]').getByRole('cell').nth(4)).toHaveText('spans 365 d · usage 730 d');
    await expect(t.locator('[data-project="nightly-evals"]').getByRole('cell').nth(3)).toHaveText('never');
    await sb.focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/admin\/projects\/support-bot$/);
  });

  test('create project: validation, 409 PROJECT_EXISTS inline, then created', async ({ page }) => {
    await page.goto('/admin/projects');
    await page.locator('[data-action="new-project"]').click();
    const dlg = page.getByRole('dialog', { name: 'Create project' });
    await expect(dlg.getByLabel('Name')).toBeFocused();
    await dlg.getByLabel('Name').fill('Support again');
    await dlg.getByLabel('Id').fill('support-bot');
    await dlg.getByRole('button', { name: 'Create project' }).click();
    await expect(dlg.getByText('A project with this id exists (409 PROJECT_EXISTS). Pick another id.')).toBeVisible();
    const id = `e2e-${Date.now()}`;
    await dlg.getByLabel('Id').fill(id);
    await dlg.getByRole('button', { name: 'Create project' }).click();
    await expect(dlg).toBeHidden();
    await expect(page.getByText('Project created')).toBeVisible();
    await expect(page.locator(`[data-project="${id}"]`).first()).toBeVisible();
  });
});

test.describe('member', () => {
  test.use(AS_MEMBER);
  test('reads the list, sees the member note and no Create project', async ({ page }) => {
    await page.goto('/admin/projects');
    await expect(page.locator('[data-table="projects"] tbody tr').first()).toBeVisible();
    await expect(page.locator('[data-member-note]')).toHaveText('Members can view this page. An admin makes changes.');
    await expect(page.getByRole('button', { name: 'Create project' })).toHaveCount(0);
  });
});

test.describe('logins off', () => {
  test.use({ baseURL: OFF_URL });
  test('local mode has admin rights', async ({ page }) => {
    await page.goto('/admin/projects');
    await expect(page.locator('[data-table="projects"] tbody tr').first()).toBeVisible();
    await expect(page.locator('[data-action="new-project"]')).toBeVisible();
  });
});

test.describe('403 problem page', () => {
  test.use(AS_MEMBER);
  test('a 403 answer: "Your role can\'t do this" with the fix, status and request id', async ({ page }) => {
    await stub(page, 'forbidden', READS.projects);
    await page.goto('/admin/projects');
    const p = page.locator('main [data-problem]');
    await expect(p).toContainText("Your role can't do this");
    await expect(p).toContainText('Ask an admin to make this change, or to make you an admin.');
    await expect(p).toContainText('403 FORBIDDEN');
    await expect(p).toContainText(`request ${REQUEST_ID}`);
  });
});

test.describe('drawn states', () => {
  test.use(AS_ADMIN);
  test('503 with Retry-After: retried, then the problem with "Retry after N s"', async ({ page }) => {
    let calls = 0;
    page.on('request', (r) => { if (new URL(r.url()).pathname === '/api/projects') calls++; });
    await stub(page, 'unavailable', READS.projects);
    await page.goto('/admin/projects');
    const p = page.locator('main [data-problem]');
    await expect(p).toContainText('503 DB_UNAVAILABLE', { timeout: 15_000 });
    await expect(p).toContainText('Retry after 1 s');
    expect(calls).toBeGreaterThanOrEqual(3);
  });
  test('empty', async ({ page }) => {
    await stub(page, 'empty', READS.projects);
    await page.goto('/admin/projects');
    await expect(page.getByText('No projects yet')).toBeVisible();
    await expect(page.locator('[data-empty]').getByRole('button', { name: 'Create project' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Project: No project yet' })).toBeVisible();
  });
  test('loading', async ({ page }) => {
    await stub(page, 'loading', READS.projects);
    await page.goto('/admin/projects');
    await expect(page.locator('.skel').first()).toBeVisible();
  });
  test('error: the problem block with status, code, request id and Retry', async ({ page }) => {
    await stub(page, 'error', READS.projects);
    await page.goto('/admin/projects');
    const p = page.locator('main [data-problem]');
    await expect(p).toBeVisible();
    await expect(p).toContainText('500 INTERNAL');
    await expect(p).toContainText(`request ${REQUEST_ID}`);
    await expect(p.getByRole('button', { name: 'Retry' })).toBeVisible();
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await p.getByRole('button', { name: 'Retry' }).click();
    await expect(page.locator('[data-table="projects"]')).toBeVisible();
    await settled(page);
  });
});
