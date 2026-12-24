// Side-by-side compare sheets (E1 | E2) for the phase-8 evals round, from the shots drill-evals.mjs wrote.
//   PW_CORE=… [REC=e1|e2] [ONLY=<screen>] [FULL=1] node tools/compare-evals.mjs <sketches/console>
// One sheet per shot key that both variants have: shots/evals-compare-<screen>-<state>-<width>-<theme>.png, cropped to
// the viewport (what the owner sees first). FULL=1 writes shots/evals-full-<key>.png uncropped instead (for the suite
// and run pages, so the sections below the fold are visible).
const { chromium } = await import(process.env.PW_CORE || 'playwright-core');
import { writeFileSync, existsSync, unlinkSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const DIR = process.argv[2]; const SH = join(DIR, 'shots'); const REC = process.env.REC || '';
const NAME = { e1: 'E1 trend first: gate card, trend, versions, runs; run page = verdict banner + full case table', e2: 'E2 runs first: runs table with Trend / By version tabs; run page = stats strip + cases | case detail split' };
const VH = { 1600: 1000, 1280: 800, 760: 800, 375: 812 }; const FULL = process.env.FULL === '1';
const SCREEN = { list: 'Suites list', suite: 'Suite page', trend: 'Suite page, trend', 'trend-table': 'Trend as a table', versions: 'Suite page, by version', dense: 'Dense trend (640 runs, 90 d)', nogate: 'Suite without a gate (retrieval-kb)', run: 'Run page (fail)', 'run-failing': 'Run page, failing only', 'run-case': 'Run page, case selected', 'run-pass': 'Run page (pass, the baseline)', 'run-none': 'Run page (no gate)', run1k: 'Run page, 1,000 cases', case: 'Case history (128-char id)', 'case-emoji': 'Case history (emoji and /)', 'nf-suite': 'Unknown suite', 'nf-run': 'Unknown run', runs: 'Runs, eval runs included', 'runs-hidden': 'Runs, eval runs hidden', errors: 'Errors, eval toggle', audit: 'Audit log', project: 'Project & keys', system: 'System', agent: 'Agent page (E8)', 'agent-version': 'Version page (E8)' };
const keys = readdirSync(SH).filter((f) => f.startsWith('evals-e1-') && f.endsWith('.png')).map((f) => f.slice(9, -4)).filter((k) => existsSync(join(SH, `evals-e2-${k}.png`))).filter((k) => !process.env.ONLY || k.startsWith(process.env.ONLY + '-')).sort(); // ONLY=agent rebuilds one screen's sheets
const browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}) });
const page = await browser.newPage({ viewport: { width: 2000, height: 800 } }); const made = [];
for (const key of keys) {
  const m = key.match(/^(list|suite|trend-table|trend|versions|dense|nogate|run-failing|run-case|run-pass|run-none|run1k|run|case-emoji|case|nf-suite|nf-run|runs-hidden|runs|errors|audit|project|system|agent-version|agent)-(.+)-(1600|1280|760|375)-(light|dark)$/); if (!m) { console.log('skip', key); continue; }
  const [, screen, state, w, theme] = m;
  const width = w === '375' ? 375 : w === '760' ? 760 : 940; const crop = FULL ? 'none' : Math.round(VH[w] * width / Number(w)) + 'px';
  const fig = (v) => `<figure><figcaption><strong>${NAME[v]}${REC === v ? ' (recommended)' : ''}</strong></figcaption><div style="max-height:${crop};overflow:hidden;border:1px solid #cbd5e1"><img src="evals-${v}-${key}.png" style="width:${width}px"></div></figure>`;
  const tmp = join(SH, '.compare-tmp.html');
  writeFileSync(tmp, `<!doctype html><html><head><style>body{margin:0;padding:24px;font:14px/20px system-ui,sans-serif;background:#f1f5f9;color:#0f172a}h1{font-size:16px;margin:0 0 16px}.row{display:flex;gap:24px;align-items:flex-start}figure{margin:0}figcaption{margin-bottom:8px;max-width:${width}px}img{display:block}</style></head><body><h1>${SCREEN[screen] || screen} · state <code>${state}</code> · ${w} px ${theme}</h1><div class="row">${fig('e1')}${fig('e2')}</div></body></html>`);
  await page.goto('file://' + tmp); await page.waitForTimeout(150); unlinkSync(tmp);
  const box = await page.evaluate(() => ({ w: document.body.scrollWidth, h: document.body.scrollHeight }));
  await page.setViewportSize({ width: box.w, height: Math.min(box.h, 30000) }); await page.waitForTimeout(60);
  const out = FULL ? `evals-full-${key}.png` : `evals-compare-${key}.png`; await page.screenshot({ path: join(SH, out), fullPage: true }); made.push(out);
  await page.setViewportSize({ width: 2000, height: 800 });
}
await browser.close();
console.log(JSON.stringify({ sheets: made.length, made }));
