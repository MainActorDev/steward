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
const H = 3600e3, DAY = 24 * H, MIN = 60e3; const ago = (ms) => new Date(Date.now() - ms).toISOString();
const ANA = 'Ana Lima <ana@example.org>', BEN = 'Ben Okafor <ben@example.org>';
const IMP = 'import';
const P = (model, i, o, cr, cw, by, at, via = 'manual') => ({ model, inputPerMTok: i, outputPerMTok: o, cacheReadPerMTok: cr, cacheWritePerMTok: cw, updatedBy: by, updatedAt: ago(at), updatedVia: via });
const PRICES = [P('claude-haiku-4-5', 1, 5, 0.1, 1.25, ANA, 9 * DAY), P('claude-sonnet-4-5', 3, 15, 0.3, 3.75, ANA, 9 * DAY), P('gemini-2.5-flash', 0.3, 2.5, 0.075, null, ANA, 9 * DAY, IMP), P('gpt-4.1', 2, 8, 0.5, null, ANA, 9 * DAY, IMP),
  P('gpt-4.1-mini', 0.4, 1.6, 0.1, null, ANA, 9 * DAY, IMP), P('gpt-4o', 3, 10, 1.25, null, BEN, 2 * H), P('openai/text-embedding-3-small', 0.02, 0, null, null, ANA, 9 * DAY, IMP), P('mistral-medium-2508-with-a-very-long-deployment-suffix-eu-west-1', 0.4, 2, null, null, ANA, 9 * DAY, IMP)];
const UNP = { items: [{ model: 'llama-3.3-70b-instruct', calls: 214, tokens: 418_220, lastSeen: ago(7 * MIN) }, { model: 'qwen3-32b', calls: 37, tokens: 52_900, lastSeen: ago(5 * H) }], total: 2 };
async function stub(page, state) {
  await page.route('**/api/**', async (route) => {
    const p = new URL(route.request().url()).pathname;
    if (p === '/api/auth/me' && state === 'member') { const r = await (await route.fetch()).json(); r.actor = { ...r.actor, role: 'member' }; return route.fulfill(json(r)); }
    if (p === '/api/model-prices') return route.fulfill(json(state === 'empty' ? { items: [], next: null, total: 0 } : { items: PRICES, next: null, total: PRICES.length }));
    if (p === '/api/model-prices/unpriced') return route.fulfill(json(UNP));
    if (p === '/api/model-prices/import') {
      if (state === 'r-imp-network') return route.abort('failed');
      if (state === 'r-imp-notlitellm') return route.fulfill(json({ status: 400, code: 'IMPORT_INVALID' }, 400));
      if (state === 'r-imp-toomany') return route.fulfill(json({ status: 400, code: 'IMPORT_TOO_MANY' }, 400));
      if (state === 'r-imp-zero') return route.fulfill(json({ added: 0, changed: 0, unchanged: 0, skipped: 1481, applied: false, changes: [] }));
      return route.fulfill(json({ added: 12, changed: 3, unchanged: 1186, skipped: 40, applied: false, changes: [
        { model: 'gpt-4o', from: { inputPerMTok: 3, outputPerMTok: 10, cacheReadPerMTok: null, cacheWritePerMTok: null }, to: { inputPerMTok: 2.5, outputPerMTok: 10, cacheReadPerMTok: null, cacheWritePerMTok: null } }, { model: 'gpt-4.1-mini', from: { inputPerMTok: 0.4, outputPerMTok: 1.6, cacheReadPerMTok: null, cacheWritePerMTok: null }, to: { inputPerMTok: 0.4, outputPerMTok: 1.5, cacheReadPerMTok: null, cacheWritePerMTok: null } }, { model: 'claude-haiku-4-5', from: { inputPerMTok: 1, outputPerMTok: 5, cacheReadPerMTok: null, cacheWritePerMTok: null }, to: { inputPerMTok: 1, outputPerMTok: 4, cacheReadPerMTok: null, cacheWritePerMTok: null } }] }));
    }
    return route.fallback();
  });
}
const json = (b, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(b) });
const results = [];
async function leg(o) {
  const { name, state, width, theme, sketchHash, sketchState, role = 'admin', sel, builtPath, builtSel, act, rowSel, builtRowSel } = o;
  const ctxS = await browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor: 1 });
  const ps = await ctxS.newPage();
  await ps.goto(`${SKETCH}?v9=a&x9=unpriced&theme=${theme}&role=${role}${sketchState ? `&state=${sketchState}` : ''}${sketchHash}`);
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
const FILE = (mbs) => ({ name: 'model_prices_and_context_window.json', mimeType: 'application/json', buffer: Buffer.alloc(Math.round(mbs * 1e6), 32) });
const typeIn = async (pg, sel, v) => { await pg.fill(sel, v); };
const ACTS = {
  'r-price-add': async (pg) => { await pg.click('[data-action=add-price]'); },
  'r-price-edit': async (pg) => { await pg.click('[data-price="gpt-4o"] [data-action=edit]'); },
  'r-price-err': async (pg) => { await pg.click('[data-price="gpt-4o"] [data-action=edit]'); await pg.waitForTimeout(200); await typeIn(pg, '#rc-in', '-2.5'); await typeIn(pg, '#rc-out', '1e400'); await pg.click('[data-save]'); },
  'r-price-del': async (pg) => { await pg.click('[data-price="gpt-4o"] [data-action=delete]'); },
  'r-imp-pick': async (pg) => { await pg.click('[data-action=import]'); },
};
for (const s of ['r-imp-preview', 'r-imp-notlitellm', 'r-imp-network', 'r-imp-zero', 'r-imp-toomany', 'r-imp-toobig']) ACTS[s] = async (pg) => {
  await pg.click('[data-action=import]'); await pg.waitForTimeout(200);
  await pg.setInputFiles('[data-file-input]', FILE(s === 'r-imp-toobig' ? 41.2 : 6.6)); await pg.waitForTimeout(150);
  if (s !== 'r-imp-toobig') await pg.click('[data-action=check]');
};
const dl = (name, st, w, t) => leg({ name, state: st, sketchState: st, width: w, theme: t, sketchHash: '#/admin/prices', sel: '[role=dialog]', builtPath: '/admin/prices', act: async (pg) => { await ACTS[st](pg); await pg.waitForTimeout(350); } });
for (const w of W) for (const t of ['light', 'dark']) { await dl('S5-add', 'r-price-add', w, t); await dl('S5-imp-preview', 'r-imp-preview', w, t); }
for (const w of [1280, 375]) for (const st of ['r-price-edit', 'r-price-err', 'r-price-del', 'r-imp-pick', 'r-imp-notlitellm', 'r-imp-toobig', 'r-imp-network', 'r-imp-zero', 'r-imp-toomany']) await dl(`S5-${st.slice(2)}`, st, w, 'light');
await browser.close();
writeFileSync(join(OUT, 'parity-d2.json'), JSON.stringify(results, null, 1));
console.log(`legs ${results.length}`);
