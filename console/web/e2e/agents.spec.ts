/** Stage 7.3 agents journeys (phase-7 plan §13b Done-when 3–6, §18; screen contract §19) on the built app served by the
 *  Console, on a project of their own (`agents-e2e`, created here through the HTTP API, as an admin would) so no
 *  capture or list check elsewhere sees these rows. Versions and aliases are created with the real `/api` routes; runs
 *  carrying an agent version arrive through `/v1/events` with the project key, as the SDK sends them. Runs in the
 *  `live` project (it writes): after every capture and list check. */
import type { APIRequestContext, Page } from '@playwright/test';
import { MEMBER_STATE, ON_URL } from './fixtures/env.ts';
import { axe, AS_ADMIN, expect, settled, test } from './fixtures/test.ts';

const P = 'agents-e2e';
const AG = `/p/${P}/agents`;
const SB = `${AG}/support-bot`;
const headers = { origin: ON_URL };
const hex = (n: number): string => Array.from({ length: n }, () => '0123456789abcdef'[Math.floor(Math.random() * 16)]).join('');
const prompt = (v: number): string => ['You are the support assistant for Acme Outdoor.', v >= 7 ? "Answer in the customer's language." : 'Answer in English.', 'Keep answers short.', ...(v >= 7 ? ['Look up the order with lookup_order first.'] : []), `Revision ${v === 5 ? 3 : v}.`].join('\n');
const config = (v: number) => ({ systemPrompt: prompt(v), model: 'claude-sonnet-4-5', tools: v >= 7 ? ['search_kb', 'lookup_order'] : ['search_kb'], params: v >= 7 ? { temperature: 0.2, locale_fallback: 'en' } : { temperature: 0.3 } });
const NOTES = ['First import from the old bot', 'Rewrite the FAQ section', 'Move the FAQ into the search_kb tool', 'Try a warmer greeting', 'Revert v4: the greeting confused repeat customers', 'Drop the greeting line; shorter answers', "Answer in the customer's language; look up the order first"];

test.describe.serial('agents (§18 journeys)', () => {
  test.use(AS_ADMIN);
  let key = '';
  let runV3 = '';
  const put = (r: APIRequestContext, alias: string, version: number, expectedVersion: number | null) => r.put(`/api/projects/${P}/agents/support-bot/aliases/${alias}`, { headers, data: { version, expectedVersion } });

  test.beforeAll(async ({ browser }) => {
    const ctx = await browser.newContext(AS_ADMIN);
    const r = ctx.request;
    expect((await r.post('/api/projects', { headers, data: { id: P, name: 'Agent versions (e2e)', retentionSpansDays: 365, retentionUsageDays: null } })).status()).toBe(201);
    key = ((await (await r.post(`/api/projects/${P}/keys`, { headers, data: { label: 'agents e2e' } })).json()) as { secret: string }).secret;
    // support-bot v1–v7 (v5 = v3's config, so the two compare as identical), refund-agent v1–v3
    for (let v = 1; v <= 7; v++) expect((await r.post(`/api/projects/${P}/agents/support-bot/versions`, { headers, data: { config: config(v), note: NOTES[v - 1] } })).status(), `v${v}`).toBe(201);
    for (let v = 1; v <= 3; v++) expect((await r.post(`/api/projects/${P}/agents/refund-agent/versions`, { headers, data: { config: { systemPrompt: `You issue refunds.\nStep ${v}.`, model: 'claude-sonnet-4-5', tools: ['issue_refund'], params: {} } } })).status()).toBe(201);
    // prod: created → v6 → v7; staging → v7
    expect((await put(r, 'prod', 6, null)).status()).toBe(200);
    expect((await put(r, 'prod', 7, 6)).status()).toBe(200);
    expect((await put(r, 'staging', 7, null)).status()).toBe(200);
    // runs of refund-agent on v3, v2 and the fallback config, through ingest as the SDK sends them
    const now = Date.now();
    const events: Record<string, unknown>[] = [];
    for (const [i, version] of (['3', '2', 'fallback'] as const).entries()) {
      const runId = hex(16), traceId = hex(32);
      if (version === '3') runV3 = runId;
      const env = { v: 1, projectId: P, traceId, spanId: runId, runId, agent: { id: 'refund-agent', version } };
      events.push({ ...env, type: 'run.start', name: 'agent.run', ts: now - (i + 1) * 60_000 });
      events.push({ ...env, type: 'run.end', name: 'agent.run', ts: now - (i + 1) * 60_000 + 1_500, ms: 1_500, status: 'ok', hops: 1, stopReason: 'final_answer' });
    }
    const res = await fetch(`${ON_URL}/v1/events`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` }, body: JSON.stringify({ events }) });
    expect(res.status, await res.clone().text()).toBeLessThan(300);
    await ctx.close();
  });

  test('the agents list: Agents in the nav, the versioned agents last change first, alias pills; axe', async ({ page }) => {
    await page.goto(AG);
    await settled(page);
    await expect(page.locator('[data-nav="agents"]')).toHaveAttribute('aria-current', 'page');
    await expect(page.locator('[data-table=agents] tbody tr')).toHaveCount(2);
    await expect(page.locator('[data-table=agents] tbody tr').first()).toHaveAttribute('data-agent', 'support-bot');
    await expect(page.locator('tr[data-agent="support-bot"] [data-alias]')).toHaveText(['prod→v7', 'staging→v7']);
    await expect(page.locator('tr[data-agent="support-bot"] [data-last-change]')).toContainText('Ana Lima');
    await axe(page, 'agents list');
  });

  test('create a version from the agent page: saved as v8 and highlighted; the same config again is "nothing changed"', async ({ page }) => {
    await page.goto(SB);
    await settled(page);
    await page.click('[data-create-version]');
    await expect(page.locator('[data-create-from]')).toHaveText('Prefilled from v7. Saving creates v8; versions never change after they are saved.');
    await page.waitForTimeout(400); // the dialog's fade-in: axe reads blended colours before it ends
    await axe(page, 'create version dialog');
    await page.fill('#ag-c-p', `${prompt(7)}\nEscalate orders over $300.`);
    await page.fill('#ag-c-n', 'Escalate orders over $300');
    await page.click('[data-create-save]');
    await expect(page.locator('[data-dialog]')).toHaveCount(0);
    await expect(page.locator('[data-table=versions] tbody tr').first()).toHaveAttribute('data-version', '8');
    await expect(page.locator('[data-table=versions] tbody tr').first()).toHaveAttribute('aria-selected', 'true');
    await page.click('[data-create-version]');
    await page.click('[data-create-save]');
    await expect(page.locator('[data-create-error] strong')).toHaveText('nothing changed');
    await expect(page.locator('[data-create-error] p')).toHaveText('Same as v8 — nothing to save. Change a field, or close the dialog. AGENT_VERSION_UNCHANGED');
  });

  test('move prod back to v6, then the 409 race from a second session: who moved it, "Now" refreshed, confirm again', async ({ page, browser }) => {
    await page.goto(`${SB}?tab=aliases`);
    await settled(page);
    await page.click('[data-move=prod]');
    await page.selectOption('[data-move-to]', '6');
    await expect(page.locator('[data-move-ok]')).toHaveText('Move prod back to v6');
    await page.waitForTimeout(400); // the dialog's fade-in: axe reads blended colours before it ends
    await axe(page, 'move dialog');
    await page.click('[data-move-ok]');
    await expect(page.locator('[data-dialog]')).toHaveCount(0);
    await expect(page.locator('[data-alias-row=prod] td').nth(1)).toHaveText('v6');
    // the race: this page opens Move (Now v6) while another admin session moves prod to v5
    await page.click('[data-move=prod]');
    await expect(page.locator('[data-move-now]')).toContainText('v6');
    const other = await browser.newContext(AS_ADMIN);
    expect((await put(other.request, 'prod', 5, 6)).status()).toBe(200);
    await other.close();
    await page.selectOption('[data-move-to]', '7');
    await page.click('[data-move-ok]');
    await expect(page.locator('[data-move-race] strong')).toHaveText(/^prod was moved to v5 by Ana Lima \d+ s ago$/);
    await expect(page.locator('[data-move-now]')).toContainText('v5');
    await page.click('[data-move-ok]');
    await expect(page.locator('[data-dialog]')).toHaveCount(0);
    await expect(page.locator('[data-alias-row=prod] td').nth(1)).toHaveText('v7');
  });

  test('History: newest first, the total, "moved back", "created → v6"', async ({ page }) => {
    await page.goto(`${SB}?tab=history&alias=prod`);
    await settled(page);
    await expect(page.locator('[data-table=alias-moves] .ag-c-move')).toHaveText(['v5 → v7moved back', 'v6 → v5', 'v7 → v6moved back', 'v6 → v7', 'created → v6']);
    await expect(page.locator('[data-hist-count]')).toHaveText('5 moves · newest first');
  });

  test('version page and diff: the prompt verbatim, v6 → v7, identical v3/v5, an unknown version; Copy config as JSON', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto(`${SB}/versions/7`);
    await settled(page);
    await expect(page.locator('[data-prompt]')).toHaveText(prompt(7));
    await page.click('[data-copy-json]');
    expect(JSON.parse(await page.evaluate(() => navigator.clipboard.readText()))).toEqual(config(7));
    await axe(page, 'version page');
    await page.click('[data-compare]');
    await expect(page).toHaveURL(new RegExp(`${SB}/versions/7\\?compare=6$`));
    await expect(page.locator('[data-diff-stat]')).toHaveText('3 lines added · 2 removed');
    await expect(page.locator('[data-diff] .ag-l-add')).toHaveCount(3);
    await axe(page, 'diff');
    await page.goto(`${SB}/versions/5?compare=3`);
    await expect(page.locator('[data-diff-same] strong')).toHaveText('v3 and v5 have the same config');
    await page.goto(`${SB}/versions/99`);
    await expect(page.locator('[data-empty] strong')).toHaveText('support-bot has no version 99 (latest is v8)');
  });

  test('a prompt is never rendered: markup in a version shows as text and runs nothing', async ({ page }) => {
    const hostile = '<img src=x onerror="window.__pwned=1"><script>window.__pwned=2</script> **bold**';
    const r = await page.request.post(`/api/projects/${P}/agents/hostile/versions`, { headers, data: { config: { systemPrompt: hostile, model: 'm', tools: [], params: {} } } });
    expect(r.status()).toBe(201);
    await page.goto(`${AG}/hostile/versions/1`);
    await settled(page);
    await expect(page.locator('[data-prompt]')).toHaveText(hostile);
    await expect(page.locator('[data-prompt] img, [data-prompt] script')).toHaveCount(0);
    expect(await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)).toBeUndefined();
  });

  test('runs: the Version column, the filter ?agent=refund-agent&ver=3, the run page "Version 3" line', async ({ page }) => {
    await page.goto(`/p/${P}/runs?agent=refund-agent&ver=3`);
    await settled(page);
    await expect(page.locator('[data-table=runs] tbody tr[data-run]')).toHaveCount(1);
    await expect(page.locator(`tr[data-run="${runV3}"] td.ag-c-ver`)).toHaveText('v3');
    await expect(page.locator('[data-filter-ver]')).toHaveValue('3');
    await page.selectOption('[data-filter-ver]', 'fallback');
    await expect(page.locator('[data-table=runs] tbody tr[data-run] td.ag-c-ver')).toHaveText(['Fallback config']);
    await page.goto(`/p/${P}/runs/${runV3}`);
    await expect(page.locator('[data-stat-version] a')).toHaveText('Version 3');
    await page.click('[data-stat-version] a');
    await expect(page).toHaveURL(new RegExp(`${AG}/refund-agent/versions/3$`));
  });

  test('members see no write control, and the server refuses their writes', async ({ browser }) => {
    const ctx = await browser.newContext({ storageState: MEMBER_STATE });
    const page: Page = await ctx.newPage();
    for (const path of [AG, SB, `${SB}?tab=aliases`, `${SB}/versions/7`]) {
      await page.goto(path);
      await settled(page);
      await expect(page.locator('[data-member-note]')).toHaveText('Admins create versions and move aliases.');
      await expect(page.locator('[data-create-version], [data-create-from-this], [data-move], [data-new-alias]')).toHaveCount(0);
    }
    await expect(page.locator('[data-copy-json]')).toHaveCount(1);
    expect((await ctx.request.post(`/api/projects/${P}/agents/support-bot/versions`, { headers, data: { config: config(9) } })).status()).toBe(403);
    expect((await put(ctx.request, 'prod', 6, 7)).status()).toBe(403);
    await ctx.close();
  });
});
