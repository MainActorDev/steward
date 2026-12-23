/** G3 for stage 6.3 chunk A (owner pick A1; plan §11.1 rows 1–3a, §13b Done-when 4, 5, 7): the Approvals inbox's
 *  Waiting list in each state, the read-only drawer, and the nav's waiting count (extra E1), against a stubbed API. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import type { ApprovalRow, ApprovalsResponse, Me } from '@/api/types';
import ProjectApprovals from '@/pages/ProjectApprovals.vue';
import AppShell from '@/layouts/AppShell.vue';
import { toast } from 'vue-sonner';
import { applyLiveEvent } from '@/live/useLive';
import { mountApp, stubFetch, type Call } from './testMount';

vi.mock('@/live/useLive', async (orig) => ({ ...(await orig<typeof import('@/live/useLive')>()), startAppLive: vi.fn(), stopAppLive: vi.fn(), reconnectLive: vi.fn() }));
vi.mock('vue-sonner', () => ({ toast: vi.fn() }));

const SEC = 1000, MIN = 60 * SEC, HOUR = 60 * MIN;
// the server's clock is an hour BEHIND the browser's: every time on the page must still read as the server says
const SERVER = Date.now() - HOUR;
const iso = (ms: number): string => new Date(ms).toISOString();
const P = '/api/projects/support-bot';
const ADMIN: Me = { logins: true, actor: { kind: 'user', label: 'ana@example.com', role: 'admin' }, user: null };
const MEMBER: Me = { logins: true, actor: { kind: 'user', label: 'mo@example.com', role: 'member' }, user: null };

const row = (o: Partial<ApprovalRow>): ApprovalRow => ({
  id: 'ap-1', tool: 'issue_refund', args: '{"order_id":"ord_88213","amount_usd":42.5,"currency":"USD","reason":"damaged on arrival"}', argsRedactions: 0, argsTruncated: false,
  editable: true, runId: '7c1e2f3a4b5c6d7e', spanId: '1111111111111111', traceId: 'a'.repeat(32), sessionId: 'conv_8f2a41d0c39e4b7aa1f3', state: 'pending', outcome: null,
  appGone: false, createdAt: iso(SERVER - 2 * MIN - 10 * SEC), expiresAt: iso(SERVER + 48 * SEC), decidedAt: null, lastPolledAt: iso(SERVER - 6 * SEC), decidedBy: null,
  reason: null, editedArgs: null, decidedAppGone: false, ...o,
});
const SAMPLE = (): ApprovalRow[] => [
  row({}),
  row({ id: 'ap-2', tool: 'send_email', runId: '0a1b2c3d4e5f6a7b', sessionId: null, createdAt: iso(SERVER - 4 * MIN - 31 * SEC), expiresAt: iso(SERVER + 7 * MIN + 12 * SEC),
    args: '{"to":"m.okafor@example.com","headers":{"Authorization":"[REDACTED:bearer]"},[REDACTED:credential],"body":"Hi Maya"}', argsRedactions: 2, editable: false }),
  row({ id: 'ap-3', tool: 'delete_customer_data', runId: '5e6f7a8b9c0d1e2f', createdAt: iso(SERVER - 8 * MIN - 30 * SEC), expiresAt: iso(SERVER + 21 * MIN + 30 * SEC),
    lastPolledAt: iso(SERVER - 2 * MIN - 4 * SEC), appGone: true, args: '{"customer_id":"cus_51920","scope":["orders","messages"],"dry_run":false}' }),
  row({ id: 'ap-4', tool: 'export_report', runId: '9f8e7d6c5b4a3f2e', createdAt: iso(SERVER - MIN - 55 * SEC), expiresAt: iso(SERVER + 28 * MIN + 5 * SEC),
    args: '{"report":"monthly-refunds","rows":[{"order_id":"ord_88', argsTruncated: true, editable: false }),
];
const answer = (approvals: ApprovalRow[], total = approvals.length): ApprovalsResponse => ({ now: iso(SERVER), next: null, total, approvals });

describe('Approvals inbox (A1)', () => {
  afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = ''; });
  const open = (me: Me, path = '/p/support-bot/approvals') => mountApp(ProjectApprovals, { props: { me }, path, pattern: '/p/:projectId/approvals' });

  it('lists the waiting calls in the server order with their count, the server-clock countdown, waiting time, run and argument notes', async () => {
    stubFetch({ [`GET ${P}/approvals`]: answer(SAMPLE()) });
    const { w } = await open(ADMIN);
    expect(w.find('h1').text()).toBe('Approvals');
    expect(w.find('.a-sub').text()).toBe('Tool calls waiting for a person · live');
    expect(w.find('#ap-h-wait').text()).toBe('Waiting (4) · soonest expiry first');
    const rows = w.findAll('[data-table=approvals] tbody tr');
    expect(rows.map((r) => r.attributes('data-ap'))).toEqual(['ap-1', 'ap-2', 'ap-3', 'ap-4']);
    expect(w.findAll('[data-table=approvals] th').map((t) => t.text())).toEqual(['Tool', 'Time left', 'Waiting', 'Run', 'Arguments']);
    const cells = rows[0]!.findAll('td').map((c) => c.text());
    // Done-when 5: 0:48 on the server clock although the browser's clock is an hour ahead
    expect(cells).toEqual(['issue_refund', '0:48 (under a minute)', '2m 10s', '7c1e…6d7e', '89 B']);
    expect(rows[0]!.find('[data-ap-left]').classes()).toContain('ap-soon');
    expect(rows[1]!.find('[data-ap-left]').text()).toBe('7:12');
    expect(rows[1]!.find('[data-ap-left]').classes()).not.toContain('ap-soon');
    expect(rows[1]!.findAll('td')[4]!.text()).toBe('2 redacted');
    expect(rows[3]!.findAll('td')[4]!.text()).toBe('cut at 64 KiB');
    expect(rows[0]!.attributes('aria-label')).toBe('issue_refund, 0:48 left');
    w.unmount();
  });

  it('"App not waiting" pill on the app-gone row only (§11.1 row 3a)', async () => {
    stubFetch({ [`GET ${P}/approvals`]: answer(SAMPLE()) });
    const { w } = await open(ADMIN);
    const pills = w.findAll('[data-table=approvals] [data-status=app-gone]');
    expect(pills).toHaveLength(1);
    expect(pills[0]!.text()).toBe('App not waiting');
    expect(pills[0]!.element.closest('tr')!.getAttribute('data-ap')).toBe('ap-3');
    w.unmount();
  });

  it('past the 500-row cap the heading reads "500 of N"', async () => {
    const many = Array.from({ length: 500 }, (_, i) => row({ id: `ap-${i}` }));
    stubFetch({ [`GET ${P}/approvals`]: answer(many, 812) });
    const { w } = await open(ADMIN);
    expect(w.find('[data-ap-count]').text()).toBe('(500 of 812)');
    w.unmount();
  });

  it('empty: how apps gate tools, with the docs link; no table', async () => {
    stubFetch({ [`GET ${P}/approvals`]: answer([]) });
    const { w } = await open(ADMIN);
    expect(w.find('[data-ap-count]').text()).toBe('(0)');
    expect(w.find('[data-empty] strong').text()).toBe('No tool calls are waiting');
    expect(w.find('[data-empty] p').text()).toBe('An app asks here when its model calls a tool listed in approvals.tools. See docs/console.md, Approvals.');
    expect(w.find('[data-empty] a').attributes('href')).toBe('/p/support-bot/runs'); // where the sketch links (approvals.js:121)
    expect(w.find('[data-table=approvals]').exists()).toBe(false);
    w.unmount();
  });

  it('loading: skeleton rows and no count; error: the problem with Retry', async () => {
    stubFetch({ [`GET ${P}/approvals`]: () => new Promise(() => {}) });
    const a = await open(ADMIN);
    expect(a.w.find('[aria-busy=true]').exists()).toBe(true);
    expect(a.w.findAll('.skel-row')).toHaveLength(4);
    expect(a.w.find('[data-ap-count]').exists()).toBe(false);
    a.w.unmount();
    vi.unstubAllGlobals();
    let n = 0;
    stubFetch({ [`GET ${P}/approvals`]: () => (++n === 1 ? [500, { status: 500, code: 'INTERNAL', title: 'x', detail: 'boom', requestId: 'req-6d02b4' }] : answer(SAMPLE())) });
    const b = await open(ADMIN);
    expect(b.w.find('[data-problem]').attributes('data-code')).toBe('INTERNAL');
    expect(b.w.find('[data-problem] strong').text()).toBe("Couldn't load approvals");
    expect(b.w.find('[data-problem]').text()).toContain('boom'); // the server's detail stays
    await b.w.find('[data-problem] button').trigger('click');
    await flushPromises();
    expect(b.w.findAll('[data-table=approvals] tbody tr')).toHaveLength(4);
    b.w.unmount();
  });

  it('503 on a refetch: the "database busy" callout over the last list', async () => {
    let n = 0;
    stubFetch({ [`GET ${P}/approvals`]: () => (++n === 1 ? answer(SAMPLE()) : [503, { status: 503, code: 'DB_BUSY', title: 'busy', detail: 'busy' }]) });
    const { w, qc } = await open(ADMIN);
    expect(w.find('[data-ap-busy]').exists()).toBe(false);
    await qc.refetchQueries();
    await flushPromises();
    expect(w.find('[data-ap-busy] strong').text()).toBe('The database is busy (503 DB_BUSY)');
    expect(w.find('[data-ap-busy] p').text()).toMatch(/^Showing the list from \d+ s ago\. The Console retries by itself; decisions may fail until it recovers\.$/);
    expect(w.findAll('[data-table=approvals] tbody tr')).toHaveLength(4);
    w.unmount();
  });

  it('a row opens the drawer (?ap=); admin: Approve · Deny · Edit arguments, the facts and the verbatim arguments', async () => {
    stubFetch({ [`GET ${P}/approvals`]: answer(SAMPLE()) });
    const { w, router } = await open(ADMIN);
    expect(w.find('[data-ap-drawer]').exists()).toBe(false);
    await w.find('[data-table=approvals] tr[data-ap="ap-1"]').trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.query['ap']).toBe('ap-1');
    const d = w.find('[data-ap-drawer]');
    expect(d.attributes('aria-label')).toBe('Approval: issue_refund');
    expect(d.find('h2').text()).toBe('issue_refund');
    expect(d.findAll('[data-ap-actions] button').map((b) => b.text())).toEqual(['Approve', 'Deny', 'Edit arguments']);
    expect(d.find('[data-ap-edit]').attributes('disabled')).toBeUndefined();
    expect(d.find('[data-ap-why]').exists()).toBe(false);
    expect(d.findAll('.kv dt').map((x) => x.text())).toEqual(['Time left', 'Waiting', 'Run', 'Session']);
    expect(d.findAll('.kv dd').map((x) => x.text())).toEqual(['0:48 (under a minute)', '2m 10s', '7c1e2f…5c6d7e', 'conv_8f2…4b7aa1f3']);
    expect(d.find('.kv dd a[href*="runs?run=7c1e2f3a4b5c6d7e"]').exists()).toBe(true);
    expect(d.find('[data-args-text]').text()).toBe(SAMPLE()[0]!.args);
    expect(d.find('[data-args-notes]').exists()).toBe(false);
    expect(d.find('[data-ap-gone]').exists()).toBe(false);
    w.unmount();
  });

  it('redacted arguments: verbatim (invalid JSON kept), markers marked, "2 values redacted", Edit off with its reason (Done-when 7, 3)', async () => {
    stubFetch({ [`GET ${P}/approvals`]: answer(SAMPLE()) });
    const { w } = await open(ADMIN, '/p/support-bot/approvals?ap=ap-2');
    const d = w.find('[data-ap-drawer]');
    expect(d.find('[data-args-text]').text()).toBe(SAMPLE()[1]!.args);
    expect(d.findAll('[data-args-text] mark.ap-mark').map((m) => m.text())).toEqual(['[REDACTED:bearer]', '[REDACTED:credential]']);
    expect(d.find('[data-note=redacted]').text()).toBe('2 values redacted');
    expect(d.find('[data-ap-edit]').attributes('disabled')).toBeDefined();
    expect(d.find('[data-ap-edit]').attributes('aria-describedby')).toBe('d-why-ap-2');
    expect(d.find('#d-why-ap-2').text()).toBe('Edit is off: the arguments hold redacted values, and an edit would send the markers to the tool.');
    expect(d.findAll('.kv dd')[3]!.text()).toBe('—');
    w.unmount();
  });

  it('cut arguments: "cut at 64 KiB (N shown)" and Edit off; app gone: the line with the last check and the time left', async () => {
    stubFetch({ [`GET ${P}/approvals`]: answer(SAMPLE()) });
    const a = await open(ADMIN, '/p/support-bot/approvals?ap=ap-4');
    expect(a.w.find('[data-note=cut]').text()).toBe('cut at 64 KiB (55 B shown)');
    expect(a.w.find('#d-why-ap-4').text()).toBe('Edit is off: the arguments were cut at 64 KiB, so the full text is not here.');
    a.w.unmount();
    const b = await open(ADMIN, '/p/support-bot/approvals?ap=ap-3');
    const d = b.w.find('[data-ap-drawer]');
    expect(d.find('.detail-title [data-status=app-gone]').exists()).toBe(true);
    expect(d.find('[data-ap-gone] strong').text()).toBe('App not waiting');
    expect(d.find('[data-ap-gone] p').text()).toBe('The app stopped checking 2 min ago; a decision will probably not be used. It expires in 21:30.');
    expect(d.findAll('[data-ap-actions] button')).toHaveLength(3); // actions stay enabled (§11.1 row 3a)
    b.w.unmount();
  });

  it('member: the "Admins decide" note, the list and the drawer with no action controls (Done-when 4)', async () => {
    stubFetch({ [`GET ${P}/approvals`]: answer(SAMPLE()) });
    const { w } = await open(MEMBER, '/p/support-bot/approvals?ap=ap-1');
    expect(w.find('[data-member-note]').text()).toBe('Members can view the queue. Admins decide.');
    expect(w.findAll('[data-table=approvals] tbody tr')).toHaveLength(4);
    const d = w.find('[data-ap-drawer]');
    expect(d.exists()).toBe(true);
    expect(d.find('[data-ap-actions]').exists()).toBe(false);
    expect(w.findAll('button').map((b) => b.text()).filter((t) => /Approve|Deny|Edit/.test(t))).toEqual([]);
    expect(d.find('[data-args-text]').text()).toBe(SAMPLE()[0]!.args);
    w.unmount();
  });

  it('an id that is not waiting opens no drawer', async () => {
    stubFetch({ [`GET ${P}/approvals`]: answer(SAMPLE()) });
    const { w } = await open(ADMIN, '/p/support-bot/approvals?ap=gone-id');
    expect(w.find('[data-ap-drawer]').exists()).toBe(false);
    w.unmount();
  });
});

describe('nav: Approvals with the waiting count (extra E1)', () => {
  afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = ''; });
  const projects = { projects: [{ id: 'support-bot', name: 'support-bot', createdAt: iso(SERVER - 9 * 86_400_000), lastEventAt: null, keys: 1 }] };
  const shell = (approvals: unknown) => {
    stubFetch({ 'GET /api/auth/me': ADMIN, 'GET /api/projects': projects, [`GET ${P}/budget`]: [404, { status: 404, code: 'NOT_FOUND', title: 'x', detail: 'no route GET /api/projects/support-bot/budget' }], [`GET ${P}/approvals`]: approvals });
    return mountApp(AppShell, { path: '/p/support-bot/runs', pattern: '/p/:projectId/runs' });
  };

  it('Approvals sits under Control with the inbox total as its badge', async () => {
    const { w } = await shell(answer(SAMPLE().slice(0, 3), 3));
    const item = w.find('[data-nav=approvals]');
    expect(item.exists()).toBe(true);
    expect(item.element.closest('[data-nav-group]')!.getAttribute('data-nav-group')).toBe('Control');
    expect(item.attributes('href')).toBe('/p/support-bot/approvals');
    expect(item.find('[data-nav-badge]').text()).toBe('3 waiting');
    expect(item.find('[data-nav-badge]').attributes('title')).toBe('3 waiting');
    w.unmount();
  });

  it('the badge counts past the list cap (total) and hides at 0 or with no answer', async () => {
    const a = await shell(answer(Array.from({ length: 500 }, (_, i) => row({ id: `x${i}` })), 812));
    expect(a.w.find('[data-nav=approvals] [data-nav-badge]').text()).toBe('812 waiting');
    a.w.unmount();
    vi.unstubAllGlobals();
    const b = await shell(answer([]));
    expect(b.w.find('[data-nav=approvals]').exists()).toBe(true);
    expect(b.w.find('[data-nav-badge]').exists()).toBe(false);
    b.w.unmount();
    vi.unstubAllGlobals();
    const c = await shell([500, { status: 500, code: 'INTERNAL', title: 'x', detail: 'x' }]);
    expect(c.w.find('[data-nav-badge]').exists()).toBe(false);
    c.w.unmount();
  });
});

// ---------------------------------------------------------------------------------------------- chunk B: decisions
const dlg = (): HTMLElement | null => document.querySelector<HTMLElement>('[data-dialog]');
const clickEl = async (el: Element | null): Promise<void> => { expect(el).not.toBeNull(); (el as HTMLElement).click(); await flushPromises(); };
const typeIn = async (sel: string, v: string): Promise<void> => { const el = document.querySelector<HTMLTextAreaElement>(sel)!; el.value = v; el.dispatchEvent(new Event('input')); await flushPromises(); };
const posts = (calls: Call[]) => calls.filter((c) => c.method === 'POST');
const decided = (a: ApprovalRow, o: Partial<ApprovalRow>): ApprovalRow => ({ ...a, decidedAt: iso(SERVER), decidedBy: 'ana@example.com', ...o });

describe('Approvals decisions (A1, chunk B)', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.mocked(toast).mockClear(); document.body.innerHTML = ''; });
  /** the inbox answers `list()` (mutable), decisions answer `onPost` */
  const setup = async (o: { me?: Me; path?: string; onPost?: (url: URL, init: RequestInit | undefined) => unknown; history?: () => ApprovalsResponse } = {}) => {
    let rows = SAMPLE();
    const calls = stubFetch({
      [`GET ${P}/approvals`]: (u: URL) => (u.searchParams.get('state') === 'decided' ? (o.history ? o.history() : answer([])) : answer(rows)),
      [`POST ${P}/approvals/*`]: o.onPost ?? ((u: URL) => { const id = u.pathname.split('/')[5]!; const a = rows.find((x) => x.id === id)!; rows = rows.filter((x) => x.id !== id); return decided(a, { state: 'approved' }); }),
    });
    const m = await mountApp(ProjectApprovals, { props: { me: o.me ?? ADMIN }, path: o.path ?? '/p/support-bot/approvals?ap=ap-1', pattern: '/p/:projectId/approvals' });
    return { ...m, calls, drop: (id: string) => { rows = rows.filter((x) => x.id !== id); } };
  };

  it('Approve opens a confirm dialog and sends nothing until Approve (row 4); Cancel sends nothing', async () => {
    const { w, calls } = await setup();
    await clickEl(document.querySelector('[data-ap-approve]'));
    expect(posts(calls)).toHaveLength(0);
    expect(dlg()!.querySelector('h2')!.textContent).toBe('Approve issue_refund?');
    expect(dlg()!.querySelector('.dlg-body')!.textContent!.trim()).toMatch(/^The app runs issue_refund with the arguments as shown\. 0:4\d left\.$/);
    expect([...dlg()!.querySelectorAll('.dlg-foot button')].map((b) => b.textContent!.trim())).toEqual(['Cancel', 'Approve']);
    await clickEl([...dlg()!.querySelectorAll<HTMLElement>('.dlg-foot button')][0]!);
    expect(dlg()).toBeNull();
    expect(posts(calls)).toHaveLength(0);
    w.unmount();
  });

  it('Approve → one POST {decision: approve}; the drawer closes, the "Approved" notice shows and takes focus, the list is re-read', async () => {
    const { w, calls, router } = await setup();
    await clickEl(document.querySelector('[data-ap-approve]'));
    await clickEl(dlg()!.querySelector('[data-ap-confirm]'));
    expect(posts(calls).map((c) => [c.url.pathname, c.body])).toEqual([[`${P}/approvals/ap-1/decision`, { decision: 'approve' }]]);
    await new Promise((r) => setTimeout(r, 5));
    expect(dlg()).toBeNull();
    expect(router.currentRoute.value.query['ap']).toBeUndefined();
    expect(w.find('[data-ap-notice] strong').text()).toBe('Approved issue_refund');
    expect(w.find('[data-ap-notice] p').text()).toBe('The app continues the run with the original arguments.');
    expect(document.activeElement?.hasAttribute('data-ap-notice')).toBe(true);
    expect(w.findAll('[data-table=approvals] tbody tr').map((r) => r.attributes('data-ap'))).toEqual(['ap-2', 'ap-3', 'ap-4']);
    w.unmount();
  });

  it('a double click sends ONE request; the button says "Approving…" and is busy meanwhile', async () => {
    let release: (v: unknown) => void = () => {};
    const { w, calls } = await setup({ onPost: () => new Promise((r) => { release = r; }) });
    await clickEl(document.querySelector('[data-ap-approve]'));
    const btn = dlg()!.querySelector<HTMLButtonElement>('[data-ap-confirm]')!;
    btn.click(); btn.click();
    await flushPromises();
    expect(posts(calls)).toHaveLength(1);
    expect(btn.textContent!.trim()).toBe('Approving…');
    expect(btn.disabled).toBe(true);
    expect(btn.getAttribute('aria-busy')).toBe('true');
    release(decided(SAMPLE()[0]!, { state: 'approved' }));
    await flushPromises();
    expect(dlg()).toBeNull();
    w.unmount();
  });

  it('Deny: optional reason with a 500 counter, sent with the decision; "Denied" toast; an empty reason is not sent', async () => {
    const { w, calls } = await setup();
    await clickEl(document.querySelector('[data-ap-deny]'));
    expect(dlg()!.querySelector('h2')!.textContent).toBe('Deny issue_refund?');
    expect(dlg()!.querySelector('#ap-reason-h')!.textContent).toBe('The model sees “denied by ana@example.com” and this reason. 0 / 500');
    expect(dlg()!.querySelector('#ap-reason')!.getAttribute('maxlength')).toBe('500');
    await typeIn('#ap-reason', 'customer opted out of email');
    expect(dlg()!.querySelector('[data-ap-count]')!.textContent).toBe('27 / 500');
    const btn = dlg()!.querySelector<HTMLButtonElement>('[data-ap-confirm]')!;
    expect(btn.textContent!.trim()).toBe('Deny');
    await clickEl(btn);
    expect(posts(calls)[0]!.body).toEqual({ decision: 'deny', reason: 'customer opted out of email' });
    expect(toast).toHaveBeenCalledWith('Denied');
    w.unmount();
    vi.unstubAllGlobals();
    const b = await setup({ path: '/p/support-bot/approvals?ap=ap-2' });
    await clickEl(document.querySelector('[data-ap-deny]'));
    await clickEl(dlg()!.querySelector('[data-ap-confirm]'));
    expect(posts(b.calls)[0]!.body).toEqual({ decision: 'deny' });
    b.w.unmount();
  });

  it('Edit: off on redacted arguments (no dialog); on clean ones prefilled, JSON and object checked before sending, then {decision: edit, args}', async () => {
    const r = await setup({ path: '/p/support-bot/approvals?ap=ap-2' });
    const off = document.querySelector<HTMLButtonElement>('[data-ap-edit]')!;
    expect(off.disabled).toBe(true);
    off.click(); await flushPromises();
    expect(dlg()).toBeNull();
    r.w.unmount();
    vi.unstubAllGlobals();
    const { w, calls } = await setup();
    await clickEl(document.querySelector('[data-ap-edit]'));
    expect(dlg()!.querySelector('h2')!.textContent).toBe('Edit arguments of issue_refund');
    expect(document.querySelector<HTMLTextAreaElement>('#ap-edit')!.value).toBe(SAMPLE()[0]!.args);
    expect(dlg()!.querySelector('#ap-edit-h')!.textContent).toBe("The tool runs with these arguments instead of the model's. At most 64 KiB.");
    await typeIn('#ap-edit', '{"order_id":"ord_88213","amount_usd":40,');
    await clickEl(dlg()!.querySelector('[data-ap-confirm]'));
    expect(dlg()!.querySelector('[data-ap-edit-error]')!.textContent).toMatch(/^This is not valid JSON: /);
    await typeIn('#ap-edit', '["ord_88213", 40]');
    await clickEl(dlg()!.querySelector('[data-ap-confirm]'));
    expect(dlg()!.querySelector('[data-ap-edit-error]')!.textContent).toBe('Arguments must be a JSON object ({…}), not an array or a value.');
    expect(posts(calls)).toHaveLength(0);
    await typeIn('#ap-edit', '{"order_id":"ord_88213","amount_usd":40}');
    expect(dlg()!.querySelector('[data-ap-edit-error]')).toBeNull();
    await clickEl(dlg()!.querySelector('[data-ap-confirm]'));
    expect(posts(calls)[0]!.body).toEqual({ decision: 'edit', args: { order_id: 'ord_88213', amount_usd: 40 } });
    expect(toast).toHaveBeenCalledWith('Approved with edits');
    w.unmount();
  });

  it('Edit: the server\'s APPROVAL_EDIT_SECRET and APPROVAL_INVALID show on the field and the dialog stays open', async () => {
    let code = 'APPROVAL_EDIT_SECRET';
    const { w } = await setup({ onPost: () => [400, { status: 400, code, title: 'x', detail: code === 'APPROVAL_INVALID' ? 'args.note: holds U+0000 or an unpaired surrogate' : 'secret' }] });
    await clickEl(document.querySelector('[data-ap-edit]'));
    dlg()!.querySelector<HTMLButtonElement>('[data-ap-confirm]')!.focus(); // a mouse click focuses the button in a browser
    await clickEl(dlg()!.querySelector('[data-ap-confirm]'));
    expect(dlg()!.querySelector('[data-ap-edit-error]')!.textContent).toMatch(/^The edit contains a secret pattern \(APPROVAL_EDIT_SECRET\)\. Secrets are not typed into the Console/);
    await flushPromises();
    expect(document.activeElement?.id).toBe('ap-edit'); // vision pass: the field keeps focus with the server's message
    expect(dlg()!.querySelector('#ap-edit')!.getAttribute('aria-invalid')).toBe('true');
    code = 'APPROVAL_INVALID';
    await clickEl(dlg()!.querySelector('[data-ap-confirm]'));
    expect(dlg()!.querySelector('[data-ap-edit-error]')!.textContent).toBe('Args.note: holds U+0000 or an unpaired surrogate. (APPROVAL_INVALID)');
    w.unmount();
  });

  it('409 already decided: the dialog and drawer close, "Already approved by Rui Costa · decided N s ago" (row 7)', async () => {
    const { w, router } = await setup({ onPost: () => [409, { status: 409, code: 'APPROVAL_ALREADY_DECIDED', title: 'x', detail: 'already approved by Rui Costa', state: 'approved', decidedBy: 'Rui Costa', decidedAt: iso(SERVER - 3 * SEC) }] });
    await clickEl(document.querySelector('[data-ap-approve]'));
    await clickEl(dlg()!.querySelector('[data-ap-confirm]'));
    expect(dlg()).toBeNull();
    expect(router.currentRoute.value.query['ap']).toBeUndefined();
    expect(w.find('[data-ap-notice]').classes()).toContain('callout-warning');
    expect(w.find('[data-ap-notice] strong').text()).toBe('Already approved by Rui Costa');
    expect(w.find('[data-ap-notice] p').text()).toMatch(/^issue_refund was decided \d+ s ago, before your answer\. The row moved to History\.$/);
    w.unmount();
  });

  it('409 expired and 409 cancelled close the dialog with their notices; another refusal stays in the dialog as an alert', async () => {
    for (const [code, title] of [['APPROVAL_EXPIRED', 'issue_refund expired while the dialog was open'], ['APPROVAL_CANCELLED', 'issue_refund was cancelled: the run was stopped']] as const) {
      const { w } = await setup({ onPost: () => [409, { status: 409, code, title: 'x', detail: 'x', state: code === 'APPROVAL_EXPIRED' ? 'expired' : 'cancelled' }] });
      await clickEl(document.querySelector('[data-ap-deny]'));
      await clickEl(dlg()!.querySelector('[data-ap-confirm]'));
      expect(dlg()).toBeNull();
      expect(w.find('[data-ap-notice] strong').text()).toBe(title);
      w.unmount();
      vi.unstubAllGlobals();
      document.body.innerHTML = '';
    }
    const { w } = await setup({ onPost: () => [403, { status: 403, code: 'FORBIDDEN', title: 'x', detail: 'admins only' }] });
    await clickEl(document.querySelector('[data-ap-approve]'));
    await clickEl(dlg()!.querySelector('[data-ap-confirm]'));
    expect(dlg()!.querySelector('[data-form-alert]')!.getAttribute('data-code')).toBe('403 FORBIDDEN');
    expect(w.find('[data-ap-notice]').exists()).toBe(false);
    w.unmount();
  });

  it('a 200 for the same decision again (a repeat) is a success', async () => {
    const { w } = await setup({ onPost: () => decided(SAMPLE()[0]!, { state: 'approved' }) });
    await clickEl(document.querySelector('[data-ap-approve]'));
    await clickEl(dlg()!.querySelector('[data-ap-confirm]'));
    expect(w.find('[data-ap-notice] strong').text()).toBe('Approved issue_refund');
    w.unmount();
  });

  it('a decision on an app-gone row: recorded, with the "will probably not run" notice', async () => {
    const { w } = await setup({ path: '/p/support-bot/approvals?ap=ap-3' });
    await clickEl(document.querySelector('[data-ap-approve]'));
    await clickEl(dlg()!.querySelector('[data-ap-confirm]'));
    expect(w.find('[data-ap-notice] strong').text()).toBe('Approved delete_customer_data');
    expect(w.find('[data-ap-notice] p').text()).toBe('Recorded and audited. The app was not waiting, so the tool will probably not run; a restarted app asks again as a new row.');
    w.unmount();
  });

  it('the live event drops the open call (decided by someone else): the dialog closes with who decided, from History (Done-when 6)', async () => {
    const other = (): ApprovalsResponse => ({ now: iso(SERVER), total: null, next: null, approvals: [decided(SAMPLE()[0]!, { state: 'denied', decidedBy: 'Rui Costa', decidedAt: iso(SERVER - 2 * SEC), reason: 'no' })] });
    const { w, qc, drop, calls } = await setup({ history: other });
    await clickEl(document.querySelector('[data-ap-approve]'));
    expect(dlg()).not.toBeNull();
    drop('ap-1');
    await applyLiveEvent(qc, { type: 'approvals', projects: { 'support-bot': true } });
    await flushPromises(); await flushPromises();
    expect(dlg()).toBeNull();
    expect(posts(calls)).toHaveLength(0);
    expect(w.find('[data-ap-notice] strong').text()).toBe('Already denied by Rui Costa');
    expect(w.findAll('[data-table=approvals] tbody tr')).toHaveLength(3);
    w.unmount();
  });

  it('the countdown reaching 0:00 while the dialog is open: it closes with "expired while the dialog was open"', async () => {
    let rows = [row({ expiresAt: iso(SERVER + 1_200) })];
    const calls = stubFetch({ [`GET ${P}/approvals`]: () => answer(rows) });
    const { w } = await mountApp(ProjectApprovals, { props: { me: ADMIN }, path: '/p/support-bot/approvals?ap=ap-1', pattern: '/p/:projectId/approvals' });
    await clickEl(document.querySelector('[data-ap-deny]'));
    expect(dlg()).not.toBeNull();
    rows = [];
    await new Promise((r) => setTimeout(r, 2_600));
    await flushPromises();
    expect(dlg()).toBeNull();
    expect(w.find('[data-ap-notice] strong').text()).toBe('issue_refund expired while the dialog was open');
    expect(posts(calls)).toHaveLength(0);
    w.unmount();
  });

  it('the nav badge follows the same query: the live event changes the count', async () => {
    let rows = SAMPLE();
    const projects = { projects: [{ id: 'support-bot', name: 'support-bot', createdAt: iso(SERVER), lastEventAt: null, activeKeys: 1 }] };
    stubFetch({ 'GET /api/auth/me': ADMIN, 'GET /api/projects': projects, [`GET ${P}/budget`]: [404, { status: 404, code: 'NOT_FOUND', title: 'x', detail: 'no route' }], [`GET ${P}/approvals`]: () => answer(rows) });
    const { w, qc } = await mountApp(AppShell, { path: '/p/support-bot/runs', pattern: '/p/:projectId/runs' });
    expect(w.find('[data-nav-badge]').text()).toBe('4 waiting');
    rows = rows.slice(1);
    await applyLiveEvent(qc, { type: 'approvals', projects: { 'support-bot': true } });
    await flushPromises();
    expect(w.find('[data-nav-badge]').text()).toBe('3 waiting');
    w.unmount();
  });
});

// ---------------------------------------------------------------------------------------------- chunk C: History
const HIST = (): ApprovalRow[] => [
  decided(row({ id: 'h-1', tool: 'issue_refund', runId: '1111aaaa2222bbbb' }), { state: 'approved', decidedBy: 'Ana Lima <ana@example.org>', decidedAt: iso(SERVER - 12 * MIN) }),
  decided(row({ id: 'h-2', tool: 'send_email', runId: '3333cccc4444dddd' }), { state: 'denied', decidedBy: 'Ana Lima', decidedAt: iso(SERVER - 41 * MIN), reason: 'customer opted out of email' }),
  decided(row({ id: 'h-3', tool: 'update_ticket_status' }), { state: 'edited', decidedBy: 'Rui Costa', decidedAt: iso(SERVER - 65 * MIN) }),
  decided(row({ id: 'h-4', tool: 'issue_refund' }), { state: 'approved', outcome: 'too_late', decidedBy: 'Rui Costa', decidedAt: iso(SERVER - 140 * MIN) }),
  decided(row({ id: 'h-5', tool: 'close_account' }), { state: 'expired', decidedBy: null, decidedAt: iso(SERVER - 182 * MIN) }),
  decided(row({ id: 'h-6', tool: 'send_sms' }), { state: 'cancelled', decidedBy: null, decidedAt: iso(SERVER - 344 * MIN) }),
  decided(row({ id: 'h-7', tool: 'add_ticket_note' }), { state: 'edited', outcome: 'too_late', decidedBy: 'Ana Lima', decidedAt: iso(SERVER - 26 * HOUR) }),
  decided(row({ id: 'h-8', tool: 'send_email' }), { state: 'denied', decidedBy: 'Rui Costa', decidedAt: iso(SERVER - 30 * HOUR), reason: null }),
  // D26: approved while the app was not waiting (approvals.js:42, h-8)
  decided(row({ id: 'h-9', tool: 'delete_customer_data' }), { state: 'approved', decidedBy: 'Rui Costa', decidedAt: iso(SERVER - 31 * HOUR), decidedAppGone: true }),
];

describe('Approvals History (A1, chunk C; Done-when 10)', () => {
  afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = ''; });
  const hist = (approvals: ApprovalRow[], next: string | null = null): ApprovalsResponse => ({ now: iso(SERVER), total: null, next, approvals });
  const mountWith = async (pages: Record<string, ApprovalsResponse>, pending = answer(SAMPLE())) => {
    const calls = stubFetch({ [`GET ${P}/approvals`]: (u: URL) => (u.searchParams.get('state') === 'decided' ? pages[u.searchParams.get('cursor') ?? ''] : pending) });
    const m = await mountApp(ProjectApprovals, { props: { me: ADMIN }, path: '/p/support-bot/approvals', pattern: '/p/:projectId/approvals' });
    return { ...m, calls };
  };

  it('newest first in the server order: Tool · Result · By · When · Note · Run, with every state pill and note', async () => {
    const { w } = await mountWith({ '': hist(HIST()) });
    expect(w.find('#ap-h-hist').text()).toBe('History · newest first · kept up to 30 days');
    expect(w.findAll('[data-table=approval-history] th').map((t) => t.text())).toEqual(['Tool', 'Result', 'By', 'When', 'Note', 'Run']);
    const rows = w.findAll('[data-table=approval-history] tbody tr');
    expect(rows.map((r) => r.attributes('data-hist'))).toEqual(['h-1', 'h-2', 'h-3', 'h-4', 'h-5', 'h-6', 'h-7', 'h-8', 'h-9']);
    const cells = rows.map((r) => r.findAll('td').map((c) => c.text()));
    expect(cells.map((c) => c[1])).toEqual(['Approved', 'Denied', 'Edited', 'Approved, too late', 'Expired', 'Cancelled', 'Edited, too late', 'Denied', 'Approved']);
    expect(cells.map((c) => c[2])).toEqual(['Ana Lima', 'Ana Lima', 'Rui Costa', 'Rui Costa', '—', '—', 'Ana Lima', 'Rui Costa', 'Rui Costa']);
    // D32: the name only, the full label on hover
    expect(rows[0]!.find('[data-by]').attributes('title')).toBe('Ana Lima <ana@example.org>');
    expect(cells.map((c) => c[3])).toEqual(['12 min ago', '41 min ago', '1 h ago', '2 h ago', '3 h ago', '6 h ago', '1 d ago', '1 d ago', '1 d ago']);
    expect(cells.map((c) => c[4])).toEqual(['', '“customer opted out of email”', 'ran with edited arguments', 'not run: the answer reached the app after its deadline',
      'nobody decided in time; the app denied the call', 'the run was stopped', 'not run: the answer reached the app after its deadline', 'no reason given',
      'the app was not waiting; nothing ran']);
    expect(rows[3]!.find('[data-status]').attributes('data-status')).toBe('warn');
    expect(rows[7]!.find('[data-note]').classes()).toContain('muted');
    expect(rows[0]!.find('.ap-run a').attributes('href')).toBe('/p/support-bot/runs?run=1111aaaa2222bbbb');
    expect(cells[0]![5]).toBe('1111…bbbb');
    w.unmount();
  });

  it('a note is one line cut with an ellipsis, the full text in its title; Run keeps its own minimum width (the 6.0 overlap fix)', async () => {
    const { w } = await mountWith({ '': hist(HIST()) });
    const note = w.find('[data-hist="h-4"] [data-note]');
    expect(note.classes()).toContain('trunc');
    expect(note.attributes('title')).toBe('not run: the answer reached the app after its deadline');
    expect(w.find('[data-hist="h-4"] td.ap-note').exists()).toBe(true);
    expect(w.find('[data-hist="h-4"] td.ap-run').exists()).toBe(true);
    // the widths themselves (cut at 300 px, Run ≥ 104 px, approvals.css:34-37) are measured in a real browser in chunk D
    // (the overlap check of the 6.0 drill: no two cells' painted text intersect)
    expect(w.find('[data-table=approval-history] table').classes()).toContain('ap-hist');
    w.unmount();
  });

  it('"Load more" while there is a next cursor: the older page appends below; gone after the last page', async () => {
    const all = HIST();
    const { w, calls } = await mountWith({ '': hist(all.slice(0, 4), 'c-2'), 'c-2': hist(all.slice(4), null) });
    expect(w.findAll('[data-table=approval-history] tbody tr')).toHaveLength(4);
    await w.find('[data-history-more]').trigger('click');
    await flushPromises();
    expect(calls.some((c) => c.url.searchParams.get('cursor') === 'c-2' && c.url.searchParams.get('state') === 'decided')).toBe(true);
    expect(w.findAll('[data-table=approval-history] tbody tr').map((r) => r.attributes('data-hist'))).toEqual(all.map((h) => h.id));
    expect(w.find('[data-history-more]').exists()).toBe(false);
    w.unmount();
  });

  it('empty: the one line; hidden while the inbox loads or fails', async () => {
    const a = await mountWith({ '': hist([]) });
    expect(a.w.find('[data-history-empty]').text()).toBe('Nothing decided yet. Decided, expired and cancelled calls are kept up to 30 days.');
    a.w.unmount();
    vi.unstubAllGlobals();
    stubFetch({ [`GET ${P}/approvals`]: (u: URL) => (u.searchParams.get('state') === 'decided' ? hist(HIST()) : [500, { status: 500, code: 'INTERNAL', title: 'x', detail: 'x' }]) });
    const b = await mountApp(ProjectApprovals, { props: { me: ADMIN }, path: '/p/support-bot/approvals', pattern: '/p/:projectId/approvals' });
    expect(b.w.find('[data-history]').exists()).toBe(false);
    b.w.unmount();
  });

  it('the live approvals event refetches History page 1 (a decision moves into it)', async () => {
    let page = hist(HIST().slice(1));
    const { w, qc } = await mountWith({ get ''() { return page; } } as Record<string, ApprovalsResponse>);
    expect(w.findAll('[data-table=approval-history] tbody tr')).toHaveLength(8);
    page = hist(HIST());
    await applyLiveEvent(qc, { type: 'approvals', projects: { 'support-bot': true } });
    await flushPromises();
    expect(w.findAll('[data-table=approval-history] tbody tr')).toHaveLength(9);
    w.unmount();
  });
});
