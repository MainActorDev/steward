/** G3 for stage 7.3 chunk A (owner pick A1; screen contract §19.3, §19.4, §19.8, §19.9): the agent page shell and its
 *  three tabs against a stubbed API. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import type { Me } from '@/api/types';
import AgentPage from '@/pages/AgentPage.vue';
import { mountApp, stubFetch } from './testMount';
import { orderStatus, prodMoves, supportBot, triagePage } from './agentsSample';

const P = '/api/projects/support-bot';
const SB = `${P}/agents/support-bot`;
const ADMIN: Me = { logins: true, actor: { kind: 'user', label: 'Ana Lima <ana@example.org>', role: 'admin' }, user: null };
const MEMBER: Me = { logins: true, actor: { kind: 'user', label: 'Mo <mo@example.org>', role: 'member' }, user: null };
const open = (me: Me, path = '/p/support-bot/agents/support-bot') => mountApp(AgentPage, { props: { me }, path, pattern: '/p/:projectId/agents/:agentId' });

describe('Agent page (A1, §19.3)', () => {
  afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = ''; });

  it('crumbs, header, tabs with counts, and the Versions table newest first with E1 last run', async () => {
    const calls = stubFetch({ [`GET ${SB}`]: supportBot() });
    const { w } = await open(ADMIN);
    expect(calls[0]!.url.pathname + calls[0]!.url.search).toBe(SB);
    const crumbs = w.find('nav.a-crumbs');
    expect(crumbs.text()).toBe('Agentssupport-bot');
    expect(crumbs.find('a').attributes('href')).toBe('/p/support-bot/agents');
    expect(w.find('h1').text()).toBe('support-bot');
    expect(w.find('.a-sub').text()).toBe('Latest v7 · agent created 27 d ago Runs of this agent');
    expect(w.find('[data-runs-of-agent]').attributes('href')).toBe('/p/support-bot/runs?agent=support-bot');
    const tabs = w.findAll('[role=tab]');
    expect(tabs.map((t) => t.text())).toEqual(['Versions 7', 'Aliases 2', 'History']);
    expect(tabs.map((t) => t.attributes('aria-selected'))).toEqual(['true', 'false', 'false']);
    expect(tabs[1]!.attributes('href')).toBe('/p/support-bot/agents/support-bot?tab=aliases');
    expect(w.find('[role=tabpanel]').attributes('aria-labelledby')).toBe('ag-t-versions');
    expect(w.find('caption').text()).toBe('Versions of support-bot, newest first');
    expect(w.findAll('[data-table=versions] thead th').map((t) => t.text())).toEqual(['Version', 'Note', 'Aliases', 'Last eval', 'Created', 'Last run', 'Size']); // 8.3 E8 after Aliases (evals.js:426)
    const rows = w.findAll('[data-table=versions] tbody tr');
    expect(rows.map((r) => r.attributes('data-version'))).toEqual(['7', '6', '5', '4', '3', '2', '1']);
    const v7 = rows[0]!;
    expect(v7.find('a').text()).toBe('v7');
    expect(v7.find('a').attributes('href')).toBe('/p/support-bot/agents/support-bot/versions/7');
    expect(v7.find('.ag-c-note .trunc').attributes('title')).toBe("Answer in the customer's language; look up the order first");
    expect(v7.findAll('[data-alias]').map((x) => x.text())).toEqual(['prod', 'staging']);
    expect(v7.find('[data-created]').text()).toBe('2 h ago · Ana Lima');
    expect(v7.find('[data-created]').attributes('title')).toContain('Ana Lima <ana@example.org>');
    expect(v7.find('[data-last-run]').text()).toBe('last run 3 min ago');
    expect(rows[1]!.find('[data-last-run]').text()).toBe('last run 2 h ago');
    expect(v7.find('td.num').text()).toBe('698 B');
    expect(w.find('[data-ver-count]').text()).toBe('7 of 7 · newest first');
    expect(w.find('[data-ver-more]').exists()).toBe(false);
  });

  it('a version row opens the version page', async () => {
    stubFetch({ [`GET ${SB}`]: supportBot() });
    const { w, router } = await open(ADMIN);
    await w.findAll('[data-table=versions] tbody tr')[1]!.trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.fullPath).toBe('/p/support-bot/agents/support-bot/versions/6');
  });

  it('a version with more than 2 aliases shows 2 pills then "+N" with the rest in the title; none shows nothing', async () => {
    const a = supportBot();
    a.versions[0]!.aliases = ['canary', 'prod', 'qa', 'staging'];
    stubFetch({ [`GET ${SB}`]: a });
    const { w } = await open(ADMIN);
    const rows = w.findAll('[data-table=versions] tbody tr');
    expect(rows[0]!.findAll('[data-alias]').map((x) => x.text())).toEqual(['canary', 'prod']);
    expect(rows[0]!.find('.ag-c-al .muted').text()).toBe('+2');
    expect(rows[0]!.find('.ag-c-al .muted').attributes('title')).toBe('qa, staging');
    expect(rows[1]!.find('.ag-c-al').text()).toBe('');
  });

  it('312 versions: "50 of 312", Load more asks for ?before=<next> and appends; the total is never the page length', async () => {
    const calls = stubFetch({ [`GET ${P}/agents/triage`]: (u: URL) => triagePage(u.searchParams.get('before') ? Number(u.searchParams.get('before')) : null) });
    const { w } = await open(ADMIN, '/p/support-bot/agents/triage');
    expect(w.findAll('[role=tab]')[0]!.text()).toBe('Versions 312');
    expect(w.find('[data-ver-count]').text()).toBe('50 of 312 · newest first');
    await w.find('[data-ver-more]').trigger('click');
    await flushPromises();
    expect(calls.at(-1)!.url.search).toBe('?before=263');
    const rows = w.findAll('[data-table=versions] tbody tr');
    expect(rows).toHaveLength(100);
    expect(rows[50]!.attributes('data-version')).toBe('262');
    expect(w.find('[data-ver-count]').text()).toBe('100 of 312 · newest first');
  });

  it('E1: a version with no run inside the span retention reads "no runs in the last 365 d" (muted)', async () => {
    stubFetch({ [`GET ${P}/agents/order-status`]: orderStatus() });
    const { w } = await open(ADMIN, '/p/support-bot/agents/order-status');
    const c = w.find('[data-last-run]');
    expect(c.text()).toBe('no runs in the last 365 d');
    expect(c.classes()).toContain('muted');
  });

  it('member view: the member note; the tabs and History links stay', async () => {
    stubFetch({ [`GET ${SB}`]: supportBot() });
    const { w } = await open(MEMBER, '/p/support-bot/agents/support-bot?tab=aliases');
    expect(w.find('[data-member-note]').text()).toBe('Admins create versions and move aliases.');
    expect(w.findAll('[data-history-link]')).toHaveLength(2);
    expect(w.find('[data-alias-count]').exists()).toBe(false);
  });

  it('loading: header, a 3-line skeleton and a 6-row skeleton table; error: "Couldn\'t load this agent" + Retry', async () => {
    stubFetch({ [`GET ${SB}`]: () => new Promise(() => {}) });
    const l = (await open(ADMIN)).w;
    expect(l.find('h1').text()).toBe('support-bot');
    expect(l.findAll('.skel-row')).toHaveLength(6);
    l.unmount();
    vi.unstubAllGlobals();
    stubFetch({ [`GET ${SB}`]: [500, { status: 500, code: 'INTERNAL', detail: 'The Console answered with an error.', requestId: 'req-1' }] });
    const e = (await open(ADMIN)).w;
    expect(e.find('[data-problem] strong').text()).toBe("Couldn't load this agent");
    expect(e.find('[data-problem]').text()).toContain('500 INTERNAL');
    expect(e.find('[role=tablist]').exists()).toBe(false);
  });

  it('unknown agent (404 AGENT_NOT_FOUND): crumb, "Not found", the empty state and "Back to agents"', async () => {
    stubFetch({ [`GET ${P}/agents/ghost`]: [404, { status: 404, code: 'AGENT_NOT_FOUND', detail: 'no such agent in this project' }] });
    const { w } = await open(ADMIN, '/p/support-bot/agents/ghost');
    expect(w.find('nav.a-crumbs').text()).toBe('Agentsghost');
    expect(w.find('h1').text()).toBe('Not found');
    expect(w.find('[data-empty] strong').text()).toBe('No agent ghost in this project');
    expect(w.find('[data-empty] p').text()).toBe('Agent ids are case-sensitive; check the link.');
    expect(w.find('[data-back]').text()).toBe('Back to agents');
    expect(w.find('[data-back]').attributes('href')).toBe('/p/support-bot/agents');
  });
});

describe('Agent page, Aliases tab (A1, §19.4)', () => {
  afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = ''; });

  it('lists the aliases with version link, moved, History link; the admin foot counts "2 of 20 aliases"', async () => {
    stubFetch({ [`GET ${SB}`]: supportBot() });
    const { w } = await open(ADMIN, '/p/support-bot/agents/support-bot?tab=aliases');
    expect(w.findAll('[role=tab]').map((t) => t.attributes('aria-selected'))).toEqual(['false', 'true', 'false']);
    expect(w.find('caption').text()).toBe('Aliases of support-bot');
    expect(w.findAll('[data-table=aliases] thead th').map((t) => t.text())).toEqual(['Alias', 'Version', 'Moved', 'Actions']);
    const rows = w.findAll('[data-table=aliases] tbody tr');
    expect(rows.map((r) => r.attributes('data-alias-row'))).toEqual(['prod', 'staging']);
    expect(rows[0]!.findAll('td')[1]!.find('a').attributes('href')).toBe('/p/support-bot/agents/support-bot/versions/7');
    expect(rows[0]!.find('[data-moved]').text()).toBe('2 h ago · Ana Lima');
    expect(rows[0]!.find('[data-history-link]').attributes('href')).toBe('/p/support-bot/agents/support-bot?tab=history&alias=prod');
    expect(w.find('[data-alias-count]').text()).toBe('2 of 20 aliases');
  });

  it('empty: "No aliases yet" / "Point one at a version to let apps load it."', async () => {
    stubFetch({ [`GET ${P}/agents/order-status`]: orderStatus() });
    const { w } = await open(ADMIN, '/p/support-bot/agents/order-status?tab=aliases');
    expect(w.find('[data-empty] strong').text()).toBe('No aliases yet');
    expect(w.find('[data-empty] p').text()).toBe('Point one at a version to let apps load it.');
  });
});

describe('Agent page, History tab (A1, §19.8)', () => {
  afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = ''; });

  it('no alias in the URL = the first alias; the moves newest first with "created → v1" and the "moved back" pill', async () => {
    const calls = stubFetch({ [`GET ${SB}`]: supportBot(), [`GET ${SB}/aliases/prod/moves`]: { total: 8, moves: prodMoves(), next: null } });
    const { w } = await open(ADMIN, '/p/support-bot/agents/support-bot?tab=history');
    expect(calls.map((c) => c.url.pathname)).toContain(`${SB}/aliases/prod/moves`);
    const chips = w.findAll('[data-hist-alias]');
    expect(chips.map((c) => c.text())).toEqual(['prod', 'staging']);
    expect(chips.map((c) => c.attributes('aria-current') ?? null)).toEqual(['true', null]);
    expect(chips[1]!.attributes('href')).toBe('/p/support-bot/agents/support-bot?tab=history&alias=staging');
    expect(w.find('caption').text()).toBe('Moves of prod, newest first');
    expect(w.findAll('[data-table=alias-moves] thead th').map((t) => t.text())).toEqual(['Move', 'By', 'When']);
    const rows = w.findAll('[data-table=alias-moves] tbody tr');
    expect(rows.map((r) => r.find('.ag-c-move').text())).toEqual(['v6 → v7', 'v7 → v6moved back', 'v6 → v7', 'v5 → v6', 'v3 → v5', 'v2 → v3', 'v1 → v2', 'created → v1']);
    expect(rows[1]!.find('[data-moved-back]').classes()).toEqual(expect.arrayContaining(['pill', 'pill-neutral']));
    // F5: a forward move to a version the alias held before (v6 → v7) carries no pill — the server's movedBack is the source
    expect(rows[0]!.find('[data-moved-back]').exists()).toBe(false);
    expect(rows[1]!.findAll('td')[1]!.text()).toBe('Rui Costa');
    expect(rows[1]!.findAll('td')[2]!.text()).toBe('1 d ago');
    expect(rows[0]!.find('a').attributes('href')).toBe('/p/support-bot/agents/support-bot/versions/7');
    expect(w.find('[data-hist-count]').text()).toBe('8 moves · newest first');
    expect(w.find('[data-hist-more]').exists()).toBe(false);
  });

  it('?alias=staging reads staging; Load more asks with the cursor and appends', async () => {
    const page1 = { total: 8, moves: prodMoves().slice(0, 4), next: 'cur-1' };
    const page2 = { total: 8, moves: prodMoves().slice(4), next: null };
    const calls = stubFetch({ [`GET ${SB}`]: supportBot(), [`GET ${SB}/aliases/staging/moves`]: (u: URL) => (u.searchParams.get('cursor') === 'cur-1' ? page2 : page1) });
    const { w } = await open(ADMIN, '/p/support-bot/agents/support-bot?tab=history&alias=staging');
    expect(w.find('caption').text()).toBe('Moves of staging, newest first');
    expect(w.find('[data-hist-count]').text()).toBe('8 moves · newest first'); // the total, not the 4 loaded (D6)
    await w.find('[data-hist-more]').trigger('click');
    await flushPromises();
    expect(calls.at(-1)!.url.search).toBe('?cursor=cur-1');
    expect(w.findAll('[data-table=alias-moves] tbody tr')).toHaveLength(8);
    expect(w.find('[data-hist-more]').exists()).toBe(false);
  });

  it('no aliases: "No moves yet. …" and no moves read', async () => {
    const calls = stubFetch({ [`GET ${P}/agents/order-status`]: orderStatus() });
    const { w } = await open(ADMIN, '/p/support-bot/agents/order-status?tab=history');
    expect(w.find('[data-hist-empty]').text()).toBe('No moves yet. Each move of an alias is kept here for as long as the agent exists.');
    expect(calls.some((c) => c.url.pathname.includes('/moves'))).toBe(false);
  });
});
