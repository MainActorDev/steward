// Interaction drill: real clicks and keys through each variant's own handlers (filters, drawer, trace tree,
// next error, splitter, project switcher, key shown once, member view, theme, later items, narrow sidebar).
// Run from a directory where playwright-core is installed: node <path>/tools/interact.mjs <path to sketches/console>
import { chromium } from 'playwright-core';
const DIR = process.argv[2];
const b = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}) });
const out = [];
const ok = (name, cond) => out.push(`${cond ? 'PASS' : 'FAIL'} ${name}`);
for (const v of ['a', 'b']) {
  const p = await b.newPage({ viewport: { width: 1280, height: 800 } });
  const errs = []; p.on('pageerror', (e) => errs.push(String(e))); p.setDefaultTimeout(4000);
  const f = `file://${DIR}/variant-${v}.html`;
  await p.goto(f + '#/p/support-bot/runs'); await p.waitForTimeout(200);
  // filter chip
  await p.click('.chip[data-val=error]'); await p.waitForTimeout(100);
  const allErr = await p.$$eval('.tbl-runs tbody tr:not(.a-group-row)', (rs) => rs.filter((r) => !r.closest('.a-group')).every((r) => r.textContent.includes('Error')));
  ok(`${v} status chip filters to errors`, allErr && (await p.evaluate(() => location.hash.includes('status=error'))));
  await p.click('[data-action=filter-clear]'); await p.waitForTimeout(100);
  // open a run
  await p.click('.tbl-runs tbody tr:not(.a-group-row) >> nth=6'); await p.waitForTimeout(250);
  if (v === 'a') { ok('a row opens peek drawer', await p.isVisible('.a-drawer')); await p.keyboard.press('Escape'); await p.waitForTimeout(150); ok('a Esc closes drawer', !(await p.isVisible('.a-drawer'))); }
  else ok('b row opens run page', await p.evaluate(() => /runs\/[0-9a-f]{16}/.test(location.hash)));
  // trace: select span, next error, collapse
  const feat = await p.evaluate(() => window.SK.FEATURED);
  await p.goto(f + '#/p/support-bot/runs/' + feat); await p.waitForTimeout(200);
  await p.click('[data-action=next-error]'); await p.waitForTimeout(150);
  const selErr = await p.$eval('[data-span-row][aria-selected=true]', (r) => r.textContent);
  ok(`${v} next error selects a failed span`, /Error|Denied/.test(selErr));
  const before = await p.$$eval('[data-span-row]', (r) => r.length);
  await p.click('[data-action=tree-toggle] >> nth=1'); await p.waitForTimeout(150);
  const after = await p.$$eval('[data-span-row]', (r) => r.length);
  ok(`${v} collapse hides children (${before} → ${after})`, after < before);
  await p.focus('[data-span-row] >> nth=0'); await p.keyboard.press('ArrowDown'); await p.keyboard.press('Enter'); await p.waitForTimeout(150);
  ok(`${v} keyboard selects span`, await p.evaluate(() => location.hash.includes('span=')));
  if (v === 'b') { const w0 = await p.$eval('.b-pane-tree', (e) => e.getBoundingClientRect().width); await p.focus('[data-splitter]'); for (let i = 0; i < 5; i++) await p.keyboard.press('ArrowLeft'); await p.waitForTimeout(100); const w1 = await p.$eval('.b-pane-tree', (e) => e.getBoundingClientRect().width); ok(`b splitter keys resize (${Math.round(w0)} → ${Math.round(w1)})`, w1 < w0 - 50); }
  // switcher
  await p.click('[data-action=switcher]'); await p.waitForTimeout(150);
  await p.fill('[data-input=switch-filter]', 'docs'); await p.waitForTimeout(100);
  const vis = await p.$$eval('[role=listbox] li', (l) => l.filter((x) => !x.hidden).length);
  ok(`${v} switcher filters (${vis} left)`, vis === 1);
  await p.click('[role=listbox] li:not([hidden]) a'); await p.waitForTimeout(150);
  ok(`${v} switcher navigates`, await p.evaluate(() => location.hash.includes('docs-search')));
  // key once dialog
  await p.goto(f + '#/admin/projects/support-bot'); await p.waitForTimeout(150);
  await p.click('[data-action=new-key]'); await p.waitForTimeout(100); await p.click('.dlg-foot .btn-primary'); await p.waitForTimeout(150);
  ok(`${v} key shown once dialog`, (await p.textContent('.dlg')).includes('stw_9c41d7e2a0b35f68_'));
  await p.keyboard.press('Escape'); await p.waitForTimeout(100);
  // member sees no admin buttons
  await p.goto(f + '?role=member#/admin/projects/support-bot'); await p.waitForTimeout(150);
  ok(`${v} member: no create/revoke/delete`, (await p.$$('[data-action=new-key],[data-action=revoke-key],[data-action=delete-project]')).length === 0 && (await p.isVisible('.member-note')));
  await p.goto(f + '?role=member#/admin/users'); await p.waitForTimeout(150);
  ok(`${v} member: no user actions`, (await p.$$('[data-action=new-user],[data-action=user-menu],[data-action=revoke-all]')).length === 0);
  // theme toggle via strip
  await p.click('[data-mock=theme][data-val=dark]'); await p.waitForTimeout(300);
  ok(`${v} theme switch to dark`, (await p.evaluate(() => document.documentElement.dataset.theme)) === 'dark' && (await p.evaluate(() => getComputedStyle(document.body).backgroundColor)) !== 'rgb(255, 255, 255)');
  // later toggle hides later nav
  await p.goto(f + '?later=0#/p/support-bot/runs'); await p.waitForTimeout(150);
  ok(`${v} later=0 hides later destinations`, (await p.$$('.is-later')).length === 0);
  await p.goto(f + '#/p/support-bot/runs'); await p.waitForTimeout(150);
  ok(`${v} later items marked`, (await p.$$('.is-later')).length === 4);
  ok(`${v} no page errors`, errs.length === 0);
  if (errs.length) console.log(errs);
  await p.close();
}
// narrow: A drawer nav opens/closes
const p = await b.newPage({ viewport: { width: 375, height: 812 } });
await p.goto(`file://${DIR}/variant-a.html#/p/support-bot/runs`); await p.waitForTimeout(150);
ok('a 375 sidebar hidden', !(await p.isVisible('.a-side .a-nav-item')));
await p.click('[data-action=nav-open]'); await p.waitForTimeout(400);
ok('a 375 menu opens sidebar', await p.isVisible('.a-side .a-nav-item'));
await p.keyboard.press('Escape'); await p.waitForTimeout(400);
ok('a 375 Esc closes sidebar', !(await p.isVisible('.a-side .a-nav-item')));
console.log(out.join('\n'));
await b.close();
