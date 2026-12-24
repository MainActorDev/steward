// Stage 9.4 B2: S1/S2 parity, sketch (file://) vs the built app served by the Console (logins off) with the API reads
// of the compared section stubbed to the sketch's sample data. One Chromium, 2 pages. Writes shots + parity-b2.json.
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const WT = process.env.WT;
const OUT = process.env.OUT;
const require = createRequire(join(WT, 'console/web/package.json'));
const { chromium } = require('@playwright/test');
const SKETCH = `file://${join(WT, 'sketches/console/variant-a.html')}`;
const BUILT = 'http://localhost:7494';
mkdirSync(OUT, { recursive: true });

// in-page measures on one element: overlaps between text boxes of different leaf elements, clipped boxes, contrast
const MEASURE = (sel) => {
  const root = document.querySelector(sel); if (!root) return { missing: true };
  const parse = (c) => { const m = c.match(/rgba?\(([^)]+)\)/); if (!m) return [0, 0, 0, 0]; const v = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return [v[0], v[1], v[2], v[3] ?? 1]; };
  const lum = ([r, g, b]) => { const f = (x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const bgOf = (el) => { const stack = []; for (let e = el; e; e = e.parentElement) { const c = parse(getComputedStyle(e).backgroundColor); if (c[3] > 0) { stack.push(c); if (c[3] >= 1) break; } } let out = [255, 255, 255]; for (const c of stack.reverse()) out = out.map((v, i) => v * (1 - c[3]) + c[i] * c[3]); return out; };
  const leaves = [...root.querySelectorAll('*')].filter((e) => !e.closest('.sr, .sr-only') && !(e.closest('details:not([open])') && !e.closest('summary')) && [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden');
  const layer = (e) => { for (let x = e; x; x = x.parentElement) if (getComputedStyle(x).position === 'fixed') return x; return null; };
  const boxes = [];
  for (const e of leaves) for (const n of e.childNodes) if (n.nodeType === 3 && n.textContent.trim()) { const r = document.createRange(); r.selectNodeContents(n); let clip = null; for (let x = e; x && x !== root.parentElement; x = x.parentElement) { const st = getComputedStyle(x); if (['hidden', 'clip'].includes(st.overflowX)) { clip = x.getBoundingClientRect(); break; } }
    for (const b0 of r.getClientRects()) { const b = clip ? { left: Math.max(b0.left, clip.left), right: Math.min(b0.right, clip.right), top: Math.max(b0.top, clip.top), bottom: Math.min(b0.bottom, clip.bottom) } : b0; if (b.right - b.left > 0 && b.bottom - b.top > 0) boxes.push({ e, b }); } }
  let overlaps = 0; const ov = [];
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const a = boxes[i], c = boxes[j]; if (a.e === c.e || a.e.contains(c.e) || c.e.contains(a.e) || layer(a.e) !== layer(c.e)) continue;
    const w = Math.min(a.b.right, c.b.right) - Math.max(a.b.left, c.b.left), h = Math.min(a.b.bottom, c.b.bottom) - Math.max(a.b.top, c.b.top);
    if (w > 1 && h > 1) { overlaps++; if (ov.length < 5) ov.push(`${a.e.textContent.trim().slice(0, 30)} × ${c.e.textContent.trim().slice(0, 30)}`); }
  }
  let clipped = 0; const cl = [];
  for (const e of root.querySelectorAll('*')) {
    const s = getComputedStyle(e); if (!e.getClientRects().length) continue;
    if (e.closest('.sr, .sr-only')) continue; const hid = ['hidden', 'clip'].includes(s.overflowX); const ell = s.textOverflow === 'ellipsis';
    if (hid && e.scrollWidth > e.clientWidth + 1 && !(ell && (e.title || e.closest('[title]')))) { clipped++; if (cl.length < 5) cl.push(e.textContent.trim().slice(0, 40)); }
  }
  const rr = root.getBoundingClientRect(); const pageOverflow = document.scrollingElement.scrollWidth > innerWidth + 1;
  let minC = 99, low = 0; const lows = [];
  for (const e of leaves) { const s = getComputedStyle(e); const fg = parse(s.color); const bg = bgOf(e); const f = fg.slice(0, 3).map((v, i) => v * fg[3] + bg[i] * (1 - fg[3])); const L1 = lum(f), L2 = lum(bg); const ratio = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05); const size = parseFloat(s.fontSize); const large = size >= 24 || (size >= 18.66 && Number(s.fontWeight) >= 700); const need = large ? 3 : 4.5; if (ratio < minC) minC = ratio; if (ratio < need) { low++; if (lows.length < 5) lows.push(`${e.textContent.trim().slice(0, 25)} ${ratio.toFixed(2)}`); } }
  return { overlaps, ov, clipped, cl, pageOverflow, rightEdge: Math.round(rr.right), vw: innerWidth, minContrast: +minC.toFixed(2), lowContrast: low, lows, text: (window.__rowSel ? [...document.querySelectorAll(window.__rowSel)].map((x) => x.innerText).join('\n') : root.innerText) };
};

const norm = (t) => t.replace(/\t/g, '\n').replace(/https?:\/\/[^\s/]+/g, '<origin>').replace(/\b(\d+ (s|min|h|d) ago|just now|\d{4}-\d{2}-\d{2}[^\s]*)/g, '<rel>').split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);




const browser = await chromium.launch();
const probe = await browser.newPage();
await probe.goto(`${SKETCH}?v9=a#/admin/audit`); await probe.waitForTimeout(400);
const SKD = await probe.evaluate(() => ({ now: window.SK.NOW, audit: window.SK.audit, projects: window.SK.projects.map((p) => ({ id: p.id, name: p.name })), R: window.SK9 }));
await probe.close();
const shift = Date.now() - SKD.now; const T = (s) => new Date(Date.parse(s) + shift).toISOString();
const H = 3600e3, DAY = 24 * H, MIN = 60e3; const ago = (ms) => new Date(Date.now() - ms).toISOString();
const nameOf = (id) => SKD.projects.find((p) => p.id === id)?.name ?? id;
const R = SKD.R;
const OTLP = { enabled: true, caps: { spansPerDay: R.perCap, spansPerDayTotal: R.installCap, spansPerDayFloor: R.floor }, installToday: R.perProject.reduce((a, p) => a + p.spans, 0),
  projects: R.perProject.map((p, i) => ({ projectId: p.id, name: nameOf(p.id), spans: p.spans, rejectedInvalid: p.capHits || p.install ? 0 : p.rejected, rejectedMismatch: 0, rejectedProjectCap: p.capHits ? p.rejected : 0, rejectedInstallCap: p.install,
    costFallbacks: i === 0 ? R.today.fallbacks : 0, attrsTooDeep: 0, contentDropped: 0, sanitized: 0, waitingForRoot: p.waiting, waitingCostUsd: p.waitingCost })),
  rootSweep: { lastRun: ago(4 * MIN), lastError: null, waiting: null, lastPass: { repointed: 12, stillWaiting: 41 } }, decode: { workers: 2, limitMb: 256, queued: 0, queueFull: 0, outOfMemory: 0 } };
const PURGE = (st) => ({ waiting: null, projects: st === 'r-purge' || st === 'r-purge-err' ? [{ projectId: 'nightly-evals', name: 'Nightly evals', queuedAt: ago(18 * MIN), rowsLeft: 2_140_000, retrying: st === 'r-purge-err', state: 'deleting', lastError: st === 'r-purge-err' ? { at: ago(2 * MIN), code: 'DB_BUSY' } : null }] : [] });
const AUD = [
  { at: ago(2 * H), actorLabel: 'Ben Okafor <ben@example.org>', action: 'model_price_set', targetType: 'model', targetId: 'gpt-4o', detail: { model: 'gpt-4o', from: { inputPerMTok: 2.5, outputPerMTok: 10, cacheReadPerMTok: null, cacheWritePerMTok: null }, to: { inputPerMTok: 3, outputPerMTok: 10, cacheReadPerMTok: null, cacheWritePerMTok: null } } },
  { at: ago(3 * DAY), actorLabel: 'Ana Lima <ana@example.org>', action: 'key_created', targetType: 'key', targetId: 'a3f9e1c07b5d2864', detail: { label: 'serve (staging)', projectId: 'support-bot', scope: 'serve' } },
  { at: ago(4 * DAY), actorLabel: 'Ben Okafor <ben@example.org>', action: 'model_price_deleted', targetType: 'model', targetId: 'gpt-3.5-turbo', detail: { model: 'gpt-3.5-turbo', from: { inputPerMTok: 0.5, outputPerMTok: 1.5, cacheReadPerMTok: null, cacheWritePerMTok: null } } },
  { at: ago(9 * DAY), actorLabel: 'Ana Lima <ana@example.org>', action: 'model_prices_imported', targetType: 'model_prices', targetId: null, detail: { added: 12, changed: 3, skipped: 40 } },
];
const AUDIT = [...AUD, ...SKD.audit.map((a) => ({ ...a, at: T(a.at) }))].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).map((a, i) => ({ id: String(1000 - i), targetType: a.targetType ?? null, targetId: a.targetId || null, detail: a.detail ?? null, at: a.at, actorLabel: a.actorLabel, action: a.action }));
async function stub(page, state) {
  await page.route('**/api/**', async (route) => {
    const p = new URL(route.request().url()).pathname;
    if (p === '/api/system') { const r = await (await route.fetch()).json(); r.otlp = { ...OTLP, rootSweep: state === 'r-sys-jobsoff' ? { lastRun: null, lastError: null, waiting: 'jobs_off', lastPass: null } : OTLP.rootSweep }; r.projectPurge = PURGE(state); return route.fulfill(json(r)); }
    if (p === '/api/audit') return route.fulfill(json({ entries: AUDIT, next: null }));
    return route.fallback();
  });
}
const json = (b, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(b) });
const results = [];
async function leg(o) {
  const { name, state, width, theme, sketchHash, sketchState, role = 'admin', sel, builtPath, builtSel, act, rowSel, builtRowSel } = o;
  const ctxS = await browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor: 1 });
  const ps = await ctxS.newPage();
  await ps.goto(`${SKETCH}?v9=a&theme=${theme}&role=${role}${sketchState ? `&state=${sketchState}` : ''}${sketchHash}`);
  await ps.waitForTimeout(400);
  const ctxB = await browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor: 1 });
  await ctxB.addInitScript((t) => { localStorage.setItem('steward-theme', t); }, theme);
  const pb = await ctxB.newPage();
  await stub(pb, state, o);
  await pb.goto(`${BUILT}${builtPath}`);
  await pb.waitForTimeout(900);
  if (act) await act(pb);
  if (state === 'r-otlp-error') await pb.waitForSelector('[data-otlp-section] [data-problem]', { timeout: 20_000 }).catch(() => undefined);
  if (o.mark) for (const pg of [ps, pb]) await pg.evaluate((re) => { for (const tr of document.querySelectorAll('tbody tr')) if (new RegExp(re).test(tr.innerText)) tr.classList.add('rc-row'); }, o.mark);
  if (rowSel) { await ps.evaluate((r) => { window.__rowSel = r; }, rowSel); await pb.evaluate((r) => { window.__rowSel = r; }, builtRowSel); }
  await ps.evaluate(() => document.querySelectorAll('.sr, .sr-only').forEach((x) => x.remove()));
  await pb.evaluate(() => document.querySelectorAll('.sr, .sr-only').forEach((x) => x.remove()));
  const s = await ps.evaluate(MEASURE, sel); const b = await pb.evaluate(MEASURE, builtSel ?? sel);
  const tag = `${name}-${width}-${theme}`;
  for (const [pg, sl, side] of [[ps, sel, 'sketch'], [pb, builtSel ?? sel, 'built']]) {
    const el = await pg.$(sl); if (el) await el.screenshot({ path: join(OUT, `${tag}-${side}.png`) }).catch(() => undefined);
  }
  const sn = s.missing ? [] : norm(s.text), bn = b.missing ? [] : norm(b.text);
  const onlySketch = sn.filter((l) => !bn.includes(l)), onlyBuilt = bn.filter((l) => !sn.includes(l));
  results.push({ tag, sketch: s.missing ? 'missing' : { overlaps: s.overlaps, clipped: s.clipped, pageOverflow: s.pageOverflow, minContrast: s.minContrast, lowContrast: s.lowContrast },
    built: b.missing ? 'missing' : { overlaps: b.overlaps, ov: b.ov, clipped: b.clipped, cl: b.cl, pageOverflow: b.pageOverflow, minContrast: b.minContrast, lowContrast: b.lowContrast, lows: b.lows }, onlySketch, onlyBuilt });
  await ctxS.close(); await ctxB.close();
}




const W = (process.env.WIDTHS ?? '1600,1280,760,375').split(',').map(Number);
for (const w of W) for (const t of ['light', 'dark']) {
  await leg({ name: 'S6-otlp', state: 'normal', width: w, theme: t, sketchHash: '#/admin/system', sel: 'section.rc-sys', builtSel: '[data-sys-otlp]', builtPath: '/admin/system' });
  await leg({ name: 'S6-purge', state: 'r-purge-err', sketchState: 'r-purge-err', width: w, theme: t, sketchHash: '#/admin/system', sel: 'section.rc-purge', builtSel: '[data-sys-purge]', builtPath: '/admin/system' });
  await leg({ name: 'S7-audit', state: 'normal', width: w, theme: t, sketchHash: '#/admin/audit', sel: 'table', builtSel: 'table', builtPath: '/admin/audit', mark: 'model_price|scope serve', rowSel: 'tr.rc-row', builtRowSel: 'tr.rc-row' });
}
for (const w of [1280, 375]) {
  await leg({ name: 'S6-jobsoff', state: 'r-sys-jobsoff', sketchState: 'r-sys-jobsoff', width: w, theme: 'light', sketchHash: '#/admin/system', sel: 'section.rc-sys', builtSel: '[data-sys-otlp]', builtPath: '/admin/system' });
  await leg({ name: 'S6-purge-run', state: 'r-purge', sketchState: 'r-purge', width: w, theme: 'light', sketchHash: '#/admin/system', sel: 'section.rc-purge', builtSel: '[data-sys-purge]', builtPath: '/admin/system' });
  await leg({ name: 'S6-purge-none', state: 'normal', width: w, theme: 'light', sketchHash: '#/admin/system', sel: 'section.rc-purge', builtSel: '[data-sys-purge]', builtPath: '/admin/system' });
}
await browser.close();
writeFileSync(join(OUT, 'parity-d3.json'), JSON.stringify(results, null, 1));
console.log(`legs ${results.length}`);
