/** Stage 7.3 vision pairs (not a gate: runs only with VISION=1). For each pair, the A1 sketch (variant-a.html with
 *  `v7=a1&x7=lastrun,copyjson`, the owner's pick and its two accepted extras) and the built app in the same state
 *  (stubbed with the sketch's sample data, fixtures/agents-screens.ts) at the same width and theme, both full height.
 *  Writes research/20261223-console-phase7-premises/build-7.3/vision/a7-a1-<pair>.{sketch,built}.png. `ONLY=<regex>`
 *  re-shoots a subset after a fix. */
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { test, type Page } from '@playwright/test';
import { SCREENS, baseFor, pathOf, storageFor } from './fixtures/screens.ts';

const REPO = resolve(import.meta.dirname, '../../..');
const SKETCH = `file://${REPO}/sketches/console/variant-a.html`;
const OUT = `${REPO}/research/20261223-console-phase7-premises/build-7.3/vision`;

type Pair = [name: string, screen: string, state: string, hash: string, role: 'admin' | 'member', theme: 'light' | 'dark', width: number];
const AG = '#/p/support-bot/agents';
const SB = `${AG}/support-bot`;
const P = (name: string, screen: string, state: string, hash: string, o: { role?: 'admin' | 'member'; theme?: 'light' | 'dark'; width?: number } = {}): Pair =>
  [`${name}-${o.width ?? 1280}-${o.theme ?? 'light'}`, screen, state, hash, o.role ?? 'admin', o.theme ?? 'light', o.width ?? 1280];
const PAIRS: Pair[] = [
  P('list', 'ag-list', 'normal', AG), P('list', 'ag-list', 'normal', AG, { theme: 'dark' }), P('list', 'ag-list', 'normal', AG, { width: 375 }),
  P('list-member', 'ag-list-member', 'normal', AG, { role: 'member' }),
  P('list-empty', 'ag-list-empty', 'empty', AG), P('list-empty-member', 'ag-list-empty-member', 'empty', AG, { role: 'member' }),
  P('list-loading', 'ag-list-loading', 'loading', AG), P('list-error', 'ag-list-error', 'error', AG),
  P('agent', 'ag-agent', 'normal', SB), P('agent', 'ag-agent', 'normal', SB, { theme: 'dark' }), P('agent', 'ag-agent', 'normal', SB, { width: 375 }),
  P('agent-member', 'ag-agent-member', 'normal', SB, { role: 'member' }),
  P('agent-triage', 'ag-agent-triage', 'normal', `${AG}/triage`),
  P('agent-aliases', 'ag-agent-aliases', 'normal', `${SB}?tab=aliases`), P('agent-aliases', 'ag-agent-aliases', 'normal', `${SB}?tab=aliases`, { width: 375 }),
  P('agent-aliases-member', 'ag-agent-aliases-member', 'normal', `${SB}?tab=aliases`, { role: 'member' }),
  P('agent-history', 'ag-agent-history', 'normal', `${SB}?tab=history&alias=prod`),
  P('agent-no-aliases', 'ag-agent-no-aliases', 'ag-no-aliases', `${AG}/order-status?tab=aliases`),
  P('agent-hist-empty', 'ag-agent-hist-empty', 'ag-hist-empty', `${AG}/order-status?tab=history`),
  P('agent-created', 'ag-agent-created', 'ag-created', SB),
  P('agent-loading', 'ag-agent-loading', 'loading', SB), P('agent-error', 'ag-agent-error', 'error', SB),
  P('agent-ghost', 'ag-agent-ghost', 'normal', `${AG}/ghost`),
  P('version', 'ag-version', 'normal', `${SB}/versions/7`), P('version', 'ag-version', 'normal', `${SB}/versions/7`, { theme: 'dark' }), P('version', 'ag-version', 'normal', `${SB}/versions/7`, { width: 375 }),
  P('version-member', 'ag-version-member', 'normal', `${SB}/versions/7`, { role: 'member' }),
  P('version-99', 'ag-version-99', 'normal', `${SB}/versions/99`),
  P('diff', 'ag-diff', 'normal', `${SB}/versions/7?compare=6`), P('diff', 'ag-diff', 'normal', `${SB}/versions/7?compare=6`, { theme: 'dark' }), P('diff', 'ag-diff', 'normal', `${SB}/versions/7?compare=6`, { width: 375 }),
  P('diff-same', 'ag-diff-same', 'normal', `${SB}/versions/5?compare=3`), P('diff-big', 'ag-diff-big', 'normal', `${SB}/versions/2?compare=1`),
  P('create', 'ag-create', 'ag-create', SB), P('create', 'ag-create', 'ag-create', SB, { width: 375 }), P('create-first', 'ag-create-first', 'ag-create-first', AG),
  P('create-invalid', 'ag-create-invalid', 'ag-create-invalid', SB), P('create-secret', 'ag-create-secret', 'ag-create-secret', SB),
  P('create-unchanged', 'ag-create-unchanged', 'ag-create-unchanged', SB), P('create-limit', 'ag-create-limit', 'ag-create-limit', SB), P('create-big', 'ag-create-big', 'ag-create-big', SB),
  P('move', 'ag-move', 'ag-move', `${SB}?tab=aliases`), P('move', 'ag-move', 'ag-move', `${SB}?tab=aliases`, { theme: 'dark' }), P('move', 'ag-move', 'ag-move', `${SB}?tab=aliases`, { width: 375 }),
  P('move-race', 'ag-move-race', 'ag-move-race', `${SB}?tab=aliases`),
  P('alias-new', 'ag-alias-new', 'ag-alias-new', `${SB}?tab=aliases`), P('alias-limit', 'ag-alias-limit', 'ag-alias-limit', `${SB}?tab=aliases`),
  P('runs-ver', 'ag-runs-ver', 'normal', '#/p/support-bot/runs?agent=refund-agent&ver=3'),
  P('trace-version', 'ag-trace-version', 'normal', '#/p/support-bot/runs/FEATURED'),
  P('peek-version', 'ag-peek-version', 'normal', '#/p/support-bot/runs?run=FEATURED'),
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

test.describe('agents vision pairs (VISION=1)', () => {
  test.skip(!process.env['VISION'], 'vision pairs only on request');
  mkdirSync(OUT, { recursive: true });
  const only = process.env['ONLY'] ? new RegExp(process.env['ONLY']) : null;
  for (const [name, id, state, hash, role, theme, width] of PAIRS) {
    if (only && !only.test(name)) continue;
    test(`pair a7-a1-${name}`, async ({ browser }) => {
      const dialog = /^ag-(create|move|alias)/.test(state);
      const sk = await browser.newContext({ viewport: { width, height: 800 }, colorScheme: theme });
      const sp = await sk.newPage();
      const q = new URLSearchParams({ n: '1', theme, v7: 'a1', x7: 'lastrun,copyjson', ...(state !== 'normal' ? { state } : {}), ...(role !== 'admin' ? { role } : {}) });
      let h = hash;
      if (hash.includes('FEATURED')) { // the sketch's featured run id comes from its own sample data
        await sp.goto(`${SKETCH}?${q}`);
        h = hash.replace('FEATURED', await sp.evaluate(() => (window as unknown as { SK: { FEATURED: string } }).SK.FEATURED));
      }
      await sp.goto(`${SKETCH}?${q}${h}`);
      await sp.waitForTimeout(600);
      await fullShot(sp, `${OUT}/a7-a1-${name}.sketch.png`, dialog);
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
      await fullShot(page, `${OUT}/a7-a1-${name}.built.png`, dialog);
      await ctx.close();
    });
  }
});
