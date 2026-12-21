// Side-by-side compare sheets (A1 | A2) for the phase-4 content round, from the shots drill-content.mjs wrote.
//   PW_CORE=… CHROME_PATH=… node tools/compare-content.mjs <sketches/console>
// Writes shots/a4-compare-<screen>.png and shots/a4-index.html (every A1/A2 pair, linking the full-size PNGs).
const { chromium } = await import(process.env.PW_CORE || 'playwright-core');
import { readFileSync, writeFileSync, existsSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';

const DIR = process.argv[2]; const SH = join(DIR, 'shots');
const R = JSON.parse(readFileSync(join(DIR, 'drill-content-results.json'), 'utf8'));
const dens = (v, screen, state, w) => R.density[`${v}|${screen}|${state}|${w}|light`];
const line = (v, screen, state, w) => { const d = dens(v, screen, state, w); return d ? `${d.headerVisible} of ${d.items} items visible without scrolling (${d.fully} whole)` : ''; };
const SHEETS = [
  ['content-model-1280-light', 'Content tab, model call (1 new message + reply, earlier history stored with another run) · 1280 × 800', ['content-model', 'normal', '1280']],
  ['content-model-c-history-1280-light', 'Content tab, a first call with 40 messages · 1280 × 800 (the plan\'s reverse condition: A1 < 3 items)', ['content-model', 'c-history', '1280']],
  ['content-typical-1280-light', 'Content tab, a typical call (2 new messages + reply) · 1280 × 800', ['content-typical', 'normal', '1280']],
  ['content-tool-1280-light', 'Content tab, failed tool call (Arguments / Result) · 1280 × 800', ['content-tool', 'normal', '1280']],
  ['content-model-1280-dark', 'Content tab, model call · 1280 × 800 dark', null],
  ['content-model-1600-light', 'Content tab in the fixed detail panel · 1600 × 1000', ['content-model', 'normal', '1600']],
  ['content-model-760-light', 'Content tab at the 760 px fold · 760 × 800', ['content-model', 'normal', '760']],
  ['content-model-c-history-760-light', 'First call with 40 messages at the 760 px fold · 760 × 800', ['content-model', 'c-history', '760']],
  ['content-model-375-light', 'Content tab on a phone · 375 × 812', ['content-model', 'normal', '375']],
  ['content-model-c-history-375-light', 'First call with 40 messages on a phone · 375 × 812', ['content-model', 'c-history', '375']],
  ['project-c-errors-1280-light', 'Project page, Run content: adding a rule that fails RULE_TOO_SLOW (A1 inline form, A2 dialog) · 1280 × 800', null],
  ['project-375-light', 'Project page, Run content on a phone · 375 × 812', null],
];
const browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}) });
const page = await browser.newPage({ viewport: { width: 2000, height: 800 } });
const made = [];
for (const [key, title, m] of SHEETS) {
  const a = join(SH, `a4-a1-${key}.png`), b = join(SH, `a4-a2-${key}.png`);
  if (!existsSync(a) || !existsSync(b)) { console.log('missing', key); continue; }
  const narrow = key.includes('-375-');
  const w = narrow ? 375 : key.includes('-760-') ? 760 : 940;
  const fig = (v, f, name) => `<figure><figcaption><strong>${name}</strong>${m ? `<span>${line(v, ...m)}</span>` : ''}</figcaption><img src="${f.split('/').pop()}" style="width:${w}px"></figure>`;
  const tmp = join(SH, '.compare-tmp.html');
  writeFileSync(tmp, `<!doctype html><html><head><style>body{margin:0;padding:24px;font:14px/20px system-ui,-apple-system,sans-serif;background:#f1f5f9;color:#0f172a}h1{font-size:16px;margin:0 0 16px}.row{display:flex;gap:24px;align-items:flex-start}figure{margin:0}figcaption{display:flex;flex-direction:column;margin-bottom:8px}figcaption span{color:#475569;font-size:12px}img{display:block;border:1px solid #cbd5e1}</style></head><body><h1>${title}</h1><div class="row">${fig('a1', a, 'A1 transcript (recommended)')}${fig('a2', b, 'A2 compact')}</div></body></html>`);
  await page.goto('file://' + tmp); await page.waitForTimeout(200); unlinkSync(tmp);
  const box = await page.evaluate(() => ({ w: document.body.scrollWidth, h: document.body.scrollHeight }));
  await page.setViewportSize({ width: box.w, height: box.h }); await page.waitForTimeout(80);
  const out = join(SH, `a4-compare-${key}.png`); await page.screenshot({ path: out, fullPage: true }); made.push(`a4-compare-${key}.png`);
  await page.setViewportSize({ width: 2000, height: 800 });
}
await browser.close();
// local index: every A1/A2 pair side by side, linking the full-size PNGs; shared screens listed below
const { readdirSync } = await import('node:fs');
const files = readdirSync(SH).filter((f) => f.startsWith('a4-') && f.endsWith('.png'));
const pairs = [...new Set(files.filter((f) => f.startsWith('a4-a1-')).map((f) => f.slice(6)))].sort();
const shared = files.filter((f) => f.startsWith('a4-shared-')).sort();
const cell = (f) => (files.includes(f) ? `<a href="${f}"><img src="${f}" loading="lazy"></a>` : '<em>not drawn</em>');
writeFileSync(join(SH, 'a4-index.html'), `<!doctype html><meta charset="utf-8"><title>Phase 4 content sketches: A1 vs A2</title><style>body{font:14px system-ui,sans-serif;margin:24px}table{border-collapse:collapse}td,th{vertical-align:top;padding:8px;border-bottom:1px solid #ddd;text-align:left}img{width:560px;border:1px solid #ccc}.s img{width:420px}</style><h1>Phase 4 content sketches: A1 transcript vs A2 compact</h1><p>Compare sheets: ${made.map((f) => `<a href="${f}">${f}</a>`).join(' · ')}</p><table><tr><th>Screen</th><th>A1 transcript</th><th>A2 compact</th></tr>${pairs.map((p) => `<tr><td>${p.replace('.png', '')}</td><td>${cell('a4-a1-' + p)}</td><td>${cell('a4-a2-' + p)}</td></tr>`).join('')}</table><h2>Shared by both variants</h2><div class="s">${shared.map((f) => `<p>${f}<br>${cell(f)}</p>`).join('')}</div>`);
console.log(JSON.stringify({ sheets: made.length, made }));
