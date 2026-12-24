/** "Pass rate per run" (contract §20.11): verdict shapes, time order, the gate's dashed minimum, HTML labels, legend,
 *  one-run note, the daily band past 500 runs, the text table, and the URL changes it asks the page for. */
import { afterEach, describe, expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import { createMemoryHistory, createRouter } from 'vue-router';
import { defineComponent } from 'vue';
import type { EvalRunRow, EvalSuiteResponse, EvalTrendPoint } from '@/api/types';
import { ApiProblem } from '@/api/client';
import TrendChart from './TrendChart.vue';

const NOW = Date.parse('2026-12-18T09:40:00.000Z');
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 86_400_000;
const pt = (runId: string, msAgo: number, passRate: number, verdict: EvalTrendPoint['verdict']): EvalTrendPoint => ({ runId, receivedAt: new Date(NOW - msAgo).toISOString(), passRate, verdict, agentVersion: '7', gitRef: 'refs/heads/main' });
const runsTrend = (points: EvalTrendPoint[]): EvalSuiteResponse['trend'] => ({ range: 30, runs: points.length, mode: 'runs', points, buckets: [] });

async function chart(props: Partial<InstanceType<typeof TrendChart>['$props']> & { trend: EvalSuiteResponse['trend'] }) {
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/:p(.*)*', component: defineComponent({ render: () => null }) }] });
  await router.push('/');
  return mount(TrendChart, { props: { minPassRate: 0.9, agentId: 'support-bot', versions: ['7', '6', '5', '3'], version: null, table: false, now: NOW, pid: 'support-bot', ...props }, global: { plugins: [router] }, attachTo: document.body });
}

describe('TrendChart', () => {
  afterEach(() => { document.body.innerHTML = ''; });

  it('points shaped by verdict, oldest left; the dashed minimum; HTML y and x labels; the legend', async () => {
    const w = await chart({ trend: runsTrend([pt('r-new', 25 * MIN, 0.84, 'fail'), pt('r-old', 20 * DAY, 0.92, 'pass'), pt('r-mid', 2 * DAY, 0.9, 'none')]) });
    const marks = w.findAll('[data-pt]');
    expect(marks.map((m) => m.attributes('data-pt'))).toEqual(['r-old', 'r-mid', 'r-new']);
    expect(marks.map((m) => m.element.tagName.toLowerCase())).toEqual(['circle', 'circle', 'rect']);
    expect(marks[0]!.classes()).toContain('ev-pt-pass');
    expect(marks[1]!.classes()).toContain('ev-pt-none');
    expect(marks[2]!.attributes('transform')).toMatch(/^rotate\(45 /);
    expect(marks[2]!.find('title').text()).toMatch(/ · 84% · fail$/);
    expect(w.find('[data-ev-min]').exists()).toBe(true);
    expect(w.findAll('.ev-yl').map((x) => x.text())).toEqual(['100%', '90%', '80%']);
    expect(w.find('.ev-xl').text()).toBe('30 days agonow');
    expect(w.find('[data-ev-legend]').text()).toBe('passfailno gatemin pass rate 90%');
    expect(w.find('[data-chart-svg]').attributes('aria-label')).toBe('Pass rate per run over 30 days; 3 runs');
    expect(w.find('[data-chart-svg]').element.querySelector('text')).toBeNull(); // labels stay HTML
    expect(w.find('[data-ev-one]').exists()).toBe(false);
  });

  it('one run: the single point and its note; no gate: no dashed line, no legend item', async () => {
    const w = await chart({ trend: runsTrend([pt('r1', 3 * DAY, 0.9, 'none')]), minPassRate: null });
    expect(w.findAll('[data-pt]')).toHaveLength(1);
    expect(w.find('path.ev-line').exists()).toBe(false);
    expect(w.find('[data-ev-one]').text()).toBe('One run so far; the trend fills in as CI posts more.');
    expect(w.find('[data-ev-min]').exists()).toBe(false);
    expect(w.find('[data-ev-legend]').text()).toBe('passfailno gate');
  });

  it('dense (> 500 runs, daily buckets): the note, the band and mean line, the daily legend', async () => {
    const buckets = Array.from({ length: 60 }, (_, i) => ({ day: new Date(NOW - i * DAY).toISOString().slice(0, 10), runs: 11, meanPassRate: 0.95, minPassRate: 0.92, maxPassRate: 0.98, pass: 9, fail: 2, none: 0 }));
    const w = await chart({ trend: { range: 90, runs: 640, mode: 'daily', points: [], buckets }, minPassRate: 0.93, agentId: 'triage', versions: ['312', '311'] });
    expect(w.find('[data-ev-dense]').text()).toBe('640 runs in 90 days: showing the daily mean and range. Use the table for single runs.');
    expect(w.find('[data-ev-band]').exists()).toBe(true);
    expect(w.find('[data-ev-mean]').exists()).toBe(true);
    expect(w.findAll('[data-pt]')).toHaveLength(0);
    expect(w.find('[data-ev-legend]').text()).toBe('daily min–maxdaily meanmin pass rate 93%');
    expect(w.find('[data-ev-legend]').attributes('aria-hidden')).toBe('true');
  });

  it('controls: range buttons, the version select (agent · all versions, then each version) and Show as table emit', async () => {
    const w = await chart({ trend: runsTrend([pt('r1', DAY, 0.9, 'pass')]) });
    expect(w.findAll('[data-ev-range] button').map((b) => [b.text(), b.attributes('aria-pressed')])).toEqual([['30 days', 'true'], ['90 days', 'false'], ['365 days', 'false']]);
    await w.findAll('[data-ev-range] button')[2]!.trigger('click');
    expect(w.emitted('range')).toEqual([['365']]);
    expect(w.findAll('[data-ev-ver] option').map((o) => o.text())).toEqual(['support-bot · all versions', 'support-bot v7', 'support-bot v6', 'support-bot v5', 'support-bot v3']);
    await w.find('[data-ev-ver]').setValue('7');
    expect(w.emitted('version')).toEqual([['7']]);
    await w.find('[data-ev-table]').trigger('click');
    expect(w.emitted('table')).toEqual([[true]]);
    const n = await chart({ trend: runsTrend([pt('r1', DAY, 0.9, 'none')]), agentId: null, versions: [] });
    expect(n.find('[data-ev-ver]').exists()).toBe(false);
  });

  it('Show as table: Run · Version · Verdict · Pass rate from the runs list, "20 of 640 runs · newest first", Load more', async () => {
    const rows: EvalRunRow[] = Array.from({ length: 20 }, (_, i) => ({ id: `r${String(i).padStart(2, '0')}`, receivedAt: new Date(NOW - (i + 1) * HOUR).toISOString(), gitSha: 'abc1234', gitRef: 'refs/heads/main', agentId: 'triage', agentVersion: '312', agentAlias: null, verdict: i % 4 ? 'pass' : 'fail', passRate: 0.95, cases: 1000, passed: 950, baselineRunId: null, baselineReceivedAt: null }));
    const buckets = [{ day: '2026-12-17', runs: 640, meanPassRate: 0.95, minPassRate: 0.9, maxPassRate: 0.99, pass: 600, fail: 40, none: 0 }];
    const w = await chart({ trend: { range: 90, runs: 640, mode: 'daily', points: [], buckets }, table: true, agentId: 'triage', versions: ['312'], tableRows: rows, tableTotal: 640, tableMore: true });
    expect(w.find('[data-chart]').exists()).toBe(false);
    expect(w.findAll('thead th').map((t) => t.text())).toEqual(['Run', 'Version', 'Verdict', 'Pass rate']);
    const trs = w.findAll('tbody tr');
    expect(trs).toHaveLength(20);
    expect(trs[0]!.attributes('data-run')).toBe('r00');
    expect(trs[0]!.find('a').attributes('href')).toBe('/p/support-bot/agents/triage/versions/312');
    expect(w.find('[data-ev-table-count]').text()).toBe('20 of 640 runs · newest first');
    expect(w.find('[data-ev-table]').text()).toBe('Show chart');
    await w.find('[data-ev-table-more]').trigger('click');
    expect(w.emitted('more')).toHaveLength(1);
    const l = await chart({ trend: runsTrend([pt('r1', DAY, 0.9, 'pass')]), table: true, tableRows: [], tableLoading: true });
    expect(l.findAll('.skel-row')).toHaveLength(8);
    const e = await chart({ trend: runsTrend([pt('r1', DAY, 0.9, 'pass')]), table: true, tableRows: [], tableError: new ApiProblem({ status: 503, code: 'DB_BUSY' }) });
    expect(e.find('[data-problem] strong').text()).toBe("Couldn't load this suite");
    expect(e.find('[data-ev-table-count]').exists()).toBe(false);
    await e.find('[data-problem] button').trigger('click');
    expect(e.emitted('retry')).toHaveLength(1);
  });
});
