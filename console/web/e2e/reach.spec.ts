/** Stage 9.4 reach journeys (phase-9 plan §13c Done-when; screen contract §21, owner pick variant A + X3) on the built
 *  app served by the Console, on a project of their own (`reach-e2e`, created through the HTTP API as an admin would).
 *  Spans arrive through the real OTLP receiver (`POST /otlp/v1/traces`, OTLP/JSON, an ingest key): a root span from
 *  `kb-answerer`, an unpriced model call, a tool call and an HTTP call that failed with `TimeoutError`. Journeys:
 *  S1 the project's OpenTelemetry section counts them → S2 a serve key is created and shown once → S3 the run is tagged
 *  OTLP with its service name and an unknown cost → S4 the trace page's note and the unpriced callout's "Add a price" →
 *  S5 the add dialog opens filled, the price is saved; the LiteLLM import previews and applies → S7 the audit rows →
 *  S8 the OTLP error group → S9 limits + a priced OTLP call give the two-meter budget card → S6 System's OTLP section.
 *  axe on every screen. In the `live` project (it writes, and prices are install-wide): after every capture and list. */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ON_URL } from './fixtures/env.ts';
import { axe, AS_ADMIN, expect, settled, test } from './fixtures/test.ts';

const P = 'reach-e2e';
const MODEL = 'reach-e2e-llama-70b';
const headers = { origin: ON_URL };
const hex = (n: number): string => Array.from({ length: n }, () => '0123456789abcdef'[Math.floor(Math.random() * 16)]).join('');
const ns = (msAgo: number): string => String(BigInt(Date.now() - msAgo) * 1_000_000n);
const LITELLM = fileURLToPath(new URL('../../../test/fixtures/litellm-sample.json', import.meta.url));
/** axe after the dialog and toast animations ended (a fading dialog reads as low contrast) */
const check = async (page: import('@playwright/test').Page, label: string): Promise<void> => {
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'), undefined, { timeout: 5_000 });
  await axe(page, label);
};
const str = (k: string, v: string) => ({ key: k, value: { stringValue: v } });
const int = (k: string, v: number) => ({ key: k, value: { intValue: String(v) } });

/** one OTLP/JSON request: a root and its children, `service.name` kb-answerer */
function batch(trace: string, root: string, spans: object[]): string {
  return JSON.stringify({ resourceSpans: [{ resource: { attributes: [str('service.name', 'kb-answerer')] }, scopeSpans: [{ scope: { name: 'app' }, spans: [
    { traceId: trace, spanId: root, name: 'POST /v1/answer', kind: 2, startTimeUnixNano: ns(9_000), endTimeUnixNano: ns(2_000), status: { code: 1 } }, ...spans] }] }] });
}
const modelSpan = (trace: string, root: string, id: string) => ({ traceId: trace, spanId: id, parentSpanId: root, name: `chat ${MODEL}`, startTimeUnixNano: ns(8_000), endTimeUnixNano: ns(5_900),
  attributes: [str('gen_ai.operation.name', 'chat'), str('gen_ai.request.model', MODEL), str('gen_ai.provider.name', 'groq'), int('gen_ai.usage.input_tokens', 1_840), int('gen_ai.usage.output_tokens', 212)] });

test.describe.serial('reach (§21 journeys, variant A)', () => {
  test.use(AS_ADMIN);
  let ingest = '';
  const trace = hex(32);
  const root = hex(16);
  const modelId = hex(16);
  const send = async (body: string) => {
    const res = await fetch(`${ON_URL}/otlp/v1/traces`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${ingest}` }, body });
    expect(res.status, await res.clone().text()).toBe(200);
  };

  test.beforeAll(async ({ browser }) => {
    const ctx = await browser.newContext(AS_ADMIN);
    const r = ctx.request;
    expect((await r.post('/api/projects', { headers, data: { id: P, name: 'Reach (e2e)', retentionSpansDays: 365, retentionUsageDays: null } })).status()).toBe(201);
    ingest = ((await (await r.post(`/api/projects/${P}/keys`, { headers, data: { label: 'otel collector' } })).json()) as { secret: string }).secret;
    await ctx.close();
    await send(batch(trace, root, [
      modelSpan(trace, root, modelId),
      { traceId: trace, spanId: hex(16), parentSpanId: root, name: 'execute_tool kb_search', startTimeUnixNano: ns(5_800), endTimeUnixNano: ns(5_100), attributes: [str('gen_ai.operation.name', 'execute_tool'), str('gen_ai.tool.name', 'kb_search')] },
      { traceId: trace, spanId: hex(16), parentSpanId: root, name: 'GET kb-search.internal/query', startTimeUnixNano: ns(5_000), endTimeUnixNano: ns(4_000), status: { code: 2, message: 'timed out' }, attributes: [str('error.type', 'TimeoutError'), str('http.request.method', 'GET')] },
    ]));
  });

  test('S1: the project page counts the spans; the endpoint and the env snippet; axe', async ({ page }) => {
    await page.goto(`/admin/projects/${P}`);
    await settled(page);
    const sec = page.locator('[data-otlp-section]');
    await expect(sec).toContainText('Send traces with OpenTelemetry');
    await expect(sec).toContainText('4');
    await expect(sec).toContainText('/otlp');
    await check(page, 'S1 project OpenTelemetry');
  });

  test('S2: a serve key is created with its scope and shown once; axe on both dialogs', async ({ page }) => {
    await page.goto(`/admin/projects/${P}`);
    await settled(page);
    await page.click('[data-action=new-key]');
    const d = page.locator('[data-dialog]');
    await expect(d.locator('input[name=nk-scope]')).toHaveCount(3);
    await d.getByLabel('Label').fill('serve (e2e)');
    await d.locator('input[name=nk-scope][value=serve]').check();
    await check(page, 'S2 create key');
    await d.getByRole('button', { name: 'Create key' }).click();
    // the create dialog is still in the DOM while its close animation runs, so `[data-dialog]` can match two dialogs:
    // address the one-time dialog by its name
    const once = page.getByRole('dialog', { name: 'Serve key created' });
    await expect(once).toContainText('steward serve');
    await expect(once.locator('code')).toContainText('stw_');
    await check(page, 'S2 serve key once');
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-table=keys]')).toContainText('serve (e2e)');
  });

  test('S3: the run is tagged OTLP with its service name; no price → "—" titled with the model; axe', async ({ page }) => {
    await page.goto(`/p/${P}/runs`);
    await settled(page);
    const row = page.locator(`tr[data-run="${root}"]`);
    await expect(row.locator('[data-otlp-tag]')).toHaveText('OTLP');
    await expect(row.locator('.c-agent')).toContainText('kb-answerer');
    await expect(row.locator('[data-cost-unknown]')).toHaveAttribute('title', `cost unknown: no price for ${MODEL}`);
    await check(page, 'S3 runs');
  });

  test('S4 → S5: the trace note, the unpriced callout, "Add a price" opens the filled dialog; the price is saved; axe', async ({ page }) => {
    await page.goto(`/p/${P}/runs/${root}?span=${modelId}`);
    await settled(page);
    await expect(page.locator('[data-callout=otlp]')).toContainText('Sent with OpenTelemetry');
    await expect(page.locator('[data-stat-source]')).toContainText('kb-answerer');
    await expect(page.locator('[data-stat-spans]')).toContainText('4');
    const c = page.locator('[data-callout=unpriced]');
    await expect(c).toContainText(`Cost unknown: no price for ${MODEL}`);
    await check(page, 'S4 trace, unpriced span');
    await c.locator('[data-action=add-price]').click();
    await expect(page).toHaveURL(/\/admin\/prices$/);
    await expect(page.locator('#rc-m')).toHaveValue(MODEL);
    await page.fill('#rc-in', '0.59');
    await page.fill('#rc-out', '0.79');
    await check(page, 'S5 add price');
    await page.click('[data-save]');
    await expect(page.locator('[data-sonner-toast]')).toContainText('Price saved. New spans use it.');
    await expect(page.locator(`[data-price="${MODEL}"]`)).toContainText('$0.5900');
    await check(page, 'S5 prices');
  });

  test('S5 import: the LiteLLM sample previews, then applies; the toast; axe on the preview', async ({ page }) => {
    await page.goto('/admin/prices');
    await settled(page);
    await page.click('[data-action=import]');
    await page.setInputFiles('[data-file-input]', { name: 'model_prices_and_context_window.json', mimeType: 'application/json', buffer: readFileSync(LITELLM) });
    await page.click('[data-action=check]');
    await expect(page.locator('[data-preview] h3')).toHaveText('Preview');
    await check(page, 'S5 import preview');
    const apply = page.locator('[data-action=apply]');
    await expect(apply).toHaveText(/^Apply [\d,]+ prices$/);
    await apply.click();
    await expect(page.locator('[data-sonner-toast]')).toContainText('Imported prices:');
    await expect(page.locator('[data-table=prices] .c-by').filter({ hasText: /^Import \(/ }).first()).toBeVisible();
  });

  test('S7: the audit rows name the price and the import; axe', async ({ page }) => {
    await page.goto('/admin/audit');
    await settled(page);
    await expect(page.locator('[data-table=audit]')).toContainText(`Set the price of ${MODEL}: in $0.5900, out $0.7900`);
    await expect(page.locator('[data-table=audit]')).toContainText('Imported prices:');
    await expect(page.locator('[data-table=audit]')).toContainText('serve (e2e) (reach-e2e) · scope serve');
    await check(page, 'S7 audit');
  });

  test('S8: the OTLP error group with its meaning; Newest run opens the trace at the span; axe', async ({ page }) => {
    await page.goto(`/p/${P}/errors`);
    await settled(page);
    const row = page.locator('tr[data-error="TimeoutError"]');
    await expect(row).toContainText('error.type sent by an OpenTelemetry app');
    await expect(row).toContainText('GET kb-search.internal/query');
    await check(page, 'S8 errors');
    await row.getByRole('link', { name: 'Newest run' }).click();
    await expect(page).toHaveURL(new RegExp(`/runs/${root}\\?span=`));
  });

  test('S9: limits + a priced OTLP call → the two-meter card; axe', async ({ page }) => {
    // priced at ingest now that the price exists (no backfill: the first call stays unpriced)
    const t2 = hex(32); const r2 = hex(16);
    await send(batch(t2, r2, [modelSpan(t2, r2, hex(16))]));
    await page.goto(`/p/${P}/budgets`);
    await settled(page);
    await page.fill('#bu-soft', '50');
    await page.fill('#bu-hard', '60');
    await page.click('[data-save-limits]');
    await expect(page.locator('[data-saved]')).toHaveText('Saved');
    const card = page.locator('[data-budget-split]');
    await expect(card).toBeVisible();
    await expect(card.locator('[data-meter-row=none]')).toContainText('no Steward app');
    await expect(card.locator('[data-note]')).toContainText('Hard limit: no effect');
    await check(page, 'S9 budget card');
  });

  test('S6: System lists the project in OpenTelemetry ingest and its serve key; axe', async ({ page }) => {
    await page.goto('/admin/system');
    await settled(page);
    await expect(page.locator(`[data-otlp-project="${P}"]`)).toContainText('Reach (e2e)');
    await expect(page.locator('[data-sweep]')).toContainText('background jobs are off');
    await expect(page.locator('tr[data-scope=serve]').filter({ hasText: 'serve (e2e)' })).toContainText('serve');
    await check(page, 'S6 system');
  });
});
