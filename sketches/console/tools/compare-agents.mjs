// Side-by-side compare sheets (A1 | A2) for the phase-7 agents round, from the shots drill-agents.mjs and
// shoot-agents-extras.mjs wrote.
//   PW_CORE=… [REC=a1|a2] [ONLY=<screen>] node tools/compare-agents.mjs <sketches/console>
// One sheet per shot key that both variants have: shots/agents-compare-<screen>-<state>-<width>-<theme>.png.
const { chromium } = await import(process.env.PW_CORE || 'playwright-core');
import { writeFileSync, existsSync, unlinkSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const DIR = process.argv[2]; const SH = join(DIR, 'shots'); const REC = process.env.REC || '';
const NAME = { a1: 'A1 agent page with tabs; version and diff as pages', a2: 'A2 agent as one page; version, diff and history in a right drawer' };
const SCREEN = { list: 'Agents list', agent: 'Agent page', aliases: 'Agent page, aliases', history: 'Alias history (prod)', version: 'Version detail', diff: 'Diff between two versions', triage: 'Agent with 312 versions', 'nf-agent': 'Unknown agent (deep link)', 'nf-version': 'Unknown version (deep link)', runs: 'Runs list, Version column', 'runs-ver': 'Runs filtered by refund-agent v3', 'runs-ver-empty': 'Runs filtered by a version with no runs', peek: 'Run peek', trace: 'Run page', audit: 'Audit log' };
const keys = readdirSync(SH).filter((f) => f.startsWith('agents-a1-') && f.endsWith('.png')).map((f) => f.slice(10, -4)).filter((k) => existsSync(join(SH, `agents-a2-${k}.png`))).filter((k) => !process.env.ONLY || k.startsWith(process.env.ONLY + '-')).sort(); // ONLY=agent rebuilds one screen's sheets
const browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}) });
const page = await browser.newPage({ viewport: { width: 2000, height: 800 } }); const made = [];
for (const key of keys) {
  const m = key.match(/^(list|agent|aliases|history|version|diff|triage|nf-agent|nf-version|runs-ver-empty|runs-ver|runs|peek|trace|audit)-(.+)-(1600|1280|760|375)-(light|dark)$/); if (!m) { console.log('skip', key); continue; }
  const [, screen, state, w, theme] = m;
  const width = w === '375' ? 375 : w === '760' ? 760 : 940;
  const fig = (v) => `<figure><figcaption><strong>${NAME[v]}${REC === v ? ' (recommended)' : ''}</strong></figcaption><img src="agents-${v}-${key}.png" style="width:${width}px"></figure>`;
  const tmp = join(SH, '.compare-tmp.html');
  writeFileSync(tmp, `<!doctype html><html><head><style>body{margin:0;padding:24px;font:14px/20px system-ui,sans-serif;background:#f1f5f9;color:#0f172a}h1{font-size:16px;margin:0 0 16px}.row{display:flex;gap:24px;align-items:flex-start}figure{margin:0}figcaption{margin-bottom:8px;max-width:${width}px}img{display:block;border:1px solid #cbd5e1}</style></head><body><h1>${SCREEN[screen] || screen} · state <code>${state}</code> · ${w} px ${theme}</h1><div class="row">${fig('a1')}${fig('a2')}</div></body></html>`);
  await page.goto('file://' + tmp); await page.waitForTimeout(150); unlinkSync(tmp);
  const box = await page.evaluate(() => ({ w: document.body.scrollWidth, h: document.body.scrollHeight }));
  await page.setViewportSize({ width: box.w, height: Math.min(box.h, 16000) }); await page.waitForTimeout(60);
  const out = `agents-compare-${key}.png`; await page.screenshot({ path: join(SH, out), fullPage: true }); made.push(out);
  await page.setViewportSize({ width: 2000, height: 800 });
}
await browser.close();
console.log(JSON.stringify({ sheets: made.length, made }));
