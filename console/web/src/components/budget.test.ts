/** G3 for stage 5.3 chunk A (contract §18.2–18.4, §11.1 rows 2–5): BudgetBar in each meter state and the Budgets page
 *  (alerts, limits form, member view, loading, error) mounted against a stubbed API. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import type { BudgetResponse, DeliveryStatus, Me } from '@/api/types';
import ProjectBudget from '@/pages/ProjectBudget.vue';
import BudgetBar from './BudgetBar.vue';
import { mountApp, stubFetch } from './testMount';

const NOW = Date.now();
const iso = (ms: number): string => new Date(ms).toISOString();
const PERIOD = { periodStart: '2026-12-01T00:00:00.000Z', periodEnd: '2027-01-01T00:00:00.000Z' };
const data = (o: Partial<BudgetResponse['budget']> = {}, rest: Partial<Omit<BudgetResponse, 'budget'>> = {}): BudgetResponse => ({
  budget: { state: 'soft', spentUsd: 41.281734, softUsd: 40, hardUsd: 60, ...PERIOD, ...o },
  calls: 1204, unpricedCalls: 18, alerts: [], ...rest,
});
const bar = (d: BudgetResponse, now?: number) => mount(BudgetBar, { props: { data: d, timeZone: 'Asia/Jakarta', ...(now !== undefined ? { now } : {}) } });
const ADMIN: Me = { logins: true, actor: { kind: 'user', label: 'ana@example.com', role: 'admin' }, user: null };
const MEMBER: Me = { logins: true, actor: { kind: 'user', label: 'mo@example.com', role: 'member' }, user: null };
const SOFT_ALERT = { threshold: 'soft' as const, limitUsd: 40, spentUsd: 40.012907, crossedAt: iso(NOW - 26 * 3_600_000), delivery: null };
const HARD_ALERT = { threshold: 'hard' as const, limitUsd: 60, spentUsd: 60.018204, crossedAt: iso(NOW - 38 * 60_000), delivery: null };
const dlv = (status: DeliveryStatus) => ({ status, attempt: 1, httpStatus: status === 'refused' ? 410 : 204, errorClass: status === 'refused' ? 'gone' : null });

describe('BudgetBar (budgets.js:65-89)', () => {
  it('over soft: spend, warning pill, bar with both markers, legend, limits, period line, unpriced share', () => {
    const w = bar(data());
    expect(w.find('[data-spent]').text()).toBe('$41.28');
    expect(w.find('[data-spent] span').attributes('title')).toBe('41.281734 USD');
    expect(w.find('[data-status="warn"]').text()).toBe('Over the soft limit');
    const m = w.find('[role="meter"]');
    expect(m.attributes('aria-valuetext')).toBe('$41.28 of the $60.00 hard limit');
    expect(m.attributes('aria-valuemax')).toBe('60');
    expect(w.find('[data-fill]').attributes('width')).toBe('55.04%');
    expect(w.find('[data-fill]').classes()).toContain('bu-fill-soft');
    expect(w.findAll('[data-tick]').map((t) => t.attributes('data-tick'))).toEqual(['soft', 'hard']);
    expect(w.find('[data-tick="hard"] .bu-tick').attributes('x')).toBe('80%');
    expect(w.find('[data-legend]').text()).toMatch(/Spent \$41\.28\s*Soft \$40\.00\s*Hard \$60\.00/);
    expect(w.find('.bu-lims').text()).toMatch(/Soft limit\s*\$40\.00\s*Hard limit\s*\$60\.00/);
    expect(w.find('[data-period]').text()).toBe('December 2026 (UTC) · resets 1 Jan 2027, 00:00 UTC (07:00 your time)');
    expect(w.find('[data-unpriced]').text()).toBe('18 of 1,204 calls this month have no price and are not counted.');
    expect(w.find('[data-unpriced]').attributes('role')).toBe('status');
    expect(w.find('[data-stopped]').exists()).toBe(false);
  });

  it('under soft: success pill, accent fill, no unpriced line when every call is priced', () => {
    const w = bar(data({ state: 'ok', spentUsd: 27.402119 }, { calls: 806, unpricedCalls: 0 }));
    expect(w.find('[data-status="ok"]').text()).toBe('Under the soft limit');
    expect(w.find('[data-fill]').classes()).toContain('bu-fill-ok');
    expect(w.find('[data-unpriced]').exists()).toBe(false);
  });

  it('over hard: danger pill, the bar is full beyond the hard marker, the calls-stopped line', () => {
    const w = bar(data({ state: 'hard', spentUsd: 60.018204 }));
    expect(w.find('[data-status="failed"]').text()).toBe('Over the hard limit');
    expect(w.find('[data-fill]').attributes('width')).toBe('100%');
    expect(w.find('[data-fill]').classes()).toContain('bu-fill-hard');
    expect(w.find('[data-stopped]').text()).toBe('Model calls are stopped for apps using the budget guard, until the limit is raised or the month ends (UTC).');
  });

  it('no budget: spend and a neutral pill, no bar or legend, the one-line explanation, limits "not set"', () => {
    const w = bar(data({ state: 'none', softUsd: null, hardUsd: null }));
    expect(w.find('[data-spent]').text()).toBe('$41.28');
    expect(w.find('[data-status="none"]').text()).toBe('No budget set');
    expect(w.find('[role="meter"]').exists()).toBe(false);
    expect(w.find('[data-legend]').exists()).toBe(false);
    expect(w.find('[data-no-limits]').text()).toBe('No limits are set. Spend is still counted; set a soft limit to get an alert, a hard limit to stop model calls.');
    expect(w.find('.bu-lims').text()).toMatch(/Soft limit\s*not set\s*Hard limit\s*not set/);
  });

  it('only a soft limit: the meter reads against the soft limit, one marker', () => {
    const w = bar(data({ state: 'ok', spentUsd: 10, hardUsd: null }));
    expect(w.find('[role="meter"]').attributes('aria-valuetext')).toBe('$10.00 of the $40.00 soft limit');
    expect(w.findAll('[data-tick]').map((t) => t.attributes('data-tick'))).toEqual(['soft']);
  });

  it('the month just started: spend back to $0.00 on the period line', () => {
    const d = data({ state: 'ok', spentUsd: 0, periodStart: '2027-01-01T00:00:00.000Z', periodEnd: '2027-02-01T00:00:00.000Z' }, { calls: 0, unpricedCalls: 0 });
    const w = bar(d, Date.parse('2027-01-01T02:00:00Z'));
    expect(w.find('[data-period]').text()).toBe('January 2027 (UTC) · resets 1 Feb 2027, 00:00 UTC (07:00 your time) · the month just started: spend is back to $0.00');
    expect(bar(d, Date.parse('2027-01-03T02:00:00Z')).find('[data-period]').text()).not.toContain('just started');
  });
});

describe('ProjectBudget page (B1)', () => {
  afterEach(() => { vi.unstubAllGlobals(); });
  const BUDGET = '/api/projects/support-bot/budget';
  const open = (me: Me) => mountApp(ProjectBudget, { props: { me }, path: '/p/support-bot/budgets', pattern: '/p/:projectId/budgets' });

  it('header, meter, then Alerts (none) and Limits, in the sketch order', async () => {
    stubFetch({ [`GET ${BUDGET}`]: data({ state: 'ok', spentUsd: 27.4 }, { unpricedCalls: 0 }), 'GET /api/projects/support-bot/webhook': { webhook: null, secretKey: 'set' } });
    const { w } = await open(ADMIN);
    expect(w.find('h1').text()).toBe('Budgets');
    expect(w.find('.a-sub').text()).toBe('Month-to-date spend from priced model calls · UTC month');
    expect(w.findAll('h2').map((h) => h.text())).toEqual(['Alerts this period', 'Limits', 'Webhook']);
    const order = [...w.element.querySelectorAll('[data-budget-meter], [data-alerts], [data-limits], [data-webhook]')].map((e) => e.hasAttribute('data-budget-meter') ? 'meter' : e.hasAttribute('data-alerts') ? 'alerts' : e.hasAttribute('data-limits') ? 'limits' : 'webhook');
    expect(order).toEqual(['meter', 'alerts', 'limits', 'webhook']);
    expect(w.find('[data-no-alerts]').text()).toBe('No limit crossed this month. One alert per threshold per month.');
    expect(w.find('[data-member-note]').exists()).toBe(false);
    w.unmount();
  });

  it('alerts this period: soft sent; soft + hard sent newest first with delivery pills, spend title, relative time', async () => {
    stubFetch({ [`GET ${BUDGET}`]: data({ state: 'hard', spentUsd: 60.018204 }, { alerts: [{ ...SOFT_ALERT, delivery: dlv('delivered') }, { ...HARD_ALERT, delivery: dlv('refused') }] }) });
    const { w } = await open(ADMIN);
    const rows = w.findAll('[data-table="budget-alerts"] tbody tr');
    expect(rows.map((r) => r.attributes('data-alert'))).toEqual(['hard', 'soft']);
    expect(rows[0]!.text()).toMatch(/Hard\s*\$60\.00\s*\$60\.02\s*38 min ago\s*Refused \(410\)/);
    expect(rows[1]!.text()).toMatch(/Soft\s*\$40\.00\s*\$40\.01\s*1 d ago\s*Delivered/);
    expect(rows[0]!.find('td:nth-child(3) span').attributes('title')).toBe('60.018204 USD');
    expect(w.findAll('th').map((t) => t.text())).toEqual(['Threshold', 'Limit', 'Spend at crossing', 'Crossed', 'Webhook']);
    w.unmount();
  });

  it('an alert without a webhook message reads "no webhook"', async () => {
    stubFetch({ [`GET ${BUDGET}`]: data({}, { alerts: [{ ...SOFT_ALERT, delivery: null }] }) });
    const { w } = await open(ADMIN);
    expect(w.find('[data-alert="soft"] td:last-child').text()).toBe('no webhook');
    w.unmount();
  });

  it('limits (admin): USD fields prefilled, hints, Save; soft > hard and ≤ 0 refused inline without a request', async () => {
    const calls = stubFetch({ [`GET ${BUDGET}`]: data() });
    const { w } = await open(ADMIN);
    const soft = w.find<HTMLInputElement>('#bu-soft');
    const hard = w.find<HTMLInputElement>('#bu-hard');
    expect(soft.element.value).toBe('40');
    expect(hard.element.value).toBe('60');
    expect(soft.attributes('inputmode')).toBe('decimal');
    expect(w.find('#bu-soft-h').text()).toBe('Sends one alert when month-to-date spend passes it.');
    expect(w.find('#bu-hard-h').text()).toBe('Apps using the budget guard stop model calls above it.');
    expect(w.find('[data-limits-form]').text()).toContain('Leave a field empty for no limit. Limits are greater than $0.');
    expect(w.findAll('.input-suffix span').map((s) => s.text())).toEqual(['USD', 'USD']);
    await soft.setValue('75');
    await w.find('[data-limits-form]').trigger('submit');
    expect(w.find('#bu-soft-m').text()).toBe('The soft limit must not be above the hard limit.');
    expect(soft.attributes('aria-invalid')).toBe('true');
    expect(soft.attributes('aria-describedby')).toBe('bu-soft-m');
    await soft.setValue('40');
    await hard.setValue('0');
    await w.find('[data-limits-form]').trigger('submit');
    expect(w.find('#bu-hard-m').text()).toBe('Limits are greater than $0.');
    expect(w.find('#bu-soft-m').exists()).toBe(false);
    expect(calls.filter((c) => c.method === 'PATCH')).toHaveLength(0);
    w.unmount();
  });

  it('saved: PATCH { softUsd, hardUsd } (empty clears), the budget is re-read, a "Saved" status line that goes on edit', async () => {
    let reads = 0;
    const calls = stubFetch({ [`GET ${BUDGET}`]: () => { reads++; return data(); }, [`PATCH ${BUDGET}`]: { softUsd: null, hardUsd: 80 } });
    const { w } = await open(ADMIN);
    await w.find('#bu-soft').setValue('');
    await w.find('#bu-hard').setValue('80');
    await w.find('[data-limits-form]').trigger('submit');
    await flushPromises();
    expect(calls.find((c) => c.method === 'PATCH')!.body).toEqual({ softUsd: null, hardUsd: 80 });
    expect(reads).toBe(2);
    expect(w.find('[data-saved]').text()).toBe('Saved');
    expect(w.find('[data-saved]').attributes('role')).toBe('status');
    await w.find('#bu-hard').setValue('90');
    expect(w.find('[data-saved]').exists()).toBe(false);
    w.unmount();
  });

  it('a server 400 BUDGET_INVALID shows on the field; another problem shows the form alert with its code', async () => {
    stubFetch({ [`GET ${BUDGET}`]: data(), [`PATCH ${BUDGET}`]: [400, { status: 400, code: 'BUDGET_INVALID', detail: 'the soft limit must not be above the hard limit' }] });
    let { w } = await open(ADMIN);
    await w.find('[data-limits-form]').trigger('submit');
    await flushPromises();
    expect(w.find('#bu-soft-m').text()).toBe('The soft limit must not be above the hard limit.');
    w.unmount();
    vi.unstubAllGlobals();
    stubFetch({ [`GET ${BUDGET}`]: data(), [`PATCH ${BUDGET}`]: [403, { status: 403, code: 'FORBIDDEN', detail: 'admin only' }] });
    ({ w } = await open(ADMIN));
    await w.find('[data-limits-form]').trigger('submit');
    await flushPromises();
    expect(w.find('[data-form-alert]').attributes('data-code')).toBe('403 FORBIDDEN');
    expect(w.find<HTMLInputElement>('#bu-soft').element.value).toBe('40');
    w.unmount();
  });

  it('member: the member note, read-only limits, no inputs and no Save button', async () => {
    stubFetch({ [`GET ${BUDGET}`]: data({ softUsd: null }), 'GET /api/projects/support-bot/webhook': { webhook: null, secretKey: 'set' } });
    const { w } = await open(MEMBER);
    expect(w.find('[data-member-note]').exists()).toBe(true);
    // 6.3: the webhook's event checkboxes are drawn for members too, disabled (approvals.js:253); no other input
    expect(w.findAll('input').every((i) => i.attributes('data-event') !== undefined && i.attributes('disabled') !== undefined)).toBe(true);
    expect(w.find('button').exists()).toBe(false);
    expect(w.find('[data-limits-read]').text()).toMatch(/Soft limit\s*not set\s*Hard limit\s*\$60\.00/);
    w.unmount();
  });

  it('loading: a skeleton in the meter box and nothing under it; error: the problem block with Retry', async () => {
    stubFetch({ [`GET ${BUDGET}`]: () => new Promise(() => {}) });
    let { w } = await open(ADMIN);
    expect(w.find('.bu-meter [aria-busy="true"]').exists()).toBe(true);
    expect(w.find('[data-alerts]').exists()).toBe(false);
    expect(w.find('[data-limits]').exists()).toBe(false);
    w.unmount();
    vi.unstubAllGlobals();
    stubFetch({ [`GET ${BUDGET}`]: [503, { status: 503, code: 'DB_BUSY', detail: 'the database is busy; retry shortly', requestId: 'req-9' }] });
    ({ w } = await open(ADMIN));
    expect(w.find('[data-problem]').attributes('data-code')).toBe('DB_BUSY');
    expect(w.find('[data-problem]').text()).toContain('request req-9');
    expect(w.find('[data-alerts]').exists()).toBe(false);
    expect(w.find('[data-limits]').exists()).toBe(false);
    w.unmount();
  });
});
