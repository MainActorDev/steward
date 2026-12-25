/** SQL fragments shared by every read (phase-3 plan P1, P3, P5). `a` is the alias of the `spans` row; `now` a
 *  placeholder holding the request time (the Console clock). */

import { USD_MAX } from '../budget/spend.ts';

/** P1: stored `ok`/`error`/`aborted` (any other stored string as is); `open` received in the last 24 h → `running`,
 *  older → `abandoned` (by `received_at`, the Console's clock: two-clock rule) */
export const runStatus = (a: string, now: string): string =>
  `CASE WHEN ${a}.status = 'open' THEN CASE WHEN ${a}.received_at >= ${now}::timestamptz - interval '24 hours' THEN 'running' ELSE 'abandoned' END ELSE ${a}.status END`;

/** D1/P2/P3: a run is top-level unless its parent span is STORED and is a `run` or `tool` span (no parent, a workflow
 *  parent, the app's own span via TraceContext, or a parent the Console never received). Written as a scalar
 *  sub-select per row, never `EXISTS` (which the planner turns into a parallel seq scan, `read-queries.baseline.md`). */
export const topLevel = (a: string): string =>
  `coalesce((SELECT w.kind FROM spans w WHERE w.project_id = ${a}.project_id AND w.span_id = ${a}.parent_span_id), 'none') NOT IN ('run', 'tool')`;

/** a finished run in the list sense: anything but `running` (abandoned runs are listed) */
export const notRunning = (a: string, now: string): string =>
  `NOT (${a}.status = 'open' AND ${a}.received_at >= ${now}::timestamptz - interval '24 hours')`;

/** P5: integer microseconds since the epoch (exact: `extract` returns numeric) */
/** phase-8 D24: production rows only — eval case runs are stamped `eval:<runKey>` sessions. With `kind = 'run'` this is
 *  the predicate of the partial index `spans_runs_prod` (0009); the planner proves the implication from the TEXT, so
 *  keep it exactly this shape (a plan test pins it). */
export const notEval = (a: string): string => `(${a}.session_id IS NULL OR ${a}.session_id NOT LIKE 'eval:%')`;
export const isEval = (a: string): string => `${a}.session_id LIKE 'eval:%'`;
/** D24/W17: the hidden-eval count is capped: "1,000+ eval runs hidden" */
export const HIDDEN_EVAL_CAP = 1000;

export const toMicros = (col: string): string => `(extract(epoch FROM ${col}) * 1000000)::int8`;
export const fromMicros = (p: string): string => `(timestamptz 'epoch' + ${p}::int8 * interval '1 microsecond')`;

/** the display name of a span: the tool for tool spans, the served (else requested) model for model spans */
export const spanLabel = (a: string): string =>
  `CASE ${a}.kind WHEN 'tool' THEN coalesce(${a}.attrs->>'tool', ${a}.name) WHEN 'model' THEN coalesce(${a}.attrs->'served'->>'model', ${a}.attrs->>'requestedModel', ${a}.name) ELSE ${a}.name END`;

/** positional parameters built in order: `p.add(v)` returns `$n` */
export class Params {
  readonly values: unknown[] = [];
  add(v: unknown): string { this.values.push(v); return `$${this.values.length}`; }
}

/** numeric/bigint (string from pg) → number; money keeps at most 6 decimals (P7) */
export const num = (v: unknown): number => (v === null || v === undefined ? 0 : Number(v));
export const money = (v: unknown): number | null => (v === null || v === undefined ? null : Math.min(Math.round(Number(v) * 1e6) / 1e6, USD_MAX));
export const iso = (v: Date | null | undefined): string | null => (v ? v.toISOString() : null);
