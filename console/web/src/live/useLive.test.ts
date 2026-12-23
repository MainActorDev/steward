import { describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/vue-query';
import { applyLiveEvent, approvalsTouch, touches } from './useLive';

const trace = (runIds: string[]) => ({ run: {}, spans: runIds.map((r) => ({ runId: r })), truncated: false });

describe('live invalidation map (P26)', () => {
  it('a runs event for a project refetches page 1 of its Runs (any filters) and never an older page', () => {
    expect(touches(['runs', 'p4', { status: [], agent: '', ver: '', q: '' }, null], undefined, 'p4', ['a'])).toBe(true);
    expect(touches(['runs', 'p4', { status: ['error'], agent: '', ver: '', q: '' }, null], undefined, 'p4', ['a'])).toBe(true);
    expect(touches(['runs', 'p4', { status: [], agent: '', ver: '', q: '' }, 'cursor'], undefined, 'p4', ['a'])).toBe(false);
  });
  it('only the named project: another project\'s lists stay as they are', () => {
    for (const k of [['runs', 'p3', {}, null], ['agents', 'p3'], ['sessions', 'p3', null], ['errors', 'p3'], ['usage', 'p3', '30d'], ['trace', 'p3', 'a'], ['keys', 'p3']]) {
      expect(touches(k, trace(['a']), 'p4', ['a'])).toBe(false);
    }
  });
  it('an open trace refetches when the event names its run or one of its sub-runs; null names everything', () => {
    expect(touches(['trace', 'p4', 'root'], trace(['root']), 'p4', ['root'])).toBe(true);
    expect(touches(['trace', 'p4', 'root'], trace(['root', 'child']), 'p4', ['child'])).toBe(true);
    expect(touches(['trace', 'p4', 'root'], trace(['root']), 'p4', ['other'])).toBe(false);
    expect(touches(['trace', 'p4', 'root'], trace(['root']), 'p4', null)).toBe(true);
  });
  it('sessions page 1, errors, usage, agents, keys of that project; projects and system always', () => {
    expect(touches(['sessions', 'p4', null], undefined, 'p4', ['a'])).toBe(true);
    expect(touches(['sessions', 'p4', 'c'], undefined, 'p4', ['a'])).toBe(false);
    for (const k of [['errors', 'p4'], ['usage', 'p4', '7d'], ['agents', 'p4'], ['keys', 'p4'], ['session', 'p4', 's']]) expect(touches(k, undefined, 'p4', ['a'])).toBe(true);
    expect(touches(['projects'], undefined, 'p9', ['a'])).toBe(true);
    expect(touches(['system'], undefined, 'p9', ['a'])).toBe(true);
    expect(touches(['me'], undefined, 'p4', ['a'])).toBe(false);
    expect(touches(['users'], undefined, 'p4', ['a'])).toBe(false);
  });
  it('applies to a query client: hello refetches everything, runs only what it touches', async () => {
    const qc = new QueryClient();
    const spy = vi.spyOn(qc, 'invalidateQueries');
    await applyLiveEvent(qc, { type: 'hello', bootId: 'b', heartbeatMs: 25_000 });
    expect(spy).toHaveBeenLastCalledWith();
    qc.setQueryData(['runs', 'p4', {}, null], { runs: [] });
    qc.setQueryData(['runs', 'p3', {}, null], { runs: [] });
    await applyLiveEvent(qc, { type: 'runs', projects: { p4: ['a'] } });
    expect(qc.getQueryState(['runs', 'p4', {}, null])!.isInvalidated).toBe(true);
    expect(qc.getQueryState(['runs', 'p3', {}, null])!.isInvalidated).toBe(false);
  });
  it('approvals (6.3, Done-when 6): the inbox, History page 1, open traces and System of that project; never an older History page', async () => {
    expect(approvalsTouch(['approvals', 'p4', 'pending', null], 'p4')).toBe(true);
    expect(approvalsTouch(['approvals', 'p4', 'decided', null], 'p4')).toBe(true);
    expect(approvalsTouch(['approvals', 'p4', 'decided', 'c2'], 'p4')).toBe(false);
    expect(approvalsTouch(['approvals', 'p3', 'pending', null], 'p4')).toBe(false);
    expect(approvalsTouch(['trace', 'p4', 'r1'], 'p4')).toBe(true);
    expect(approvalsTouch(['system'], 'p4')).toBe(true);
    expect(approvalsTouch(['runs', 'p4', {}, null], 'p4')).toBe(false);
    const qc = new QueryClient();
    qc.setQueryData(['approvals', 'p4', 'pending', null], { approvals: [] });
    qc.setQueryData(['approvals', 'p3', 'pending', null], { approvals: [] });
    await applyLiveEvent(qc, { type: 'approvals', projects: { p4: true } });
    expect(qc.getQueryState(['approvals', 'p4', 'pending', null])!.isInvalidated).toBe(true);
    expect(qc.getQueryState(['approvals', 'p3', 'pending', null])!.isInvalidated).toBe(false);
  });
});
