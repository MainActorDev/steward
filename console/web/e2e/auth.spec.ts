/** Setup, sign in, invite, reset, change password, logins off (contract §2-§6; sketch blocks.js:11-50) on the real
 *  server; 410, 429 and the setup 410 are stubbed answers (the seeded server cannot produce them on demand). */
import { OFF_URL, PASSWORD } from './fixtures/env.ts';
import { problem } from './fixtures/states.ts';
import { AS_ADMIN, expect, seed, settled, test } from './fixtures/test.ts';

test.describe('setup', () => {
  test('the claim form, its validation, and a claim after the first admin → 409 ALREADY_CLAIMED "Setup is done"', async ({ page }) => {
    await page.goto('/setup');
    await expect(page.getByRole('heading', { name: 'Create the first admin' })).toBeVisible();
    await expect(page.getByText("docker compose logs console | grep 'CLAIM TOKEN'")).toBeVisible();
    await page.getByRole('button', { name: 'Create admin account' }).click();
    await expect(page.getByText('Paste the claim token.')).toBeVisible();
    await expect(page.getByLabel('Claim token')).toBeFocused();
    await page.getByLabel('Claim token').fill(seed().claimToken);
    await page.getByLabel('Your name').fill('Second Admin');
    await page.getByLabel('Email').fill('second@example.org');
    await page.getByLabel('Password', { exact: true }).fill('short');
    await page.getByRole('button', { name: 'Create admin account' }).click();
    await expect(page.getByText('Use 12 characters or more.')).toBeVisible();
    await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await page.getByLabel('Confirm password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Create admin account' }).click();
    await expect(page.getByRole('heading', { name: 'Setup is done' })).toBeVisible();
    await expect(page.getByText('409 ALREADY_CLAIMED')).toBeVisible();
  });

  test('410: the token alert', async ({ page }) => {
    await page.route('**/api/auth/setup', (r) => r.fulfill(problem(410, 'TOKEN_USED_OR_EXPIRED', 'unknown or used claim token')));
    await page.goto('/setup');
    await page.getByLabel('Claim token').fill('x'.repeat(43));
    await page.getByLabel('Your name').fill('A'); await page.getByLabel('Email').fill('a@example.org');
    await page.getByLabel('Password', { exact: true }).fill(PASSWORD); await page.getByLabel('Confirm password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Create admin account' }).click();
    await expect(page.getByText('This claim token was already used or is unknown.')).toBeVisible();
    await expect(page.getByText('410 TOKEN_USED_OR_EXPIRED')).toBeVisible();
  });
});

test.describe('sign in', () => {
  test('401: wrong password', async ({ page }) => {
    await page.goto('/login');
    await page.getByLabel('Email').fill('ben@example.org');
    await page.getByLabel('Password').fill('not the password at all');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByText('Wrong email or password.')).toBeVisible();
    await expect(page.getByText('401 UNAUTHENTICATED')).toBeVisible();
  });

  test('signs in and goes to `next`', async ({ page }) => {
    await page.goto('/login?next=/admin/audit');
    await page.getByLabel('Email').fill('ben@example.org');
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\/admin\/audit$/);
    await expect(page.getByRole('heading', { name: 'Audit log' })).toBeVisible();
  });

  test('`next` never leaves the app', async ({ page }) => {
    await page.goto('/login?next=//evil.example/x');
    await page.getByLabel('Email').fill('ben@example.org');
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Sign in' }).click();
    // `/` is the landing: the first project's Runs
    await expect(page).toHaveURL(/127\.0\.0\.1:\d+\/p\/[^/]+\/runs$/);
  });

  test('429: minutes from Retry-After, the form locked', async ({ page }) => {
    await page.route('**/api/auth/login', (r) => r.fulfill(problem(429, 'RATE_LIMITED', 'too many failed sign-ins', { 'retry-after': '840' })));
    await page.goto('/login');
    await page.getByLabel('Email').fill('ana@example.org');
    await page.getByLabel('Password').fill('whatever-whatever');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByText('Too many failed sign-ins.')).toBeVisible();
    await expect(page.getByText('Try again in 14 min.')).toBeVisible();
    await expect(page.getByLabel('Email')).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Sign in' })).toBeDisabled();
  });

  test('forgot password: the CLI line', async ({ page }) => {
    await page.goto('/login');
    await page.getByText('Forgot your password?').click();
    await expect(page.getByText('steward-console admin reset <email>')).toBeVisible();
  });

  test.describe('expired session', () => {
    test.use(AS_ADMIN);
    test('a 401 on a later call → sign-in with "You were signed out" and `next`, then back to the page', async ({ page, context }) => {
      await page.goto('/admin/projects');
      await settled(page);
      // the session ends between two calls: the next read answers 401
      await page.route('**/api/audit*', (r) => r.fulfill(problem(401, 'UNAUTHENTICATED', 'no session')));
      await page.locator('[data-nav="audit"]').click();
      await expect(page).toHaveURL((u) => u.pathname === '/login' && u.searchParams.get('next') === '/admin/audit' && u.searchParams.get('expired') === '1');
      await expect(page.getByText('You were signed out.')).toBeVisible();
      await page.unrouteAll({ behavior: 'ignoreErrors' });
      // signing in replaces the browser's old session server-side (fixation guard): drop the shared admin cookie
      // first, or every other admin test loses its session
      await context.clearCookies();
      await page.getByLabel('Email').fill('ana@example.org');
      await page.getByLabel('Password').fill(PASSWORD);
      await page.getByRole('button', { name: 'Sign in' }).click();
      await expect(page).toHaveURL(/\/admin\/audit$/);
      await expect(page.getByRole('heading', { name: 'Audit log' })).toBeVisible();
    });

    test('cookies cleared, then a reload: sign-in with `next` (a first visit: no callout)', async ({ page, context }) => {
      await page.goto('/admin/users');
      await settled(page);
      await context.clearCookies();
      await page.reload();
      // a reload is a first visit again (no callout); a click in a loaded page is an expiry
      await expect(page).toHaveURL((u) => u.pathname === '/login' && u.searchParams.get('next') === '/admin/users');
      await expect(page.getByText('You were signed out.')).toHaveCount(0);
    });
  });
});

test.describe('invite and reset', () => {
  test('invite: the token is read from the fragment and removed from the address bar', async ({ page }) => {
    await page.goto('/invite#token=abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG');
    await expect(page.getByRole('heading', { name: 'Set a password to join' })).toBeVisible();
    await expect(page).toHaveURL(/\/invite$/);
  });

  test('invite: 410 for a used or unknown token', async ({ page }) => {
    await page.goto('/invite#token=abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG');
    await page.getByLabel('New password', { exact: true }).fill(PASSWORD);
    await page.getByLabel('Confirm new password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Set password and continue' }).click();
    await expect(page.getByText('This invite link was used or is older than 24 hours.')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Go to sign in' })).toBeVisible();
  });

  test('invite: accepting a real link, then signing in', async ({ page }) => {
    const u = new URL(seed().inviteUrl);
    await page.goto(`/invite${u.hash}`);
    await page.getByLabel('New password', { exact: true }).fill(PASSWORD);
    await page.getByLabel('Confirm new password').fill('different password here');
    await page.getByRole('button', { name: 'Set password and continue' }).click();
    await expect(page.getByText('The passwords differ.')).toBeVisible();
    await page.getByLabel('Confirm new password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Set password and continue' }).click();
    await expect(page).toHaveURL(/\/login$/);
    await page.getByLabel('Email').fill('dana@example.org');
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Sign in' }).click();
    // the landing: the first project's Runs (stage 3.3); members read it like admins
    await expect(page.getByRole('heading', { name: 'Runs' })).toBeVisible();
    await expect(page).toHaveURL(/\/p\/[^/]+\/runs$/);
  });

  test('a link without a token', async ({ page }) => {
    await page.goto('/reset');
    await expect(page.getByRole('heading', { name: 'Choose a new password' })).toBeVisible();
    await expect(page.getByText('This link has no token.')).toBeVisible();
  });

  test('reset: 410', async ({ page }) => {
    await page.goto('/reset#token=abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG');
    await page.getByLabel('New password', { exact: true }).fill(PASSWORD);
    await page.getByLabel('Confirm new password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Set new password' }).click();
    await expect(page.getByText('This reset link was used or is older than 1 hour.')).toBeVisible();
  });
});

test.describe('change password (contract §6)', () => {
  test.use(AS_ADMIN);
  test('the dialog: too short, then a wrong current password', async ({ page }) => {
    await page.goto('/admin/projects');
    await page.locator('[data-user-menu]').click();
    await page.getByRole('menuitem', { name: 'Change password' }).click();
    const dlg = page.getByRole('dialog', { name: 'Change password' });
    await expect(dlg).toBeVisible();
    await expect(dlg.getByLabel('Current password')).toBeFocused();
    await dlg.getByLabel('Current password').fill('not my password at all');
    await dlg.getByLabel('New password').fill('short');
    await dlg.getByRole('button', { name: 'Change password' }).click();
    await expect(dlg.getByText('Use 12 characters or more.')).toBeVisible();
    await dlg.getByLabel('New password').fill('a brand new password 42');
    await dlg.getByRole('button', { name: 'Change password' }).click();
    await expect(dlg.getByText('The current password is wrong.')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dlg).toBeHidden();
  });
});

test.describe('logins off', () => {
  test.use({ baseURL: OFF_URL });
  for (const path of ['/login', '/setup', '/invite#token=abc', '/reset']) {
    test(`${path} shows the logins-off card`, async ({ page }) => {
      await page.goto(path);
      await expect(page.getByRole('heading', { name: 'Logins are off' })).toBeVisible();
    });
  }
  test('"Open runs" opens the app without signing in (sketch blocks.js:14)', async ({ page }) => {
    await page.goto('/login');
    await page.getByRole('link', { name: 'Open runs' }).click();
    await expect(page).toHaveURL(/\/p\/[^/]+\/runs$/);
    await expect(page.getByRole('heading', { name: 'Runs' })).toBeVisible();
  });
});
