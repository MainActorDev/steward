/** Budget deny box vision pairs (not a gate: runs only with VISION=1). For each pair, the B1 sketch (variant-a.html with
 *  `v5=b1&state=b-stopped`, the trace of the featured run with its last model call open) and the built app in the same
 *  state (the `bu-trace-stopped` screen: the stopped run, its last model call denied with SDK 0.16.0's note at the
 *  sketch's numbers), same width and theme, both full height; plus the box's measured numbers on both sides. Writes
 *  research/20261225-budget-deny-box/vision/bb-<pair>.{sketch,built}.png and bb-measure.json. */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test, type Page } from '@playwright/test';
import { SCREENS, baseFor, pathOf, storageFor } from './fixtures/screens.ts';

const REPO = resolve(import.meta.dirname, '../../..');
const SKETCH = `file://${REPO}/sketches/console/variant-a.html`;
const OUT = `${REPO}/research/20261225-budget-deny-box/vision`;

type Pair = [name: string, width: number, theme: 'light' | 'dark'];
const PAIRS: Pair[] = [[1600, 'light'], [1280, 'light'], [1280, 'dark'], [760, 'light'], [375, 'light'], [375, 'dark']].map(([w, t]) => [`trace-b-stopped-${w}-${t}`, w as number, t as 'light' | 'dark']);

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

/** the box's numbers: size, padding, margins, colours, fonts, icon, and where it sits in the details body */
const measure = (sel: string) => (page: Page) => page.evaluate((q) => {
  const b = document.querySelector(q);
  if (!b) return null;
  const r = b.getBoundingClientRect(); const cs = getComputedStyle(b);
  const p = b.querySelector('p')!; const st = b.querySelector('strong')!; const svg = b.querySelector('svg')!; const mono = st.querySelector('.mono')!;
  const f = (e: Element) => { const c = getComputedStyle(e); return `${c.fontFamily.split(',')[0]} ${c.fontSize}/${c.lineHeight} ${c.fontWeight} ${c.color}`; };
  const body = b.closest('.detail-body')!; const br = body.getBoundingClientRect();
  return {
    w: Math.round(r.width), h: Math.round(r.height), insetLeft: Math.round(r.left - br.left), insetTop: Math.round(r.top - br.top), first: body.firstElementChild === b,
    padding: cs.padding, marginBottom: cs.marginBottom, gap: cs.gap, border: `${cs.borderTopWidth} ${cs.borderTopStyle} ${cs.borderTopColor}`, radius: cs.borderRadius, bg: cs.backgroundColor,
    strong: f(st), mono: f(mono), p: f(p), pMarginTop: getComputedStyle(p).marginTop, icon: `${svg.getAttribute('width')}×${svg.getAttribute('height')} ${getComputedStyle(svg).color} mt ${getComputedStyle(svg).marginTop}`,
    role: b.getAttribute('role'), title: st.textContent!.replace(/\s+/g, ' ').trim(), line: p.textContent!.replace(/\s+/g, ' ').trim(),
    callouts: body.querySelectorAll('.callout').length, overflowX: p.scrollWidth > p.clientWidth || document.documentElement.scrollWidth > window.innerWidth,
  };
}, sel);

test.describe('budget deny box vision pairs (VISION=1)', () => {
  test.skip(!process.env['VISION'], 'vision pairs only on request');
  mkdirSync(OUT, { recursive: true });
  const all: Record<string, unknown> = {};
  test.afterAll(() => { writeFileSync(`${OUT}/bb-measure.json`, JSON.stringify(all, null, 1)); });
  for (const [name, width, theme] of PAIRS) {
    test(`pair bb-${name}`, async ({ browser }) => {
      const sk = await browser.newContext({ viewport: { width, height: 800 }, colorScheme: theme });
      const sp = await sk.newPage();
      const q = new URLSearchParams({ n: '1', theme, v5: 'b1', state: 'b-stopped' });
      await sp.goto(`${SKETCH}?${q}`);
      // the sketch's featured run and its last model call (by start), from its own sample data
      const [run, span] = await sp.evaluate(() => {
        const SK = (window as unknown as { SK: { FEATURED: string; spans: { span_id: string; kind: string; run_id: string; started_at: string }[] } }).SK;
        const m = SK.spans.filter((s) => s.kind === 'model' && s.run_id === SK.FEATURED).sort((a, b) => a.started_at.localeCompare(b.started_at));
        return [SK.FEATURED, m[m.length - 1]!.span_id];
      });
      await sp.goto(`${SKETCH}?${q}#/p/support-bot/runs/${run}?span=${span}`);
      await sp.waitForTimeout(500);
      const sm = await measure('.bu-deny')(sp);
      await fullShot(sp, `${OUT}/bb-${name}.sketch.png`);
      await sk.close();

      const s = SCREENS.find((x) => x.id === 'bu-trace-stopped')!;
      const storage = storageFor(s.role);
      const ctx = await browser.newContext({ baseURL: baseFor(s.role), viewport: { width, height: 800 }, colorScheme: theme, ...(storage ? { storageState: storage } : {}) });
      const page = await ctx.newPage();
      await page.addInitScript(() => { localStorage.setItem('steward-last-project', 'support-bot'); });
      await s.before?.(page);
      await page.goto(pathOf(s));
      await s.after?.(page);
      await page.waitForTimeout(300);
      const bm = await measure('[data-callout="budget-deny"]')(page);
      await fullShot(page, `${OUT}/bb-${name}.built.png`);
      await ctx.close();
      all[name] = { sketch: sm, built: bm };
    });
  }
});
