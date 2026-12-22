// Extras shots for the phase-6 approvals round: every designer extra ticked (?x6=badge,lastcheck,bulk,notify), per variant.
//   PW_CORE=… node tools/shoot-approvals-extras.mjs <sketches/console>
// Writes shots/a6-<variant>-inbox-extras-1280-light.png (full page), …-inbox-extras-x-1-1280-light.png (row opened)
// and …-runs-extras-1280-light.png (the nav badge seen from another page). compare-approvals.mjs pairs them.
const { chromium } = await import(process.env.PW_CORE || 'playwright-core');
import { join } from 'node:path';

const DIR = process.argv[2]; const file = 'file://' + join(DIR, 'variant-a.html');
const UNROLL = 'html,body,#app{height:auto!important;min-height:0!important;overflow:visible!important}.a-shell,.a-main{height:auto!important;min-height:0!important;overflow:visible!important}.a-content{overflow:visible!important;height:auto!important;flex:none!important}';
const browser = await chromium.launch({ headless: true }); const made = []; let n = 0;
for (const v of ['a1', 'a2']) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  for (const [name, state, hash, full] of [['inbox-extras', '', '#/p/support-bot/approvals', true], ['inbox-extras-x-1', 'ap-x-1', '#/p/support-bot/approvals', v === 'a2'], ['runs-extras', '', '#/p/support-bot/runs', false]]) {
    await page.goto(`${file}?n=${++n}&v6=${v}&x6=badge,lastcheck,bulk,notify${state ? `&state=${state}` : ''}${hash}`); await page.waitForTimeout(250);
    if (full) await page.addStyleTag({ content: UNROLL });
    const f = `a6-${v}-${name}-1280-light.png`; await page.screenshot({ path: join(DIR, 'shots', f), fullPage: full }); made.push(f);
  }
  await page.close();
}
await browser.close();
console.log(JSON.stringify({ shots: made.length, made }));
