/** G3 for stage 6.3 chunk A (owner pick A1; plan §11.1 rows 1–3a, §13b Done-when 4, 5, 7): the Approvals inbox's
 *  Waiting list in each state, the read-only drawer, and the nav's waiting count (extra E1), against a stubbed API. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import type { ApprovalRow, ApprovalsResponse, Me } from '@/api/types';
import ProjectApprovals from '@/pages/ProjectApprovals.vue';
import AppShell from '@/layouts/AppShell.vue';
import { mountApp, stubFetch } from './testMount';

vi.mock('@/live/useLive', () => ({ startAppLive: vi.fn(), stopAppLive: vi.fn(), reconnectLive: vi.fn() }));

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
  reason: null, editedArgs: null, ...o,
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
