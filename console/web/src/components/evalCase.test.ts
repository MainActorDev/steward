/** Case history (screen contract §20.3): the id from `?id=` (emoji and `/` as a query parameter, never a path part),
 *  subtitle, the 30-cell strip (oldest left, role=img with counts) and legend, the runs table, one-run subtitle,
 *  loading and error. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import type { EvalCaseHistoryResponse } from '@/api/types';
import EvalCasePage from '@/pages/EvalCasePage.vue';
import { mountApp, stubFetch } from './testMount';
import { SUP_RUNS } from './evalsSample';

vi.mock('vue-sonner', () => ({ toast: vi.fn() }));
const CASES = '/api/projects/support-bot/evals/support-replies/cases';
const EMOJI = 'locale/ja/返品 📦 after 30 days';
const history = (n: number): EvalCaseHistoryResponse => ({
  caseId: EMOJI,
  runs: SUP_RUNS.slice(0, n).map((r, i) => ({ runId: r.id, receivedAt: r.receivedAt, agentId: r.agentId, agentVersion: r.agentVersion, gitSha: r.gitSha, gitRef: r.gitRef, verdict: r.verdict, pass: i % 8 !== 0 })),
});
const open = () => mountApp(EvalCasePage, { path: `/p/support-bot/evals/support-replies/cases?id=${encodeURIComponent(EMOJI)}`, pattern: '/p/:projectId/evals/:suite/cases' });

describe('case history (§20.3)', () => {
  afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = ''; });

  it('the id goes as ?id=; title, subtitle, strip oldest left with counts, legend, runs table newest first', async () => {
    const calls = stubFetch({ [`GET ${CASES}`]: history(30) });
    const { w, router } = await open();
    expect(calls[0]!.url.pathname).toBe(CASES);
    expect(calls[0]!.url.searchParams.get('id')).toBe(EMOJI);
    expect(w.find('[data-ev-case-title]').text()).toBe(EMOJI);
    expect(w.find('[data-ev-case-title]').attributes('title')).toBe(EMOJI);
    expect(w.find('.a-crumbs').text()).toBe(`Evalssupport-replies${EMOJI}`);
    expect(w.find('[data-ev-case-sub]').text()).toBe('Last 30 runs of support-replies · 26 passed');
    const strip = w.find('[data-ev-strip]');
    expect(strip.attributes('role')).toBe('img');
    expect(strip.attributes('aria-label')).toBe('Last 30 runs: 26 passed, 4 failed; oldest left');
    const cells = strip.findAll('.ev-cell');
    expect(cells).toHaveLength(30);
    expect(cells[29]!.classes()).toContain('is-fail'); // the newest run (i = 0) sits on the right
    expect(cells[29]!.attributes('title')).toMatch(/ UTC · fail$/);
    expect(w.find('[data-ev-strip-legend]').text()).toBe('passfailoldest left · newest right');
    const t = w.find('[data-table=eval-case-history]');
    expect(t.find('caption').text()).toBe('Runs of this case, newest first');
    expect(t.findAll('thead th').map((x) => x.text())).toEqual(['Run', 'Version', 'Git', 'Result']);
    const first = t.findAll('tbody tr')[0]!.findAll('td').map((c) => c.text());
    expect(first).toEqual(['25 min ago', 'v7', '5e0c2d9 refs/pull/412', 'Fail']);
    await t.findAll('tbody tr')[1]!.trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.path).toBe(`/p/support-bot/evals/support-replies/runs/${SUP_RUNS[1]!.id}`);
  });

  it('unknown suite: the crumb keeps the suite and case, "Not found", "No suite ghost-suite in this project"', async () => {
    stubFetch({ ['GET /api/projects/support-bot/evals/ghost-suite/cases']: [404, { status: 404, code: 'SUITE_NOT_FOUND', detail: 'x' }] });
    const { w } = await mountApp(EvalCasePage, { path: `/p/support-bot/evals/ghost-suite/cases?id=${encodeURIComponent(EMOJI)}`, pattern: '/p/:projectId/evals/:suite/cases' });
    expect(w.find('.a-crumbs').text()).toBe(`Evalsghost-suite${EMOJI}`);
    expect(w.findAll('.a-crumbs a').map((a) => a.attributes('href'))).toEqual(['/p/support-bot/evals', '/p/support-bot/evals/ghost-suite']);
    expect(w.find('h1').text()).toBe('Not found');
    expect(w.find('[data-empty] strong').text()).toBe('No suite ghost-suite in this project');
    expect(w.find('[data-back]').text()).toBe('Back to evals');
  });

  it('one run: "Seen in one run so far"; loading: a 2-line block; error: "Couldn\'t load this case"', async () => {
    stubFetch({ [`GET ${CASES}`]: history(1) });
    const one = (await open()).w;
    expect(one.find('[data-ev-case-sub]').text()).toBe('Seen in one run so far · 0 passed');
    one.unmount(); vi.unstubAllGlobals();
    stubFetch({ [`GET ${CASES}`]: () => new Promise(() => {}) });
    const l = (await open()).w;
    expect(l.find('.skel-block').exists()).toBe(true);
    l.unmount(); vi.unstubAllGlobals();
    stubFetch({ [`GET ${CASES}`]: [500, { status: 500, code: 'INTERNAL', detail: 'x' }] });
    const e = (await open()).w;
    expect(e.find('[data-problem] strong').text()).toBe("Couldn't load this case");
  });
});
