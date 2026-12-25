/** The shell (sketch variant-a.js:24-57; plan §10.7 rows 2, 4-6; D8): 232 px sidebar docked from 1024 px, drawer
 *  below (232 px, Esc closes, focus returns), no Ctrl/⌘+B, no `sidebar_state` cookie, the switcher, the user menu per
 *  role, the theme, the not-found page. */
import { OFF_URL } from './fixtures/env.ts';
import { AS_ADMIN, AS_MEMBER, expect, settled, test } from './fixtures/test.ts';

test.describe('sidebar (D8)', () => {
  test.use(AS_ADMIN);
  test('docked at 1024 px: 232 px wide, no top bar', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 800 });
    await page.goto('/admin/projects');
    const side = page.locator('aside[data-shell-sidebar]');
    await expect(side).toBeVisible();
    expect((await side.boundingBox())!.width).toBe(232);
    await expect(page.locator('[data-topbar]')).toBeHidden();
  });

  test('at 1023 px: a 48 px top bar and a 232 px drawer; Esc closes it and focus goes back', async ({ page }) => {
    await page.setViewportSize({ width: 1023, height: 800 });
    await page.goto('/admin/projects');
    await expect(page.locator('aside[data-shell-sidebar]')).toHaveCount(0);
    const top = page.locator('[data-topbar]');
    await expect(top).toBeVisible();
    expect((await top.boundingBox())!.height).toBe(48);
    // the current project's name, before the drawer (and its switcher) was ever opened (sketch variant-a.js:56)
    await expect(top).toContainText('Code review bot');
    const opener = page.getByRole('button', { name: 'Open menu' });
    await opener.click();
    const drawer = page.getByRole('dialog', { name: 'Main menu' });
    await expect(drawer).toBeVisible();
    await page.waitForTimeout(400); // the slide-in
    expect((await drawer.boundingBox())!.width).toBe(232);
    await page.keyboard.press('Escape');
    await expect(drawer).toBeHidden();
    await expect(opener).toBeFocused();
    await opener.click();
    await drawer.locator('[data-nav="users"]').click();
    await expect(page).toHaveURL(/\/admin\/users$/);
    await expect(drawer).toBeHidden();
  });

  test('in the drawer, the switcher and the user menu open above it and take mouse clicks', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/admin/projects');
    await page.getByRole('button', { name: 'Open menu' }).click();
    await page.locator('[data-user-menu]').click();
    await page.getByRole('menuitem', { name: 'Change password' }).click();
    await expect(page.getByRole('dialog', { name: 'Change password' })).toBeVisible();
    // Esc closes the dialog; the drawer it was opened from stays until its own Esc
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Change password' })).toBeHidden();
    await expect(page.getByRole('dialog', { name: 'Main menu' })).toBeVisible();
    await page.locator('[data-switcher]').click();
    await page.locator('.a-switch-opt', { hasText: 'Docs search' }).click();
    await expect(page.locator('[data-topbar]')).toContainText('Docs search');
    await page.evaluate(() => localStorage.removeItem('steward-last-project'));
  });

  test('Ctrl+B and ⌘+B change nothing; no sidebar_state cookie', async ({ page, context }) => {
    await page.goto('/admin/projects');
    await settled(page);
    await page.locator('main').click({ position: { x: 5, y: 5 } });
    await page.keyboard.press('Control+b');
    await page.keyboard.press('Meta+b');
    const side = page.locator('aside[data-shell-sidebar]');
    await expect(side).toBeVisible();
    expect((await side.boundingBox())!.width).toBe(232);
    await page.setViewportSize({ width: 800, height: 800 });
    await page.locator('main').click({ position: { x: 5, y: 5 } });
    // one key at a time (the two shortcuts together would toggle a drawer open and shut again); a drawer would slide
    // in after the key, so wait, then look (toHaveCount(0) alone passes at once)
    for (const key of ['Control+b', 'Meta+b']) {
      await page.keyboard.press(key);
      await page.waitForTimeout(500);
      expect(await page.getByRole('dialog', { name: 'Main menu' }).count(), key).toBe(0);
      await expect(page.locator('[data-topbar] [aria-expanded]')).toHaveAttribute('aria-expanded', 'false');
    }
    expect((await context.cookies()).map((c) => c.name)).not.toContain('sidebar_state');
    expect(await page.evaluate(() => document.cookie)).not.toContain('sidebar_state');
  });

  test('nav: Monitor, Control (Approvals since 6.3, Budgets and Agents once the server answers them) and Admin, the current page marked', async ({ page }) => {
    await page.goto('/admin/users');
    await expect(page.locator('[data-nav-group]')).toHaveCount(3);
    await expect(page.locator('[data-nav-group="Monitor"] [data-nav]')).toHaveText(['Runs', 'Sessions', 'Errors', 'Usage']);
    await expect(page.locator('[data-nav-group="Control"] [data-nav]')).toHaveText([/^Approvals/, 'Budgets', 'Agents', 'Evals']); // the waiting count may follow (E1); Agents once the server answers `versioned` (7.3); Evals as drawn (8.3)
    await expect(page.locator('[data-nav-group="Admin"] [data-nav]')).toHaveText(['Projects & keys', 'Users', 'Audit log', 'System', 'Model prices']); // Model prices (9.4)
    await expect(page.locator('[data-nav="users"]')).toHaveAttribute('aria-current', 'page');
  });
});

test.describe('switcher and user menu', () => {
  test.use(AS_ADMIN);
  test('the switcher: search, pick with the keyboard, remembered; admin footer', async ({ page }) => {
    await page.goto('/admin/projects');
    const btn = page.locator('[data-switcher]');
    // no remembered project: the first of the list (sorted by name)
    await expect(btn).toContainText('Code review bot');
    await expect(btn).toHaveAccessibleName(/^Project: Code review bot/);
    await btn.click();
    await expect(page.getByRole('link', { name: 'Create or manage projects' })).toBeVisible();
    await page.getByPlaceholder('Find a project').fill('nightly');
    await expect(page.locator('.a-switch-opt')).toHaveCount(1);
    await page.keyboard.press('Enter');
    await expect(btn).toContainText('Nightly evals');
    await page.reload();
    await expect(page.locator('[data-switcher]')).toContainText('Nightly evals');
    await page.evaluate(() => localStorage.removeItem('steward-last-project'));
  });

  test('the switcher follows the project being viewed and remembers it (sketch variant-a.js:39-53)', async ({ page }) => {
    // the remembered project is code-review; the page is about support-bot
    await page.addInitScript(() => { if (!sessionStorage.getItem('seeded')) { localStorage.setItem('steward-last-project', 'code-review'); sessionStorage.setItem('seeded', '1'); } });
    await page.goto('/admin/projects/support-bot');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Support assistant');
    const btn = page.locator('[data-switcher]');
    await expect(btn).toContainText('Support assistant');
    await expect(btn).toContainText('support-bot');
    // remembered: a page without a project keeps it
    await page.locator('[data-nav="users"]').click();
    await expect(page).toHaveURL(/\/admin\/users$/);
    await expect(btn).toContainText('Support assistant');
    expect(await page.evaluate(() => localStorage.getItem('steward-last-project'))).toBe('support-bot');
    // below 1024 px the top bar names the same project
    await page.setViewportSize({ width: 800, height: 800 });
    await page.goto('/admin/projects/docs-search');
    await expect(page.locator('[data-topbar]')).toContainText('Docs search');
    await page.evaluate(() => localStorage.removeItem('steward-last-project'));
  });

  test('user menu: Change password, Dark theme (kept after reload), Sign out', async ({ page }) => {
    await page.goto('/admin/projects');
    await page.locator('[data-user-menu]').click();
    await expect(page.getByRole('menuitem')).toHaveText(['Change password', 'Dark theme', 'Sign out']);
    await page.getByRole('menuitem', { name: 'Dark theme' }).click();
    await expect(page.locator('html')).toHaveClass(/dark/);
    await page.reload();
    await expect(page.locator('html')).toHaveClass(/dark/);
    await page.locator('[data-user-menu]').click();
    await page.getByRole('menuitem', { name: 'Light theme' }).click();
    await expect(page.locator('html')).not.toHaveClass(/dark/);
  });

  test('not found inside the shell', async ({ page }) => {
    await page.goto('/admin/nothing-here');
    await expect(page.getByText('This page does not exist')).toBeVisible();
    // "Go to runs" (sketch variant-a.js:170): the landing, i.e. the remembered project's Runs
    await page.getByRole('link', { name: 'Go to runs' }).click();
    await expect(page).toHaveURL(/\/p\/[^/]+\/runs$/);
    await expect(page.getByRole('heading', { name: 'Runs' })).toBeVisible();
  });

  test('a first visit without a session goes to sign-in (no "signed out" callout)', async ({ browser }) => {
    // browser.newContext() inherits the describe's storageState: start without one
    const ctx = await browser.newContext({ storageState: { cookies: [], origins: [] } });
    const page = await ctx.newPage();
    await page.goto('/admin/users');
    await expect(page).toHaveURL((u) => u.pathname === '/login' && u.searchParams.get('next') === '/admin/users' && !u.searchParams.has('expired'));
    await expect(page.getByText('You were signed out.')).toHaveCount(0);
    await ctx.close();
  });
});

test.describe('member shell', () => {
  test.use(AS_MEMBER);
  test('members see the Admin group (members may view) and no "Create or manage projects"', async ({ page }) => {
    await page.goto('/admin/projects');
    await expect(page.locator('[data-nav-group="Admin"]')).toBeVisible();
    await page.locator('[data-switcher]').click();
    await expect(page.getByPlaceholder('Find a project')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Create or manage projects' })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await page.locator('[data-user-menu]').click();
    await expect(page.locator('[data-user-menu]')).toContainText('Member');
  });
});

test.describe('logins off shell', () => {
  test.use({ baseURL: OFF_URL });
  test('user menu: the local-mode note and the theme; no Sign out, no Change password', async ({ page }) => {
    await page.goto('/admin/projects');
    await expect(page.locator('[data-user-menu]')).toContainText('local (logins off)');
    await page.locator('[data-user-menu]').click();
    await expect(page.getByText('Logins are off: local mode, admin rights.')).toBeVisible();
    await expect(page.getByRole('menuitem')).toHaveText(['Dark theme']);
  });
});

test.describe('sign out', () => {
  test('signs out and lands on sign-in', async ({ browser }) => {
    const ctx = await browser.newContext({ storageState: { cookies: [], origins: [] } });
    const page = await ctx.newPage();
    await page.goto('/login');
    await page.getByLabel('Email').fill('ben@example.org');
    await page.getByLabel('Password').fill('correct horse battery staple');
    await page.getByRole('button', { name: 'Sign in' }).click();
    // the landing: the first project's Runs (stage 3.3)
    await expect(page.getByRole('heading', { name: 'Runs' })).toBeVisible();
    await page.locator('[data-user-menu]').click();
    await page.getByRole('menuitem', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(/\/login$/);
    await page.goto('/admin/projects');
    await expect(page).toHaveURL(/\/login/);
    await ctx.close();
  });
});
