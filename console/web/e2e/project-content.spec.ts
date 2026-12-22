/** The project's Run content section (plan §13.2-3/4/6c, §18 journeys 1, 4 and 5; sketch content.js:276-353, A1):
 *  the switch asks first in both directions, keep days refused above the run details days (here and the server's 400),
 *  rules added, tested, moved, edited and removed (the visibility note shown), the app snippet, the purge in the danger
 *  zone, the redaction-limited banners. Writes go to projects the other specs only read (docs-search, code-review, nightly-evals, kb-assistant-staging-eu-west). */
import { ON_URL } from './fixtures/env.ts';
import { AS_ADMIN, AS_MEMBER, axe, expect, seed, test } from './fixtures/test.ts';

const hex = (n: number): string => Array.from({ length: n }, () => '0123456789abcdef'[Math.floor(Math.random() * 16)]).join('');

test.describe('admin', () => {
  test.use(AS_ADMIN);

  test('journey 1: switch on (it says what that means, asks first) → rules → the snippet; and off again, also asked', async ({ page }) => {
    await page.goto('/admin/projects/docs-search?section=content');
    const sec = page.locator('[data-run-content]');
    const sw = sec.getByRole('switch', { name: 'Store run content' });
    await expect(sw).toHaveAttribute('aria-checked', 'false');
    await expect(sec.locator('.rc-facts')).toContainText('Redacted twice.');
    await sw.click();
    const on = page.getByRole('dialog', { name: 'Store run content for this project?' });
    await expect(on).toContainText('every member can read them');
    await page.waitForTimeout(250); // the dialog's 150 ms fade-in: axe mid-fade reads lowered contrast
    await axe(page, 'switch confirm');
    await on.getByRole('button', { name: 'Cancel' }).click();
    await expect(sw).toHaveAttribute('aria-checked', 'false');
    await sw.click();
    await on.getByRole('button', { name: 'Turn on' }).click();
    await expect(sw).toHaveAttribute('aria-checked', 'true');
    await expect(sec.locator('[data-switch-word]')).toHaveText('On');
    await expect(sec.locator('[data-rules-note]')).toContainText('Rules are visible to members and kept in the audit log.');
    await expect(sec.locator('[data-content-snippet]')).toContainText('content: true,');
    await expect(sec.locator('[data-content-snippet]')).toContainText("projectId: 'docs-search',");
    await sw.click();
    const off = page.getByRole('dialog', { name: 'Stop storing run content?' });
    await expect(off).toContainText('items already stored stay until they are');
    await off.getByRole('button', { name: 'Turn off' }).click();
    await expect(sw).toHaveAttribute('aria-checked', 'false');
    await page.goto('/admin/audit');
    await expect(page.locator('[data-table="audit"]')).toContainText('contentEnabled false → true');
  });

  test('keep content: above the run details days is refused before sending; a valid value saves', async ({ page }) => {
    await page.goto('/admin/projects/docs-search?section=content');
    const days = page.locator('#rc-days');
    let patches = 0;
    page.on('request', (r) => { if (r.method() === 'PATCH') patches++; });
    await days.fill('400');
    await page.locator('[data-action="content-days-save"]').click();
    await expect(page.locator('[data-days-error]')).toHaveText("Content can't be kept longer than run details (365 days).");
    await expect(days).toHaveAttribute('aria-invalid', 'true');
    expect(patches).toBe(0);
    // the server's own 400 (run details shortened elsewhere meanwhile) shows with its code
    await page.route('**/api/projects/docs-search', (r) => (r.request().method() === 'PATCH' ? r.fulfill({ status: 400, contentType: 'application/problem+json', body: JSON.stringify({ status: 400, code: 'RETENTION_CONTENT_TOO_LONG', detail: 'content days > span days' }) }) : r.fallback()));
    await days.fill('300');
    await page.locator('[data-action="content-days-save"]').click();
    await expect(page.locator('[data-days-error]')).toHaveText("Content can't be kept longer than run details (365 days). 400 RETENTION_CONTENT_TOO_LONG");
    await page.unroute('**/api/projects/docs-search');
    await days.fill('20');
    await page.locator('[data-action="content-days-save"]').click();
    await expect(page.locator('[data-days-error]')).toHaveCount(0);
    await expect(page.locator('.rc-facts')).toContainText('until it is 20 days old');
  });

  test('journey 4: add a customer-number rule (tested first), then the next run shows [REDACTED:rule:customer_no]', async ({ page }) => {
    const a = page.request;
    const headers = { origin: ON_URL };
    await a.patch('/api/projects/code-review', { headers, data: { contentEnabled: true } });
    await page.goto('/admin/projects/code-review?section=content');
    await page.locator('[data-action="rule-add"]').click();
    const form = page.getByRole('form', { name: 'New rule' });
    await expect(page.locator('#rf-name')).toBeFocused();
    await form.getByLabel('Name').fill('customer_no');
    await form.getByLabel('Pattern (JavaScript regular expression)').fill('\\bCN-\\d{4}-\\d{4}\\b');
    await form.getByLabel('Try it on sample text').fill('Customer CN-0048-2291 asked');
    await form.getByRole('button', { name: 'Test' }).click();
    await expect(form.locator('[data-rule-result] mark')).toHaveText('[REDACTED:rule:customer_no]');
    await axe(page, 'rule form');
    await form.getByRole('button', { name: 'Save rule' }).click();
    await expect(page.locator('[data-table="rules"] [data-rule="customer_no"]')).toBeVisible();
    // the next run's content
    const s = seed();
    const run = hex(16); const tool = hex(16); const trace = hex(32); const ts = Date.now();
    const base = { v: 1, projectId: 'code-review', traceId: trace, runId: run };
    const r = await fetch(`${ON_URL}/v1/events`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${s.secrets['code-review']}` }, body: JSON.stringify({
      events: [{ ...base, spanId: run, type: 'run.start', name: 'agent.run', ts, agent: { id: 'reviewer' } }, { ...base, spanId: tool, parentSpanId: run, type: 'tool.start', name: 'tool.call', ts: ts + 1, hop: 1, tool: 'lookup_customer', invocationId: 'call_1', argBytes: 30 }],
      content: [{ ...base, spanId: tool, type: 'content', ts: ts + 2, kind: 'tool.args', seq: 0, text: '{"customer_no":"CN-0048-2291"}', bytes: 30, truncated: false, redactions: 0, sanitized: 0 }],
    }) });
    expect(((await r.json()) as { contentRejected: unknown[] }).contentRejected).toEqual([]);
    await page.goto(`/p/code-review/runs/${run}?span=${tool}&tab=content`);
    await expect(page.locator('[data-span-content] mark[aria-label="redacted rule customer_no"]')).toHaveText('[REDACTED:rule:customer_no]');
  });

  test('rules: a slow pattern is refused under the field; order moves; remove asks first', async ({ page }) => {
    await page.goto('/admin/projects/nightly-evals?section=content');
    const add = async (name: string, pattern: string): Promise<void> => {
      await page.locator('[data-action="rule-add"]').click();
      await page.locator('#rf-name').fill(name); await page.locator('#rf-pat').fill(pattern);
      await page.getByRole('button', { name: 'Save rule' }).click();
    };
    await add('order_ref', '(a|aa)+b');
    await expect(page.locator('[data-rule-error]')).toContainText('400 RULE_TOO_SLOW');
    await expect(page.locator('#rf-pat')).toHaveAttribute('aria-invalid', 'true');
    await page.locator('#rf-pat').fill('#\\d{5}');
    await page.getByRole('button', { name: 'Save rule' }).click();
    await add('ticket', 'T-\\d{5}');
    const names = page.locator('[data-table="rules"] tbody tr td:nth-child(2)');
    await expect(names).toHaveText(['order_ref', 'ticket']);
    await page.getByRole('button', { name: 'Move ticket up' }).click();
    await expect(names).toHaveText(['ticket', 'order_ref']);
    await page.locator('[data-rule="order_ref"] [data-action="rule-edit"]').click();
    await expect(page.getByRole('form', { name: 'Edit rule order_ref' })).toBeVisible();
    await page.getByRole('button', { name: 'Cancel' }).click();
    await page.locator('[data-rule="ticket"] [data-action="rule-remove"]').click();
    const dlg = page.getByRole('dialog', { name: 'Remove this rule?' });
    await expect(dlg).toContainText('[REDACTED:rule:ticket]');
    await dlg.getByRole('button', { name: 'Remove rule' }).click();
    await expect(names).toHaveText(['order_ref']);
    await page.goto('/admin/audit');
    await expect(page.locator('[data-table="audit"]')).toContainText('Changed redaction rules');
  });

  test('danger zone: delete all run content shows the preview counts and the backups line; type the id', async ({ page }) => {
    await page.goto('/admin/projects/kb-assistant-staging-eu-west?section=content');
    const pv = await (await page.request.get('/api/projects/kb-assistant-staging-eu-west/content/delete-preview')).json() as { items: number; runs: number; backupKeepDays: number };
    await page.locator('[data-action="purge-content"]').click();
    const dlg = page.getByRole('dialog', { name: 'Delete all run content?' });
    await expect(dlg.locator('[data-delete-preview]')).toContainText(`${pv.items} items from ${pv.runs} runs`);
    await expect(dlg.locator('[data-backups]')).toHaveText(`Backups keep this content for up to ${pv.backupKeepDays} days. The audit log records who deleted it, with the counts.`);
    await dlg.getByLabel(/to confirm/).fill('kb-assistant-staging-eu-west');
    await dlg.getByRole('button', { name: 'Delete all content' }).click();
    await expect(dlg).toBeHidden();
    await page.goto('/admin/audit');
    await expect(page.locator('[data-table="audit"]')).toContainText('Deleted all run content');
  });

  test('journey 5: the System banner names the project and links to its rules; the project page shows the failing rule', async ({ page }) => {
    await page.route('**/api/system', async (r) => {
      const real = await (await r.fetch()).json() as Record<string, unknown>;
      await r.fulfill({ json: { ...real, banners: [{ level: 'warning', code: 'REDACTION_LIMITED', detail: { projects: ['support-bot'] } }], redaction: [{ projectId: 'support-bot', failedAt: new Date(Date.now() - 38 * 60_000).toISOString(), rule: 'customer_no', refused24h: { failed: 9, busy: 3, budget: 2 }, busyCaused24h: 0 }] } });
    });
    await page.goto('/admin/system');
    const b = page.locator('[data-banner="REDACTION_LIMITED"]');
    await expect(b).toContainText('Redaction is limited for project support-bot: rule customer_no timed out.');
    await expect(b).toContainText('Other projects are not affected.');
    await expect(page.locator('[data-table="key-health"] th').nth(-2)).toHaveText('Content refused (24 h)');
    // banner links are underlined as the sketch's plain <a> is (A1); G5 does not capture these banners
    await expect(b.getByRole('link', { name: "Open the project's rules" })).toHaveCSS('text-decoration-line', 'underline');
    await b.getByRole('link', { name: "Open the project's rules" }).click();
    await expect(page).toHaveURL(/\/admin\/projects\/support-bot\?section=content/);
    const f = page.locator('[data-redaction-failing]');
    await expect(f).toContainText('Rule customer_no timed out');
    await expect(f).toContainText('Content of 14 batches was not stored in the last 24 h');
    await expect(f.getByRole('link', { name: 'Go to the rules' })).toHaveCSS('text-decoration-line', 'underline');
    await f.getByRole('link', { name: 'Go to the rules' }).click();
    await expect(page.locator('#rc-rules')).toBeInViewport();
  });
});

test.describe('member', () => {
  test.use(AS_MEMBER);
  test('read-only: the switch and days are disabled, no rule actions, no danger zone; the note is shown', async ({ page }) => {
    await page.goto('/admin/projects/support-bot?section=content');
    const sec = page.locator('[data-run-content]');
    await expect(sec.getByRole('switch')).toBeDisabled();
    await expect(sec.locator('#rc-days')).toBeDisabled();
    await expect(sec.locator('[data-action="rule-add"], [data-action="rule-edit"], [data-action="rule-remove"], [data-move]')).toHaveCount(0);
    await expect(page.locator('[data-action="purge-content"]')).toHaveCount(0);
    await expect(sec.locator('[data-rules-note]')).toBeVisible();
    await axe(page, 'project content member');
  });
});
