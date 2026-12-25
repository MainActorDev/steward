/** Stage 9.4, S8 and S9 (screen contract §21.9, §21.10; sketch reach.js:318-335): an OTLP error group's meaning, and
 *  the two-meter budget card in its three drawn states plus a missing limit, and the released card when there is no
 *  OpenTelemetry spend. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BudgetResponse, ErrorGroup, Me } from '@/api/types';
import { budgetSplit } from '@/otlp';
import ErrorsPage from '@/pages/ErrorsPage.vue';
import ProjectBudget from '@/pages/ProjectBudget.vue';
import BudgetSplitCard from './BudgetSplitCard.vue';
import { mount } from '@vue/test-utils';
import { mountApp, stubFetch } from './testMount';

vi.mock('@/live/useLive', async (orig) => ({ ...(await orig<typeof import('@/live/useLive')>()), startAppLive: vi.fn(), stopAppLive: vi.fn(), reconnectLive: vi.fn() }));
const P = '/api/projects/support-bot';
const ME: Me = { logins: true, actor: { kind: 'user', label: 'Ana Lima <ana@example.org>', role: 'admin' }, user: null };
const NOW = Date.now();
const iso = (ms: number) => new Date(NOW - ms).toISOString();
const group = (o: Partial<ErrorGroup>): ErrorGroup => ({ kind: 'span', name: 'GET kb-search.internal/query', errorCode: 'TimeoutError', count: 7, runs: 6, firstSeen: iso(19 * 3_600_000), lastSeen: iso(420_000),
  sampleRunId: '4bf92f3577b34da6', sampleSpanId: 'c1d2e3f4a5b60718', derived: false, source: 'otlp', ...o });

describe('S8 errors: OTLP groups', () => {
  afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = ''; });
  it('meaning "error.type sent by an OpenTelemetry app", mono code, the sample opens the trace at the span; Steward groups keep theirs', async () => {
    stubFetch({ [`GET ${P}/errors`]: () => ({ from: iso(86_400_000), to: iso(0), groups: [group({}), group({ kind: 'tool', name: 'search_orders', errorCode: 'TOOL_TIMEOUT', source: 'steward', sampleRunId: 'aa', sampleSpanId: 'bb' })], truncated: false, evalRuns: { count: 0, capped: false, included: false } }) });
    const { w } = await mountApp(ErrorsPage, { props: { me: ME }, path: '/p/support-bot/errors', pattern: '/p/:projectId/errors' });
    const rows = w.findAll('tbody tr');
    const o = rows[0]!;
    expect(o.find('.c-err .code').text()).toBe('TimeoutError');
    expect(o.find('.c-err .trunc').text()).toBe('error.type sent by an OpenTelemetry app');
    expect(o.find('.c-err .trunc').attributes('title')).toBe('error.type sent by an OpenTelemetry app');
    expect(o.find('.c-where .trunc').text()).toBe('GET kb-search.internal/query');
    expect(o.find('a').attributes('href')).toBe('/p/support-bot/runs/4bf92f3577b34da6?span=c1d2e3f4a5b60718');
    expect(rows[1]!.find('.c-err .trunc').text()).not.toBe('error.type sent by an OpenTelemetry app');
  });
});

const budget = (o: Partial<BudgetResponse['budget']>): BudgetResponse['budget'] => ({ state: 'soft', spentUsd: 41.28, softUsd: 40, hardUsd: 60, periodStart: '2026-12-01T00:00:00.000Z', periodEnd: '2027-01-01T00:00:00.000Z', allSpentUsd: 68.68, ...o });

describe('S9 budget card', () => {
  const card = (b: BudgetResponse['budget']) => mount(BudgetSplitCard, { props: { split: budgetSplit(b)! } });
  const rowText = (w: ReturnType<typeof card>, k: string) => w.findAll(`[data-meter-row=${k}] .rc-mrow-h > span`).map((x) => x.text()).join(' ');
  it('mixed spend: all spend with the soft pill, two meters on one scale, the OpenTelemetry note', () => {
    const w = card(budget({}));
    expect(w.find('[data-spent]').text()).toBe('$68.68');
    expect(w.find('.pill, [data-pill]').text()).toContain('Over the soft limit');
    expect(rowText(w, 'all')).toBe('All spend $68.68 of soft limit $40.00');
    expect(rowText(w, 'stop')).toBe('Stoppable spend (Steward apps) $41.28 of hard limit $60.00');
    const meters = w.findAll('[role=meter]');
    expect(meters.map((m) => m.attributes('aria-valuetext'))).toEqual(['$68.68 of the soft limit $40.00', '$41.28 of the hard limit $60.00']);
    // scale max(68.68, 60) × 1.12 = 76.92: fills 89.29 % / 53.67 %, markers 52 % / 78 %
    expect(w.findAll('[data-fill]').map((f) => f.attributes('style'))).toEqual(['width: 89.29%;', 'width: 53.67%;']);
    expect(w.findAll('[data-mark]').map((f) => [f.classes('rc-mk-hard'), f.attributes('style')])).toEqual([[false, 'left: 52%;'], [true, 'left: 78%;']]);
    expect(w.find('[data-note]').text()).toBe('OpenTelemetry apps spent $27.40: counted for alerts, but the Console cannot stop them.');
  });
  it('Steward hit the hard limit: the danger pill', () => {
    const w = card(budget({ state: 'hard', spentUsd: 60.12, allSpentUsd: 87.52 }));
    expect(w.find('[data-budget-split]').text()).toContain('Over the hard limit');
    expect(rowText(w, 'stop')).toBe('Stoppable spend (Steward apps) $60.12 of hard limit $60.00');
  });
  it('owner ruling (D22): over the hard limit the note starts with the released stop sentence, then the OpenTelemetry one', () => {
    const w = card(budget({ state: 'hard', spentUsd: 60.12, allSpentUsd: 87.52 }));
    expect(w.find('[data-note]').text()).toBe('Model calls are stopped for apps using the budget guard, until the limit is raised or the month ends (UTC). OpenTelemetry apps spent $27.40: counted for alerts, but the Console cannot stop them.');
    expect(w.findAll('[data-stop-sentence]')).toHaveLength(1);
  });
  it('no stop sentence in the other states (soft, under both limits, OpenTelemetry only)', () => {
    for (const b of [budget({ state: 'soft', spentUsd: 41.28, allSpentUsd: 68.68 }), budget({ state: 'ok', spentUsd: 10, allSpentUsd: 20 }), budget({ state: 'soft', spentUsd: 0, allSpentUsd: 52.1 })]) {
      const w = card(b);
      expect(w.find('[data-stop-sentence]').exists()).toBe(false);
      expect(w.find('[data-note]').text()).not.toContain('Model calls are stopped');
    }
  });
  it('OpenTelemetry only: "no Steward app" with no meter, the "Hard limit: no effect" note', () => {
    const w = card(budget({ spentUsd: 0, allSpentUsd: 52.1 }));
    expect(w.findAll('[role=meter]')).toHaveLength(1);
    expect(rowText(w, 'none')).toBe('Stoppable spend (Steward apps) no Steward app');
    expect(w.find('[data-note]').text()).toBe('Hard limit: no effect — no Steward app in this project to stop. OpenTelemetry apps spent $52.10: counted for alerts.');
  });
  it('a missing limit drops its marker and its "of … limit"; under both limits no pill', () => {
    const w = card(budget({ state: 'ok', softUsd: null, spentUsd: 5, allSpentUsd: 9 }));
    expect(rowText(w, 'all')).toBe('All spend $9.00');
    expect(rowText(w, 'stop')).toBe('Stoppable spend (Steward apps) $5.00 of hard limit $60.00');
    expect(w.findAll('[data-mark]')).toHaveLength(1);
    expect(w.findAll('[role=meter]')[0]!.attributes('aria-valuetext')).toBe('$9.00');
    expect(w.find('.pill, [data-pill]').exists()).toBe(false);
  });
  it('no OpenTelemetry spend (allSpentUsd absent or equal) → the released card', async () => {
    expect(budgetSplit(budget({ allSpentUsd: undefined }))).toBeNull();
    expect(budgetSplit(budget({ allSpentUsd: 41.28 }))).toBeNull();
    stubFetch({ [`GET ${P}/budget`]: () => ({ budget: budget({ allSpentUsd: 41.28 }), calls: 10, unpricedCalls: 0, alerts: [] }) });
    const { w } = await mountApp(ProjectBudget, { props: { me: ME }, path: '/p/support-bot/budgets', pattern: '/p/:projectId/budgets' });
    expect(w.find('[data-budget-meter]').exists()).toBe(true);
    expect(w.find('[data-budget-split]').exists()).toBe(false);
    vi.unstubAllGlobals();
  });
});
