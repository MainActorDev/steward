// Smoke check for the phase-8 evals screens: page errors per route/variant/state, plus optional shots.
//   PW_CORE=<playwright-core/index.mjs> node tools/smoke-evals.mjs <sketches/console> [outDir]
const { chromium } = await import(process.env.PW_CORE || 'playwright-core');
import { join } from 'node:path';
import { mkdirSync } from 'node:fs';
const DIR = process.argv[2]; const OUT = process.argv[3];
const file = 'file://' + join(DIR, 'variant-a.html');
const legs = (process.env.LEGS || '').split(';').filter(Boolean);
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: Number(process.env.W || 1280), height: 800 } });
if (OUT) mkdirSync(OUT, { recursive: true });
let bad = 0;
for (const leg of legs) {
  const [name, qs, hash] = leg.split('|');
  const page = await ctx.newPage(); const errs = [];
  page.on('pageerror', (e) => errs.push(String(e)));
  await page.goto(`${file}?${qs}#${hash}`); await page.waitForTimeout(250);
  const info = await page.evaluate(() => ({ h1: document.querySelector('h1')?.textContent, over: document.documentElement.scrollWidth > innerWidth + 1, dlg: !!document.querySelector('.dlg-backdrop') }));
  if (errs.length) bad++;
  console.log(name, JSON.stringify(info), errs.join(' | ').slice(0, 300));
  if (OUT) await page.screenshot({ path: join(OUT, name + '.png'), fullPage: process.env.FULL === '1' });
  await page.close();
}
await browser.close();
process.exit(bad ? 1 : 0);
