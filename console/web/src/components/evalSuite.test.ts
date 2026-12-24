/** The suite page, E1 "trend first" (screen contract §20.11, §20.8): crumbs and header, the gate card (who and when,
 *  admin buttons, no gate, cannot resolve), the trend wired to the URL, By agent version, the runs table with the
 *  baseline link and Load more, and the loading / error / unknown-suite states; the member view. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import type { EvalSuiteResponse, Me } from '@/api/types';
import EvalSuitePage from '@/pages/EvalSuitePage.vue';
import { mountApp, stubFetch } from './testMount';
import { SUP_RUNS, supportRuns, supportSuite } from './evalsSample';

vi.mock('vue-sonner', () => ({ toast: vi.fn() }));
const ADMIN: Me = { logins: true, actor: { kind: 'user', label: 'Ana Lima <ana@example.org>', role: 'admin' }, user: null };
const MEMBER: Me = { logins: true, actor: { kind: 'user', label: 'Rui Costa <rui@example.org>', role: 'member' }, user: null };
const SUITE = '/api/projects/support-bot/evals/support-replies';
const open = (me: Me, qs = '') => mountApp(EvalSuitePage, { props: { me }, path: `/p/support-bot/evals/support-replies${qs}`, pattern: '/p/:projectId/evals/:suite' });
const routes = (suite: unknown = supportSuite()) => ({ [`GET ${SUITE}`]: suite, [`GET ${SUITE}/runs`]: (u: URL) => supportRuns(u.searchParams.get('cursor')) });

describe('suite page (§20.11, E1)', () => {
  afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = ''; });

  it('header, gate card, the sections in E1 order; the trend asks for the last 30 days by default', async () => {
    const calls = stubFetch(routes());
    const { w } = await open(ADMIN);
    expect(w.find('.a-crumbs').text()).toBe('Evalssupport-replies');
    expect(w.find('h1').text()).toBe('support-replies');
    expect(w.find('[data-ev-sub]').text()).toMatch(/^46 runs · last 25 min ago · agent support-bot$/);
    expect(w.find('[data-ev-sub] a').attributes('href')).toBe('/p/support-bot/agents/support-bot');
    expect(w.find('[data-ev-delete]').text()).toBe('Delete suite');
    expect(w.findAll('h2').map((h) => h.text())).toEqual(['Gate', 'Pass rate per run', 'By agent version', 'Runs']);
    expect(w.find('[data-gate-summary]').text()).toBe('pass rate ≥ 90% · helpfulness ≥ 0.80 · vs prod on main: drop ≤ 5 pts, no new failures');
    expect(w.find('[data-ev-set]').text()).toBe('Set 3 d ago by Ana Lima · the CI step fails when a run fails the gate');
    expect(w.find('[data-ev-edit-gate]').text()).toBe('Edit gate');
    expect(w.find('[data-ev-noagent]').exists()).toBe(false);
    expect(w.find('.member-note').exists()).toBe(false);
    const suiteCall = calls.find((c) => c.url.pathname === SUITE)!;
    expect(suiteCall.url.searchParams.get('range')).toBe('30');
    expect(w.findAll('[data-pt]')).toHaveLength(46);
    expect(w.findAll('.ev-yl').map((x) => x.text())).toEqual(['100%', '90%', '80%']);
  });

  it('By agent version: Version · Runs · Mean pass rate · one column per score · Last run, newest version first', async () => {
    stubFetch(routes());
    const { w } = await open(ADMIN);
    const t = w.find('[data-table=eval-versions]');
    expect(t.findAll('thead th').map((h) => h.text())).toEqual(['Version', 'Runs', 'Mean pass rate', 'helpfulness', 'tone', 'Last run']);
    const first = t.findAll('tbody tr')[0]!.findAll('td').map((c) => c.text());
    expect(first.slice(0, 5)).toEqual(['v7', '3', '91.2%', '0.85', '0.88']);
    expect(t.find('tbody a').attributes('href')).toBe('/p/support-bot/agents/support-bot/versions/7');
  });

  it('Runs: Received · Git · Version · Verdict · Pass rate · Baseline; 25 of 46 then Load more; a row opens the run page', async () => {
    const calls = stubFetch(routes());
    const { w, router } = await open(ADMIN);
    const t = w.find('[data-table=eval-runs]');
    expect(t.find('caption').text()).toBe('Runs of support-replies, newest first');
    expect(t.findAll('thead th').map((h) => h.text())).toEqual(['Received', 'Git', 'Version', 'Verdict', 'Pass rate', 'Baseline']);
    const row = t.findAll('tbody tr')[0]!;
    const cells = row.findAll('td');
    expect(cells[0]!.text()).toBe('25 min ago');
    expect(cells[1]!.text()).toBe('5e0c2d9 refs/pull/412');
    expect(cells[1]!.find('.trunc').attributes('title')).toBe('5e0c2d9 refs/pull/412/merge');
    expect(cells[2]!.text()).toBe('v7 prod');
    expect(cells[3]!.text()).toBe('Fail');
    expect(cells[4]!.text()).toBe('86%');
    expect(cells[5]!.text()).toBe('2 h ago');
    expect(cells[5]!.find('a').attributes('href')).toBe(`/p/support-bot/evals/support-replies/runs/${SUP_RUNS[2]!.id}`);
    expect(t.findAll('tbody tr')[1]!.findAll('td').map((c) => c.text())).toEqual(['2 h ago', 'ea52d7f refs/pull/411', 'v7 prod', 'Pass', '94.5%', '2 h ago']);
    expect(t.findAll('tbody tr')[2]!.findAll('td')[5]!.text()).toBe('—');
    expect(w.find('[data-ev-runs-count]').text()).toBe('25 of 46 · newest first');
    await w.find('[data-ev-runs-more]').trigger('click');
    await flushPromises();
    expect(calls.filter((c) => c.url.pathname === `${SUITE}/runs`).at(-1)!.url.searchParams.get('cursor')).toBe('page-2');
    expect(w.find('[data-ev-runs-count]').text()).toBe('46 of 46 · newest first');
    expect(w.find('[data-ev-runs-more]').exists()).toBe(false);
    await w.findAll('[data-table=eval-runs] tbody tr')[3]!.trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.path).toBe(`/p/support-bot/evals/support-replies/runs/${SUP_RUNS[3]!.id}`);
  });

  it('the URL drives the trend: a ?range=90&agent=&ver=7 deep link loads the suite ONCE with the filter; Show as table pages the filtered runs by 20', async () => {
    const calls = stubFetch(routes());
    const { w, router } = await open(ADMIN, '?range=90&agent=support-bot&ver=7');
    await flushPromises();
    const suiteCalls = calls.filter((c) => c.url.pathname === SUITE);
    expect(suiteCalls).toHaveLength(1);
    expect([suiteCalls[0]!.url.searchParams.get('range'), suiteCalls[0]!.url.searchParams.get('agent'), suiteCalls[0]!.url.searchParams.get('version')]).toEqual(['90', 'support-bot', '7']);
    expect(w.findAll('[data-ev-ver] option').map((o) => o.text())).toEqual(['support-bot · all versions', 'support-bot v7', 'support-bot v6', 'support-bot v5', 'support-bot v3']);
    await w.find('[data-ev-table]').trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.query).toEqual({ range: '90', agent: 'support-bot', ver: '7', tbl: '1' });
    const t = calls.filter((c) => c.url.pathname === `${SUITE}/runs` && c.url.searchParams.get('limit') === '20').at(-1)!.url.searchParams;
    expect([t.get('range'), t.get('agent'), t.get('version')]).toEqual(['90', 'support-bot', '7']);
    expect(w.find('[data-ev-table-count]').text()).toBe('25 of 46 runs · newest first'); // the stub ignores limit
    await w.findAll('[data-ev-range] button')[0]!.trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.query['range']).toBe('30');
    // picking a version writes agent and version together; "all versions" clears both
    await w.find('[data-ev-ver]').setValue('6');
    await flushPromises();
    expect([router.currentRoute.value.query['agent'], router.currentRoute.value.query['ver']]).toEqual(['support-bot', '6']);
    await w.find('[data-ev-ver]').setValue('');
    await flushPromises();
    expect([router.currentRoute.value.query['agent'], router.currentRoute.value.query['ver']]).toEqual([undefined, undefined]);
  });

  it('one suite load per navigation: no filter → 1 request; a hand-written ?ver= without agent gets the agent from the first answer', async () => {
    const calls = stubFetch(routes());
    const plain = (await open(ADMIN)).w;
    await flushPromises();
    expect(calls.filter((c) => c.url.pathname === SUITE)).toHaveLength(1);
    plain.unmount(); vi.unstubAllGlobals();
    const c2 = stubFetch(routes());
    const { router } = await open(ADMIN, '?ver=7');
    await flushPromises();
    expect(router.currentRoute.value.query).toEqual({ ver: '7', agent: 'support-bot' });
    expect(c2.filter((c) => c.url.pathname === SUITE).at(-1)!.url.searchParams.get('version')).toBe('7');
  });

  it('"Set just now" under a minute (eval surfaces only)', async () => {
    const s: EvalSuiteResponse = { ...supportSuite(), gateUpdatedAt: new Date(Date.now() - 3_000).toISOString(), gateUpdatedBy: 'Ana Lima <ana@example.org>' };
    stubFetch(routes(s));
    const { w } = await open(ADMIN);
    expect(w.find('[data-ev-set]').text()).toBe('Set just now by Ana Lima · the CI step fails when a run fails the gate');
  });

  it('no gate: the muted summary, "Runs are stored…", admin "Add a gate"; member: the note and no admin buttons', async () => {
    const s: EvalSuiteResponse = { ...supportSuite(), gate: null, gateUpdatedAt: null, gateUpdatedBy: null };
    stubFetch(routes(s));
    const a = (await open(ADMIN)).w;
    expect(a.find('[data-gate-summary]').text()).toBe('No gate — recorded only');
    expect(a.find('[data-ev-set]').text()).toBe('Runs are stored and charted; nothing fails CI.');
    expect(a.find('[data-ev-add-gate]').text()).toBe('Add a gate');
    a.unmount();
    const m = (await open(MEMBER)).w;
    expect(m.find('.member-note').text()).toBe('Admins edit gates and delete suites.');
    expect(m.find('[data-ev-add-gate]').exists()).toBe(false);
    expect(m.find('[data-ev-edit-gate]').exists()).toBe(false);
    expect(m.find('[data-ev-delete]').exists()).toBe(false);
  });

  it('cannot resolve: a baseline rule and a newest run without an agent id → the warning; no agent → the versions note', async () => {
    const s: EvalSuiteResponse = { ...supportSuite(), versions: [{ agentId: null, agentVersion: null, runs: 9, meanPassRate: 0.9, lastRunAt: new Date().toISOString(), scoreMeans: { recall_at_5: 0.84 } }] };
    stubFetch(routes(s));
    const { w } = await open(ADMIN);
    expect(w.find('[data-ev-noagent] strong').text()).toBe('The gate cannot resolve its baseline');
    expect(w.find('[data-ev-noagent] p').text()).toBe('The last run carried no agent id, so prod has nothing to point at. Post runs with agent set, or remove the baseline rule.');
    expect(w.find('[data-ev-noagent-versions]').text()).toBe('These runs carry no agent version (retrieval evals run no agent loop).');
    expect(w.find('[data-ev-ver]').exists()).toBe(false);
    expect(w.find('[data-ev-sub]').text()).not.toContain('agent');
  });

  it('loading: a 3-line block and an 8-row table; error: "Couldn\'t load this suite"; unknown suite: the 404 empty state', async () => {
    stubFetch({ [`GET ${SUITE}`]: () => new Promise(() => {}), [`GET ${SUITE}/runs`]: () => new Promise(() => {}) });
    const l = (await open(ADMIN)).w;
    expect(l.find('.skel-block').exists()).toBe(true);
    expect(l.findAll('.skel-row')).toHaveLength(8);
    l.unmount(); vi.unstubAllGlobals();
    stubFetch({ [`GET ${SUITE}`]: [500, { status: 500, code: 'INTERNAL', detail: 'x', requestId: 'r' }], [`GET ${SUITE}/runs`]: [500, { status: 500, code: 'INTERNAL' }] });
    const e = (await open(ADMIN)).w;
    expect(e.find('[data-problem] strong').text()).toBe("Couldn't load this suite");
    e.unmount(); vi.unstubAllGlobals();
    stubFetch({ ['GET /api/projects/support-bot/evals/ghost-suite']: [404, { status: 404, code: 'SUITE_NOT_FOUND', detail: 'no such eval suite in this project' }] });
    const n = (await mountApp(EvalSuitePage, { props: { me: ADMIN }, path: '/p/support-bot/evals/ghost-suite', pattern: '/p/:projectId/evals/:suite' })).w;
    expect(n.find('.a-crumbs').text()).toBe('Evalsghost-suite');
    expect(n.find('h1').text()).toBe('Not found');
    expect(n.find('[data-empty] strong').text()).toBe('No suite ghost-suite in this project');
    expect(n.find('[data-empty] p').text()).toBe('Suite names are case-sensitive. A suite appears when CI first posts a run with that name.');
    expect(n.find('[data-back]').text()).toBe('Back to evals');
    expect(n.find('[data-back]').attributes('href')).toBe('/p/support-bot/evals');
  });
});
