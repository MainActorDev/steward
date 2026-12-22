/** Stage 6.3 vision pairs (not a gate: runs only with VISION=1). For each pair, the A1 sketch (variant-a.html with
 *  `v6=a1&x6=badge`, the owner's pick and its one accepted extra) and the built app in the same state (stubbed with the
 *  sketch's sample data, fixtures/approvals-screens.ts) at the same width and theme, both full height. Writes
 *  research/20261222-console-phase6-premises/build-6.3/vision/a6-a1-<pair>.{sketch,built}.png. */
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { test, type Page } from '@playwright/test';
import { SCREENS, baseFor, pathOf, storageFor } from './fixtures/screens.ts';

const REPO = resolve(import.meta.dirname, '../../..');
const SKETCH = `file://${REPO}/sketches/console/variant-a.html`;
const OUT = `${REPO}/research/20261222-console-phase6-premises/build-6.3/vision`;

type Pair = [name: string, screen: string, state: string, hash: string, role: 'admin' | 'member', theme: 'light' | 'dark', width: number];
const INBOX = '#/p/support-bot/approvals';
const PAIRS: Pair[] = [
  ...[1600, 1280, 760, 375].flatMap((w) => (['light', 'dark'] as const).map((t): Pair => [`inbox-normal-${w}-${t}`, 'ap-normal', 'normal', INBOX, 'admin', t, w])),
  ...[1280, 375].flatMap((w) => (['light', 'dark'] as const).map((t): Pair => [`inbox-ap-x-1-${w}-${t}`, 'ap-x-1', 'ap-x-1', INBOX, 'admin', t, w])),
  ['inbox-ap-x-redacted-1280-light', 'ap-x-redacted', 'ap-x-redacted', INBOX, 'admin', 'light', 1280],
  ['inbox-ap-x-cut-1280-light', 'ap-x-cut', 'ap-x-cut', INBOX, 'admin', 'light', 1280],
  ['inbox-ap-x-gone-1280-light', 'ap-x-gone', 'ap-x-gone', INBOX, 'admin', 'light', 1280],
  ['inbox-ap-approve-1280-light', 'ap-approve', 'ap-approve', INBOX, 'admin', 'light', 1280],
  ['inbox-ap-approve-375-light', 'ap-approve', 'ap-approve', INBOX, 'admin', 'light', 375],
  ['inbox-ap-approve-1280-dark', 'ap-approve', 'ap-approve', INBOX, 'admin', 'dark', 1280],
  ['inbox-ap-deny-1280-light', 'ap-deny', 'ap-deny', INBOX, 'admin', 'light', 1280],
  ['inbox-ap-edit-1280-light', 'ap-edit', 'ap-edit', INBOX, 'admin', 'light', 1280],
  ['inbox-ap-edit-invalid-1280-light', 'ap-edit-invalid', 'ap-edit-invalid', INBOX, 'admin', 'light', 1280],
  ['inbox-ap-edit-secret-1280-light', 'ap-edit-secret', 'ap-edit-secret', INBOX, 'admin', 'light', 1280],
  ['inbox-ap-approve-done-1280-light', 'ap-approve-done', 'ap-approve-done', INBOX, 'admin', 'light', 1280],
  ['inbox-ap-race-1280-light', 'ap-race', 'ap-race', INBOX, 'admin', 'light', 1280],
  ['inbox-ap-expired-open-1280-light', 'ap-expired-open', 'ap-expired-open', INBOX, 'admin', 'light', 1280],
  ['inbox-ap-cancelled-1280-light', 'ap-cancelled', 'ap-cancelled', INBOX, 'admin', 'light', 1280],
  ['inbox-ap-gone-decided-1280-light', 'ap-gone-decided', 'ap-gone-decided', INBOX, 'admin', 'light', 1280],
  ['inbox-empty-1280-light', 'ap-empty', 'empty', INBOX, 'admin', 'light', 1280],
  ['inbox-ap-hist-empty-1280-light', 'ap-hist-empty', 'ap-hist-empty', INBOX, 'admin', 'light', 1280],
  ['inbox-ap-one-1280-light', 'ap-one', 'ap-one', INBOX, 'admin', 'light', 1280],
  ['inbox-loading-1280-light', 'ap-loading', 'loading', INBOX, 'admin', 'light', 1280],
  ['inbox-error-1280-light', 'ap-error', 'error', INBOX, 'admin', 'light', 1280],
  ['inbox-member-normal-1280-light', 'ap-member', 'normal', INBOX, 'member', 'light', 1280],
  ['inbox-member-ap-x-redacted-1280-light', 'ap-member-x-redacted', 'ap-x-redacted', INBOX, 'member', 'light', 1280],
  ['trace-ap-waiting-1280-light', 'ap-trace-waiting', 'ap-waiting', '#/p/support-bot/runs/FEATURED', 'admin', 'light', 1280],
  ['trace-ap-r-toolate-1280-light', 'ap-trace-toolate', 'ap-r-toolate', '#/p/support-bot/runs/FEATURED', 'admin', 'light', 1280],
  ['peek-ap-waiting-1280-light', 'ap-peek-waiting', 'ap-waiting', '#/p/support-bot/runs?run=FEATURED', 'admin', 'light', 1280],
  ['system-ap-polls-full-1280-light', 'ap-system-polls-full', 'ap-polls-full', '#/admin/system', 'admin', 'light', 1280],
  ['system-ap-polls-full-375-light', 'ap-system-polls-full', 'ap-polls-full', '#/admin/system', 'admin', 'light', 375],
  ['events-normal-1280-light', 'ap-events', 'normal', '#/p/support-bot/budgets', 'admin', 'light', 1280],
  ['events-ap-ev-none-1280-light', 'ap-events-none', 'ap-ev-none', '#/p/support-bot/budgets', 'admin', 'light', 1280],
];

/** grow the viewport to the full content height (the document or the tallest vertical scroller), then shoot */
async function fullShot(page: Page, path: string, dialog: boolean): Promise<void> {
  if (!dialog) {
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
  }
  await page.screenshot({ path, fullPage: !dialog });
}

test.describe('approvals vision pairs (VISION=1)', () => {
  test.skip(!process.env['VISION'], 'vision pairs only on request');
  mkdirSync(OUT, { recursive: true });
  for (const [name, id, state, hash, role, theme, width] of PAIRS) {
    test(`pair a6-a1-${name}`, async ({ browser }) => {
      const dialog = /approve|deny|edit/.test(state) && !state.includes('done');
      const sk = await browser.newContext({ viewport: { width, height: 800 }, colorScheme: theme });
      const sp = await sk.newPage();
      const q = new URLSearchParams({ n: '1', theme, v6: 'a1', x6: 'badge', ...(state !== 'normal' ? { state } : {}), ...(role !== 'admin' ? { role } : {}) });
      let h = hash;
      if (hash.includes('FEATURED')) { // the sketch's featured run id comes from its own sample data
        await sp.goto(`${SKETCH}?${q}`);
        h = hash.replace('FEATURED', await sp.evaluate(() => (window as unknown as { SK: { FEATURED: string } }).SK.FEATURED));
      }
      await sp.goto(`${SKETCH}?${q}${h}`);
      await sp.waitForTimeout(500);
      await fullShot(sp, `${OUT}/a6-a1-${name}.sketch.png`, dialog);
      await sk.close();

      const s = SCREENS.find((x) => x.id === id)!;
      const storage = storageFor(s.role);
      const ctx = await browser.newContext({ baseURL: baseFor(s.role), viewport: { width, height: 800 }, colorScheme: theme, ...(storage ? { storageState: storage } : {}) });
      const page = await ctx.newPage();
      await page.addInitScript(() => { localStorage.setItem('steward-last-project', 'support-bot'); });
      await s.before?.(page);
      await page.goto(pathOf(s));
      await s.after?.(page);
      await page.waitForTimeout(300);
      await fullShot(page, `${OUT}/a6-a1-${name}.built.png`, dialog);
      await ctx.close();
    });
  }
});
