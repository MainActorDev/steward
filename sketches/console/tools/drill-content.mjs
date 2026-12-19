// Phase 4 (stage 4.0) drill for the content screens of variant A, sub-variants A1 and A2 (mock key v4).
//   PW_CORE=<path to playwright-core/index.mjs> CHROME_PATH=<chrome> node tools/drill-content.mjs <sketches/console> [--shots] [--only=a1|a2]
// Per sub-variant × width (1600, 1280, 760, 375) × theme: every content screen × state × role is swept for page errors
// and horizontal overflow (as tools/drill.mjs); the Content tab's density is measured (items whose header is inside
// the visible drawer/panel); text and control-boundary contrast of the new elements is measured in the DOM; the
// interactions run through the page's own handlers. Writes drill-content-results.json and, with --shots,
// shots/a4-<variant>-<screen>-<width>-<theme>.png (a4-shared-* for screens both variants draw the same way).
const { chromium } = await import(process.env.PW_CORE || 'playwright-core');
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const DIR = process.argv[2];
const SHOTS = process.argv.includes('--shots');
const ONLY = (process.argv.find((a) => a.startsWith('--only=')) || '').slice(7);
const VIEW = { 1600: 1000, 1280: 800, 760: 800, 375: 812 };
const THEMES = ['light', 'dark'];
const browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}) });
if (SHOTS) mkdirSync(join(DIR, 'shots'), { recursive: true });
const file = 'file://' + join(DIR, 'variant-a.html');

// [name, hash (ids filled in), admin states, shared by both variants?]
const SCREENS = (id) => [
  ['content-model', `#/p/support-bot/runs/${id.F}?span=${id.RM1}&tab=content`, ['normal', 'c-off', 'c-kept', 'c-none', 'c-expired', 'c-deleted', 'c-loading', 'c-error', 'c-history', 'c-more'], false],
  ['content-typical', `#/p/support-bot/runs/${id.F}?span=${id.typical}&tab=content`, ['normal'], false],
  ['content-tool', `#/p/support-bot/runs/${id.F}?span=${id.IR}&tab=content`, ['normal'], false],
  ['content-cut', `#/p/support-bot/runs/${id.F}?span=${id.cut}&tab=content`, ['normal'], false],
  ['content-hostile', `#/p/support-bot/runs/${id.F}?span=${id.kb}&tab=content`, ['normal'], false],
  ['content-sanitized', `#/p/support-bot/runs/${id.F}?span=${id.kbSan}&tab=content`, ['normal'], false],
  ['content-denied', `#/p/support-bot/runs/${id.F}?span=${id.denied}&tab=content`, ['normal'], false],
  ['details-error', `#/p/support-bot/runs/${id.F}?span=${id.IR}`, ['normal'], true],
  ['project', '#/admin/projects/support-bot?section=content', ['normal', 'rule-failing', 'c-errors', 'c-switch-off'], false],
  ['peek', `#/p/support-bot/runs?run=${id.F}`, ['normal', 'delete-run'], true],
  ['session', '#/p/support-bot/sessions/conv_8f2a41d0c39e4b7aa1f3', ['normal', 'delete-session'], true],
  ['project-dlg', '#/admin/projects/support-bot?section=content', ['purge', 'switch-confirm'], true],
  ['system', '#/admin/system', ['normal', 'redaction-limited'], true],
  ['audit', '#/admin/audit', ['normal'], true],
];
// which admin shots to take: [screen, state, widths, themes]
const SHOT_PLAN = [
  ['content-model', 'normal', ['1600', '1280', '760', '375'], ['light', 'dark']],
  ['content-tool', 'normal', ['1600', '1280', '760', '375'], ['light', 'dark']],
  ['project', 'normal', ['1600', '1280', '760', '375'], ['light', 'dark']],
  ['content-typical', 'normal', ['1280'], ['light']],
  ['content-cut', 'normal', ['1280'], ['light']],
  ['content-hostile', 'normal', ['1280'], ['light', 'dark']],
  ['content-sanitized', 'normal', ['1280'], ['light']],
  ['content-denied', 'normal', ['1280'], ['light']],
  ...['c-off', 'c-kept', 'c-none', 'c-expired', 'c-deleted', 'c-loading', 'c-error', 'c-history', 'c-more'].map((s) => ['content-model', s, ['1280'], ['light']]),
  ['content-model', 'c-history', ['760', '375'], ['light']],
  ['project', 'rule-failing', ['1280', '375'], ['light']],
  ['project', 'rule-failing', ['1280'], ['dark']],
  ['project', 'c-errors', ['1280', '375'], ['light']],
  ['project', 'c-errors', ['1280'], ['dark']],
  ['project', 'c-switch-off', ['1280'], ['light']],
  ['details-error', 'normal', ['1280'], ['light']],
  ['peek', 'normal', ['1280', '375'], ['light']], ['peek', 'normal', ['1280'], ['dark']],
  ['peek', 'delete-run', ['1280', '375'], ['light']], ['peek', 'delete-run', ['1280'], ['dark']],
  ['session', 'normal', ['1280'], ['light']], ['session', 'delete-session', ['1280'], ['light']],
  ['project-dlg', 'purge', ['1280', '375'], ['light']], ['project-dlg', 'purge', ['1280'], ['dark']],
  ['project-dlg', 'switch-confirm', ['1280'], ['light']],
  ['system', 'redaction-limited', ['1280', '375'], ['light']], ['system', 'redaction-limited', ['1280'], ['dark']],
  ['audit', 'normal', ['1280'], ['light']],
];
const wantShot = (name, state, w, theme) => SHOT_PLAN.some(([n, s, ws, ts]) => n === name && s === state && ws.includes(w) && ts.includes(theme));

const sweep = () => {
  const vw = document.documentElement.clientWidth; const out = [];
  const scrolls = (el) => { for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) { const s = getComputedStyle(p); if (['auto', 'scroll', 'hidden', 'clip'].includes(s.overflowX)) return true; } return false; };
  for (const el of document.querySelectorAll('body *')) {
    const s = getComputedStyle(el); if (s.visibility === 'hidden' || s.display === 'none' || s.position === 'fixed') continue;
    const r = el.getBoundingClientRect(); if (!r.width || !r.height) continue;
    if ((r.right > vw + 1 || r.left < -1) && !scrolls(el)) out.push(`${el.tagName.toLowerCase()}.${[...el.classList].join('.')} [${Math.round(r.left)},${Math.round(r.right)}]`);
  }
  // structural intrusion: boxes of the new UI whose content is wider than the box (clipped inside a card)
  const intr = [...document.querySelectorAll('.c-meta, .c-blk-h, .c-row-btn, .c-call-h, .rc-switch, .rc-sub-h, .dz-row, .c-prefix, .c-state, .dlg-foot, .dlg-body, .rc-form-grid')].filter((el) => el.getClientRects().length && el.scrollWidth > el.clientWidth + 1).map((el) => `${[...el.classList].join('.')} ${el.scrollWidth}>${el.clientWidth}`);
  return { docOverflow: document.documentElement.scrollWidth - vw, items: out.slice(0, 5), count: out.length, intrusion: intr.slice(0, 5) };
};
const density = () => {
  const d = document.querySelector('.a-detail'); if (!d) return null;
  const r = d.getBoundingClientRect(); const top = Math.max(r.top, 0); const bottom = Math.min(r.bottom, innerHeight);
  const items = [...d.querySelectorAll('.c-item')];
  const head = (el) => el.querySelector('.c-blk-h, .c-row-btn').getBoundingClientRect();
  const headerVisible = items.filter((el) => { const h = head(el); return h.top >= top - 1 && h.bottom <= bottom + 1; }).length;
  const fully = items.filter((el) => { const b = el.getBoundingClientRect(); return b.top >= top - 1 && b.bottom <= bottom + 1; }).length;
  const first = items[0] ? Math.round(head(items[0]).top - top) : null;
  return { items: items.length, headerVisible, fully, firstItemTop: first, panelHeight: Math.round(bottom - top) };
};
const contrast = () => {
  const rgb = (c) => { const m = c.match(/rgba?\(([^)]+)\)/); if (!m) return null; const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return { r: p[0], g: p[1], b: p[2], a: p[3] ?? 1 }; };
  const lum = ({ r, g, b }) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const ratio = (x, y) => { const [a, b] = [lum(x), lum(y)].sort((p, q) => q - p); return (a + 0.05) / (b + 0.05); };
  const bgOf = (el) => { for (let p = el; p; p = p.parentElement) { const c = rgb(getComputedStyle(p).backgroundColor); if (c && c.a >= 0.5) return c; } return { r: 255, g: 255, b: 255 }; };
  const res = {};
  const text = { 'redaction mark': 'mark.redact', 'role label (A1)': '.c-role', 'row kind (A2)': '.c-row-kind', 'row preview (A2)': '.c-row-prev', 'row redacted (A2)': '.c-row-red', 'item meta': '.c-blk-meta, .c-row-meta .muted', 'warning note': '.c-note', 'prefix line': '.c-prefix', 'state text': '.c-state p', 'prose': '.c-prose', 'code': '.c-code', 'facts': '.rc-facts li', 'field hint': '.field-hint', 'field error': '.field-msg', 'callout warning': '.callout-warning', 'callout danger': '.callout-danger', 'danger button': '.btn-danger', 'link': '.link' };
  for (const [name, q] of Object.entries(text)) {
    let min = null;
    for (const el of [...document.querySelectorAll(q)].slice(0, 60)) {
      if (!el.getClientRects().length || !el.textContent.trim()) continue;
      const fg = rgb(getComputedStyle(el).color); if (!fg) continue; const x = ratio(fg, bgOf(el));
      if (min === null || x < min) min = Math.round(x * 100) / 100;
    }
    if (min !== null) res['text: ' + name] = min;
  }
  // non-text: control boundaries (inputs, selects, textareas, search, switch track) against what is behind them
  let minB = null, n = 0;
  for (const el of document.querySelectorAll('input:not([type=checkbox]):not([type=radio]), select, textarea, .search, .switch')) {
    if (!el.getClientRects().length || el.closest('.sk-strip') || (el.closest('.search') && el !== el.closest('.search') && el.tagName === 'INPUT')) continue;
    const s = getComputedStyle(el); if (s.borderTopStyle === 'none' || parseFloat(s.borderTopWidth) === 0) { minB = Math.min(minB ?? 99, 1); n++; continue; }
    const x = ratio(rgb(s.borderTopColor), bgOf(el.parentElement)); minB = Math.min(minB ?? 99, Math.round(x * 100) / 100); n++;
  }
  if (n) { res['non-text: control boundary'] = minB; res['non-text: controls measured'] = n; }
  return res;
};

let nav = 0; // a fresh document per visit: module state (deleted runs, the switch) never leaks between legs
const results = { checks: 0, failures: [], density: {}, contrast: {}, interactions: [], shots: [] };
for (const v of ['a1', 'a2']) {
  if (ONLY && ONLY !== v) continue;
  for (const [w, h] of Object.entries(VIEW)) for (const theme of THEMES) {
    const ctx = await browser.newContext({ viewport: { width: Number(w), height: h } });
    const page = await ctx.newPage(); page.setDefaultTimeout(4000);
    const errs = []; page.on('pageerror', (e) => errs.push(String(e)));
    await page.goto(file + '#/p/support-bot/runs'); await page.waitForTimeout(150);
    const id = await page.evaluate(() => ({ F: window.SK.FEATURED, ...window.SKC4.spans }));
    const cagg = {};
    for (const [name, hash, states, shared] of SCREENS(id)) {
      if (shared && v === 'a2') continue; // drawn identically in both; swept and shot once
      const combos = states.map((s) => ['admin', s]).concat([['member', states[0]], ['local', states[0]]]);
      for (const [role, state] of combos) {
        const q = new URLSearchParams({ n: ++nav, theme, v4: v, ...(state !== 'normal' ? { state } : {}), ...(role !== 'admin' ? { role } : {}) });
        await page.goto(`${file}?${q}${hash}`); await page.waitForTimeout(state.includes('dlg') || ['delete-run', 'delete-session', 'purge', 'switch-confirm'].includes(state) || (state === 'c-errors' && v === 'a2') ? 350 : 120);
        const r = await page.evaluate(sweep); results.checks++;
        if (r.docOverflow > 0 || r.count || r.intrusion.length) results.failures.push({ v, w, theme, name, role, state, ...r });
        if (role === 'admin' && name.startsWith('content') && (state === 'normal' || state === 'c-history')) {
          const d = await page.evaluate(density); if (d) results.density[`${v}|${name}|${state}|${w}|${theme}`] = d;
        }
        if (w === '1280' && role === 'admin') { const c = await page.evaluate(contrast); for (const [k, x] of Object.entries(c)) cagg[k] = k.includes('measured') ? (cagg[k] || 0) + x : Math.min(cagg[k] ?? 99, x); }
        if (SHOTS && role === 'admin' && wantShot(name, state, w, theme)) {
          const n = `a4-${shared ? 'shared' : v}-${name}${state !== 'normal' ? '-' + state : ''}-${w}-${theme}.png`;
          await page.waitForTimeout(250); await page.screenshot({ path: join(DIR, 'shots', n) }); results.shots.push(n);
        }
        if (SHOTS && role === 'member' && w === '1280' && theme === 'light' && ['content-model', 'project', 'peek'].includes(name)) {
          const n = `a4-${shared ? 'shared' : v}-${name}-member-1280-light.png`; await page.waitForTimeout(200); await page.screenshot({ path: join(DIR, 'shots', n) }); results.shots.push(n);
        }
      }
    }
    if (w === '1280') results.contrast[`${v}-${theme}`] = cagg;
    // a tall capture of the whole project section (review aid; not a fold shot)
    if (SHOTS && w === '1280' && theme === 'light') {
      await page.setViewportSize({ width: 1280, height: 2300 }); await page.goto(`${file}?v4=${v}&state=c-errors#/admin/projects/support-bot?section=content`); await page.waitForTimeout(400);
      if (v === 'a2') await page.keyboard.press('Escape');
      await page.waitForTimeout(200); const n = `a4-${v}-project-tall-1280-light.png`; await page.screenshot({ path: join(DIR, 'shots', n) }); results.shots.push(n);
      await page.setViewportSize({ width: 1280, height: 800 });
    }
    // interactions through the page's own handlers (1280 and 375, light)
    if (theme === 'light' && (w === '1280' || w === '375')) {
      const leg = async (label, fn) => { try { const ok = await fn(); results.interactions.push({ v, w, label, ok: !!ok }); } catch (err) { results.interactions.push({ v, w, label, ok: false, err: String(err).split('\n')[0] }); } };
      const open = async (q, hash) => { await page.goto(`${file}?n=${++nav}&v4=${v}${q ? '&' + q : ''}${hash}`); await page.waitForTimeout(150); };
      await leg('Details → Content by ArrowRight; End/Home', async () => { await open('', `#/p/support-bot/runs/${id.F}?span=${id.RM1}`); await page.focus('#st-details'); await page.keyboard.press('ArrowRight'); const a = await page.evaluate(() => document.activeElement.id === 'st-content' && document.querySelector('#st-content').getAttribute('aria-selected') === 'true' && !!document.querySelector('.c-item')); await page.keyboard.press('Home'); const b = await page.evaluate(() => document.activeElement.id === 'st-details' && !document.querySelector('.c-item')); return a && b; });
      await leg('no Content tab on a run span', async () => { await open('', `#/p/support-bot/runs/${id.F}?span=${id.F}`); return (await page.locator('#st-content').count()) === 0; });
      await leg('markers render as <mark> with a name; hostile text stays text', async () => { await open('', `#/p/support-bot/runs/${id.F}?span=${id.kb}&tab=content`); if (v === 'a2') await page.click('[data-action=c-expand-all]'); return page.evaluate(() => document.querySelectorAll('.a-detail script, .a-detail img').length === 0 && document.querySelector('.a-detail').textContent.includes('<script>alert(') && [...document.querySelectorAll('mark.redact')].every((m) => m.getAttribute('aria-label').startsWith('redacted'))); });
      await leg('delete run content: type id → enabled → deleted state', async () => { await open('', `#/p/support-bot/runs/${id.F}?span=${id.IR}&tab=content`); await page.click('[data-action=c-del-run]'); const dis = await page.isDisabled('#cd-go'); await page.fill('#cd-in', id.F); const en = !(await page.isDisabled('#cd-go')); await page.click('#cd-go'); await page.waitForTimeout(100); const txt = await page.textContent('.a-detail'); return dis && en && /Deleted by .* on /.test(txt); });
      await leg('delete dialog says backups keep it 14 days', async () => { await open('state=delete-run', `#/p/support-bot/runs?run=${id.F}`); await page.waitForTimeout(250); return /Backups keep deleted content for up to 14 days/.test(await page.textContent('.dlg')); });
      await leg('purge dialog: counts, project id, backups line', async () => { await open('state=purge', '#/admin/projects/support-bot'); await page.waitForTimeout(250); const t = await page.textContent('.dlg'); return /18,204 items from 2,310 runs/.test(t) && /Type support-bot to confirm/.test(t) && /Backups keep this content for up to 14 days/.test(t); });
      await leg('switch asks first, then turns off', async () => { await open('', '#/admin/projects/support-bot?section=content'); await page.click('[data-action=rc-switch]'); await page.waitForTimeout(80); const asked = await page.locator('.dlg').count(); await page.click('[data-action=rc-switch-ok]'); await page.waitForTimeout(80); return asked === 1 && (await page.getAttribute('.switch', 'aria-checked')) === 'false'; });
      await leg(v === 'a1' ? 'Add rule opens the inline form (no dialog)' : 'Add rule opens a dialog', async () => { await open('', '#/admin/projects/support-bot?section=content'); await page.click('[data-action=rc-add]'); await page.waitForTimeout(80); const dlg = await page.locator('.dlg #rc-form').count(); const inl = await page.locator('.rc-inline #rc-form').count(); return v === 'a1' ? inl === 1 && dlg === 0 : dlg === 1 && inl === 0; });
      if (v === 'a2') await leg('A2 row expands in place (aria-expanded)', async () => { await open('', `#/p/support-bot/runs/${id.F}?span=${id.RM1}&tab=content`); const b = page.locator('.c-row-btn').first(); await b.click(); await page.waitForTimeout(50); return (await page.locator('.c-row-btn').first().getAttribute('aria-expanded')) === 'true' && (await page.locator('.c-row-body:not([hidden])').count()) === 1; });
      await leg('Load more appends the rest', async () => { await open('state=c-more', `#/p/support-bot/runs/${id.F}?span=${id.RM1}&tab=content`); const a = await page.locator('.c-item').count(); await page.click('[data-action=c-load-more]'); await page.waitForTimeout(80); const b = await page.locator('.c-item').count(); return a === 200 && b === 260; });
      await leg('member: no delete, no rule edit, switch disabled', async () => { await open('role=member', `#/p/support-bot/runs/${id.F}?span=${id.RM1}&tab=content`); const a = await page.locator('[data-action=c-del-run]').count(); await open('role=member', '#/admin/projects/support-bot?section=content'); const b = await page.locator('[data-action=rc-edit],[data-action=rc-add],[data-action=c-purge]').count(); return a === 0 && b === 0 && (await page.isDisabled('.switch')); });
    }
    if (errs.length) results.failures.push({ v, w, theme, pageErrors: errs.slice(0, 3) });
    await ctx.close();
  }
}
await browser.close();
writeFileSync(join(DIR, 'drill-content-results.json'), JSON.stringify(results, null, 1));
const ok = results.interactions.filter((x) => x.ok).length;
console.log(JSON.stringify({ checks: results.checks, failures: results.failures.length, firstFailures: results.failures.slice(0, 8), interactions: `${ok}/${results.interactions.length}`, failedLegs: results.interactions.filter((x) => !x.ok), shots: results.shots.length }, null, 1));
