/** The subtree fold (phase-3 plan P2, P4, §9.8). No database. */

import { describe, expect, it } from 'vitest';
import { childrenOf, foldSubtree, subtreeIds, type RunNumbers } from '../src/read/subtree.ts';

describe('subtree fold (P2, P4)', () => {
  const n = (m: number, cost: number | null = null, unpriced = 0, model: string | null = null): RunNumbers => ({ modelCalls: m, toolCalls: 0, tokens: m * 10, costUsd: cost, unpricedCalls: unpriced, unpricedModel: model });
  it('parent → children → grandchildren', () => {
    const kids = childrenOf([{ runId: 'p', parentRunId: null }, { runId: 'c1', parentRunId: 'p' }, { runId: 'c2', parentRunId: 'p' }, { runId: 'g', parentRunId: 'c1' }]);
    expect(subtreeIds('p', kids)).toEqual(['p', 'c1', 'g', 'c2']);
    expect(subtreeIds('c1', kids)).toEqual(['c1', 'g']);
    const own = new Map([['p', n(1, 0.1)], ['c1', n(2, null, 2, 'qwen3-32b')], ['c2', n(3, 0.2)], ['g', n(4, 0.000001, 1, 'llama-3.3-70b-instruct')]]);
    // 9.4: the first unpriced model name (byte order) of the subtree
    expect(foldSubtree('p', kids, own)).toEqual({ modelCalls: 10, toolCalls: 0, tokens: 100, costUsd: 0.300001, unpricedCalls: 3, unpricedModel: 'llama-3.3-70b-instruct' });
  });
  it('nothing priced stays null (never 0)', () => {
    const kids = childrenOf([{ runId: 'c', parentRunId: 'p' }]);
    expect(foldSubtree('p', kids, new Map([['p', n(1)], ['c', n(1)]])).costUsd).toBeNull();
  });
  it('a workflow with two stages and a resumed second workflow span: each stage is its own root (workflow parents are not runs)', () => {
    const kids = childrenOf([{ runId: 's1', parentRunId: null }, { runId: 's2', parentRunId: null }, { runId: 's3', parentRunId: null }]);
    for (const s of ['s1', 's2', 's3']) expect(subtreeIds(s, kids)).toEqual([s]);
  });
  it('a child whose parent tool span is missing is a root until it arrives; an external parent is a root for good', () => {
    expect(subtreeIds('child', childrenOf([{ runId: 'child', parentRunId: null }]))).toEqual(['child']);
    expect(subtreeIds('p', childrenOf([{ runId: 'child', parentRunId: 'p' }]))).toEqual(['p', 'child']);
  });
  it('a child of a run span (no tool between) folds in; cycles and self-parents do not loop', () => {
    const kids = childrenOf([{ runId: 'a', parentRunId: 'b' }, { runId: 'b', parentRunId: 'a' }, { runId: 'c', parentRunId: 'c' }]);
    expect(subtreeIds('a', kids).sort()).toEqual(['a', 'b']);
    expect(subtreeIds('c', kids)).toEqual(['c']);
  });
});
