// Verification drill for the two sketch variants. Run it from any directory where `playwright-core` is installed:
//   node <path>/tools/drill.mjs <path to sketches/console> [--shots]
// Chrome: set CHROME_PATH, or let playwright-core use its own downloaded Chromium.
// Checks per variant × width × theme: page errors; no page-level horizontal overflow and no element past the
// viewport edge outside a scroll container (every screen × state × role); Runs list above the fold; focus ring
// visible and drawn in the focus token; text contrast measured in the DOM. Writes drill-results.json and, with
// --shots, PNG screenshots to shots/.
import { chromium } from 'playwright-core';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const DIR = process.argv[2];
const SHOTS = process.argv.includes('--shots');
const ONLY = (process.argv.find((a) => a.startsWith('--only=')) || '').slice(7);
const VIEW = { 1600: 1000, 1280: 800, 760: 800, 375: 812 };
const THEMES = ['light', 'dark'];
const browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}) });
if (SHOTS) mkdirSync(join(DIR, 'shots'), { recursive: true });

const SCREENS = (featured) => [
  ['setup', '#/setup', ['normal', 'empty', 'loading', 'error']],
  ['login', '#/login', ['normal', 'loading', 'error', 'rate-limited', 'expired']],
  ['invite', '#/invite', ['normal', 'empty', 'error']],
  ['reset', '#/reset', ['normal', 'error']],
  ['home', '#/', ['normal', 'empty', 'loading', 'error']],
  ['runs', '#/p/support-bot/runs', ['normal', 'empty', 'loading', 'error', 'live-lost', 'filtered-empty']],
  ['run-peek', `#/p/support-bot/runs?run=${featured}`, ['normal']],
  ['trace', `#/p/support-bot/runs/${featured}`, ['normal', 'empty', 'loading', 'error', 'running', 'abandoned']],
  ['trace-span', `#/p/support-bot/runs/${featured}?span=SPAN`, ['normal']],
  ['sessions', '#/p/support-bot/sessions', ['normal', 'empty', 'loading', 'error']],
  ['session', '#/p/support-bot/sessions/conv_8f2a41d0c39e4b7aa1f3', ['normal', 'loading', 'error']],
  ['errors', '#/p/support-bot/errors', ['normal', 'empty', 'loading', 'error']],
  ['usage', '#/p/support-bot/usage', ['normal', 'empty', 'loading', 'error', 'all-unpriced']],
  ['approvals', '#/p/support-bot/approvals', ['normal']],
  ['budgets', '#/p/support-bot/budgets', ['normal']],
  ['agents', '#/p/support-bot/agents', ['normal']],
  ['evals', '#/p/support-bot/evals', ['normal']],
  ['projects', '#/admin/projects', ['normal', 'empty', 'loading', 'error']],
  ['project', '#/admin/projects/support-bot', ['normal', 'empty', 'loading', 'error']],
  ['users', '#/admin/users', ['normal', 'empty', 'loading', 'error']],
  ['audit', '#/admin/audit', ['normal', 'empty', 'loading', 'error']],
  ['system', '#/admin/system', ['normal', 'empty', 'loading', 'error', 'degraded', 'backups-off']],
];
const SHOT_ALL_WIDTHS = new Set(['runs', 'trace']);

const sweep = () => {
  const vw = document.documentElement.clientWidth; const out = [];
  const scrolls = (el) => { for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) { const s = getComputedStyle(p); if (['auto', 'scroll', 'hidden', 'clip'].includes(s.overflowX)) return true; } return false; };
  for (const el of document.querySelectorAll('body *')) {
    const s = getComputedStyle(el); if (s.visibility === 'hidden' || s.display === 'none' || s.position === 'fixed') continue;
    const r = el.getBoundingClientRect(); if (!r.width || !r.height) continue;
    if ((r.right > vw + 1 || r.left < -1) && !scrolls(el)) out.push(`${el.tagName.toLowerCase()}.${[...el.classList].join('.')} [${Math.round(r.left)},${Math.round(r.right)}]`);
  }
  return { docOverflow: document.documentElement.scrollWidth - vw, items: out.slice(0, 5), count: out.length };
};
const contrast = () => {
  const rgb = (c) => { const m = c.match(/rgba?\(([^)]+)\)/); if (!m) return null; const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return { r: p[0], g: p[1], b: p[2], a: p[3] ?? 1 }; };
  const lum = ({ r, g, b }) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const bgOf = (el) => { for (let p = el; p; p = p.parentElement) { const c = rgb(getComputedStyle(p).backgroundColor); if (c && c.a >= 0.5) return c; } return { r: 255, g: 255, b: 255 }; };
  const res = {};
  const sel = { 'body text (td)': '.tbl td', 'secondary (.muted)': '.muted', 'table header': '.tbl th', link: '.link, a.b-back, .a-crumbs a', 'pill success': '.pill-success', 'pill danger': '.pill-danger', 'pill warning': '.pill-warning', 'pill info': '.pill-info', 'pill neutral': '.pill-neutral', unpriced: '.unpriced, .unpriced-plus', 'primary button': '.btn-primary', 'nav item': '.a-nav-item, .b-tab', 'active nav': '[aria-current=page]', 'kpi label': '.kpi-label', 'sketch strip': '.sk-strip' };
  for (const [name, q] of Object.entries(sel)) {
    let min = null;
    for (const el of [...document.querySelectorAll(q)].slice(0, 40)) {
      if (!el.getClientRects().length || !el.textContent.trim()) continue;
      const fg = rgb(getComputedStyle(el).color); const bg = bgOf(el); if (!fg) continue;
      const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x); const ratio = (a + 0.05) / (b + 0.05);
      if (min === null || ratio < min) min = Math.round(ratio * 100) / 100;
    }
    if (min !== null) res[name] = min;
  }
  return res;
};

const results = { checks: 0, failures: [], fold: {}, focus: {}, contrast: {}, shots: [] };
for (const v of ['a', 'b']) {
  if (ONLY && !ONLY.includes(v)) continue;
  const file = 'file://' + join(DIR, `variant-${v}.html`);
  for (const [w, h] of Object.entries(VIEW)) for (const theme of THEMES) {
    const ctx = await browser.newContext({ viewport: { width: Number(w), height: h } });
    const page = await ctx.newPage(); page.setDefaultTimeout(4000);
    const errs = []; page.on('pageerror', (e) => errs.push(String(e)));
    await page.goto(file + '#/p/support-bot/runs'); await page.waitForTimeout(150);
    const { featured, errSpan } = await page.evaluate(() => ({ featured: window.SK.FEATURED, errSpan: window.SK.spans.find((s) => s.status === 'error').span_id }));
    for (const [name, hash0, states] of SCREENS(featured)) {
      if (name === 'home' && v === 'a') continue; // A has no "All projects" home (the switcher lists projects)
      if (name === 'run-peek' && v === 'b') continue; // B opens the run page instead of a drawer
      const hash = hash0.replace('SPAN', errSpan);
      const combos = states.map((s) => ['admin', s]).concat([['member', 'normal'], ['local', 'normal']]);
      for (const [role, state] of combos) {
        const q = new URLSearchParams({ theme, ...(state !== 'normal' ? { state } : {}), ...(role !== 'admin' ? { role } : {}) });
        await page.goto(`${file}?${q}${hash}`); await page.waitForTimeout(40);
        const r = await page.evaluate(sweep); results.checks++;
        if (r.docOverflow > 0 || r.count) results.failures.push({ v, w, theme, name, role, state, ...r });
        const shotName = `${v}-${name}-${w}-${theme}.png`;
        if (SHOTS && role === 'admin' && state === 'normal' && (SHOT_ALL_WIDTHS.has(name) || (w === '1280' && ['setup', 'login', 'home', 'sessions', 'errors', 'usage', 'project', 'users', 'audit', 'system', 'approvals', 'run-peek', 'trace-span'].includes(name)) || (w === '375' && ['usage', 'project', 'system', 'login'].includes(name) && theme === 'light'))) {
          await page.waitForTimeout(250); await page.screenshot({ path: join(DIR, 'shots', shotName) }); results.shots.push(shotName);
        }
      }
    }
    // extra shots of non-normal states (1280, light): empty / loading / error / degraded so the state work is visible
    if (SHOTS && w === '1280' && theme === 'light') for (const [name, hash, state] of [['runs', '#/p/support-bot/runs', 'empty'], ['runs', '#/p/support-bot/runs', 'loading'], ['runs', '#/p/support-bot/runs', 'error'], ['trace', `#/p/support-bot/runs/${featured}`, 'abandoned'], ['system', '#/admin/system', 'degraded'], ['project', '#/admin/projects/support-bot', 'key-created'], ['users', '#/admin/users', 'member']]) {
      const q = state === 'member' ? 'role=member' : `state=${state}`;
      await page.goto(`${file}?${q}${hash}`); await page.waitForTimeout(350);
      const n = `${v}-${name}-${state}-1280-light.png`; await page.screenshot({ path: join(DIR, 'shots', n) }); results.shots.push(n);
    }
    // fold check: Runs list (normal) — title, filters, the table header and the first 3 finished rows inside the window
    await page.goto(`${file}?theme=${theme}#/p/support-bot/runs`); await page.waitForTimeout(60);
    results.fold[`${v}-${w}-${theme}`] = await page.evaluate(() => {
      const H = innerHeight; const b = (el) => (el ? Math.round(el.getBoundingClientRect().bottom) : null);
      const rows = [...document.querySelectorAll('.tbl-runs tbody tr:not(.a-group-row)')].filter((r) => !r.closest('.a-group'));
      const out = { height: H, title: b(document.querySelector('h1')), filters: b(document.querySelector('.filters')), head: b(document.querySelector('.tbl-runs thead')), running: b(document.querySelector('.b-running, .a-group')), row3: b(rows[2]) };
      out.ok = [out.title, out.filters, out.head, out.row3].every((x) => x !== null && x <= H);
      return out;
    });
    // focus: tab through the first 12 stops; every focused element draws a 2 px solid outline in --border-focus
    if (w === '1280' || w === '375') {
      await page.goto(`${file}?theme=${theme}#/p/support-bot/runs`); await page.waitForTimeout(60);
      const want = await page.evaluate(() => { const d = document.createElement('div'); d.style.color = 'var(--border-focus)'; document.body.appendChild(d); const c = getComputedStyle(d).color; d.remove(); return c; });
      const seen = [];
      for (let i = 0; i < 14; i++) {
        await page.keyboard.press('Tab');
        seen.push(await page.evaluate(() => { const a = document.activeElement; const el = getComputedStyle(a).outlineStyle === 'none' && a.closest('.search') ? a.closest('.search') : a; const s = getComputedStyle(el); /* the search field draws its ring on the wrapper (:focus-within) */ return { el: el.tagName.toLowerCase() + (el.className && typeof el.className === 'string' ? '.' + el.className.split(' ')[0] : ''), style: s.outlineStyle, width: s.outlineWidth, color: s.outlineColor, visible: !!el.getClientRects().length }; }));
      }
      const bad = seen.filter((s) => s.visible && (s.style === 'none' || parseFloat(s.width) < 2 || s.color !== want));
      results.focus[`${v}-${w}-${theme}`] = { stops: seen.length, bad: bad.length, want, badSample: bad.slice(0, 3) };
    }
    if (w === '1280') {
      const agg = {};
      for (const hash of ['#/p/support-bot/runs', `#/p/support-bot/runs/${featured}`, '#/admin/system', '#/p/support-bot/usage', '#/admin/projects/support-bot', '#/admin/users']) {
        await page.goto(`${file}?theme=${theme}${hash}`); await page.waitForTimeout(60);
        const c = await page.evaluate(contrast); for (const [k, x] of Object.entries(c)) agg[k] = Math.min(agg[k] ?? 99, x);
      }
      results.contrast[`${v}-${theme}`] = agg;
    }
    if (errs.length) results.failures.push({ v, w, theme, pageErrors: errs.slice(0, 3) });
    await ctx.close();
  }
}
await browser.close();
writeFileSync(join(DIR, 'drill-results.json'), JSON.stringify(results, null, 1));
console.log(JSON.stringify({ checks: results.checks, failures: results.failures.length, firstFailures: results.failures.slice(0, 6), fold: results.fold, focusBad: Object.fromEntries(Object.entries(results.focus).map(([k, x]) => [k, x.bad])), shots: results.shots.length }, null, 1));
