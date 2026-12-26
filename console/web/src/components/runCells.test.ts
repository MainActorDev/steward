/** D33 (7.3, owner-approved deviation from the sketch: all ten runs columns fit at 1280 on Mac and Linux): the error
 *  code sits under the status pill on its own line, and the cost's unpriced count is the compact "+N". */
import { describe, expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import type { RunRow } from '@/api/types';
import RunRowCells from './RunRowCells.vue';

const run = (o: Partial<RunRow>): RunRow => ({
  runId: 'a'.repeat(16), traceId: 'b'.repeat(32), parentSpanId: null, name: 'agent.run', parentRunId: null, status: 'ok', errorCode: null, agentId: 'escalation-router-with-extended-context',
  agentVersion: null, sessionId: null, startedAt: '2026-12-23T10:00:00.000Z', endedAt: '2026-12-23T10:00:20.000Z', receivedAt: '2026-12-23T10:00:20.000Z',
  durationMs: 20_000, hops: 1, source: 'steward', serviceName: null, serveKey: null, unpricedModel: null, modelCalls: 3, toolCalls: 1, tokens: 100, costUsd: 0.0524, unpricedCalls: 2, current: null, ...o,
});
const cells = (r: RunRow) => mount({ components: { RunRowCells }, setup: () => ({ r }), template: '<table><tbody><tr><RunRowCells :run="r" /></tr></tbody></table>' }, { attachTo: document.body });

describe('run row cells (D33)', () => {
  it('error rows: the code on a second line under the pill; other rows: no second line', () => {
    const e = cells(run({ status: 'error', errorCode: 'PROVIDER_TIMEOUT' }));
    const code = e.find('.c-status .code-under');
    expect(code.text()).toBe('PROVIDER_TIMEOUT');
    expect(code.element.tagName).toBe('SPAN');
    expect(e.find('.c-status').classes()).toContain('c-status-2');
    const ok = cells(run({}));
    expect(ok.find('.c-status .code-under').exists()).toBe(false);
    expect(ok.find('.c-status').classes()).not.toContain('c-status-2');
  });
  it('the cost cell is compact; the agent keeps its full name in the title', () => {
    const w = cells(run({}));
    expect(w.find('.c-cost .unpriced-plus [aria-hidden="true"]').text()).toBe('+2');
    expect(w.find('.c-agent .trunc').attributes('title')).toBe('escalation-router-with-extended-context');
  });
});
