/** G3 for the stage 3.3 composites (plan §10.8, D3): each mounted in each of its states with @vue/test-utils. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import type { RunRow, SpanRow, SystemResponse, UsageResponse } from '@/api/types';
import { liveState } from '@/live/state';
import { flatten } from '@/trace';
import CostChart from './CostChart.vue';
import JobsTable from './JobsTable.vue';
import KeyHealthTable from './KeyHealthTable.vue';
import type { IngestKeyRow } from '@/keyHealth';
import KindIcon from './KindIcon.vue';
import LiveLine from './LiveLine.vue';
import RunRowCells from './RunRowCells.vue';
import SpanDetail from './SpanDetail.vue';
import SpanTreegrid from './SpanTreegrid.vue';
import SystemBanners from './SystemBanners.vue';
import UsageKpis from './UsageKpis.vue';
import { mountApp, stubFetch } from './testMount';

const NOW = Date.now();
const iso = (ms: number): string => new Date(ms).toISOString();
const run = (o: Partial<RunRow> = {}): RunRow => ({
  runId: '890ed4a1b2c3d4e5', traceId: 'aa1c05'.padEnd(32, '0'), parentSpanId: null, name: 'agent.run', parentRunId: null, status: 'ok', errorCode: null, agentId: 'refund-agent',
  agentVersion: null, sessionId: 'conv_8f2a41d0c39e4b7aa1f3', startedAt: iso(NOW - 47 * 60_000), endedAt: iso(NOW - 47 * 60_000 + 18_420), receivedAt: iso(NOW), durationMs: 18_420,
  hops: 5, source: 'steward', serviceName: null, serveKey: null, unpricedModel: null, modelCalls: 8, toolCalls: 12, tokens: 44_100, costUsd: 0.086, unpricedCalls: 1, current: null, ...o,
});
const span = (o: Partial<SpanRow> & Pick<SpanRow, 'spanId' | 'kind'>): SpanRow => ({
  parentSpanId: null, runId: 'r', name: `${o.kind}.call`, status: 'ok', errorCode: null, startedAt: iso(NOW - 10_000), endedAt: iso(NOW - 9_000), receivedAt: iso(NOW),
  agentId: 'refund-agent', agentVersion: null, sessionId: null, attrs: {}, usage: null, ...o,
});
const row = (cells: object) => mount({ components: { RunRowCells }, props: ['run'], template: '<table><tbody><tr><RunRowCells :run="run" /></tr></tbody></table>' }, { props: { run: cells } });

describe('RunRowCells (blocks.js:75-89)', () => {
  it('finished: status, code, agent, duration, cost + unpriced, tokens compact, calls, ids', () => {
    const t = row(run({ status: 'error', errorCode: 'TOOL_THREW' })).text();
    for (const s of ['Error', 'TOOL_THREW', 'refund-agent', '18.4 s', '$0.0860+1+ 1 unpriced calls' /* D33: compact "+1", the words sr-only */, '44.1K', '8 / 12', '890e…d4e5', 'conv_8…7aa1f3']) expect(t).toContain(s);
  });
  it('running counts its elapsed time; abandoned reads "no end"; no session is a dash', () => {
    expect(row(run({ status: 'running', endedAt: null, durationMs: null, startedAt: iso(NOW - 47_000) })).find('[data-elapsed]').text()).toMatch(/^4\d\.\d s$/);
    expect(row(run({ status: 'abandoned', endedAt: null, durationMs: null })).text()).toContain('no end');
    expect(row(run({ sessionId: null, costUsd: null })).text()).toContain('unpriced');
  });
});

describe('LiveLine (blocks.js:113-115)', () => {
  afterEach(() => { liveState.value = { status: 'connecting' }; });
  it('live: "Live · updated N s ago"', () => {
    liveState.value = { status: 'live', since: NOW };
    const w = mount(LiveLine, { props: { updatedAt: Date.now() - 3000 } });
    expect(w.attributes('data-live')).toBe('live');
    expect(w.text()).toMatch(/^Liveupdated [34] s ago$/);
  });
  it('paused: the countdown to the next real attempt and Reconnect', () => {
    liveState.value = { status: 'paused', retryAt: Date.now() + 8000, reason: 'network' };
    const w = mount(LiveLine, { props: { updatedAt: Date.now() } });
    expect(w.attributes('data-live')).toBe('paused');
    expect(w.text()).toMatch(/Live updates paused\. Reconnecting in [78] s/);
    expect(w.find('button').text()).toBe('Reconnect');
  });
});

describe('KindIcon', () => {
  it('the kind in words for the title and screen readers', () => {
    const w = mount(KindIcon, { props: { kind: 'tool', word: 'tool call' } });
    expect(w.classes()).toContain('kind-tool');
    expect(w.attributes('title')).toBe('tool call');
    expect(w.find('.sr').text()).toBe('tool call');
  });
});

const SPANS: SpanRow[] = [
  span({ spanId: 'root', kind: 'run', runId: 'root', startedAt: iso(NOW - 20_000), endedAt: iso(NOW - 1_000) }),
  span({ spanId: 'm1', parentSpanId: 'root', kind: 'model', startedAt: iso(NOW - 19_000), usage: { provider: 'openai', modelId: 'gpt-4.1', model: 'gpt-4.1', inputTokens: 2840, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 212, costUsd: 0.0074, priced: true }, attrs: { hop: 1, requestedModel: 'gpt-4.1', served: { model: 'gpt-4.1', provider: 'openai', attempts: 2 } } }),
  span({ spanId: 't1', parentSpanId: 'root', kind: 'tool', startedAt: iso(NOW - 15_000), status: 'denied', errorCode: 'HOOK_DENIED', attrs: { tool: 'send_email', hop: 4, invocationId: 'call_1', argBytes: 1904, resultBytes: 64, decisions: [{ hook: 'outbound-mail-guard', action: 'deny', reason: 'customer opted out of email' }] } }),
  span({ spanId: 'm2', parentSpanId: 'root', kind: 'model', startedAt: iso(NOW - 12_000), usage: { provider: 'local', modelId: 'q', model: 'qwen2.5-32b-instruct', inputTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 1, costUsd: null, priced: false } }),
];

describe('SpanTreegrid (variant-a.js:102-117)', () => {
  const grid = (collapsed: string[] = []) => mount(SpanTreegrid, { props: { tree: flatten(SPANS, new Set(collapsed), NOW), spans: SPANS, selected: 't1', end: NOW }, attachTo: document.body });
  it('APG roles: treegrid, rows with aria-level / aria-expanded / aria-selected, one Tab stop', () => {
    const w = grid();
    expect(w.attributes('role')).toBe('treegrid');
    const rows = w.findAll('[data-span-row]');
    expect(rows.map((r) => r.attributes('aria-level'))).toEqual(['1', '2', '2', '2']);
    expect(rows[0]!.attributes('aria-expanded')).toBe('true');
    expect(rows[1]!.attributes('aria-expanded')).toBeUndefined();
    expect(rows.filter((r) => r.attributes('tabindex') === '0').map((r) => r.attributes('data-span-row'))).toEqual(['t1']);
    expect(rows[2]!.attributes('aria-selected')).toBe('true');
    expect(w.findAll('[data-wf-bar]')).toHaveLength(4);
    w.unmount();
  });
  it('rows: label, denied pill, model cost, unpriced, the run row\'s subtree cost', () => {
    const w = grid();
    const text = w.findAll('[data-span-row]').map((r) => r.text());
    expect(text[1]).toContain('gpt-4.1');
    expect(text[1]).toContain('$0.0074');
    expect(text[2]).toContain('send_email');
    expect(text[2]).toContain('Denied');
    expect(text[3]).toContain('unpriced');
    expect(text[0]).toContain('$0.0074+1+ 1 unpriced calls'); // compact: the gap is a margin, the words sr-only (D33)
    w.unmount();
  });
  it('keys: Left on the expanded root asks to collapse it; Right on a leaf moves into its first cell; Enter selects', async () => {
    const w = grid();
    const rows = w.findAll('[data-span-row]');
    await rows[0]!.trigger('keydown', { key: 'ArrowLeft' });
    expect(w.emitted('toggle')).toEqual([['root']]);
    (rows[1]!.element as HTMLElement).focus();
    await rows[1]!.trigger('keydown', { key: 'ArrowRight' });
    expect(document.activeElement).toBe(rows[1]!.find('[role="gridcell"]').element);
    await rows[3]!.trigger('keydown', { key: 'Enter' });
    expect(w.emitted('select')).toEqual([['m2']]);
    w.unmount();
  });
  it('a collapsed row hides its children and says so', () => {
    const w = grid(['root']);
    expect(w.findAll('[data-span-row]')).toHaveLength(1);
    expect(w.find('[data-span-row]').attributes('aria-expanded')).toBe('false');
    expect(w.find('[data-twisty]').attributes('aria-label')).toBe('Expand');
    w.unmount();
  });
});

describe('SpanDetail (blocks.js:169-190)', () => {
  afterEach(() => vi.unstubAllGlobals());
  const detail = async (id: string) => {
    stubFetch({});
    return (await mountApp(SpanDetail, { props: { span: SPANS.find((s) => s.spanId === id)!, spans: SPANS, traceId: 'a'.repeat(32), projectId: 'p1', isAdmin: false } })).w;
  };
  it('a denied tool: the callout names the hook and reason; decisions listed', async () => {
    const t = (await detail('t1')).text();
    for (const s of ['HOOK_DENIED', 'Denied by outbound-mail-guard: customer opted out of email', 'send_email', 'call_1', '1.9 KB', '64 B', 'outbound-mail-guard: deny, “customer opted out of email”']) expect(t).toContain(s);
  });
  it('a model call: requested vs served, attempts retried, four token kinds, cost; unpriced says so', async () => {
    const t = (await detail('m1')).text();
    for (const s of ['Requested model', 'gpt-4.1 (openai)', '2 (retried by the router)', '2,840', '$0.0074']) expect(t).toContain(s);
    expect((await detail('m2')).text()).toContain('unpriced no price known for this model; not counted in totals');
  });
  it('a run: cost incl. children; one Details tab (Content is for model and tool spans, 4.3)', async () => {
    const w = await detail('root');
    expect(w.text()).toContain('Cost (incl. children)');
    expect(w.findAll('[role="tab"]').map((t) => t.text())).toEqual(['Details']);
  });

  // FOLLOW-UPS "the budget box from the sketch" (contract §18.9; budgets.js:160-165)
  const NOTE = { state: 'hard', spentUsd: 60.018204, softUsd: 40, hardUsd: 60, periodEnd: '2027-01-01T00:00:00.000Z' };
  const REASON = 'the project\'s monthly hard budget is reached: spent 60.018204 USD of the 60 USD hard limit for the period 2026-12-01T00:00:00.000Z – 2027-01-01T00:00:00.000Z';
  const denied = (budget?: unknown): SpanRow => span({ spanId: 'mb', parentSpanId: 'root', kind: 'model', startedAt: iso(NOW - 2_000), status: 'denied', errorCode: 'BUDGET_EXCEEDED', attrs: { hop: 5, requestedModel: 'gpt-4.1-mini', decisions: [{ hook: 'steward.budget', action: 'deny', reason: REASON, code: 'BUDGET_EXCEEDED', ...(budget === undefined ? {} : { budget }) }] } });
  const mountSpan = async (s: SpanRow) => { stubFetch({}); return (await mountApp(SpanDetail, { props: { span: s, spans: [...SPANS, s], traceId: 'a'.repeat(32), projectId: 'p1', isAdmin: false } })).w; };

  it('a budget-denied model span with the note: the sketch\'s box opens the details, replacing the released callout', async () => {
    const w = await mountSpan(denied(NOTE));
    const box = w.find('[data-callout="budget-deny"]');
    expect(box.exists()).toBe(true);
    expect(box.classes()).toEqual(['callout', 'callout-danger', 'bu-deny']);
    expect(box.attributes('role')).toBe('status');
    expect(box.find('svg').attributes('aria-hidden')).toBe('true');
    expect(box.find('strong').text()).toBe('Denied by steward.budget');
    expect(box.find('strong .mono').text()).toBe('steward.budget');
    expect(box.find('p').classes()).toEqual(['mono', 'small']);
    expect(box.find('p').text()).toBe('decision deny · code BUDGET_EXCEEDED · state hard · spent $60.02 of $60.00 hard');
    // first in the details body; the released callout is gone on this span only
    expect(w.find('[data-span-detail]').element.firstElementChild).toBe(box.element);
    expect(w.find('[data-callout="error"]').exists()).toBe(false);
    expect(w.text()).not.toContain('Denied by steward.budget:');
    expect(w.findAll('.callout')).toHaveLength(1);
  });

  it('without the note (SDK ≤ 0.15) or with a malformed one: today\'s callout, unchanged', async () => {
    for (const b of [undefined, { ...NOTE, hardUsd: null }, { ...NOTE, spentUsd: 'x' }]) {
      const w = await mountSpan(denied(b));
      expect(w.find('[data-callout="budget-deny"]').exists()).toBe(false);
      const c = w.find('[data-callout="error"]');
      expect(c.classes()).toEqual(['callout', 'callout-warning']);
      expect(c.find('strong').text()).toBe('BUDGET_EXCEEDED');
      expect(c.find('p').text()).toBe(`Denied by steward.budget: ${REASON}`);
    }
    // another span of the same run (an ok model call) never gets the box
    expect((await detail('m1')).find('[data-callout="budget-deny"]').exists()).toBe(false);
  });
});

describe('UsageKpis + CostChart (blocks.js:236-255)', () => {
  const sums = { calls: 100, inputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 0, tokens: 32_800_000, costUsd: 40.39, unpricedCalls: 18, unpricedTokens: 412_000 };
  const u = (o: Partial<UsageResponse> = {}): UsageResponse => ({
    range: '30d', from: iso(NOW), to: iso(NOW), totals: sums, previous: { calls: 93, tokens: 29_800_000, costUsd: 34.8, unpricedCalls: 25 },
    days: [{ day: '2026-12-18', byModel: [{ model: 'gpt-4.1', calls: 1, tokens: 1, costUsd: 1, unpricedCalls: 0 }] }], byModel: [{ ...sums, model: 'gpt-4.1', provider: 'openai' }], byAgent: [], ...o,
  });
  it('normal: deltas against the previous 30 d, the cost says what it excludes', () => {
    const t = mount(UsageKpis, { props: { usage: u() } }).text();
    for (const s of ['$40.39', '+16% vs previous 30 d', 'excludes 18 unpriced calls (412K tokens)', '32.8M', '+8% vs previous 30 d', '-28% vs previous 30 d']) expect(t).toContain(s);
  });
  it('all unpriced: the cost reads "unpriced", unpriced calls = all calls; the chart shows tokens', () => {
    const all = u({ totals: { ...sums, costUsd: null, unpricedCalls: 100 }, byModel: [{ ...sums, costUsd: null, model: 'q', provider: null }], days: [{ day: '2026-12-18', byModel: [{ model: 'q', calls: 1, tokens: 5, costUsd: null, unpricedCalls: 1 }] }] });
    const t = mount(UsageKpis, { props: { usage: all } }).text();
    expect(t).toContain('unpriced');
    expect(t).toContain('no model in this range has a price');
    const c = mount(CostChart, { props: { usage: all } });
    expect(c.text()).toContain('Tokens per day (no prices known)');
    expect(c.find('svg').attributes('aria-label')).toBe('Tokens per day for the last 30 days, stacked by model');
  });
  it('the chart: role img, a title per bar, a legend', () => {
    const c = mount(CostChart, { props: { usage: u() } });
    expect(c.find('svg').attributes('role')).toBe('img');
    expect(c.findAll('rect title').map((x) => x.text())).toEqual(['2026-12-18 · gpt-4.1: $1.00']);
    expect(c.find('[data-legend]').text()).toBe('gpt-4.1');
  });
});

describe('System composites (admin.js:73-93)', () => {
  it('banners: danger is an alert, a warning is a status; icon + words', () => {
    const w = mount(SystemBanners, { props: { banners: [{ level: 'danger', code: 'BACKUP_FAILED', title: 'The last backup failed.', body: 'x' }, { level: 'warning', code: 'BACKUPS_OFF', title: 'Backups are off.', body: 'y' }] } });
    const b = w.findAll('[data-banner]');
    expect(b.map((x) => x.attributes('role'))).toEqual(['alert', 'status']);
    expect(b.every((x) => x.find('svg').exists())).toBe(true);
  });
  const job = (o: Partial<SystemResponse['jobs'][number]>): SystemResponse['jobs'][number] => ({ job: 'backup', schedule: 'daily 03:00 UTC', enabled: true, last: null, lastOkAt: null, nextAt: null, ...o });
  it('jobs: a failed run shows its error and expands to the details; an ok run its summary; never run: dashes', () => {
    const w = mount(JobsTable, { props: { jobs: [
      job({ last: { startedAt: iso(NOW - 3600_000), endedAt: iso(NOW), result: 'failed', durationMs: 3100, details: { error: 'No space left on device' } } }),
      job({ job: 'retention', schedule: 'hourly at :17', last: { startedAt: iso(NOW), endedAt: iso(NOW), result: 'ok', durationMs: 1840, details: { deleted: { spans: 412 } } }, nextAt: iso(NOW + 30 * 60_000) }),
      job({ job: 'restore_check' }),
    ] } });
    const rows = w.findAll('tbody tr');
    expect(rows[0]!.text()).toContain('Failed');
    expect(rows[0]!.find('details summary').text()).toBe('No space left on device');
    expect(rows[1]!.text()).toContain('deleted 412 spans');
    expect(rows[1]!.text()).toContain('in 30 min');
    expect(rows[2]!.text()).toContain('—');
  });
  it('key health: a flagged skew is a warning pill (either sign); an old one is muted with its date', () => {
    const k = (o: Partial<IngestKeyRow>): IngestKeyRow => ({ scope: 'ingest', projectId: 'support-bot', keyId: 'a1b2c3d4e5f60718', label: 'staging', lastUsedAt: null, dropped: 0, rejected: 0, contentRefused24h: {}, skewMs: null, skewSeenAt: null, skewFlagged: false, sdkVersion: null, lastBudgetCheckAt: null, ...o });
    const w = mount(KeyHealthTable, { props: { keys: [k({ skewMs: -431_000, skewFlagged: true, dropped: 214 }), k({ keyId: 'b', skewMs: 431_000, skewSeenAt: '2026-12-01T00:00:00.000Z' }), k({ keyId: 'c', skewMs: 1200, sdkVersion: '0.9.3' })] } });
    const rows = w.findAll('tbody tr');
    expect(rows[0]!.find('[data-status="warn"]').text()).toBe('7 min off');
    expect(rows[0]!.find('.t-warning').text()).toBe('214');
    expect(rows[1]!.find('[data-skew]').text()).toBe('7 min, last seen 2026-12-01');
    expect(rows[2]!.find('[data-skew]').text()).toBe('1.20 s');
    expect(rows[0]!.text()).toContain('never');
  });
});
