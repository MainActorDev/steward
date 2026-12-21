// Phase 5 (stage 5.0) drill for the budgets screens of variant A, sub-variants B1 (Budgets page) and B2 (project section).
//   PW_CORE=<playwright-core/index.mjs> CHROME_PATH=<chrome> node tools/drill-budgets.mjs <sketches/console> [--shots]
// Per variant × width (1280, 760, 375) × theme: every budgets state × admin/member is swept for page errors, horizontal
// overflow and clipped boxes (as drill-content.mjs); the meter's position (document y of .bu-meter, and whether it is
// inside the first 800 px viewport without scrolling) is measured. Writes drill-budgets-results.json and, with --shots,
// shots/a5-<variant>-<state>-<width>-<theme>.png.
const { chromium } = await import(process.env.PW_CORE || 'playwright-core');
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const DIR = process.argv[2]; const SHOTS = process.argv.includes('--shots');
const VIEW = { 1600: 1000, 1280: 800, 760: 800, 375: 812 };
// axe-core (optional): AXE=<path to axe.min.js>; run at 1280 on the AXE_STATES legs, the sketch strip excluded
const AXE = process.env.AXE ? (await import('node:fs')).readFileSync(process.env.AXE, 'utf8') : null;
const AXE_STATES = new Set(['normal', 'b-hard', 'b-none', 'b-key-missing', 'b-410', 'b-edit-error', 'b-reveal', 'b-soft-banner', 'b-hard-banner', 'b-stopped', 'b-system-fail']);
// WCAG 2.2 1.4.11 non-text contrast of the meter: fill vs track, each tick vs track and vs the fill under it
const meterContrast = () => {
  const rgb = (c) => { const m = c.match(/rgba?\(([^)]+)\)/); if (!m) return null; const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return { r: p[0], g: p[1], b: p[2] }; };
  const lum = ({ r, g, b }) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const ratio = (x, y) => { const [a, b] = [lum(x), lum(y)].sort((p, q) => q - p); return Math.round(((a + 0.05) / (b + 0.05)) * 100) / 100; };
  const bar = document.querySelector('.bu-bar'); if (!bar) return null;
  const track = rgb(getComputedStyle(bar).backgroundColor); const fillEl = bar.querySelector('.bu-fill'); const fill = rgb(getComputedStyle(fillEl).backgroundColor);
  const fr = fillEl.getBoundingClientRect(); const out = { fillVsTrack: ratio(fill, track) };
  for (const t of bar.querySelectorAll('.bu-tick')) { const c = rgb(getComputedStyle(t).backgroundColor); const x = t.getBoundingClientRect().left + 1; const k = t.classList.contains('bu-tick-hard') ? 'hard' : 'soft'; out[`${k}TickVsTrack`] = ratio(c, track); if (x < fr.right && x > fr.left) { out[`${k}TickVsFill`] = ratio(c, fill); const halo = rgb(getComputedStyle(t).boxShadow); if (halo) out[`${k}HaloVsFill`] = ratio(halo, fill); } }
  return out;
};
const file = 'file://' + join(DIR, 'variant-a.html');
const STATES = ['normal', 'b-under', 'b-none', 'b-hard', 'b-reset', 'b-edit-error', 'b-saved', 'b-no-webhook', 'b-key-missing', 'b-410', 'b-retrying', 'b-log-empty', 'b-url-refused', 'b-reveal', 'b-rotate', 'loading', 'error'];
const page0 = (v) => (v === 'b1' ? '#/p/support-bot/budgets' : '#/admin/projects/support-bot?section=budget');
const OTHER = [['runs', '#/p/support-bot/runs', ['b-soft-banner', 'b-hard-banner']], ['peek', null, ['b-stopped']], ['trace', null, ['b-stopped']], ['system', '#/admin/system', ['b-key-missing', 'b-key-unknown', 'b-jobs-off', 'b-system-fail', 'b-410']]];
const SHOT = new Set(['normal', 'b-hard', 'b-none', 'b-key-missing', 'b-410', 'b-reveal', 'b-edit-error']);
const sweep = () => {
  const vw = document.documentElement.clientWidth; const out = [];
  const scrolls = (el) => { for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) { const s = getComputedStyle(p); if (['auto', 'scroll', 'hidden', 'clip'].includes(s.overflowX)) return true; } return false; };
  for (const el of document.querySelectorAll('body *')) {
    const s = getComputedStyle(el); if (s.visibility === 'hidden' || s.display === 'none' || s.position === 'fixed') continue;
    const r = el.getBoundingClientRect(); if (!r.width || !r.height) continue;
    if ((r.right > vw + 1 || r.left < -1) && !scrolls(el) && !el.closest('.sr-only')) out.push(`${el.tagName.toLowerCase()}.${[...el.classList].join('.')} [${Math.round(r.left)},${Math.round(r.right)}]`);
  }
  const intr = [...document.querySelectorAll('.bu-meter-h, .bu-axis, .bu-lims, .bu-wh, .bu-wh-act, .bu-form-grid, .bu-secret, .bu-banner, .dlg-body, .dlg-foot, .bu-sys, .callout')].filter((el) => el.getClientRects().length && el.scrollWidth > el.clientWidth + 1).map((el) => `${[...el.classList].join('.')} ${el.scrollWidth}>${el.clientWidth}`);
  return { docOverflow: document.documentElement.scrollWidth - vw, items: out.slice(0, 5), count: out.length, intrusion: intr.slice(0, 5) };
};
const where = () => { const m = document.querySelector('.bu-meter'); const s = document.querySelector('.a-content') || document.scrollingElement; const r = m ? m.getBoundingClientRect() : null; return { meterDocY: r ? Math.round(r.top + (s.scrollTop || 0) + window.scrollY) : null, pageHeight: Math.max(document.documentElement.scrollHeight, s.scrollHeight || 0) }; };
const browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}) });
if (SHOTS) mkdirSync(join(DIR, 'shots'), { recursive: true });
const R = { checks: 0, failures: [], position: {}, meter: {}, axeRuns: 0, axe: [], shots: [] }; let n = 0;
for (const v of ['b1', 'b2']) for (const [w, h] of Object.entries(VIEW)) for (const theme of ['light', 'dark']) {
  const ctx = await browser.newContext({ viewport: { width: Number(w), height: h } }); const page = await ctx.newPage();
  const errs = []; page.on('pageerror', (x) => errs.push(String(x)));
  const legs = [...STATES.flatMap((s) => [['admin', s, page0(v), 'budget'], ...(s === 'normal' ? [['member', s, page0(v), 'budget']] : [])]), ...OTHER.flatMap(([nm, hash, ss]) => ss.map((s) => ['admin', s, hash || (nm === 'peek' ? '#/p/support-bot/runs?run=FEAT' : '#/p/support-bot/runs/FEAT'), nm]))];
  for (const [role, state, hash0, nm] of legs) {
    await page.goto(file + '#/p/support-bot/runs'); const F = await page.evaluate(() => window.SK.FEATURED);
    const q = new URLSearchParams({ n: ++n, theme, v5: v, ...(state !== 'normal' ? { state } : {}), ...(role !== 'admin' ? { role } : {}) });
    await page.goto(`${file}?${q}${hash0.replace('FEAT', F)}`); await page.waitForTimeout(state.startsWith('b-r') || state === 'b-url-refused' ? 300 : 150);
    const r = await page.evaluate(sweep); R.checks++;
    if (r.docOverflow > 0 || r.count || r.intrusion.length) R.failures.push({ v, w, theme, nm, role, state, ...r });
    if (w === '1280' && role === 'admin') {
      const mc = await page.evaluate(meterContrast); if (mc) for (const [k, x] of Object.entries(mc)) { const key = `${theme}|${k}`; R.meter[key] = Math.min(R.meter[key] ?? 99, x); }
      if (AXE && AXE_STATES.has(state)) {
        if (!(await page.evaluate(() => !!window.axe))) await page.addScriptTag({ content: AXE });
        const a = await page.evaluate(async () => { const r = await window.axe.run({ exclude: [['.sk-strip']] }, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] } }); return r.violations.map((x) => ({ id: x.id, impact: x.impact, n: x.nodes.length, t: x.nodes[0]?.target.join(' ') })); });
        R.axeRuns++; for (const x of a) R.axe.push({ v, theme, nm, state, ...x });
      }
    }
    if (nm === 'budget' && state === 'normal' && role === 'admin') {
      // position from a fresh load without the section scroll: how far down is the meter?
      await page.goto(`${file}?${q}${v === 'b1' ? page0(v) : '#/admin/projects/support-bot'}`); await page.waitForTimeout(150);
      R.position[`${v}|${w}|${theme}`] = await page.evaluate(where);
      await page.goto(`${file}?${q}${hash0}`); await page.waitForTimeout(150);
    }
    const shot = SHOTS && role === 'admin' && ((nm === 'budget' && SHOT.has(state) && (theme === 'light' || state === 'normal') && (w === '1280' || state === 'normal')) || (nm !== 'budget' && w === '1280' && theme === 'light'));
    if (shot) { const f = `a5-${v}-${nm}-${state}-${w}-${theme}.png`; await page.screenshot({ path: join(DIR, 'shots', f) }); R.shots.push(f); }
    if (SHOTS && role === 'member' && w === '1280' && theme === 'light') { const f = `a5-${v}-budget-member-1280-light.png`; await page.screenshot({ path: join(DIR, 'shots', f) }); R.shots.push(f); }
  }
  if (errs.length) R.failures.push({ v, w, theme, pageErrors: errs.slice(0, 3) });
  await ctx.close();
}
await browser.close();
writeFileSync(join(DIR, 'drill-budgets-results.json'), JSON.stringify(R, null, 1));
console.log(JSON.stringify({ checks: R.checks, failures: R.failures.length, first: R.failures.slice(0, 6), position: Object.fromEntries(Object.entries(R.position).filter(([k]) => k.endsWith('light'))), meter: R.meter, axeRuns: R.axeRuns, axe: R.axe.slice(0, 12), shots: R.shots.length }, null, 1));
