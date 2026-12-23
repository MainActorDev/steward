// Phase 7 (stage 7.0) drill for the agents screens of variant A, sub-variants A1 (tabs + pages) and A2 (one page + drawer).
//   PW_CORE=<playwright-core/index.mjs> [AXE=<axe.min.js>] node tools/drill-agents.mjs <sketches/console> [--shots]
// Trimmed sweep (a full one overruns a 600 s command): the key states (agents list, agent page, version detail, diff, the
// move-alias dialog) at every width (1600, 1280, 760, 375) × theme; every other state at 1280 light; the list, agent page,
// version, diff and the two dialogs also at 375 light. Each leg checks page errors, horizontal overflow, clipped boxes and
// that no two cells' painted text intersects in one table row (as drill-approvals.mjs). Measures, per variant, where the
// aliases and the versions table start, the page height, and the clicks from the agents list to a diff (scripted).
// Writes drill-agents-results.json and, with --shots, shots/agents-<variant>-<screen>-<state>-<width>-<theme>.png:
// full-page captures (the app's scroll container unrolled) except where a drawer or dialog is open (viewport captures).
// SHOTS_ONLY=<screen> re-shoots one screen (every leg is still swept); WIDTHS=1280,375 limits the widths; VARIANTS=a1.
const { chromium } = await import(process.env.PW_CORE || 'playwright-core');
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const DIR = process.argv[2]; const SHOTS = process.argv.includes('--shots');
const SHOTS_ONLY = process.env.SHOTS_ONLY || '';
const VIEW = Object.fromEntries(Object.entries({ 1600: 1000, 1280: 800, 760: 800, 375: 812 }).filter(([w]) => !process.env.WIDTHS || process.env.WIDTHS.split(',').includes(w)));
const VARIANTS = (process.env.VARIANTS || 'a1,a2').split(',');
const AXE = process.env.AXE ? readFileSync(process.env.AXE, 'utf8') : null;
const file = 'file://' + join(DIR, 'variant-a.html');
const AG = '#/p/support-bot/agents/support-bot';
const H = (v) => ({
  list: '#/p/support-bot/agents',
  agent: AG,
  aliases: AG + '?tab=aliases',
  history: v === 'a1' ? AG + '?tab=history&alias=prod' : AG + '?hist=prod',
  version: v === 'a1' ? AG + '/versions/7' : AG + '?ver=7',
  diff: v === 'a1' ? AG + '/versions/7?compare=6' : AG + '?ver=7&compare=6',
  triage: '#/p/support-bot/agents/triage',
  'nf-agent': '#/p/support-bot/agents/ghost',
  'nf-version': v === 'a1' ? AG + '/versions/99' : AG + '?ver=99',
  runs: '#/p/support-bot/runs',
  'runs-ver': '#/p/support-bot/runs?agent=refund-agent&ver=3',
  'runs-ver-empty': '#/p/support-bot/runs?agent=refund-agent&ver=1',
  peek: '#/p/support-bot/runs?run=FEAT',
  trace: '#/p/support-bot/runs/FEAT',
  audit: '#/admin/audit',
});
const LEGS = [
  ['list', ['normal', 'ag-one', 'empty', 'loading', 'error', 'ag-busy', 'ag-create-first']],
  ['agent', ['normal', 'loading', 'error', 'ag-no-aliases', 'ag-create', 'ag-create-invalid', 'ag-create-secret', 'ag-create-unchanged', 'ag-create-limit', 'ag-create-big', 'ag-create-busy', 'ag-created', 'ag-move', 'ag-move-busy', 'ag-move-race', 'ag-moved', 'ag-alias-new', 'ag-alias-limit']],
  ['aliases', ['normal']],
  ['history', ['normal', 'ag-hist-empty', 'ag-moved']],
  ['version', ['normal', 'loading', 'error']],
  ['diff', ['normal', 'ag-diff-same', 'ag-diff-big']],
  ['triage', ['normal']], ['nf-agent', ['normal']], ['nf-version', ['normal']],
  ['runs', ['normal']], ['runs-ver', ['normal']], ['runs-ver-empty', ['normal']],
  ['peek', ['normal', 'ag-run-fallback']], ['trace', ['normal', 'ag-run-fallback', 'ag-run-none', 'ag-run-text']], ['audit', ['normal']],
];
const MEMBER = [['list', 'normal'], ['agent', 'normal'], ['version', 'normal']];
const KEY = new Set(['list|normal', 'agent|normal', 'version|normal', 'diff|normal', 'agent|ag-move']); // every width × theme
const AT375 = new Set([...KEY, 'agent|ag-create', 'list|empty', 'trace|normal']);
const AXE_KEYS = new Set(['list|normal', 'list|empty', 'list|error', 'agent|normal', 'history|normal', 'version|normal', 'diff|normal', 'diff|ag-diff-big', 'agent|ag-create-secret', 'agent|ag-move', 'agent|ag-move-race', 'agent|ag-alias-limit', 'runs-ver|normal', 'trace|normal', 'nf-agent|normal']);
const sweep = () => {
  const vw = document.documentElement.clientWidth; const out = [];
  const scrolls = (el) => { for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) { const s = getComputedStyle(p); if (['auto', 'scroll', 'hidden', 'clip'].includes(s.overflowX)) return true; } return false; };
  for (const el of document.querySelectorAll('body *')) {
    const s = getComputedStyle(el); if (s.visibility === 'hidden' || s.display === 'none' || s.position === 'fixed') continue;
    const r = el.getBoundingClientRect(); if (!r.width || !r.height) continue;
    if ((r.right > vw + 1 || r.left < -1) && !scrolls(el) && !el.closest('.sr-only')) out.push(`${el.tagName.toLowerCase()}.${[...el.classList].join('.')} [${Math.round(r.left)},${Math.round(r.right)}]`);
  }
  const intr = [...document.querySelectorAll('.ag-kvs, .ag-fields, .ag-diff-h, .ag-v-act, .ag-al-foot, .ag-what, .ag-prow, .dlg-body, .dlg-foot, .callout, .detail-head, .a-head, .ag-tabs')].filter((el) => el.getClientRects().length && el.scrollWidth > el.clientWidth + 1).map((el) => `${[...el.classList].join('.')} ${el.scrollWidth}>${el.clientWidth}`);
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
  return { docOverflow: document.documentElement.scrollWidth - vw, items: out.slice(0, 5), count: out.length, intrusion: intr.slice(0, 5), overlap: [...new Set(overlap)].slice(0, 5) };
};
const measure = () => {
  const sc = document.querySelector('.a-content'); const top = (el) => (el ? Math.round(el.getBoundingClientRect().top + (sc ? sc.scrollTop : 0)) : null);
  const vh = window.innerHeight; const vrows = [...document.querySelectorAll('.ag-vers tbody tr')].filter((r) => { const b = r.getBoundingClientRect(); return b.top >= 0 && b.bottom <= vh; }).length;
  return { firstMoveY: top(document.querySelector('[data-action="ag-move"]')), versionsY: top(document.querySelector('.ag-vers')), versionRowsInView: vrows, pageHeight: Math.max(document.documentElement.scrollHeight, sc ? sc.scrollHeight + sc.getBoundingClientRect().top : 0) };
};
const UNROLL = 'html,body,#app{height:auto!important;min-height:0!important;overflow:visible!important}.a-shell,.a-main{height:auto!important;min-height:0!important;overflow:visible!important}.a-content{overflow:visible!important;height:auto!important;flex:none!important}';
const browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}) });
if (SHOTS) mkdirSync(join(DIR, 'shots'), { recursive: true });
const R = { checks: 0, failures: [], measure: {}, clicks: {}, axeRuns: 0, axe: [], shots: [] }; let n = 0;
for (const v of VARIANTS) for (const [w, h] of Object.entries(VIEW)) for (const theme of ['light', 'dark']) {
  const ctx = await browser.newContext({ viewport: { width: Number(w), height: h } }); const page = await ctx.newPage();
  const errs = []; page.on('pageerror', (x) => errs.push(String(x)));
  await page.goto(file + '#/p/support-bot/runs'); const F = await page.evaluate(() => window.SK.FEATURED);
  const legs = [...LEGS.flatMap(([nm, ss]) => ss.map((s) => ['admin', s, nm])), ...MEMBER.map(([nm, s]) => ['member', s, nm]), ['local', 'normal', 'agent']];
  for (const [role, state, nm] of legs) {
    const k = `${nm}|${state}`; const light = theme === 'light';
    const run = role === 'admin' && KEY.has(k) ? true : light && (w === '1280' || (w === '375' && role === 'admin' && AT375.has(k)));
    if (!run) continue;
    const q = new URLSearchParams({ n: ++n, theme, v7: v, ...(state !== 'normal' ? { state } : {}), ...(role !== 'admin' ? { role } : {}) });
    await page.goto(`${file}?${q}${H(v)[nm].replace('FEAT', F)}`); await page.waitForTimeout(240);
    const r = await page.evaluate(sweep); R.checks++;
    if (r.docOverflow > 0 || r.count || r.intrusion.length || r.overlap.length) R.failures.push({ v, w, theme, nm, role, state, ...r });
    if (role === 'admin' && state === 'normal' && light && ['agent', 'list'].includes(nm)) R.measure[`${v}|${w}|${nm}`] = await page.evaluate(measure);
    if (AXE && w === '1280' && light && (role === 'admin' ? AXE_KEYS.has(k) : state === 'normal' && nm === 'agent')) {
      if (!(await page.evaluate(() => !!window.axe))) await page.addScriptTag({ content: AXE });
      const a = await page.evaluate(async () => { const r = await window.axe.run({ exclude: [['.sk-strip']] }, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] } }); return r.violations.map((x) => ({ id: x.id, impact: x.impact, n: x.nodes.length, t: x.nodes[0]?.target.join(' ') })); });
      R.axeRuns++; for (const x of a) R.axe.push({ v, theme, nm, role, state, ...x });
    }
    if (SHOTS && (!SHOTS_ONLY || SHOTS_ONLY === nm)) {
      const overlay = await page.evaluate(() => !!document.querySelector('.dlg-backdrop, .a-drawer'));
      const f = `agents-${v}-${nm}-${role !== 'admin' ? role + '-' : ''}${state}-${w}-${theme}.png`;
      const full = !overlay && nm !== 'trace';
      if (full) await page.addStyleTag({ content: UNROLL });
      await page.waitForTimeout(60); await page.screenshot({ path: join(DIR, 'shots', f), fullPage: full }); R.shots.push(f);
    }
  }
  // clicks from the agents list to the v6 → v7 diff, through the real controls
  if (theme === 'light' && w === '1280') {
    await page.goto(`${file}?n=${++n}&v7=${v}#/p/support-bot/agents`); await page.waitForTimeout(150); let clicks = 0;
    const click = async (sel) => { await page.click(sel); clicks++; await page.waitForTimeout(150); };
    await click('.ag-list a[href$="/agents/support-bot"]');
    await click('.ag-vers a.link');
    await click('a.btn:has-text("Compare with")');
    R.clicks[v] = { listToDiff: clicks, done: await page.evaluate(() => !!document.querySelector('.ag-diff')) };
    await page.goto(`${file}?n=${++n}&v7=${v}#/p/support-bot/agents/support-bot`); await page.waitForTimeout(150); clicks = 0;
    if (v === 'a1') await click('#ag-t-aliases');
    await click('[data-action="ag-move"][data-alias="prod"]');
    R.clicks[v].agentToMoveDialog = clicks; R.clicks[v].moveDialogOpen = await page.evaluate(() => /Move prod/.test(document.querySelector('.dlg')?.innerText || ''));
  }
  if (errs.length) R.failures.push({ v, w, theme, pageErrors: errs.slice(0, 3) });
  await ctx.close();
}
await browser.close();
writeFileSync(join(DIR, 'drill-agents-results.json'), JSON.stringify(R, null, 1));
console.log(JSON.stringify({ checks: R.checks, failures: R.failures.length, first: R.failures.slice(0, 10), measure: R.measure, clicks: R.clicks, axeRuns: R.axeRuns, axe: R.axe.slice(0, 20), axeTotal: R.axe.length, shots: R.shots.length }, null, 1));
