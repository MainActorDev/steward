/** steward serve S5 journey (plan §18, screen contract §22), against the real Console where it can be: an admin creates a
 *  serve key and sets its monthly hard limit in the Edit limits dialog (the real PATCH and audit row); the key at its
 *  limit shows the refusal on the keys table (the refusal itself is the SDK's, S4 tests); the runs list filtered by the
 *  key (its caller rows, stubbed: the e2e seed has no serve runs); a member reads the per-key spend and has no Edit
 *  limits. Creates its own project, so it runs with the writers (playwright.config.ts `live`). */
import type { Browser, Page } from '@playwright/test';
import { MEMBER_STATE, ON_URL } from './fixtures/env.ts';
import { axe, AS_ADMIN, expect, noOverflow, settled, test } from './fixtures/test.ts';

const P = 'serve-e2e';
type KeyRow = Record<string, unknown> & { id: string; label: string };
/** this file load's tag: every describe makes its own key, so no test reads another's state, whichever worker, order or
 *  re-run on the same database (a found-by-label key carried the last run's limits) */
const RUN = Date.now().toString(36).slice(-5);

/** the project (shared, idempotent) and a new serve key for one describe; `limits` set through the real PATCH */
async function makeKey(browser: Browser, label: string, limits?: Record<string, number | null>): Promise<KeyRow> {
  const ctx = await browser.newContext(AS_ADMIN);
  const r = ctx.request;
  const created = await r.post('/api/projects', { headers: { origin: ON_URL }, data: { id: P, name: 'Serve callers (e2e)', retentionSpansDays: 30, retentionUsageDays: null } });
  expect([201, 409]).toContain(created.status());
  const made = await r.post(`/api/projects/${P}/keys`, { headers: { origin: ON_URL }, data: { label, scope: 'serve' } });
  expect(made.status()).toBe(201);
  let k = ((await made.json()) as { key: KeyRow }).key;
  if (limits) {
    const set = await r.patch(`/api/projects/${P}/keys/${k.id}`, { headers: { origin: ON_URL }, data: limits });
    expect(set.status()).toBe(200);
    k = ((await set.json()) as { key: KeyRow }).key;
  }
  await ctx.close();
  return k;
}
/** a dialog's enter animation (150 ms) has finished (G4's ready() waits the same) */
const animated = async (page: Page): Promise<void> => { await settled(page); await page.waitForTimeout(300); };

test.describe('serve callers journey (§18)', () => {
  test.use(AS_ADMIN);
  let key: KeyRow;
  test.beforeAll(async ({ browser }) => { key = await makeKey(browser, `serve (journey ${RUN})`); });

  test('admin sets the hard limit: the real PATCH, the row summary, the toast, the audit row; axe on the open dialog', async ({ page }) => {
    await page.goto(`/admin/projects/${P}`);
    const row = page.locator(`tr[data-key="${key.id}"]`);
    await expect(row.locator('.sv-lim')).toHaveText('No limits');
    const edit = row.locator('[data-action=edit-limits]');
    await edit.click();
    const dlg = page.getByRole('dialog', { name: `Edit limits: ${key.label}` });
    await expect(dlg.locator('#sv-hard')).toHaveValue('');
    await animated(page);
    await axe(page, 'serve journey: Edit limits open');
    await noOverflow(page, 'serve journey: Edit limits open');
    // Cancel closes and returns focus to the row's button (the Console's dialog grammar)
    await dlg.getByRole('button', { name: 'Cancel' }).click();
    await expect(dlg).toBeHidden();
    await expect(edit).toBeFocused();
    await edit.click();
    await dlg.getByLabel('Hard limit').fill('5');
    await dlg.getByLabel('Runs per minute').fill('10');
    await dlg.getByRole('button', { name: 'Save limits' }).click();
    await expect(page.getByText('Limits saved. steward serve picks them up within 60 s.')).toBeVisible();
    await expect(dlg).toBeHidden();
    await expect(row.locator('.sv-lim')).toHaveText('$5 / month10 runs/min');
    await page.goto('/admin/audit');
    // this key's row (its id in Target), whatever other workers wrote meanwhile
    const audit = page.locator('[data-table="audit"] tbody tr', { hasText: 'Changed a key\'s limits' }).filter({ hasText: key.id });
    await expect(audit).toHaveCount(1);
    await expect(audit).toContainText(`${key.label} (${P}): hard limit none → $5.00, runs per minute none → 10`);
  });

  test('the server refuses a bad value: the dialog names the field from the 400 VALIDATION answer', async ({ page }) => {
    await page.goto(`/admin/projects/${P}`);
    await page.locator(`tr[data-key="${key.id}"] [data-action=edit-limits]`).click();
    const dlg = page.getByRole('dialog');
    await dlg.getByLabel('Soft limit').fill('9');
    await dlg.getByLabel('Hard limit').fill('5');
    await dlg.getByRole('button', { name: 'Save limits' }).click();
    await expect(dlg.getByRole('alert')).toContainText('Check the highlighted fields.');
    await expect(dlg.locator('#sv-soft')).toHaveAttribute('aria-invalid', 'true');
    await expect(dlg.locator('#sv-soft-m')).toHaveText('The soft limit must not be above the hard limit.');
    await animated(page);
    await axe(page, 'serve journey: Edit limits 400');
  });

  test('the key at its hard limit: the pill and the refusal sentence (the key answer, as the server reports it)', async ({ page }) => {
    await page.route(`**/api/projects/${P}/keys`, async (r) => {
      if (r.request().method() !== 'GET') return r.fallback();
      const b = (await (await r.fetch()).json()) as { keys: KeyRow[] };
      return r.fulfill({ json: { keys: b.keys.map((k) => (k.id === key.id ? { ...k, budgetState: 'hard', refusedUntil: '2027-01-01T00:00:00.000Z', spentUsd: 5.02, allSpentUsd: 5.02 } : k)) } });
    });
    await page.goto(`/admin/projects/${P}`);
    const row = page.locator(`tr[data-key="${key.id}"]`);
    await expect(row.locator('[data-spend]')).toHaveText('Spend this month: $5.02');
    await expect(row).toContainText('Hard limit reached');
    await expect(row).toContainText('runs refused until 1 Jan 2027');
  });

  test('runs filtered by the key: the select writes ?serveKey=, the reads carry it, Clear all removes it', async ({ page }) => {
    const asked: (string | null)[] = [];
    const run = (id: string, k: KeyRow | null) => ({ runId: id, traceId: id.padStart(32, '0'), parentSpanId: null, name: 'agent.run', parentRunId: null, status: 'ok', errorCode: null, agentId: 'support', agentVersion: null, sessionId: null,
      startedAt: new Date(Date.now() - 60_000).toISOString(), endedAt: new Date(Date.now() - 50_000).toISOString(), receivedAt: new Date().toISOString(), durationMs: 10_000, hops: 1, source: 'steward', serviceName: null,
      serveKey: k ? { id: k.id, label: k.label } : null, unpricedModel: null, modelCalls: 1, toolCalls: 0, tokens: 100, costUsd: 0.01, unpricedCalls: 0, current: null });
    await page.route((u) => u.pathname === `/api/projects/${P}/runs`, async (r) => {
      const want = new URL(r.request().url()).searchParams.get('serveKey');
      asked.push(want);
      const all = [run('aaaaaaaaaaaaaaa1', key), run('aaaaaaaaaaaaaaa2', null)];
      return r.fulfill({ json: { runs: all.filter((x) => !want || x.serveKey?.id === want), running: [], runningTotal: 0, next: null, prev: null, evalRuns: { count: 0, capped: false, included: false } } });
    });
    await page.goto(`/p/${P}/runs`);
    await expect(page.locator('[data-run]')).toHaveCount(2);
    await page.getByLabel('Caller').selectOption(key.id);
    await expect(page).toHaveURL(new RegExp(`serveKey=${key.id}`));
    await expect(page.locator('[data-run]')).toHaveCount(1);
    await expect(page.locator('[data-run] td.c-agent .sv-caller-under')).toHaveText(`Caller: ${key.label}`);
    expect(asked.at(-1)).toBe(key.id);
    await animated(page);
    await axe(page, 'serve journey: runs filtered by caller');
    await page.getByRole('button', { name: 'Clear all' }).click();
    await expect(page).not.toHaveURL(/serveKey=/);
    await expect(page.locator('[data-run]')).toHaveCount(2);
  });
});

test.describe('serve callers at 1280: keys whose labels share a prefix stay apart (review S5 M1)', () => {
  test.use(AS_ADMIN);
  test('serve (production-eu) / (production-us) and a long label: the caller line keeps the end visible, the full name in title and text', async ({ page }) => {
    const LABELS = ['serve (production-eu)', 'serve (production-us)', 'serve (nightly reconciliation batch, eu-west-1)'];
    const row = (i: number) => ({ runId: `bbbbbbbbbbbbbbb${i}`, traceId: `${i}`.padStart(32, '0'), parentSpanId: null, name: 'agent.run', parentRunId: null, status: 'ok', errorCode: null,
      agentId: i === 2 ? 'escalation-router-with-extended-policy-checks-v2' : 'triage', agentVersion: null, sessionId: null,
      startedAt: new Date(Date.now() - (i + 1) * 60_000).toISOString(), endedAt: new Date(Date.now() - i * 60_000).toISOString(), receivedAt: new Date().toISOString(), durationMs: 10_000, hops: 1,
      source: 'steward', serviceName: null, serveKey: { id: `${i}`.repeat(16), label: LABELS[i]! }, unpricedModel: null, modelCalls: 1, toolCalls: 0, tokens: 100, costUsd: 0.01, unpricedCalls: 0, current: null });
    await page.route((u) => u.pathname === `/api/projects/${P}/runs`, (r) => r.fulfill({ json: { runs: [row(0), row(1), row(2)], running: [], runningTotal: 0, next: null, prev: null, evalRuns: { count: 0, capped: false, included: false } } }));
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`/p/${P}/runs`);
    const lines = page.locator('[data-run] td.c-agent .sv-caller-under');
    await expect(lines).toHaveCount(3);
    const seen = await lines.evaluateAll((els) => els.map((el) => {
      const box = el.getBoundingClientRect();
      const tail = el.querySelector('.mid-t');
      const tb = tail?.getBoundingClientRect();
      return { text: el.textContent, title: el.getAttribute('title'), width: Math.round(box.width), cell: Math.round((el.closest('td') as HTMLElement).clientWidth), tail: tail?.textContent ?? null, tailShown: !!tb && tb.width > 0 && tb.right <= box.right + 0.5 && tb.left >= box.left - 0.5 };
    }));
    expect(seen.map((x) => x.text)).toEqual(LABELS.map((l) => `Caller: ${l}`));
    expect(seen.map((x) => x.title)).toEqual(LABELS.map((l, i) => `serve key ${l} (${`${i}`.repeat(16)})`));
    // the end of each name is on screen, and the two production keys' visible ends differ
    expect(seen.map((x) => x.tailShown)).toEqual([true, true, true]);
    expect(seen[0]!.tail).not.toBe(seen[1]!.tail);
    // the line has the Agent cell's width, not the agent name's 90 px cap
    for (const x of seen) expect(x.width).toBeGreaterThan(90);
    for (const x of seen) expect(Math.abs(x.cell - 24 - x.width)).toBeLessThanOrEqual(1); // the cell's content box (12 px padding each side)
  });
});

test.describe('serve callers journey: member (§18)', () => {
  test.use({ storageState: MEMBER_STATE });
  let key: KeyRow;
  // its own key with its limits set here (not the admin journey's: that made this test depend on order)
  test.beforeAll(async ({ browser }) => { key = await makeKey(browser, `serve (member ${RUN})`, { budgetHardUsd: 5, runsPerMinute: 10 }); });
  test('a member reads the per-key spend and limits; no Edit limits', async ({ page }) => {
    await page.goto(`/admin/projects/${P}`);
    const row = page.locator(`tr[data-key="${key.id}"]`);
    await expect(row.locator('[data-spend]')).toHaveText(/^Spend this month: \$/);
    await expect(row.locator('.sv-lim')).toHaveText('$5 / month10 runs/min');
    await expect(page.locator('[data-action=edit-limits]')).toHaveCount(0);
  });
});
