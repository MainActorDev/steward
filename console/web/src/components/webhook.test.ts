/** G3 for stage 5.3 chunk B (contract §18.5–18.7, §11.1 rows 6–10): the webhook block in each state, its dialogs, the
 *  one-time secret's lifecycle, Send test answers, and the delivery log, mounted against a stubbed API. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import { toast } from 'vue-sonner';
import type { DeliveryRow, Webhook, WebhookResponse } from '@/api/types';
import { ApiProblem } from '@/api/client';
import { deliveryThreshold, messageId, refusedReason, testProblemText } from '@/budget';
import DeliveryLog from './DeliveryLog.vue';
import WebhookSettings from './WebhookSettings.vue';
import { mountApp, stubFetch } from './testMount';

vi.mock('vue-sonner', () => ({ toast: vi.fn() }));

const NOW = Date.now();
const iso = (ms: number): string => new Date(ms).toISOString();
const P = '/api/projects/support-bot';
const SECRET = 'whsec_k7Qm2Vx9pL4rTz8nB1cY6wE3aH5sJ0dFgU';
const PATH_TOKEN = 'steward/budget-path-token';
const hook = (o: Partial<Webhook> = {}): Webhook => ({
  host: 'hooks.example.net', enabled: true, disabledReason: null, keyKnown: true, createdAt: iso(NOW - 9 * 86_400_000), updatedAt: iso(NOW - 9 * 86_400_000),
  lastDelivery: { status: 'delivered', attempt: 1, httpStatus: 204, errorClass: null, createdAt: iso(NOW - 26 * 3_600_000), finishedAt: iso(NOW - 26 * 3_600_000) }, events: ['budget'], ...o,
});
const answer = (webhook: Webhook | null, secretKey: 'set' | 'missing' = 'set'): WebhookResponse => ({ webhook, secretKey });
const row = (o: Partial<DeliveryRow> & Pick<DeliveryRow, 'id'>): DeliveryRow => ({
  type: 'budget.soft', threshold: 'soft', period: '2026-12', serveKeyId: null, attempt: 1, status: 'delivered', httpStatus: 204, errorClass: null, host: 'hooks.example.net',
  nextAttemptAt: null, createdAt: iso(NOW - 26 * 3_600_000), finishedAt: iso(NOW - 26 * 3_600_000), ...o,
});
const ROWS: DeliveryRow[] = [
  row({ id: '0193e7f0-2d11-7a90-b3c4-5e6f7a8b9c01', type: 'budget.hard', threshold: 'hard', attempt: 2, status: 'pending', httpStatus: 502, errorClass: 'http_5xx', nextAttemptAt: iso(NOW + 4 * 60_000 + 12_000), createdAt: iso(NOW - 38 * 60_000), finishedAt: null }),
  row({ id: '0193e1a2-7c4d-7b0e-9f21-6a0d3e5b8c10' }),
  row({ id: '0193dc40-11aa-7f3e-8e02-4b7c9d1e2f33', type: 'budget.test', threshold: null, period: null, attempt: 3, status: 'failed', httpStatus: 503, errorClass: 'http_5xx', createdAt: iso(NOW - 9 * 86_400_000) }),
  row({ id: '0193e7f0-aaaa-7a90-b3c4-5e6f7a8b9c02', type: 'budget.hard', threshold: 'hard', status: 'refused', httpStatus: 410, errorClass: 'gone', createdAt: iso(NOW - 40 * 60_000) }),
];
const dialog = (): HTMLElement | null => document.querySelector<HTMLElement>('[role="dialog"]');
const typeInto = async (sel: string, v: string): Promise<void> => {
  const el = document.querySelector<HTMLInputElement>(sel)!;
  el.value = v;
  el.dispatchEvent(new Event('input'));
  await flushPromises();
};
const submit = async (sel: string): Promise<void> => { document.querySelector(sel)!.dispatchEvent(new Event('submit', { cancelable: true })); await flushPromises(); };
const clickIn = async (sel: string): Promise<void> => { document.querySelector<HTMLElement>(sel)!.click(); await flushPromises(); };
const open = (isAdmin: boolean) => mountApp(WebhookSettings, { props: { pid: 'support-bot', isAdmin } });

afterEach(() => { vi.unstubAllGlobals(); vi.mocked(toast).mockClear(); document.body.innerHTML = ''; localStorage.clear(); });

describe('webhook block states (§18.5)', () => {
  it('none: admin "Add webhook" with the line; member "No webhook." and nothing to click; no delivery log', async () => {
    stubFetch({ [`GET ${P}/webhook`]: answer(null) });
    let { w } = await open(true);
    expect(w.find('[data-webhook]').attributes('data-state')).toBe('none');
    expect(w.find('[data-no-webhook]').text()).toBe('No webhook. Add one to get a signed POST when a limit is crossed.');
    expect(w.find('[data-add-webhook]').text()).toBe('Add webhook');
    expect(w.find('[data-add-webhook]').attributes('disabled')).toBeUndefined();
    expect(w.find('[data-deliveries]').exists()).toBe(false);
    w.unmount();
    ({ w } = await open(false));
    expect(w.find('[data-no-webhook]').text()).toBe('No webhook.');
    expect(w.findAll('button')).toHaveLength(0);
    w.unmount();
  });

  it('secret key not set: warning callout naming STEWARD_CONSOLE_SECRET_KEY, Add disabled (admin); member line; no log', async () => {
    stubFetch({ [`GET ${P}/webhook`]: answer(null, 'missing') });
    let { w } = await open(true);
    const c = w.find('[data-key-missing]');
    expect(c.attributes('role')).toBe('status');
    expect(c.text()).toBe('Webhooks are off on this Console.Set STEWARD_CONSOLE_SECRET_KEY in console.env and restart to add a webhook. Budgets and the hard stop work without it.');
    expect(w.find('[data-add-webhook]').attributes('disabled')).toBeDefined();
    expect(w.find('[data-deliveries]').exists()).toBe(false);
    w.unmount();
    ({ w } = await open(false));
    expect(w.find('[data-key-missing]').text()).toContain("An admin has to set the Console's secret key first. Budgets and the hard stop work without it.");
    expect(w.findAll('button')).toHaveLength(0);
    w.unmount();
  });

  it('set: host only, Enabled, last delivery, signing; admin actions in the sketch order; the delivery log below', async () => {
    stubFetch({ [`GET ${P}/webhook`]: answer(hook()), [`GET ${P}/webhook/deliveries`]: { deliveries: ROWS, next: null } });
    const { w } = await open(true);
    expect(w.find('[data-receiver]').text()).toBe('https://hooks.example.net/…');
    expect(w.find('.bu-wh').text()).toMatch(/Receiver\s*https:\/\/hooks\.example\.net\/…\s*Enabled\s*Last delivery\s*Delivered\s*1 d ago\s*Signing\s*Standard Webhooks \(webhook-signature\)/);
    expect(w.findAll('[data-webhook-actions] button').map((b) => b.text())).toEqual(['Change URL', 'Rotate secret', 'Send test webhook', 'Remove']);
    expect(w.find('[data-disabled]').exists()).toBe(false);
    expect(w.find('[data-deliveries] h2').text()).toBe('Deliveries · kept 30 days');
    w.unmount();
  });

  it('disabled by 410: danger callout with the time; the admin line only for admins; Disabled pill', async () => {
    const h = hook({ enabled: false, disabledReason: 'gone', updatedAt: iso(NOW - 38 * 60_000), lastDelivery: { status: 'refused', attempt: 1, httpStatus: 410, errorClass: 'gone', createdAt: iso(NOW - 38 * 60_000), finishedAt: iso(NOW - 38 * 60_000) } });
    stubFetch({ [`GET ${P}/webhook`]: answer(h), [`GET ${P}/webhook/deliveries`]: { deliveries: [], next: null } });
    let { w } = await open(true);
    expect(w.find('[data-disabled]').text()).toBe('Webhook disabledThe receiver answered 410 Gone 38 min ago, so deliveries stopped. Use Change URL (the same URL is fine) to turn deliveries back on.');
    expect(w.find('[data-receiver]').element.parentElement!.textContent).toContain('Disabled');
    expect(w.find('[data-last-delivery]').text()).toContain('Refused (410)');
    w.unmount();
    ({ w } = await open(false));
    expect(w.find('[data-disabled]').text()).not.toContain('Change URL');
    w.unmount();
  });

  it('member: no edit controls and never a secret or a URL path', async () => {
    stubFetch({ [`GET ${P}/webhook`]: answer(hook()), [`GET ${P}/webhook/deliveries`]: { deliveries: ROWS, next: null } });
    const { w } = await open(false);
    expect(w.find('[data-webhook-actions]').exists()).toBe(false);
    expect(w.findAll('button')).toHaveLength(0);
    expect(document.body.innerHTML).not.toContain('whsec_');
    expect(document.body.innerHTML).not.toContain(PATH_TOKEN);
    w.unmount();
  });
});

describe('webhook dialogs and the one-time secret (§18.5, plan 13b done-when 3)', () => {
  it('Add: a refused URL shows the contract line and its reason class; saving; then the secret once, gone after close', async () => {
    let put = 0;
    let release: (() => void) | null = null;
    const calls = stubFetch({
      [`GET ${P}/webhook`]: () => (put >= 2 ? answer(hook()) : answer(null)),
      [`GET ${P}/webhook/deliveries`]: { deliveries: [], next: null },
      [`PUT ${P}/webhook`]: () => {
        put++;
        if (put === 1) return [400, { status: 400, code: 'WEBHOOK_URL_REFUSED', detail: 'the webhook URL was refused: blocked_address' }];
        return new Promise((r) => { release = () => r({ host: 'hooks.example.net', secret: SECRET }); });
      },
    });
    const { w, qc } = await open(true);
    await w.find('[data-add-webhook]').trigger('click');
    await flushPromises();
    expect(dialog()!.querySelector('h2')!.textContent).toBe('Add webhook');
    expect(dialog()!.querySelector('#bu-url-h')!.textContent).toBe('https only. The Console shows the host only after saving; a new signing secret is shown once.');
    await typeInto('#bu-url', 'https://10.0.4.12/hook');
    await submit('[data-url-form]');
    expect(dialog()!.querySelector('#bu-url-m')!.textContent).toBe('Use an https URL on a public address. Private, loopback and link-local addresses are refused (WEBHOOK_URL_REFUSED). Reason: blocked_address');
    expect(dialog()!.querySelector('#bu-url')!.getAttribute('aria-invalid')).toBe('true');
    await typeInto('#bu-url', `https://hooks.example.net/${PATH_TOKEN}`);
    await submit('[data-url-form]');
    const saveBtn = dialog()!.querySelector<HTMLButtonElement>('[data-save-url]')!;
    expect(saveBtn.textContent).toBe('Saving…');
    expect(saveBtn.disabled).toBe(true);
    expect(saveBtn.getAttribute('aria-busy')).toBe('true');
    release!();
    await flushPromises();
    expect(calls.filter((c) => c.method === 'PUT').map((c) => c.body)).toEqual([{ url: 'https://10.0.4.12/hook' }, { url: `https://hooks.example.net/${PATH_TOKEN}` }]);
    const d = dialog()!;
    expect(d.querySelector('h2')!.textContent).toBe('Webhook saved');
    expect(d.textContent).toContain("Copy the signing secret now. You won't see it again.");
    expect(d.querySelector('[data-secret]')!.textContent).toBe(SECRET);
    expect(d.querySelector('[data-copy]')!.getAttribute('aria-label')).toBe('Copy secret');
    await clickIn('[data-copied]');
    await flushPromises();
    expect(document.body.innerHTML).not.toContain(SECRET);
    expect(document.body.innerHTML).not.toContain(PATH_TOKEN);
    expect((w.vm as unknown as { secret: string | null }).secret).toBeNull();
    // nor in the mutation's kept result (TanStack keeps `data` on the mutation and in the MutationCache after success)
    expect(JSON.stringify(qc.getMutationCache().getAll().map((m) => m.state))).not.toContain('whsec_');
    expect(JSON.stringify({ ...localStorage })).not.toContain('whsec_');
    expect(location.href).not.toContain('whsec_');
    expect(w.find('[data-receiver]').text()).toBe('https://hooks.example.net/…');
    w.unmount();
  });

  it('Rotate: the confirm text, then a new secret once; 409 WEBHOOK_KEY_UNKNOWN asks to save the URL again', async () => {
    let n = 0;
    stubFetch({
      [`GET ${P}/webhook`]: answer(hook()), [`GET ${P}/webhook/deliveries`]: { deliveries: [], next: null },
      [`POST ${P}/webhook/secret`]: () => (++n === 1 ? [409, { status: 409, code: 'WEBHOOK_KEY_UNKNOWN', detail: 'the webhook was sealed under a key this Console does not have; save the URL again' }] : { secret: SECRET }),
    });
    const { w, qc } = await open(true);
    await w.find('[data-rotate]').trigger('click');
    await flushPromises();
    expect(dialog()!.querySelector('h2')!.textContent).toBe('Rotate signing secret?');
    expect(dialog()!.textContent).toContain('A new secret replaces the current one at once. Receivers using the old secret will fail until updated.');
    await clickIn('[role="dialog"] [data-confirm]');
    expect(dialog()!.querySelector('[data-form-alert]')!.textContent).toContain('This webhook was saved under a secret key this Console no longer has.Use Change URL and save the URL again; a new signing secret is shown once.');
    expect(dialog()!.querySelector('[data-form-alert]')!.getAttribute('data-code')).toBe('409 WEBHOOK_KEY_UNKNOWN');
    await clickIn('[role="dialog"] [data-confirm]');
    expect(dialog()!.querySelector('h2')!.textContent).toBe('New signing secret');
    expect(dialog()!.querySelector('[data-secret]')!.textContent).toBe(SECRET);
    await clickIn('[data-copied]');
    expect(document.body.innerHTML).not.toContain(SECRET);
    expect((w.vm as unknown as { secret: string | null }).secret).toBeNull();
    expect(JSON.stringify(qc.getMutationCache().getAll().map((m) => m.state))).not.toContain('whsec_');
    w.unmount();
  });

  it('Remove: the confirm text, DELETE, then the block reads again', async () => {
    let removed = false;
    const calls = stubFetch({
      [`GET ${P}/webhook`]: () => answer(removed ? null : hook()), [`GET ${P}/webhook/deliveries`]: { deliveries: [], next: null },
      [`DELETE ${P}/webhook`]: () => { removed = true; return [204, null]; },
    });
    const { w } = await open(true);
    await w.find('[data-remove]').trigger('click');
    await flushPromises();
    expect(dialog()!.querySelector('h2')!.textContent).toBe('Remove webhook?');
    expect(dialog()!.textContent).toContain('No alerts are sent until a webhook is added again. The delivery log is kept for 30 days.');
    await clickIn('[role="dialog"] [data-confirm]');
    expect(calls.some((c) => c.method === 'DELETE')).toBe(true);
    expect(w.find('[data-webhook]').attributes('data-state')).toBe('none');
    w.unmount();
  });

  it('Send test webhook: 202 toast and the log re-read; 429 and 409 in plain English', async () => {
    let n = 0;
    let logReads = 0;
    stubFetch({
      [`GET ${P}/webhook`]: answer(hook()), [`GET ${P}/webhook/deliveries`]: () => { logReads++; return { deliveries: [], next: null }; },
      [`POST ${P}/webhook/test`]: () => [[202, { deliveryId: 'd1', host: 'hooks.example.net' }], [429, { status: 429, code: 'RATE_LIMITED' }], [409, { status: 409, code: 'WEBHOOK_DISABLED' }]][n++],
    });
    const { w } = await open(true);
    for (let i = 0; i < 3; i++) { await w.find('[data-send-test]').trigger('click'); await flushPromises(); }
    expect(vi.mocked(toast).mock.calls.map((c) => c[0])).toEqual([
      'Test webhook queued (budget.test); see Deliveries',
      'One test per 10 seconds per project. Try again in 10 s.',
      'The webhook is disabled, so no test was sent. Use Change URL (the same URL is fine) to turn deliveries back on.',
    ]);
    expect(logReads).toBe(2);
    w.unmount();
  });
});

describe('DeliveryLog (§18.7)', () => {
  const mountLog = () => mountApp(DeliveryLog, { props: { pid: 'support-bot' } });
  it('empty: "No deliveries yet."', async () => {
    stubFetch({ [`GET ${P}/webhook/deliveries`]: { deliveries: [], next: null } });
    const { w } = await mountLog();
    expect(w.find('[data-no-deliveries]').text()).toBe('No deliveries yet.');
    w.unmount();
  });

  it('rows: time, threshold or Test, attempt n/3, status (+ next attempt), HTTP, error class, message id; never host or path', async () => {
    stubFetch({ [`GET ${P}/webhook/deliveries`]: { deliveries: ROWS, next: null } });
    const { w } = await mountLog();
    expect(w.findAll('th').map((t) => t.text())).toEqual(['Time', 'Threshold', 'Attempt', 'Status', 'HTTP', 'Error', 'Message id']);
    const r = w.findAll('[data-table="deliveries"] tbody tr').map((t) => t.findAll('td').map((c) => c.text()));
    expect(r[0]).toEqual(['38 min ago', 'Hard', '2/3', 'Retrying next in 4 min', '502', 'http_5xx', 'msg_0193e7f0…']);
    expect(r[1]).toEqual(['1 d ago', 'Soft', '1/3', 'Delivered', '204', '—', 'msg_0193e1a2…']);
    expect(r[2]).toEqual(['9 d ago', 'Test', '3/3', 'Failed', '503', 'http_5xx', 'msg_0193dc40…']);
    expect(r[3]).toEqual(['40 min ago', 'Hard', '1/3', 'Refused (410)', '410', 'gone', 'msg_0193e7f0…']);
    expect(w.html()).not.toContain('hooks.example.net');
    expect(w.find('[data-load-more]').exists()).toBe(false);
    w.unmount();
  });

  it('Load more by cursor appends the next page and goes when there is none', async () => {
    const calls = stubFetch({ [`GET ${P}/webhook/deliveries`]: (u: URL) => (u.searchParams.get('before') ? { deliveries: [ROWS[2]], next: null } : { deliveries: ROWS.slice(0, 2), next: '123_abc' }) });
    const { w } = await mountLog();
    expect(w.findAll('tbody tr')).toHaveLength(2);
    await w.find('[data-load-more]').trigger('click');
    await flushPromises();
    expect(calls.at(-1)!.url.searchParams.get('before')).toBe('123_abc');
    expect(w.findAll('tbody tr')).toHaveLength(3);
    expect(w.find('[data-load-more]').exists()).toBe(false);
    w.unmount();
  });
});

describe('webhook helpers', () => {
  it('reason class from detail only; Test/Soft/Hard; message id; test answers', () => {
    expect(refusedReason(new ApiProblem({ status: 400, code: 'WEBHOOK_URL_REFUSED', detail: 'the webhook URL was refused: not_https' }))).toBe('not_https');
    expect(refusedReason(new ApiProblem({ status: 400, code: 'WEBHOOK_URL_REFUSED', detail: 'the webhook URL was refused: http://10.0.0.1/x' }))).toBe('unknown');
    expect(refusedReason(new ApiProblem({ status: 409, code: 'SECRET_KEY_MISSING' }))).toBeNull();
    expect(deliveryThreshold({ type: 'budget.test', threshold: null })).toBe('Test');
    expect(deliveryThreshold({ type: 'budget.hard', threshold: 'hard' })).toBe('Hard');
    expect(deliveryThreshold({ type: 'approval.requested', threshold: null })).toBe('Approval');
    expect(messageId('0193e7f0-2d11')).toBe('msg_0193e7f0…');
    expect(testProblemText(new ApiProblem({ status: 429, code: 'RATE_LIMITED', retryAfter: 7 }))).toBe('One test per 10 seconds per project. Try again in 7 s.');
    expect(testProblemText(new ApiProblem({ status: 409, code: 'SECRET_KEY_MISSING' }))).toBe('Webhooks are off on this Console: set STEWARD_CONSOLE_SECRET_KEY and restart.');
  });
});

describe('webhook events (6.3, §11.1 row 12, Done-when 11)', () => {
  const box = (k: string): HTMLInputElement => document.querySelector<HTMLInputElement>(`[data-event=${k}]`)!;
  const tick = async (k: string, on: boolean): Promise<void> => { const b = box(k); b.checked = on; b.dispatchEvent(new Event('change')); await flushPromises(); };

  it('an existing webhook loads with "Approval requests" off; ticking it saves { events } only, no secret dialog; saving then saved', async () => {
    let release: (v: unknown) => void = () => {};
    const calls = stubFetch({ [`GET ${P}/webhook`]: answer(hook()), [`GET ${P}/webhook/deliveries`]: { deliveries: [], next: null }, [`PUT ${P}/webhook`]: () => new Promise((r) => { release = r; }) });
    const { w } = await open(true);
    expect(w.find('[data-webhook-events] legend').text()).toBe('Events');
    expect(box('budget').checked).toBe(true);
    expect(box('approval').checked).toBe(false);
    expect(w.findAll('[data-webhook-events] label').map((l) => l.text())).toEqual([
      'Budget alertsSoft and hard limit crossings (budget.alert)',
      'Approval requestsA tool call starts waiting (approval.requested). Tool, run and expiry only, never arguments',
    ]);
    expect(w.find('.ap-ev-help').text()).toBe('Receivers must ignore event types they do not know. Send test always sends.');
    await tick('approval', true);
    await w.find('[data-save-events]').trigger('click');
    await flushPromises();
    expect(w.find('[data-save-events]').text()).toBe('Saving…');
    expect(w.find('[data-save-events]').attributes('aria-busy')).toBe('true');
    expect(box('budget').disabled).toBe(true);
    release({ host: 'hooks.example.net', events: ['budget', 'approval'] });
    await flushPromises();
    const puts = calls.filter((c) => c.method === 'PUT');
    expect(puts.map((c) => c.body)).toEqual([{ events: ['budget', 'approval'] }]);
    expect(w.find('[data-events-saved]').text()).toBe('Saved');
    expect(dialog()).toBeNull(); // no secret: an events-only save never rotates it
    w.unmount();
  });

  it('both unticked: Save disabled with "Pick at least one event, or remove the webhook."; nothing is sent', async () => {
    const calls = stubFetch({ [`GET ${P}/webhook`]: answer(hook({ events: ['budget', 'approval'] })), [`GET ${P}/webhook/deliveries`]: { deliveries: [], next: null } });
    const { w } = await open(true);
    expect(box('approval').checked).toBe(true);
    await tick('budget', false);
    await tick('approval', false);
    expect(w.find('[data-events-none]').text()).toBe('Pick at least one event, or remove the webhook.');
    expect(w.find('[data-save-events]').attributes('disabled')).toBeDefined();
    await w.find('[data-save-events]').trigger('click');
    expect(calls.filter((c) => c.method === 'PUT')).toHaveLength(0);
    w.unmount();
  });

  it('no webhook: both disabled with "Add a webhook first."; member: read-only, no Save', async () => {
    stubFetch({ [`GET ${P}/webhook`]: answer(null) });
    const a = await open(true);
    expect(box('budget').disabled && box('approval').disabled).toBe(true);
    expect(a.w.find('#ap-ev-off').text()).toBe('Add a webhook first.');
    expect(a.w.find('[data-save-events]').exists()).toBe(false);
    a.w.unmount();
    vi.unstubAllGlobals();
    stubFetch({ [`GET ${P}/webhook`]: answer(hook({ events: ['approval'] })), [`GET ${P}/webhook/deliveries`]: { deliveries: [], next: null } });
    const m = await open(false);
    expect(box('budget').checked).toBe(false);
    expect(box('approval').checked).toBe(true);
    expect(box('approval').disabled).toBe(true);
    expect(m.w.find('[data-save-events]').exists()).toBe(false);
    m.w.unmount();
  });

  it('the delivery log labels an approval.requested row "Approval"', async () => {
    stubFetch({ [`GET ${P}/webhook/deliveries`]: { deliveries: [row({ id: '0193e8aa-0000-7000-8000-000000000001', type: 'approval.requested', threshold: null, period: null })], next: null } });
    const { w } = await mountApp(DeliveryLog, { props: { pid: 'support-bot' } });
    expect(w.findAll('[data-table=deliveries] tbody td')[1]!.text()).toBe('Approval');
    w.unmount();
  });
});
