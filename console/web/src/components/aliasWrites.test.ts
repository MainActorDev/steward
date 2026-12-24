/** G3 for stage 7.3 chunk C (owner pick A1; screen contract §19.4, §19.7b, §19.7c, §19.13 items 3–4): the alias
 *  writes from the Aliases tab — Move (What changes, full diff link, expectedVersion, "move back", the 409 race,
 *  Moving…, Moved), New alias (pattern, 20-alias limit) — and the admin/member controls. */
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import { toast } from 'vue-sonner';
import type { Me } from '@/api/types';
import AgentPage from '@/pages/AgentPage.vue';
import { defaultMoveTarget, isMoveBack, noteCut } from '@/agents';
import { useNow } from '@/lib/now';
import { mountApp, stubFetch, type Answer, type Call } from './testMount';
import { ANA, RUI, orderStatus, prodMoves, sbVersion, supportBot } from './agentsSample';

vi.mock('vue-sonner', () => ({ toast: vi.fn() }));
const P = '/api/projects/support-bot';
const SB = `${P}/agents/support-bot`;
const ADMIN: Me = { logins: true, actor: { kind: 'user', label: ANA, role: 'admin' }, user: null };
const MEMBER: Me = { logins: true, actor: { kind: 'user', label: 'Mo <mo@example.org>', role: 'member' }, user: null };
const q = <T extends Element = HTMLElement>(sel: string): T => { const el = document.querySelector<T>(sel); expect(el, sel).not.toBeNull(); return el!; };
const clickEl = async (el: Element | null): Promise<void> => { expect(el).not.toBeNull(); (el as HTMLElement).click(); await flushPromises(); };
const typeIn = async (sel: string, v: string): Promise<void> => { const el = q<HTMLInputElement>(sel); el.value = v; el.dispatchEvent(new Event('input')); await flushPromises(); };
const pick = async (sel: string, v: string): Promise<void> => { const el = q<HTMLSelectElement>(sel); el.value = v; el.dispatchEvent(new Event('change')); await flushPromises(); };
const puts = (calls: Call[]) => calls.filter((c) => c.method === 'PUT');
const versionAnswer = (u: URL) => sbVersion(Number(u.pathname.split('/').pop()));
const open = (me: Me, routes: Record<string, Answer> = {}, path = '/p/support-bot/agents/support-bot?tab=aliases') => {
  const calls = stubFetch({ [`GET ${SB}`]: supportBot(), [`GET ${SB}/versions/*`]: versionAnswer, [`GET ${SB}/aliases/*`]: { total: 8, moves: prodMoves(), next: null }, ...routes });
  return { calls, m: mountApp(AgentPage, { props: { me }, path, pattern: '/p/:projectId/agents/:agentId' }) };
};

describe('alias helpers', () => {
  it('first target: one back from the latest, else the latest; "back" needs an earlier target the alias held', () => {
    expect([defaultMoveTarget(7, 7), defaultMoveTarget(5, 7), defaultMoveTarget(1, 1)]).toEqual([6, 7, 1]);
    expect(isMoveBack('prod', 7, 6, ['prod'])).toBe(true);
    expect(isMoveBack('prod', 7, 6, ['staging'])).toBe(false);
    expect(isMoveBack('prod', 5, 6, ['prod'])).toBe(false);
    expect(noteCut("Answer in the customer's language; look up the order first")).toBe("Answer in the customer's language; look…");
    expect(noteCut('Drop the greeting line; shorter answers')).toBe('Drop the greeting line; shorter answers');
  });
});

describe('Aliases tab controls (§19.4)', () => {
  afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = ''; });
  it('admin: Move per row, "+ New alias" then "2 of 20 aliases"; member: none of them, History stays', async () => {
    const a = (await open(ADMIN).m).w;
    expect(a.findAll('[data-move]').map((b) => [b.attributes('data-move'), b.text(), b.classes('btn-secondary'), b.classes('btn-sm')])).toEqual([['prod', 'Move', true, true], ['staging', 'Move', true, true]]);
    const foot = a.find('.ag-al-foot');
    expect(foot.text()).toBe('New alias2 of 20 aliases');
    expect(foot.find('[data-new-alias]').classes()).toEqual(expect.arrayContaining(['btn-ghost', 'btn-sm']));
    a.unmount(); vi.unstubAllGlobals();
    const m = (await open(MEMBER).m).w;
    expect(m.find('[data-move]').exists()).toBe(false);
    expect(m.find('[data-new-alias]').exists()).toBe(false);
    expect(m.findAll('[data-history-link]')).toHaveLength(2);
  });
  it('no aliases: admin gets "+ New alias" in the empty state, members do not', async () => {
    const r = { [`GET ${P}/agents/order-status`]: orderStatus() };
    const a = (await open(ADMIN, r, '/p/support-bot/agents/order-status?tab=aliases').m).w;
    expect(a.find('[data-empty] [data-new-alias]').text()).toBe('New alias');
    a.unmount(); vi.unstubAllGlobals();
    const m = (await open(MEMBER, r, '/p/support-bot/agents/order-status?tab=aliases').m).w;
    expect(m.find('[data-new-alias]').exists()).toBe(false);
  });
});

describe('Move an alias (§19.7b)', () => {
  beforeEach(() => { vi.mocked(toast).mockClear(); });
  afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = ''; });

  it('Move prod: Now, the target picker, What changes from the two versions, the full-diff link, "Move prod back to v6"; confirm sends expectedVersion and closes with "Moved"', async () => {
    let moved = false;
    const { calls, m } = open(ADMIN, {
      [`PUT ${SB}/aliases/prod`]: () => { moved = true; return { alias: 'prod', version: 6, moved: true, from: 7 }; },
      [`GET ${SB}/aliases/*`]: () => ({ total: moved ? 9 : 8, moves: moved ? [{ id: '9', from: 7, to: 6, by: ANA, at: new Date().toISOString(), movedBack: true }, ...prodMoves()] : prodMoves(), next: null }),
    });
    const { w, router } = await m;
    await w.find('[data-move=prod]').trigger('click');
    await flushPromises();
    expect(q('[data-dialog] h2').textContent).toBe('Move prod');
    expect(q('[data-move-now]').textContent).toBe('v7 · moved 2 h ago by Ana Lima');
    const sel = q<HTMLSelectElement>('[data-move-to]');
    expect(sel.value).toBe('6');
    const opts = [...sel.options];
    expect(opts.map((o) => o.textContent)).toEqual([
      "v7 (current) · Answer in the customer's language; look…", 'v6 · Drop the greeting line; shorter answers', 'v5 · Revert v4: the greeting confused repeat…',
      'v4 · Try a warmer greeting', 'v3 · Move the FAQ into the search_kb tool', 'v2 · Rewrite the FAQ section', 'v1 · First import from the old bot',
    ]);
    expect(opts[0]!.disabled).toBe(true);
    expect([...document.querySelectorAll('[data-move-what] li')].map((l) => l.textContent)).toEqual([
      'Prompt: 2 lines added, 3 removed', 'Tools: − lookup_order ', 'Params: − locale_fallback temperature: 0.2 → 0.3 ',
    ]);
    expect(q('[data-move-diff]').getAttribute('href')).toBe('/p/support-bot/agents/support-bot/versions/6?compare=7');
    expect(q('[data-move-note]').textContent).toBe('Apps on prod pick up v6 at their next refresh (within about a minute); running runs keep their version.');
    expect(q('[data-move-ok]').textContent).toBe('Move prod back to v6');
    await clickEl(q('[data-move-ok]'));
    expect(puts(calls).map((c) => [c.url.pathname, c.body])).toEqual([[`${SB}/aliases/prod`, { version: 6, expectedVersion: 7 }]]);
    await flushPromises();
    expect(document.querySelector('[data-dialog]')).toBeNull();
    expect(vi.mocked(toast)).toHaveBeenCalledWith('Moved');
    // the History tab gains the row (its query was refreshed)
    await router.push('/p/support-bot/agents/support-bot?tab=history&alias=prod');
    await flushPromises();
    const top = w.find('[data-table=alias-moves] tbody tr');
    expect(top.find('.ag-c-move').text()).toBe('v7 → v6moved back');
    expect(top.findAll('td')[1]!.text()).toBe('Ana Lima');
    expect(w.find('[data-hist-count]').text()).toBe('9 moves · newest first');
  });

  it('a target the alias never held reads "Move prod to v5"; "See the full diff" closes the dialog and opens the diff', async () => {
    const { m } = open(ADMIN);
    const { w, router } = await m;
    await w.find('[data-move=prod]').trigger('click');
    await flushPromises();
    await pick('[data-move-to]', '5');
    expect(q('[data-move-ok]').textContent).toBe('Move prod to v5');
    expect(q('[data-move-note]').textContent).toContain('pick up v5');
    await clickEl(q('[data-move-diff]'));
    await flushPromises();
    expect(document.querySelector('[data-dialog]')).toBeNull();
    expect(router.currentRoute.value.fullPath).toBe('/p/support-bot/agents/support-bot/versions/5?compare=7');
  });

  it('moving: "Moving…", disabled, aria-busy; a second click sends nothing', async () => {
    const { calls, m } = open(ADMIN, { [`PUT ${SB}/aliases/prod`]: () => new Promise(() => {}) });
    const { w } = await m;
    await w.find('[data-move=prod]').trigger('click');
    await flushPromises();
    await clickEl(q('[data-move-ok]'));
    const b = q<HTMLButtonElement>('[data-move-ok]');
    expect([b.textContent, b.disabled, b.getAttribute('aria-busy')]).toEqual(['Moving…', true, 'true']);
    b.click();
    await flushPromises();
    expect(puts(calls)).toHaveLength(1);
  });

  it('race (409 ALIAS_MOVED): the notice names who and when, "Now" and the picker refresh, the next confirm sends the new expectedVersion', async () => {
    // a pinned clock: the stub's `at`, the shared on-screen clock (`useNow`, which ticks once a second) and the
    // assertion all read the same instant, so "4 s ago" cannot round to 3 or 5 s when a tick or a slow runner lands
    // between the 409 and the check (only Date is faked; promises and timers run as usual)
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.parse('2026-12-22T10:00:00.000Z'));
    useNow().value = Date.now();
    onTestFinished(() => { vi.useRealTimers(); });
    let n = 0;
    const { calls, m } = open(ADMIN, {
      [`PUT ${SB}/aliases/prod`]: () => (++n === 1
        ? [409, { status: 409, code: 'ALIAS_MOVED', detail: 'the alias was moved meanwhile; reload and try again', current: 5, by: RUI, at: new Date(Date.now() - 4000).toISOString() }]
        : { alias: 'prod', version: 6, moved: true, from: 5 }),
    });
    const { w } = await m;
    await w.find('[data-move=prod]').trigger('click');
    await flushPromises();
    await clickEl(q('[data-move-ok]'));
    await flushPromises();
    const r = q('[data-move-race]');
    expect(r.getAttribute('role')).toBe('alert');
    expect(r.querySelector('strong')!.textContent).toBe('prod was moved to v5 by Rui Costa 4 s ago');
    expect(r.querySelector('p')!.textContent).toBe('Nothing changed from your side. The current version below is refreshed; check the target and confirm again. ALIAS_MOVED');
    expect(q('[data-move-now]').textContent).toMatch(/^v5 · moved \d s ago by Rui Costa$/);
    const opts = [...q<HTMLSelectElement>('[data-move-to]').options];
    expect(opts.filter((o) => o.disabled).map((o) => o.textContent)).toEqual(['v5 (current) · Revert v4: the greeting confused repeat…']);
    expect(q<HTMLSelectElement>('[data-move-to]').value).toBe('6');
    expect(q('[data-move-what] li').textContent).toMatch(/^Prompt: \d+ lines? added, \d+ removed$/);
    expect(q('[data-move-ok]').textContent).toBe('Move prod to v6');
    await clickEl(q('[data-move-ok]'));
    expect(puts(calls).map((c) => c.body)).toEqual([{ version: 6, expectedVersion: 7 }, { version: 6, expectedVersion: 5 }]);
    await flushPromises();
    expect(document.querySelector('[data-dialog]')).toBeNull();
  });
});

describe('New alias (§19.7c)', () => {
  beforeEach(() => { vi.mocked(toast).mockClear(); });
  afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = ''; });

  it('name pattern and duplicates checked; the version newest first with the latest selected; PUT with expectedVersion null', async () => {
    const { calls, m } = open(ADMIN, { [`PUT ${SB}/aliases/canary`]: { alias: 'canary', version: 7, moved: true, from: null } });
    const { w } = await m;
    await w.find('.ag-al-foot [data-new-alias]').trigger('click');
    await flushPromises();
    expect(q('[data-dialog] h2').textContent).toBe('New alias');
    expect(q('#ag-a-n-h').textContent).toBe("Starts with a lowercase letter; letters, digits and dashes; up to 32. An app loads it with alias: 'canary'.");
    expect(q<HTMLSelectElement>('[data-alias-version]').value).toBe('7');
    // F10: the sketch lists the versions as bare labels (agents.js:345), newest first
    expect([...document.querySelectorAll('[data-alias-version] option')].slice(0, 2).map((o) => o.textContent)).toEqual(['v7', 'v6']);
    expect(q('[data-alias-dialog-count]').textContent).toBe('2 of 20 aliases on support-bot.');
    await typeIn('#ag-a-n', 'Canary');
    await clickEl(q('[data-alias-ok]'));
    expect(q('#ag-a-n').getAttribute('aria-invalid')).toBe('true');
    expect(q('[data-alias-field-error]').textContent).toBe('Use a lowercase letter first, then letters, digits or dashes; up to 32.');
    await typeIn('#ag-a-n', 'prod');
    await clickEl(q('[data-alias-ok]'));
    expect(q('[data-alias-field-error]').textContent).toBe('prod already exists. Use Move on its row instead.');
    expect(puts(calls)).toHaveLength(0);
    await typeIn('#ag-a-n', 'canary');
    expect(q('[data-alias-ok]').textContent).toBe('Create alias canary → v7');
    await clickEl(q('[data-alias-ok]'));
    expect(puts(calls).map((c) => [c.url.pathname, c.body])).toEqual([[`${SB}/aliases/canary`, { version: 7, expectedVersion: null }]]);
    await flushPromises();
    expect(document.querySelector('[data-dialog]')).toBeNull();
  });

  it('20 aliases reached (on open, and from the server\'s 409 AGENT_LIMIT): the callout, the name invalid, the primary disabled, "20 of 20"', async () => {
    const twenty = Array.from({ length: 20 }, (_, i) => ({ alias: `a${i}`, version: 7, movedAt: new Date().toISOString(), movedBy: ANA }));
    const full = (await open(ADMIN, { [`GET ${SB}`]: supportBot({ aliases: twenty }) }).m).w;
    await full.find('.ag-al-foot [data-new-alias]').trigger('click');
    await flushPromises();
    const c = q('[data-alias-limit]');
    expect(c.querySelector('strong')!.textContent).toBe('20 aliases reached');
    expect(c.querySelector('p')!.textContent).toBe('support-bot already has 20 aliases, the limit per agent. Move an existing alias instead. AGENT_LIMIT');
    expect(q('#ag-a-n').getAttribute('aria-invalid')).toBe('true');
    expect(q<HTMLButtonElement>('[data-alias-ok]').disabled).toBe(true);
    expect(q('[data-alias-dialog-count]').textContent).toBe('20 of 20 aliases on support-bot.');
    full.unmount(); vi.unstubAllGlobals(); document.body.innerHTML = '';

    const { m } = open(ADMIN, { [`PUT ${SB}/aliases/canary`]: [409, { status: 409, code: 'AGENT_LIMIT', detail: 'the limit of 20 aliases on this agent is reached', cap: 'aliasesPerAgent', limit: 20 }] });
    const { w } = await m;
    await w.find('.ag-al-foot [data-new-alias]').trigger('click');
    await flushPromises();
    await typeIn('#ag-a-n', 'canary');
    await clickEl(q('[data-alias-ok]'));
    await flushPromises();
    expect(q('[data-alias-limit] strong').textContent).toBe('20 aliases reached');
    expect(q<HTMLButtonElement>('[data-alias-ok]').disabled).toBe(true);
    expect(q('[data-alias-dialog-count]').textContent).toBe('20 of 20 aliases on support-bot.');
  });
});
