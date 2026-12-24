// Phase 8 (stage 8.0) drill for the evals screens of variant A, sub-variants E1 (trend first) and E2 (runs first + split).
//   PW_CORE=<playwright-core/index.mjs> [AXE=<axe.min.js>] node tools/drill-evals.mjs <sketches/console> [--shots]
// Trimmed sweep (a full one overruns a 600 s command): the key states (suites list, suite page, run page, gate dialog) at
// every width (1600, 1280, 760, 375) x theme; every other state at 1280 light; the list, run page, gate dialog, case
// history (128-char id), the 1,000-case run and the E2 case drawer also at 375 light. Each leg checks page errors,
// horizontal overflow, clipped boxes and that no two cells' painted text intersects in one table row (as drill-agents).
// One Chromium; each leg opens one page and closes it after its shot (memory cap on the owner's Mac).
// Writes drill-evals-results.json and, with --shots, shots/evals-<variant>-<screen>-<state>-<width>-<theme>.png:
// full-page captures (the app's scroll container unrolled) except where a drawer or dialog is open (viewport captures).
// SHOTS_ONLY=<screen> shoots one screen (every leg is still swept); WIDTHS=1280,375 limits the widths; VARIANTS=e1.
const { chromium } = await import(process.env.PW_CORE || 'playwright-core');
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const DIR = process.argv[2]; const SHOTS = process.argv.includes('--shots');
const SHOTS_ONLY = process.env.SHOTS_ONLY || '';
const VIEW = Object.fromEntries(Object.entries({ 1600: 1000, 1280: 800, 760: 800, 375: 812 }).filter(([w]) => !process.env.WIDTHS || process.env.WIDTHS.split(',').includes(w)));
const VARIANTS = (process.env.VARIANTS || 'e1,e2').split(',');
const AXE = process.env.AXE ? readFileSync(process.env.AXE, 'utf8') : null;
const file = 'file://' + join(DIR, 'variant-a.html');
const EV = '#/p/support-bot/evals'; const SU = EV + '/support-replies';
const JA = encodeURIComponent('locale/ja/返品 📦 after 30 days');
const H = (v) => ({
  list: EV,
  suite: SU,
  trend: SU + (v === 'e2' ? '?tab=trend' : ''),
  'trend-table': SU + (v === 'e2' ? '?tab=trend&tbl=1' : '?tbl=1'),
  versions: SU + (v === 'e2' ? '?tab=versions' : ''),
  dense: EV + '/triage-routing?range=90' + (v === 'e2' ? '&tab=trend' : ''),
  nogate: EV + '/retrieval-kb',
  run: SU + '/runs/RUN0',
  'run-failing': SU + '/runs/RUN0?failing=1',
  'run-case': SU + '/runs/RUN0?case=' + JA,
  'run-pass': SU + '/runs/RUNB',
  'run-none': EV + '/retrieval-kb/runs/RUNK',
  run1k: EV + '/triage-routing/runs/er_tr0',
  case: SU + '/cases',
  'case-emoji': SU + '/cases?id=' + JA,
  'nf-suite': EV + '/ghost-suite',
  'nf-run': SU + '/runs/er_missing',
  runs: '#/p/support-bot/runs?eval=1',
  'runs-hidden': '#/p/support-bot/runs',
  errors: '#/p/support-bot/errors',
  audit: '#/admin/audit',
  project: '#/admin/projects/support-bot',
  system: '#/admin/system',
  agent: '#/p/support-bot/agents/support-bot',
  'agent-version': v === 'e1' ? '#/p/support-bot/agents/support-bot/versions/6' : '#/p/support-bot/agents/support-bot/versions/6',
});
const LEGS = [
  ['list', ['normal', 'empty', 'loading', 'error', 'ev-deleted']],
  ['suite', ['normal', 'loading', 'error', 'ev-gate-noagent', 'ev-gate', 'ev-gate-invalid', 'ev-gate-tested', 'ev-gate-clear', 'ev-gate-412', 'ev-gate-first', 'ev-gate-first-412', 'ev-gate-saving', 'ev-gate-saved', 'ev-gate-cleared', 'ev-delete', 'ev-delete-412']],
  ['trend', ['normal', 'ev-trend-one']], ['trend-table', ['normal']], ['versions', ['normal']], ['dense', ['normal']],
  ['nogate', ['normal', 'ev-gate-first']],
  ['run', ['normal', 'loading', 'error', 'ev-run-nobase', 'ev-run-old', 'ev-run-xproj']],
  ['run-failing', ['normal']], ['run-case', ['normal']], ['run-pass', ['normal']], ['run-none', ['normal']], ['run1k', ['normal']],
  ['case', ['normal', 'ev-case-one']], ['case-emoji', ['normal']], ['nf-suite', ['normal']], ['nf-run', ['normal']],
  ['runs', ['normal']], ['runs-hidden', ['normal', 'ev-only', 'ev-runs-cap']], ['errors', ['normal']], ['audit', ['normal']],
  ['project', ['normal', 'ev-delete-project', 'ev-new-key']], ['system', ['normal', 'ev-purge', 'ev-purge-off', 'ev-purge-err']],
  ['agent', ['normal']], ['agent-version', ['normal']],
];
const MEMBER = [['list', 'normal'], ['suite', 'normal'], ['run', 'normal']];
const KEY = new Set(['list|normal', 'suite|normal', 'run|normal', 'suite|ev-gate']); // every width x theme
// every dialog state at every width (light): footer in view, labels not squeezed
const DIALOGS = new Set(['suite|ev-gate', 'suite|ev-gate-tested', 'suite|ev-gate-invalid', 'suite|ev-gate-412', 'suite|ev-gate-first', 'suite|ev-gate-first-412', 'suite|ev-gate-clear', 'suite|ev-gate-saving', 'nogate|ev-gate-first', 'suite|ev-delete', 'suite|ev-delete-412', 'project|ev-delete-project', 'project|ev-new-key']);
const AT375 = new Set([...KEY, 'suite|ev-gate-tested', 'case|normal', 'run1k|normal', 'run-case|normal', 'list|empty', 'trend|normal', 'dense|normal', 'system|ev-purge-err']);
// SCREENS=system,list sweeps only those screens (a re-run after a change to them)
const SCREENS = process.env.SCREENS ? new Set(process.env.SCREENS.split(',')) : null;
const AXE_KEYS = new Set(['list|normal', 'list|empty', 'list|error', 'suite|normal', 'suite|ev-gate', 'suite|ev-gate-invalid', 'suite|ev-gate-tested', 'trend|normal', 'run|normal', 'run-case|normal', 'case|normal', 'nf-suite|normal', 'runs-hidden|normal', 'system|ev-purge-off', 'agent|normal']);
const sweep = () => {
  const vw = document.documentElement.clientWidth; const out = [];
  const scrolls = (el) => { for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) { const s = getComputedStyle(p); if (['auto', 'scroll', 'hidden', 'clip'].includes(s.overflowX)) return true; } return false; };
  for (const el of document.querySelectorAll('body *')) {
    const s = getComputedStyle(el); if (s.visibility === 'hidden' || s.display === 'none' || s.position === 'fixed') continue;
    const r = el.getBoundingClientRect(); if (!r.width || !r.height) continue;
    if ((r.right > vw + 1 || r.left < -1) && !scrolls(el) && !el.closest('.sr-only')) out.push(`${el.tagName.toLowerCase()}.${[...el.classList].join('.')} [${Math.round(r.left)},${Math.round(r.right)}]`);
  }
  const intr = [...document.querySelectorAll('.ev-gate, .ev-gate-line, .ev-tr-f, .ev-legend, .ev-xl, .ev-case-f, .ev-g-row, .ev-g-grid, .ev-g-test, .ev-strip, .a-stats, .kvs, .dlg-body, .dlg-foot, .callout, .detail-head, .a-head, .ev-tabs')].filter((el) => el.getClientRects().length && el.scrollWidth > el.clientWidth + 1).map((el) => `${[...el.classList].join('.')} ${el.scrollWidth}>${el.clientWidth}`);
  const textBox = (cell) => {
    const boxes = []; const tw = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
    for (let t = tw.nextNode(); t; t = tw.nextNode()) {
      if (!t.textContent.trim() || t.parentElement.closest('.sr-only')) continue;
      const rg = document.createRange(); rg.selectNodeContents(t);
      for (const r0 of rg.getClientRects()) {
        let r = { l: r0.left, r: r0.right, t: r0.top, b: r0.bottom };
        for (let p = t.parentElement; p && p !== cell.parentElement; p = p.parentElement) { if (getComputedStyle(p).overflowX !== 'visible') { const c = p.getBoundingClientRect(); r = { l: Math.max(r.l, c.left), r: Math.min(r.r, c.right), t: Math.max(r.t, c.top), b: Math.min(r.b, c.bottom) }; } }
        if (r.r - r.l > 0.5 && r.b - r.t > 0.5) boxes.push(r);
      }
    }
    return boxes;
  };
  const overlap = [];
  for (const tr of document.querySelectorAll('tr')) {
    if (!tr.getClientRects().length) continue;
    const cells = [...tr.cells].map((c) => [c, textBox(c)]);
    for (let i = 0; i < cells.length; i++) for (let j = i + 1; j < cells.length; j++) for (const a of cells[i][1]) for (const b of cells[j][1]) {
      if (Math.min(a.r, b.r) - Math.max(a.l, b.l) > 1 && Math.min(a.b, b.b) - Math.max(a.t, b.t) > 1) overlap.push(`${tr.closest('table').className} row ${tr.rowIndex}: cell ${i} × ${j} (${cells[i][0].textContent.trim().slice(0, 30)} | ${cells[j][0].textContent.trim().slice(0, 20)})`);
    }
  }
  // dialogs: every footer button inside the viewport and the dialog box, at the top and after scrolling the dialog to
  // its end; no label / legend / radio label wraps past 2 lines at >= 760 px (a squeezed form column reads word by word)
  const dlgIssues = [];
  const dlg = document.querySelector('.dlg');
  if (dlg) {
    const inView = (tag) => { const d = dlg.getBoundingClientRect(); for (const b of dlg.querySelectorAll('.dlg-foot button')) { const r = b.getBoundingClientRect(); if (r.top < Math.max(0, d.top) - 1 || r.bottom > Math.min(innerHeight, d.bottom) + 1 || r.left < -1 || r.right > vw + 1) dlgIssues.push(`${tag}: "${b.textContent.trim()}" at y ${Math.round(r.top)}-${Math.round(r.bottom)} (viewport ${innerHeight})`); } };
    inView('top'); const st0 = dlg.scrollTop; dlg.scrollTop = dlg.scrollHeight; inView('scrolled'); dlg.scrollTop = st0;
    if (vw >= 760) for (const l of dlg.querySelectorAll('label, legend')) {
      const tops = new Set(); const tw = document.createTreeWalker(l, NodeFilter.SHOW_TEXT);
      for (let t = tw.nextNode(); t; t = tw.nextNode()) { if (!t.textContent.trim() || t.parentElement.closest('.block, .field-hint, select, option, .sr-only') !== null && t.parentElement.closest('.block, .field-hint, select, option, .sr-only') !== l) continue; const rg = document.createRange(); rg.selectNodeContents(t); for (const r of rg.getClientRects()) if (r.width > 0.5) tops.add(Math.round(r.top / 6)); }
      if (tops.size > 2) dlgIssues.push(`label wraps to ${tops.size} lines: "${l.textContent.trim().slice(0, 40)}"`);
    }
  }
  // cards: the E1 score-means card is gone; at >= 1280 a stats card may not leave more than half its width empty
  const emptyCard = [];
  if (document.querySelector('.ev-stats')) emptyCard.push('.ev-stats present');
  if (vw >= 1280) for (const c of document.querySelectorAll('.a-content .a-stats')) { const cr = c.getBoundingClientRect(); const used = [...c.children].reduce((a, k) => a + k.getBoundingClientRect().width, 0); if (used < cr.width * 0.5 && c.children.length < 4) emptyCard.push(`a-stats uses ${Math.round(used)} of ${Math.round(cr.width)} px`); }
  // a dialog's result or error block (E2 test result, field errors, 412 callouts) must sit wholly inside the visible
  // dialog area: below the header (or the dialog's top once the header scrolled away), above the footer's top edge
  const dlgBlock = (() => {
    if (!dlg) return [];
    const d = dlg.getBoundingClientRect(); const head = dlg.querySelector('.dlg-head'); const foot = dlg.querySelector('.dlg-foot');
    const top = Math.max(d.top, 0, head ? head.getBoundingClientRect().bottom : d.top); const bottom = Math.min(d.bottom, innerHeight, foot ? foot.getBoundingClientRect().top : d.bottom);
    return [...dlg.querySelectorAll('.ev-g-res, .callout[role="alert"]')].map((b) => { const r = b.getBoundingClientRect(); return r.top < top - 1 || r.bottom > bottom + 1 ? `"${b.textContent.trim().slice(0, 40)}" y ${Math.round(r.top)}-${Math.round(r.bottom)} outside ${Math.round(top)}-${Math.round(bottom)}` : null; }).filter(Boolean);
  })();
  const evNav = [...document.querySelectorAll('.a-nav-item')].filter((a) => /\/evals$/.test(a.getAttribute('href') || ''));
  const navLater = evNav.length !== 1 ? [`${evNav.length} Evals nav items`] : evNav[0].querySelector('.later-tag') ? ['Evals nav item still marked Later'] : [];
  return { docOverflow: document.documentElement.scrollWidth - vw, items: out.slice(0, 5), count: out.length, intrusion: intr.slice(0, 5), overlap: [...new Set(overlap)].slice(0, 5), dialog: dlgIssues.slice(0, 6), emptyCard, dlgBlock, navLater };
};
const measure = () => {
  const sc = document.querySelector('.a-content'); const top = (el) => (el ? Math.round(el.getBoundingClientRect().top + (sc ? sc.scrollTop : 0)) : null);
  return { gateY: top(document.querySelector('.ev-gate, .ev-gate-line')), trendY: top(document.querySelector('.ev-chart')), runsY: top(document.querySelector('.ev-runs')), casesY: top(document.querySelector('.ev-cases')), pageHeight: Math.max(document.documentElement.scrollHeight, sc ? sc.scrollHeight + sc.getBoundingClientRect().top : 0) };
};
const UNROLL = 'html,body,#app{height:auto!important;min-height:0!important;overflow:visible!important}.a-shell,.a-main{height:auto!important;min-height:0!important;overflow:visible!important}.a-content{overflow:visible!important;height:auto!important;flex:none!important}';
const browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}) });
if (SHOTS) mkdirSync(join(DIR, 'shots'), { recursive: true });
const R = { checks: 0, failures: [], measure: {}, clicks: {}, axeRuns: 0, axe: [], shots: [] }; let n = 0;
for (const v of VARIANTS) for (const [w, h] of Object.entries(VIEW)) for (const theme of ['light', 'dark']) {
  const ctx = await browser.newContext({ viewport: { width: Number(w), height: h } });
  const errs = [];
  const p0 = await ctx.newPage(); await p0.goto(file + '#/p/support-bot/evals'); await p0.waitForTimeout(150);
  const IDS = await p0.evaluate(() => ({ RUN0: SKC8.SUP[0].id, RUNB: SKC8.SUP[2].id, RUNK: SKC8.helpers.RK[0].id })); await p0.close();
  const fill = (hh) => hh.replace('RUN0', IDS.RUN0).replace('RUNB', IDS.RUNB).replace('RUNK', IDS.RUNK);
  const legs = [...LEGS.flatMap(([nm, ss]) => ss.map((s) => ['admin', s, nm])), ...MEMBER.map(([nm, s]) => ['member', s, nm]), ['local', 'normal', 'suite']];
  for (const [role, state, nm] of legs) {
    const k = `${nm}|${state}`; const light = theme === 'light';
    const run = role === 'admin' && (KEY.has(k) || (light && DIALOGS.has(k))) ? true : light && (w === '1280' || (w === '375' && role === 'admin' && AT375.has(k)));
    if (!run || (SCREENS && !SCREENS.has(nm))) continue;
    const page = await ctx.newPage(); page.on('pageerror', (x) => errs.push(`${nm}|${state}: ${String(x)}`));
    const q = new URLSearchParams({ n: ++n, theme, v8: v, ...(state !== 'normal' ? { state } : {}), ...(role !== 'admin' ? { role } : {}) });
    await page.goto(`${file}?${q}${fill(H(v)[nm])}`); await page.waitForTimeout(260);
    const r = await page.evaluate(sweep); R.checks++;
    if (r.docOverflow > 0 || r.count || r.intrusion.length || r.overlap.length || r.dialog.length || r.emptyCard.length || r.dlgBlock.length || r.navLater.length) R.failures.push({ v, w, theme, nm, role, state, ...r });
    if (role === 'admin' && state === 'normal' && light && ['suite', 'run'].includes(nm)) R.measure[`${v}|${w}|${nm}`] = await page.evaluate(measure);
    if (AXE && w === '1280' && light && (role === 'admin' ? AXE_KEYS.has(k) : state === 'normal' && nm === 'suite')) {
      await page.addScriptTag({ content: AXE });
      const a = await page.evaluate(async () => { const r = await window.axe.run({ exclude: [['.sk-strip']] }, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] } }); return r.violations.map((x) => ({ id: x.id, impact: x.impact, n: x.nodes.length, t: x.nodes[0]?.target.join(' ') })); });
      R.axeRuns++; for (const x of a) R.axe.push({ v, theme, nm, role, state, ...x });
    }
    if (SHOTS && (!SHOTS_ONLY || SHOTS_ONLY === nm)) {
      const overlay = await page.evaluate(() => !!document.querySelector('.dlg-backdrop, .a-drawer, .ev-split.has-detail .ev-detail[style], .ev-split.has-detail') && (!!document.querySelector('.dlg-backdrop') || innerWidth < 1100));
      const f = `evals-${v}-${nm}-${role !== 'admin' ? role + '-' : ''}${state}-${w}-${theme}.png`;
      if (!overlay) await page.addStyleTag({ content: UNROLL });
      await page.waitForTimeout(60); await page.screenshot({ path: join(DIR, 'shots', f), fullPage: !overlay }); R.shots.push(f);
    }
    await page.close();
  }
  // clicks from the suites list to the newest failing run's first failing case history, through the real controls
  if (theme === 'light' && w === '1280') {
    const page = await ctx.newPage();
    await page.goto(`${file}?n=${++n}&v8=${v}#/p/support-bot/evals`); await page.waitForTimeout(150); let clicks = 0;
    const click = async (sel) => { await page.click(sel); clicks++; await page.waitForTimeout(150); };
    await click('.ev-suites a[href$="/evals/support-replies"]');
    await click('.ev-runs tbody tr:first-child a.link');
    const atRun = clicks;
    if (v === 'e1') await click('.ev-cases tbody tr:first-child'); else { await click('.ev-cases tbody tr:nth-child(2)'); await click('.ev-detail a:has-text("Full case history")'); }
    R.clicks[v] = { listToRun: atRun, listToCaseHistory: clicks, done: await page.evaluate(() => !!document.querySelector('.ev-chist')) };
    await page.close();
  }
  if (errs.length) R.failures.push({ v, w, theme, pageErrors: errs.slice(0, 3) });
  await ctx.close();
}
await browser.close();
writeFileSync(join(DIR, 'drill-evals-results.json'), JSON.stringify(R, null, 1));
console.log(JSON.stringify({ checks: R.checks, failures: R.failures.length, first: R.failures.slice(0, 10), measure: R.measure, clicks: R.clicks, axeRuns: R.axeRuns, axe: R.axe.slice(0, 20), axeTotal: R.axe.length, shots: R.shots.length }, null, 1));
