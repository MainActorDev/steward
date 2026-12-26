// Compare sheets A | B for the S0 serve round from OUT/shots/raw.
//   PW_CORE=<playwright-core/index.mjs> OUT=<dir> node tools/compare-serve.mjs One Chromium, one page.
const { chromium } = await import(process.env.PW_CORE || 'playwright-core');
import { readdirSync, existsSync, writeFileSync, unlinkSync } from 'node:fs';
const S = (process.env.OUT || 'serve-s0') + '/shots'; const RAW = `${S}/raw`;
const NAME = { a: 'A “inline”: Spend column + limits under the label + Edit limits in the row · Caller as a run stat', b: 'B “key panel”: Spend column + a side panel per serve key (limits, state, Edit limits) · Caller under the run title' };
const TITLE = { runs: 'Runs: Caller column + caller filter (1280 light, full page)', 'runs-filtered': 'Runs filtered by caller serve (production)', run: 'Run page header (featured run, caller serve (production))', keys: 'Project keys: spend, limits, soft + hard pills, revoked serve key (admin)', 'keys-member': 'Project keys as a member (no Edit limits)', 'dlg-sv-edit-empty': 'Edit limits: key with no limits yet (serve (staging))', 'dlg-sv-edit': 'Edit limits: serve (production)', 'dlg-sv-edit-err': 'Edit limits: validation errors (400 VALIDATION)', 'dlg-sv-edit-race': 'Edit limits: key revoked meanwhile (409 KEY_REVOKED)', 'keys-375': 'Project keys at 375 px', 'dlg-sv-edit-err-375': 'Edit limits errors at 375 px', 'keys-dark': 'Project keys, dark', 'dlg-sv-edit-err-dark': 'Edit limits errors, dark', 'runs-x': 'Extra E3 on: Usage page “By caller” (x10=spark,copylink,usagecol)', 'keys-x': 'Extras E1 + E2 on: spend sparkline + “Copy runs link” (x10)' };
const keys = readdirSync(RAW).filter((f) => f.startsWith('a-') && f.endsWith('.png')).map((f) => f.slice(2, -4)).filter((k) => existsSync(`${RAW}/b-${k}.png`));
const bOnly = readdirSync(RAW).filter((f) => f.startsWith('b-panel')).map((f) => f.slice(2, -4));
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 2000, height: 800 } }); const made = [];
const sheet = async (key, figs, title) => {
  const narrow = key.includes('375');
  const width = narrow ? 375 : 940;
  const tmp = `${S}/.tmp.html`;
  writeFileSync(tmp, `<!doctype html><html><head><style>body{margin:0;padding:24px;font:14px/20px system-ui,sans-serif;background:#f1f5f9;color:#0f172a}h1{font-size:16px;margin:0 0 16px}.row{display:flex;gap:24px;align-items:flex-start}figure{margin:0}figcaption{margin-bottom:8px;max-width:${width}px}img{display:block;width:${width}px}</style></head><body><h1>${title}</h1><div class="row">${figs.map(([cap, f]) => `<figure><figcaption><strong>${cap}</strong></figcaption><div style="border:1px solid #cbd5e1"><img src="raw/${f}"></div></figure>`).join('')}</div></body></html>`);
  await page.goto('file://' + tmp); await page.waitForTimeout(150); unlinkSync(tmp);
  const box = await page.evaluate(() => ({ w: document.body.scrollWidth, h: document.body.scrollHeight }));
  await page.setViewportSize({ width: box.w, height: Math.min(box.h, 12000) }); await page.waitForTimeout(60);
  await page.screenshot({ path: `${S}/${key}.png`, fullPage: true, type: 'png' }); made.push(key);
  await page.setViewportSize({ width: 2000, height: 800 });
};
for (const k of keys) await sheet(k, [[NAME.a, `a-${k}.png`], [NAME.b, `b-${k}.png`]], TITLE[k] || k);
const PT = { 'panel-soft': 'B only: key panel, serve (production) over its soft limit (admin)', 'panel-hard': 'B only: key panel, serve (nightly) at its hard limit (admin)', 'panel-revoked': 'B only: key panel, revoked serve (old), member', 'panel-hard-375': 'B only: key panel at 375 px' };
for (const k of bOnly) await sheet(k, [[NAME.b, `b-${k}.png`]], PT[k] || k);
await page.close(); await browser.close();
console.log(made.join('\n'));
