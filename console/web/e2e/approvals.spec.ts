/** Stage 6.3 approvals journeys (phase-6 plan §18 1–11, §13b Done-when 3–7, 10, 11) on the built app served by the
 *  Console, on a project of their own (`approvals-e2e`, created here) so no capture or list check elsewhere sees these
 *  rows. Calls are created through the real `/v1/approvals` route with a project key, as the SDK does; the app's side
 *  of the wait (a parked poll, the too-late report, a stop) is played with the same `/v1` routes. Jobs are off on the
 *  e2e Console, so webhooks are never sent: the queued `approval.requested` row is read from the delivery log. Runs in
 *  the `live` project (it writes): after every capture and list check. */
import type { Page } from '@playwright/test';
import { MEMBER_STATE, OFF_URL, ON_URL } from './fixtures/env.ts';
import { pg } from './fixtures/server.ts';
import { axe, AS_ADMIN, expect, noOverflow, seed, settled, test } from './fixtures/test.ts';

const P = 'approvals-e2e';
const INBOX = `/p/${P}/approvals`;
const HOOK = 'https://example.com/steward-approvals-hook';
const hex = (n: number): string => Array.from({ length: n }, () => '0123456789abcdef'[Math.floor(Math.random() * 16)]).join('');

test.describe.serial('approvals (§18 journeys)', () => {
  test.use(AS_ADMIN);
  let key = '';
  const sql = async (q: string, params: unknown[] = []): Promise<Record<string, unknown>[]> => {
    const c = new pg.Client({ connectionString: seed().db }); await c.connect();
    try { return (await c.query(q, params)).rows as Record<string, unknown>[]; } finally { await c.end(); }
  };
  const v1 = (path: string, init: RequestInit = {}): Promise<Response> => fetch(`${ON_URL}${path}`, { ...init, headers: { ...(init.body ? { 'content-type': 'application/json' } : {}), authorization: `Bearer ${key}`, ...(init.headers ?? {}) } });
  /** the app asks: POST /v1/approvals → the row id */
  const ask = async (tool: string, args: string, o: { redactions?: number; truncated?: boolean; expiresInMs?: number } = {}): Promise<string> => {
    const r = await v1('/v1/approvals', { method: 'POST', body: JSON.stringify({ spanId: hex(16), runId: hex(16), traceId: hex(32), tool, args, argsRedactions: o.redactions ?? 0, argsTruncated: o.truncated ?? false, expiresInMs: o.expiresInMs ?? 20 * 60_000 }) });
    expect(r.status, await r.clone().text()).toBeLessThan(300);
    return ((await r.json()) as { id: string }).id;
  };
  /** the app keeps checking (one poll that answers at once): the row is not "app gone" */
  const poll = async (id: string): Promise<void> => { await (await v1(`/v1/approvals/${id}?wait=0`)).text(); };
  const row = (page: Page, id: string) => page.locator(`[data-table=approvals] tr[data-ap="${id}"]`);
  const hist = (page: Page, id: string) => page.locator(`[data-table=approval-history] tr[data-hist="${id}"]`);
  const confirm = (page: Page) => page.locator('[data-dialog] [data-ap-confirm]');

  test.beforeAll(async ({ browser }) => {
    const ctx = await browser.newContext(AS_ADMIN);
    const r = ctx.request;
    expect((await r.post('/api/projects', { headers: { origin: ON_URL }, data: { id: P, name: 'Tool approvals (e2e)', retentionSpansDays: 30, retentionUsageDays: null } })).status()).toBe(201);
    key = ((await (await r.post(`/api/projects/${P}/keys`, { headers: { origin: ON_URL }, data: { label: 'approvals e2e' } })).json()) as { secret: string }).secret;
    await ctx.close();
  });

  test('journey 1: a gated call appears in the open inbox within ~1 s (live), with tool, verbatim args and a countdown', async ({ page }) => {
    await page.goto(INBOX);
    await settled(page);
    await expect(page.locator('[data-empty]')).toContainText('No tool calls are waiting');
    await expect(page.locator('[data-nav="approvals"]')).toHaveAttribute('aria-current', 'page');
    const id = await ask('issue_refund', '{"order_id":"ord_88213","amount_usd":42.5}');
    await poll(id);
    await expect(row(page, id)).toBeVisible({ timeout: 3_000 });
    await expect(row(page, id).locator('td').first()).toHaveText('issue_refund');
    await expect(row(page, id).locator('[data-ap-left]')).toHaveText(/^(19|20):\d\d$/);
    await expect(page.locator('[data-nav="approvals"] [data-nav-badge]')).toHaveText('1 waiting');
    await row(page, id).click();
    await expect(page.locator('[data-ap-drawer] [data-args-text]')).toHaveText('{"order_id":"ord_88213","amount_usd":42.5}');
    await axe(page, 'approvals drawer');
  });

  test('journey 2: approve → confirm → the "Approved" notice; History "Approved" by the admin', async ({ page }) => {
    await page.goto(INBOX);
    await settled(page);
    const id = (await page.locator('[data-table=approvals] tbody tr').first().getAttribute('data-ap'))!;
    await row(page, id).click();
    await page.click('[data-ap-approve]');
    await expect(page.locator('[data-dialog] h2')).toHaveText('Approve issue_refund?');
    // D34 (owner ruling): the confirm opens on Cancel, the sketch's ghost variant; the outline is its focus ring
    const cancel = page.locator('[data-dialog]').getByRole('button', { name: 'Cancel' });
    await expect(cancel).toBeFocused();
    await expect(cancel).toHaveClass(/btn-ghost/);
    await page.waitForTimeout(400); // the dialog's fade-in: axe reads blended colours before it ends
    await axe(page, 'approve dialog');
    await confirm(page).click();
    await expect(page.locator('[data-ap-notice] strong')).toHaveText('Approved issue_refund');
    await expect(hist(page, id).locator('td').nth(1)).toHaveText('Approved');
    await expect(hist(page, id).locator('td').nth(2)).toHaveText('Ana Lima'); // D32: the name, the full label in title
    expect((await sql('SELECT state FROM approvals WHERE id = $1', [id]))[0]!['state']).toBe('approved');
  });

  test('journey 3: deny with a reason → History shows the reason; the app reads it', async ({ page }) => {
    const id = await ask('send_email', '{"to":"m.okafor@example.com"}');
    await poll(id);
    await page.goto(`${INBOX}?ap=${id}`);
    await settled(page);
    await page.click('[data-ap-deny]');
    await page.fill('#ap-reason', 'customer opted out of email');
    await expect(page.locator('[data-dialog] [data-ap-count]')).toHaveText('27 / 500');
    // vision pass: the counter never breaks across lines (the hint carries the full actor label, D35)
    expect(await page.locator('[data-dialog] [data-ap-count]').evaluate((el) => el.getClientRects().length)).toBe(1);
    await confirm(page).click();
    await expect(hist(page, id).locator('[data-note]')).toHaveText('“customer opted out of email”');
    const a = (await (await v1(`/v1/approvals/${id}?wait=0`)).json()) as { state: string; decision?: { reason?: string } };
    expect(a.state).toBe('denied');
    expect(JSON.stringify(a)).toContain('customer opted out of email');
  });

  test('journey 4: edit clean args → History "Edited"; redacted args → Edit disabled with its reason', async ({ page }) => {
    const clean = await ask('update_ticket_status', '{"ticket":"T-1","status":"open"}');
    const redacted = await ask('send_email', '{"headers":{"Authorization":"[REDACTED:bearer]"}}', { redactions: 1 });
    await poll(clean); await poll(redacted);
    await page.goto(`${INBOX}?ap=${redacted}`);
    await settled(page);
    await expect(page.locator('[data-ap-edit]')).toBeDisabled();
    await expect(page.locator(`#d-why-${redacted}`)).toHaveText('Edit is off: the arguments hold redacted values, and an edit would send the markers to the tool.');
    await expect(page.locator('[data-args-text] mark.ap-mark')).toHaveText(['[REDACTED:bearer]']);
    await page.goto(`${INBOX}?ap=${clean}`);
    await settled(page);
    await page.click('[data-ap-edit]');
    await page.fill('#ap-edit', '["no"]');
    await confirm(page).click();
    await expect(page.locator('[data-ap-edit-error]')).toHaveText('Arguments must be a JSON object ({…}), not an array or a value.');
    await expect(page.locator('#ap-edit')).toBeFocused(); // vision pass: the sketch keeps the field focused with its message
    await page.fill('#ap-edit', '{"ticket":"T-1","status":"closed"}');
    await page.waitForTimeout(400);
    await axe(page, 'edit dialog');
    await confirm(page).click();
    await expect(hist(page, clean).locator('td').nth(1)).toHaveText('Edited');
    expect((await sql('SELECT edited_args FROM approvals WHERE id = $1', [clean]))[0]!['edited_args']).toEqual({ ticket: 'T-1', status: 'closed' });
  });

  test('journey 5: two deciders at once — the other one wins; this dialog says "Already denied by local (logins off)"', async ({ page }) => {
    const id = await ask('close_account', '{"account":"acc_1"}');
    await poll(id);
    await page.goto(`${INBOX}?ap=${id}`);
    await settled(page);
    await page.click('[data-ap-approve]');
    await expect(page.locator('[data-dialog]')).toBeVisible();
    // the logins-off Console (same database) decides first, as a second person would
    const other = await fetch(`${OFF_URL}/api/projects/${P}/approvals/${id}/decision`, { method: 'POST', headers: { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' }, body: JSON.stringify({ decision: 'deny' }) });
    expect(other.status).toBe(200);
    await confirm(page).click();
    await expect(page.locator('[data-ap-notice] strong')).toHaveText(/^Already denied by local \(logins off\)$/);
    await expect(page.locator('[data-dialog]')).toHaveCount(0);
  });

  test('journey 6: nobody decides → the row expires at the countdown\'s end; an open dialog closes with "expired"', async ({ page }) => {
    const id = await ask('send_sms', '{"to":"+351000"}', { expiresInMs: 6_000 });
    await poll(id);
    await page.goto(`${INBOX}?ap=${id}`);
    await settled(page);
    await page.click('[data-ap-deny]');
    await expect(page.locator('[data-ap-notice] strong')).toHaveText('send_sms expired while the dialog was open', { timeout: 12_000 });
    await expect(hist(page, id).locator('td').nth(1)).toHaveText('Expired', { timeout: 10_000 });
  });

  test('journey 7: the run is stopped → the row reads "Cancelled"', async ({ page }) => {
    const id = await ask('export_report', '{"report":"monthly"}');
    await poll(id);
    await page.goto(INBOX);
    await settled(page);
    await expect(row(page, id)).toBeVisible();
    expect((await v1(`/v1/approvals/${id}`, { method: 'DELETE' })).status).toBeLessThan(300);
    await expect(row(page, id)).toHaveCount(0);
    await expect(hist(page, id).locator('td').nth(1)).toHaveText('Cancelled');
    await expect(hist(page, id).locator('[data-note]')).toHaveText('the run was stopped');
  });

  test('journey 9: the app stops checking → "App not waiting"; a decision is recorded and History says nothing ran', async ({ page }) => {
    const id = await ask('delete_customer_data', '{"customer_id":"cus_51920"}');
    await sql(`UPDATE approvals SET created_at = now() - interval '40 seconds', last_polled_at = now() - interval '35 seconds' WHERE id = $1`, [id]);
    await page.goto(`${INBOX}?ap=${id}`);
    await settled(page);
    await expect(row(page, id).locator('[data-status=app-gone]')).toHaveText('App not waiting');
    await expect(page.locator('[data-ap-gone] p')).toContainText('The app stopped checking');
    await page.click('[data-ap-approve]');
    await confirm(page).click();
    await expect(page.locator('[data-ap-notice] p')).toHaveText('Recorded and audited. The app was not waiting, so the tool will probably not run; a restarted app asks again as a new row.');
    await expect(hist(page, id).locator('[data-note]')).toHaveText('the app was not waiting; nothing ran');
    expect((await sql('SELECT decided_app_gone FROM approvals WHERE id = $1', [id]))[0]!['decided_app_gone']).toBe(true);
  });

  test('journey 10: approved, but the answer reached the app too late → History "Approved, too late"', async ({ page }) => {
    const id = await ask('issue_refund', '{"order_id":"ord_9"}');
    await poll(id);
    await page.goto(`${INBOX}?ap=${id}`);
    await settled(page);
    await page.click('[data-ap-approve]');
    await confirm(page).click();
    await expect(hist(page, id).locator('td').nth(1)).toHaveText('Approved');
    expect((await v1(`/v1/approvals/${id}?reason=too_late`, { method: 'DELETE' })).status).toBeLessThan(300);
    await expect(hist(page, id).locator('td').nth(1)).toHaveText('Approved, too late');
    await expect(hist(page, id).locator('[data-note]')).toHaveText('not run: the answer reached the app after its deadline');
  });

  test('History: newest first, notes cut on one line, no two cells\' painted text overlap at any width (D31); axe', async ({ page }) => {
    await page.goto(INBOX);
    await settled(page);
    // `settled` can pass before the page has drawn its first skeleton, so poll until the History rows match the
    // database's order (a one-shot read raced the first render on CI and saw an empty table).
    const histOrder = async (): Promise<{ ids: (string | null)[]; order: unknown[] }> => ({
      ids: await page.locator('[data-table=approval-history] tbody tr').evaluateAll((rs) => rs.map((r) => r.getAttribute('data-hist'))),
      order: (await sql(`SELECT id FROM approvals WHERE project_id = $1 AND (state <> 'pending' OR expires_at <= now()) ORDER BY coalesce(decided_at, expires_at) DESC, id DESC`, [P])).map((r) => r['id']),
    });
    await expect.poll(async () => { const h = await histOrder(); return h.order.length > 0 && JSON.stringify(h.ids) === JSON.stringify(h.order) ? 'match' : JSON.stringify(h); }).toBe('match');
    await axe(page, 'approvals inbox + history');
    for (const width of [1600, 1280, 760, 375]) {
      await page.setViewportSize({ width, height: 900 });
      await noOverflow(page, `approvals ${width}`);
      const clashes = await page.evaluate(() => {
        const out: string[] = [];
        const clip = (el: Element, r: DOMRect): DOMRect | null => {
          let x0 = r.left, x1 = r.right;
          for (let p: Element | null = el; p; p = p.parentElement) {
            if (getComputedStyle(p).overflowX !== 'visible') { const b = p.getBoundingClientRect(); x0 = Math.max(x0, b.left); x1 = Math.min(x1, b.right); }
            if (p.tagName === 'TD') break;
          }
          return x1 > x0 ? new DOMRect(x0, r.top, x1 - x0, r.height) : null;
        };
        for (const tr of document.querySelectorAll('[data-table=approval-history] tbody tr')) {
          // each text node's painted boxes, clipped by every overflow-hiding ancestor up to its cell (the 6.0 drill's rule)
          const boxes = [...tr.querySelectorAll('td')].map((td) => {
            const out: DOMRect[] = [];
            const walk = document.createTreeWalker(td, NodeFilter.SHOW_TEXT);
            for (let n = walk.nextNode(); n; n = walk.nextNode()) {
              if (!n.textContent?.trim()) continue;
              const rg = document.createRange(); rg.selectNodeContents(n);
              for (const r of rg.getClientRects()) { const c = clip(n.parentElement!, r); if (c && c.width > 0) out.push(c); }
            }
            return out;
          });
          for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) for (const a of boxes[i]!) for (const b of boxes[j]!) {
            if (a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5) out.push(`${tr.getAttribute('data-hist')} cells ${i}/${j}`);
          }
          const note = tr.querySelector('[data-note]') as HTMLElement | null;
          if (note && note.getClientRects().length > 1) out.push(`${tr.getAttribute('data-hist')} note wraps`);
        }
        return out;
      });
      expect(clashes, `History overlap at ${width}`).toEqual([]);
    }
  });

  test('journey 11: "Approval requests" ticked on the webhook → the next gated call queues approval.requested; before that, none', async ({ page }) => {
    await page.goto(`/p/${P}/budgets`);
    await settled(page);
    await page.click('[data-add-webhook]');
    await page.fill('#bu-url', HOOK);
    await page.click('[data-save-url]');
    await page.getByRole('dialog', { name: 'Webhook saved' }).getByRole('button', { name: 'I copied it' }).click();
    await expect(page.locator('[data-event=approval]')).not.toBeChecked();
    await ask('untouched_webhook', '{}');
    expect((await sql(`SELECT count(*)::int AS n FROM webhook_deliveries WHERE project_id = $1 AND body->>'type' = 'approval.requested'`, [P]))[0]!['n']).toBe(0);
    await page.check('[data-event=approval]');
    await page.click('[data-save-events]');
    await expect(page.locator('[data-events-saved]')).toHaveText('Saved');
    await expect(page.getByRole('dialog')).toHaveCount(0); // events only: no secret
    await ask('ticked_webhook', '{}');
    expect((await sql(`SELECT count(*)::int AS n FROM webhook_deliveries WHERE project_id = $1 AND body->>'type' = 'approval.requested'`, [P]))[0]!['n']).toBe(1);
    await page.reload();
    await settled(page);
    await expect(page.locator('[data-table=deliveries] tbody tr').first().locator('td').nth(1)).toHaveText('Approval');
    await page.uncheck('[data-event=budget]');
    await page.uncheck('[data-event=approval]');
    await expect(page.locator('[data-events-none]')).toHaveText('Pick at least one event, or remove the webhook.');
    await expect(page.locator('[data-save-events]')).toBeDisabled();
  });

  test('journey 8 (member): reads the inbox and History with no action controls; the server refuses a decision (403)', async ({ browser }) => {
    const ctx = await browser.newContext({ storageState: MEMBER_STATE });
    const page = await ctx.newPage();
    await page.goto(INBOX);
    await settled(page);
    await expect(page.locator('[data-member-note]')).toHaveText('Members can view the queue. Admins decide.');
    const first = page.locator('[data-table=approvals] tbody tr').first();
    await first.click();
    await expect(page.locator('[data-ap-drawer]')).toBeVisible();
    await expect(page.locator('[data-ap-actions]')).toHaveCount(0);
    await expect(page.locator('[data-table=approval-history] tbody tr').first()).toBeVisible();
    const id = await first.getAttribute('data-ap');
    const r = await page.request.post(`/api/projects/${P}/approvals/${id}/decision`, { headers: { origin: ON_URL }, data: { decision: 'approve' } });
    expect(r.status()).toBe(403);
    await axe(page, 'member inbox');
    await ctx.close();
  });
});
