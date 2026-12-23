/** G3 for stage 7.3 chunk A (owner pick A1; screen contract §19.1–19.2): the agents list in each state against a
 *  stubbed API. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import type { Me } from '@/api/types';
import ProjectAgents from '@/pages/ProjectAgents.vue';
import { mountApp, stubFetch } from './testMount';
import { LIST, listAnswer } from './agentsSample';

const P = '/api/projects/support-bot';
const ADMIN: Me = { logins: true, actor: { kind: 'user', label: 'Ana Lima <ana@example.org>', role: 'admin' }, user: null };
const MEMBER: Me = { logins: true, actor: { kind: 'user', label: 'Mo <mo@example.org>', role: 'member' }, user: null };

describe('Agents list (A1, §19.2)', () => {
  afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = ''; });
  const open = (me: Me) => mountApp(ProjectAgents, { props: { me }, path: '/p/support-bot/agents', pattern: '/p/:projectId/agents' });

  it('lists the versioned agents in the server order (last change first) with alias pills, latest version and last change', async () => {
    stubFetch({ [`GET ${P}/agents`]: listAnswer() });
    const { w } = await open(ADMIN);
    expect(w.find('h1').text()).toBe('Agents');
    expect(w.find('.a-sub').text()).toBe('Versioned prompts and configs; apps load one through an alias');
    expect(w.find('caption').text()).toBe('Agents, last change first');
    expect(w.findAll('thead th').map((t) => t.text())).toEqual(['Agent', 'Aliases', 'Latest', 'Last change']);
    const rows = w.findAll('[data-table=agents] tbody tr');
    expect(rows.map((r) => r.attributes('data-agent'))).toEqual(['triage', 'support-bot', 'refund-agent', 'order-status']);
    const sb = rows[1]!;
    expect(sb.find('td a').text()).toBe('support-bot');
    expect(sb.find('td a').attributes('href')).toBe('/p/support-bot/agents/support-bot');
    const pills = sb.findAll('[data-alias]');
    expect(pills.map((p) => p.text())).toEqual(['prod→v7', 'staging→v7']);
    expect(pills[0]!.attributes('href')).toBe('/p/support-bot/agents/support-bot/versions/7');
    expect(pills[0]!.attributes('title')).toBe('prod points at v7');
    expect(sb.find('td.num').text()).toBe('v7');
    // the actor as the 6.3 web shows approvers: the name, the full label in the title
    expect(sb.find('[data-last-change]').text()).toBe('2 h ago · Ana Lima');
    expect(sb.find('[data-last-change]').attributes('title')).toContain('Ana Lima <ana@example.org>');
    expect(rows[0]!.find('[data-last-change]').text()).toBe('40 min ago · Ana Lima');
    expect(rows[3]!.find('.ag-c-al').text()).toBe('no aliases');
  });

  it('shows at most 3 alias pills, then "+N" with the rest in the title', async () => {
    const many = { ...LIST[1]!, aliases: ['a', 'b', 'c', 'd', 'e'].map((x, i) => ({ alias: x, version: 7 - i, movedAt: LIST[1]!.lastChangeAt, movedBy: 'Ana Lima <ana@example.org>' })) };
    stubFetch({ [`GET ${P}/agents`]: listAnswer([many]) });
    const { w } = await open(ADMIN);
    expect(w.findAll('[data-alias]')).toHaveLength(3);
    const more = w.find('.ag-pills .muted');
    expect(more.text()).toBe('+2');
    expect(more.attributes('title')).toBe('d → v4, e → v3');
  });

  it('a row opens the agent page (click and Enter)', async () => {
    stubFetch({ [`GET ${P}/agents`]: listAnswer() });
    const { w, router } = await open(ADMIN);
    await w.findAll('[data-table=agents] tbody tr')[2]!.trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.fullPath).toBe('/p/support-bot/agents/refund-agent');
    await router.push('/p/support-bot/agents');
    await w.findAll('[data-table=agents] tbody tr')[0]!.trigger('keydown', { key: 'Enter' });
    await flushPromises();
    expect(router.currentRoute.value.fullPath).toBe('/p/support-bot/agents/triage');
  });

  it('empty: "No agents yet" with the agentLoader hint and the docs link; members read "Ask an admin to create one."', async () => {
    stubFetch({ [`GET ${P}/agents`]: listAnswer([]) });
    const { w } = await open(ADMIN);
    const e = w.find('[data-empty]');
    expect(e.find('strong').text()).toBe('No agents yet');
    expect(e.find('p').text()).toBe('An app loads a version through an alias with agentLoader({ agentId, alias }); see docs/console.md, Agent versions.');
    expect(e.find('[data-docs]').attributes('href')).toMatch(/docs\/console\.md#agent-versions$/);
    expect(e.text()).not.toContain('Ask an admin');
    w.unmount();
    const m = (await open(MEMBER)).w;
    expect(m.find('[data-empty]').text()).toContain('Ask an admin to create one.');
  });

  it('member view: the member note under the header', async () => {
    stubFetch({ [`GET ${P}/agents`]: listAnswer() });
    const m = (await open(MEMBER)).w;
    expect(m.find('[data-member-note]').text()).toBe('Admins create versions and move aliases.');
    m.unmount();
    const a = (await open(ADMIN)).w;
    expect(a.find('[data-member-note]').exists()).toBe(false);
  });

  it('loading: a 4-row skeleton table', async () => {
    stubFetch({ [`GET ${P}/agents`]: () => new Promise(() => {}) });
    const { w } = await open(ADMIN);
    expect(w.findAll('.skel-row')).toHaveLength(4);
  });

  it('error: the problem block "Couldn\'t load agents" with the code, request id and Retry; a first-load 503 says "Retry after 2 s"', async () => {
    let n = 0;
    stubFetch({ [`GET ${P}/agents`]: () => (++n === 1 ? [500, { status: 500, code: 'INTERNAL', detail: 'The Console answered with an error.', requestId: 'req-7a31c2' }] : listAnswer()) });
    const { w } = await open(ADMIN);
    const p = w.find('[data-problem]');
    expect(p.find('strong').text()).toBe("Couldn't load agents");
    expect(p.text()).toContain('500 INTERNAL');
    expect(p.text()).toContain('request req-7a31c2');
    await p.find('button').trigger('click');
    await flushPromises();
    expect(w.findAll('[data-table=agents] tbody tr')).toHaveLength(4);
    w.unmount();

    vi.unstubAllGlobals();
    const f = vi.fn(async () => new Response(JSON.stringify({ status: 503, code: 'DB_BUSY', detail: 'the database is busy; retry shortly' }), { status: 503, headers: { 'content-type': 'application/problem+json', 'retry-after': '2' } }));
    vi.stubGlobal('fetch', f);
    const b = (await open(ADMIN)).w;
    expect(b.find('[data-problem]').text()).toContain('Retry after 2 s');
    expect(b.find('[data-ag-busy]').exists()).toBe(false);
  });

  it('database busy over the last list: the warning callout above the kept table', async () => {
    let busy = false;
    vi.stubGlobal('fetch', vi.fn(async () => (busy
      ? new Response(JSON.stringify({ status: 503, code: 'DB_BUSY', detail: 'busy' }), { status: 503, headers: { 'content-type': 'application/problem+json', 'retry-after': '2' } })
      : new Response(JSON.stringify(listAnswer()), { status: 200, headers: { 'content-type': 'application/json' } }))));
    const { w, qc } = await open(ADMIN);
    busy = true;
    await qc.refetchQueries({ queryKey: ['agents', 'support-bot'] });
    await flushPromises();
    const c = w.find('[data-ag-busy]');
    expect(c.find('strong').text()).toBe('The database is busy (503 DB_BUSY)');
    expect(c.find('p').text()).toMatch(/^Showing the list from \d+ s ago\. The Console retries by itself; creating versions and moving aliases may fail until it recovers\.$/);
    expect(w.findAll('[data-table=agents] tbody tr')).toHaveLength(4);
  });
});
