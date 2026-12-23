/** G3 for stage 7.3 chunk B (owner pick A1; screen contract §19.7a, §19.3 "created"): the create-version dialog from
 *  the agent page and the agents list, each refusal as drawn, saving, the created highlight and the member view. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import type { Me } from '@/api/types';
import AgentPage from '@/pages/AgentPage.vue';
import ProjectAgents from '@/pages/ProjectAgents.vue';
import { mountApp, stubFetch, type Call } from './testMount';
import { listAnswer, sbVersion, sbVersions, supportBot } from './agentsSample';

vi.mock('vue-sonner', () => ({ toast: vi.fn() }));
const P = '/api/projects/support-bot';
const SB = `${P}/agents/support-bot`;
const ADMIN: Me = { logins: true, actor: { kind: 'user', label: 'Ana Lima <ana@example.org>', role: 'admin' }, user: null };
const MEMBER: Me = { logins: true, actor: { kind: 'user', label: 'Mo <mo@example.org>', role: 'member' }, user: null };
const dlg = (): HTMLElement | null => document.querySelector<HTMLElement>('[data-dialog]');
const q = <T extends Element = HTMLElement>(sel: string): T => { const el = document.querySelector<T>(sel); expect(el, sel).not.toBeNull(); return el!; };
const clickEl = async (el: Element | null): Promise<void> => { expect(el).not.toBeNull(); (el as HTMLElement).click(); await flushPromises(); };
const typeIn = async (sel: string, v: string): Promise<void> => { const el = q<HTMLInputElement>(sel); el.value = v; el.dispatchEvent(new Event('input')); await flushPromises(); };
const posts = (calls: Call[]) => calls.filter((c) => c.method === 'POST');
const problem = (status: number, code: string, detail: string, extra: Record<string, unknown> = {}) => [status, { status, code, detail, ...extra }] as [number, unknown];

const openAgent = (me: Me, routes: Record<string, unknown> = {}) => {
  let created = false;
  const calls = stubFetch({
    [`GET ${SB}`]: () => (created ? supportBot({ latestVersion: 8, total: 8, versions: [{ ...sbVersions()[0]!, version: 8, note: 'Escalate orders over $300', aliases: [] }, ...sbVersions()] }) : supportBot()),
    [`GET ${SB}/versions/7`]: sbVersion(7),
    [`POST ${SB}/versions`]: () => { created = true; return [201, { version: 8 }]; },
    ...routes,
  });
  return { calls, m: mountApp(AgentPage, { props: { me }, path: '/p/support-bot/agents/support-bot', pattern: '/p/:projectId/agents/:agentId' }) };
};

describe('Create version from the agent page (§19.7a)', () => {
  afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = ''; });

  it('opens prefilled from the latest version, counts bytes and code points live, saves as v8 and highlights the new row', async () => {
    const { calls, m } = openAgent(ADMIN);
    const { w } = await m;
    await clickEl(w.find('[data-create-version]').element);
    expect(dlg()!.querySelector('h2')!.textContent).toBe('New version of support-bot');
    expect(q('[data-create-from]').textContent).toBe('Prefilled from v7. Saving creates v8; versions never change after they are saved.');
    expect(q<HTMLTextAreaElement>('#ag-c-p').value).toBe(sbVersion(7).config.systemPrompt);
    expect(q<HTMLInputElement>('#ag-c-m').value).toBe('claude-sonnet-4-5');
    expect(q<HTMLTextAreaElement>('#ag-c-t').value).toBe('lookup_order\nsearch_kb');
    const rows = [...document.querySelectorAll('[data-param-row]')];
    expect(rows.map((r) => [...r.querySelectorAll('input')].map((i) => i.value))).toEqual([['locale_fallback', '"en"'], ['temperature', '0.2']]);
    expect(rows[0]!.querySelector('input')!.getAttribute('aria-label')).toBe('Param 1 key');
    expect(rows[0]!.querySelectorAll('input')[1]!.getAttribute('aria-label')).toBe('Param 1 value (JSON)');
    expect(rows[1]!.querySelector('button')!.getAttribute('aria-label')).toBe('Remove param 2');
    expect(q('#ag-c-p-h').textContent).toBe(`${new TextEncoder().encode(sbVersion(7).config.systemPrompt).length} / 32,768 bytes · shown verbatim, never rendered`);
    await typeIn('#ag-c-p', 'héllo');
    expect(q('[data-prompt-bytes]').textContent).toBe('6 / 32,768 bytes');
    await typeIn('#ag-c-n', 'Escalate orders over $300');
    expect(q('[data-note-count]').textContent).toBe('25 / 500');
    expect(q('[data-create-save]').textContent).toBe('Save as v8');
    await clickEl(q('[data-create-save]'));
    const p = posts(calls);
    expect(p).toHaveLength(1);
    expect(p[0]!.body).toEqual({ config: { systemPrompt: 'héllo', model: 'claude-sonnet-4-5', tools: ['lookup_order', 'search_kb'], params: { locale_fallback: 'en', temperature: 0.2 } }, note: 'Escalate orders over $300' });
    await flushPromises();
    expect(dlg()).toBeNull();
    const top = w.find('[data-table=versions] tbody tr');
    expect(top.attributes('data-version')).toBe('8');
    expect(top.attributes('aria-selected')).toBe('true');
    expect(top.classes()).toContain('ag-new');
    expect(w.findAll('[aria-selected=true][data-version]')).toHaveLength(1);
  });

  it('add and remove params rows; "+ Add param" adds an empty row', async () => {
    const { m } = openAgent(ADMIN);
    const { w } = await m;
    await clickEl(w.find('[data-create-version]').element);
    await clickEl(q('[data-add-param]'));
    expect(document.querySelectorAll('[data-param-row]')).toHaveLength(3);
    await clickEl(q('[aria-label="Remove param 1"]'));
    expect([...document.querySelectorAll('[data-param-row] input')].map((i) => (i as HTMLInputElement).value)).toEqual(['temperature', '0.2', '', '']);
  });

  it('saving: "Saving…", disabled, aria-busy; a second click sends nothing', async () => {
    const { calls, m } = openAgent(ADMIN, { [`POST ${SB}/versions`]: () => new Promise(() => {}) });
    const { w } = await m;
    await clickEl(w.find('[data-create-version]').element);
    await typeIn('#ag-c-n', 'x');
    await clickEl(q('[data-create-save]'));
    const b = q<HTMLButtonElement>('[data-create-save]');
    expect([b.textContent, b.disabled, b.getAttribute('aria-busy')]).toEqual(['Saving…', true, 'true']);
    b.click();
    await flushPromises();
    expect(posts(calls)).toHaveLength(1);
  });

  it('a nested param value is refused in the browser as drawn, the field marked, nothing sent', async () => {
    const { calls, m } = openAgent(ADMIN);
    const { w } = await m;
    await clickEl(w.find('[data-create-version]').element);
    await typeIn('[aria-label="Param 2 value (JSON)"]', '{"soft": 800}');
    await clickEl(q('[data-create-save]'));
    expect(posts(calls)).toHaveLength(0);
    const e = q('[data-create-error]');
    expect(e.getAttribute('role')).toBe('alert');
    expect(e.querySelector('strong')!.textContent).toBe('params row 2 (value): not valid');
    expect(e.querySelector('p')!.textContent).toBe('A value must be a string, a number, true, false or null; nested objects are not allowed.');
    expect(q('[aria-label="Param 2 value (JSON)"]').getAttribute('aria-invalid')).toBe('true');
    expect(q('[aria-label="Param 2 value (JSON)"]').getAttribute('aria-describedby')).toBe('ag-c-err');
  });

  it.each([
    ['secret', problem(400, 'AGENT_VERSION_SECRET', 'a value that looks like a secret; secrets cannot be stored in an agent version: config.params[2] (key) (openai_key)'),
      'params row 3 (key): secret found', 'This looks like an API key (class: openai_key). The value is not shown or stored. Remove it; the app reads its own credentials. AGENT_VERSION_SECRET', '[aria-label="Param 3 key"]'],
    ['unchanged', problem(409, 'AGENT_VERSION_UNCHANGED', 'the config is the same as version 7', { version: 7 }),
      'nothing changed', 'Same as v7 — nothing to save. Change a field, or close the dialog. AGENT_VERSION_UNCHANGED', null],
    ['limit', problem(409, 'AGENT_LIMIT', 'the limit of 1000 versions of this agent is reached', { cap: 'versionsPerAgent', limit: 1000 }),
      'limit reached', 'support-bot has 1,000 versions, the limit per agent. (The other limits: 200 agents per project, 256 MiB of config per project.) AGENT_LIMIT', null],
    ['over 64 KiB', problem(400, 'AGENT_VERSION_INVALID', 'config: larger than 65536 bytes', { path: 'config', bytes: 66_200, limit: 65_536 }),
      'not valid', 'The config is 66.2 KB; the limit is 64 KiB. The system prompt alone may be up to 32 KiB. AGENT_VERSION_INVALID', null],
    ['busy', problem(503, 'DB_BUSY', 'the database is busy; retry shortly'),
      "Couldn't load this page", 'the database is busy; retry shortly The Console retries by itself. If this keeps happening, check DB pool use on the System page. 503 DB_BUSY', null],
  ])('server refusal: %s', async (_n, answer, title, text, field) => {
    const { m } = openAgent(ADMIN, { [`POST ${SB}/versions`]: answer });
    const { w } = await m;
    await clickEl(w.find('[data-create-version]').element);
    await clickEl(q('[data-add-param]'));
    await typeIn('[aria-label="Param 3 key"]', 'sk-proj-0000');
    await typeIn('[aria-label="Param 3 value (JSON)"]', '"x"');
    await clickEl(q('[data-create-save]'));
    const e = q('[data-create-error]');
    expect(e.querySelector('strong')!.textContent).toBe(title);
    expect(e.querySelector('p')!.textContent).toBe(text);
    expect(e.textContent).not.toContain('sk-proj-0000');
    if (field) expect(q(field).getAttribute('aria-invalid')).toBe('true');
    expect(dlg()).not.toBeNull();
    expect(q('[data-create-save]').textContent).toBe('Save as v8');
  });

  it('member: no "Create version" on the agent page', async () => {
    const { m } = openAgent(MEMBER);
    const { w } = await m;
    expect(w.find('[data-create-version]').exists()).toBe(false);
  });
});

describe('Create the first version from the agents list (§19.2, §19.7a)', () => {
  afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = ''; });
  const openList = (me: Me, versioned = listAnswer()) => {
    const calls = stubFetch({ [`GET ${P}/agents`]: versioned, [`POST ${P}/agents/new-bot/versions`]: [201, { version: 1 }] });
    return { calls, m: mountApp(ProjectAgents, { props: { me }, path: '/p/support-bot/agents', pattern: '/p/:projectId/agents' }) };
  };

  it('admin: "+ Create version" opens "Create the first version" with an Agent id field; saving creates the agent and opens it', async () => {
    const { calls, m } = openList(ADMIN);
    const { w, router } = await m;
    await clickEl(w.find('[data-create-version]').element);
    expect(dlg()!.querySelector('h2')!.textContent).toBe('Create the first version');
    expect(q<HTMLInputElement>('#ag-c-id').placeholder).toBe('support-bot');
    expect(q('#ag-c-id-h').textContent).toBe('Lowercase letters, digits, dot, dash or underscore; up to 128. The agent is created with its first version.');
    expect(q('[data-create-save]').textContent).toBe('Create agent and v1');
    expect(document.querySelector('[data-create-from]')).toBeNull();
    await typeIn('#ag-c-id', 'support-bot');
    await clickEl(q('[data-create-save]'));
    expect(q('[data-create-error] strong').textContent).toBe('agent id: not valid');
    expect(q('#ag-c-id').getAttribute('aria-invalid')).toBe('true');
    await typeIn('#ag-c-id', 'new-bot');
    await typeIn('#ag-c-p', 'Hello');
    await typeIn('#ag-c-m', 'claude-sonnet-4-5');
    await clickEl(q('[data-create-save]'));
    expect(posts(calls)[0]!.url.pathname).toBe(`${P}/agents/new-bot/versions`);
    expect(posts(calls)[0]!.body).toEqual({ config: { systemPrompt: 'Hello', model: 'claude-sonnet-4-5', tools: [], params: {} } });
    await flushPromises();
    expect(router.currentRoute.value.fullPath).toBe('/p/support-bot/agents/new-bot?tab=versions');
  });

  it('empty list: admin gets "+ Create version"; member sees no button anywhere', async () => {
    const a = (await openList(ADMIN, listAnswer([])).m).w;
    expect(a.find('[data-empty] [data-create-version]').exists()).toBe(true);
    a.unmount();
    vi.unstubAllGlobals();
    const mb = (await openList(MEMBER, listAnswer([])).m).w;
    expect(mb.find('[data-create-version]').exists()).toBe(false);
    mb.unmount();
    vi.unstubAllGlobals();
    const ml = (await openList(MEMBER).m).w;
    expect(ml.find('[data-create-version]').exists()).toBe(false);
  });
});
