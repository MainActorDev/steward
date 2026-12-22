/** Stage 5.3 vision pairs (not a gate: runs only with VISION=1). For each pair, the B1 sketch (variant-a.html in the
 *  sketch's state) and the built app (the same state, stubbed as in fixtures/screens.ts) at the same width and theme,
 *  both full height: the viewport grows to the page's (or its scroller's) full height before the shot. Writes
 *  research/20261221-console-phase5-premises/build-5.3/vision/<pair>.{sketch,built}.png for the owner's vision pass. */
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { test, type Page } from '@playwright/test';
import { SCREENS, baseFor, pathOf, storageFor } from './fixtures/screens.ts';

const REPO = resolve(import.meta.dirname, '../../..');
const SKETCH = `file://${REPO}/sketches/console/variant-a.html`;
const OUT = `${REPO}/research/20261221-console-phase5-premises/build-5.3/vision`;

// [pair name, built screen id, sketch state, sketch hash, role, theme]
const PAIRS: [string, string, string, string, 'admin' | 'member', 'light' | 'dark'][] = [
  ['budget-normal-1280-light', 'budget-normal', 'normal', '#/p/support-bot/budgets', 'admin', 'light'],
  ['budget-normal-1280-dark', 'budget-normal', 'normal', '#/p/support-bot/budgets', 'admin', 'dark'],
  ['budget-member-1280-light', 'budget-member', 'normal', '#/p/support-bot/budgets', 'member', 'light'],
  ['budget-b-410-1280-light', 'budget-b-410', 'b-410', '#/p/support-bot/budgets', 'admin', 'light'],
  ['budget-b-key-missing-1280-light', 'budget-b-key-missing', 'b-key-missing', '#/p/support-bot/budgets', 'admin', 'light'],
  ['budget-b-none-1280-light', 'budget-b-none', 'b-none', '#/p/support-bot/budgets', 'admin', 'light'],
  ['budget-b-hard-1280-light', 'budget-b-hard', 'b-hard', '#/p/support-bot/budgets', 'admin', 'light'],
  ['budget-b-reveal-1280-light', 'budget-b-reveal', 'b-reveal', '#/p/support-bot/budgets', 'admin', 'light'],
  ['budget-b-edit-error-1280-light', 'budget-b-edit-error', 'b-edit-error', '#/p/support-bot/budgets', 'admin', 'light'],
  ['runs-b-soft-banner-1280-light', 'runs-b-soft-banner', 'b-soft-banner', '#/p/support-bot/runs', 'admin', 'light'],
  ['runs-b-hard-banner-1280-light', 'runs-b-hard-banner', 'b-hard-banner', '#/p/support-bot/runs', 'admin', 'light'],
  ['system-b-410-1280-light', 'system-b-410', 'b-410', '#/admin/system', 'admin', 'light'],
  ['system-b-key-missing-1280-light', 'system-b-key-missing', 'b-key-missing', '#/admin/system', 'admin', 'light'],
  ['system-b-jobs-off-1280-light', 'system-b-jobs-off', 'b-jobs-off', '#/admin/system', 'admin', 'light'],
];

/** grow the viewport to the full content height (the document or the tallest vertical scroller), then shoot */
async function fullShot(page: Page, path: string): Promise<void> {
  const h = await page.evaluate(() => {
    let max = document.documentElement.scrollHeight;
    for (const el of document.querySelectorAll('body *')) {
      const s = getComputedStyle(el);
      if (['auto', 'scroll'].includes(s.overflowY) && el.scrollHeight > el.clientHeight) max = Math.max(max, el.scrollHeight + el.getBoundingClientRect().top);
    }
    return Math.ceil(max);
  });
  await page.setViewportSize({ width: page.viewportSize()!.width, height: Math.min(Math.max(h, 800), 6000) });
  await page.waitForTimeout(300);
  await page.screenshot({ path, fullPage: true });
}

test.describe('vision pairs (VISION=1)', () => {
  test.skip(!process.env.VISION, 'vision pairs only on request');
  mkdirSync(OUT, { recursive: true });
  for (const [name, id, state, hash, role, theme] of PAIRS) {
    test(`pair a5-b1-${name}`, async ({ browser }) => {
      const sk = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: theme });
      const sp = await sk.newPage();
      const q = new URLSearchParams({ n: '1', theme, v5: 'b1', ...(state !== 'normal' ? { state } : {}), ...(role !== 'admin' ? { role } : {}) });
      await sp.goto(`${SKETCH}?${q}${hash}`);
      await sp.waitForTimeout(state === 'b-reveal' ? 500 : 250);
      await fullShot(sp, `${OUT}/a5-b1-${name}.sketch.png`);
      await sk.close();

      const s = SCREENS.find((x) => x.id === id)!;
      const storage = storageFor(s.role);
      const ctx = await browser.newContext({ baseURL: baseFor(s.role), viewport: { width: 1280, height: 800 }, colorScheme: theme, ...(storage ? { storageState: storage } : {}) });
      const page = await ctx.newPage();
      await page.addInitScript(() => { localStorage.setItem('steward-last-project', 'support-bot'); });
      await s.before?.(page);
      await page.goto(pathOf(s));
      await s.after?.(page);
      await page.waitForTimeout(300);
      await fullShot(page, `${OUT}/a5-b1-${name}.built.png`);
      await ctx.close();
    });
  }
});
