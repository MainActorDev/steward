/** The shared e2e fixture: every test fails on a CSP violation (the browser's `securitypolicyviolation` events, read
 *  from an init script that the CSP cannot block, and the console's CSP lines) and on an uncaught page error.
 *  Helpers: sign-in states, the axe run with the probe's tags, the overflow and contrast sweeps. */
import { readFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { test as base, expect, type Page } from '@playwright/test';
import { ADMIN_STATE, MEMBER_STATE, SEED_FILE, type Seed } from './env.ts';

export { expect };
export const seed = (): Seed => JSON.parse(readFileSync(SEED_FILE, 'utf8')) as Seed;
export const AS_ADMIN = { storageState: ADMIN_STATE };
export const AS_MEMBER = { storageState: MEMBER_STATE };

declare global { interface Window { __csp: string[] } }

export const test = base.extend<{ cspGuard: void }>({
  cspGuard: [async ({ page }, use) => {
    const problems: string[] = [];
    await page.addInitScript(() => {
      window.__csp = [];
      document.addEventListener('securitypolicyviolation', (e) => { window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`); });
    });
    // CSP reports, and every console error except the browser's own line for an HTTP error answer (a 401, a stubbed
    // 500): Vue logs a failed render there without throwing (the switcher's empty list was one)
    page.on('console', (m) => {
      const t = m.text();
      if (/Content.Security.Policy/i.test(t)) problems.push(`console: ${t}`);
      else if (m.type() === 'error' && !/^Failed to load resource: the server responded with a status of \d{3}/.test(t)) problems.push(`console.error: ${t}`);
    });
    page.on('pageerror', (e) => { problems.push(`pageerror: ${e.message}`); });
    await use();
    if (!page.isClosed()) {
      const v = await page.evaluate(() => window.__csp ?? []).catch(() => [] as string[]);
      problems.push(...v.map((x) => `violation: ${x}`));
    }
    expect(problems, 'CSP violations, page errors and console errors').toEqual([]);
  }, { auto: true }],
});

export const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

/** axe 4.14.1 with the probe's tags: no serious or critical violation */
export async function axe(page: Page, label: string): Promise<void> {
  const r = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
  const bad = r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  expect(bad.map((v) => `${v.id} (${v.impact}): ${v.nodes.slice(0, 4).map((n) => n.target.join(' ')).join(' | ')}`), `axe ${label}`).toEqual([]);
}

/** no horizontal page overflow (the sketch drill's rule; tables scroll inside their own wrapper) */
export async function noOverflow(page: Page, label: string): Promise<void> {
  const o = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, w: window.innerWidth }));
  expect(o.sw, `horizontal overflow ${label}`).toBeLessThanOrEqual(o.w);
}

export interface Pair { ratio: number; text: string; fg: string; bg: string; large: boolean }

/** computed contrast of every rendered text node against its effective background; returns the pairs, worst first */
export async function contrastPairs(page: Page): Promise<Pair[]> {
  return page.evaluate(() => {
    const probe = document.createElement('canvas').getContext('2d')!;
    const rgba = (c: string): [number, number, number, number] => {
      // the canvas normalises any CSS colour (oklch, color-mix results, named) to #rrggbb or rgba()
      probe.fillStyle = '#000'; probe.fillStyle = c;
      const s = String(probe.fillStyle);
      if (s.startsWith('#')) return [parseInt(s.slice(1, 3), 16), parseInt(s.slice(3, 5), 16), parseInt(s.slice(5, 7), 16), 1];
      const m = /rgba?\(([^)]+)\)/.exec(s);
      if (!m) return [0, 0, 0, 1];
      const p = m[1]!.split(',').map((x) => parseFloat(x));
      return [p[0]!, p[1]!, p[2]!, p[3] ?? 1];
    };
    const over = (top: number[], bottom: number[]): [number, number, number, number] => {
      const a = top[3]!;
      return [top[0]! * a + bottom[0]! * (1 - a), top[1]! * a + bottom[1]! * (1 - a), top[2]! * a + bottom[2]! * (1 - a), 1];
    };
    const lum = (c: number[]): number => {
      const f = (v: number): number => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
      return 0.2126 * f(c[0]!) + 0.7152 * f(c[1]!) + 0.0722 * f(c[2]!);
    };
    const bgOf = (el: Element | null): [number, number, number, number] => {
      const stack: [number, number, number, number][] = [];
      for (let e = el; e; e = e.parentElement) {
        const c = rgba(getComputedStyle(e).backgroundColor);
        if (c[3] > 0) { stack.push(c); if (c[3] >= 1) break; }
      }
      let out: [number, number, number, number] = [255, 255, 255, 1];
      if (stack.length && stack[stack.length - 1]![3] >= 1) out = stack.pop()!;
      while (stack.length) out = over(stack.pop()!, out);
      return out;
    };
    const pairs: { ratio: number; text: string; fg: string; bg: string; large: boolean }[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const seen = new Set<Element>();
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const el = n.parentElement;
      if (!el || seen.has(el) || !n.textContent?.trim()) continue;
      seen.add(el);
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2 || cs.visibility === 'hidden' || cs.opacity === '0') continue;
      if (el.closest('[disabled],[aria-disabled="true"],.sr,[aria-hidden="true"]')) continue;
      const bg = bgOf(el);
      const fg = over(rgba(cs.color), bg);
      const l1 = lum(fg); const l2 = lum(bg);
      const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
      const size = parseFloat(cs.fontSize); const bold = Number(cs.fontWeight) >= 700;
      pairs.push({ ratio: Math.round(ratio * 100) / 100, text: n.textContent.trim().slice(0, 40), fg: `rgb(${fg.slice(0, 3).map(Math.round).join(',')})`, bg: `rgb(${bg.slice(0, 3).map(Math.round).join(',')})`, large: size >= 24 || (bold && size >= 18.66) });
    }
    return pairs.sort((a, b) => a.ratio - b.ratio);
  });
}

/** wait until the page settled: no skeleton, no busy region (the live stream keeps the network open, so never networkidle) */
export async function settled(page: Page): Promise<void> {
  await page.waitForFunction(() => !document.querySelector('.skel, [aria-busy="true"]'), undefined, { timeout: 10_000 });
}

/** WCAG 1.4.11: the boundary of every enabled form control (text field, native select, textarea; a search field's
 *  boundary is its `.search` label) against the surface around it AND the control's own fill, all four sides; the
 *  lowest ratio counts. A control with no visible boundary reads as ratio 1 (fails), so a control cannot drop out of
 *  the check by losing its border. Gated at ≥ 3:1 (`border-control`, owner decision 2026-12-18). */
export async function controlBorders(page: Page): Promise<{ ratio: number; what: string }[]> {
  return page.evaluate(() => {
    const probe = document.createElement('canvas').getContext('2d')!;
    const rgb = (c: string): number[] => { probe.fillStyle = '#000'; probe.fillStyle = c; const s = String(probe.fillStyle); if (s.startsWith('#')) return [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16)).concat(1); const m = /rgba?\(([^)]+)\)/.exec(s)!; const v = m[1]!.split(',').map(parseFloat); return [v[0]!, v[1]!, v[2]!, v[3] ?? 1]; };
    const lum = (c: number[]): number => { const f = (v: number): number => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c[0]!) + 0.7152 * f(c[1]!) + 0.0722 * f(c[2]!); };
    const ratio = (a: number[], b: number[]): number => { const l1 = lum(a); const l2 = lum(b); return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05); };
    const bgOf = (el: Element | null): number[] => { for (let e = el; e; e = e.parentElement) { const c = rgb(getComputedStyle(e).backgroundColor); if (c[3]! >= 1) return c; } return [255, 255, 255, 1]; };
    const out: { ratio: number; what: string }[] = [];
    for (const el of document.querySelectorAll<HTMLElement>('input:not([type=radio]):not([type=checkbox]):not([type=hidden]):not([disabled]):not([readonly]), select:not([disabled]), textarea:not([disabled]):not([readonly])')) {
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2 || el.closest('.sr, [aria-hidden="true"]')) continue;
      const box = el.closest('.search') ?? el;
      const bcs = getComputedStyle(box);
      const outer = bgOf(box.parentElement);
      const own = rgb(bcs.backgroundColor);
      const inner = own[3]! >= 1 ? own : outer;
      let worst = Infinity; let border = '';
      for (const side of ['Top', 'Right', 'Bottom', 'Left'] as const) {
        const w = parseFloat(bcs.getPropertyValue(`border-${side.toLowerCase()}-width`));
        const style = bcs.getPropertyValue(`border-${side.toLowerCase()}-style`);
        const c = rgb(bcs.getPropertyValue(`border-${side.toLowerCase()}-color`));
        // no boundary on this side, or a translucent one: count it as no contrast
        const rr = !w || style === 'none' || style === 'hidden' || c[3]! < 1 ? 1 : Math.min(ratio(c, outer), ratio(c, inner));
        if (rr < worst) { worst = rr; border = `${side.toLowerCase()} ${w}px ${style} ${bcs.getPropertyValue(`border-${side.toLowerCase()}-color`)}`; }
      }
      // floored, never rounded up: 2.996 must not read as 3
      out.push({ ratio: Math.floor(worst * 100) / 100, what: `${el.tagName.toLowerCase()}#${el.id || el.getAttribute('aria-label') || ''} ${border} on rgb(${outer.slice(0, 3).join(',')}) fill rgb(${inner.slice(0, 3).join(',')})` });
    }
    return out;
  });
}
