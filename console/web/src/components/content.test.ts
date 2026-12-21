/** G3 for the stage 4.3 content composites (plan §13.2-5): RedactionMarks, ContentItem per kind / role / truncated /
 *  redacted / error / U+FFFD, ContentTab per K16 state (fetch answered from a table), SpanDetail's Details | Content
 *  tablist (APG keys) and its 6a error callout. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import type { ContentItemRow, ContentResponse, SpanRow } from '@/api/types';
import ContentBox from './ContentBox.vue';
import ContentItem from './ContentItem.vue';
import ContentTab from './ContentTab.vue';
import SpanDetail from './SpanDetail.vue';
import { fffdCount, pieces } from './RedactionMarks';
import { mountApp, stubFetch } from './testMount';

const NOW = Date.now();
const iso = (ms: number): string => new Date(ms).toISOString();
const item = (o: Partial<ContentItemRow> = {}): ContentItemRow => ({
  kind: 'model.input', seq: 0, role: 'user', text: 'hello', toolCalls: null, toolCallId: null, error: false, bytes: 5, storedBytes: 5, truncated: false,
  redactions: { sdk: 0, console: 0 }, ts: iso(NOW), receivedAt: iso(NOW), ...o,
});
const resp = (o: Partial<ContentResponse> = {}): ContentResponse => ({ state: 'shown', contentEnabled: true, retentionContentDays: 30, prefix: null, deleted: null, items: [], next: null, ...o });
const span = (o: Partial<SpanRow> & Pick<SpanRow, 'spanId' | 'kind'>): SpanRow => ({
  parentSpanId: null, runId: 'a'.repeat(16), name: `${o.kind}.call`, status: 'ok', errorCode: null, startedAt: iso(NOW - 10_000), endedAt: iso(NOW - 9_000), receivedAt: iso(NOW),
  agentId: 'refund-agent', agentVersion: null, sessionId: null, attrs: {}, usage: null, ...o,
});
const PROJECTS = { projects: [{ id: 'p1', name: 'P', retentionSpansDays: 365, retentionUsageDays: null, createdAt: iso(NOW), updatedAt: iso(NOW), contentEnabled: true, retentionContentDays: 30, redactionRules: [], redactionFailedAt: null, redactionFailedRule: null, lastEventAt: null, activeKeys: 1 }] };
const CONTENT = '/api/projects/p1/spans/';
afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = ''; });

describe('RedactionMarks: text pieces, never HTML', () => {
  it('markers (built-in and rule), image placeholders and U+FFFD are their own pieces; the rest is text', () => {
    expect(pieces('key [REDACTED:api_key] and [REDACTED:rule:customer_no] [image: a.png] Caf\uFFFD <b>x</b>')).toEqual([
      { t: 'text', text: 'key ' }, { t: 'mark', text: '[REDACTED:api_key]', cls: 'api_key', rule: false }, { t: 'text', text: ' and ' },
      { t: 'mark', text: '[REDACTED:rule:customer_no]', cls: 'customer_no', rule: true }, { t: 'text', text: ' ' }, { t: 'img', text: '[image: a.png]' },
      { t: 'text', text: ' Caf' }, { t: 'fffd' }, { t: 'text', text: ' <b>x</b>' },
    ]);
    expect(fffdCount('a\uFFFDb\uFFFD')).toBe(2);
  });
});

describe('ContentItem (content.js:136-150)', () => {
  it('a user message: prose, position, size; markers are <mark> with an accessible name', () => {
    const w = mount(ContentItem, { props: { item: item({ seq: 12, text: 'card [REDACTED:card] and <img src=x onerror=alert(1)>', storedBytes: 52, redactions: { sdk: 1, console: 0 } }) } });
    expect(w.find('.c-role').text()).toBe('User');
    expect(w.find('pre').classes()).toContain('c-prose');
    expect(w.find('.c-blk-meta').text()).toBe('#12 · 52 B · 1 redacted');
    const m = w.find('mark.redact');
    expect(m.attributes('aria-label')).toBe('redacted card');
    expect(w.find('img').exists()).toBe(false);
    expect(w.find('pre').text()).toContain('<img src=x onerror=alert(1)>');
  });
  it('an assistant message with tool calls; a tool result names its tool and is code', () => {
    const a = mount(ContentItem, { props: { item: item({ role: 'assistant', text: 'checking', toolCalls: [{ id: 'call_1', name: 'get_order', arguments: '{"order_id":"A-1"}' }] }) } });
    expect(a.find('.c-role').text()).toBe('Assistant');
    expect(a.find('.c-call').text()).toContain('get_order');
    expect(a.find('.c-call').text()).toContain('call_1');
    const t = mount(ContentItem, { props: { item: item({ role: 'tool', toolCallId: 'call_1', text: '{}' }), tool: 'get_order' } });
    expect(t.find('.c-role').text()).toBe('Tool result');
    expect(t.find('.c-tool').text()).toBe('get_order');
    expect(t.find('pre').classes()).toContain('c-code');
  });
  it('tool.args / tool.result: Arguments / Result; an error result has the Error pill and the error border', () => {
    expect(mount(ContentItem, { props: { item: item({ kind: 'tool.args', role: null, text: '{}' }) } }).find('.c-role').text()).toBe('Arguments');
    const r = mount(ContentItem, { props: { item: item({ kind: 'tool.result', role: null, text: 'PaymentsError', error: true }) } });
    expect(r.find('.c-role').text()).toBe('Result');
    expect(r.find('[data-status="error"]').text()).toBe('Error');
    expect(r.find('pre').classes()).toContain('c-code-err');
    expect(r.find('.c-blk-meta').text()).not.toContain('#');
  });
  it('truncated: the cut line with both sizes; U+FFFD: shown as text with the count', () => {
    const w = mount(ContentItem, { props: { item: item({ kind: 'tool.result', role: null, text: 'Caf\uFFFD \uFFFD', truncated: true, storedBytes: 65_536, bytes: 210_311 }) } });
    expect(w.find('[data-truncated]').text()).toBe('Showing the first 66 KB of 210 KB. The rest was cut before it was sent.');
    expect(w.findAll('.c-fffd')).toHaveLength(2);
    expect(w.find('[data-sanitized]').text()).toBe('2 characters could not be stored as sent and show as \uFFFD.');
  });
});

describe('ContentTab (content.js:159-195; K16 states)', () => {
  const tab = async (answer: unknown, o: { admin?: boolean; s?: SpanRow } = {}) => {
    const calls = stubFetch({ [`GET ${CONTENT}*`]: answer, 'GET /api/projects': PROJECTS });
    const { w } = await mountApp(ContentTab, { props: { projectId: 'p1', span: o.s ?? span({ spanId: 'm1', kind: 'model' }), isAdmin: o.admin ?? true } });
    await flushPromises();
    return { w, calls };
  };
  it('shown, model call: meta, sections, prefix link to the earlier span (not this one), admin delete', async () => {
    const { w } = await tab(resp({
      prefix: { count: 12, runId: 'b'.repeat(16), spanId: 'e1' },
      items: [item({ kind: 'model.input.prefix', text: '', storedBytes: 0 }), item({ seq: 12, text: 'hi [REDACTED:card]', storedBytes: 100, redactions: { sdk: 1, console: 0 } }), item({ kind: 'model.output', role: 'assistant', text: 'ok', storedBytes: 50 })],
    }));
    expect(w.find('[data-content-meta]').text()).toBe('2 items · 1 redacted · 150 B stored');
    expect(w.findAll('.c-sec-h').map((h) => h.text())).toEqual(['Sent to the model · 1 message new in this call', 'Reply']);
    const a = w.find('[data-content-prefix] a');
    expect(a.attributes('href')).toBe(`/p/p1/runs/${'b'.repeat(16)}?span=e1&tab=content`);
    expect(w.find('[data-action="content-delete-run"]').exists()).toBe(true);
    expect(w.find('[data-content-now-off]').exists()).toBe(false);
  });
  it('member: no Delete action; stored while content is now off: the "now off" line', async () => {
    const { w } = await tab(resp({ contentEnabled: false, items: [item()] }), { admin: false });
    expect(w.find('[data-action="content-delete-run"]').exists()).toBe(false);
    expect(w.find('[data-content-now-off]').text()).toContain('Content capture is now off for this project. What was stored before stays until it is 30 days old.');
  });
  it('a tool span: one "Tool call" section', async () => {
    const { w } = await tab(resp({ items: [item({ kind: 'tool.args', role: null, text: '{}' }), item({ kind: 'tool.result', role: null, text: '{}' })] }), { s: span({ spanId: 't1', kind: 'tool' }) });
    expect(w.findAll('.c-sec-h').map((h) => h.text())).toEqual(['Tool call']);
    expect(w.findAll('[data-content-item]')).toHaveLength(2);
  });
  it('off: what turns it on; the admin gets the settings link, a member does not', async () => {
    const a = await tab(resp({ state: 'off', contentEnabled: false }));
    expect(a.w.find('[data-content-state="off"]').text()).toContain('you turn on Run content for the project');
    expect(a.w.find('[data-content-state="off"] a').attributes('href')).toBe('/admin/projects/p1?section=content');
    const m = await tab(resp({ state: 'off', contentEnabled: false }), { admin: false });
    expect(m.w.find('[data-content-state="off"]').text()).toContain('an admin turns on');
    expect(m.w.find('[data-content-state="off"] a').exists()).toBe(false);
  });
  it('none: the denial names its hook; expired: content and span days; deleted: by whom and when', async () => {
    const d = await tab(resp({ state: 'none' }), { s: span({ spanId: 't2', kind: 'tool', status: 'denied', attrs: { decisions: [{ hook: 'outbound-mail-guard', action: 'deny' }] } }) });
    expect(d.w.find('[data-content-state="none"]').text()).toContain('An interceptor denied this call (outbound-mail-guard).');
    const e = await tab(resp({ state: 'expired' }));
    expect(e.w.find('[data-content-state="expired"]').text()).toContain('This project keeps content 30 days and run details 365 days');
    const x = await tab(resp({ state: 'deleted', deleted: { at: '2026-12-18T09:31:00.000Z', by: 'Ana Lima <ana@example.org>', scope: 'session' } }));
    expect(x.w.find('[data-content-state="deleted"]').text()).toContain('Deleted by Ana Lima <ana@example.org> on');
    expect(x.w.find('[data-content-state="deleted"]').text()).toContain("The content of this run's session was deleted.");
  });
  it('loading: the busy skeleton; error: the problem block with the trace still usable', async () => {
    stubFetch({ [`GET ${CONTENT}*`]: () => new Promise(() => undefined), 'GET /api/projects': PROJECTS });
    const { w } = await mountApp(ContentTab, { props: { projectId: 'p1', span: span({ spanId: 'm1', kind: 'model' }), isAdmin: true } });
    expect(w.find('.c-skel[aria-busy="true"]').exists()).toBe(true);
    const e = await tab([503, { status: 503, code: 'DB_BUSY', detail: 'the database is busy' }]);
    expect(e.w.find('[data-problem]').text()).toContain("Couldn't load this span's content");
    expect(e.w.find('[data-problem]').text()).toContain('The rest of the trace still works.');
  });
  it('Load more fetches the NEXT page by its cursor; every item shows once; then "End of this call\'s content."', async () => {
    const p1 = resp({ items: Array.from({ length: 3 }, (_, i) => item({ seq: i, text: `m${i}` })), next: 'cur-2' });
    const p2 = resp({ items: [item({ seq: 3, text: 'm3' }), item({ kind: 'model.output', role: 'assistant', text: 'done' })], next: null });
    const { w, calls } = await tab((u: URL) => (u.searchParams.get('cursor') === 'cur-2' ? p2 : p1));
    expect(w.find('[data-content-more]').text()).toContain('Showing the first 3 items of this call.');
    await w.find('[data-action="content-load-more"]').trigger('click');
    await flushPromises();
    const urls = calls.filter((c) => c.url.pathname.startsWith(CONTENT)).map((c) => c.url.searchParams.get('cursor'));
    expect(urls).toEqual([null, 'cur-2']);
    expect(w.findAll('[data-content-item] pre').map((p) => p.text())).toEqual(['m0', 'm1', 'm2', 'm3', 'done']);
    expect(w.find('[data-content-end]').text()).toBe("End of this call's content.");
  });
});

describe('SpanDetail: Details | Content tablist and the 6a callout', () => {
  const detail = async (s: SpanRow, answer: unknown = resp(), path = '/p/p1/runs/r1') => {
    stubFetch({ [`GET ${CONTENT}*`]: answer, 'GET /api/projects': PROJECTS });
    return mountApp(SpanDetail, { props: { span: s, spans: [s], traceId: 'a'.repeat(32), projectId: 'p1', isAdmin: true }, path });
  };
  it('a run span has only Details; model and tool spans have Details + Content', async () => {
    expect((await detail(span({ spanId: 'r', kind: 'run' }))).w.findAll('[role="tab"]').map((t) => t.text())).toEqual(['Details']);
    expect((await detail(span({ spanId: 'm', kind: 'model' }))).w.findAll('[role="tab"]').map((t) => t.text())).toEqual(['Details', 'Content']);
  });
  it('arrow keys, Home and End move and activate (roving tabindex; ?tab=content in the URL)', async () => {
    const { w, router } = await detail(span({ spanId: 'm', kind: 'model' }), resp({ items: [item()] }));
    const tl = w.find('[role="tablist"]');
    expect(w.find('[data-tab="details"]').attributes('tabindex')).toBe('0');
    await tl.trigger('keydown', { key: 'ArrowRight' }); await flushPromises();
    expect(router.currentRoute.value.query['tab']).toBe('content');
    expect(w.find('[data-tab="content"]').attributes('aria-selected')).toBe('true');
    expect(w.find('[data-tab="details"]').attributes('tabindex')).toBe('-1');
    expect(w.find('[data-span-content]').exists()).toBe(true);
    await tl.trigger('keydown', { key: 'Home' }); await flushPromises();
    expect(router.currentRoute.value.query['tab']).toBeUndefined();
    await tl.trigger('keydown', { key: 'End' }); await flushPromises();
    expect(router.currentRoute.value.query['tab']).toBe('content');
    await tl.trigger('keydown', { key: 'ArrowLeft' }); await flushPromises();
    expect(w.find('[data-span-detail]').exists()).toBe(true);
  });
  it('6a: a failed tool span with a stored result shows the RESULT\'s first line (redacted, <= 200 chars) and a Content link', async () => {
    const s = span({ spanId: 't', kind: 'tool', status: 'error', errorCode: 'TOOL_THREW' });
    const { w } = await detail(s, resp({ items: [item({ kind: 'tool.args', role: null, text: 'ARGS LINE' }), item({ kind: 'tool.result', role: null, error: true, text: `PaymentsError: 502 key [REDACTED:api_key] ${'x'.repeat(300)}\n    at POST` })] }));
    const line = w.find('[data-callout-result]');
    expect(line.text()).toContain('PaymentsError: 502 key');
    expect(line.text()).not.toContain('ARGS LINE');
    expect(line.text()).not.toContain('at POST');
    expect(line.text().length).toBe(200);
    expect(line.find('mark.redact').exists()).toBe(true);
    expect(w.find('[data-callout="error"] a').attributes('href')).toBe('/p/p1/runs/r1?tab=content');
  });
  it('6a fallback: without stored content the callout stays the code and its meaning', async () => {
    const { w } = await detail(span({ spanId: 't', kind: 'tool', status: 'error', errorCode: 'TOOL_THREW' }), resp({ state: 'none' }));
    expect(w.find('[data-callout-result]').exists()).toBe(false);
    expect(w.find('[data-callout="error"]').text()).toBe('TOOL_THREWthe tool raised an exception');
  });
});

describe('ContentBox (content.js:258-274) and DeleteContentDialog (content.js:228-256)', () => {
  const RUN = 'c'.repeat(16);
  const PV = { items: 31, bytes: 54_210, runs: 3, redactions: 4, deleted: null, backupKeepDays: 14 };
  const box = async (o: { scope?: 'run' | 'session'; admin?: boolean; pv?: unknown; projects?: unknown; del?: unknown } = {}) => {
    const calls = stubFetch({
      'GET /api/projects': o.projects ?? PROJECTS, [`GET /api/projects/p1/runs/${RUN}/content/delete-preview`]: o.pv ?? PV,
      'GET /api/projects/p1/sessions/s%2F1/content/delete-preview': o.pv ?? PV, [`DELETE /api/projects/p1/*`]: o.del ?? { items: 31, bytes: 54_210, runs: 3 },
    });
    const { w } = await mountApp(ContentBox, { props: { scope: o.scope ?? 'run', projectId: 'p1', id: o.scope === 'session' ? 's/1' : RUN, isAdmin: o.admin ?? true, startedAt: '2026-12-01T10:00:00.000Z' } });
    return { w, calls };
  };
  it('run: stored items with sub-runs, values redacted, kept until (content days); admin delete; member none', async () => {
    const { w } = await box();
    const t = w.find('[data-content-box]').text();
    for (const s of ['Run content', 'Stored31 items · 54 KB incl. 2 sub-runs', 'Redacted4 values', 'Kept until2026-12-31 (30 days)', 'Delete content']) expect(t).toContain(s);
    expect((await box({ admin: false })).w.find('[data-action="content-delete"]').exists()).toBe(false);
  });
  it('deleted: "Deleted by … on …"; off: the off line with an admin settings link', async () => {
    expect((await box({ pv: { ...PV, items: 0, deleted: { at: '2026-12-18T09:31:00.000Z', by: 'Ana Lima <ana@example.org>', scope: 'run' } } })).w.find('[data-content-box-deleted]').text()).toMatch(/^Deleted by Ana Lima <ana@example.org> on .+\.$/);
    const off = { projects: { projects: [{ ...PROJECTS.projects[0], contentEnabled: false }] } };
    const w = (await box(off)).w;
    expect(w.find('[data-content-box-off]').text()).toBe('Content capture is off for this project. Run content settings');
    expect(w.find('[data-content-box-off] a').attributes('href')).toBe('/admin/projects/p1?section=content');
  });
  it('session: items from runs; the dialog shows the preview counts, the backups days, and sends the typed id', async () => {
    const { w, calls } = await box({ scope: 'session' });
    expect(w.find('[data-content-box] p.small').text()).toBe('31 items from 3 runs · 54 KB');
    await w.find('[data-action="content-delete"]').trigger('click');
    await flushPromises();
    const dlg = document.querySelector('[role="dialog"]')!;
    expect(dlg.querySelector('h2')!.textContent).toBe("Delete this session's content?");
    expect(dlg.querySelector('[data-delete-preview]')!.textContent).toContain('31 items from 3 runs, 54 KB');
    expect(dlg.querySelector('[data-backups]')!.textContent).toBe('Backups keep deleted content for up to 14 days. The audit log records who deleted it, with the counts.');
    const go = dlg.querySelector<HTMLButtonElement>('[data-confirm]')!;
    expect(go.disabled).toBe(true);
    const input = dlg.querySelector<HTMLInputElement>('#cd-in')!;
    input.value = 's/1'; input.dispatchEvent(new Event('input'));
    await flushPromises();
    expect(go.disabled).toBe(false);
    go.click();
    await flushPromises();
    const del = calls.find((c) => c.method === 'DELETE')!;
    expect(del.url.pathname).toBe('/api/projects/p1/sessions/s%2F1/content');
    expect(del.body).toEqual({ confirm: 's/1' });
  });
  it('run dialog: sub-runs named, "these runs", not wide', async () => {
    const { w } = await box();
    await w.find('[data-action="content-delete"]').trigger('click');
    await flushPromises();
    const dlg = document.querySelector('[role="dialog"]')!;
    expect(dlg.querySelector('h2')!.textContent).toBe("Delete this run's content?");
    expect(dlg.textContent).toContain(`of run cccccc…cccccc and its 2 sub-runs: 31 items, 54 KB.`);
    expect(dlg.textContent).toContain('Content the app sends again for these runs is refused.');
  });
});
