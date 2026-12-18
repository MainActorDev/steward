/** 0 CSP violations (plan §10.2 item 6, P12): every screen loads under the server's CSP with no violation (the shared
 *  fixture fails any test on one), and the HTML and its assets carry the header. */
import { OFF_URL } from './fixtures/env.ts';
import { AS_ADMIN, expect, settled, test } from './fixtures/test.ts';

const CSP = "default-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'self'";

test.describe('signed in', () => {
  test.use(AS_ADMIN);
  for (const path of ['/admin/projects', '/admin/projects/support-bot', '/admin/users', '/admin/audit', '/admin/nope']) {
    test(`${path}: the CSP header, no violation, every dialog and menu opened`, async ({ page }) => {
      const res = await page.goto(path);
      expect(res!.headers()['content-security-policy']).toBe(CSP);
      await settled(page);
      await page.locator('[data-switcher]').click();
      await page.keyboard.press('Escape');
      await page.locator('[data-user-menu]').click();
      await page.keyboard.press('Escape');
      const n = await page.evaluate(() => window.__csp.length);
      expect(n).toBe(0);
    });
  }
  test('assets: immutable with the CSP; no inline script or style in the shell', async ({ page }) => {
    const assets: { url: string; cc: string | undefined; csp: string | undefined }[] = [];
    page.on('response', (r) => { if (r.url().includes('/assets/')) assets.push({ url: r.url(), cc: r.headers()['cache-control'], csp: r.headers()['content-security-policy'] }); });
    const res = await page.goto('/admin/projects');
    expect(res!.headers()['cache-control']).toBe('no-cache');
    const html = await res!.text();
    expect(html).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/);
    expect(html).not.toMatch(/<style|\sstyle=/);
    await settled(page);
    expect(assets.length).toBeGreaterThan(1);
    for (const a of assets) { expect(a.cc, a.url).toBe('public, max-age=31536000, immutable'); expect(a.csp, a.url).toBe(CSP); }
  });
});

test.describe('public and logins off', () => {
  for (const path of ['/setup', '/login', '/invite#token=abc', '/reset']) {
    test(`${path}: no violation`, async ({ page }) => {
      await page.goto(path);
      await expect(page.locator('h1, h2').first()).toBeVisible();
      expect(await page.evaluate(() => window.__csp.length)).toBe(0);
    });
  }
  test('logins off: no violation', async ({ page }) => {
    await page.goto(`${OFF_URL}/admin/projects`);
    await settled(page);
    expect(await page.evaluate(() => window.__csp.length)).toBe(0);
  });
});
