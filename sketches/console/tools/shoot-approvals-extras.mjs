// Extras shots for the phase-6 approvals round: every designer extra ticked (?x6=badge,lastcheck,bulk,notify), per variant.
//   PW_CORE=… node tools/shoot-approvals-extras.mjs <sketches/console>
// Writes shots/a6-<variant>-inbox-extras-1280-light.png (full page), …-inbox-extras-x-1-1280-light.png (row opened)
// and …-runs-extras-1280-light.png (the nav badge seen from another page). compare-approvals.mjs pairs them.
const { chromium } = await import(process.env.PW_CORE || 'playwright-core');
import { join } from 'node:path';

const DIR = process.argv[2]; const file = 'file://' + join(DIR, 'variant-a.html');
const UNROLL = 'html,body,#app{height:auto!important;min-height:0!important;overflow:visible!important}.a-shell,.a-main{height:auto!important;min-height:0!important;overflow:visible!important}.a-content{overflow:visible!important;height:auto!important;flex:none!important}';
const browser = await chromium.launch({ headless: true }); const made = []; const overlaps = []; let n = 0;
for (const v of ['a1', 'a2']) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  for (const [name, state, hash, full] of [['inbox-extras', '', '#/p/support-bot/approvals', true], ['inbox-extras-x-1', 'ap-x-1', '#/p/support-bot/approvals', v === 'a2'], ['runs-extras', '', '#/p/support-bot/runs', false]]) {
    await page.goto(`${file}?n=${++n}&v6=${v}&x6=badge,lastcheck,bulk,notify${state ? `&state=${state}` : ''}${hash}`); await page.waitForTimeout(250);
    if (full) await page.addStyleTag({ content: UNROLL });
    // same row-overlap check as drill-approvals.mjs: painted cell text (clipped by overflow-hiding ancestors) never intersects
    const ov = await page.evaluate(() => {
      const box = (cell) => { const out = []; const tw = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT); for (let t = tw.nextNode(); t; t = tw.nextNode()) { if (!t.textContent.trim() || t.parentElement.closest('.sr-only')) continue; const rg = document.createRange(); rg.selectNodeContents(t); for (const q of rg.getClientRects()) { let r = { l: q.left, r: q.right, t: q.top, b: q.bottom }; for (let p = t.parentElement; p && p !== cell.parentElement; p = p.parentElement) if (getComputedStyle(p).overflowX !== 'visible') { const c = p.getBoundingClientRect(); r = { l: Math.max(r.l, c.left), r: Math.min(r.r, c.right), t: Math.max(r.t, c.top), b: Math.min(r.b, c.bottom) }; } if (r.r - r.l > 0.5 && r.b - r.t > 0.5) out.push(r); } } return out; };
      const hits = []; for (const tr of document.querySelectorAll('tr')) { if (!tr.getClientRects().length) continue; const cs = [...tr.cells].map(box); for (let i = 0; i < cs.length; i++) for (let j = i + 1; j < cs.length; j++) for (const a of cs[i]) for (const b of cs[j]) if (Math.min(a.r, b.r) - Math.max(a.l, b.l) > 1 && Math.min(a.b, b.b) - Math.max(a.t, b.t) > 1) hits.push(`${tr.closest('table').className} row ${tr.rowIndex} cells ${i}×${j}`); }
      return [...new Set(hits)];
    });
    if (ov.length) overlaps.push({ v, name, ov });
    const f = `a6-${v}-${name}-1280-light.png`; await page.screenshot({ path: join(DIR, 'shots', f), fullPage: full }); made.push(f);
  }
  await page.close();
}
await browser.close();
console.log(JSON.stringify({ shots: made.length, made, overlaps }));
