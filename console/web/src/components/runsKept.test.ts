/** A failed refetch keeps the runs list and the live line (the sketch's "live stream lost" state, runs-live-lost):
 *  when the Console goes away while the list is being refreshed, the page must keep the rows it has and still show
 *  "Live updates paused…", not swap both for the problem block (live.spec "server stopped", reproduced on main). */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import type { Me, RunRow } from '@/api/types';
import RunsPage from '@/pages/RunsPage.vue';
import { mountApp, stubFetch } from './testMount';

vi.mock('@/live/useLive', async (orig) => ({ ...(await orig<typeof import('@/live/useLive')>()), startAppLive: vi.fn(), stopAppLive: vi.fn(), reconnectLive: vi.fn() }));
const P = '/api/projects/support-bot';
const ME: Me = { logins: true, actor: { kind: 'user', label: 'Ana Lima <ana@example.org>', role: 'admin' }, user: null };
const NOW = Date.now();
const run: RunRow = {
  runId: 'a'.repeat(16), traceId: 'b'.repeat(32), parentSpanId: null, name: 'agent.run', parentRunId: null, status: 'ok', errorCode: null, agentId: 'refund-agent',
  agentVersion: null, sessionId: null, startedAt: new Date(NOW - 60_000).toISOString(), endedAt: new Date(NOW - 40_000).toISOString(), receivedAt: new Date(NOW).toISOString(),
  durationMs: 20_000, hops: 1, source: 'steward', serviceName: null, serveKey: null, unpricedModel: null, modelCalls: 1, toolCalls: 0, tokens: 100, costUsd: 0.01, unpricedCalls: 0, current: null,
};

describe('runs page: a failed refetch over a loaded list', () => {
  afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = ''; });
  it('keeps the rows and the live line; no problem block', async () => {
    let down = false;
    stubFetch({
      [`GET ${P}/runs`]: () => (down ? [503, { status: 503, code: 'NETWORK', detail: 'down' }] : { runs: [run], running: [], runningTotal: 0, next: null, prev: null }),
      [`GET ${P}/agents`]: { agents: ['refund-agent'], versioned: [] },
    });
    const { w, qc } = await mountApp(RunsPage, { props: { me: ME }, path: '/p/support-bot/runs', pattern: '/p/:projectId/runs' });
    expect(w.find('[data-live]').exists()).toBe(true);
    down = true;
    await qc.refetchQueries({ queryKey: ['runs'] });
    await flushPromises();
    expect(w.find(`[data-run="${run.runId}"]`).exists()).toBe(true);
    expect(w.find('[data-live]').exists()).toBe(true);
    expect(w.find('[data-problem]').exists()).toBe(false);
  });
  it('a first load that fails still shows the problem block (nothing to keep)', async () => {
    stubFetch({ [`GET ${P}/runs`]: [500, { status: 500, code: 'INTERNAL', detail: 'x', requestId: 'r' }], [`GET ${P}/agents`]: { agents: [], versioned: [] } });
    const { w } = await mountApp(RunsPage, { props: { me: ME }, path: '/p/support-bot/runs', pattern: '/p/:projectId/runs' });
    expect(w.find('[data-problem]').exists()).toBe(true);
    expect(w.find('[data-live]').exists()).toBe(false);
  });
});
