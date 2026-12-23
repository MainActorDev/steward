/** Stage 5.3 budget journeys (phase-5 plan §18 1–6, 13b done-when 3–4) on the built app served by the Console, on the
 *  seeded `nightly-evals` project (empty in every other spec, so no G5 capture or list check sees these writes):
 *  limits → meter; webhook saved → the secret once, then only the host; spend crosses soft → banner and alert row with
 *  its delivery; hard → the hard banner, raised → soft again (owner ruling D23), dismissed for this month; a 410 → the
 *  disabled callout and the System banner; members read and change nothing (UI and server, A7). Jobs are off on the
 *  e2e Console, so nothing is ever sent: delivery outcomes are written by SQL, as the sender would record them. */
import { MEMBER_STATE, ON_URL } from './fixtures/env.ts';
import { pg } from './fixtures/server.ts';
import { runEvents, Rnd } from './fixtures/seed-runs.ts';
import { AS_ADMIN, expect, seed, settled, test } from './fixtures/test.ts';

const P = 'nightly-evals';
const BUDGETS = `/p/${P}/budgets`;
const HOOK = 'https://example.com/steward-budget-hook-path-token';

test.describe.serial('budgets (§18 journeys)', () => {
  test.use(AS_ADMIN);
  let key = '';
  const sql = async (q: string): Promise<void> => { const c = new pg.Client({ connectionString: seed().db }); await c.connect(); try { await c.query(q); } finally { await c.end(); } };
  // one model call of 30,000 input tokens on gpt-4.1 = $0.06 (seed-runs.ts prices)
  const spend = async (runs: number): Promise<void> => {
    const r = new Rnd(41 + runs);
    const events = Array.from({ length: runs }, (_, i) => runEvents(r, P, Date.now() - (5 + i) * 1000, { s: 0, e: 900, agent: 'budget-e2e', hops: 1, children: [{ kind: 'model', hop: 1, model: 'gpt-4.1', s: 10, e: 800, u: [30_000, 0, 0, 0] }] }).events).flat();
    const res = await fetch(`${ON_URL}/v1/events`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` }, body: JSON.stringify({ events }) });
    expect(res.status, await res.text()).toBe(200);
  };

  test('journey 1: no budget → set soft and hard → the meter reads "Under the soft limit"', async ({ page }) => {
    const r = await page.request.post(`/api/projects/${P}/keys`, { headers: { origin: ON_URL }, data: { label: 'budget e2e' } });
    key = ((await r.json()) as { secret: string }).secret;
    await page.goto(BUDGETS);
    await settled(page);
    await expect(page.getByRole('heading', { level: 1, name: 'Budgets' })).toBeVisible();
    await expect(page.locator('[data-budget-meter]')).toContainText('No budget set');
    await expect(page.locator('[data-nav="budgets"]')).toHaveAttribute('aria-current', 'page');
    await page.fill('#bu-soft', '0.05');
    await page.fill('#bu-hard', '0.06');
    await page.click('[data-save-limits]');
    await expect(page.locator('[data-saved]')).toHaveText('Saved');
    await expect(page.locator('[data-budget-meter]')).toContainText('Under the soft limit');
    await page.fill('#bu-soft', '0.2');
    await page.click('[data-save-limits]');
    await expect(page.locator('#bu-soft-m')).toHaveText('The soft limit must not be above the hard limit.');
  });

  test('journey 2: add a webhook → the secret once (dialog only; never storage or URL) → the host only afterwards', async ({ page }) => {
    await page.goto(BUDGETS);
    await settled(page);
    await page.click('[data-add-webhook]');
    await page.fill('#bu-url', 'http://10.0.4.12/hook');
    await page.click('[data-save-url]');
    await expect(page.locator('#bu-url-m')).toContainText('Reason: not_https');
    await page.fill('#bu-url', HOOK);
    await page.click('[data-save-url]');
    const dlg = page.getByRole('dialog', { name: 'Webhook saved' });
    await expect(dlg.locator('[data-secret]')).toHaveText(/^whsec_/);
    const secret = (await dlg.locator('[data-secret]').textContent())!;
    // while open: only inside the dialog
    const outside = await page.evaluate((s) => [...document.body.children].filter((e) => !e.querySelector('[role="dialog"]') && e.getAttribute('role') !== 'dialog').some((e) => e.innerHTML.includes(s)), secret);
    expect(outside).toBe(false);
    await dlg.getByRole('button', { name: 'I copied it' }).click();
    await expect(dlg).toHaveCount(0);
    expect(await page.content()).not.toContain(secret);
    expect(await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))).not.toContain('whsec_');
    expect(page.url()).not.toContain('whsec_');
    await expect(page.locator('[data-receiver]')).toHaveText('https://example.com/…');
    expect(await page.content()).not.toContain('steward-budget-hook-path-token');
    await expect(page.locator('[data-no-deliveries]')).toHaveText('No deliveries yet.');
  });

  test('journeys 3–4: soft crossed → banner + alert row; hard → calls stopped; raised → soft again; dismissed for the month', async ({ page }) => {
    await spend(1); // $0.06: past soft $0.05 and hard $0.06
    await page.goto(`/p/${P}/runs`);
    await settled(page);
    await expect(page.locator('[data-budget-banner="hard"]')).toContainText('Model calls are stopped: spend passed the hard limit.');
    await expect(page.locator('[data-budget-banner="hard"] [data-dismiss]')).toHaveCount(0);
    await page.goto(BUDGETS);
    await settled(page);
    await expect(page.locator('[data-alert]')).toHaveCount(2);
    await expect(page.locator('[data-alert="soft"]')).toContainText('Retrying');
    await expect(page.locator('[data-deliveries] tbody tr')).toHaveCount(2);
    // the sender records a 200 (jobs are off here, so SQL writes it as the sender would)
    await sql(`UPDATE webhook_deliveries SET status = 'delivered', attempt = 1, http_status = 200, finished_at = now() WHERE project_id = '${P}' AND threshold = 'soft'`);
    await page.reload();
    await settled(page);
    await expect(page.locator('[data-alert="soft"]')).toContainText('Delivered');
    // the admin raises the hard limit: the state is soft now, so the soft banner shows (owner ruling on D23)
    await page.fill('#bu-hard', '1');
    await page.click('[data-save-limits]');
    await expect(page.locator('[data-saved]')).toHaveText('Saved');
    await page.goto(`/p/${P}/runs`);
    await settled(page);
    await expect(page.locator('[data-budget-banner="soft"]')).toContainText('Spend this month passed the soft limit ($0.0600 of $0.0500).');
    await page.click('[data-dismiss]');
    await expect(page.locator('[data-budget-banner]')).toHaveCount(0);
    await page.reload();
    await settled(page);
    await expect(page.locator('[data-budget-banner]')).toHaveCount(0);
  });

  test('journey 5: the receiver answered 410 → disabled callout, Refused row, System banner; a test answers in words', async ({ page }) => {
    await sql(`UPDATE project_webhooks SET enabled = false, disabled_reason = 'gone', updated_at = now() WHERE project_id = '${P}'`);
    await sql(`INSERT INTO webhook_deliveries (id, project_id, status, attempt, http_status, error_class, body, url_host, created_at, finished_at) VALUES (gen_random_uuid(), '${P}', 'refused', 1, 410, 'gone', '{"type":"budget.test"}', 'example.com', now(), now())`);
    await page.goto(BUDGETS);
    await settled(page);
    await expect(page.locator('[data-disabled]')).toContainText('The receiver answered 410 Gone');
    await expect(page.locator('[data-deliveries]')).toContainText('Refused (410)');
    await page.click('[data-send-test]');
    await expect(page.getByText('The webhook is disabled, so no test was sent.')).toBeVisible();
    await page.goto('/admin/system');
    await settled(page);
    await expect(page.locator(`[data-banner="WEBHOOK_DISABLED"]`)).toContainText(`A webhook was disabled: ${P}'s receiver answered 410 Gone.`);
    await expect(page.locator('[data-secret-key]')).toHaveText('set');
  });
});

test.describe('budgets: members (journey 6, A7)', () => {
  test.use({ storageState: MEMBER_STATE });
  test('a member reads everything and has no edit control; the server refuses every change', async ({ page, browser }) => {
    await page.goto(BUDGETS);
    await settled(page);
    await expect(page.locator('[data-member-note]')).toBeVisible();
    await expect(page.locator('[data-budget-meter]')).toBeVisible();
    await expect(page.locator('[data-limits-read]')).toBeVisible();
    // since 6.3 the webhook's event checkboxes show to members, disabled (sketch approvals.js:254): no enabled input
    await expect(page.locator('[data-budgets] input:not([disabled])')).toHaveCount(0);
    await expect(page.locator('[data-budgets] [data-webhook-events] input[disabled]')).toHaveCount(2);
    await expect(page.locator('[data-webhook-actions], [data-add-webhook], [data-limits-form]')).toHaveCount(0);
    expect(await page.content()).not.toContain('whsec_');
    const ctx = await browser.newContext({ storageState: MEMBER_STATE, baseURL: ON_URL });
    const h = { headers: { origin: ON_URL } };
    const codes = [
      (await ctx.request.patch(`/api/projects/${P}/budget`, { ...h, data: { softUsd: 1 } })).status(),
      (await ctx.request.put(`/api/projects/${P}/webhook`, { ...h, data: { url: HOOK } })).status(),
      (await ctx.request.delete(`/api/projects/${P}/webhook`, { ...h, data: {} })).status(),
      (await ctx.request.post(`/api/projects/${P}/webhook/secret`, { ...h, data: {} })).status(),
      (await ctx.request.post(`/api/projects/${P}/webhook/test`, { ...h, data: {} })).status(),
    ];
    expect(codes).toEqual([403, 403, 403, 403, 403]);
    await ctx.close();
  });
});

