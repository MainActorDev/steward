// Spec sheets for the owner's pick (?v10=a) from OUT/shots/raw/pick-*.png: one captioned image per sheet.
//   PW_CORE=<playwright-core/index.mjs> OUT=<dir> node tools/pick-sheets-serve.mjs
const { chromium } = await import(process.env.PW_CORE || 'playwright-core');
import { readdirSync, writeFileSync, unlinkSync, mkdirSync } from 'node:fs';
const S = (process.env.OUT || 'serve-s0') + '/shots'; const RAW = `${S}/raw`; const OUT = `${S}/pick`; mkdirSync(OUT, { recursive: true });
const TITLE = {
  runs: 'Runs: Caller column + caller filter (1280 light, full page)', 'runs-filtered': 'Runs filtered by caller serve (production)',
  run: 'Run page header: "Caller: serve (production)" under the title', 'run-nocaller': 'Run page header: a run without a serve key',
  usage: 'Usage: "By caller" (E3), under By agent', keys: 'Project keys (admin): spend, limits, soft + hard pills, revoked serve key',
  'keys-member': 'Project keys as a member: no Edit limits, no Revoke', 'keys-dark': 'Project keys, dark', 'keys-375': 'Project keys at 375 px',
  'dlg-sv-edit-empty': 'Edit limits: key with no limits yet', 'dlg-sv-edit': 'Edit limits: serve (production)', 'dlg-sv-edit-err': 'Edit limits: validation errors (400 VALIDATION)',
  'dlg-sv-edit-race': 'Edit limits: key revoked meanwhile (409 KEY_REVOKED)', 'dlg-sv-edit-busy': 'Edit limits: saving', 'dlg-sv-edit-err-375': 'Edit limits errors at 375 px',
  'dlg-sv-edit-err-dark': 'Edit limits errors, dark', 'dlg-sv-edit-race-375': 'Edit limits 409 KEY_REVOKED at 375 px', 'dlg-sv-edit-err-375-end': 'Edit limits errors at 375 px, scrolled to the end (footer stays, last field reachable)', 'dlg-sv-edit-race-375-end': 'Edit limits 409 KEY_REVOKED at 375 px, scrolled to the end',
};
const keys = readdirSync(RAW).filter((f) => f.startsWith('pick-') && f.endsWith('.png')).map((f) => f.slice(5, -4)).sort();
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1400, height: 800 } }); const made = [];
for (const k of keys) {
  const w = k.includes('375') ? 375 : 1280; const tmp = `${S}/.tmp-pick.html`;
  writeFileSync(tmp, `<!doctype html><html><head><style>body{margin:0;padding:24px;font:14px/20px system-ui,sans-serif;background:#f1f5f9;color:#0f172a}h1{font-size:16px;margin:0 0 4px}p{margin:0 0 12px;color:#475569}img{display:block;width:${w}px;border:1px solid #cbd5e1}</style></head><body><h1>${TITLE[k] || k}</h1><p>Owner pick (2026-12-26): A keys page + B run header + E3 · <code>?v10=a</code></p><img src="raw/pick-${k}.png"></body></html>`);
  await page.goto('file://' + tmp); await page.waitForTimeout(150); unlinkSync(tmp);
  const box = await page.evaluate(() => ({ w: document.body.scrollWidth, h: document.body.scrollHeight }));
  await page.setViewportSize({ width: box.w, height: Math.min(box.h, 12000) }); await page.waitForTimeout(60);
  await page.screenshot({ path: `${OUT}/${k}.png`, fullPage: true }); made.push(k);
  await page.setViewportSize({ width: 1400, height: 800 });
}
await page.close(); await browser.close();
console.log(made.join('\n'));
