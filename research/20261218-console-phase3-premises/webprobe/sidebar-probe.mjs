// Phase 3 plan r3, review findings M6 + decision 3: the shadcn-vue Sidebar copy trimmed to sketch A (232 px, drawer
// below 1024 px, no Ctrl/Cmd+B, no cookie) and the trace tree without a table library, in Chromium under the strict CSP.
// Usage: [CHROME_PATH=…] node sidebar-probe.mjs   (after `vite build`)
import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import { chromium } from '@playwright/test';
import { writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const CSP = "default-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'self'";
const app = Fastify();
app.addHook('onSend', async (req, reply, payload) => { reply.header('content-security-policy', CSP); return payload; });
await app.register(fastifyStatic, { root: fileURLToPath(new URL('./dist/', import.meta.url)), prefix: '/', wildcard: false, index: false });
app.setNotFoundHandler(async (req, reply) => reply.header('cache-control', 'no-cache').sendFile('index.html'));
await app.listen({ host: '127.0.0.1', port: 0 });
const base = `http://127.0.0.1:${app.server.address().port}`;

const results = [];
const check = (name, ok, detail) => results.push(`${ok ? 'PASS' : 'FAIL'} ${name} — ${detail}`);
const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
let violations = 0;
async function open(width) {
  const ctx = await browser.newContext({ viewport: { width, height: 800 } });
  const page = await ctx.newPage();
  await page.exposeFunction('__csp', () => { violations++; });
  await page.addInitScript(() => document.addEventListener('securitypolicyviolation', () => window.__csp()));
  await page.goto(`${base}/`); await page.waitForTimeout(400);
  return { ctx, page };
}

{ // 1024 px: docked sidebar, 232 px, shortcut does nothing, no cookie
  const { ctx, page } = await open(1024);
  const docked = await page.locator('[data-slot="sidebar"][data-state]').count();
  const w = await page.locator('[data-slot="sidebar-container"]').evaluate((el) => el.getBoundingClientRect().width).catch(() => -1);
  check('1024 px: docked sidebar, 232 px wide', docked === 1 && Math.round(w) === 232, `docked=${docked} width=${w}`);
  const s0 = await page.locator('[data-slot="sidebar"][data-state]').getAttribute('data-state');
  await page.keyboard.press('Control+b'); await page.keyboard.press('Meta+b'); await page.waitForTimeout(300);
  const s1 = await page.locator('[data-slot="sidebar"][data-state]').getAttribute('data-state');
  check('Ctrl+B and Cmd+B change nothing', s0 === s1, `${s0} → ${s1}`);
  await page.getByTestId('sidebar-trigger').click(); await page.waitForTimeout(300);
  const cookie = await page.evaluate(() => document.cookie);
  check('toggling writes no cookie', cookie === '', JSON.stringify(cookie));
  await ctx.close();
}
{ // 1023 px: off-canvas drawer, 232 px
  const { ctx, page } = await open(1023);
  const docked = await page.locator('[data-slot="sidebar"][data-state]').count();
  await page.getByTestId('sidebar-trigger').click(); await page.waitForTimeout(500);
  const drawer = page.locator('[data-slot="sidebar"][data-mobile="true"]');
  const w = await drawer.evaluate((el) => el.getBoundingClientRect().width).catch(() => -1);
  check('1023 px: no docked sidebar; the trigger opens a 232 px drawer', docked === 0 && Math.round(w) === 232, `docked=${docked} drawer width=${w}`);
  await page.keyboard.press('Escape'); await page.waitForTimeout(400);
  check('Esc closes the drawer', (await drawer.count()) === 0, `drawers left=${await drawer.count()}`);
  await ctx.close();
}
{ // trace tree without a table library
  const { ctx, page } = await open(1280);
  const n0 = await page.locator('[data-testid="tree-row"]').count();
  await page.getByTestId('twisty-r1').click(); await page.waitForTimeout(200);
  const n1 = await page.locator('[data-testid="tree-row"]').count();
  const exp = await page.locator('[data-testid="tree-row"]').first().getAttribute('aria-expanded');
  check('tree: expanded 3 rows, collapsed 1 row, aria-expanded follows', n0 === 3 && n1 === 1 && exp === 'false', `rows ${n0} → ${n1}, aria-expanded=${exp}`);
  await ctx.close();
}
check('0 CSP violations across the pages above', violations === 0, `${violations}`);
await browser.close(); await app.close();
const failed = results.filter((r) => r.startsWith('FAIL')).length;
const text = `sidebar-probe (r3) CSP: ${CSP}\n${results.join('\n')}\n${failed === 0 ? 'ALL PASS' : `${failed} FAILED`}\n`;
mkdirSync('out', { recursive: true }); writeFileSync('out/r3-sidebar.txt', text); console.log(text);
