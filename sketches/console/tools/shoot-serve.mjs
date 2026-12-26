// Shots for the S0 serve sketch round (?v10).
//   PW_CORE=<playwright-core/index.mjs> OUT=<dir> node tools/shoot-serve.mjs "$PWD" shots   (base: needs OUT/base/variant-a.html, the pre-phase build)
// One Chromium, one page at a time (closed after each shot).
//   node shoot.mjs <sketch dir> <mode: base|shots> [ONLY=substr]
const { chromium } = await import(process.env.PW_CORE || 'playwright-core');
import { writeFileSync, mkdirSync } from 'node:fs';
const [dir, mode] = process.argv.slice(2);
const S = process.env.OUT || 'serve-s0'; // output dir (shots/raw, shots/*.png)
const OUT = `${S}/shots/raw`; mkdirSync(OUT, { recursive: true });
const FEAT = 'FEATURED';
const jobs = [];
if (mode === 'base') {
  // inertness: 3 earlier screens with no ?v10, from the pre-phase build (base) and the new build (new)
  for (const [tag, file] of [['base', `${S}/base/variant-a.html`], ['new', `${dir}/variant-a.html`]]) {
    for (const [n, h] of [['runs', '#/p/support-bot/runs'], ['project', '#/admin/projects/support-bot'], ['trace', `#/p/support-bot/runs/${FEAT}`]]) {
      for (const q of ['', 'v9=a&']) jobs.push({ name: `inert-${tag}-${n}${q ? '-v9a' : ''}`, file, q: q.replace(/&$/, ''), h, w: 1280, theme: 'light', full: true });
    }
  }
} else if (mode === 'pick') {
  // the owner's pick (?v10=a): spec sheets, one variant
  const file = `${dir}/variant-a.html`;
  const L = (name, q, h, o = {}) => jobs.push({ name: `pick-${name}`, file, q: `v10=a${q ? '&' + q : ''}`, h, w: 1280, theme: 'light', full: true, ...o });
  L('runs', '', '#/p/support-bot/runs');
  L('runs-filtered', '', '#/p/support-bot/runs?caller=c7e2a90d14b6f358');
  L('run', '', `#/p/support-bot/runs/${FEAT}`, { full: false });
  L('run-nocaller', '', '#/p/support-bot/runs/NOCALLER', { full: false });
  L('usage', '', '#/p/support-bot/usage', { section: '.sv-usage' });
  L('keys', '', '#/admin/projects/support-bot', { section: true });
  L('keys-member', 'role=member', '#/admin/projects/support-bot', { section: true });
  L('keys-dark', 'theme=dark', '#/admin/projects/support-bot', { section: true, theme: 'dark' });
  L('keys-375', '', '#/admin/projects/support-bot', { w: 375, section: true });
  for (const s of ['sv-edit-empty', 'sv-edit', 'sv-edit-err', 'sv-edit-race', 'sv-edit-busy']) L(`dlg-${s}`, `state=${s}`, '#/admin/projects/support-bot', { full: false, dialog: true });
  L('dlg-sv-edit-err-375', 'state=sv-edit-err', '#/admin/projects/support-bot', { w: 375, full: false, dialog: true });
  L('dlg-sv-edit-err-dark', 'theme=dark&state=sv-edit-err', '#/admin/projects/support-bot', { full: false, dialog: true, theme: 'dark' });
  L('dlg-sv-edit-race-375', 'state=sv-edit-race', '#/admin/projects/support-bot', { w: 375, full: false, dialog: true });
} else {
  const file = `${dir}/variant-a.html`;
  for (const v of ['a', 'b']) {
    const L = (name, q, h, o = {}) => jobs.push({ name: `${v}-${name}`, file, q: `v10=${v}${q ? '&' + q : ''}`, h, w: 1280, theme: 'light', full: true, ...o });
    L('runs', '', '#/p/support-bot/runs');
    L('runs-filtered', '', '#/p/support-bot/runs?caller=c7e2a90d14b6f358');
    L('run', '', `#/p/support-bot/runs/${FEAT}`, { full: false });
    L('keys', '', '#/admin/projects/support-bot', { section: true });
    L('keys-member', 'role=member', '#/admin/projects/support-bot', { section: true });
    if (v === 'b') { L('panel-soft', '', '#/admin/projects/support-bot?key=c7e2a90d14b6f358', { full: false, section: true }); L('panel-hard', '', '#/admin/projects/support-bot?key=9b41d6e0a2c7f835', { full: false, section: true }); L('panel-revoked', 'role=member', '#/admin/projects/support-bot?key=5e8d2c41f0a7b396', { full: false, section: true }); }
    for (const s of ['sv-edit-empty', 'sv-edit', 'sv-edit-err', 'sv-edit-race']) L(`dlg-${s}`, `state=${s}`, '#/admin/projects/support-bot', { full: false, dialog: true });
    for (const w of [375]) {
      L(`keys-${w}`, '', '#/admin/projects/support-bot', { w, section: true });
      L(`dlg-sv-edit-err-${w}`, 'state=sv-edit-err', '#/admin/projects/support-bot', { w, full: false, dialog: true });
      if (v === 'b') L(`panel-hard-${w}`, '', '#/admin/projects/support-bot?key=9b41d6e0a2c7f835', { w, full: false });
    }
    L('keys-dark', 'theme=dark', '#/admin/projects/support-bot', { section: true, theme: 'dark' });
    L('dlg-sv-edit-err-dark', 'theme=dark&state=sv-edit-err', '#/admin/projects/support-bot', { full: false, dialog: true, theme: 'dark' });
    L('runs-x', 'x10=spark,copylink,usagecol', '#/p/support-bot/usage', { section: '.sv-usage' });
    L('keys-x', 'x10=spark,copylink,usagecol', '#/admin/projects/support-bot', { section: true });
  }
}
const only = process.env.ONLY;
const browser = await chromium.launch({ headless: true });
const report = [];
for (const j of jobs) {
  if (only && !j.name.includes(only)) continue;
  const page = await browser.newPage({ viewport: { width: j.w, height: 800 } });
  const errs = []; page.on('pageerror', (x) => errs.push(String(x)));
  let h = j.h;
  if (h.includes('NOCALLER')) { await page.goto(`file://${j.file}${j.q ? '?' + j.q : ''}#/p/support-bot/runs`); await page.waitForTimeout(150); const id = await page.evaluate(() => { const row = [...document.querySelectorAll('tbody tr')].find((tr) => tr.querySelector('td.sv-c-caller .muted') && /ok|error/i.test(tr.textContent) && tr.querySelector('a[href*="/runs/"]')); return row && row.querySelector('a[href*="/runs/"]').getAttribute('href').split('/runs/')[1]; }); h = h.replace('NOCALLER', id || 'missing'); }
  if (h.includes(FEAT)) { await page.goto(`file://${j.file}${j.q ? '?' + j.q : ''}#/p/support-bot/runs`); await page.waitForTimeout(150); const id = await page.evaluate(() => window.SK.runs.find((r) => r.featured).run_id); h = h.replace(FEAT, id); }
  const url = `file://${j.file}${j.q ? '?' + j.q : ''}${h}`;
  await page.goto(url); await page.waitForTimeout(400);
  if (j.theme === 'dark') await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
  await page.waitForTimeout(100);
  const m = await page.evaluate(() => {
    const r = {};
    r.overflow = [...document.querySelectorAll('.table-wrap')].map((w) => w.scrollWidth - w.clientWidth).filter((x) => x > 0);
    r.docOverflow = document.documentElement.scrollWidth - window.innerWidth;
    const f = document.querySelector('.dlg-foot'); if (f) { const b = f.getBoundingClientRect(); r.footer = [Math.round(b.top), Math.round(b.bottom), window.innerHeight]; const d = document.querySelector('.dlg'); r.dlgScroll = d.scrollHeight - d.clientHeight; }
    // two cells' visible text overlapping in one row
    let ov = 0; for (const tr of document.querySelectorAll('.sv-keys tr, .tbl-runs tr')) { const bx = [...tr.children].map((c) => { const rg = document.createRange(); rg.selectNodeContents(c); const rr = rg.getBoundingClientRect(); return rr; }); for (let i = 0; i + 1 < bx.length; i++) if (bx[i].width && bx[i + 1].width && bx[i].right > bx[i + 1].left + 1) ov++; } r.cellOverlap = ov;
    return r;
  });
  if (j.section) { await page.evaluate((sel) => { const el = (typeof sel === 'string' && document.querySelector(sel)) || document.querySelector('.sv-keys') || document.querySelector('h2.h-sec'); if (el) el.scrollIntoView({ block: 'start' }); }, j.section); await page.waitForTimeout(80); }
  await page.screenshot({ path: `${OUT}/${j.name}.png`, fullPage: !!j.full && !j.section });
  if (j.dialog) { await page.evaluate(() => { const d = document.querySelector('.dlg'); if (d) d.scrollTop = d.scrollHeight; }); await page.waitForTimeout(60); const fb = await page.evaluate(() => { const f = document.querySelector('.dlg-foot'); if (!f) return null; const b = f.getBoundingClientRect(); return [Math.round(b.top), Math.round(b.bottom), window.innerHeight]; }); m.footerEnd = fb; }
  report.push({ name: j.name, errs, ...m });
  await page.close();
}
await browser.close();
writeFileSync(`${S}/shots/report-${mode}.json`, JSON.stringify(report, null, 1));
for (const r of report) console.log(r.name, JSON.stringify({ e: r.errs.length ? r.errs : undefined, ov: r.overflow?.length ? r.overflow : undefined, doc: r.docOverflow || undefined, foot: r.footer, footEnd: r.footerEnd, cell: r.cellOverlap || undefined }));
