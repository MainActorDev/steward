/** "Include eval runs" on Runs and Errors (screen contract §20.13 S9, sketch evals.js:377-395): the hidden count
 *  ("312 eval runs hidden", "1,000+ eval runs hidden"), the toggle in the URL (`?includeEval=1`) so a shared link,
 *  paging and the live refetch keep it, and the eval-only project's empty state pointing at the toggle. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import type { Me, RunRow } from '@/api/types';
import ErrorsPage from '@/pages/ErrorsPage.vue';
import RunsPage from '@/pages/RunsPage.vue';
import { mountApp, stubFetch } from './testMount';

vi.mock('@/live/useLive', async (orig) => ({ ...(await orig<typeof import('@/live/useLive')>()), startAppLive: vi.fn(), stopAppLive: vi.fn(), reconnectLive: vi.fn() }));
const P = '/api/projects/support-bot';
const ME: Me = { logins: true, actor: { kind: 'user', label: 'Ana Lima <ana@example.org>', role: 'admin' }, user: null };
const NOW = Date.now();
const run = (id: string, sessionId: string | null = null): RunRow => ({
  runId: id.padEnd(16, '0'), traceId: 'b'.repeat(32), parentSpanId: null, name: 'agent.run', parentRunId: null, status: 'ok', errorCode: null, agentId: 'support-bot',
  agentVersion: null, sessionId, startedAt: new Date(NOW - 60_000).toISOString(), endedAt: new Date(NOW - 40_000).toISOString(), receivedAt: new Date(NOW).toISOString(),
  durationMs: 20_000, hops: 1, source: 'steward', serviceName: null, serveKey: null, unpricedModel: null, modelCalls: 1, toolCalls: 0, tokens: 100, costUsd: 0.01, unpricedCalls: 0, current: null,
});
const runsCalls = (calls: { url: URL }[]) => calls.filter((c) => c.url.pathname === `${P}/runs`).map((c) => c.url.searchParams);
const openRuns = (qs = '') => mountApp(RunsPage, { props: { me: ME }, path: `/p/support-bot/runs${qs}`, pattern: '/p/:projectId/runs' });

describe('runs: Include eval runs', () => {
  afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = ''; });

  it('hidden by default with the count; ticking writes ?includeEval=1 and asks for eval runs; "including N eval runs" while included', async () => {
    const calls = stubFetch({
      [`GET ${P}/runs`]: (u: URL) => (u.searchParams.get('includeEval') === '1'
        ? { runs: [run('e1', 'eval:support-replies'), run('a1')], running: [], runningTotal: 0, next: null, prev: null, evalRuns: { count: 1, capped: false, included: true } }
        : { runs: [run('a1')], running: [], runningTotal: 0, next: null, prev: null, evalRuns: { count: 312, capped: false, included: false } }),
      [`GET ${P}/agents`]: { agents: ['support-bot'], versioned: [] },
    });
    const { w, router } = await openRuns();
    expect(runsCalls(calls)[0]!.get('includeEval')).toBeNull();
    expect(w.find('[data-filters] [data-ev-inc]').text()).toBe('Include eval runs');
    expect(w.find<HTMLInputElement>('[data-ev-inc] input').element.checked).toBe(false);
    expect(w.find('[data-ev-hidden]').text()).toBe('312 eval runs hidden');
    await w.find('[data-ev-inc] input').setValue(true);
    await flushPromises();
    expect(router.currentRoute.value.query['includeEval']).toBe('1');
    expect(runsCalls(calls).at(-1)!.get('includeEval')).toBe('1');
    expect(w.findAll('[data-run]')).toHaveLength(2);
    expect(w.find('[data-ev-hidden]').text()).toBe('including 1 eval run');
    expect(w.find<HTMLInputElement>('[data-ev-inc] input').element.checked).toBe(true);
  });

  it('a shared link keeps it; Older keeps it with the cursor; the live refetch of page 1 keeps it; capped count reads 1,000+', async () => {
    const calls = stubFetch({
      [`GET ${P}/runs`]: (u: URL) => ({ runs: [run(u.searchParams.get('cursor') ? 'b2' : 'a1')], running: [], runningTotal: 0, next: u.searchParams.get('cursor') ? null : 'c1', prev: null, evalRuns: { count: 1000, capped: true, included: !!u.searchParams.get('includeEval') } }),
      [`GET ${P}/agents`]: { agents: ['support-bot'], versioned: [] },
    });
    const { w, router, qc } = await openRuns('?includeEval=1');
    expect(runsCalls(calls)[0]!.get('includeEval')).toBe('1');
    await w.find('[data-action=older]').trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.query).toMatchObject({ includeEval: '1', cursor: 'c1' });
    expect([runsCalls(calls).at(-1)!.get('includeEval'), runsCalls(calls).at(-1)!.get('cursor')]).toEqual(['1', 'c1']);
    await router.push({ query: { includeEval: '1' } });
    await flushPromises();
    const n = runsCalls(calls).length;
    await qc.invalidateQueries({ predicate: (q) => q.queryKey[0] === 'runs' && q.queryKey[3] === null }); // what the live view does on a batch
    await flushPromises();
    expect(runsCalls(calls).length).toBe(n + 1);
    expect(runsCalls(calls).at(-1)!.get('includeEval')).toBe('1');
    await w.find('[data-ev-inc] input').setValue(false);
    await flushPromises();
    expect(router.currentRoute.value.query['includeEval']).toBeUndefined();
    expect(w.find('[data-ev-hidden]').text()).toBe('1,000+ eval runs hidden');
  });

  it('only eval runs: the filters stay and the empty state points at the toggle; a truly empty project keeps "No runs yet"', async () => {
    stubFetch({ [`GET ${P}/runs`]: { runs: [], running: [], runningTotal: 0, next: null, prev: null, evalRuns: { count: 312, capped: false, included: false } }, [`GET ${P}/agents`]: { agents: [], versioned: [] } });
    const a = (await openRuns()).w;
    expect(a.find('[data-filters]').exists()).toBe(true);
    expect(a.find('[data-runs-eval-only] strong').text()).toBe('No runs in this range');
    expect(a.find('[data-runs-eval-only] p').text()).toBe('This project has only eval runs: 312 are hidden. Tick Include eval runs above to see them.');
    expect(a.find('[data-runs-empty]').exists()).toBe(false);
    a.unmount(); vi.unstubAllGlobals();
    stubFetch({ [`GET ${P}/runs`]: { runs: [], running: [], runningTotal: 0, next: null, prev: null, evalRuns: { count: 0, capped: false, included: false } }, [`GET ${P}/agents`]: { agents: [], versioned: [] } });
    const b = (await openRuns()).w;
    expect(b.find('[data-runs-empty]').exists()).toBe(true);
    expect(b.find('[data-ev-inc]').exists()).toBe(false);
  });
});

describe('errors: Include eval runs', () => {
  afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = ''; });
  it('the toggle row above the groups; the count; ticking writes ?includeEval=1 and asks for it', async () => {
    const calls = stubFetch({ [`GET ${P}/errors`]: (u: URL) => ({ from: new Date(NOW - 86_400_000).toISOString(), to: new Date(NOW).toISOString(), groups: [], truncated: false, evalRuns: { count: 1000, capped: true, included: !!u.searchParams.get('includeEval') } }) });
    const { w, router } = await mountApp(ErrorsPage, { props: { me: ME }, path: '/p/support-bot/errors', pattern: '/p/:projectId/errors' });
    expect(w.find('[data-ev-err-f] [data-ev-inc]').text()).toBe('Include eval runs');
    expect(w.find('[data-ev-hidden]').text()).toBe('1,000+ eval runs hidden');
    await w.find('[data-ev-inc] input').setValue(true);
    await flushPromises();
    expect(router.currentRoute.value.query['includeEval']).toBe('1');
    expect(calls.filter((c) => c.url.pathname === `${P}/errors`).at(-1)!.url.searchParams.get('includeEval')).toBe('1');
    expect(w.find('[data-ev-hidden]').text()).toBe('including 1,000+ eval runs');
  });
});
