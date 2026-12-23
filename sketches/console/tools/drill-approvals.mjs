// Phase 6 (stage 6.0) drill for the approvals screens of variant A, sub-variants A1 (list + drawer) and A2 (inline expand).
//   PW_CORE=<playwright-core/index.mjs> [AXE=<axe.min.js>] node tools/drill-approvals.mjs <sketches/console> [--shots]
// Per variant: every approvals state × admin/member (+ logins off) at 1280 and 375 light, and the inbox's key states at
// every width (1600, 1280, 760, 375) × theme, are swept for page
// errors, horizontal overflow and clipped boxes (as drill-budgets.mjs); plus the run page / peek, System and the webhook
// events on Budgets. Measures rows of the waiting list fully visible in the first viewport (collapsed and with the first
// row opened), the history heading's document y, page height, and the clicks from the inbox to a decision (scripted).
// Writes drill-approvals-results.json and, with --shots, shots/a6-<variant>-<screen>-<state>-<width>-<theme>.png:
// full-page captures (the app's scroll container unrolled) except where a drawer or dialog is open (viewport captures).
const { chromium } = await import(process.env.PW_CORE || 'playwright-core');
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const DIR = process.argv[2]; const SHOTS = process.argv.includes('--shots');
// SHOTS_ONLY=<screen> re-shoots one screen (e.g. inbox) while every leg is still swept; WIDTHS=1280,375 limits the widths
const SHOTS_ONLY = process.env.SHOTS_ONLY || '';
const VIEW = Object.fromEntries(Object.entries({ 1600: 1000, 1280: 800, 760: 800, 375: 812 }).filter(([w]) => !process.env.WIDTHS || process.env.WIDTHS.split(',').includes(w)));
const AXE = process.env.AXE ? readFileSync(process.env.AXE, 'utf8') : null;
const file = 'file://' + join(DIR, 'variant-a.html');
const INBOX = '#/p/support-bot/approvals';
const STATES = ['normal', 'ap-one', 'ap-x-1', 'ap-x-redacted', 'ap-x-cut', 'ap-x-gone', 'ap-approve', 'ap-approving', 'ap-approve-done', 'ap-deny', 'ap-deny-busy', 'ap-edit', 'ap-edit-invalid', 'ap-edit-notobj', 'ap-edit-big', 'ap-edit-secret', 'ap-race', 'ap-expired-open', 'ap-cancelled', 'ap-gone-decided', 'ap-busy', 'ap-pend-empty', 'ap-hist-empty', 'empty', 'loading', 'error'];
const MEMBER = ['normal', 'ap-x-redacted'];
const OTHER = [
  ['trace', '#/p/support-bot/runs/FEAT?span=SEND', ['ap-waiting', 'ap-r-approved', 'ap-r-edited', 'ap-r-denied', 'ap-r-toolate', 'ap-r-expired', 'ap-r-cancelled']],
  ['peek', '#/p/support-bot/runs?run=FEAT', ['ap-waiting']],
  ['system', '#/admin/system', ['normal', 'ap-polls-full']],
  ['events', '#/p/support-bot/budgets', ['normal', 'ap-ev-both', 'ap-ev-none', 'ap-ev-saving', 'ap-ev-saved', 'b-no-webhook']],
];
const AXE_STATES = new Set(['normal', 'ap-x-1', 'ap-x-redacted', 'ap-x-gone', 'ap-approve', 'ap-deny', 'ap-edit-secret', 'ap-race', 'ap-busy', 'empty', 'error', 'ap-waiting', 'ap-r-toolate', 'ap-polls-full', 'ap-ev-none']);
const SHOT_INBOX = new Set(['normal', 'ap-one', 'ap-x-1', 'ap-x-redacted', 'ap-x-cut', 'ap-x-gone', 'ap-approve', 'ap-approving', 'ap-approve-done', 'ap-deny', 'ap-edit', 'ap-edit-invalid', 'ap-edit-notobj', 'ap-edit-big', 'ap-edit-secret', 'ap-race', 'ap-expired-open', 'ap-cancelled', 'ap-gone-decided', 'ap-busy', 'ap-pend-empty', 'ap-hist-empty', 'empty', 'loading', 'error']);
const KEY = new Set(['normal', 'ap-x-1', 'ap-approve']); // swept at every width × theme
const SHOT_375 = new Set(['normal', 'ap-x-1', 'ap-approve']); // list, drawer / expanded row, a decision dialog
const sweep = () => {
  const vw = document.documentElement.clientWidth; const out = [];
  const scrolls = (el) => { for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) { const s = getComputedStyle(p); if (['auto', 'scroll', 'hidden', 'clip'].includes(s.overflowX)) return true; } return false; };
  for (const el of document.querySelectorAll('body *')) {
    const s = getComputedStyle(el); if (s.visibility === 'hidden' || s.display === 'none' || s.position === 'fixed') continue;
    const r = el.getBoundingClientRect(); if (!r.width || !r.height) continue;
    if ((r.right > vw + 1 || r.left < -1) && !scrolls(el) && !el.closest('.sr-only')) out.push(`${el.tagName.toLowerCase()}.${[...el.classList].join('.')} [${Math.round(r.left)},${Math.round(r.right)}]`);
  }
  const intr = [...document.querySelectorAll('.ap-x-body, .ap-args-h, .ap-act, .ap-kvs, .ap-notes, .ap-ev, .ap-runnote, .ap-notice, .dlg-body, .dlg-foot, .callout, .detail-head, .a-head')].filter((el) => el.getClientRects().length && el.scrollWidth > el.clientWidth + 1).map((el) => `${[...el.classList].join('.')} ${el.scrollWidth}>${el.clientWidth}`);
  // overlap: in every table row, the painted text of one cell (clipped by its overflow-hiding ancestors) must not intersect another cell's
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
  const vh = window.innerHeight; const sc = document.querySelector('.a-content');
  const rows = [...document.querySelectorAll('.ap-tbl tbody tr:not(.ap-x)')];
  const drawer = document.querySelector('.ap-drawer'); const dl = drawer ? drawer.getBoundingClientRect().left : Infinity;
  const vis = rows.filter((r) => { const b = r.getBoundingClientRect(); return b.top >= 0 && b.bottom <= vh; }).length;
  const uncovered = rows.filter((r) => { const b = r.getBoundingClientRect(); const name = r.querySelector('.c-name'); const nb = name ? name.getBoundingClientRect() : b; return b.top >= 0 && b.bottom <= vh && nb.right <= dl; }).length;
  const h = document.getElementById('ap-h-hist'); const top = (el) => (el ? Math.round(el.getBoundingClientRect().top + (sc ? sc.scrollTop : 0)) : null);
  const args = document.querySelector('.ap-pre'); const act = document.querySelector('.ap-act .btn-primary');
  return { rows: rows.length, rowsVisible: vis, rowsVisibleUncovered: uncovered, historyY: top(h), argsInView: args ? args.getBoundingClientRect().bottom <= vh : null, approveInView: act ? act.getBoundingClientRect().bottom <= vh : null, pageHeight: Math.max(document.documentElement.scrollHeight, sc ? sc.scrollHeight + (sc.getBoundingClientRect().top) : 0) };
};
const UNROLL = 'html,body,#app{height:auto!important;min-height:0!important;overflow:visible!important}.a-shell,.a-main{height:auto!important;min-height:0!important;overflow:visible!important}.a-content{overflow:visible!important;height:auto!important;flex:none!important}';
const browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}) });
if (SHOTS) mkdirSync(join(DIR, 'shots'), { recursive: true });
const R = { checks: 0, failures: [], measure: {}, clicks: {}, axeRuns: 0, axe: [], shots: [] }; let n = 0;
for (const v of ['a1', 'a2']) for (const [w, h] of Object.entries(VIEW)) for (const theme of ['light', 'dark']) {
  const ctx = await browser.newContext({ viewport: { width: Number(w), height: h } }); const page = await ctx.newPage();
  const errs = []; page.on('pageerror', (x) => errs.push(String(x)));
  await page.goto(file + '#/p/support-bot/runs'); const F = await page.evaluate(() => window.SK.FEATURED);
  const SEND = await page.evaluate((f) => window.SK.spans.find((s) => s.run_id === f && s.kind === 'tool' && s.attrs.tool === 'send_email').span_id, F);
  const legs = [...STATES.map((s) => ['admin', s, INBOX, 'inbox']), ...MEMBER.map((s) => ['member', s, INBOX, 'inbox']), ['local', 'normal', INBOX, 'inbox'], ['member', 'normal', '#/p/support-bot/budgets', 'events'], ...OTHER.flatMap(([nm, hash, ss]) => ss.map((s) => ['admin', s, hash, nm]))];
  // trimmed sweep: every leg at 1280 and 375 light; the other width × theme pairs sweep the inbox's key states only
  const fullSweep = theme === 'light' && (w === '1280' || w === '375');
  for (const [role, state, hash0, nm] of legs) {
    if (!fullSweep && !(nm === 'inbox' && role === 'admin' && KEY.has(state))) continue;
    const q = new URLSearchParams({ n: ++n, theme, v6: v, ...(state !== 'normal' ? { state } : {}), ...(role !== 'admin' ? { role } : {}) });
    await page.goto(`${file}?${q}${hash0.replace('FEAT', F).replace('SEND', SEND)}`); await page.waitForTimeout(220);
    const r = await page.evaluate(sweep); R.checks++;
    if (r.docOverflow > 0 || r.count || r.intrusion.length || r.overlap.length) R.failures.push({ v, w, theme, nm, role, state, ...r });
    if (nm === 'inbox' && role === 'admin' && ['normal', 'ap-x-1'].includes(state) && theme === 'light') R.measure[`${v}|${w}|${state}`] = await page.evaluate(measure);
    if (AXE && w === '1280' && (role === 'admin' ? AXE_STATES.has(state) : state === 'normal')) {
      if (!(await page.evaluate(() => !!window.axe))) await page.addScriptTag({ content: AXE });
      const a = await page.evaluate(async () => { const r = await window.axe.run({ exclude: [['.sk-strip']] }, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] } }); return r.violations.map((x) => ({ id: x.id, impact: x.impact, n: x.nodes.length, t: x.nodes[0]?.target.join(' ') })); });
      R.axeRuns++; for (const x of a) R.axe.push({ v, theme, nm, role, state, ...x });
    }
    const overlay = await page.evaluate(() => !!document.querySelector('.dlg-backdrop, .a-drawer'));
    const light = theme === 'light'; const at1280 = w === '1280' && light; const at375 = w === '375' && light;
    const shot = SHOTS && (!SHOTS_ONLY || SHOTS_ONLY === nm) && (nm === 'inbox'
      ? (role === 'admin' ? (state === 'normal' || (SHOT_INBOX.has(state) && at1280) || (SHOT_375.has(state) && at375)) : at1280)
      : (at1280 && (role === 'admin' || nm === 'events')) || (at375 && ['ap-waiting', 'ap-polls-full', 'ap-ev-none'].includes(state)));
    if (shot) {
      const f = `a6-${v}-${nm}-${role !== 'admin' ? role + '-' : ''}${state}-${w}-${theme}.png`;
      const full = !overlay && nm !== 'trace';
      if (full) await page.addStyleTag({ content: UNROLL });
      await page.waitForTimeout(60); await page.screenshot({ path: join(DIR, 'shots', f), fullPage: full }); R.shots.push(f);
    }
  }
  // clicks from the inbox to a decision, driven through the real controls (admin, first row)
  if (theme === 'light' && w === '1280') {
    const path = async (kind) => {
      await page.goto(`${file}?n=${++n}&v6=${v}${INBOX}`); await page.waitForTimeout(150); let clicks = 0;
      const click = async (sel) => { await page.click(sel); clicks++; await page.waitForTimeout(120); };
      if (v === 'a1') await click('tr[data-ap="ap-1"]'); else await click('[data-action="ap-toggle"][data-ap="ap-1"]');
      if (kind === 'approve') { await click(v === 'a1' ? '[data-action="ap-approve"][data-ap="ap-1"]' : '[data-action="ap-approve-now"][data-ap="ap-1"]'); if (v === 'a1') await click('[data-action="ap-approve-ok"]'); return { clicks, done: await page.evaluate(() => /Approved issue_refund/.test(document.body.innerText)) }; }
      if (kind === 'deny') { await click('[data-action="ap-deny"][data-ap="ap-1"]'); await click('[data-action="ap-deny-ok"]'); return { clicks, done: true }; }
      await click('[data-action="ap-edit"][data-ap="ap-1"]'); await click('[data-action="ap-edit-ok"]'); return { clicks, done: true, typing: 'plus the edit' };
    };
    R.clicks[v] = { approve: await path('approve'), deny: await path('deny'), edit: await path('edit') };
  }
  if (errs.length) R.failures.push({ v, w, theme, pageErrors: errs.slice(0, 3) });
  await ctx.close();
}
await browser.close();
writeFileSync(join(DIR, 'drill-approvals-results.json'), JSON.stringify(R, null, 1));
console.log(JSON.stringify({ checks: R.checks, failures: R.failures.length, first: R.failures.slice(0, 8), measure: R.measure, clicks: R.clicks, axeRuns: R.axeRuns, axe: R.axe.slice(0, 20), axeTotal: R.axe.length, shots: R.shots.length }, null, 1));
