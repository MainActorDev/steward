/** The suites list (screen contract §20.2): populated in the server's order with the gate summary, verdict pills,
 *  pass rate, runs (30 d) and last run; the empty state with the CI snippet; loading, error, the member note, the
 *  "deleted" callout; a refetch error over a loaded list keeps the rows. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import type { Me } from '@/api/types';
import { lastDeleted } from '@/evals';
import ProjectEvals from '@/pages/ProjectEvals.vue';
import { mountApp, stubFetch } from './testMount';
import { suites } from './evalsSample';

vi.mock('vue-sonner', () => ({ toast: vi.fn() }));
const ADMIN: Me = { logins: true, actor: { kind: 'user', label: 'Ana Lima <ana@example.org>', role: 'admin' }, user: null };
const MEMBER: Me = { logins: true, actor: { kind: 'user', label: 'Rui Costa <rui@example.org>', role: 'member' }, user: null };
const LIST = '/api/projects/support-bot/evals';
const open = (me: Me) => mountApp(ProjectEvals, { props: { me }, path: '/p/support-bot/evals', pattern: '/p/:projectId/evals' });

describe('suites list (§20.2)', () => {
  afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = ''; lastDeleted.value = null; });

  it('populated: header, caption, columns and rows in the server order (last run first)', async () => {
    stubFetch({ [`GET ${LIST}`]: suites() });
    const { w } = await open(ADMIN);
    expect(w.find('.muted').text()).toBe('Suites posted by CI with steward-eval post, last run first');
    expect(w.find('caption').text()).toBe('Eval suites, last run first');
    expect(w.findAll('thead th').map((t) => t.text())).toEqual(['Suite', 'Gate', 'Last verdict', 'Pass rate', 'Runs (30 d)', 'Last run']);
    const rows = w.findAll('tbody tr');
    expect(rows.map((r) => r.attributes('data-suite'))).toEqual(['support-replies', 'triage-routing', 'refund-policy', 'retrieval-kb']);
    const first = rows[0]!.findAll('td').map((c) => c.text());
    expect(first.slice(0, 5)).toEqual(['support-replies', 'pass rate ≥ 90% · helpfulness ≥ 0.80 · vs prod on main: drop ≤ 5 pts, no new failures', 'Fail', '86%', '46']);
    expect(rows[0]!.find('[data-gate-summary]').attributes('title')).toBe('pass rate ≥ 90% · helpfulness ≥ 0.80 · vs prod on main: drop ≤ 5 pts, no new failures');
    expect(rows[0]!.findAll('[data-gate-summary] .mono').map((m) => m.text())).toEqual(['prod', 'main']);
    expect(rows[0]!.find('[data-status]').attributes('data-status')).toBe('error');
    expect(rows[1]!.findAll('td')[3]!.text()).toBe('90.3%'); // the sketch's triage-routing: Fail at 90.3 %, 218 runs
    expect(rows[1]!.findAll('td')[4]!.text()).toBe('218');
    expect(rows[3]!.findAll('td')[1]!.text()).toBe('No gate — recorded only');
    expect(rows[3]!.find('[data-gate-summary] .muted').exists()).toBe(true);
    expect(rows[3]!.findAll('td')[2]!.text()).toBe('No gate');
    expect(rows[0]!.find('a').attributes('href')).toBe('/p/support-bot/evals/support-replies');
    expect(w.find('.member-note').exists()).toBe(false);
  });

  it('member: the member note; nothing else changes (members read everything)', async () => {
    stubFetch({ [`GET ${LIST}`]: suites() });
    const { w } = await open(MEMBER);
    expect(w.find('.member-note').text()).toBe('Admins edit gates and delete suites.');
    expect(w.findAll('tbody tr')).toHaveLength(4);
  });

  it('a row opens the suite page; the suite name is the link', async () => {
    stubFetch({ [`GET ${LIST}`]: suites() });
    const { w, router } = await open(ADMIN);
    await w.findAll('tbody tr')[2]!.trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.fullPath).toBe('/p/support-bot/evals/refund-policy');
  });

  it('empty: what a suite is, the CI snippet, Copy command and the docs link; the other subtitle', async () => {
    stubFetch({ [`GET ${LIST}`]: { suites: [] } });
    const { w } = await open(ADMIN);
    expect(w.find('[data-empty] strong').text()).toBe('No eval suites yet');
    expect(w.find('[data-empty] p').text()).toBe('A suite is a named set of test cases your CI runs against an agent. Each run posts its results here; a gate can then pass or fail the CI job.');
    expect(w.find('[data-ev-snippet]').text()).toBe('# CI step, after your eval script wrote eval-results.json\nnpx --no -- steward-eval post eval-results.json --junit junit.xml\n# env: STEWARD_CONSOLE_URL, STEWARD_CONSOLE_KEY (a key of scope evals)');
    expect(w.find('[data-ev-snippet]').attributes('aria-label')).toBe('CI snippet');
    expect(w.find('[data-copy]').attributes('aria-label')).toBe('Copy command');
    expect(w.find('[data-docs]').text()).toBe('docs/console.md, Evals and CI gates');
    expect(w.find('.muted').text()).toBe('Test-case suites run by CI, and the gates that pass or fail them');
    expect(w.find('table').exists()).toBe(false);
  });

  it('loading: a 4-row skeleton; error: the problem block with Retry', async () => {
    stubFetch({ [`GET ${LIST}`]: () => new Promise(() => {}) });
    const l = (await open(ADMIN)).w;
    expect(l.findAll('.skel-row')).toHaveLength(4);
    l.unmount(); vi.unstubAllGlobals();
    stubFetch({ [`GET ${LIST}`]: [500, { status: 500, code: 'INTERNAL', detail: 'x', requestId: 'req-8e20b4' }] });
    const e = (await open(ADMIN)).w;
    expect(e.find('[data-problem] strong').text()).toBe("Couldn't load eval suites");
    expect(e.find('[data-problem]').text()).toContain('500 INTERNAL');
    expect(e.find('[data-problem]').text()).toContain('req-8e20b4');
    expect(e.find('[data-problem] button').text()).toBe('Retry');
  });

  it('a failed refetch over a loaded list keeps the rows (as Runs)', async () => {
    let fail = false;
    stubFetch({ [`GET ${LIST}`]: () => (fail ? [503, { status: 503, code: 'DB_BUSY', detail: 'busy' }] : suites()) });
    const { w, qc } = await open(ADMIN);
    fail = true;
    await qc.refetchQueries({ queryKey: ['evals', 'support-bot'] });
    await flushPromises();
    expect(w.findAll('tbody tr')).toHaveLength(4);
    expect(w.find('[data-problem]').exists()).toBe(false);
  });

  it('deleted (§20.6): the info callout above the list, on the deleted suite\'s project only', async () => {
    const rest = suites();
    rest.suites.shift();
    stubFetch({ [`GET ${LIST}`]: rest });
    lastDeleted.value = { pid: 'support-bot', suite: 'support-replies', runs: 46, approxCases: 9_200 };
    const { w } = await open(ADMIN);
    expect(w.find('[data-ev-deleted]').attributes('role')).toBe('status');
    expect(w.find('[data-ev-deleted] strong').text()).toBe('Suite support-replies deleted');
    expect(w.find('[data-ev-deleted] p').text()).toBe('Its 46 runs are gone from every list; about 9,200 case rows are removed in the background.');
    expect(w.findAll('tbody tr')).toHaveLength(3);
    w.unmount();
    lastDeleted.value = { pid: 'other', suite: 'x', runs: 1, approxCases: 10 };
    const o = (await open(ADMIN)).w;
    expect(o.find('[data-ev-deleted]').exists()).toBe(false);
  });
});
