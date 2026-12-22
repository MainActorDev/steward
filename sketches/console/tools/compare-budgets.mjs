// Side-by-side compare sheets (B1 | B2) for the phase-5 budgets round, from the shots drill-budgets.mjs wrote.
//   PW_CORE=… CHROME_PATH=… node tools/compare-budgets.mjs <sketches/console>
// Writes shots/a5-compare-<key>.png.
const { chromium } = await import(process.env.PW_CORE || 'playwright-core');
import { writeFileSync, existsSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';

const DIR = process.argv[2]; const SH = join(DIR, 'shots');
const SHEETS = [
  ['budget-normal-1280-light', 'Budget, over the soft limit (+ 18 unpriced calls) · 1280 × 800 — B1 Budgets page vs B2 project section (scrolled to it)'],
  ['budget-normal-1280-dark', 'Budget, over the soft limit · 1280 × 800 dark'],
  ['budget-b-hard-1280-light', 'Over the hard limit (calls stopped, retrying delivery) · 1280 × 800'],
  ['budget-b-key-missing-1280-light', 'Secret key not set: webhooks off · 1280 × 800'],
  ['budget-b-410-1280-light', 'Webhook disabled by 410 · 1280 × 800'],
  ['budget-normal-375-light', 'Budget on a phone · 375 × 812'],
  ['budget-normal-1600-light', 'Budget, over the soft limit · 1600 × 1000'],
  ['budget-normal-1600-dark', 'Budget, over the soft limit · 1600 × 1000 dark'],
  ['runs-b-hard-banner-1280-light', 'Hard banner on the runs list (link target differs) · 1280 × 800'],
];
const browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}) });
const page = await browser.newPage({ viewport: { width: 2000, height: 800 } }); const made = [];
for (const [key, title] of SHEETS) {
  const a = join(SH, `a5-b1-${key}.png`), b = join(SH, `a5-b2-${key}.png`);
  if (!existsSync(a) || !existsSync(b)) { console.log('missing', key); continue; }
  const w = key.includes('-375-') ? 375 : 940;
  const fig = (f, name) => `<figure><figcaption><strong>${name}</strong></figcaption><img src="${f.split('/').pop()}" style="width:${w}px"></figure>`;
  const tmp = join(SH, '.compare-tmp.html');
  writeFileSync(tmp, `<!doctype html><html><head><style>body{margin:0;padding:24px;font:14px/20px system-ui,sans-serif;background:#f1f5f9;color:#0f172a}h1{font-size:16px;margin:0 0 16px}.row{display:flex;gap:24px;align-items:flex-start}figure{margin:0}figcaption{margin-bottom:8px}img{display:block;border:1px solid #cbd5e1}</style></head><body><h1>${title}</h1><div class="row">${fig(a, 'B1 Budgets page (recommended)')}${fig(b, 'B2 project section')}</div></body></html>`);
  await page.goto('file://' + tmp); await page.waitForTimeout(200); unlinkSync(tmp);
  const box = await page.evaluate(() => ({ w: document.body.scrollWidth, h: document.body.scrollHeight }));
  await page.setViewportSize({ width: box.w, height: box.h }); await page.waitForTimeout(80);
  const out = `a5-compare-${key}.png`; await page.screenshot({ path: join(SH, out), fullPage: true }); made.push(out);
  await page.setViewportSize({ width: 2000, height: 800 });
}
await browser.close();
console.log(JSON.stringify({ sheets: made.length, made }));
