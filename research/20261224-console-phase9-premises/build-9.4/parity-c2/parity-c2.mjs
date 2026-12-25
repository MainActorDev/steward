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
// the sketch's own sample data: its runs list (with the OTLP runs inserted) and the featured OTLP trace
const probe = await browser.newPage();
await probe.goto(`${SKETCH}?v9=a#/p/support-bot/runs`); await probe.waitForTimeout(400);
const SKD = await probe.evaluate(() => {
  const B = window.SKB; const list = B.filteredRuns(); const run = B.runById('4bf92f3577b34da6');
  return { list, run, spans: window.SK.spans, now: window.SK.NOW };
});
await probe.close();
const shift = Date.now() - SKD.now; // the build's clock is real: move the sketch's times by the same offset
const T = (s) => (s ? new Date(Date.parse(s) + shift).toISOString() : null);
const runRow = (r) => ({ runId: r.run_id, traceId: r.trace_id, parentSpanId: null, name: r.name ?? (r.otlp ? 'POST /v1/answer' : 'agent.run'), parentRunId: null, status: r.status, errorCode: r.error_code ?? null,
  agentId: r.otlp ? null : (r.agent_id ?? null), agentVersion: r.agent_version ?? null, sessionId: r.session_id ?? null, startedAt: T(r.started_at), endedAt: T(r.ended_at), receivedAt: T(r.received_at ?? r.started_at),
  durationMs: r.ended_at ? Date.parse(r.ended_at) - Date.parse(r.started_at) : null, hops: r.otlp ? null : (r.hops ?? null), source: r.otlp ? 'otlp' : 'steward', serviceName: r.otlp ? r.source : null,
  modelCalls: r.model_calls ?? 0, toolCalls: r.tool_calls ?? 0, tokens: r.tokens ?? 0, costUsd: r.cost_usd ?? null, unpricedCalls: r.unpriced_calls ?? 0,
  unpricedModel: r.otlp && r.unpriced_calls ? 'llama-3.3-70b-instruct' : null, current: null });
const RUNS = SKD.list.filter((r) => r.status !== 'running').map(runRow);
const RUNNING = SKD.list.filter((r) => r.status === 'running').map(runRow);
const spanRow = (s, deep) => { const { dropped, ...attrs } = s.attrs; const u = s.usage;
  return { spanId: s.span_id, parentSpanId: s.parent_span_id, runId: s.run_id, kind: s.kind, name: s.name, status: s.status, errorCode: s.error_code, startedAt: T(s.started_at), endedAt: T(s.ended_at), receivedAt: T(s.ended_at),
    agentId: null, agentVersion: null, sessionId: null, attrs: { ...attrs, ...(s.kind === 'tool' && attrs.tool ? { 'gen_ai.tool.name': attrs.tool } : {}) },
    usage: u ? { provider: u.provider, modelId: null, model: u.model, inputTokens: u.input_tokens, cacheReadTokens: u.cache_read_tokens, cacheWriteTokens: u.cache_write_tokens, outputTokens: u.output_tokens, costUsd: u.cost_usd, priced: u.priced } : null,
    ...((dropped || deep) ? { otlp: { droppedAttributes: dropped ?? 0, truncatedValues: 0, nestedTooDeep: deep ? 1 : 0 } } : {}) }; };
const traceOf = (state) => ({ run: runRow(SKD.run), spans: SKD.spans.map((s) => spanRow(s, state === 'r-deep' && s.span_id === '4bf92f3577b34da6')), truncated: state === 'r-trace-cap', spanTotal: state === 'r-trace-cap' ? 7412 : SKD.spans.length });

async function stub(page, state) {
  await page.route('**/api/**', async (route) => {
    const p = new URL(route.request().url()).pathname;
    if (p === '/api/auth/me' && state === 'member') { const r = await (await route.fetch()).json(); r.actor = { ...r.actor, role: 'member' }; return route.fulfill(json(r)); }
    if (p === '/api/projects/support-bot/runs') return route.fulfill(json({ runs: RUNS.slice(0, 50), running: RUNNING, runningTotal: RUNNING.length, next: null, prev: null, evalRuns: { count: 0, capped: false, included: false } }));
    if (p === '/api/projects/support-bot/runs/4bf92f3577b34da6/trace') return route.fulfill(json(traceOf(state)));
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
const TH = ['light', 'dark'];
const R = '/p/support-bot/runs/4bf92f3577b34da6';
for (const w of W) for (const t of TH) {
  await leg({ name: 'S3-runs', state: 'normal', width: w, theme: t, sketchHash: '#/p/support-bot/runs', sel: 'table', builtSel: 'table', builtPath: '/p/support-bot/runs', rowSel: 'tr:has(.rc-tag)', builtRowSel: 'tr:has([data-otlp-tag])' });
  await leg({ name: 'S4-root', state: 'normal', width: w, theme: t, sketchHash: `#${R}?span=4bf92f3577b34da6`, sel: 'main', builtPath: `${R}?span=4bf92f3577b34da6` });
  await leg({ name: 'S4-unpriced', state: 'normal', width: w, theme: t, sketchHash: `#${R}?span=b6c7d8e9f0a1c23d`, sel: 'main', builtPath: `${R}?span=b6c7d8e9f0a1c23d` });
}
for (const w of W.filter((x) => x === 1280 || x === 375)) {
  await leg({ name: 'S4-exception', state: 'normal', width: w, theme: 'light', sketchHash: `#${R}?span=c1d2e3f4a5b60718`, sel: 'main', builtPath: `${R}?span=c1d2e3f4a5b60718` });
  await leg({ name: 'S4-deep', state: 'r-deep', width: w, theme: 'light', sketchState: 'r-deep', sketchHash: `#${R}?span=4bf92f3577b34da6`, sel: 'main', builtPath: `${R}?span=4bf92f3577b34da6` });
  await leg({ name: 'S4-cap', state: 'r-trace-cap', width: w, theme: 'light', sketchState: 'r-trace-cap', sketchHash: `#${R}`, sel: 'main', builtPath: R });
  await leg({ name: 'S4-member', state: 'member', role: 'member', width: w, theme: 'light', sketchHash: `#${R}?span=b6c7d8e9f0a1c23d`, sel: 'main', builtPath: `${R}?span=b6c7d8e9f0a1c23d` });
}
await browser.close();
writeFileSync(join(OUT, 'parity-c2.json'), JSON.stringify(results, null, 1));
console.log(`legs ${results.length}`);
