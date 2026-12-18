/** Users (contract §13; sketch admin.js:44-50, :116-134): table, row menu, add user → invite link, 409 EMAIL_TAKEN,
 *  409 LAST_ADMIN, reset hint, disable, sign everyone out (dialog only: it would end every test's session). */
import { OFF_URL } from './fixtures/env.ts';
import { READS, problem, stub } from './fixtures/states.ts';
import { AS_ADMIN, AS_MEMBER, expect, test } from './fixtures/test.ts';

test.describe('admin', () => {
  test.use(AS_ADMIN);
  test('the table: (you), roles, state pills with words', async ({ page }) => {
    await page.goto('/admin/users');
    const t = page.locator('[data-table="users"]');
    await expect(t.getByRole('columnheader')).toHaveText(['Name', 'Email', 'Role', 'State', 'Added', 'Actions']);
    await expect(t.locator('[data-user="ana@example.org"]')).toContainText(/Ana Lima\s*\(you\)/);
    // alphabetical by name, as the sketch lists them (data.js:55-62), whatever order they were added in (Dana, invited
    // last, is fourth); other specs may add people, so compare the sketch's six in the order they appear
    const SKETCH = ['Ana Lima', 'Ben Okafor', 'Chen Wei', 'Dana Novak', 'Eli Park', 'Maximiliana Vandenberghe-Oyelaran'];
    const names = (await t.locator('tbody tr td.c-name .trunc').allInnerTexts()).map((n) => n.trim());
    expect(names.filter((n) => SKETCH.includes(n))).toEqual(SKETCH);
    expect([...names].sort((x, y) => x.localeCompare(y, 'en', { sensitivity: 'base' }))).toEqual(names);
    await expect(t.locator('[data-user="eli@example.org"] [data-status]')).toHaveText('Disabled');
    await expect(t.locator('[data-user="chen@example.org"] [data-status]')).toHaveText('Active');
    await expect(t.locator('[data-user="ben@example.org"]').getByRole('cell').nth(2)).toHaveText('Admin');
  });

  test('add user → the invite link dialog; 409 EMAIL_TAKEN inline', async ({ page }) => {
    await page.goto('/admin/users');
    await page.locator('[data-action="new-user"]').click();
    const dlg = page.getByRole('dialog', { name: 'Add user' });
    await dlg.getByLabel('Name').fill('Ben Again');
    await dlg.getByLabel('Email').fill('ben@example.org');
    await dlg.getByRole('button', { name: 'Add user' }).click();
    await expect(dlg.getByText('A user with this email exists (409 EMAIL_TAKEN).')).toBeVisible();
    const email = `e2e-${Date.now()}@example.org`;
    await dlg.getByLabel('Email').fill(email);
    await dlg.getByRole('button', { name: 'Add user' }).click();
    const inv = page.getByRole('dialog', { name: 'Invite link' });
    await expect(inv.locator('[data-invite-url]')).toContainText('/invite#token=');
    await inv.getByRole('button', { name: 'Done' }).click();
    await expect(page.locator(`[data-user="${email}"] [data-status]`)).toHaveText('Invited, not joined');
  });

  test('row menu: Change role → 409 LAST_ADMIN (stubbed), New invite link, Reset password hint, Disable dialog', async ({ page }) => {
    await page.route(/\/api\/users\/[^/]+$/, (r) => (r.request().method() === 'PATCH' ? r.fulfill(problem(409, 'LAST_ADMIN', 'the last enabled admin cannot be demoted or disabled')) : r.fallback()));
    await page.goto('/admin/users');
    await page.getByRole('button', { name: 'Actions for Ana Lima' }).click();
    await page.getByRole('menuitem', { name: 'Change role' }).click();
    const role = page.getByRole('dialog', { name: 'Change role' });
    await role.getByLabel('Member').check();
    await role.getByRole('button', { name: 'Save role' }).click();
    await expect(role.getByText('You are the last enabled admin.')).toBeVisible();
    await expect(role.getByText('409 LAST_ADMIN')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: 'Actions for Ana Lima' })).toBeFocused();

    await page.getByRole('button', { name: 'Actions for Chen Wei' }).click();
    await expect(page.getByRole('menuitem', { name: 'New invite link' })).toHaveCount(0);
    await page.getByRole('menuitem', { name: 'Reset password' }).click();
    await expect(page.getByRole('dialog')).toContainText('steward-console admin reset chen@example.org');
    await page.keyboard.press('Escape');

    await page.getByRole('button', { name: 'Actions for Chen Wei' }).click();
    await page.getByRole('menuitem', { name: 'Disable user' }).click();
    const dis = page.getByRole('dialog', { name: 'Disable user?' });
    await expect(dis).toContainText('Chen Wei');
    await dis.getByRole('button', { name: 'Cancel' }).click();
    await expect(dis).toBeHidden();
  });

  test('sign everyone out: the confirm dialog', async ({ page }) => {
    await page.goto('/admin/users');
    await page.locator('[data-action="revoke-all"]').click();
    const d = page.getByRole('dialog', { name: 'Sign everyone out?' });
    await expect(d).toContainText('Every session ends, yours included.');
    await d.getByRole('button', { name: 'Cancel' }).click();
  });
});

test.describe('member', () => {
  test.use(AS_MEMBER);
  test('reads users; no actions', async ({ page }) => {
    await page.goto('/admin/users');
    await expect(page.locator('[data-table="users"] tbody tr').first()).toBeVisible();
    await expect(page.locator('[data-member-note]')).toBeVisible();
    await expect(page.getByRole('button', { name: /Actions for/ })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Add user' })).toHaveCount(0);
    await expect(page.locator('[data-user="chen@example.org"]')).toContainText(/Chen Wei\s*\(you\)/);
  });
});

test.describe('logins off', () => {
  test.use({ baseURL: OFF_URL });
  test('no accounts: the logins-off empty state', async ({ page }) => {
    await page.goto('/admin/users');
    await expect(page.getByText('Logins are off')).toBeVisible();
    await expect(page.getByText('STEWARD_CONSOLE_LOGINS=on')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add user' })).toHaveCount(0);
  });
});

test.describe('drawn states', () => {
  test.use(AS_ADMIN);
  test('empty: you are the only user', async ({ page }) => {
    await stub(page, 'empty', READS.users);
    await page.goto('/admin/users');
    await expect(page.getByText('You are the only user.', { exact: false })).toBeVisible();
  });
  test('loading', async ({ page }) => {
    await stub(page, 'loading', READS.users);
    await page.goto('/admin/users');
    await expect(page.locator('.skel').first()).toBeVisible();
  });
  test('error', async ({ page }) => {
    await stub(page, 'error', READS.users);
    await page.goto('/admin/users');
    await expect(page.locator('main [data-problem]')).toContainText('500 INTERNAL');
  });
});
