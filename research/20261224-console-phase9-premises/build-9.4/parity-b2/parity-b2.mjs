// Stage 9.4 B2: S1/S2 parity, sketch (file://) vs the built app served by the Console (logins off) with the API reads
// of the compared section stubbed to the sketch's sample data. One Chromium, 2 pages. Writes shots + parity-b2.json.
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const WT = process.env.WT /* worktree root */;
const OUT = process.env.OUT;
const require = createRequire(join(WT, 'console/web/package.json'));
const { chromium } = require('@playwright/test');
const SKETCH = `file://${join(WT, 'sketches/console/variant-a.html')}`;
const BUILT = 'http://localhost:7494';
mkdirSync(OUT, { recursive: true });

const NOW = Date.now();
const iso = (ms) => new Date(NOW - ms).toISOString();
const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const H = (o = {}) => ({ dropped: 0, rejected: 0, skewMs: null, skewSeenAt: null, skewFlagged: false, sdkVersion: null, contentRefused24h: {}, lastBudgetCheckAt: null, ...o });
const KEYS = [
  { id: 'e7a0c3b19d42f685', projectId: 'support-bot', label: 'ci (github actions)', scope: 'evals', createdBy: 'Ana Lima <ana@example.org>', createdAt: iso(14 * DAY), lastUsedAt: iso(25 * MIN), revokedAt: null, health: H() },
  { id: '3f9a1c07d2e4b856', projectId: 'support-bot', label: 'production', scope: 'ingest', createdBy: 'Ana Lima <ana@example.org>', createdAt: '2026-11-02T08:20:00Z', lastUsedAt: iso(4_000), revokedAt: null, health: H({ rejected: 2, skewMs: 1200, skewSeenAt: iso(4_000), sdkVersion: '0.9.3' }) },
  { id: 'a1b2c3d4e5f60718', projectId: 'support-bot', label: 'staging', scope: 'ingest', createdBy: 'Ben Okafor <ben@example.org>', createdAt: '2026-11-15T13:02:00Z', lastUsedAt: iso(3 * HOUR), revokedAt: null, health: H({ dropped: 214, skewMs: 431_000, skewSeenAt: iso(3 * HOUR), skewFlagged: true, sdkVersion: '0.9.1' }) },
  { id: '0e7d6c5b4a392817', projectId: 'support-bot', label: 'laptop test (Ana)', scope: 'ingest', createdBy: 'Ana Lima <ana@example.org>', createdAt: '2026-11-03T09:00:00Z', lastUsedAt: '2026-11-04T17:44:00Z', revokedAt: '2026-11-05T08:00:00Z', health: H({ sdkVersion: '0.9.0' }) },
  { id: 'a3f9e1c07b5d2864', projectId: 'support-bot', label: 'serve (staging)', scope: 'serve', createdBy: 'Ana Lima <ana@example.org>', createdAt: iso(3 * DAY), lastUsedAt: iso(2 * MIN), revokedAt: null, health: null },
  { id: '5e8d2c41f0a7b396', projectId: 'support-bot', label: 'serve (old)', scope: 'serve', createdBy: 'Ben Okafor <ben@example.org>', createdAt: iso(12 * DAY), lastUsedAt: iso(26 * HOUR), revokedAt: iso(1 * DAY), health: null },
];
const OTLP = (o = {}) => ({ enabled: true, endpoint: 'https://console.example.org/otlp', spansToday: 3412, rejectedToday: { invalid: 12, mismatch: 6, projectCap: 0, installCap: 0 },
  contentDroppedToday: 0, attrsTooDeepToday: 0, sanitizedToday: 0, waitingForRoot: { spans: 41, costUsd: 0.0213 }, stewardScopeSeen: false,
  caps: { spansPerDay: 20000, spansPerDayTotal: 50000, spansPerDayFloor: 2000 }, installToday: 25412, serviceNames: ['kb-answerer'], ...o });
const S1 = {
  receiving: OTLP(), 'r-otlp-empty': OTLP({ spansToday: 0, rejectedToday: { invalid: 0, mismatch: 0, projectCap: 0, installCap: 0 }, waitingForRoot: { spans: 0, costUsd: 0 } }),
  'r-otlp-content-off': OTLP(), 'r-otlp-steward': OTLP({ stewardScopeSeen: true }), 'r-otlp-cap': OTLP({ spansToday: 20000, rejectedToday: { invalid: 12, mismatch: 6, projectCap: 1204, installCap: 0 } }),
  'r-otlp-install': OTLP({ rejectedToday: { invalid: 0, mismatch: 0, projectCap: 0, installCap: 312 } }),
  'r-otlp-off': OTLP({ enabled: false, endpoint: null }), 'r-otlp-hardhit': OTLP(), 'r-otlp-loading': 'hang', 'r-otlp-error': 'error', 'r-otlp-deleting': 'deleting', member: OTLP(),
};
const json = (b, status = 200, ct = 'application/json', headers = {}) => ({ status, contentType: ct, headers, body: JSON.stringify(b) });

async function stub(page, state) {
  await page.route('**/api/**', async (route) => {
    const u = new URL(route.request().url()); const p = u.pathname; const m = route.request().method();
    if (p === '/api/auth/me' && state === 'member') { const r = await (await route.fetch()).json(); r.actor = { ...r.actor, role: 'member' }; return route.fulfill(json(r)); }
    if (p === '/api/projects/nightly-evals' && state === 'r-otlp-deleting') return route.fulfill(json({ type: 'about:blank', title: 'Not Found', status: 404, code: 'PROJECT_DELETING', detail: 'this project is being deleted', requestId: 'req-x', name: 'Nightly evals', queuedAt: iso(18 * MIN) }, 404, 'application/problem+json'));
    if (p === '/api/projects/support-bot' && m === 'GET' && state === 'r-otlp-content-off') { const r = await (await route.fetch()).json(); r.project.contentEnabled = false; return route.fulfill(json(r)); }
    if (p === '/api/projects/support-bot/keys' && m === 'GET') return route.fulfill(json({ keys: KEYS }));
    if (p === '/api/projects/support-bot/keys' && m === 'POST') return route.fulfill(json({ key: { id: 'c7e2a90d14b6f358', projectId: 'support-bot', label: 'serve (production)', scope: 'serve', createdBy: 'Local admin', createdAt: iso(0), lastUsedAt: null, revokedAt: null }, secret: 'stw_c7e2a90d14b6f358_Qm3v_T9xLp0aWz7-RkYd2NcE5hUoB8sJfG4iK1tVq6' }, 201));
    if (p === '/api/projects/support-bot/otlp') {
      const a = S1[state] ?? OTLP();
      if (a === 'hang') return; // never answers: the loading state
      if (a === 'error') return route.fulfill(json({ type: 'about:blank', title: 'Service Unavailable', status: 503, code: 'DB_UNAVAILABLE', detail: 'the database is unavailable; retry shortly', requestId: 'req-7c21b0' }, 503, 'application/problem+json', { 'retry-after': '5', 'x-request-id': 'req-7c21b0' }));
      return route.fulfill(json(a));
    }
    if (p === '/api/projects/support-bot/budget' && state === 'r-otlp-hardhit') { const r = await (await route.fetch()).json(); r.budget = { ...r.budget, state: 'hard', spentUsd: 60.5, softUsd: 40, hardUsd: 60, allSpentUsd: 87.9 }; return route.fulfill(json(r)); }
    return route.fallback();
  });
}

// in-page measures on one element: overlaps between text boxes of different leaf elements, clipped boxes, contrast
const MEASURE = (sel) => {
  const root = document.querySelector(sel); if (!root) return { missing: true };
  const parse = (c) => { const m = c.match(/rgba?\(([^)]+)\)/); if (!m) return [0, 0, 0, 0]; const v = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return [v[0], v[1], v[2], v[3] ?? 1]; };
  const lum = ([r, g, b]) => { const f = (x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const bgOf = (el) => { const stack = []; for (let e = el; e; e = e.parentElement) { const c = parse(getComputedStyle(e).backgroundColor); if (c[3] > 0) { stack.push(c); if (c[3] >= 1) break; } } let out = [255, 255, 255]; for (const c of stack.reverse()) out = out.map((v, i) => v * (1 - c[3]) + c[i] * c[3]); return out; };
  const leaves = [...root.querySelectorAll('*')].filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden');
  const boxes = [];
  for (const e of leaves) for (const n of e.childNodes) if (n.nodeType === 3 && n.textContent.trim()) { const r = document.createRange(); r.selectNodeContents(n); for (const b of r.getClientRects()) if (b.width > 0 && b.height > 0) boxes.push({ e, b }); }
  let overlaps = 0; const ov = [];
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const a = boxes[i], c = boxes[j]; if (a.e === c.e || a.e.contains(c.e) || c.e.contains(a.e)) continue;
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
  return { overlaps, ov, clipped, cl, pageOverflow, rightEdge: Math.round(rr.right), vw: innerWidth, minContrast: +minC.toFixed(2), lowContrast: low, lows, text: root.innerText };
};

const norm = (t) => t.replace(/\t/g, '\n').replace(/https?:\/\/[^\s/]+/g, '<origin>').replace(/\b(\d+ (s|min|h|d) ago|just now|\d{4}-\d{2}-\d{2}[^\s]*)/g, '<rel>').split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);

const browser = await chromium.launch();
const results = [];
async function leg(o) {
  const { name, state, width, theme, sketchHash, sketchState, role = 'admin', sel, builtPath, builtSel, act } = o;
  const ctxS = await browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor: 1 });
  const ps = await ctxS.newPage();
  await ps.goto(`${SKETCH}?v9=a&theme=${theme}&role=${role}${sketchState ? `&state=${sketchState}` : ''}${sketchHash}`);
  await ps.waitForTimeout(400);
  const ctxB = await browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor: 1 });
  await ctxB.addInitScript((t) => { localStorage.setItem('steward-theme', t); }, theme);
  const pb = await ctxB.newPage();
  await stub(pb, state);
  await pb.goto(`${BUILT}${builtPath}`);
  await pb.waitForTimeout(900);
  if (act) await act(pb);
  if (state === 'r-otlp-error') await pb.waitForSelector('[data-otlp-section] [data-problem]', { timeout: 20_000 }).catch(() => undefined);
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
const T = ['light', 'dark'];
const P = '#/admin/projects/support-bot';
const s1sel = 'section.rc-sec', s1b = '[data-otlp-section]';
const keysS = 'section:has(> h2#sec-keys), .a-sec:has(table)';
const KEY_ALL = ['receiving'];
for (const w of W) for (const t of T) {
  await leg({ name: 'S1-receiving', state: 'receiving', width: w, theme: t, sketchHash: P, sel: s1sel, builtSel: s1b, builtPath: '/admin/projects/support-bot' });
  await leg({ name: 'S2-keys', state: 'receiving', width: w, theme: t, sketchHash: P, sel: 'table', builtSel: '[data-table=keys]', builtPath: '/admin/projects/support-bot' });
  await leg({ name: 'S2-key-serve', state: 'receiving', width: w, theme: t, sketchHash: P, sketchState: 'r-key-serve', sel: '[role=dialog]', builtPath: '/admin/projects/support-bot',
    act: async (pg) => { await pg.click('[data-action=new-key]'); await pg.fill('#nk-l', 'serve (production)'); await pg.check('input[value=serve]'); await pg.waitForTimeout(300); } });
  await leg({ name: 'S2-serve-secret', state: 'receiving', width: w, theme: t, sketchHash: P, sketchState: 'r-key-serve-secret', sel: '[role=dialog]', builtPath: '/admin/projects/support-bot',
    act: async (pg) => { await pg.click('[data-action=new-key]'); await pg.fill('#nk-l', 'serve (production)'); await pg.check('input[value=serve]'); await pg.click('button[form=nk]'); await pg.waitForTimeout(500); } });
}
for (const w of W.filter((x) => x === 1280 || x === 375)) {
  for (const st of ['r-otlp-empty', 'r-otlp-content-off', 'r-otlp-steward', 'r-otlp-cap', 'r-otlp-install', 'r-otlp-off', 'r-otlp-hardhit', 'r-otlp-loading', 'r-otlp-error']) {
    await leg({ name: `S1-${st}`, state: st, width: w, theme: 'light', sketchHash: P, sketchState: st, sel: s1sel, builtSel: s1b, builtPath: '/admin/projects/support-bot' });
  }
  await leg({ name: 'S1-member', state: 'member', role: 'member', width: w, theme: 'light', sketchHash: P, sel: s1sel, builtSel: s1b, builtPath: '/admin/projects/support-bot' });
  await leg({ name: 'S1-deleting', state: 'r-otlp-deleting', width: w, theme: 'light', sketchHash: P, sketchState: 'r-otlp-deleting', sel: '.a-content, main', builtSel: 'main', builtPath: '/admin/projects/nightly-evals' });
  await leg({ name: 'S2-key-new', state: 'receiving', width: w, theme: 'light', sketchHash: P, sketchState: 'r-key-new', sel: '[role=dialog]', builtPath: '/admin/projects/support-bot', act: async (pg) => { await pg.click('[data-action=new-key]'); await pg.waitForTimeout(300); } });
}
await browser.close();
writeFileSync(join(OUT, 'parity-b2.json'), JSON.stringify(results, null, 1));
console.log(`legs ${results.length}`);
