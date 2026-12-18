// Phase 3 web probe: serve the built probe app through @fastify/static 11 the way console/server will (hashed assets
// immutable, index.html no-cache, SPA fallback for page routes, problem JSON for unknown /api), send the planned CSP,
// open every overlay the picked sketch uses in Chromium and record CSP violations, console errors and axe results.
// Usage: node csp-probe.mjs <csp-variant>   variants: planned | caddy-today | no-style-attr
import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import { chromium } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const variant = process.argv[2] ?? 'planned';
const CSP = {
  // the plan's header for the web app (served by console/server)
  planned: "default-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; connect-src 'self'",
  // today's Caddyfile (phase 1)
  'caddy-today': "default-src 'self'",
  // the plan's header (stage 3.2): strict, no inline styles or scripts
  strict: "default-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'self'",
  // strict styles: no inline style attributes or <style> elements
  'no-style-attr': "default-src 'self'; style-src 'self'",
  // strict styles plus the hash of the one <style> element reka-ui's Select injects
  'hash': "default-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; img-src 'self' data:; style-src 'self' 'sha256-60LHlRjW/B3CtzIoE/Lf1/NEDvko9efWMFaGVhHu/cs='",
}[variant];
const dist = fileURLToPath(new URL('./dist/', import.meta.url));

const app = Fastify();
app.addHook('onSend', async (req, reply, payload) => { reply.header('content-security-policy', CSP); return payload; });
await app.register(fastifyStatic, {
  root: dist, prefix: '/', wildcard: false, index: false,
  setHeaders: (reply, path) => { // @fastify/static 11: (reply, path, stat), not (res, …)
    reply.header('cache-control', /\/assets\//.test(path) ? 'public, max-age=31536000, immutable' : 'no-cache');
    reply.header('x-content-type-options', 'nosniff');
  },
});
app.get('/api/*', async (req, reply) => reply.code(404).type('application/problem+json').send({ status: 404, code: 'NOT_FOUND' }));
app.setNotFoundHandler(async (req, reply) => {
  // SPA fallback: GET of a page route → index.html; anything under /api, /v1, /assets → 404
  if (req.method === 'GET' && !/^\/(api|v1|assets|otlp)(\/|$)/.test(req.url)) return reply.header('cache-control', 'no-cache').sendFile('index.html');
  return reply.code(404).type('application/problem+json').send({ status: 404, code: 'NOT_FOUND' });
});
await app.listen({ port: 0, host: '127.0.0.1' });
const base = `http://127.0.0.1:${app.server.address().port}`;

const out = [];
const ok = (name, cond, detail = '') => out.push(`${cond ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
// HTTP-level checks
const idx = await fetch(`${base}/p/support-bot/runs`);
ok('SPA fallback: /p/support-bot/runs → 200 index.html, no-cache', idx.status === 200 && (await idx.text()).includes('<div id="app">') && idx.headers.get('cache-control') === 'no-cache', `${idx.status} ${idx.headers.get('cache-control')}`);
const html = await (await fetch(`${base}/`)).text().catch(() => '');
const body2 = await (await fetch(`${base}/p/x/runs`)).text();
const asset = /src="(\/assets\/[^"]+\.js)"/.exec(body2)?.[1];
if (!asset) { console.log('NO ASSET', body2.slice(0, 400)); }
const a = await fetch(`${base}${asset}`);
ok('hashed asset → immutable, 1 year', a.status === 200 && /immutable/.test(a.headers.get('cache-control') ?? ''), `${asset} ${a.headers.get('cache-control')}`);
const miss = await fetch(`${base}/assets/nope-123.js`);
ok('missing asset → 404 (not index.html)', miss.status === 404, String(miss.status));
const api = await fetch(`${base}/api/nope`);
ok('unknown /api → 404 problem JSON (not index.html)', api.status === 404 && /problem\+json/.test(api.headers.get('content-type') ?? ''), `${api.status} ${api.headers.get('content-type')}`);

const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
const context = await browser.newContext({ viewport: { width: 1280, height: 800 } }); const page = await context.newPage(); // axe-core/playwright needs a page from browser.newContext()
const violations = [];
const consoleErrors = [];
await page.exposeFunction('__cspViolation', (v) => violations.push(v));
await page.addInitScript(() => { document.addEventListener('securitypolicyviolation', (e) => window.__cspViolation(`${e.violatedDirective} ${e.blockedURI || ''} ${e.sample || ''}`.trim())); });
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
await page.goto(`${base}/p/support-bot/runs`);
await page.waitForSelector('[data-testid="dialog-open"]');
ok(`vue-router ${JSON.parse((await import('node:fs')).readFileSync(new URL('./node_modules/vue-router/package.json', import.meta.url))).version} route + vue-query (vue-demi without its postinstall) render`, (await page.textContent('[data-testid="query"]').catch(() => '')) === 'query ok');
const steps = [
  ['dialog', async () => { await page.click('[data-testid="dialog-open"]'); await page.waitForSelector('[role="dialog"]'); await page.keyboard.press('Escape'); }],
  ['dropdown menu', async () => { await page.click('[data-testid="menu-open"]'); await page.waitForSelector('[role="menu"]'); await page.keyboard.press('Escape'); }],
  ['popover + command (switcher)', async () => { await page.click('[data-testid="switcher-open"]'); await page.waitForSelector('[role="listbox"], [cmdk-list], input[placeholder="Find a project"]'); await page.keyboard.type('sup'); await page.keyboard.press('Escape'); }],
  ['tooltip', async () => { await page.hover('[data-testid="tooltip-open"]'); await page.waitForSelector('[role="tooltip"]', { timeout: 3000 }); await page.mouse.move(0, 0); }],
  ['sheet (drawer)', async () => { await page.click('[data-testid="sheet-open"]'); await page.waitForSelector('[role="dialog"]'); await page.keyboard.press('Escape'); }],
  ['select', async () => { if (await page.locator('select[data-testid="select-open"], [data-testid="select-open"] select').count()) { await page.selectOption('select', 'triage'); } else { await page.click('[data-testid="select-open"]'); await page.waitForSelector('[role="listbox"]'); await page.keyboard.press('Escape'); } }],
  ['toast (vue-sonner)', async () => { await page.click('[data-testid="toast"]'); await page.waitForSelector('[data-sonner-toast]', { timeout: 3000 }); }],
  ['sidebar off-canvas at 375 px', async () => { await page.setViewportSize({ width: 375, height: 812 }); await page.click('[data-testid="sidebar-trigger"]'); await page.waitForTimeout(300); await page.keyboard.press('Escape'); await page.setViewportSize({ width: 1280, height: 800 }); }],
];
for (const [name, fn] of steps) {
  const before = violations.length;
  try { await fn(); await page.waitForTimeout(150); ok(`opens: ${name}`, true, `${violations.length - before} CSP violations`); }
  catch (e) { ok(`opens: ${name}`, false, String(e).split('\n')[0]); }
}
const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
const serious = axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
ok('axe: 0 serious/critical on the probe page', serious.length === 0, serious.map((v) => `${v.id}(${v.nodes.length})`).join(', '));
const uniq = [...new Set(violations.map((v) => v.split(' ').slice(0, 1).join(' ')))];
ok('no CSP violations', violations.length === 0, `${violations.length} total; directives: ${uniq.join(', ')}; samples: ${[...new Set(violations)].slice(0, 6).join(' | ')}`);
ok('no console errors', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '));
await browser.close(); await app.close();
mkdirSync('../probes/out', { recursive: true });
const text = `csp-probe (variant: ${variant}) CSP: ${CSP}\naxe-core ${axe.testEngine.version}; tags run: ${axe.toolOptions.runOnly?.values?.join(',')}\n${out.join('\n')}\n`;
writeFileSync(`../probes/out/csp.${variant}.txt`, text);
console.log(text);
