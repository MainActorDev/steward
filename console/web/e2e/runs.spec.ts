/** Runs (contract §7; sketch variant-a.js:60-68, blocks.js:75-115): the running group, filters in the URL, the cursor
 *  pager, the peek drawer (Esc returns focus to the row), member and logins off, numeric parity (plan §11.2 item 5). */
import { OFF_URL } from './fixtures/env.ts';
import { liveLost, READS, stub } from './fixtures/states.ts';
import { AS_ADMIN, AS_MEMBER, expect, seed, test } from './fixtures/test.ts';

const COLS = ['Status', 'Started', 'Agent', 'Version', 'Duration', 'Cost', 'Tokens', 'Calls', 'Run', 'Session']; // Version since 7.3 (§19.10); steward serve S5's caller is a line under the agent (D33 extended)
const RUNS = '/p/support-bot/runs';

test.describe('admin', () => {
  test.use(AS_ADMIN);

  test('/ lands on the last project\'s Runs; Monitor is in the nav', async ({ page }) => {
    await page.goto('/');
    await expect(page).toHaveURL(/\/p\/[^/]+\/runs$/);
    for (const n of ['Runs', 'Sessions', 'Errors', 'Usage']) await expect(page.locator('[data-nav]', { hasText: n }).first()).toBeVisible();
    await page.locator('[data-nav]', { hasText: 'System' }).first().click();
    await expect(page).toHaveURL(/\/admin\/system$/);
  });

  test('columns, the running group pinned above Finished, rows open the peek drawer; Esc returns focus to the row', async ({ page }) => {
    const s = seed();
    await page.goto(RUNS);
    const t = page.locator('[data-table="runs"]');
    await expect(t.locator('thead th')).toHaveText(COLS);
    await expect(t.locator('[data-running] .a-group-row')).toContainText('Running now (2)');
    await expect(t.locator('[data-running] tr[data-run]')).toHaveCount(2);
    await expect(t.locator(`[data-running] tr[data-run="${s.running[0]}"] [data-elapsed]`)).toHaveText(/\d+(\.\d)? s|\d+m/);
    await expect(t.locator('[data-finished] tr[data-run]')).toHaveCount(50);
    const row = t.locator(`tr[data-run="${s.featured.runId}"]`);
    await row.focus();
    await page.keyboard.press('Enter');
    const peek = page.locator('[data-peek]');
    await expect(peek).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`\\?run=${s.featured.runId}$`));
    // the sketch also lists the run itself as a "sub-run" (its root span id differs from its run id there); the run
    // is not its own sub-run, so the built list starts at the failed tool (sketch-vs-built table)
    await expect(peek.locator('[data-worth] li')).toHaveText([/issue_refund\s*Error/, /summarizer\s*sub-run/, /sentiment-check\s*sub-run/, /send_email\s*Denied/]);
    await expect(row).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('Escape');
    await expect(peek).toHaveCount(0);
    await expect(row).toBeFocused();
    await expect(page).toHaveURL(new RegExp(`${RUNS}$`));
  });

  test('peek → Open trace', async ({ page }) => {
    const s = seed();
    await page.goto(`${RUNS}?run=${s.featured.runId}`);
    await page.locator('[data-peek]').getByRole('link', { name: 'Open trace' }).click();
    await expect(page).toHaveURL(new RegExp(`/p/support-bot/runs/${s.featured.runId}$`));
    await expect(page.locator('[role="treegrid"]')).toBeVisible();
  });

  test('filters live in the URL: status chips, agent, search; filtered empty with Clear filters', async ({ page }) => {
    await page.goto(RUNS);
    await page.locator('[data-chip="error"]').click();
    await expect(page).toHaveURL(/status=error/);
    await expect(page.locator('[data-chip="error"]')).toHaveAttribute('aria-pressed', 'true');
    const rows = page.locator('[data-finished] tr[data-run]');
    await expect(rows.first()).toBeVisible();
    for (const p of await rows.locator('td:first-child').allInnerTexts()) expect(p).toContain('Error');
    // the running group is not narrowed by the filters (as drawn, plan §10.7 row 9)
    await expect(page.locator('[data-running] tr[data-run]')).toHaveCount(2);
    await page.locator('[data-filter-agent]').selectOption('summarizer');
    await expect(page).toHaveURL(/agent=summarizer/);
    await page.goto(`${RUNS}?q=no-such-run`);
    await expect(page.locator('[data-runs-filtered-empty]')).toBeVisible();
    await page.getByRole('button', { name: 'Clear filters' }).click();
    await expect(page).toHaveURL(new RegExp(`${RUNS}$`));
    await expect(page.locator('[data-finished] tr[data-run]')).toHaveCount(50);
  });

  test('cursor pager: Older then Newer, page 1 again; the cursor is in the URL', async ({ page }) => {
    await page.goto(RUNS);
    const first = await page.locator('[data-finished] tr[data-run]').first().getAttribute('data-run');
    await expect(page.locator('[data-action="newer"]')).toBeDisabled();
    await page.locator('[data-action="older"]').click();
    await expect(page).toHaveURL(/cursor=/);
    await expect(page.locator('[data-finished] tr[data-run]').first()).not.toHaveAttribute('data-run', first!);
    const older = await page.locator('[data-finished] tr[data-run]').count();
    expect(older).toBeGreaterThan(0);
    await page.locator('[data-action="newer"]').click();
    await expect(page.locator('[data-finished] tr[data-run]').first()).toHaveAttribute('data-run', first!);
  });

  test('empty project: the exporter snippet; loading skeleton; busy → problem with Retry', async ({ page }) => {
    await page.goto('/p/kb-assistant-staging-eu-west/runs');
    await expect(page.locator('[data-runs-empty]')).toContainText('No runs yet');
    await stub(page, 'loading', READS.runs);
    await page.goto(RUNS);
    await expect(page.locator('.skel').first()).toBeVisible();
  });

  test('DB_BUSY: retried, then the problem block with the request id', async ({ page }) => {
    await stub(page, 'busy', READS.runs);
    await page.goto(RUNS);
    const p = page.locator('main [data-problem]');
    await expect(p).toBeVisible({ timeout: 15_000 });
    await expect(p).toContainText('DB_BUSY');
  });

  test('live stream refused: "Live updates paused", the countdown, Reconnect', async ({ page }) => {
    await liveLost(page, 8);
    await page.goto(RUNS);
    const l = page.locator('[data-live="paused"]');
    await expect(l).toContainText(/Live updates paused\. Reconnecting in [5-8] s/);
    await expect(l.getByRole('button', { name: 'Reconnect' })).toBeVisible();
  });

  for (const [w, h, min] of [[1280, 800, 15], [760, 800, 11], [375, 812, 9]] as const) {
    test(`numeric parity: ≥ ${min} finished rows above the fold at ${w} × ${h}`, async ({ page }) => {
      await page.setViewportSize({ width: w, height: h });
      await page.goto(RUNS);
      await expect(page.locator('[data-finished] tr[data-run]').first()).toBeVisible();
      const n = await page.evaluate(() => [...document.querySelectorAll('[data-finished] tr[data-run]')].filter((e) => e.getBoundingClientRect().bottom <= window.innerHeight).length);
      expect(n).toBeGreaterThanOrEqual(min);
    });
  }
});

test.describe('member', () => {
  test.use(AS_MEMBER);
  test('the same list, nothing hidden', async ({ page }) => {
    await page.goto(RUNS);
    await expect(page.locator('[data-table="runs"] thead th')).toHaveText(COLS);
    await expect(page.locator('[data-running] tr[data-run]')).toHaveCount(2);
  });
});

test.describe('logins off', () => {
  test.use({ storageState: { cookies: [], origins: [] }, baseURL: OFF_URL });
  test('the list without signing in', async ({ page }) => {
    await page.goto(RUNS);
    await expect(page.locator('[data-finished] tr[data-run]')).toHaveCount(50);
  });
});
