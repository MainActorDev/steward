/** Runs: Caller column + caller filter (steward serve S5; screen contract §22.2; sketch serve.js `?v10=a`, sheets runs.png,
 *  runs-filtered.png). */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import type { Me, RunRow, SpanRow } from '@/api/types';
import RunsPage from '@/pages/RunsPage.vue';
import TracePage from '@/pages/TracePage.vue';
import RunRowCells from './RunRowCells.vue';
import RunFiltersBar from './RunFilters.vue';
import { SAMPLE_KEYS } from './serveSample';
import { mountApp, stubFetch, type Call } from './testMount';

vi.mock('@/live/useLive', async (orig) => ({ ...(await orig<typeof import('@/live/useLive')>()), startAppLive: vi.fn(), stopAppLive: vi.fn(), reconnectLive: vi.fn() }));
const ME: Me = { logins: true, actor: { kind: 'user', label: 'Cy Park <cy@example.org>', role: 'member' }, user: null };
const P = '/api/projects/support-bot';
const run = (o: Partial<RunRow> = {}): RunRow => ({
  runId: 'a'.repeat(16), traceId: 'b'.repeat(32), parentSpanId: null, name: 'agent.run', parentRunId: null, status: 'ok', errorCode: null, agentId: 'support',
  agentVersion: null, sessionId: null, startedAt: '2026-12-23T10:00:00.000Z', endedAt: '2026-12-23T10:00:20.000Z', receivedAt: '2026-12-23T10:00:20.000Z',
  durationMs: 20_000, hops: 1, source: 'steward', serviceName: null, serveKey: null, unpricedModel: null, modelCalls: 3, toolCalls: 1, tokens: 100, costUsd: 0.05, unpricedCalls: 0, current: null, ...o,
});
const cells = (r: RunRow) => mount({ components: { RunRowCells }, setup: () => ({ r }), template: '<table><tbody><tr><RunRowCells :run="r" /></tr></tbody></table>' });
const runsCalls = (calls: Call[]) => calls.filter((c) => c.url.pathname === `${P}/runs`).map((c) => c.url.searchParams);
const PROD = { id: 'c7e2a90d14b6f358', label: 'serve (production)' };

afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = ''; });

describe('caller line (§22.2; owner ruling STACK: a second line in the Agent cell, as the error code under the pill)', () => {
  it('the key\'s label under the agent, small, title "serve key {label} ({id})", read as "Caller: …"', () => {
    const w = cells(run({ serveKey: PROD }));
    const td = w.get('td.c-agent');
    expect(td.classes()).toContain('c-agent-2');
    const c = td.get('.sv-caller-under');
    expect([c.text(), c.attributes('title')]).toEqual(['Caller: serve (production)', 'serve key serve (production) (c7e2a90d14b6f358)']);
    expect(c.get('.sr-only').text()).toBe('Caller:');
    expect(c.classes()).toEqual(expect.arrayContaining(['small', 'muted'])); // truncated in the middle (review S5 M1), not at the end
    expect(td.get('.trunc').text()).toBe('support'); // the agent stays the first line
  });
  it('review S5 M1: a long label truncates in the middle: the head gives way, its last 9 characters stay', () => {
    const c = cells(run({ serveKey: { id: 'e'.repeat(16), label: 'serve (production-eu)' } })).get('.sv-caller-under');
    expect([c.get('.mid-h').text(), c.get('.mid-t').text()]).toEqual(['serve (produ', 'ction-eu)']);
    expect(c.text()).toBe('Caller: serve (production-eu)');
    expect(c.classes()).not.toContain('trunc');
    // a short label is one piece (nothing to keep apart)
    const s = cells(run({ serveKey: { id: 'f'.repeat(16), label: 'serve (old)' } })).get('.sv-caller-under');
    expect([s.get('.mid-h').text(), s.find('.mid-t').exists()]).toEqual(['serve (old)', false]);
  });
  it('no caller: no second line (as rows without an error code)', () => {
    const td = cells(run()).get('td.c-agent');
    expect(td.find('.sv-caller-under').exists()).toBe(false);
    expect(td.classes()).not.toContain('c-agent-2');
  });
  it('the released ten cells, no Caller column', () => {
    const tds = cells(run({ serveKey: PROD })).findAll('td');
    expect(tds.length).toBe(10);
    expect(tds[3]!.classes()).toContain('ag-c-ver');
    expect(tds[4]!.classes()).toContain('c-dur');
  });
});

describe('caller filter (§22.2)', () => {
  const callers = SAMPLE_KEYS.filter((k) => k.scope === 'serve');
  const bar = (caller = '') => mount(RunFiltersBar, { props: { filters: { status: [], agent: '', ver: '', q: '', caller }, agents: ['support'], callers } });
  it('"Any caller" then every serve key in the keys table\'s order, a revoked one " · revoked"; after the Agent select', () => {
    const w = bar();
    const sel = w.get('select[data-filter-caller]');
    expect(sel.attributes('aria-label')).toBe('Caller');
    expect(sel.findAll('option').map((o) => [o.attributes('value'), o.text()])).toEqual([
      ['', 'Any caller'], ['c7e2a90d14b6f358', 'serve (production)'], ['9b41d6e0a2c7f835', 'serve (nightly)'], ['a3f9e1c07b5d2864', 'serve (staging)'], ['5e8d2c41f0a7b396', 'serve (old) · revoked'],
    ]);
    const labels = w.findAll('.filters > label.select-wrap').map((l) => l.get('select').attributes('aria-label'));
    expect(labels).toEqual(['Agent', 'Caller']);
  });
  it('review S5 M1: a label too long for the select truncates in the middle (the end stays), the full name as the option\'s name and the select\'s title', () => {
    const long = { id: 'abababababababab', label: 'serve (nightly reconciliation batch, eu-west-1)', revokedAt: null };
    const w = mount(RunFiltersBar, { props: { filters: { status: [], agent: '', ver: '', q: '', caller: long.id }, agents: [], callers: [...callers, long] } });
    const o = w.get('select[data-filter-caller] option[value="abababababababab"]');
    expect([o.text(), o.attributes('aria-label')]).toEqual(['serve (nightl…, eu-west-1)', 'serve (nightly reconciliation batch, eu-west-1)']);
    expect(w.get('select[data-filter-caller]').attributes('title')).toBe('serve (nightly reconciliation batch, eu-west-1)');
    // labels that fit stay whole
    expect(w.get('select[data-filter-caller] option[value="c7e2a90d14b6f358"]').text()).toBe('serve (production)');
  });
  it('choosing one emits it; Clear all appears and clears it with the rest', async () => {
    const w = bar();
    await w.get('select[data-filter-caller]').setValue('9b41d6e0a2c7f835');
    expect((w.emitted('change') as unknown[][])[0]![0]).toEqual({ status: [], agent: '', ver: '', q: '', caller: '9b41d6e0a2c7f835' });
    const on = bar('9b41d6e0a2c7f835');
    await on.get('[data-action=filter-clear]').trigger('click');
    expect((on.emitted('change') as unknown[][])[0]![0]).toEqual({ status: [], agent: '', ver: '', q: '', caller: '' });
  });
  it('review S5 L4: a well-formed id that is not a key of the project shows as "Unknown key {id…}", never raw', () => {
    const w = mount(RunFiltersBar, { props: { filters: { status: [], agent: '', ver: '', q: '', caller: 'ffffffffffffffff' }, agents: [], callers: [] } });
    expect(w.get('select[data-filter-caller]').findAll('option').map((o) => [o.attributes('value'), o.text()])).toEqual([['', 'Any caller'], ['ffffffffffffffff', 'Unknown key ffff…ffff']]);
    // the keys not loaded (yet, or the read failed): it can't say unknown
    const l = mount(RunFiltersBar, { props: { filters: { status: [], agent: '', ver: '', q: '', caller: 'ffffffffffffffff' }, agents: [], callers: [], callersKnown: false } });
    expect(l.findAll('select[data-filter-caller] option').map((o) => o.text())).toEqual(['Any caller', 'Key ffff…ffff']);
  });
});

describe('Runs page with callers (§22.2)', () => {
  const answer = (runs: RunRow[], running: RunRow[] = []) => ({ runs, running, runningTotal: running.length, next: null, prev: null, evalRuns: { count: 0, capped: false, included: false } });
  const open = (path: string, runsAnswer: unknown = answer([run({ serveKey: PROD })])) => {
    const calls = stubFetch({ [`GET ${P}/runs`]: runsAnswer, [`GET ${P}/agents`]: { agents: ['support'], versioned: [] }, [`GET ${P}/keys`]: { keys: SAMPLE_KEYS } });
    return mountApp(RunsPage, { props: { me: ME }, path, pattern: '/p/:projectId/runs' }).then((m) => ({ ...m, calls }));
  };
  it('the released headers (the caller is a line under the agent); the filter lists the project\'s serve keys', async () => {
    const { w } = await open('/p/support-bot/runs');
    expect(w.findAll('[data-table=runs] thead th').map((t) => t.text())).toEqual(['Status', 'Started', 'Agent', 'Version', 'Duration', 'Cost', 'Tokens', 'Calls', 'Run', 'Session']);
    expect(w.get('[data-run] td.c-agent .sv-caller-under').text()).toBe('Caller: serve (production)');
    expect(w.findAll('select[data-filter-caller] option').length).toBe(5);
  });
  it('?serveKey= is read from the URL and sent; choosing a caller writes it and resets the cursor; Clear all removes it', async () => {
    const { w, calls, router } = await open('/p/support-bot/runs?serveKey=c7e2a90d14b6f358&cursor=abc');
    expect(runsCalls(calls).at(-1)!.get('serveKey')).toBe('c7e2a90d14b6f358');
    expect((w.get('select[data-filter-caller]').element as HTMLSelectElement).value).toBe('c7e2a90d14b6f358');
    await w.get('select[data-filter-caller]').setValue('9b41d6e0a2c7f835');
    await flushPromises();
    expect(router.currentRoute.value.query).toEqual({ serveKey: '9b41d6e0a2c7f835' });
    expect(runsCalls(calls).at(-1)!.get('serveKey')).toBe('9b41d6e0a2c7f835');
    await w.get('[data-action=filter-clear]').trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.query).toEqual({});
    expect(runsCalls(calls).at(-1)!.has('serveKey')).toBe(false);
  });
  it('filtered to a key with no runs: the list\'s "No runs match these filters"; its Clear filters clears the caller too', async () => {
    const { w, router } = await open('/p/support-bot/runs?serveKey=a3f9e1c07b5d2864', answer([]));
    expect(w.get('[data-runs-filtered-empty]').text()).toContain('No runs match these filters');
    await w.get('[data-runs-filtered-empty] [data-action=filter-clear]').trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.query).toEqual({});
  });
  it('review S5 L4: a malformed ?serveKey= is dropped with a notice, never sent (no 400 problem block with a Retry that can only fail)', async () => {
    const { w, calls, router } = await open('/p/support-bot/runs?serveKey=NOT-A-KEY&status=error');
    expect(runsCalls(calls).every((q) => !q.has('serveKey'))).toBe(true);
    expect(w.find('[data-problem]').exists()).toBe(false);
    expect(router.currentRoute.value.query).toEqual({ status: 'error' });
    const n = w.get('[data-runs-notice]');
    expect([n.attributes('role'), n.text()]).toEqual(['status', "Caller filter removedThis link's caller filter is not a key id."]);
    expect(w.findAll('[data-run]').length).toBe(1);
    // the next filter change clears the notice
    await w.get('select[data-filter-caller]').setValue('c7e2a90d14b6f358');
    await flushPromises();
    expect(w.find('[data-runs-notice]').exists()).toBe(false);
  });

  it('keys that fail to load leave the filter with "Any caller" only (the runs still show)', async () => {
    stubFetch({ [`GET ${P}/runs`]: answer([run()]), [`GET ${P}/agents`]: { agents: [], versioned: [] } });
    const { w } = await mountApp(RunsPage, { props: { me: ME }, path: '/p/support-bot/runs', pattern: '/p/:projectId/runs' });
    expect(w.findAll('select[data-filter-caller] option').map((o) => o.text())).toEqual(['Any caller']);
    expect(w.findAll('[data-run]').length).toBe(1);
  });
});

describe('run page: the caller line (§22.3)', () => {
  const root = { spanId: 'r1', parentSpanId: null, runId: 'r1', kind: 'run', name: 'agent.run', status: 'ok', errorCode: null, startedAt: '2026-12-23T10:00:00.000Z', endedAt: '2026-12-23T10:00:20.000Z', receivedAt: '2026-12-23T10:00:20.000Z', agentId: 'support', agentVersion: null, sessionId: null, attrs: {}, usage: null } as SpanRow;
  const page = async (r: RunRow, spans: SpanRow[] = [root]) => {
    stubFetch({ [`GET ${P}/runs/r1/trace`]: { run: r, spans, truncated: false, spanTotal: spans.length }, 'GET /api/projects': { projects: [] } });
    return (await mountApp(TracePage, { props: { me: ME }, path: '/p/support-bot/runs/r1', pattern: '/p/:projectId/runs/:runId' })).w;
  };
  it('"Caller: {label}" (bold, title "serve key {id}") as its own line between the title and the ids', async () => {
    const w = await page(run({ runId: 'r1', serveKey: PROD }));
    const subs = w.findAll('.a-head-t > .a-sub');
    expect(subs.length).toBe(2);
    expect(subs[0]!.get('.sv-callerline').text()).toBe('Caller: serve (production)');
    const b = subs[0]!.get('.sv-callerline strong');
    expect([b.text(), b.attributes('title')]).toEqual(['serve (production)', 'serve key c7e2a90d14b6f358']);
    expect(subs[1]!.text()).toContain('run r1');
    expect(w.get('.a-head-t').element.children[0]!.tagName).toBe('H1');
  });
  it('no caller: "Caller: none (the app ran it itself)", the words muted', async () => {
    const w = await page(run({ runId: 'r1' }));
    const l = w.get('.sv-callerline');
    expect(l.text()).toBe('Caller: none (the app ran it itself)');
    expect(l.get('.muted').text()).toBe('none (the app ran it itself)');
  });
  it('not in the empty state (no spans yet)', async () => {
    const w = await page(run({ runId: 'r1', serveKey: PROD }), []);
    expect(w.find('.sv-callerline').exists()).toBe(false);
  });
});
