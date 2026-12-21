/** Run content (plan §13.2-3/4/6a/6c, §18 journeys 2 and 3; sketch content.js A1): the span's Content tab per state and
 *  role, hostile text as text (0 CSP violations, 0 dialogs), markers as <mark> with a name, the prefix link, "Load more"
 *  walking every item once, U+FFFD with its count, the 6a result line, the APG tablist, the run peek's box and the
 *  delete journey (the dialog's counts equal the preview route's; afterwards the tab says who deleted it). */
import { OFF_URL } from './fixtures/env.ts';
import { HOSTILE_TEXT } from './fixtures/seed-content.ts';
import { AS_ADMIN, AS_MEMBER, axe, expect, seed, test } from './fixtures/test.ts';

const P = '/p/support-bot';
const tab = (run: string, span: string): string => `${P}/runs/${run}?span=${span}&tab=content`;

test.describe('admin', () => {
  test.use(AS_ADMIN);

  test('journey 2 (as admin too): failed tool → Content: arguments and the error result, the key shown as a marker', async ({ page }) => {
    const s = seed();
    await page.goto(`${P}/runs/${s.featured.runId}?span=${s.content.refundFailed}`);
    // 6a: the result's first line under the code, with a link to the tab
    const callout = page.locator('[data-callout="error"]');
    await expect(callout.locator('[data-callout-result]')).toHaveText('PaymentsError: payments API answered 502 Bad Gateway after 3000 ms');
    await callout.getByRole('link', { name: 'Content' }).click();
    await expect(page).toHaveURL(/tab=content/);
    const items = page.locator('[data-span-content] [data-content-item]');
    await expect(items.locator('.c-role')).toHaveText(['Arguments', 'Result']);
    await expect(items.nth(1).locator('[data-status="error"]')).toHaveText('Error');
    await expect(items.nth(1).locator('mark[aria-label="redacted api_key"]')).toHaveText('[REDACTED:api_key]');
    await expect(items.nth(1).locator('mark[aria-label="redacted rule internal_host"]')).toHaveText('[REDACTED:rule:internal_host]');
    await expect(page.locator('[data-action="content-delete-run"]')).toBeVisible();
  });

  test('a model call: sections, the Console\'s own rule marker, the picture placeholder, and the prefix link to the EARLIER span', async ({ page }) => {
    const s = seed();
    await page.goto(tab(s.featured.runId, s.content.model1));
    const c = page.locator('[data-span-content]');
    await expect(c.locator('.c-sec-h')).toHaveText(['Sent to the model · 1 message new in this call', 'Reply']);
    // the customer's message and the lookup_customer call's arguments: both redacted by this project's rule
    await expect(c.locator('mark[aria-label="redacted rule customer_no"]')).toHaveText(['[REDACTED:rule:customer_no]', '[REDACTED:rule:customer_no]']);
    await expect(c.locator('mark[aria-label="redacted card"]')).toHaveCount(1);
    await expect(c.locator('.c-img')).toHaveText('[image: bank-statement.png]');
    await expect(c.locator('[data-content-meta]')).toHaveText(/^2 items · 3 redacted · \d+ B stored$/);
    const link = c.locator('[data-content-prefix] a');
    await expect(c.locator('[data-content-prefix]')).toContainText('12 earlier messages of this session were stored with another run.');
    await link.click();
    await expect(page).toHaveURL(new RegExp(`/runs/${s.content.prefixRun}\\?span=${s.content.prefixSpan}&tab=content`));
    await expect(page.locator('[data-span-content] [data-content-item]')).toHaveCount(3);
  });

  test('hostile content is text: no script runs, no image loads, no dialog; RTL override and a 56 KiB single line stay inside', async ({ page }) => {
    const s = seed();
    const dialogs: string[] = [];
    page.on('dialog', (d) => { dialogs.push(d.message()); void d.dismiss(); });
    const images: string[] = [];
    page.on('request', (r) => { if (r.resourceType() === 'image') images.push(r.url()); });
    await page.goto(tab(s.featured.runId, s.content.hostile));
    const result = page.locator('[data-span-content] [data-content-item]').nth(1).locator('pre');
    // the JSON result escapes the quotes; every tag stays text
    for (const t of ['<script>alert(', '<img src=x onerror=alert(1)>']) await expect(result).toContainText(t);
    expect(HOSTILE_TEXT).toContain('<script>');
    await expect(result).toContainText('javascript:alert(document.cookie)');
    await expect(result).toContainText('\u202E');
    expect(await page.locator('[data-span-content] script, [data-span-content] img, [data-span-content] a[href^="javascript"]').count()).toBe(0);
    const box = await result.evaluate((e) => ({ sw: e.scrollWidth, cw: e.clientWidth, sh: e.scrollHeight, ch: e.clientHeight }));
    expect(box.sw).toBeLessThanOrEqual(box.cw + 1); // wraps (overflow-wrap: anywhere)
    expect(box.sh).toBeGreaterThan(box.ch); // scrolls inside its own focusable region
    await expect(result).toHaveAttribute('tabindex', '0');
    await page.waitForTimeout(300);
    expect(dialogs).toEqual([]);
    expect(images).toEqual([]);
  });

  test('cut result: both sizes; U+FFFD shown as text with its count', async ({ page }) => {
    const s = seed();
    await page.goto(tab(s.featured.runId, s.content.transcript));
    await expect(page.locator('[data-span-content] [data-truncated]')).toHaveText(/^Showing the first 5\d(\.\d)? KB of 210 KB\. The rest was cut before it was sent\.$/);
    await page.goto(tab(s.featured.runId, s.content.sanitized));
    const r = page.locator('[data-span-content] [data-content-item]').nth(1);
    await expect(r.locator('.c-fffd')).toHaveCount(2);
    await expect(r.locator('[data-sanitized]')).toHaveText('2 characters could not be stored as sent and show as \uFFFD.');
  });

  test('a denied call: nothing captured, the hook named', async ({ page }) => {
    const s = seed();
    await page.goto(tab(s.featured.runId, s.content.denied));
    await expect(page.locator('[data-content-state="none"]')).toContainText('An interceptor denied this call (outbound-mail-guard).');
  });

  test('"Load more" fetches the next page by cursor and shows every item once', async ({ page }) => {
    const s = seed();
    const cursors: (string | null)[] = [];
    page.on('request', (r) => { const u = new URL(r.url()); if (/\/spans\/[^/]+\/content$/.test(u.pathname)) cursors.push(u.searchParams.get('cursor')); });
    await page.goto(tab(s.content.manyRun, s.content.many));
    const items = page.locator('[data-span-content] [data-content-item]');
    await expect(items).toHaveCount(200);
    await expect(page.locator('[data-content-more]')).toContainText('Showing the first 200 items of this call.');
    await page.locator('[data-action="content-load-more"]').click();
    await expect(items).toHaveCount(260);
    await expect(page.locator('[data-content-end]')).toHaveText("End of this call's content.");
    const texts = await items.locator('pre').allTextContents();
    expect(new Set(texts).size).toBe(260);
    expect(cursors[0]).toBeNull();
    expect(cursors.length).toBe(2);
    expect(cursors[1]).not.toBeNull();
  });

  test('tablist (APG): arrows, Home and End move and activate; the panel follows; scroll regions are focusable', async ({ page }) => {
    const s = seed();
    await page.goto(`${P}/runs/${s.featured.runId}?span=${s.content.model4}`);
    const details = page.getByRole('tab', { name: 'Details' });
    const content = page.getByRole('tab', { name: 'Content' });
    await expect(details).toHaveAttribute('aria-selected', 'true');
    await details.focus();
    await page.keyboard.press('ArrowRight');
    await expect(content).toBeFocused();
    await expect(content).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('tabpanel')).toHaveAttribute('aria-labelledby', await content.getAttribute('id') ?? '');
    await page.keyboard.press('Home');
    await expect(details).toBeFocused();
    await page.keyboard.press('End');
    await expect(content).toBeFocused();
    await page.keyboard.press('ArrowLeft');
    await expect(details).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Tab');
    await expect(page.locator('[data-span-content] :focus')).toHaveCount(1);
    await axe(page, 'content tab');
  });

  test('journey 3: run peek → Delete content → the preview\'s counts → type the run id → the tab says who deleted it', async ({ page }) => {
    const s = seed();
    const run = s.content.deleteRun;
    await page.goto(`${P}/runs?run=${run}`);
    const box = page.locator('[data-content-box]');
    await expect(box).toContainText('Stored2 items');
    const pv = await (await page.request.get(`/api/projects/support-bot/runs/${run}/content/delete-preview`)).json() as { items: number; bytes: number; runs: number; backupKeepDays: number };
    await box.locator('[data-action="content-delete"]').click();
    const dlg = page.getByRole('dialog', { name: "Delete this run's content?" });
    await expect(dlg.locator('[data-delete-preview]')).toContainText(`: ${pv.items} items, `);
    await expect(dlg.locator('[data-backups]')).toHaveText(`Backups keep deleted content for up to ${pv.backupKeepDays} days. The audit log records who deleted it, with the counts.`);
    const go = dlg.getByRole('button', { name: 'Delete content' });
    await expect(go).toBeDisabled();
    await page.waitForTimeout(250); // the dialog's 150 ms fade-in: axe mid-fade reads lowered contrast
    await axe(page, 'delete run content dialog');
    await dlg.getByLabel(/to confirm/).fill(run);
    await go.click();
    await expect(dlg).toBeHidden();
    await expect(box.locator('[data-content-box-deleted]')).toContainText('Deleted by Ana Lima');
    await page.goto(tab(run, s.content.deleteSpan));
    await expect(page.locator('[data-content-state="deleted"]')).toContainText('Deleted by Ana Lima');
    await page.goto('/admin/audit');
    await expect(page.locator('[data-table="audit"]')).toContainText('Deleted run content');
  });

  test('the session drawer: Run content counts and the session delete dialog (Esc closes it, focus returns)', async ({ page }) => {
    await page.goto(`${P}/sessions/conv_8f2a41d0c39e4b7aa1f3`);
    const box = page.locator('[data-content-box]');
    await expect(box.locator('p.small')).toContainText(/items from \d+ runs/);
    const btn = box.locator('[data-action="content-delete"]');
    await btn.click();
    const dlg = page.getByRole('dialog', { name: "Delete this session's content?" });
    await expect(dlg.locator('[data-backups]')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dlg).toBeHidden();
    await expect(btn).toBeFocused();
  });
});

test.describe('member', () => {
  test.use(AS_MEMBER);
  test('journey 2: the content is readable; no Delete anywhere', async ({ page }) => {
    const s = seed();
    await page.goto(`${P}/runs`);
    await page.goto(`${P}/runs/${s.featured.runId}`);
    await page.locator('[data-span-row]').filter({ hasText: 'issue_refund' }).first().click();
    await page.getByRole('tab', { name: 'Content' }).click();
    await expect(page.locator('[data-span-content] mark[aria-label="redacted api_key"]')).toHaveCount(1);
    await expect(page.locator('[data-action="content-delete-run"]')).toHaveCount(0);
    await page.goto(`${P}/runs?run=${s.featured.runId}`);
    await expect(page.locator('[data-content-box]')).toContainText('Redacted');
    await expect(page.locator('[data-content-box] [data-action="content-delete"]')).toHaveCount(0);
  });
});

test.describe('logins off (local admin)', () => {
  test.use({ baseURL: OFF_URL, storageState: { cookies: [], origins: [] } });
  test('the local admin reads content and may delete it', async ({ page }) => {
    const s = seed();
    await page.goto(tab(s.featured.runId, s.content.model1));
    await expect(page.locator('[data-span-content] [data-content-item]').first()).toBeVisible();
    await expect(page.locator('[data-action="content-delete-run"]')).toBeVisible();
  });
});
