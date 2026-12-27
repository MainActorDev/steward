/** D33 / F17–F18 (7.3): the tables that the CI review found clipped at 1280 must fit their scroll wrap, on Mac and
 *  on Linux (whose fonts are wider). Every visible table on the runs page, the run peek over it, and System: the wrap
 *  does not scroll (scrollWidth <= clientWidth), and on darwin the table's natural width (max-content, every cell on
 *  one line as the CSS keeps them) leaves at least 60 px spare so the Linux fonts still fit. */
import { SCREENS, baseFor, pathOf, storageFor } from './fixtures/screens.ts';
import { expect, test } from './fixtures/test.ts';

const SPARE = process.platform === 'darwin' ? 60 : 0;

// 8.3: the E8 column on the agent page, the eval tables, the keys table's Scope column
// steward serve S5 (owner ruling: STACK, D33 extended): the runs list without callers ('runs', the seed) and with the
// sketch's callers ('sv-runs'); the keys table without serve rows ('project', the seed) and with them ('sv-keys')
for (const id of ['runs', 'run-peek-featured', 'system', 'ag-agent', 'ag-version', 'project', 'errors', 'ev-list', 'ev-suite', 'ev-run', 'ev-case', 'sv-runs', 'sv-keys']) {
  test(`D33 tables fit their wrap at 1280: ${id}`, async ({ browser }) => {
    const s = SCREENS.find((x) => x.id === id)!;
    const storage = storageFor(s.role);
    const ctx = await browser.newContext({ baseURL: baseFor(s.role), viewport: { width: 1280, height: 800 }, ...(storage ? { storageState: storage } : {}) });
    const page = await ctx.newPage();
    await s.before?.(page);
    await page.goto(pathOf(s));
    await s.after?.(page);
    await page.locator('main table tbody tr').first().waitFor();
    await page.waitForTimeout(300);
    const tables = await page.evaluate(() => [...document.querySelectorAll('main .table-wrap')].filter((w) => (w as HTMLElement).offsetParent !== null && w.querySelector('table')).map((w) => {
      const t = w.querySelector('table')!;
      const label = (t.getAttribute('aria-label') ?? t.closest('section')?.querySelector('h2')?.textContent ?? t.querySelector('thead')?.textContent ?? '').trim().slice(0, 40);
      const before = t.style.width;
      t.style.width = 'max-content';
      const natural = Math.ceil(t.getBoundingClientRect().width);
      const cols = [...t.querySelectorAll('thead tr:last-child th')].map((th) => `${(th.textContent ?? '').trim().slice(0, 8)}:${Math.round(th.getBoundingClientRect().width)}`).join(' ');
      t.style.width = before;
      return { label, client: w.clientWidth, scroll: w.scrollWidth, natural, cols };
    }));
    console.log(`FIT ${id} ${JSON.stringify(tables)}`);
    expect(tables.length).toBeGreaterThan(0);
    for (const t of tables) {
      expect.soft(t.scroll, `${t.label}: scrolls (${t.scroll} > ${t.client})`).toBeLessThanOrEqual(t.client);
      expect.soft(t.client - t.natural, `${t.label}: spare for Linux fonts (natural ${t.natural} in ${t.client})`).toBeGreaterThanOrEqual(SPARE);
    }
    await ctx.close();
  });
}

/** plan §11.2 item 5 (≥ 15 finished runs above the fold at 1280 × 800), steward serve S5: the Caller select made the runs
 *  filter bar wrap on Linux (CI: 14 rows), while it fit on darwin with 20 px to spare. So, as for the tables: the bar's
 *  natural width (its controls and gaps on one line) leaves the 60 px Linux margin on darwin, with the seed's keys
 *  ('runs') and with the sketch's serve keys loaded ('sv-runs'); and a row with the caller line is no taller than a row
 *  with the error code under the pill (the released two-line height), so callers never cost a row. */
for (const id of ['runs', 'sv-runs']) {
  test(`§11.2 density at 1280: ${id}: the filter bar on one line with the Linux margin; caller rows no taller than error rows`, async ({ browser }) => {
    const s = SCREENS.find((x) => x.id === id)!;
    const storage = storageFor(s.role);
    const ctx = await browser.newContext({ baseURL: baseFor(s.role), viewport: { width: 1280, height: 800 }, ...(storage ? { storageState: storage } : {}) });
    const page = await ctx.newPage();
    await s.before?.(page);
    await page.goto(pathOf(s));
    await s.after?.(page);
    await page.locator('[data-finished] tr[data-run]').first().waitFor();
    await page.waitForTimeout(300);
    const m = await page.evaluate(() => {
      const bar = document.querySelector('main .filters') as HTMLElement;
      const kids = [...bar.children] as HTMLElement[];
      const gap = parseFloat(getComputedStyle(bar).columnGap) || 0;
      const need = Math.ceil(kids.reduce((a, c) => a + c.getBoundingClientRect().width, 0) + gap * (kids.length - 1));
      const tops = new Set(kids.map((c) => Math.round(c.getBoundingClientRect().top / 8)));
      const rows = [...document.querySelectorAll('[data-finished] tr[data-run]')].map((tr) => ({ h: tr.getBoundingClientRect().height, err: !!tr.querySelector('.code-under'), caller: !!tr.querySelector('.sv-caller-under') }));
      const max = (f: (r: { err: boolean; caller: boolean }) => boolean) => Math.max(0, ...rows.filter(f).map((r) => r.h));
      return { need, client: bar.clientWidth, lines: tops.size, err: max((r) => r.err), caller: max((r) => r.caller), callerRows: rows.filter((r) => r.caller).length };
    });
    console.log(`DENSITY ${id} ${JSON.stringify(m)}`);
    expect.soft(m.lines, 'the filter bar wraps').toBe(1);
    expect.soft(m.client - m.need, `filter bar: spare for Linux fonts (needs ${m.need} of ${m.client})`).toBeGreaterThanOrEqual(SPARE);
    if (m.callerRows) expect.soft(m.caller, 'a caller row is taller than an error row').toBeLessThanOrEqual(m.err + 0.5);
    await ctx.close();
  });
}
