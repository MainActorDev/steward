/** The run page, E1 (screen contract §20.12, §20.8): header, verdict banner (reasons, score means, the baseline line),
 *  Cases (All / Failing, failing first, newly failing, detail deleted, Trace cells, Load more) and the 404 state. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import type { EvalCasesResponse, EvalRunResponse } from '@/api/types';
import EvalRunPage from '@/pages/EvalRunPage.vue';
import { mountApp, stubFetch } from './testMount';
import { SUP_RUNS, SUPPORT_GATE } from './evalsSample';

vi.mock('vue-sonner', () => ({ toast: vi.fn() }));
const RUN = SUP_RUNS[0]!;
const BASE = SUP_RUNS[2]!;
const URL_RUN = `/api/projects/support-bot/evals/support-replies/runs/${RUN.id}`;
const runAnswer = (): EvalRunResponse => ({
  run: { ...RUN, startedAt: '2026-12-18T09:15:00.000Z', endedAt: '2026-12-18T09:19:30.000Z', traceProject: null, scoreMeans: { helpfulness: 0.79, tone: 0.9 },
    reasons: ['pass rate 86% is below the minimum 90%', 'helpfulness mean 0.79 is below 0.80'], gate: SUPPORT_GATE, gateSetAt: null,
    baseline: { runId: BASE.id, alias: 'prod', version: '7', ref: 'refs/heads/main', passRate: 0.93, receivedAt: BASE.receivedAt }, aliasVersion: '7', failing: 28, newlyFailing: 5 },
  detailRetentionDays: 30,
});
const LONG = 'locale/pt-BR/refund-request-after-31-days-with-partial-shipment-and-gift-card-balance-split-across-two-orders-escalate-x';
const casesAnswer = (failing: boolean, cursor: string | null): EvalCasesResponse => ({
  total: failing ? 28 : 200, failing: 28, detailRetentionDays: 30, traceProject: 'support-bot', next: cursor ? null : 'p2',
  cases: cursor ? [{ id: 'z-last', pass: true, scores: {}, metric: null, detail: null, detailDeleted: false, traceId: null, runId: null, runStored: false, newlyFailing: false }] : [
    { id: LONG, pass: false, scores: { helpfulness: 0.52, tone: 0.9 }, metric: 'judge: policy', detail: 'Expected the 30-day window.', detailDeleted: false, traceId: 'ab'.repeat(16), runId: 'run_a', runStored: true, newlyFailing: true },
    { id: 'refund/no-receipt-01', pass: false, scores: {}, metric: 'contains', detail: null, detailDeleted: true, traceId: 'ab'.repeat(16), runId: 'run_b', runStored: false, newlyFailing: false },
    { id: 'faq/returns-window-01', pass: true, scores: { helpfulness: 0.9, tone: 0.9 }, metric: null, detail: null, detailDeleted: false, traceId: null, runId: null, runStored: false, newlyFailing: false },
  ],
});
const open = (qs = '') => mountApp(EvalRunPage, { path: `/p/support-bot/evals/support-replies/runs/${RUN.id}${qs}`, pattern: '/p/:projectId/evals/:suite/runs/:runId' });

describe('run page (§20.12, E1)', () => {
  afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = ''; });

  it('header, verdict banner with reasons, score means and the baseline line', async () => {
    stubFetch({ [`GET ${URL_RUN}`]: runAnswer(), [`GET ${URL_RUN}/cases`]: (u: URL) => casesAnswer(u.searchParams.get('failing') === '1', u.searchParams.get('cursor')) });
    const { w } = await open();
    expect(w.find('.a-crumbs').text()).toBe(`Evalssupport-replies${RUN.id.slice(0, 6)}…${RUN.id.slice(-6)}`);
    expect(w.find('h1').text()).toBe(`support-replies · ${RUN.receivedAt.replace('T', ' ').replace(/\.\d+Z$/, '')}`);
    expect(w.find('[data-ev-run-sub]').text()).toBe('5e0c2d9 refs/pull/412/merge · support-bot v7 · 4m 30s');
    const b = w.find('[data-ev-verdict]');
    expect(b.classes()).toContain('callout-danger');
    expect(b.find('strong').text()).toBe('Failed the gate · 86% (172 of 200 cases)');
    expect(b.findAll('[data-ev-reasons] li').map((l) => l.text())).toEqual(['pass rate 86% is below the minimum 90%', 'helpfulness mean 0.79 is below 0.80']);
    expect(w.find('[data-ev-means]').text()).toBe('Score means: helpfulness 0.79 · tone 0.90');
    expect(w.find('[data-ev-base]').text()).toBe(`vs prod (v7) on refs/heads/main, run ${BASE.receivedAt.replace('T', ' ').replace(/\.\d+Z$/, ' UTC')} · 93%`);
    expect(w.find('[data-ev-base] a').attributes('href')).toBe(`/p/support-bot/evals/support-replies/runs/${BASE.id}`);
  });

  it('cases: filter counts, newly failing, scores, detail, detail deleted, Trace cells; Load more; Failing filter in the URL', async () => {
    const calls = stubFetch({ [`GET ${URL_RUN}`]: runAnswer(), [`GET ${URL_RUN}/cases`]: (u: URL) => casesAnswer(u.searchParams.get('failing') === '1', u.searchParams.get('cursor')) });
    const { w, router } = await open();
    expect(w.findAll('[data-ev-cases-f] button').map((x) => [x.text(), x.attributes('aria-pressed')])).toEqual([['All 200', 'true'], ['Failing 28', 'false']]);
    expect(w.findAll('[data-table=eval-cases] thead th').map((h) => h.text())).toEqual(['Case', 'Result', 'Scores', 'Detail', 'Trace']);
    const rows = w.findAll('[data-table=eval-cases] tbody tr');
    expect(rows[0]!.find('.trunc').attributes('title')).toBe(LONG);
    expect(rows[0]!.find('[data-ev-new]').text()).toBe('newly failing');
    expect(rows[0]!.findAll('td')[2]!.text()).toBe('0.52 · 0.90');
    expect(rows[0]!.findAll('td')[3]!.text()).toBe('judge: policy Expected the 30-day window.');
    expect(rows[0]!.find('[data-ev-trace] a').attributes('href')).toBe('/p/support-bot/runs/run_a');
    expect(rows[1]!.findAll('td')[3]!.text()).toBe('detail deleted after 30 days');
    expect(rows[1]!.find('[data-ev-trace]').text()).toBe('run not stored');
    expect(rows[1]!.find('[data-ev-trace] a').exists()).toBe(false);
    expect(rows[2]!.findAll('td')[3]!.text()).toBe('—');
    expect(rows[2]!.find('[data-ev-trace]').text()).toBe('no trace');
    expect(w.find('[data-ev-cases-count]').text()).toBe('3 of 200 cases');
    await w.find('[data-ev-cases-more]').trigger('click');
    await flushPromises();
    expect(w.find('[data-ev-cases-count]').text()).toBe('4 of 200 cases');
    await w.findAll('[data-ev-cases-f] button')[1]!.trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.query['failing']).toBe('1');
    expect(calls.filter((c) => c.url.pathname === `${URL_RUN}/cases`).at(-1)!.url.searchParams.get('failing')).toBe('1');
    await w.findAll('[data-table=eval-cases] tbody tr')[0]!.trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.fullPath).toBe(`/p/support-bot/evals/support-replies/cases?id=${encodeURIComponent(LONG)}`);
  });

  it('pass, no gate and no-baseline banners; no rule on the gate', async () => {
    const pass = runAnswer(); pass.run = { ...pass.run, verdict: 'pass', passRate: 0.93, passed: 186, reasons: [] };
    stubFetch({ [`GET ${URL_RUN}`]: pass, [`GET ${URL_RUN}/cases`]: casesAnswer(false, null) });
    const p = (await open()).w;
    expect(p.find('[data-ev-verdict]').classes()).toContain('callout-success');
    expect(p.find('[data-ev-verdict] p').text()).toBe('Every rule held.');
    p.unmount(); vi.unstubAllGlobals();
    const nb = runAnswer(); nb.run = { ...nb.run, baseline: null, reasons: ['gate cannot resolve its baseline: no passing run of support-bot v7 (prod) on refs/heads/main yet; on missing baseline = pass'] };
    stubFetch({ [`GET ${URL_RUN}`]: nb, [`GET ${URL_RUN}/cases`]: casesAnswer(false, null) });
    const n = (await open()).w;
    expect(n.find('[data-ev-base]').text()).toBe('No baseline: no passing run of support-bot v7 (prod) on refs/heads/main yet.');
    n.unmount(); vi.unstubAllGlobals();
    const ng = runAnswer(); ng.run = { ...ng.run, verdict: 'none', gate: null, baseline: null, reasons: [], aliasVersion: null };
    stubFetch({ [`GET ${URL_RUN}`]: ng, [`GET ${URL_RUN}/cases`]: casesAnswer(false, null) });
    const g = (await open()).w;
    expect(g.find('[data-ev-verdict]').classes()).toContain('callout-info');
    expect(g.find('[data-ev-verdict] strong').text()).toBe('No gate: recorded only · 86% (172 of 200 cases)');
    expect(g.find('[data-ev-base]').text()).toBe('No baseline rule on this gate.');
  });

  it('the 1,000-case run: "All 1,000", 50 per page, "50 of 1,000 cases"; cases in another project link there', async () => {
    const big = runAnswer(); big.run = { ...big.run, cases: 1000, passed: 950, passRate: 0.95, failing: 50, traceProject: 'eval-sandbox' };
    const page = Array.from({ length: 50 }, (_, i) => ({ id: `case-${String(i).padStart(4, '0')}`, pass: i >= 50, scores: {}, metric: 'contains', detail: 'x', detailDeleted: false, traceId: 'ab'.repeat(16), runId: `run_${i}`, runStored: true, newlyFailing: false }));
    stubFetch({ [`GET ${URL_RUN}`]: big, [`GET ${URL_RUN}/cases`]: { total: 1000, failing: 50, detailRetentionDays: 30, traceProject: 'eval-sandbox', next: 'p2', cases: page } });
    const { w } = await open();
    expect(w.find('[data-ev-verdict] strong').text()).toBe('Failed the gate · 95% (950 of 1,000 cases)');
    expect(w.findAll('[data-ev-cases-f] button').map((x) => x.text())).toEqual(['All 1,000', 'Failing 50']);
    expect(w.findAll('[data-table=eval-cases] tbody tr')).toHaveLength(50);
    expect(w.find('[data-ev-cases-count]').text()).toBe('50 of 1,000 cases');
    expect(w.find('[data-ev-cases-more]').exists()).toBe(true);
    const tr = w.find('[data-table=eval-cases] tbody tr [data-ev-trace] a');
    expect(tr.text()).toBe('run in another project');
    expect(tr.attributes('href')).toBe('/p/eval-sandbox/runs/run_0');
    expect(tr.attributes('title')).toBe('The case ran in project eval-sandbox');
  });

  it('unknown run: 404 EVAL_RUN_NOT_FOUND → the empty state and "Back to support-replies"; error: the problem block', async () => {
    stubFetch({ ['GET /api/projects/support-bot/evals/support-replies/runs/er_missing']: [404, { status: 404, code: 'EVAL_RUN_NOT_FOUND', detail: 'x' }] });
    const n = (await mountApp(EvalRunPage, { path: '/p/support-bot/evals/support-replies/runs/er_missing', pattern: '/p/:projectId/evals/:suite/runs/:runId' })).w;
    expect(n.find('.a-crumbs').text()).toBe('Evalssupport-replieser_missing');
    expect(n.find('h1').text()).toBe('Not found');
    expect(n.find('[data-empty] strong').text()).toBe('No run er_missing in support-replies');
    expect(n.find('[data-back]').text()).toBe('Back to support-replies');
    n.unmount(); vi.unstubAllGlobals();
    stubFetch({ [`GET ${URL_RUN}`]: [500, { status: 500, code: 'INTERNAL', detail: 'x' }], [`GET ${URL_RUN}/cases`]: casesAnswer(false, null) });
    const e = (await open()).w;
    expect(e.find('[data-problem] strong').text()).toBe("Couldn't load this run");
  });
});
