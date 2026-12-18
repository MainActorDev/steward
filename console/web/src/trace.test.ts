import { describe, expect, it } from 'vitest';
import type { SpanRow } from './api/types';
import { ancestors, axisTicks, bar, flatten, isSubRun, kindWord, nextError, openEnd, selectedSpan, spanLabel, spanTokens, subtreeCost, treeKey, treeOrder, worthALook } from './trace';

const T0 = Date.parse('2026-12-18T09:00:00.000Z');
const iso = (ms: number): string => new Date(T0 + ms).toISOString();
let n = 0;
function span(o: Partial<SpanRow> & { spanId: string; kind: string; s: number; e: number | null }): SpanRow {
  n++;
  return {
    spanId: o.spanId, parentSpanId: o.parentSpanId ?? null, runId: o.runId ?? 'r', kind: o.kind, name: o.name ?? `${o.kind}.call`, status: o.status ?? 'ok',
    errorCode: o.errorCode ?? null, startedAt: iso(o.s), endedAt: o.e === null ? null : iso(o.e), receivedAt: iso((o.e ?? o.s) + 800), agentId: o.agentId ?? 'refund-agent',
    agentVersion: null, sessionId: null, attrs: o.attrs ?? {}, usage: o.usage ?? null,
  };
}
const usage = (cost: number | null) => ({ provider: 'openai', modelId: 'gpt-4.1', model: 'gpt-4.1', inputTokens: 100, cacheReadTokens: 10, cacheWriteTokens: 0, outputTokens: 20, costUsd: cost, priced: cost !== null });

// the sketch's featured trace, shortened: a root run, a model call, a failed tool, a sub-run with an unpriced model, a denial
const SPANS: SpanRow[] = [
  span({ spanId: 'root', kind: 'run', s: 0, e: 18_420, runId: 'root' }),
  span({ spanId: 'm1', parentSpanId: 'root', kind: 'model', s: 120, e: 2310, usage: usage(0.0074) }),
  span({ spanId: 't1', parentSpanId: 'root', kind: 'tool', s: 5150, e: 8150, status: 'error', errorCode: 'TOOL_THREW', attrs: { tool: 'issue_refund' } }),
  span({ spanId: 'sub', parentSpanId: 'root', kind: 'run', s: 11_450, e: 15_800, runId: 'sub', agentId: 'summarizer' }),
  span({ spanId: 'm2', parentSpanId: 'sub', kind: 'model', s: 11_560, e: 13_300, runId: 'sub', usage: usage(0.0478) }),
  span({ spanId: 'm3', parentSpanId: 'sub', kind: 'model', s: 14_050, e: 15_750, runId: 'sub', usage: usage(null) }),
  span({ spanId: 't2', parentSpanId: 'root', kind: 'tool', s: 17_120, e: 17_130, status: 'denied', errorCode: 'HOOK_DENIED', attrs: { tool: 'send_email' } }),
];

describe('trace tree', () => {
  it('flattens depth first with children by start; a collapsed row hides its subtree', () => {
    const t = flatten(SPANS, new Set(), 0);
    expect(t.rows.map((r) => `${r.s.spanId}:${r.depth}`)).toEqual(['root:0', 'm1:1', 't1:1', 'sub:1', 'm2:2', 'm3:2', 't2:1']);
    expect(t.rows.find((r) => r.s.spanId === 'sub')).toMatchObject({ hasKids: true, expanded: true });
    expect(t.total).toBe(18_420);
    const c = flatten(SPANS, new Set(['sub']), 0);
    expect(c.rows.map((r) => r.s.spanId)).toEqual(['root', 'm1', 't1', 'sub', 't2']);
    expect(c.rows.find((r) => r.s.spanId === 'sub')!.expanded).toBe(false);
    expect(c.all).toHaveLength(7); // tree order ignores collapse ("Next error" walks every span)
  });
  it('a span whose parent is outside the subtree is a root', () => {
    expect(treeOrder([span({ spanId: 'x', parentSpanId: 'gone', kind: 'run', s: 0, e: 1 })]).map((s) => s.spanId)).toEqual(['x']);
  });
  it('waterfall: left/width in percent of the axis, minimum width 0.4 %, open spans extend to the end', () => {
    expect(bar(SPANS[2]!, T0, 18_420, 0)).toEqual({ left: (5150 / 18_420) * 100, width: (3000 / 18_420) * 100, open: false });
    expect(bar(SPANS[6]!, T0, 18_420, 0).width).toBe(0.4);
    const open = span({ spanId: 'o', kind: 'tool', s: 1000, e: null });
    expect(bar(open, T0, 10_000, T0 + 6000)).toEqual({ left: 10, width: 50, open: true });
  });
  it('open spans: "now" while running, the last event (app clock) when abandoned', () => {
    const open = [span({ spanId: 'o', kind: 'run', s: 0, e: null }), span({ spanId: 'c', parentSpanId: 'o', kind: 'tool', s: 1000, e: 3000 })];
    expect(openEnd(open, 'running', T0 + 99_000)).toBe(T0 + 99_000);
    expect(openEnd(open, 'abandoned', T0 + 99_000)).toBe(T0 + 3000); // the child's end, not its received_at (+800)
    expect(flatten(open, new Set(), T0 + 10_000).total).toBe(10_000);
  });
  it('axis ticks at 0, ¼, ½, ¾ and the end (the sketch: 0 ms … 18.4 s)', () => {
    expect(axisTicks(18_420).map((x) => x.label)).toEqual(['0 ms', '4.61 s', '9.21 s', '13.8 s', '18.4 s']);
  });
  it('labels, kinds, tokens and the subtree cost of a run row', () => {
    expect(spanLabel(SPANS[1]!)).toBe('gpt-4.1');
    expect(spanLabel(SPANS[2]!)).toBe('issue_refund');
    expect(spanLabel(SPANS[3]!)).toBe('summarizer');
    const ids = new Set(SPANS.map((s) => s.spanId));
    expect(isSubRun(SPANS[3]!, ids)).toBe(true);
    expect(isSubRun(SPANS[0]!, ids)).toBe(false);
    expect(kindWord(SPANS[3]!, true)).toBe('sub-run');
    expect(spanTokens(SPANS[1]!)).toBe(130);
    expect(spanTokens(SPANS[2]!)).toBeNull();
    const all = subtreeCost(SPANS[0]!, SPANS);
    expect(all.cost).toBeCloseTo(0.0552, 6);
    expect(all.unpriced).toBe(1);
    expect(subtreeCost(span({ spanId: 'u', kind: 'run', s: 0, e: 1 }), [span({ spanId: 'u', kind: 'run', s: 0, e: 1 }), span({ spanId: 'um', parentSpanId: 'u', kind: 'model', s: 0, e: 1, usage: usage(null) })])).toEqual({ cost: null, unpriced: 1 });
  });
  it('selected span: the URL, else the first error, else the first span', () => {
    const all = treeOrder(SPANS);
    expect(selectedSpan(all, 'm2')!.spanId).toBe('m2');
    expect(selectedSpan(all, null)!.spanId).toBe('t1');
    expect(selectedSpan(all, 'nope')!.spanId).toBe('t1');
    expect(selectedSpan([SPANS[1]!], null)!.spanId).toBe('m1');
  });
  it('"Next error" cycles through errors AND denials in tree order, wrapping', () => {
    const all = treeOrder(SPANS);
    expect(nextError(all, null)!.spanId).toBe('t1');
    expect(nextError(all, 't1')!.spanId).toBe('t2');
    expect(nextError(all, 't2')!.spanId).toBe('t1');
    expect(nextError(all, 'm2')!.spanId).toBe('t1');
    expect(nextError([SPANS[1]!], null)).toBeNull();
    expect(ancestors(SPANS, 'm3')).toEqual(['sub', 'root']);
  });
  it('spans worth a look: failed spans and sub-runs (never the run itself), by start, at most five', () => {
    expect(worthALook(SPANS, 'root').map((s) => s.spanId)).toEqual(['t1', 'sub', 't2']);
  });
});

describe('treegrid keys (APG)', () => {
  const rows = flatten(SPANS, new Set(['sub']), 0).rows; // root, m1, t1, sub (collapsed), t2
  it('Down/Up move between rows and stop at the ends; Home/End', () => {
    expect(treeKey('ArrowDown', rows, 0, null, 6)).toEqual({ kind: 'focus-row', index: 1 });
    expect(treeKey('ArrowDown', rows, 4, null, 6)).toEqual({ kind: 'none' });
    expect(treeKey('ArrowUp', rows, 0, null, 6)).toEqual({ kind: 'none' });
    expect(treeKey('End', rows, 0, null, 6)).toEqual({ kind: 'focus-row', index: 4 });
  });
  it('Right expands a collapsed row; on an expanded row or a leaf it moves into the first cell', () => {
    expect(treeKey('ArrowRight', rows, 3, null, 6)).toEqual({ kind: 'toggle', spanId: 'sub' });
    expect(treeKey('ArrowRight', rows, 0, null, 6)).toEqual({ kind: 'focus-cell', index: 0, cell: 0 });
    expect(treeKey('ArrowRight', rows, 1, null, 6)).toEqual({ kind: 'focus-cell', index: 1, cell: 0 });
  });
  it('Left collapses an expanded row, else goes to the parent row', () => {
    expect(treeKey('ArrowLeft', rows, 0, null, 6)).toEqual({ kind: 'toggle', spanId: 'root' });
    expect(treeKey('ArrowLeft', rows, 2, null, 6)).toEqual({ kind: 'focus-row', index: 0 });
    expect(treeKey('ArrowLeft', rows, 3, null, 6)).toEqual({ kind: 'focus-row', index: 0 });
  });
  it('in a cell: Right/Left between cells, Left from the first cell back to the row; Enter selects', () => {
    expect(treeKey('ArrowRight', rows, 1, 0, 6)).toEqual({ kind: 'focus-cell', index: 1, cell: 1 });
    expect(treeKey('ArrowRight', rows, 1, 5, 6)).toEqual({ kind: 'none' });
    expect(treeKey('ArrowLeft', rows, 1, 2, 6)).toEqual({ kind: 'focus-cell', index: 1, cell: 1 });
    expect(treeKey('ArrowLeft', rows, 1, 0, 6)).toEqual({ kind: 'focus-row', index: 1 });
    expect(treeKey('Enter', rows, 2, null, 6)).toEqual({ kind: 'select', spanId: 't1' });
    expect(treeKey(' ', rows, 2, 3, 6)).toEqual({ kind: 'select', spanId: 't1' });
    expect(treeKey('x', rows, 2, null, 6)).toEqual({ kind: 'none' });
  });
});
void n;
