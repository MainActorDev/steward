/** G3 for stage 7.3 chunk B (owner pick A1; screen contract §19.5, §19.6, §19.9, §19.11 E2): the version page from
 *  the single version read, the diff (pickers paging through every version, typed number, identical, too large), the
 *  not-found deep links and "Copy config as JSON". */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import { toast } from 'vue-sonner';
import type { Me } from '@/api/types';
import AgentVersionPage from '@/pages/AgentVersionPage.vue';
import { mountApp, stubFetch } from './testMount';
import { sbConfig, sbVersion, supportBot, triagePage } from './agentsSample';

vi.mock('vue-sonner', () => ({ toast: vi.fn() }));
const P = '/api/projects/support-bot';
const SB = `${P}/agents/support-bot`;
const ADMIN: Me = { logins: true, actor: { kind: 'user', label: 'Ana Lima <ana@example.org>', role: 'admin' }, user: null };
const MEMBER: Me = { logins: true, actor: { kind: 'user', label: 'Mo <mo@example.org>', role: 'member' }, user: null };
const open = (me: Me, path: string) => mountApp(AgentVersionPage, { props: { me }, path, pattern: '/p/:projectId/agents/:agentId/versions/:version' });
const versions = (map: Record<number, unknown> = {}) => (u: URL) => {
  const v = Number(u.pathname.split('/').pop());
  return map[v] ?? (v >= 1 && v <= 7 ? sbVersion(v) : [404, { status: 404, code: 'VERSION_NOT_FOUND', detail: 'no such version of this agent', latestVersion: 7 }]);
};

describe('Version page (A1, §19.5)', () => {
  afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = ''; });

  it('a deep link reads only the version: crumbs, title, note, actions, facts with E1, the prompt verbatim, tools and params', async () => {
    const calls = stubFetch({ [`GET ${SB}/versions/*`]: versions() });
    const { w } = await open(ADMIN, '/p/support-bot/agents/support-bot/versions/7');
    expect(calls.map((c) => c.url.pathname)).toEqual([`${SB}/versions/7`]);
    const crumbs = w.find('nav.a-crumbs');
    expect(crumbs.text()).toBe('Agentssupport-botv7');
    expect(crumbs.findAll('a').map((a) => a.attributes('href'))).toEqual(['/p/support-bot/agents', '/p/support-bot/agents/support-bot']);
    expect(w.find('h1').text()).toBe('support-bot v7');
    expect(w.find('[data-version-note]').text()).toBe("Answer in the customer's language; look up the order first");
    const acts = w.find('[data-version-actions]');
    expect(acts.findAll('button, a').map((b) => b.text())).toEqual(['Create version from this', 'Compare with…', 'Runs on this version', 'Copy config as JSON']);
    expect(w.find('[data-compare]').attributes('href')).toBe('/p/support-bot/agents/support-bot/versions/7?compare=6');
    expect(w.find('[data-runs-on-version]').attributes('href')).toBe('/p/support-bot/runs?agent=support-bot&ver=7');
    const facts = w.findAll('[data-facts] .kv').map((k) => [k.find('dt').text(), k.find('dd').text()]);
    expect(facts).toEqual([
      ['Created', '2 h ago · Ana Lima'], ['Note', "Answer in the customer's language; look up the order first"], ['Aliases', 'prodstaging'],
      ['Last eval', 'no eval runs on main'], ['Model', 'claude-sonnet-4-5'], ['Size · hash', '698 B · 77777777'], ['Last run', 'last run 3 min ago'],
    ]);
    expect(w.findAll('h2.ag-h3').map((h) => h.text())).toEqual(['System prompt · verbatim, 7 lines', 'Tools · the allow-list', 'Params']);
    const pre = w.find('[data-prompt]');
    expect(pre.element.tagName).toBe('PRE');
    expect(pre.text()).toBe(sbConfig(7).systemPrompt);
    expect(pre.attributes('aria-label')).toBe('System prompt of v7');
    expect(pre.attributes('tabindex')).toBe('0');
    expect(w.findAll('[data-tools] li').map((l) => l.text())).toEqual(['lookup_order', 'search_kb']);
    expect(w.findAll('[data-table=params] tbody tr').map((r) => r.findAll('td').map((d) => d.text()))).toEqual([['locale_fallback', '"en"'], ['temperature', '0.2']]);
  });

  it('a prompt is never rendered: markup shows as text', async () => {
    const html = '<img src=x onerror="alert(1)"><b>bold</b> **md**';
    stubFetch({ [`GET ${SB}/versions/*`]: versions({ 7: sbVersion(7, { config: { ...sbConfig(7), systemPrompt: html } }) }) });
    const { w } = await open(ADMIN, '/p/support-bot/agents/support-bot/versions/7');
    expect(w.find('[data-prompt]').text()).toBe(html);
    expect(w.find('[data-prompt] img').exists()).toBe(false);
    expect(w.find('[data-prompt] b').exists()).toBe(false);
  });

  it('v1: no "Compare with…"; no tools or params read "No tools allowed." / "No params."; no alias reads "none"; no note "No note"; no run "no runs in the last 365 d"', async () => {
    stubFetch({ [`GET ${SB}/versions/*`]: versions({ 1: sbVersion(1, { note: null, aliases: [], lastRunAt: null, config: { systemPrompt: 'x', model: 'm', tools: [], params: {} } }) }) });
    const { w } = await open(ADMIN, '/p/support-bot/agents/support-bot/versions/1');
    expect(w.find('[data-compare]').exists()).toBe(false);
    expect(w.find('[data-version-note]').text()).toBe('No note');
    expect(w.text()).toContain('No tools allowed.');
    expect(w.text()).toContain('No params.');
    const facts = Object.fromEntries(w.findAll('[data-facts] .kv').map((k) => [k.find('dt').text(), k.find('dd').text()]));
    expect([facts['Aliases'], facts['Note'], facts['Last run']]).toEqual(['none', '—', 'no runs in the last 365 d']);
    expect(w.find('h2.ag-h3').text()).toBe('System prompt · verbatim, 1 line');
  });

  it('E2: "Copy config as JSON" copies exactly { systemPrompt, model, tools, params } (the SDK fallback shape) and toasts "Copied"; members have it too', async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    stubFetch({ [`GET ${SB}/versions/*`]: versions() });
    const { w } = await open(MEMBER, '/p/support-bot/agents/support-bot/versions/7');
    expect(w.find('[data-create-from-this]').exists()).toBe(false);
    expect(w.find('[data-member-note]').text()).toBe('Admins create versions and move aliases.');
    await w.find('[data-copy-json]').trigger('click');
    await flushPromises();
    const text = (writeText.mock.calls[0] as unknown as [string])[0];
    expect(JSON.parse(text)).toEqual(sbConfig(7));
    expect(Object.keys(JSON.parse(text))).toEqual(['systemPrompt', 'model', 'tools', 'params']);
    expect(text).toBe(JSON.stringify(sbConfig(7), null, 2));
    expect(text).not.toContain('look up the order first');
    expect(text).not.toMatch(/note|configSha256|createdBy/);
    expect(vi.mocked(toast)).toHaveBeenCalledWith('Copied');
  });

  it('"Create version from this" opens the dialog prefilled from this version', async () => {
    stubFetch({ [`GET ${SB}/versions/*`]: versions() });
    const { w } = await open(ADMIN, '/p/support-bot/agents/support-bot/versions/6');
    await w.find('[data-create-from-this]').trigger('click');
    await flushPromises();
    expect(document.querySelector('[data-dialog] h2')!.textContent).toBe('New version of support-bot');
    expect(document.querySelector('[data-create-from]')!.textContent).toBe('Prefilled from v6. Saving creates v8; versions never change after they are saved.');
    expect(document.querySelector<HTMLTextAreaElement>('#ag-c-p')!.value).toBe(sbConfig(6).systemPrompt);
  });

  it('loading: the title and a 4-line skeleton; error: "Couldn\'t load this version"', async () => {
    stubFetch({ [`GET ${SB}/versions/*`]: () => new Promise(() => {}) });
    const l = (await open(ADMIN, '/p/support-bot/agents/support-bot/versions/7')).w;
    expect(l.find('h1').text()).toBe('support-bot v7');
    expect(l.find('[data-version-actions]').exists()).toBe(false);
    l.unmount();
    vi.unstubAllGlobals();
    stubFetch({ [`GET ${SB}/versions/*`]: [500, { status: 500, code: 'INTERNAL', detail: 'x', requestId: 'r' }] });
    const e = (await open(ADMIN, '/p/support-bot/agents/support-bot/versions/7')).w;
    expect(e.find('[data-problem] strong').text()).toBe("Couldn't load this version");
  });
});

describe('Not found by deep link (§19.9)', () => {
  afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = ''; });
  it('unknown version: crumb …› v99, "support-bot has no version 99 (latest is v7)", "Back to support-bot"; the same for ?compare=99', async () => {
    stubFetch({ [`GET ${SB}/versions/*`]: versions() });
    for (const path of ['/p/support-bot/agents/support-bot/versions/99', '/p/support-bot/agents/support-bot/versions/7?compare=99']) {
      const { w } = await open(ADMIN, path);
      expect(w.find('nav.a-crumbs').text()).toBe('Agentssupport-botv99');
      expect(w.find('h1').text()).toBe('Not found');
      expect(w.find('[data-empty] strong').text()).toBe('support-bot has no version 99 (latest is v7)');
      expect(w.find('[data-back]').text()).toBe('Back to support-bot');
      expect(w.find('[data-back]').attributes('href')).toBe('/p/support-bot/agents/support-bot');
      w.unmount();
    }
  });
  it('unknown agent on a version link: "No agent ghost in this project"', async () => {
    stubFetch({ [`GET ${P}/agents/ghost/versions/*`]: [404, { status: 404, code: 'AGENT_NOT_FOUND', detail: 'no such agent in this project' }] });
    const { w } = await open(ADMIN, '/p/support-bot/agents/ghost/versions/3');
    expect(w.find('[data-empty] strong').text()).toBe('No agent ghost in this project');
    expect(w.find('[data-back]').text()).toBe('Back to agents');
  });
});

describe('Diff between two versions (§19.6)', () => {
  beforeEach(() => { vi.mocked(toast).mockClear(); });
  afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = ''; });

  it('v6 → v7: header, "Back to v7", pickers, "3 lines added · 2 removed", the marked unified diff and the Fields', async () => {
    stubFetch({ [`GET ${SB}/versions/*`]: versions(), [`GET ${SB}`]: supportBot() });
    const { w } = await open(ADMIN, '/p/support-bot/agents/support-bot/versions/7?compare=6');
    expect(w.find('h1').text()).toBe('support-bot v6 → v7');
    expect(w.find('[data-back-to-version]').text()).toBe('Back to v7');
    expect(w.find('[data-back-to-version]').attributes('href')).toBe('/p/support-bot/agents/support-bot/versions/7');
    expect(w.find('[data-version-actions]').exists()).toBe(false);
    const picks = w.findAll('[data-pick]');
    expect(picks.map((p) => p.attributes('aria-label'))).toEqual(['Base version', 'Compared version']);
    expect(picks.map((p) => (p.element as HTMLSelectElement).value)).toEqual(['6', '7']);
    expect(picks[0]!.findAll('option').map((o) => o.text())).toEqual(['v7', 'v6', 'v5', 'v4', 'v3', 'v2', 'v1', 'Type a number…']);
    expect(w.find('[data-diff-stat]').text()).toBe('3 lines added · 2 removed');
    const pre = w.find('[data-diff]');
    expect(pre.attributes('aria-label')).toBe('System prompt diff, v6 to v7');
    const rows = pre.findAll('.ag-l');
    expect(rows.filter((r) => r.classes('ag-l-add')).map((r) => r.text())).toEqual([
      "+added: Answer in the customer's language.", '+added: Look up the order with lookup_order before answering about it.', '+added: Escalate when the customer asks for a person.',
    ]);
    expect(rows.filter((r) => r.classes('ag-l-rem')).map((r) => r.text())).toEqual(['−removed: Greet the customer once.', '−removed: Sign off politely.']);
    expect(rows[0]!.find('.ag-mk').attributes('aria-hidden')).toBe('true');
    expect(rows[0]!.find('.sr-only').exists()).toBe(false);
    const fields = w.findAll('[data-fields] .kv').map((k) => [k.find('dt').text(), k.findAll('dd > span').map((s) => s.text())]);
    expect(fields).toEqual([['Tools', ['+ lookup_order']], ['Params', ['+ locale_fallback: "en"', 'temperature: 0.3 → 0.2']]]);
  });

  it('changing a picker updates the URL: base → ?compare=, compared → the path', async () => {
    stubFetch({ [`GET ${SB}/versions/*`]: versions(), [`GET ${SB}`]: supportBot() });
    const { w, router } = await open(ADMIN, '/p/support-bot/agents/support-bot/versions/7?compare=6');
    await w.findAll('[data-pick]')[0]!.setValue('4');
    await flushPromises();
    expect(router.currentRoute.value.fullPath).toBe('/p/support-bot/agents/support-bot/versions/7?compare=4');
    await w.findAll('[data-pick]')[1]!.setValue('5');
    await flushPromises();
    expect(router.currentRoute.value.fullPath).toBe('/p/support-bot/agents/support-bot/versions/5?compare=4');
  });

  it('identical config (v3 and v5): the info callout with the hash, no Fields', async () => {
    stubFetch({ [`GET ${SB}/versions/*`]: versions(), [`GET ${SB}`]: supportBot() });
    const { w } = await open(ADMIN, '/p/support-bot/agents/support-bot/versions/5?compare=3');
    const c = w.find('[data-diff-same]');
    expect(c.find('strong').text()).toBe('v3 and v5 have the same config');
    expect(c.find('p').text()).toBe('Prompt, model, tools and params are identical (hash a93be6c1).');
    expect(w.find('[data-fields]').exists()).toBe(false);
    expect(w.find('[data-fields-same]').exists()).toBe(false);
  });

  it('too large (over 4,000,000 cells): the warning callout with sizes, line counts and both links, then Fields as usual', async () => {
    const big = (tag: string, n: number) => Array.from({ length: n }, (_, i) => `${tag} line ${i}`).join('\n');
    stubFetch({
      [`GET ${SB}/versions/*`]: versions({ 1: sbVersion(1, { bytes: 28_000, config: { ...sbConfig(6), systemPrompt: big('a', 2053) } }), 2: sbVersion(2, { bytes: 29_000, config: { ...sbConfig(6), systemPrompt: big('b', 2143), params: { temperature: 0.2 } } }) }),
      [`GET ${SB}`]: supportBot(),
    });
    const { w } = await open(ADMIN, '/p/support-bot/agents/support-bot/versions/2?compare=1');
    const c = w.find('[data-diff-big]');
    expect(c.find('strong').text()).toBe('Too large to compare line by line');
    expect(c.find('p').text()).toBe('The prompts differ in too many lines (v1: 28 KB, 2,053 lines; v2: 29 KB, 2,143 lines). Open each version to read it: v1 · v2');
    expect(c.findAll('a').map((a) => a.attributes('href'))).toEqual(['/p/support-bot/agents/support-bot/versions/1', '/p/support-bot/agents/support-bot/versions/2']);
    expect(w.find('[data-diff]').exists()).toBe(false);
    expect(w.findAll('[data-fields] .kv').map((k) => k.find('dt').text())).toEqual(['Params']);
  });

  it('no field change: "Model, tools and params are unchanged."', async () => {
    stubFetch({ [`GET ${SB}/versions/*`]: versions({ 4: sbVersion(4, { config: { ...sbConfig(6), systemPrompt: 'Hi there' } }) }), [`GET ${SB}`]: supportBot() });
    const { w } = await open(ADMIN, '/p/support-bot/agents/support-bot/versions/6?compare=4');
    expect(w.find('[data-fields-same]').text()).toBe('Model, tools and params are unchanged.');
  });

  it('pickers reach any version: "Older versions…" loads the next page (?before=), "Type a number…" takes any version', async () => {
    const tv = (v: number) => ({ ...sbVersion(7), agentId: 'triage', version: v, latestVersion: 312, configSha256: String(v).padEnd(64, 'f') });
    const calls = stubFetch({
      [`GET ${P}/agents/triage/versions/*`]: (u: URL) => tv(Number(u.pathname.split('/').pop())),
      [`GET ${P}/agents/triage`]: (u: URL) => triagePage(u.searchParams.get('before') ? Number(u.searchParams.get('before')) : null),
    });
    const { w, router } = await open(ADMIN, '/p/support-bot/agents/triage/versions/312?compare=311');
    const base = () => w.findAll('[data-pick]')[0]!;
    expect(base().findAll('option')).toHaveLength(52);
    expect(base().findAll('option').at(-2)!.text()).toBe('Older versions…');
    await base().setValue('more');
    await flushPromises();
    expect(calls.at(-1)!.url.search).toBe('?before=263');
    expect(base().findAll('option')).toHaveLength(102);
    expect((base().element as HTMLSelectElement).value).toBe('311');
    await base().setValue('type');
    await flushPromises();
    const n = w.find('[data-pick-number]');
    expect(n.attributes('aria-label')).toBe('Base version number');
    await n.setValue('999');
    await n.trigger('keydown', { key: 'Enter' });
    expect(n.attributes('aria-invalid')).toBe('true');
    await n.setValue('3');
    await n.trigger('keydown', { key: 'Enter' });
    await flushPromises();
    expect(router.currentRoute.value.fullPath).toBe('/p/support-bot/agents/triage/versions/312?compare=3');
    expect((w.findAll('[data-pick]')[0]!.element as HTMLSelectElement).value).toBe('3');
  });
});
