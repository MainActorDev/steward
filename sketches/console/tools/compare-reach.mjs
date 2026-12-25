// Side-by-side compare sheets (A | B) for the phase-9 reach round, from the shots drill-reach.mjs wrote.
//   PW_CORE=… [REC=a|b] [ONLY=<screen>] node tools/compare-reach.mjs <sketches/console>
// One sheet per shot key both variants have: shots/reach/<screen>-<state>-<width>-<theme>.png. Page states are FULL
// page (sections below the fold, e.g. the System OTLP row, the purge queue and the budget card, are in the sheet);
// dialog states are the viewport capture. Also writes shots/reach/README-sheets.md listing every sheet.
const { chromium } = await import(process.env.PW_CORE || 'playwright-core');
import { writeFileSync, existsSync, unlinkSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const DIR = process.argv[2]; const OUT = join(DIR, 'shots', 'reach'); const RAW = join(OUT, 'raw'); const REC = process.env.REC || '';
const NAME = { a: 'A “own places”: own OpenTelemetry section · Admin “Model prices” page · tag in the Agent cell · trace callout · own System section · two meters', b: 'B “folded in”: Connect-an-app tabs · prices as a Usage tab · tag in the Status cell · trace title pill · OTLP inside System Ingest · one stacked meter' };
const SCREEN = { project: 'S1/S2 Project & keys', runs: 'S3 Runs', trace: 'S4 OTLP trace', 'trace-unpriced': 'S4 OTLP trace, unpriced call selected', 'trace-exc': 'S4 OTLP trace, exception span selected', prices: 'S5 Model prices', usage: 'Usage page', system: 'S6 System', audit: 'S7 Audit log', errors: 'S8 Errors', budgets: 'S9 Budgets card (OQ6)' };
const RE = /^(trace-unpriced|trace-exc|trace|project|runs|prices|usage|system|audit|errors|budgets)-(.+)-(1600|1280|760|375)-(light|dark)$/;
const keys = readdirSync(RAW).filter((f) => f.startsWith('a-') && f.endsWith('.png')).map((f) => f.slice(2, -4)).filter((k) => existsSync(join(RAW, `b-${k}.png`))).filter((k) => !process.env.ONLY || k.startsWith(process.env.ONLY + '-')).sort();
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 2000, height: 800 } }); const made = [];
for (const key of keys) {
  const m = key.match(RE); if (!m) { console.log('skip', key); continue; }
  const [, screen, state, w, theme] = m;
  const width = w === '375' ? 375 : w === '760' ? 760 : 940;
  const fig = (v) => `<figure><figcaption><strong>${NAME[v]}${REC === v ? ' (recommended)' : ''}</strong></figcaption><div style="border:1px solid #cbd5e1"><img src="raw/${v}-${key}.png" style="width:${width}px"></div></figure>`;
  const tmp = join(OUT, '.compare-tmp.html');
  writeFileSync(tmp, `<!doctype html><html><head><style>body{margin:0;padding:24px;font:14px/20px system-ui,sans-serif;background:#f1f5f9;color:#0f172a}h1{font-size:16px;margin:0 0 16px}.row{display:flex;gap:24px;align-items:flex-start}figure{margin:0}figcaption{margin-bottom:8px;max-width:${width}px}img{display:block}</style></head><body><h1>${SCREEN[screen] || screen} · state <code>${state}</code> · ${w} px · ${theme}</h1><div class="row">${fig('a')}${fig('b')}</div></body></html>`);
  await page.goto('file://' + tmp); await page.waitForTimeout(150); unlinkSync(tmp);
  const box = await page.evaluate(() => ({ w: document.body.scrollWidth, h: document.body.scrollHeight }));
  await page.setViewportSize({ width: box.w, height: Math.min(box.h, 16000) }); await page.waitForTimeout(60);
  const out = `${key}.png`; await page.screenshot({ path: join(OUT, out), fullPage: true }); made.push([out, screen, state, w, theme]);
  await page.setViewportSize({ width: 2000, height: 800 });
}
await page.close(); await browser.close();
if (!process.env.ONLY) {
  const rows = made.map(([f, s, st, w, t]) => `| [${f}](${f}) | ${SCREEN[s] || s} | \`${st}\` | ${w} | ${t} |`).join('\n');
  writeFileSync(join(OUT, 'README-sheets.md'), `# Phase 9 (reach, G8) compare sheets\n\nLeft: variant A (own places). Right: variant B (folded in). Made by \`tools/compare-reach.mjs\` from the shots of \`tools/drill-reach.mjs --shots\` (raw shots in \`raw/\`). Page states are full-page captures (lower sections included); dialog states are 1280×800-style viewport captures at their width. States starting with \`x-\` have extras on (\`?x9=\`); \`member-\` is the member role.\n\n${made.length} sheets.\n\n| Sheet | Screen | State | Width | Theme |\n|---|---|---|---|---|\n${rows}\n`);
}
console.log(JSON.stringify({ sheets: made.length }));
