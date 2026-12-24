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
  const leaves = [...root.querySelectorAll('*')].filter((e) => !e.closest('.sr, .sr-only') && [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden');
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
await probe.goto(`${SKETCH}?v9=a#/p/support-bot/errors`); await probe.waitForTimeout(400);
const SKD = await probe.evaluate(() => ({ errors: window.SK.errors, now: window.SK.NOW, spans: window.SK.spans.map((s) => ({ span_id: s.span_id, tool: s.attrs.tool, status: s.status })) }));
await probe.close();
const shift = Date.now() - SKD.now; const T = (s) => new Date(Date.parse(s) + shift).toISOString();
const OR = '4bf92f3577b34da6';
const MEAN = { TOOL_TIMEOUT: null };
const GROUPS = [
  { kind: 'span', name: 'GET kb-search.internal/query', errorCode: 'TimeoutError', count: 7, runs: 6, firstSeen: new Date(Date.now() - 19 * 3600e3).toISOString(), lastSeen: new Date(Date.now() - 7 * 60e3).toISOString(), sampleRunId: OR, sampleSpanId: 'c1d2e3f4a5b60718', derived: false, source: 'otlp' },
  ...SKD.errors.map((x) => ({ kind: x.kind, name: x.name, errorCode: x.error_code, count: x.count, runs: x.runs, firstSeen: T(x.first_seen), lastSeen: T(x.last_seen), sampleRunId: x.sample_run_id,
    sampleSpanId: x.sample_span ? (SKD.spans.find((s) => s.tool === x.sample_span && s.status !== 'ok')?.span_id ?? null) : null, derived: !!x.derived, source: 'steward' })),
];
const BUD = { 'r-bud-mixed': { state: 'soft', spentUsd: 41.28, allSpentUsd: 68.68 }, 'r-bud-hard': { state: 'hard', spentUsd: 60.12, allSpentUsd: 87.52 }, 'r-bud-otlp': { state: 'soft', spentUsd: 0, allSpentUsd: 52.1 } };
async function stub(page, state) {
  await page.route('**/api/**', async (route) => {
    const p = new URL(route.request().url()).pathname;
    if (p === '/api/projects/support-bot/errors') return route.fulfill(json({ from: new Date(Date.now() - 86400e3).toISOString(), to: new Date().toISOString(), groups: GROUPS, truncated: false, evalRuns: { count: 0, capped: false, included: false } }));
    if (p === '/api/projects/support-bot/budget' && BUD[state]) { const r = await (await route.fetch()).json(); r.budget = { ...r.budget, softUsd: 40, hardUsd: 60, ...BUD[state] }; return route.fulfill(json(r)); }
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
  await leg({ name: 'S8-errors', state: 'normal', width: w, theme: t, sketchHash: '#/p/support-bot/errors', sel: 'table', builtSel: 'table', builtPath: '/p/support-bot/errors' });
  await leg({ name: 'S9-mixed', state: 'r-bud-mixed', sketchState: 'r-bud-mixed', width: w, theme: t, sketchHash: '#/p/support-bot/budgets', sel: '.bu-meter', builtSel: '[data-budget-split]', builtPath: '/p/support-bot/budgets' });
}
for (const w of W) for (const st of ['r-bud-hard', 'r-bud-otlp']) await leg({ name: `S9-${st.slice(6)}`, state: st, sketchState: st, width: w, theme: 'light', sketchHash: '#/p/support-bot/budgets', sel: '.bu-meter', builtSel: '[data-budget-split]', builtPath: '/p/support-bot/budgets' });
await browser.close();
writeFileSync(join(OUT, 'parity-c3.json'), JSON.stringify(results, null, 1));
console.log(`legs ${results.length}`);
