/** steward serve S5 vision pairs (not a gate: runs only with VISION=1). For each spec-sheet state of the owner's pick
 *  (research/20261226-steward-serve-premises/build-s0/pick/), the sketch (variant-a.html with `v10=a` and the state) and
 *  the built app in the same state (stubbed with the sketch's sample data, fixtures/serve-screens.ts) at the same width
 *  and theme, both full page: the viewport grows to the content's full height before the shot, dialogs included (the
 *  same growth on both sides). Writes `<OUT>/<pair>.{sketch,built}.png`; OUT defaults to `test-results/serve-pairs`
 *  (pairs are review evidence, not committed). `ONLY=<regex>` re-shoots a subset. */
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { test, type Page } from '@playwright/test';
import { SCREENS, baseFor, pathOf, storageFor } from './fixtures/screens.ts';

const REPO = resolve(import.meta.dirname, '../../..');
const SKETCH = `file://${REPO}/sketches/console/variant-a.html`;
const OUT = process.env['PAIRS_OUT'] ?? resolve(import.meta.dirname, '../test-results/serve-pairs');

type Pair = [name: string, screen: string, state: string, hash: string, role: 'admin' | 'member', theme: 'light' | 'dark', width: number];
const KEYS = '#/admin/projects/support-bot';
const P = (name: string, screen: string, state: string, hash: string, o: { role?: 'admin' | 'member'; theme?: 'light' | 'dark'; width?: number } = {}): Pair =>
  [`${name}-${o.width ?? 1280}-${o.theme ?? 'light'}`, screen, state, hash, o.role ?? 'admin', o.theme ?? 'light', o.width ?? 1280];
// the pick's sheets: keys, keys-member, keys-375, keys-dark, dlg-sv-edit(-empty, -err, -err-375, -err-dark, -race,
// -race-375, -busy), runs, runs-filtered, run, run-nocaller, usage
const PAIRS: Pair[] = [
  P('keys', 'sv-keys', 'normal', KEYS), P('keys', 'sv-keys', 'normal', KEYS, { width: 375 }), P('keys', 'sv-keys', 'normal', KEYS, { theme: 'dark' }),
  P('keys-member', 'sv-keys-member', 'normal', KEYS, { role: 'member' }),
  P('dlg-sv-edit', 'sv-edit', 'sv-edit', KEYS), P('dlg-sv-edit-empty', 'sv-edit-empty', 'sv-edit-empty', KEYS),
  P('dlg-sv-edit-err', 'sv-edit-err', 'sv-edit-err', KEYS), P('dlg-sv-edit-err', 'sv-edit-err', 'sv-edit-err', KEYS, { width: 375 }), P('dlg-sv-edit-err', 'sv-edit-err', 'sv-edit-err', KEYS, { theme: 'dark' }),
  P('dlg-sv-edit-race', 'sv-edit-race', 'sv-edit-race', KEYS), P('dlg-sv-edit-race', 'sv-edit-race', 'sv-edit-race', KEYS, { width: 375 }),
  P('dlg-sv-edit-busy', 'sv-edit-busy', 'sv-edit-busy', KEYS),
  P('runs', 'sv-runs', 'normal', '#/p/support-bot/runs'), P('runs-filtered', 'sv-runs-filtered', 'normal', '#/p/support-bot/runs?caller=c7e2a90d14b6f358'),
  P('run', 'sv-run', 'normal', '#/p/support-bot/runs/FEATURED'), P('run-nocaller', 'sv-run-nocaller', 'normal', '#/p/support-bot/runs/NOCALLER'),
  P('usage', 'sv-usage', 'normal', '#/p/support-bot/usage'),
];

/** grow the viewport to the full content height (the document, the tallest vertical scroller or an open dialog), then
 *  shoot the full page */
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

test.describe('serve vision pairs (VISION=1)', () => {
  test.skip(!process.env['VISION'], 'vision pairs only on request');
  mkdirSync(OUT, { recursive: true });
  const only = process.env['ONLY'] ? new RegExp(process.env['ONLY']) : null;
  for (const [name, id, state, hash, role, theme, width] of PAIRS) {
    if (only && !only.test(name)) continue;
    test(`pair sv-${name}`, async ({ browser }) => {
      // one page at a time: the sketch's context closes before the built one opens
      const sk = await browser.newContext({ viewport: { width, height: 800 }, colorScheme: theme });
      const sp = await sk.newPage();
      const q = new URLSearchParams({ n: '1', theme, v10: 'a', ...(state !== 'normal' ? { state } : {}), ...(role !== 'admin' ? { role } : {}) });
      let h = hash;
      if (/FEATURED|NOCALLER/.test(hash)) { // run ids come from the sketch's own sample data
        await sp.goto(`${SKETCH}?${q}#/p/support-bot/runs`);
        await sp.waitForTimeout(300);
        const ids = await sp.evaluate(() => {
          const w = window as unknown as { SK: { runs: { run_id: string; featured?: boolean; status: string; otlp?: boolean }[] }; SKB: { _svCallerOf: (r: unknown) => unknown } };
          return { f: w.SK.runs.find((r) => r.featured)?.run_id ?? '', n: w.SK.runs.find((r) => r.status === 'ok' && !r.otlp && !r.featured && !w.SKB._svCallerOf(r))?.run_id ?? '' };
        });
        h = hash.replace('FEATURED', ids.f).replace('NOCALLER', ids.n);
      }
      await sp.goto(`${SKETCH}?${q}${h}`);
      await sp.waitForTimeout(600);
      await fullShot(sp, `${OUT}/${name}.sketch.png`);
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
      await fullShot(page, `${OUT}/${name}.built.png`);
      await ctx.close();
    });
  }
});
