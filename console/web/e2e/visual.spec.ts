/** G6 captures (plan §10.8): the built screens at the sketch's shot sizes, named like `sketches/console/shots/a-*.png`,
 *  written to test-results/g6/ for the vision review against the sketch (claims confirmed by DOM rects, see
 *  `rects.json`). G5 `toHaveScreenshot` baselines are N/A on this first run (docs/design-system/debt.md). */
import { mkdirSync, writeFileSync } from 'node:fs';
import { SCREENS, baseFor, storageFor } from './fixtures/screens.ts';
import { expect, test } from './fixtures/test.ts';

const SHOTS: [string, string, number, 'light' | 'dark'][] = [
  ['setup', 'setup', 1280, 'light'], ['setup', 'setup', 1280, 'dark'],
  ['login', 'login', 1280, 'light'], ['login', 'login', 1280, 'dark'], ['login', 'login', 375, 'light'],
  ['project', 'project', 1280, 'light'], ['project', 'project', 1280, 'dark'], ['project', 'project', 375, 'light'],
  ['project-key-created', 'project-key-created', 1280, 'light'],
  ['users', 'users', 1280, 'light'], ['users', 'users', 1280, 'dark'], ['users-member', 'users-member', 1280, 'light'],
  ['audit', 'audit', 1280, 'light'], ['audit', 'audit', 1280, 'dark'],
  ['projects', 'projects', 1280, 'light'], ['projects-off', 'projects-off', 1280, 'light'],
];

const rects: Record<string, unknown> = {};
test.afterAll(() => { mkdirSync('test-results/g6', { recursive: true }); writeFileSync('test-results/g6/rects.json', JSON.stringify(rects, null, 1)); });

for (const [name, screenId, width, theme] of SHOTS) {
  test(`G6 a-${name}-${width}-${theme}`, async ({ browser }) => {
    const s = SCREENS.find((x) => x.id === screenId)!;
    const storage = storageFor(s.role);
    const ctx = await browser.newContext({ baseURL: baseFor(s.role), viewport: { width, height: width === 375 ? 812 : 800 }, colorScheme: theme, ...(storage ? { storageState: storage } : {}) });
    const page = await ctx.newPage();
    // the sketch's state: support-bot is the remembered project (sketch variant-a.js:15, data.js:31)
    await page.addInitScript(() => { localStorage.setItem('steward-last-project', 'support-bot'); });
    await s.before?.(page);
    await page.goto(s.path);
    await s.after?.(page);
    await page.locator('h1, [data-dialog]').first().waitFor();
    await page.waitForTimeout(400);
    await expect(page.locator('.skel')).toHaveCount(0);
    mkdirSync('test-results/g6', { recursive: true });
    await page.screenshot({ path: `test-results/g6/a-${name}-${width}-${theme}.png` });
    rects[`a-${name}-${width}-${theme}`] = await page.evaluate(() => {
      const r = (sel: string): { x: number; y: number; w: number; h: number } | null => { const e = document.querySelector(sel); if (!e) return null; const b = e.getBoundingClientRect(); return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height) }; };
      const cs = (sel: string, p: string): string | null => { const e = document.querySelector(sel); return e ? getComputedStyle(e).getPropertyValue(p) : null; };
      return {
        sidebar: r('aside[data-shell-sidebar]'), topbar: r('[data-topbar]'), h1: r('h1'), h1Font: cs('h1', 'font-size'), h1Weight: cs('h1', 'font-weight'),
        firstRow: r('tbody tr'), rowHeight: r('tbody tr')?.h ?? null, card: r('.auth-card'), dialog: r('[data-dialog]'), bodyBg: cs('body', 'background-color'), sideBg: cs('.a-side', 'background-color'),
        active: (() => { const el = document.activeElement as HTMLElement | null; return el ? `${el.tagName.toLowerCase()} ${el.getAttribute('aria-label') ?? (el.textContent ?? '').trim().slice(0, 20)} focus-visible=${el.matches(':focus-visible')}` : null; })(), topbarText: document.querySelector('[data-topbar]')?.textContent?.trim() ?? null, bodyFont: cs('body', 'font-family'), bodySize: cs('body', 'font-size'), navCurrent: r('[aria-current="page"]'), navCurrentBg: cs('[aria-current="page"]', 'background-color'),
      };
    });
    await ctx.close();
  });
}
