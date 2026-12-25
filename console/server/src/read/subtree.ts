/** The subtree fold (phase-3 plan P2, P4): a run's numbers cover its own spans plus every descendant run's. A run's
 *  parent run is the `run_id` of its parent span when that span is stored and is a `run` or `tool` span (the same rule
 *  as the top-level test, D1), else none. Cycle-safe (ids come from the network). */

import { USD_MAX } from '../budget/spend.ts';

export interface RunLink { runId: string; parentRunId: string | null }

/** parent run id → child run ids (a run naming itself as parent is ignored) */
export function childrenOf(links: Iterable<RunLink>): Map<string, string[]> {
  const kids = new Map<string, string[]>();
  for (const l of links) {
    if (l.parentRunId === null || l.parentRunId === l.runId) continue;
    const k = kids.get(l.parentRunId);
    if (k) k.push(l.runId); else kids.set(l.parentRunId, [l.runId]);
  }
  return kids;
}

/** the run and all its descendants (root first, depth first) */
export function subtreeIds(root: string, kids: Map<string, string[]>): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const stack = [root];
  while (stack.length) {
    const id = stack.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(id);
    const k = kids.get(id);
    if (k) for (let i = k.length - 1; i >= 0; i--) stack.push(k[i]!);
  }
  return out;
}

/** `unpricedModel` (9.4, S3 "cost unknown: no price for {model}"): the first model name (byte order) among the subtree's
 *  unpriced calls, null when every call was priced */
export interface RunNumbers { modelCalls: number; toolCalls: number; tokens: number; costUsd: number | null; unpricedCalls: number; unpricedModel: string | null }

export const ZERO: RunNumbers = { modelCalls: 0, toolCalls: 0, tokens: 0, costUsd: null, unpricedCalls: 0, unpricedModel: null };

const firstName = (a: string | null, b: string | null): string | null => (a === null ? b : b === null ? a : Buffer.compare(Buffer.from(a), Buffer.from(b)) <= 0 ? a : b);

/** null + null = null (nothing priced); a number wins over null */
export const addMoney = (a: number | null, b: number | null): number | null => (a === null ? b : b === null ? a : Math.min(Math.round((a + b) * 1e6) / 1e6, USD_MAX));

export function addNumbers(a: RunNumbers, b: RunNumbers): RunNumbers {
  return { modelCalls: a.modelCalls + b.modelCalls, toolCalls: a.toolCalls + b.toolCalls, tokens: a.tokens + b.tokens, costUsd: addMoney(a.costUsd, b.costUsd), unpricedCalls: a.unpricedCalls + b.unpricedCalls, unpricedModel: firstName(a.unpricedModel, b.unpricedModel) };
}

/** the sum of `own` over the subtree of `root` */
export function foldSubtree(root: string, kids: Map<string, string[]>, own: Map<string, RunNumbers>): RunNumbers {
  let acc = ZERO;
  for (const id of subtreeIds(root, kids)) acc = addNumbers(acc, own.get(id) ?? ZERO);
  return acc;
}
