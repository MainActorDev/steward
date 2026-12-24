// Phase-9 smoke: loads each reach screen/state in both variants (1280 light) and reports page errors and a few
// literal checks. Run from the main checkout's console/web (where @playwright/test resolves):
//   PW_CORE=<playwright-core>/index.mjs timeout 240 node <sketch>/tools/smoke-reach.mjs
const { chromium } = await import(process.env.PW_CORE || 'playwright-core');
const FILE = new URL('../variant-a.html', import.meta.url);
const OR = '4bf92f3577b34da6';
const CASES = [
  ['#/admin/projects/support-bot', 'normal', 'Spans today|Connect an app'],
  ['#/admin/projects/support-bot', 'r-otlp-cap', 'Daily span limit reached'],
  ['#/admin/projects/support-bot', 'r-key-serve', 'for callers of steward serve'],
  ['#/admin/projects/support-bot', 'r-key-serve-secret', 'Serve key created'],
  ['#/p/support-bot/runs', 'normal', 'kb-answerer'],
  [`#/p/support-bot/runs/${OR}?span=b6c7d8e9f0a1c23d`, 'normal', 'no price for'],
  [`#/p/support-bot/runs/${OR}?span=c1d2e3f4a5b60718`, 'normal', 'exception.type'],
  ['#/admin/prices', 'normal', 'gpt-4o'],
  ['#/admin/prices', 'r-imp-preview', 'Preview'],
  ['#/admin/prices', 'r-price-err', 'Check the highlighted fields'],
  ['#/admin/system', 'r-purge', 'Project deletes in progress'],
  ['#/admin/audit', 'normal', 'Set the price of gpt-4o'],
  ['#/p/support-bot/errors', 'normal', 'TimeoutError'],
  ['#/p/support-bot/budgets', 'r-bud-mixed', 'Stoppable spend'],
];
const browser = await chromium.launch();
let bad = 0;
for (const v of ['a', 'b']) for (const [hash, state, want] of CASES) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errs = []; page.on('pageerror', (x) => errs.push(String(x)));
  const h = v === 'b' && hash === '#/admin/prices' ? '#/p/support-bot/usage?tab=prices' : hash; // B draws prices as a Usage tab
  await page.goto(`${FILE.href}?v9=${v}&state=${state}${h}`);
  await page.waitForTimeout(250);
  const text = await page.evaluate(() => document.body.innerText);
  const ok = new RegExp(want).test(text);
  if (!ok || errs.length) bad++;
  console.log(`${ok && !errs.length ? 'ok ' : 'BAD'} v9=${v} ${state} ${hash}${ok ? '' : ` (missing /${want}/)`}${errs.length ? ' errors: ' + errs.join(' | ') : ''}`);
  await page.close();
}
await browser.close();
console.log(bad ? `${bad} bad` : 'all ok');
process.exit(bad ? 1 : 0);
