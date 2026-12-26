/** G3 for stage 5.3 chunk C (contract §18.8–18.10): the project budget banner (soft + dismiss per browser and period,
 *  hard never dismissible), the System "Budgets and webhooks" words and banners, key health "Last budget check". */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import type { BudgetResponse, RunRow, SystemResponse } from '@/api/types';
import { bannerKind, dismissKey, isBudgetStop, periodKey } from '@/budget';
import { bannerTexts, budgetRows } from '@/system';
import KeyHealthTable from './KeyHealthTable.vue';
import type { IngestKeyRow } from '@/keyHealth';
import ProjectBudgetBanner from './ProjectBudgetBanner.vue';
import RunPeek from './RunPeek.vue';
import { mountApp, stubFetch } from './testMount';

const NOW = Date.now();
const iso = (ms: number): string => new Date(ms).toISOString();
const alert = (threshold: 'soft' | 'hard') => ({ threshold, limitUsd: threshold === 'soft' ? 40 : 60, spentUsd: threshold === 'soft' ? 40.01 : 60.02, crossedAt: iso(NOW - 3_600_000), delivery: null });
const data = (o: Partial<BudgetResponse['budget']> = {}, alerts: BudgetResponse['alerts'] = []): BudgetResponse => ({
  budget: { state: 'soft', spentUsd: 41.281734, softUsd: 40, hardUsd: 60, periodStart: '2026-12-01T00:00:00.000Z', periodEnd: '2027-01-01T00:00:00.000Z', ...o },
  calls: 10, unpricedCalls: 0, alerts,
});
afterEach(() => { localStorage.clear(); document.body.innerHTML = ''; });

describe('bannerKind (§8b, owner ruling on D23: the current state decides, alerts only supply text)', () => {
  it('none for ok/none; soft for state soft; hard for state hard', () => {
    expect(bannerKind(null, null)).toBeNull();
    expect(bannerKind(data({ state: 'ok', spentUsd: 10 }), null)).toBeNull();
    expect(bannerKind(data({ state: 'none', softUsd: null, hardUsd: null }), null)).toBeNull();
    expect(bannerKind(data({}, [alert('soft')]), null)).toBe('soft');
    expect(bannerKind(data({ state: 'hard', spentUsd: 60.02 }, [alert('soft'), alert('hard')]), null)).toBe('hard');
  });
  it('hard limit raised above spend: the state is soft, so the soft banner shows (and can be dismissed); stale hard never stays', () => {
    const raised = data({ state: 'soft', spentUsd: 60.02, hardUsd: 100 }, [alert('soft'), alert('hard')]);
    expect(bannerKind(raised, null)).toBe('soft');
    expect(bannerKind(raised, '2026-12')).toBeNull();
  });
  it('a limit lowered below spend before any alert row: the state is hard, so calls-stopped shows at once', () => {
    expect(bannerKind(data({ state: 'hard', spentUsd: 41.28, hardUsd: 30, softUsd: 20 }, []), null)).toBe('hard');
    expect(bannerKind(data({ state: 'soft', spentUsd: 41.28, softUsd: 30 }, []), null)).toBe('soft');
  });
  it('a dismissal hides soft for its own period only, and never hides hard', () => {
    expect(periodKey('2026-12-01T00:00:00.000Z')).toBe('2026-12');
    expect(bannerKind(data({}, [alert('soft')]), '2026-12')).toBeNull();
    expect(bannerKind(data({}, [alert('soft')]), '2026-11')).toBe('soft');
    expect(bannerKind(data({ periodStart: '2027-01-01T00:00:00.000Z' }, [alert('soft')]), '2026-12')).toBe('soft');
    expect(bannerKind(data({ state: 'hard', spentUsd: 60.02 }, [alert('soft'), alert('hard')]), '2026-12')).toBe('hard');
  });
  it('a run stopped by the budget is its error code', () => {
    expect(isBudgetStop({ errorCode: 'BUDGET_EXCEEDED' })).toBe(true);
    expect(isBudgetStop({ errorCode: 'TOOL_THREW' })).toBe(false);
  });
});

describe('ProjectBudgetBanner (§18.8)', () => {
  const open = (props: { data: BudgetResponse; isAdmin?: boolean; onBudgets?: boolean }) =>
    mountApp(ProjectBudgetBanner, { props: { pid: 'support-bot', isAdmin: true, onBudgets: false, ...props } });

  it('soft: warning status with the amounts, Open Budgets (not on Budgets), Dismiss stores the period per browser', async () => {
    const { w } = await open({ data: data({}, [alert('soft')]) });
    const b = w.find('[data-budget-banner="soft"]');
    expect(b.attributes('role')).toBe('status');
    expect(b.find('strong').text()).toBe('Spend this month passed the soft limit ($41.28 of $40.00).');
    expect(b.find('a').text()).toBe('Open Budgets');
    expect(b.find('a').attributes('href')).toBe('/p/support-bot/budgets');
    await w.find('[data-dismiss]').trigger('click');
    await flushPromises();
    expect(localStorage.getItem(dismissKey('support-bot'))).toBe('2026-12');
    expect(w.find('[data-budget-banner]').exists()).toBe(false);
    w.unmount();
    const onB = await open({ data: data({}, [alert('soft')]), onBudgets: true });
    expect(onB.w.find('[data-budget-banner]').exists()).toBe(false); // still dismissed for 2026-12
    localStorage.setItem(dismissKey('support-bot'), '2026-11');
    onB.w.unmount();
    const again = await open({ data: data({}, [alert('soft')]), onBudgets: true });
    expect(again.w.find('[data-budget-banner="soft"]').exists()).toBe(true); // a November dismissal does not hide December
    expect(again.w.find('[data-budget-banner="soft"] a').exists()).toBe(false);
    again.w.unmount();
  });

  it('hard: danger alert, no dismiss; "Change limits" for admins only; a dismissed soft does not hide it', async () => {
    localStorage.setItem(dismissKey('support-bot'), '2026-12');
    const d = data({ state: 'hard', spentUsd: 60.02 }, [alert('soft'), alert('hard')]);
    let { w } = await open({ data: d });
    const b = w.find('[data-budget-banner="hard"]');
    expect(b.attributes('role')).toBe('alert');
    expect(b.text()).toBe('Model calls are stopped: spend passed the hard limit.Apps using the budget guard refuse new model calls until the limit is raised or the month ends (UTC).Change limits');
    expect(w.find('[data-dismiss]').exists()).toBe(false);
    w.unmount();
    ({ w } = await open({ data: d, isAdmin: false }));
    expect(w.find('[data-budget-banner="hard"] a').exists()).toBe(false);
    w.unmount();
  });
});

describe('run stopped by the budget (§18.9)', () => {
  const run = (o: Partial<RunRow> = {}): RunRow => ({
    runId: '890ed4a1b2c3d4e5', traceId: 'aa1c05'.padEnd(32, '0'), parentSpanId: null, name: 'agent.run', parentRunId: null, status: 'error', errorCode: 'BUDGET_EXCEEDED', agentId: 'refund-agent',
    agentVersion: null, sessionId: null, startedAt: iso(NOW - 60_000), endedAt: iso(NOW - 50_000), receivedAt: iso(NOW), durationMs: 10_000,
    hops: 1, source: 'steward', serviceName: null, serveKey: null, unpricedModel: null, modelCalls: 1, toolCalls: 0, tokens: 10, costUsd: 0.01, unpricedCalls: 0, current: null, ...o,
  });
  afterEach(() => { vi.unstubAllGlobals(); });
  it('the run peek shows the danger callout for BUDGET_EXCEEDED only', async () => {
    for (const [code, shown] of [['BUDGET_EXCEEDED', true], ['TOOL_THREW', false]] as const) {
      const r = run({ errorCode: code });
      stubFetch({ 'GET /api/projects/support-bot/runs/890ed4a1b2c3d4e5/trace': { run: r, spans: [], truncated: false } });
      const { w } = await mountApp(RunPeek, { props: { run: r, projectId: 'support-bot' } });
      const c = document.querySelector('[data-callout="budget"]');
      expect(!!c).toBe(shown);
      if (shown) expect(c!.textContent).toBe("Stopped by the project's hard budgetBUDGET_EXCEEDED · steward.budget denied the next model call");
      w.unmount();
      document.body.innerHTML = '';
      vi.unstubAllGlobals();
    }
  });
});

const hooks = (o: Partial<SystemResponse['webhooks']> = {}): SystemResponse['webhooks'] => ({
  secretKey: 'set', sender: 'running', inFlight: 2, cap: 16, pending: 1, pendingUnknownKey: 0, unknownKeyWebhooks: 0, deliveries24h: { delivered: 7, failed: 0, failedProjects: [] }, ...o,
});
const Q = { p99Ms: 4, samples: 20, errors: 0 };

describe('System "Budgets and webhooks" (§18.10)', () => {
  it('secret key set / not set / unknown key id; sender running / off / no key; budget query', () => {
    expect(budgetRows(hooks(), Q)).toEqual({
      secretKey: { text: 'set', warn: false, rotate: false },
      sender: { text: 'running on this instance · 2 of 16 in flight', warn: false },
      budgetQuery: 'p99 4 ms (last 5 min) · 0 errors',
    });
    expect(budgetRows(hooks({ secretKey: 'missing', sender: 'no_key' }), Q).secretKey).toEqual({ text: 'not set — webhooks off', warn: true, rotate: false });
    expect(budgetRows(hooks({ secretKey: 'missing', sender: 'no_key' }), Q).sender).toEqual({ text: 'off — the secret key is not set', warn: true });
    expect(budgetRows(hooks({ unknownKeyWebhooks: 1 }), Q).secretKey).toEqual({ text: 'set, 1 webhook under an unknown key id', warn: true, rotate: true });
    expect(budgetRows(hooks({ sender: 'off' }), Q).sender).toEqual({ text: 'jobs off on this instance — no webhooks are sent from here', warn: true });
    expect(budgetRows(hooks(), { p99Ms: null, samples: 0, errors: 2 }).budgetQuery).toBe('no budget queries in the last 5 min · 2 errors');
  });

  it('banners: a failing webhook and one disabled by 410, one per project, linking to its Budgets page', () => {
    const t = bannerTexts([
      { level: 'danger', code: 'WEBHOOK_FAILING', detail: { projects: ['code-review'] } },
      { level: 'danger', code: 'WEBHOOK_DISABLED', detail: { projects: ['support-bot'] } },
    ], NOW);
    expect(t.map((b) => [b.title, b.body, b.link?.to])).toEqual([
      ["A webhook is failing: code-review's last 3 deliveries failed.", "Alerts are still recorded on the project's budget.", '/p/code-review/budgets'],
      ["A webhook was disabled: support-bot's receiver answered 410 Gone.", 'Open its webhook and use Change URL (the same URL is fine) to turn deliveries back on.', '/p/support-bot/budgets'],
    ]);
  });

  it('key health: "Last budget check" is the last column, relative, or "never"', () => {
    const k = (o: Partial<IngestKeyRow>): IngestKeyRow => ({ scope: 'ingest', projectId: 'support-bot', keyId: 'a1b2c3d4e5f60718', label: 'production', lastUsedAt: null, dropped: 0, rejected: 0, contentRefused24h: {}, skewMs: null, skewSeenAt: null, skewFlagged: false, sdkVersion: null, lastBudgetCheckAt: null, ...o });
    const w = mount(KeyHealthTable, { props: { keys: [k({ lastBudgetCheckAt: iso(NOW - 40_000) }), k({ keyId: 'b', label: 'staging' })] } });
    expect(w.findAll('th').at(-1)!.text()).toBe('Last budget check');
    expect(w.findAll('[data-budget-check]').map((c) => c.text())).toEqual(['40 s ago', 'never']);
  });
  it('key health (F18, 7.3): the three long headers break onto two lines (the table fits at 1280 on Linux); words unchanged', () => {
    const w = mount(KeyHealthTable, { props: { keys: [] } });
    const ths = w.findAll('th');
    expect(ths.map((t) => t.text().replace(/\s+/g, ' '))).toEqual(['Project', 'Key', 'Last used', 'Dropped by app', 'Rejected', 'Clock skew', 'SDK', 'Content refused (24 h)', 'Last budget check']);
    expect(ths.filter((t) => t.find('br').exists()).map((t) => t.text().replace(/\s+/g, ' '))).toEqual(['Dropped by app', 'Content refused (24 h)', 'Last budget check']);
  });
});
