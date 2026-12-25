// Phase 9 (stage 9.0) drill for the reach (G8) screens of variant A, sub-variants A (own places) and B (folded in).
//   PW_CORE=<playwright-core/index.mjs> node tools/drill-reach.mjs <sketches/console> [--shots]
// Trimmed sweep (as drill-evals): key states (S1 receiving, S2 key dialog, S5 populated, S5 import preview) at every width
// (1600, 1280, 760, 375) x theme; every dialog state at every width, light; every other state at 1280 light; S1, S3 and
// one dialog (price field errors) also at 375 light. Each leg checks page errors, horizontal overflow, clipped boxes, that
// no two cells' painted text intersects in one table row, dialog footers in view at the top and after scrolling, dialog
// labels <= 2 lines at >= 760 px, alert blocks between the dialog header and footer, and colliding meter-legend labels.
// One Chromium; each leg opens one page and closes it after its shot. Writes drill-reach-results.json and, with --shots,
// shots/reach/raw/<variant>-<screen>-<state>-<width>-<theme>.png (full page unless a dialog is open).
// Filters: SCREENS=prices,system  WIDTHS=1280,375  VARIANTS=a  SHOTS_ONLY=<screen>.
// BASELINE=1: re-shoots 3 phase-8 screens exactly as drill-evals did (no ?v9) into shots/reach/raw/baseline-*.png, for
// the "earlier phases unchanged" pixel diff (tools/pixel-diff.py).
const { chromium } = await import(process.env.PW_CORE || 'playwright-core');
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const DIR = process.argv[2]; const SHOTS = process.argv.includes('--shots'); const SHOTS_ONLY = process.env.SHOTS_ONLY || '';
const VIEW = Object.fromEntries(Object.entries({ 1600: 1000, 1280: 800, 760: 800, 375: 812 }).filter(([w]) => !process.env.WIDTHS || process.env.WIDTHS.split(',').includes(w)));
const VARIANTS = (process.env.VARIANTS || 'a,b').split(',');
const file = 'file://' + join(DIR, 'variant-a.html');
const OR = '4bf92f3577b34da6';
const UNROLL = 'html,body,#app{height:auto!important;min-height:0!important;overflow:visible!important}.a-shell,.a-main{height:auto!important;min-height:0!important;overflow:visible!important}.a-content{overflow:visible!important;height:auto!important;flex:none!important}';
const H = (v) => ({
  project: '#/admin/projects/support-bot',
  runs: '#/p/support-bot/runs',
  trace: `#/p/support-bot/runs/${OR}`,
  'trace-unpriced': `#/p/support-bot/runs/${OR}?span=b6c7d8e9f0a1c23d`,
  'trace-exc': `#/p/support-bot/runs/${OR}?span=c1d2e3f4a5b60718`,
  prices: v === 'b' ? '#/p/support-bot/usage?tab=prices' : '#/admin/prices',
  usage: '#/p/support-bot/usage',
  system: '#/admin/system',
  audit: '#/admin/audit',
  errors: '#/p/support-bot/errors',
  budgets: '#/p/support-bot/budgets',
});
const LEGS = [
  ['project', ['normal', 'r-otlp-empty', 'r-otlp-content-off', 'r-otlp-steward', 'r-otlp-cap', 'r-otlp-install', 'r-otlp-off', 'r-otlp-hardhit', 'r-otlp-loading', 'r-otlp-error', 'r-otlp-deleting', 'r-key-new', 'r-key-serve', 'r-key-serve-secret', 'x:send,override']],
  ['runs', ['normal', 'x:srcfilter']], ['trace', ['normal', 'r-deep', 'r-trace-cap']], ['trace-unpriced', ['normal']], ['trace-exc', ['normal', 'r-deep']],
  ['prices', ['normal', 'empty', 'loading', 'error', 'r-price-add', 'r-price-edit', 'r-price-err', 'r-price-del', 'r-imp-pick', 'r-imp-preview', 'r-imp-notlitellm', 'r-imp-toobig', 'r-imp-network', 'r-imp-zero', 'r-imp-toomany', 'x:unpriced']],
  ['usage', ['normal']], ['system', ['normal', 'loading', 'error', 'r-sys-jobsoff', 'r-purge', 'r-purge-err', 'x:lastchecked']],
  ['audit', ['normal']], ['errors', ['normal']], ['budgets', ['r-bud-mixed', 'r-bud-hard', 'r-bud-otlp']],
];
const MEMBER = [['project', 'normal'], ['prices', 'normal'], ['trace-unpriced', 'normal']];
const KEY = new Set(['project|normal', 'project|r-key-serve', 'prices|normal', 'prices|r-imp-preview']);
const DIALOGS = new Set(['project|r-key-new', 'project|r-key-serve', 'project|r-key-serve-secret', 'prices|r-price-add', 'prices|r-price-edit', 'prices|r-price-err', 'prices|r-price-del', 'prices|r-imp-pick', 'prices|r-imp-preview', 'prices|r-imp-notlitellm', 'prices|r-imp-toomany']);
const AT375 = new Set([...KEY, 'runs|normal', 'prices|r-price-err', 'budgets|r-bud-mixed', 'budgets|r-bud-otlp', 'system|normal']);
const DRAWER = new Set(['trace-unpriced|normal', 'trace-exc|normal']); // detail drawer open: 1600, 1280, 760 light
const SCREENS = process.env.SCREENS ? new Set(process.env.SCREENS.split(',')) : null;
const sweep = () => {
  const vw = document.documentElement.clientWidth; const out = [];
  const scrolls = (el) => { for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) { const s = getComputedStyle(p); if (['auto', 'scroll', 'hidden', 'clip'].includes(s.overflowX)) return true; } return false; };
  for (const el of document.querySelectorAll('body *')) {
    if (el.closest('.sk-strip')) continue;
    const s = getComputedStyle(el); if (s.visibility === 'hidden' || s.display === 'none' || s.position === 'fixed') continue;
    const r = el.getBoundingClientRect(); if (!r.width || !r.height) continue;
    if ((r.right > vw + 1 || r.left < -1) && !scrolls(el) && !el.closest('.sr-only')) out.push(`${el.tagName.toLowerCase()}.${[...el.classList].join('.')} [${Math.round(r.left)},${Math.round(r.right)}]`);
  }
  const intr = [...document.querySelectorAll('.rc-kpis, .rc-status, .rc-kvs, .rc-mrow-h, .rc-legend, .rc-two, .rc-counts, .rc-h, .kvs, .dlg-body, .dlg-foot, .callout, .a-head, .a-stats')].filter((el) => el.getClientRects().length && el.scrollWidth > el.clientWidth + 1).map((el) => `${[...el.classList].join('.')} ${el.scrollWidth}>${el.clientWidth}`);
  const textBox = (cell) => {
    const boxes = []; const tw = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
    for (let t = tw.nextNode(); t; t = tw.nextNode()) {
      if (!t.textContent.trim() || t.parentElement.closest('.sr-only, .sr')) continue;
      const rg = document.createRange(); rg.selectNodeContents(t);
      for (const r0 of rg.getClientRects()) {
        let r = { l: r0.left, r: r0.right, t: r0.top, b: r0.bottom };
        for (let p = t.parentElement; p && p !== cell.parentElement; p = p.parentElement) { if (getComputedStyle(p).overflowX !== 'visible') { const c = p.getBoundingClientRect(); r = { l: Math.max(r.l, c.left), r: Math.min(r.r, c.right), t: Math.max(r.t, c.top), b: Math.min(r.b, c.bottom) }; } }
        if (r.r - r.l > 0.5 && r.b - r.t > 0.5) boxes.push(r);
      }
    }
    return boxes;
  };
  const hit = (a, b) => Math.min(a.r, b.r) - Math.max(a.l, b.l) > 1 && Math.min(a.b, b.b) - Math.max(a.t, b.t) > 1;
  const overlap = [];
  for (const tr of document.querySelectorAll('tr')) {
    if (!tr.getClientRects().length) continue;
    const cells = [...tr.cells].map((c) => [c, textBox(c)]);
    for (let i = 0; i < cells.length; i++) for (let j = i + 1; j < cells.length; j++) for (const a of cells[i][1]) for (const b of cells[j][1]) if (hit(a, b)) overlap.push(`${tr.closest('table').className} row ${tr.rowIndex}: cell ${i} × ${j} (${cells[i][0].textContent.trim().slice(0, 30)} | ${cells[j][0].textContent.trim().slice(0, 20)})`);
  }
  // meter legends and two-line rows: no two items' text boxes intersect (labels under markers collide at 375)
  for (const box of document.querySelectorAll('.rc-legend, .rc-two, .rc-mrow-h, .rc-counts')) {
    const items = [...box.children].map((c) => [c, textBox(c)]);
    for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) for (const a of items[i][1]) for (const b of items[j][1]) if (hit(a, b)) overlap.push(`${box.className}: item ${i} × ${j}`);
  }
  const dlgIssues = []; const dlg = document.querySelector('.dlg');
  if (dlg) {
    const inView = (tag) => { const d = dlg.getBoundingClientRect(); for (const b of dlg.querySelectorAll('.dlg-foot button')) { const r = b.getBoundingClientRect(); if (r.top < Math.max(0, d.top) - 1 || r.bottom > Math.min(innerHeight, d.bottom) + 1 || r.left < -1 || r.right > vw + 1) dlgIssues.push(`${tag}: "${b.textContent.trim()}" at y ${Math.round(r.top)}-${Math.round(r.bottom)} (viewport ${innerHeight})`); } };
    inView('top'); const st0 = dlg.scrollTop; dlg.scrollTop = dlg.scrollHeight; inView('scrolled');
    const d = dlg.getBoundingClientRect(); const head = dlg.querySelector('.dlg-head'); const foot = dlg.querySelector('.dlg-foot');
    const top = Math.max(d.top, 0, head ? head.getBoundingClientRect().bottom : d.top); const bottom = Math.min(d.bottom, innerHeight, foot ? foot.getBoundingClientRect().top : d.bottom);
    for (const b of dlg.querySelectorAll('.callout[role="alert"], .rc-preview')) { b.scrollIntoView({ block: 'nearest' }); const r = b.getBoundingClientRect(); const h = Math.min(r.height, bottom - top); if (r.top < top - 1 || r.top + h > bottom + 1) dlgIssues.push(`block "${b.textContent.trim().slice(0, 30)}" y ${Math.round(r.top)}-${Math.round(r.bottom)} outside ${Math.round(top)}-${Math.round(bottom)}`); }
    dlg.scrollTop = st0;
    if (vw >= 760) for (const l of dlg.querySelectorAll('label, legend')) {
      const tops = new Set(); const tw = document.createTreeWalker(l, NodeFilter.SHOW_TEXT);
      for (let t = tw.nextNode(); t; t = tw.nextNode()) { if (!t.textContent.trim() || (t.parentElement.closest('.field-hint, select, option, .sr-only') && t.parentElement.closest('.field-hint, select, option, .sr-only') !== l)) continue; const rg = document.createRange(); rg.selectNodeContents(t); for (const r of rg.getClientRects()) if (r.width > 0.5) tops.add(Math.round(r.top)); }
      if (tops.size > 2) dlgIssues.push(`label wraps to ${tops.size} lines: "${l.textContent.trim().slice(0, 40)}"`);
    }
  }
  // a callout / note must not sit under an open side drawer (trace detail below 1440 px, peek drawers); a full-width
  // drawer (375 px) is a page of its own and is skipped
  const underDrawer = [];
  const drw = [...document.querySelectorAll('.a-trace.has-detail .a-detail, .a-drawer, .ev-split.has-detail .ev-detail')].find((x) => x.getClientRects().length && getComputedStyle(x).position === 'fixed');
  if (drw) {
    const dr = drw.getBoundingClientRect(); const dbox = { l: dr.left, r: dr.right, t: dr.top, b: dr.bottom };
    if (dr.width < vw * 0.9) for (const c of document.querySelectorAll('.a-content .callout, .a-content [role="note"]')) {
      if (drw.contains(c) || !c.getClientRects().length) continue;
      if (textBox(c).some((t) => hit(t, dbox))) underDrawer.push(`"${c.textContent.trim().slice(0, 40)}" under the drawer (x ${Math.round(dr.left)}+)`);
    }
  }
  return { underDrawer, g8: document.querySelector('.a-content') && document.querySelector('.a-content').innerText.includes('Later · G8') ? ['the Later · G8 box is still drawn'] : [], docOverflow: document.documentElement.scrollWidth - vw, items: out.slice(0, 5), count: out.length, intrusion: intr.slice(0, 5), overlap: [...new Set(overlap)].slice(0, 6), dialog: dlgIssues.slice(0, 6) };
};
const browser = await chromium.launch({ headless: true });
const RAW = join(DIR, 'shots', 'reach', 'raw'); mkdirSync(RAW, { recursive: true });
if (process.env.BASELINE === '1') {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  for (const [f, hash] of [['evals-e1-project-normal-1280-light', '#/admin/projects/support-bot'], ['evals-e1-system-normal-1280-light', '#/admin/system'], ['evals-e1-runs-hidden-normal-1280-light', '#/p/support-bot/runs']]) {
    await page.goto(`${file}?n=1&theme=light&v8=e1${hash}`); await page.waitForTimeout(260); await page.addStyleTag({ content: UNROLL }); await page.waitForTimeout(60);
    await page.screenshot({ path: join(RAW, `baseline-${f}.png`), fullPage: true });
  }
  await page.close(); await browser.close(); console.log('baseline shots written'); process.exit(0);
}
const R = { checks: 0, failures: [], shots: [] }; let n = 0;
for (const v of VARIANTS) for (const [w, h] of Object.entries(VIEW)) for (const theme of ['light', 'dark']) {
  const ctx = await browser.newContext({ viewport: { width: Number(w), height: h } }); const errs = [];
  const legs = [...LEGS.flatMap(([nm, ss]) => ss.map((s) => ['admin', s, nm])), ...MEMBER.map(([nm, s]) => ['member', s, nm])];
  for (const [role, state, nm] of legs) {
    const k = `${nm}|${state}`; const light = theme === 'light';
    const run = role === 'admin' && (KEY.has(k) || (light && DIALOGS.has(k)) || (light && DRAWER.has(k) && w !== '375')) ? true : light && (w === '1280' || (w === '375' && role === 'admin' && AT375.has(k)));
    if (!run || (SCREENS && !SCREENS.has(nm))) continue;
    const page = await ctx.newPage(); page.on('pageerror', (x) => errs.push(`${nm}|${state}: ${String(x)}`));
    const x9 = state.startsWith('x:') ? state.slice(2) : '';
    const q = new URLSearchParams({ n: ++n, theme, v9: v, ...(x9 ? { x9 } : state !== 'normal' ? { state } : {}), ...(role !== 'admin' ? { role } : {}) });
    await page.goto(`${file}?${q}${H(v)[nm]}`); await page.waitForTimeout(280);
    const r = await page.evaluate(sweep); R.checks++;
    const leg = { v, w, theme, nm, role, state };
    if (r.underDrawer.length || r.g8.length || r.docOverflow > 0 || r.count || r.intrusion.length || r.overlap.length || r.dialog.length) R.failures.push({ ...leg, ...r });
    if (SHOTS && (!SHOTS_ONLY || SHOTS_ONLY === nm)) {
      const overlay = await page.evaluate(() => !!document.querySelector('.dlg-backdrop'));
      const f = `${v}-${nm}-${role !== 'admin' ? role + '-' : ''}${state.replace(/[:,]/g, '-')}-${w}-${theme}.png`;
      if (!overlay) await page.addStyleTag({ content: UNROLL });
      await page.waitForTimeout(60); await page.screenshot({ path: join(RAW, f), fullPage: !overlay }); R.shots.push(f);
    }
    await page.close();
  }
  if (errs.length) R.failures.push({ v, w, theme, pageErrors: errs.slice(0, 3) });
  await ctx.close();
}
await browser.close();
writeFileSync(join(DIR, 'drill-reach-results.json'), JSON.stringify(R, null, 1));
console.log(JSON.stringify({ checks: R.checks, failures: R.failures.length, first: R.failures.slice(0, 12), shots: R.shots.length }, null, 1));
