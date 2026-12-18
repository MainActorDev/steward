/** Sessions (contract §9; sketch blocks.js:200-230), Errors (contract §10; blocks.js:120-140) and Usage (contract §11;
 *  blocks.js:232-266): lists, the session drawer (Esc returns focus to the row), errors counted once with the code's
 *  meaning and "unknown code", the plain-SVG chart (role img, a label naming range and grouping, a title per bar, the
 *  unpriced model in the legend and not drawn), the ranges, all unpriced. */
import { OFF_URL } from './fixtures/env.ts';
import { READS, stub, transform } from './fixtures/states.ts';
import { AS_ADMIN, AS_MEMBER, expect, seed, test } from './fixtures/test.ts';

const P = '/p/support-bot';

test.describe('sessions (admin)', () => {
  test.use(AS_ADMIN);
  test('columns, newest activity first, the runs-without-session note; the drawer lists its runs; Esc', async ({ page }) => {
    await page.goto(`${P}/sessions`);
    const t = page.locator('[data-table="sessions"]');
    await expect(t.locator('thead th')).toHaveText(['Session', 'Last run', 'Runs', 'Agents', 'Errors', 'Tokens', 'Cost']);
    await expect(t.locator('tbody tr')).toHaveCount(14);
    await expect(page.locator('[data-no-session]')).toHaveText(/^\d+ runs have no session and are not listed\.$/);
    const row = t.locator('tr[data-session="conv_8f2a41d0c39e4b7aa1f3"]');
    await row.focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/sessions\/conv_8f2a41d0c39e4b7aa1f3$/);
    const d = page.locator('[data-session-drawer]');
    await expect(d.locator('h2')).toHaveText('conv_8f2a41d0c39e4b7aa1f3');
    await expect(d.locator('[data-table="session-runs"] tbody tr').first()).toBeVisible();
    // the featured run with its two sub-runs, indented under it
    await expect(d.locator(`[data-table="session-runs"] tr[data-run="${seed().featured.runId}"]`)).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(d).toHaveCount(0);
    await expect(row).toBeFocused();
  });
  test('empty; error', async ({ page }) => {
    await stub(page, 'empty', READS.sessions);
    await page.goto(`${P}/sessions`);
    await expect(page.getByText('No sessions yet')).toBeVisible();
    await page.unrouteAll();
    await stub(page, 'error', READS.sessions);
    await page.goto(`${P}/sessions`);
    await expect(page.locator('main [data-problem]')).toBeVisible();
  });
});

test.describe('errors (admin)', () => {
  test.use(AS_ADMIN);
  test('grouped by where and code, counted once; meaning; unknown code; the derived abandoned group; Newest run → the span', async ({ page }) => {
    await page.goto(`${P}/errors`);
    const t = page.locator('[data-table="errors"]');
    await expect(t.locator('thead th')).toHaveText(['Error', 'Where', 'Count', 'Runs', 'First seen', 'Last seen', 'Example']);
    await expect(t.locator('[data-error="TOOL_THREW"]').first()).toContainText('the tool raised an exception');
    await expect(t.locator('[data-error="HOOK_DENIED"]')).toContainText('send_email');
    const unk = t.locator('[data-error="X_INVENTORY_UPSTREAM_SCHEMA_CHANGED"]');
    await expect(unk).toContainText('unknown code');
    await expect(t.locator('[data-error="ABANDONED"]')).toContainText('(derived)');
    // counts descend (D7: each failed span once)
    const counts = (await t.locator('tbody tr td:nth-child(3)').allInnerTexts()).map((x) => Number(x.replace(/,/g, '')));
    const real = counts.slice(0, -1);
    expect(real).toEqual([...real].sort((a, b) => b - a));
    await t.locator('[data-error="HOOK_DENIED"]').getByRole('link', { name: 'Newest run' }).click();
    await expect(page).toHaveURL(/\/runs\/[0-9a-f]+\?span=[0-9a-f]+$/);
    await expect(page.locator('[data-span-detail] [data-callout="error"]')).toContainText('HOOK_DENIED');
  });
  test('empty: nothing failed', async ({ page }) => {
    await stub(page, 'empty', READS.errors);
    await page.goto(`${P}/errors`);
    await expect(page.locator('main')).toContainText('No errors in the last 24 h');
  });
});

test.describe('usage (admin)', () => {
  test.use(AS_ADMIN);
  test('KPIs, the chart (role img, label, a title per bar, the legend with the unpriced model), the tables', async ({ page }) => {
    await page.goto(`${P}/usage`);
    await expect(page.locator('main h1')).toHaveText('Usage');
    await expect(page.locator('.kpi-label')).toHaveText(['Cost', 'Tokens', 'Model calls', 'Unpriced calls']);
    await expect(page.locator('[data-kpi="cost"]')).toContainText(/vs previous 30 d · excludes \d+ unpriced calls/);
    const svg = page.locator('[data-chart-svg]');
    await expect(svg).toHaveAttribute('role', 'img');
    await expect(svg).toHaveAttribute('aria-label', 'Cost per day for the last 30 days, stacked by model');
    const bars = svg.locator('rect');
    expect(await bars.count()).toBeGreaterThan(30);
    expect(await svg.locator('rect title').count()).toBe(await bars.count());
    await expect(svg.locator('rect title').first()).toHaveText(/^\d{4}-\d{2}-\d{2} · [\w.-]+: \$\d/);
    await expect(page.locator('[data-legend]')).toContainText(/qwen2\.5-32b-instruct\s*\(unpriced, not drawn\)/);
    await expect(svg.locator('rect title', { hasText: 'qwen2.5' })).toHaveCount(0);
    await expect(page.locator('[data-table="usage-models"] thead th')).toHaveText(['Model', 'Provider', 'Calls', 'Input', 'Cache read', 'Cache write', 'Output', 'Cost']);
    await expect(page.locator('[data-table="usage-models"] tr[data-model="qwen2.5-32b-instruct"]')).toContainText('unpriced');
    await expect(page.locator('[data-table="usage-agents"]')).toBeVisible();
  });
  for (const theme of ['light', 'dark'] as const) {
    test(`data-viz colours ≥ 3:1 on the chart's surface (${theme})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: theme });
      await page.goto(`${P}/usage`);
      const res = await page.locator('[data-chart-svg]').evaluate((svg) => {
        const rgb = (c: string): number[] => { const x = document.createElement('canvas').getContext('2d')!; x.fillStyle = c; x.fillRect(0, 0, 1, 1); return [...x.getImageData(0, 0, 1, 1).data].slice(0, 3); };
        const lum = (c: number[]): number => { const [r, g, b] = c.map((v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!; };
        let el: Element | null = svg; let bg = 'rgba(0, 0, 0, 0)';
        while (el && /rgba\(0, 0, 0, 0\)|transparent/.test(bg)) { bg = getComputedStyle(el).backgroundColor; el = el.parentElement; }
        const B = lum(rgb(bg));
        const fills = [...new Set([...svg.querySelectorAll('rect'), ...document.querySelectorAll('[data-legend] .lg-sw')].map((r) => (r instanceof SVGElement ? getComputedStyle(r).fill : getComputedStyle(r).backgroundColor)))];
        return fills.map((f) => { const L = lum(rgb(f)); return { f, ratio: (Math.max(L, B) + 0.05) / (Math.min(L, B) + 0.05) }; });
      });
      expect(res.length).toBeGreaterThanOrEqual(3);
      for (const r of res) expect(r.ratio, r.f).toBeGreaterThanOrEqual(3);
    });
  }

  test('ranges: 7d / 30d / 90d pressed, in the URL, the chart re-labelled', async ({ page }) => {
    await page.goto(`${P}/usage`);
    const seg = page.locator('[data-range]');
    await expect(seg.locator('[aria-pressed="true"]')).toHaveText('30d');
    await seg.getByRole('button', { name: '7d' }).click();
    await expect(page).toHaveURL(/range=7d/);
    await expect(page.locator('[data-chart-svg]')).toHaveAttribute('aria-label', 'Cost per day for the last 7 days, stacked by model');
    await expect(page.locator('[data-chart]')).toContainText('last 7 days, UTC');
    await seg.getByRole('button', { name: '90d' }).click();
    await expect(page.locator('[data-chart-svg]')).toHaveAttribute('aria-label', 'Cost per day for the last 90 days, stacked by model');
  });
  test('all unpriced: "unpriced", never $0; the chart shows tokens', async ({ page }) => {
    await transform(page, READS.usage, (u: { totals: Record<string, unknown>; previous: Record<string, unknown>; days: { byModel: Record<string, unknown>[] }[]; byModel: Record<string, unknown>[]; byAgent: Record<string, unknown>[] }) => ({
      ...u, totals: { ...u.totals, costUsd: null, unpricedCalls: u.totals['calls'] }, previous: { ...u.previous, costUsd: null },
      days: u.days.map((d) => ({ ...d, byModel: d.byModel.map((m) => ({ ...m, costUsd: null })) })), byModel: u.byModel.map((m) => ({ ...m, costUsd: null })), byAgent: u.byAgent.map((m) => ({ ...m, costUsd: null })),
    }));
    await page.goto(`${P}/usage`);
    await expect(page.locator('[data-kpi="cost"]')).toContainText('unpriced');
    await expect(page.locator('main')).not.toContainText('$0.00');
    await expect(page.locator('[data-chart]')).toContainText('Tokens per day (no prices known)');
    await expect(page.locator('[data-legend]')).not.toContainText('not drawn');
  });
  test('empty days are days: an empty range draws no bar and says so', async ({ page }) => {
    await stub(page, 'empty', READS.usage);
    await page.goto(`${P}/usage`);
    await expect(page.locator('main')).toContainText('No model calls in this range');
  });
});

test.describe('member', () => {
  test.use(AS_MEMBER);
  test('sessions, errors and usage read the same', async ({ page }) => {
    await page.goto(`${P}/sessions`);
    await expect(page.locator('[data-table="sessions"] tbody tr')).toHaveCount(14);
    await page.goto(`${P}/errors`);
    await expect(page.locator('[data-error="TOOL_THREW"]').first()).toBeVisible();
    await page.goto(`${P}/usage`);
    await expect(page.locator('[data-chart-svg]')).toBeVisible();
  });
});

test.describe('logins off', () => {
  test.use({ storageState: { cookies: [], origins: [] }, baseURL: OFF_URL });
  test('sessions, errors and usage without signing in', async ({ page }) => {
    await page.goto(`${P}/sessions`);
    await expect(page.locator('[data-table="sessions"] tbody tr')).toHaveCount(14);
    await page.goto(`${P}/errors`);
    await expect(page.locator('[data-error="TOOL_THREW"]').first()).toBeVisible();
    await page.goto(`${P}/usage`);
    await expect(page.locator('[data-chart-svg]')).toBeVisible();
  });
});
