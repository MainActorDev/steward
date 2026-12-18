/** Run detail / trace (contract §8; sketch variant-a.js:102-117, blocks.js:150-190): the treegrid walk (APG, D6),
 *  "Next error" through errors and denials, expand/collapse, the span detail (fixed ≥ 1440 px, a drawer below, Esc),
 *  the running and abandoned banners, the 404 with the retention days, member and logins off. */
import { OFF_URL } from './fixtures/env.ts';
import { AS_ADMIN, AS_MEMBER, expect, seed, test } from './fixtures/test.ts';

const trace = (id: string): string => `/p/support-bot/runs/${id}`;
const COLS = ['Span', 'Status', 'Duration', 'Tokens', 'Cost'];
const ORDER = ['refund-agent', 'gpt-4.1', 'lookup_customer', 'get_order', 'gpt-4.1', 'fetch_refund_policy', 'get_payment_method', 'issue_refund', 'gpt-4.1', 'issue_refund',
  'summarizer', 'fetch_transcript', 'claude-sonnet-4-5', 'search_kb', 'search_kb', 'claude-sonnet-4-5', 'sentiment-check', 'qwen2.5-32b-instruct', 'gpt-4.1', 'send_email', 'add_ticket_note', 'update_ticket_status', 'gpt-4.1-mini'];

test.describe('admin', () => {
  test.use(AS_ADMIN);

  test('header, stats, the tree in the sketch\'s order with the waterfall axis', async ({ page }) => {
    const s = seed();
    await page.goto(trace(s.featured.runId));
    await expect(page.locator('main h1')).toHaveText('refund-agent');
    await expect(page.locator('main nav[aria-label="Breadcrumb"]')).toContainText('Runs');
    await expect(page.locator('[data-stats] dt')).toHaveText(['Status', 'Agent', 'Started', 'Duration', 'Hops', 'Model / tool calls', 'Tokens', 'Cost']);
    const g = page.locator('[role="treegrid"]');
    await expect(g.locator('[role="columnheader"]')).toHaveText([...COLS, /Timeline\s*0 ms.*18\.4 s/]);
    const rows = g.locator('[data-span-row]');
    await expect(rows).toHaveCount(ORDER.length);
    for (let i = 0; i < ORDER.length; i++) await expect(rows.nth(i).locator('[data-label]')).toHaveText(ORDER[i]!);
    await expect(rows.nth(10)).toContainText('sub-run');
    await expect(rows.nth(16)).toContainText('unpriced');
    await expect(g.locator('[data-wf-bar]')).toHaveCount(ORDER.length);
  });

  test('keyboard: Down/Up, Left collapses then goes to the parent, Right expands then enters the row, Enter selects', async ({ page }) => {
    const s = seed();
    await page.goto(trace(s.featured.runId));
    const rows = page.locator('[data-span-row]');
    await rows.first().focus();
    await page.keyboard.press('ArrowDown');
    await expect(rows.nth(1)).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect(rows.nth(0)).toBeFocused();
    // to the sub-run "summarizer" (row 10): Left collapses it, Left again goes to its parent, Right expands, Right enters
    for (let i = 0; i < 10; i++) await page.keyboard.press('ArrowDown');
    await expect(rows.nth(10)).toBeFocused();
    await expect(rows.nth(10)).toHaveAttribute('aria-expanded', 'true');
    await page.keyboard.press('ArrowLeft');
    await expect(page.locator('[data-span-row]').nth(10)).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('[data-span-row]')).toHaveCount(ORDER.length - 5);
    await page.keyboard.press('ArrowLeft');
    await expect(page.locator('[data-span-row]').nth(0)).toBeFocused();
    await page.keyboard.press('End');
    await expect(page.locator('[data-span-row]').last()).toBeFocused();
    await page.keyboard.press('Home');
    for (let i = 0; i < 10; i++) await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('[data-span-row]')).toHaveCount(ORDER.length);
    // a leaf: Right moves into its first cell, Left back to the row
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('[data-span-row]').nth(11).locator('[role="gridcell"]').first()).toBeFocused();
    await page.keyboard.press('ArrowLeft');
    await expect(page.locator('[data-span-row]').nth(11)).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\?span=/);
    await expect(page.locator('[data-span-detail]')).toContainText('fetch_transcript');
  });

  test('"Next error" cycles through the failed tool and the denial, wrapping (1600: the panel beside the tree)', async ({ page }) => {
    const s = seed();
    await page.setViewportSize({ width: 1600, height: 1000 });
    await page.goto(trace(s.featured.runId));
    const next = page.locator('[data-action="next-error"]');
    const d = page.locator('[data-span-detail]');
    await next.click();
    await expect(d.locator('[data-callout="error"]')).toContainText('TOOL_THREW');
    await expect(page.locator('[data-span-row][aria-selected="true"] [data-label]')).toHaveText('issue_refund');
    await next.click();
    await expect(d.locator('[data-callout="error"]')).toContainText('HOOK_DENIED');
    await expect(d.locator('[data-callout="error"]')).toContainText('Denied by outbound-mail-guard: customer opted out of email');
    await expect(page.locator('[data-span-row][aria-selected="true"] [data-label]')).toHaveText('send_email');
    await next.click();
    await expect(d.locator('[data-callout="error"]')).toContainText('TOOL_THREW');
  });

  test('below 1440 px the span detail is a drawer over the page (as drawn, no scrim); Esc closes it', async ({ page }) => {
    const s = seed();
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(trace(s.featured.runId));
    await expect(page.locator('[data-detail]')).toBeHidden();
    await page.locator('[data-action="next-error"]').click();
    await expect(page.locator('[data-span-detail] [data-callout="error"]')).toContainText('TOOL_THREW');
    await expect(page).toHaveURL(/\?span=/);
    await page.keyboard.press('Escape');
    await expect(page).not.toHaveURL(/span=/);
    await expect(page.locator('[data-detail]')).toBeHidden();
  });

  test('from 1440 px the span detail is a fixed panel beside the tree (the first error when nothing is picked)', async ({ page }) => {
    const s = seed();
    await page.setViewportSize({ width: 1600, height: 1000 });
    await page.goto(trace(s.featured.runId));
    const panel = page.locator('[data-detail]');
    await expect(panel).toBeVisible();
    await expect(panel).toContainText('issue_refund');
    const g = await page.locator('[role="treegrid"]').boundingBox();
    const p = await panel.boundingBox();
    expect(p!.x).toBeGreaterThanOrEqual(g!.x + g!.width - 1);
  });

  test('running: the banner, the open spans striped to now; abandoned: the banner and "no end"', async ({ page }) => {
    const s = seed();
    await page.goto(trace(s.running[0]!));
    await expect(page.locator('[data-callout="running"]')).toBeVisible();
    await expect(page.locator('.wf-open').first()).toBeVisible();
    await page.goto(trace(s.abandoned));
    await expect(page.locator('[data-callout="abandoned"]')).toContainText('No end was received within 24 h');
    await expect(page.locator('.wf-abandoned').first()).toBeVisible();
  });

  test('a run that is not here: 404 with the project\'s retention days', async ({ page }) => {
    await page.goto(trace('00000000deadbeef'));
    const p = page.locator('main [data-problem]');
    await expect(p).toContainText('retention deleted its spans (this project keeps run details 365 days)');
  });
});

test.describe('member', () => {
  test.use(AS_MEMBER);
  test('the same trace', async ({ page }) => {
    const s = seed();
    await page.goto(trace(s.featured.runId));
    await expect(page.locator('[data-span-row]')).toHaveCount(ORDER.length);
  });
});

test.describe('logins off', () => {
  test.use({ storageState: { cookies: [], origins: [] }, baseURL: OFF_URL });
  test('the same trace without signing in', async ({ page }) => {
    const s = seed();
    await page.goto(trace(s.featured.runId));
    await expect(page.locator('[data-span-row]')).toHaveCount(ORDER.length);
  });
});
