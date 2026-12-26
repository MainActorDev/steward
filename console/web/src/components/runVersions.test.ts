/** G3 for stage 7.3 chunk D (owner pick A1; screen contract §19.10): a run's agent version on the runs list (column
 *  and filter, `ver` → API `agentVersion`, only with an agent), the run peek and the run page. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import type { Me, RunRow, SpanRow } from '@/api/types';
import { runVersion, versionFilterOptions } from '@/agents';
import RunRowCells from './RunRowCells.vue';
import RunPeek from './RunPeek.vue';
import RunsPage from '@/pages/RunsPage.vue';
import TracePage from '@/pages/TracePage.vue';
import { mountApp, stubFetch, type Call } from './testMount';
import { listAnswer } from './agentsSample';

vi.mock('@/live/useLive', async (orig) => ({ ...(await orig<typeof import('@/live/useLive')>()), startAppLive: vi.fn(), stopAppLive: vi.fn(), reconnectLive: vi.fn() }));
const NOW = Date.now();
const iso = (ms: number): string => new Date(ms).toISOString();
const P = '/api/projects/support-bot';
const ME: Me = { logins: true, actor: { kind: 'user', label: 'Ana Lima <ana@example.org>', role: 'admin' }, user: null };
const run = (o: Partial<RunRow> = {}): RunRow => ({
  runId: '890ed4a1b2c3d4e5', traceId: 'aa1c05'.padEnd(32, '0'), parentSpanId: null, name: 'agent.run', parentRunId: null, status: 'ok', errorCode: null, agentId: 'refund-agent',
  agentVersion: '3', sessionId: null, startedAt: iso(NOW - 60_000), endedAt: iso(NOW - 40_000), receivedAt: iso(NOW), durationMs: 20_000,
  hops: 1, source: 'steward', serviceName: null, serveKey: null, unpricedModel: null, modelCalls: 1, toolCalls: 0, tokens: 100, costUsd: 0.01, unpricedCalls: 0, current: null, ...o,
});
const cell = (r: RunRow) => mount({ components: { RunRowCells }, props: ['run'], template: '<table><tbody><tr><RunRowCells :run="run" /></tr></tbody></table>' }, { props: { run: r } }).find('td.ag-c-ver');
const runsAnswer = (runs: RunRow[], running: RunRow[] = []) => ({ runs, running, runningTotal: running.length, next: null, prev: null });

describe('run versions (helpers)', () => {
  it('classifies a run version: number, fallback, other text, none', () => {
    expect([runVersion('3'), runVersion('fallback'), runVersion('2026-12-rc1'), runVersion(null), runVersion('03')]).toEqual([
      { kind: 'number', n: 3 }, { kind: 'fallback' }, { kind: 'text', text: '2026-12-rc1' }, { kind: 'none' }, { kind: 'text', text: '03' },
    ]);
  });
  it('filter options: the six newest, then an older URL version', () => {
    expect(versionFilterOptions(3, '')).toEqual(['3', '2', '1']);
    expect(versionFilterOptions(312, '1')).toEqual(['312', '311', '310', '309', '308', '307', '1']);
    expect(versionFilterOptions(312, '310')).toEqual(['312', '311', '310', '309', '308', '307']);
    expect(versionFilterOptions(null, 'fallback')).toEqual([]);
  });
});

describe('Runs list Version column (§19.10)', () => {
  it('v3 (mono), "Fallback config" (muted italic + why), other text (mono, "Not a Console version number"), none (empty for the eye)', () => {
    const n = cell(run());
    expect([n.text(), n.find('.mono').exists(), n.find('a').exists()]).toEqual(['v3', true, false]);
    const f = cell(run({ agentVersion: 'fallback' })).find('span');
    expect([f.text(), f.classes()]).toEqual(['Fallback config', ['muted', 'ag-fallback']]);
    expect(f.attributes('title')).toBe('The app could not reach the Console at start and used the config it ships');
    const t = cell(run({ agentVersion: '2026-12-rc1' })).find('span');
    expect([t.text(), t.attributes('title')]).toEqual(['2026-12-rc1', 'Not a Console version number']);
    const none = cell(run({ agentVersion: null })).find('span');
    expect([none.text(), none.classes()]).toEqual(['none', ['muted', 'sr-only']]);
  });
});

describe('Runs page: Version column and filter (§19.10)', () => {
  afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = ''; });
  const open = (path: string) => {
    const calls = stubFetch({ [`GET ${P}/runs`]: runsAnswer([run(), run({ runId: 'b'.repeat(16), agentVersion: 'fallback' })], [run({ runId: 'c'.repeat(16), status: 'running', endedAt: null, durationMs: null })]), [`GET ${P}/agents`]: listAnswer() });
    return { calls, m: mountApp(RunsPage, { props: { me: ME }, path, pattern: '/p/:projectId/runs' }) };
  };
  const runsCalls = (calls: Call[]) => calls.filter((c) => c.url.pathname === `${P}/runs`);

  it('a Version header right after Agent; the group rows span the extra column; no version filter until an agent is chosen', async () => {
    const { calls, m } = open('/p/support-bot/runs');
    const { w } = await m;
    expect(w.findAll('[data-table=runs] thead th').map((t) => t.text()).slice(2, 6)).toEqual(['Agent', 'Version', 'Caller', 'Duration']); // steward serve S5 adds Caller after Version (§22.2)
    expect(w.findAll('.a-group-row th').map((t) => t.attributes('colspan'))).toEqual(['11', '11']);
    expect(w.find('[data-run="890ed4a1b2c3d4e5"] td.ag-c-ver').text()).toBe('v3');
    expect(w.find('[data-filter-ver]').exists()).toBe(false);
    expect(runsCalls(calls)[0]!.url.searchParams.has('agentVersion')).toBe(false);
  });

  it('?agent=refund-agent&ver=3 sends agentVersion=3 and shows "All versions", the newest versions, "Fallback config"', async () => {
    const { calls, m } = open('/p/support-bot/runs?agent=refund-agent&ver=3');
    const { w } = await m;
    const p = runsCalls(calls)[0]!.url.searchParams;
    expect([p.get('agent'), p.get('agentVersion')]).toEqual(['refund-agent', '3']);
    const sel = w.find('[data-filter-ver]');
    expect(sel.attributes('aria-label')).toBe('Version');
    expect(sel.findAll('option').map((o) => o.text())).toEqual(['All versions', 'v3', 'v2', 'v1', 'Fallback config']);
    expect((sel.element as HTMLSelectElement).value).toBe('3');
  });

  it('an older version in the URL is listed after the six newest; ver without an agent is not sent', async () => {
    const a = open('/p/support-bot/runs?agent=triage&ver=1');
    const w = (await a.m).w;
    expect(w.find('[data-filter-ver]').findAll('option').map((o) => o.text())).toEqual(['All versions', 'v312', 'v311', 'v310', 'v309', 'v308', 'v307', 'v1', 'Fallback config']);
    w.unmount(); vi.unstubAllGlobals();
    const b = open('/p/support-bot/runs?ver=3');
    await b.m;
    expect(runsCalls(b.calls)[0]!.url.searchParams.has('agentVersion')).toBe(false);
  });

  it('choosing a version puts ver= in the URL (fallback too); choosing another agent clears it; Clear all clears it', async () => {
    const { m } = open('/p/support-bot/runs?agent=refund-agent');
    const { w, router } = await m;
    await w.find('[data-filter-ver]').setValue('fallback');
    await flushPromises();
    expect(router.currentRoute.value.query).toMatchObject({ agent: 'refund-agent', ver: 'fallback' });
    await w.find('[data-filter-agent]').setValue('support-bot');
    await flushPromises();
    expect(router.currentRoute.value.query['ver']).toBeUndefined();
    await w.find('[data-filter-ver]').setValue('7');
    await flushPromises();
    expect(router.currentRoute.value.query['ver']).toBe('7');
    await w.find('[data-filters] [data-action=filter-clear]').trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.query).toEqual({});
  });
});

describe('Run peek and run page: the version line (§19.10)', () => {
  afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = ''; });
  const peek = (r: RunRow) => mountApp(RunPeek, { props: { run: r, projectId: 'support-bot' } });

  it('peek: a Version row after Agent, "Version 3" linking to the version; fallback muted; text plain; none hides the row', async () => {
    stubFetch({});
    const a = (await peek(run())).w;
    const kvs = [...document.querySelectorAll('[data-peek] .kv dt')].map((d) => d.textContent);
    expect(kvs.slice(0, 2)).toEqual(['Agent', 'Version']);
    const link = document.querySelector<HTMLAnchorElement>('[data-peek-version] a')!;
    expect([link.textContent, link.getAttribute('href')]).toEqual(['Version 3', '/p/support-bot/agents/refund-agent/versions/3']);
    a.unmount(); document.body.innerHTML = '';
    await peek(run({ agentVersion: 'fallback' }));
    expect(document.querySelector('[data-peek-version] .ag-fallback')!.textContent).toBe('Fallback config');
    document.body.innerHTML = '';
    await peek(run({ agentVersion: '2026-12-rc1' }));
    expect(document.querySelector('[data-peek-version] a')).toBeNull();
    expect(document.querySelector('[data-peek-version]')!.textContent).toBe('Version2026-12-rc1');
    document.body.innerHTML = '';
    await peek(run({ agentVersion: null }));
    expect(document.querySelector('[data-peek-version]')).toBeNull();
  });

  it('run page: a Version stat after Agent, "Version 3" linking to the version; no version → no stat', async () => {
    const root = { spanId: 'r1', parentSpanId: null, runId: 'r1', kind: 'run', name: 'agent.run', status: 'ok', errorCode: null, startedAt: iso(NOW - 60_000), endedAt: iso(NOW - 40_000), receivedAt: iso(NOW), agentId: 'refund-agent', agentVersion: '3', sessionId: null, attrs: {}, usage: null } as SpanRow;
    for (const [v, expected] of [['3', 'Version 3'], [null, null]] as const) {
      stubFetch({ [`GET ${P}/runs/r1/trace`]: { run: run({ runId: 'r1', agentVersion: v }), spans: [root], truncated: false }, 'GET /api/projects': { projects: [] } });
      const { w } = await mountApp(TracePage, { props: { me: ME }, path: '/p/support-bot/runs/r1', pattern: '/p/:projectId/runs/:runId' });
      const stats = w.findAll('[data-stats] .a-stat dt').map((d) => d.text());
      if (expected) {
        expect(stats.slice(1, 3)).toEqual(['Agent', 'Version']);
        expect(w.find('[data-stat-version] a').text()).toBe(expected);
        expect(w.find('[data-stat-version] a').attributes('href')).toBe('/p/support-bot/agents/refund-agent/versions/3');
      } else {
        expect(stats).not.toContain('Version');
      }
      w.unmount(); vi.unstubAllGlobals(); document.body.innerHTML = '';
    }
  });
});
