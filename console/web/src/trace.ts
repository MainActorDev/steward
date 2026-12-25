/** The trace screen's model (sketch blocks.js:121-209), as pure functions: the span tree flattened to the rows that are
 *  shown (our own expand/collapse, no table library: D6/P17), the waterfall geometry and axis, labels, the subtree cost
 *  of a run row, the selected span, "Next error" and the APG treegrid keys. */
import type { RunRow, SpanRow } from './api/types';
import { dur } from './format';

export interface TreeRow { s: SpanRow; depth: number; hasKids: boolean; expanded: boolean }
export interface Tree { rows: TreeRow[]; all: SpanRow[]; t0: number; total: number }

const t = (iso: string): number => Date.parse(iso);

/** children per parent ('' = a root: no parent, or a parent outside this subtree), each list by start time */
export function childrenOf(spans: readonly SpanRow[]): Map<string, SpanRow[]> {
  const ids = new Set(spans.map((s) => s.spanId));
  const kids = new Map<string, SpanRow[]>();
  for (const s of spans) {
    const p = s.parentSpanId !== null && ids.has(s.parentSpanId) ? s.parentSpanId : '';
    const l = kids.get(p);
    if (l) l.push(s); else kids.set(p, [s]);
  }
  for (const l of kids.values()) l.sort((a, b) => t(a.startedAt) - t(b.startedAt) || (a.spanId < b.spanId ? -1 : 1));
  return kids;
}

/** every span in tree order (depth first, children by start time), ignoring what is collapsed */
export function treeOrder(spans: readonly SpanRow[]): SpanRow[] {
  const kids = childrenOf(spans);
  const out: SpanRow[] = [];
  const walk = (s: SpanRow): void => { out.push(s); for (const c of kids.get(s.spanId) ?? []) walk(c); };
  for (const r of kids.get('') ?? []) walk(r);
  return out;
}

/** where an open span's bar ends: "now" while the run is running (bars grow), else the run's last event on the app's
 *  clock (blocks.js:148: the abandoned bar stops where the events stop; `received_at` is the Console's clock and would
 *  stretch the axis by the app's sending delay or skew) */
export function openEnd(spans: readonly SpanRow[], runStatus: string, now: number): number {
  if (runStatus === 'running') return now;
  let last = 0;
  for (const s of spans) last = Math.max(last, t(s.endedAt ?? s.startedAt));
  return last;
}

/** the rows on screen: a collapsed row hides its subtree (sketch blocks.js:121-134) */
export function flatten(spans: readonly SpanRow[], collapsed: ReadonlySet<string>, end: number): Tree {
  const kids = childrenOf(spans);
  const rows: TreeRow[] = [];
  const walk = (s: SpanRow, depth: number): void => {
    const ch = kids.get(s.spanId) ?? [];
    const expanded = !collapsed.has(s.spanId);
    rows.push({ s, depth, hasKids: ch.length > 0, expanded });
    if (expanded) for (const c of ch) walk(c, depth + 1);
  };
  for (const r of kids.get('') ?? []) walk(r, 0);
  const t0 = spans.length ? Math.min(...spans.map((s) => t(s.startedAt))) : 0;
  const last = spans.length ? Math.max(...spans.map((s) => (s.endedAt ? t(s.endedAt) : Math.max(end, t(s.startedAt))))) : 0;
  return { rows, all: treeOrder(spans), t0, total: Math.max(1, last - t0) };
}

/** a span's bar on the shared axis, in percent of the axis (blocks.js:148-152): minimum width 0.4 % */
export function bar(s: Pick<SpanRow, 'startedAt' | 'endedAt'>, t0: number, total: number, end: number): { left: number; width: number; open: boolean } {
  const a = t(s.startedAt) - t0;
  const b = (s.endedAt ? t(s.endedAt) : Math.max(end, t(s.startedAt))) - t0;
  return { left: (a / total) * 100, width: Math.max(0.4, ((b - a) / total) * 100), open: s.endedAt === null };
}

/** the axis labels at 0, ¼, ½, ¾ and the end (blocks.js:153) */
export function axisTicks(total: number): { at: number; label: string }[] {
  return [0, 0.25, 0.5, 0.75, 1].map((f) => ({ at: f * 100, label: dur(total * f) }));
}

/** the row's name (blocks.js:135): the served model, the tool, the agent of a run, else the span name */
/** 9.4 (S4): a span stored by the OTLP receiver (`attrs.source = 'otlp'`) */
export const isOtlp = (s: Pick<SpanRow, 'attrs'>): boolean => s.attrs['source'] === 'otlp';

export function spanLabel(s: Pick<SpanRow, 'kind' | 'name' | 'agentId' | 'attrs' | 'usage'>): string {
  const a = s.attrs;
  // 9.4 (contract §21.5): an OTLP model span is labelled by its model, a tool span by its tool name, anything else by name
  if (isOtlp(s)) {
    if (s.kind === 'model') return s.usage?.model ?? s.name;
    if (s.kind === 'tool') return typeof a['gen_ai.tool.name'] === 'string' ? a['gen_ai.tool.name'] : s.name;
    return s.name;
  }
  if (s.kind === 'model') {
    const served = a['served'] as { model?: unknown } | undefined;
    return s.usage?.model ?? (typeof served?.model === 'string' ? served.model : null) ?? (typeof a['requestedModel'] === 'string' ? a['requestedModel'] : s.name);
  }
  if (s.kind === 'tool') return typeof a['tool'] === 'string' ? a['tool'] : s.name;
  if (s.kind === 'run') return s.agentId ?? s.name;
  return s.name;
}

/** the kind as words (blocks.js:136); a run under another span of this trace is a sub-run */
export function kindWord(s: Pick<SpanRow, 'kind'> & Partial<Pick<SpanRow, 'attrs'>>, isSub: boolean): string {
  // 9.4 (contract §21.5): OTLP generic spans and roots
  if (s.kind === 'span') return 'span (OpenTelemetry)';
  if (s.kind === 'run' && s.attrs && isOtlp({ attrs: s.attrs })) return 'run (root span)';
  return ({ model: 'model call', tool: 'tool call', run: isSub ? 'sub-run' : 'run', workflow: 'workflow' } as Record<string, string>)[s.kind] ?? s.kind;
}

/** tokens of a model span (the four kinds), null for other spans */
export function spanTokens(s: Pick<SpanRow, 'usage'>): number | null {
  const u = s.usage;
  return u ? u.inputTokens + u.cacheReadTokens + u.cacheWriteTokens + u.outputTokens : null;
}

/** the cost of a run row: its whole subtree (blocks.js:138-143); null when nothing in it is priced */
export function subtreeCost(root: SpanRow, spans: readonly SpanRow[]): { cost: number | null; unpriced: number } {
  const kids = childrenOf(spans);
  let cost = 0; let priced = 0; let unpriced = 0;
  const walk = (s: SpanRow): void => {
    if (s.usage) { if (s.usage.priced && s.usage.costUsd !== null) { cost += s.usage.costUsd; priced++; } else unpriced++; }
    for (const c of kids.get(s.spanId) ?? []) walk(c);
  };
  walk(root);
  return { cost: priced ? cost : null, unpriced };
}

/** failed spans: an error or a denial ("Next error" cycles through both, blocks.js:196) */
export const isFailed = (s: Pick<SpanRow, 'status'>): boolean => s.status === 'error' || s.status === 'denied';

/** the selected span: the URL's, else the first error (blocks.js:154), else the first span */
export function selectedSpan(all: readonly SpanRow[], id: string | null): SpanRow | null {
  return (id ? all.find((s) => s.spanId === id) : undefined) ?? all.find((s) => s.status === 'error') ?? all[0] ?? null;
}

/** "Next error": the failed span after `current` in tree order, wrapping; null when nothing failed */
export function nextError(all: readonly SpanRow[], current: string | null): SpanRow | null {
  const errs = all.filter(isFailed);
  if (!errs.length) return null;
  const i = errs.findIndex((s) => s.spanId === current);
  return errs[(i + 1) % errs.length]!;
}

/** the ancestors of a span (to expand them when "Next error" lands inside a collapsed row) */
export function ancestors(spans: readonly SpanRow[], id: string): string[] {
  const by = new Map(spans.map((s) => [s.spanId, s]));
  const out: string[] = [];
  for (let s = by.get(id); s?.parentSpanId && by.has(s.parentSpanId); s = by.get(s.parentSpanId)) out.push(s.parentSpanId);
  return out;
}

/** a span is a sub-run when it is a run under another span of the trace */
export const isSubRun = (s: Pick<SpanRow, 'kind' | 'parentSpanId'>, ids: ReadonlySet<string>): boolean => s.kind === 'run' && s.parentSpanId !== null && ids.has(s.parentSpanId);

/** "Spans worth a look" in the run peek (plan §10.7 row 13): the first five failed spans and sub-runs, by start */
export function worthALook(spans: readonly SpanRow[], runId: string): SpanRow[] {
  const ids = new Set(spans.map((s) => s.spanId));
  return [...spans]
    .filter((s) => s.spanId !== runId && (isFailed(s) || isSubRun(s, ids)))
    .sort((a, b) => t(a.startedAt) - t(b.startedAt))
    .slice(0, 5);
}

/** the run's header status: the run row's (derived: running, abandoned) */
export const runStatus = (run: Pick<RunRow, 'status'>): string => run.status;

export type TreeKeyAction =
  | { kind: 'focus-row'; index: number }
  | { kind: 'toggle'; spanId: string }
  | { kind: 'focus-cell'; index: number; cell: number }
  | { kind: 'select'; spanId: string }
  | { kind: 'none' };

/** The APG treegrid keys (https://www.w3.org/WAI/ARIA/apg/patterns/treegrid/; blocks.js:200-209 plus the APG's cell
 *  moves): on a row, Down/Up move between rows, Right expands a collapsed row else enters its first cell, Left
 *  collapses an expanded row else moves to the parent row, Enter/Space select; in a cell, Right/Left move between
 *  cells and Left from the first cell returns to the row, Down/Up move to the next/previous row. */
export function treeKey(key: string, rows: readonly TreeRow[], index: number, cell: number | null, cells: number): TreeKeyAction {
  const row = rows[index];
  if (!row) return { kind: 'none' };
  if (key === 'ArrowDown') return index + 1 < rows.length ? { kind: 'focus-row', index: index + 1 } : { kind: 'none' };
  if (key === 'ArrowUp') return index > 0 ? { kind: 'focus-row', index: index - 1 } : { kind: 'none' };
  if (key === 'Home') return { kind: 'focus-row', index: 0 };
  if (key === 'End') return { kind: 'focus-row', index: rows.length - 1 };
  if (cell !== null) {
    if (key === 'ArrowRight') return cell + 1 < cells ? { kind: 'focus-cell', index, cell: cell + 1 } : { kind: 'none' };
    if (key === 'ArrowLeft') return cell > 0 ? { kind: 'focus-cell', index, cell: cell - 1 } : { kind: 'focus-row', index };
    if (key === 'Enter' || key === ' ') return { kind: 'select', spanId: row.s.spanId };
    return { kind: 'none' };
  }
  if (key === 'ArrowRight') return row.hasKids && !row.expanded ? { kind: 'toggle', spanId: row.s.spanId } : { kind: 'focus-cell', index, cell: 0 };
  if (key === 'ArrowLeft') {
    if (row.hasKids && row.expanded) return { kind: 'toggle', spanId: row.s.spanId };
    const p = rows.findIndex((r) => r.s.spanId === row.s.parentSpanId);
    return p >= 0 ? { kind: 'focus-row', index: p } : { kind: 'none' };
  }
  if (key === 'Enter' || key === ' ') return { kind: 'select', spanId: row.s.spanId };
  return { kind: 'none' };
}

/** 9.4 (S3, S4): the title of an unknown cost, "cost unknown: no price for {model}" */
export const unpricedTitle = (model: string | null | undefined): string => `cost unknown: no price for ${model ?? 'its model'}`;

/** 9.4 (S4 span detail): the stored allow-listed attributes of an OTLP span, without the receiver's own marks */
export function otlpAttrs(s: Pick<SpanRow, 'attrs'>): [string, string][] {
  return Object.entries(s.attrs).filter(([k]) => k !== 'source' && k !== 'otlp').map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]);
}

/** 9.4 (S4 span detail): "{n} attributes dropped (not on the allow-list)" and/or "{n} attribute dropped: nested too deep
 *  (over 32 levels)", joined " · " (sketch reach.js:145); null when nothing was dropped */
export function droppedLine(s: Pick<SpanRow, 'otlp'>): string | null {
  const d = s.otlp?.droppedAttributes ?? 0, deep = s.otlp?.nestedTooDeep ?? 0;
  const parts = [
    ...(d ? [`${d} attribute${d > 1 ? 's' : ''} dropped (not on the allow-list)`] : []),
    ...(deep ? [`${deep} attribute${deep > 1 ? 's' : ''} dropped: nested too deep (over 32 levels)`] : []),
  ];
  return parts.length ? parts.join(' · ') : null;
}
