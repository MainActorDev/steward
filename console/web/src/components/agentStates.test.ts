/** Chunk D's loading / error audit (screen contract §19.3, §19.8, §19.13 item 8): the states the earlier chunks built
 *  but did not test — the agent page's busy callout over the kept answer, History's loading and error, the version
 *  diff's loading, the create dialog's source-version loading and error. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import type { Me } from '@/api/types';
import AgentPage from '@/pages/AgentPage.vue';
import AgentVersionPage from '@/pages/AgentVersionPage.vue';
import { mountApp, stubFetch } from './testMount';
import { sbVersion, supportBot } from './agentsSample';

vi.mock('vue-sonner', () => ({ toast: vi.fn() }));
const SB = '/api/projects/support-bot/agents/support-bot';
const ADMIN: Me = { logins: true, actor: { kind: 'user', label: 'Ana Lima <ana@example.org>', role: 'admin' }, user: null };
const never = () => new Promise(() => {});
const busy = () => new Response(JSON.stringify({ status: 503, code: 'DB_BUSY', detail: 'busy' }), { status: 503, headers: { 'content-type': 'application/problem+json', 'retry-after': '2' } });

describe('agents loading and error states (chunk D audit)', () => {
  afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = ''; });

  it('agent page: a 503 on a refetch keeps the versions under the "database busy" callout', async () => {
    let fail = false;
    vi.stubGlobal('fetch', vi.fn(async () => (fail ? busy() : new Response(JSON.stringify(supportBot()), { status: 200, headers: { 'content-type': 'application/json' } }))));
    const { w, qc } = await mountApp(AgentPage, { props: { me: ADMIN }, path: '/p/support-bot/agents/support-bot', pattern: '/p/:projectId/agents/:agentId' });
    fail = true;
    await qc.refetchQueries({ queryKey: ['agent', 'support-bot', 'support-bot'] });
    await flushPromises();
    expect(w.find('[data-ag-busy] strong').text()).toBe('The database is busy (503 DB_BUSY)');
    expect(w.find('[data-ag-busy] p').text()).toMatch(/^Showing the list from \d+ s ago\. The Console retries by itself; creating versions and moving aliases may fail until it recovers\.$/);
    expect(w.findAll('[data-table=versions] tbody tr')).toHaveLength(7);
  });

  it('History: loading rows under the alias chips, then the problem block on an error', async () => {
    stubFetch({ [`GET ${SB}`]: supportBot(), [`GET ${SB}/aliases/*`]: never });
    const l = (await mountApp(AgentPage, { props: { me: ADMIN }, path: '/p/support-bot/agents/support-bot?tab=history', pattern: '/p/:projectId/agents/:agentId' })).w;
    expect(l.findAll('[data-hist-alias]')).toHaveLength(2);
    expect(l.findAll('.skel-row')).toHaveLength(3);
    l.unmount(); vi.unstubAllGlobals();
    stubFetch({ [`GET ${SB}`]: supportBot(), [`GET ${SB}/aliases/*`]: [500, { status: 500, code: 'INTERNAL', detail: 'x', requestId: 'r' }] });
    const e = (await mountApp(AgentPage, { props: { me: ADMIN }, path: '/p/support-bot/agents/support-bot?tab=history', pattern: '/p/:projectId/agents/:agentId' })).w;
    expect(e.find('[data-problem] strong').text()).toBe("Couldn't load this agent");
    expect(e.find('[data-problem] button').text()).toBe('Retry');
  });

  it('diff: the skeleton until both versions answer; a failed compared read shows "Couldn\'t load this version"', async () => {
    stubFetch({ [`GET ${SB}/versions/7`]: sbVersion(7), [`GET ${SB}/versions/6`]: never, [`GET ${SB}`]: supportBot() });
    const l = (await mountApp(AgentVersionPage, { props: { me: ADMIN }, path: '/p/support-bot/agents/support-bot/versions/7?compare=6', pattern: '/p/:projectId/agents/:agentId/versions/:version' })).w;
    expect(l.find('[data-diff]').exists()).toBe(false);
    expect(l.find('.skel-block[aria-busy=true]').exists()).toBe(true);
    l.unmount(); vi.unstubAllGlobals();
    stubFetch({ [`GET ${SB}/versions/7`]: sbVersion(7), [`GET ${SB}/versions/6`]: [500, { status: 500, code: 'INTERNAL', detail: 'x', requestId: 'r' }], [`GET ${SB}`]: supportBot() });
    const e = (await mountApp(AgentVersionPage, { props: { me: ADMIN }, path: '/p/support-bot/agents/support-bot/versions/7?compare=6', pattern: '/p/:projectId/agents/:agentId/versions/:version' })).w;
    expect(e.find('[data-problem] strong').text()).toBe("Couldn't load this version");
  });

  it('create dialog: its source version loading (Save off), then a failed read as the problem block', async () => {
    stubFetch({ [`GET ${SB}`]: supportBot(), [`GET ${SB}/versions/7`]: never });
    const l = (await mountApp(AgentPage, { props: { me: ADMIN }, path: '/p/support-bot/agents/support-bot', pattern: '/p/:projectId/agents/:agentId' })).w;
    await l.find('[data-create-version]').trigger('click');
    await flushPromises();
    expect(document.querySelector('[data-create-form]')).toBeNull();
    expect(document.querySelector<HTMLButtonElement>('[data-create-save]')!.disabled).toBe(true);
    l.unmount(); vi.unstubAllGlobals(); document.body.innerHTML = '';
    stubFetch({ [`GET ${SB}`]: supportBot(), [`GET ${SB}/versions/7`]: [500, { status: 500, code: 'INTERNAL', detail: 'x', requestId: 'r' }] });
    const e = (await mountApp(AgentPage, { props: { me: ADMIN }, path: '/p/support-bot/agents/support-bot', pattern: '/p/:projectId/agents/:agentId' })).w;
    await e.find('[data-create-version]').trigger('click');
    await flushPromises();
    expect(document.querySelector('[data-dialog] [data-problem] strong')!.textContent).toBe("Couldn't load this version");
  });
});
