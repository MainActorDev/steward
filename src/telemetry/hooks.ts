/** Telemetry runtime (wave 0): one object created at app start, handed to the
 *  loop. Observers READ events; interceptors may allow, deny or modify a model
 *  call or a tool call. Observers can never break a run (a throw is counted and
 *  swallowed). Interceptors fail closed: a throw, an unknown action (e.g. a
 *  future `suspend`) or a malformed `modify` value is a deny. A PASSIVE interceptor (`passive: true`, Console
 *  stage 4.1) decides nothing: it sees the final value of an allowed call after every deciding interceptor, is never
 *  awaited, adds no decision note, and its throw is counted in `stats().tapErrors`, never a deny. */

import type { ProviderMessage, ProviderTool } from '../provider/types.ts';
import type { AgentRef, CallerRef, StewardEvent, DecisionNote, DenyCode, EventBody, BudgetDenyNote } from './events.ts';
import { TELEMETRY_SCHEMA_VERSION, budgetDenyNote } from './events.ts';
import { isSpanId, isTraceId, newSpanId, newTraceId } from './ids.ts';
import type { PriceTable } from './pricing.ts';

export type Observer = (e: StewardEvent) => void;

export interface HookCtx {
  projectId: string;
  traceId: string;
  runId: string;
  /** the span of the model call / tool call being decided */
  spanId: string;
  sessionId?: string;
  agent?: AgentRef;
  hop: number;
  /** aborted when the caller stops the run or `deadlineAt` passes (Console 6.1): a hook that waits (an approval)
   *  listens to it. Built per hook call; already aborted when the deadline has passed. */
  signal: AbortSignal;
  /** epoch ms the hook should be done by: the loop's work deadline (the wall, or the wall minus the final-answer
   *  reserve), the same value tools get; the wall itself for the hooks of the final-answer call */
  deadlineAt: number;
}

export type { DenyCode, BudgetDenyNote };

/** A deny may name its `code` (D1). It is kept at `beforeModelCall` (`HOOK_DENIED`, `BUDGET_EXCEEDED`) and, since Console
 *  6.1 (D19), at `beforeToolCall` (those two plus `APPROVAL_TOO_LATE`), where the tool span carries it; an unknown code,
 *  or a code given at another point (a JS caller), counts as no code, i.e. `HOOK_DENIED` — still a deny. A deny whose
 *  kept code is `BUDGET_EXCEEDED` may carry `budget` (SDK 0.16.0): the budget it was decided on, copied to the decision
 *  note when well-formed (only its five fields), left out otherwise; it never changes the outcome. */
export type Decision<T> = { action: 'allow' } | { action: 'deny'; reason: string; code?: DenyCode; budget?: BudgetDenyNote } | { action: 'modify'; value: T };
type MaybePromise<T> = T | Promise<T>;

export interface ModelCallValue { messages: ProviderMessage[]; tools: ProviderTool[] }
export interface ModelResultValue { message: ProviderMessage }
export interface ToolCallValue { tool: string; args: Record<string, unknown> }
export interface ToolResultValue { tool: string; args: Record<string, unknown>; result: string; isError: boolean }

export interface Interceptor {
  /** shown in denials and on spans; unique per telemetry */
  name: string;
  /** a tap, not a decision: runs after every deciding interceptor, only when the call was allowed, with the final
   *  value; its answer is ignored, it is never awaited, a throw or a rejected promise is counted in
   *  `stats().tapErrors`, and it adds no decision note to the span (the Console's content capture is one) */
  passive?: true;
  /** `modify` changes what is SENT on this call only; the transcript keeps the original */
  beforeModelCall?(ctx: HookCtx, v: ModelCallValue): MaybePromise<Decision<ModelCallValue>>;
  /** `modify` replaces the message before it enters the transcript (streamed deltas already went out) */
  afterModelCall?(ctx: HookCtx, v: ModelResultValue): MaybePromise<Decision<ModelResultValue>>;
  /** `deny`: the tool does not run */
  beforeToolCall?(ctx: HookCtx, v: ToolCallValue): MaybePromise<Decision<{ args: Record<string, unknown> }>>;
  /** `deny`: the tool ran; its result is withheld from the model */
  afterToolCall?(ctx: HookCtx, v: ToolResultValue): MaybePromise<Decision<{ result: string }>>;
}

export interface TelemetryOptions {
  /** ^[a-z0-9][a-z0-9_-]{0,63}$ — the project every event belongs to */
  projectId: string;
  observers?: Observer[];
  interceptors?: Interceptor[];
  /** model name → price, for providers used without the router */
  prices?: PriceTable;
  /** operator log for wiring problems found at run time (one line per class per telemetry; never a value). Default
   *  `console.warn`. Today: a `trace.caller` that is not a well-formed key id (`steward serve` D14) */
  log?: (line: string) => void;
}

export interface TelemetryStats {
  events: number;
  observerErrors: number;
  /** passive interceptors that threw or returned a rejected promise (the run went on) */
  tapErrors: number;
  /** runs whose `trace.caller` was dropped as malformed (no event carried it) */
  invalidCallers: number;
}

export interface Telemetry {
  readonly projectId: string;
  readonly interceptors: readonly Interceptor[];
  readonly prices: PriceTable | undefined;
  emit(body: EventBody): void;
  stats(): TelemetryStats;
  /** counts a passive interceptor's failure (called by `intercept`; never throws) */
  countTapError(): void;
  /** a run dropped its malformed `trace.caller`: counted, and logged once per telemetry with the reason (never the
   *  value). Optional so hand-made `Telemetry` objects keep compiling. */
  invalidCaller?(reason: string): void;
}

export const PROJECT_ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;

/** Node's longest timer: 2^31−1 ms (~24.8 days). From 2^31 ms `setTimeout`/`AbortSignal.timeout` fire after 1 ms (with a
 *  `TimeoutOverflowWarning`), from 2^32 ms `AbortSignal.timeout` throws a `RangeError`. */
export const MAX_TIMER_MS = 2 ** 31 - 1;

/** A safe timer delay for `ms` left: whole ms in `[0, MAX_TIMER_MS]` (negative → 0, fractional → floor, NaN → 0, too long
 *  or `Infinity` → the ceiling). Every loop and hook timer goes through it (Console 6.1, review V14). */
export function clampMs(ms: number): number {
  if (Number.isNaN(ms)) return 0;
  return Math.max(0, Math.min(Math.floor(ms), MAX_TIMER_MS));
}

/** Validates once, at app start: a bad project id or interceptor list throws here, never inside a run. */
export function createTelemetry(opts: TelemetryOptions): Telemetry {
  if (typeof opts.projectId !== 'string' || !PROJECT_ID_RE.test(opts.projectId)) {
    throw new TypeError(`telemetry projectId must match ${PROJECT_ID_RE} (got ${JSON.stringify(opts.projectId)})`);
  }
  const names = new Set<string>();
  for (const ic of opts.interceptors ?? []) {
    if (!ic || typeof ic.name !== 'string' || ic.name.trim() === '') throw new TypeError('every interceptor needs a non-empty name');
    if (names.has(ic.name)) throw new TypeError(`duplicate interceptor name: ${ic.name}`);
    names.add(ic.name);
  }
  const observers = [...(opts.observers ?? [])];
  const stats: TelemetryStats = { events: 0, observerErrors: 0, tapErrors: 0, invalidCallers: 0 };
  const log = opts.log ?? ((line: string) => { console.warn(line); });
  let loggedCaller = false;
  return {
    projectId: opts.projectId,
    interceptors: Object.freeze([...(opts.interceptors ?? [])]),
    prices: opts.prices,
    emit(body: EventBody): void {
      const e = { v: TELEMETRY_SCHEMA_VERSION, ts: Date.now(), projectId: opts.projectId, ...body } as StewardEvent;
      stats.events += 1;
      for (const o of observers) {
        try { o(e); } catch { stats.observerErrors += 1; }
      }
    },
    stats: () => ({ ...stats }),
    countTapError(): void { stats.tapErrors += 1; },
    invalidCaller(reason: string): void {
      stats.invalidCallers += 1;
      if (loggedCaller) return;
      loggedCaller = true;
      try { log(`steward telemetry: trace.caller dropped (${reason}); events of such runs carry no caller and their spend is not charged to a key`); } catch { /* a logger never breaks a run */ }
    },
  };
}

export type InterceptOutcome<T> =
  | { ok: true; value: T; notes: DecisionNote[] }
  | { ok: false; hook: string; reason: string; code: DenyCode; notes: DecisionNote[] };

/** the deny codes kept per hook point; a model-call deny never ends a run with an approval's code */
const DENY_CODES: Partial<Record<string, ReadonlySet<string>>> = {
  beforeModelCall: new Set<DenyCode>(['HOOK_DENIED', 'BUDGET_EXCEEDED', 'KEY_REVOKED']),
  beforeToolCall: new Set<DenyCode>(['HOOK_DENIED', 'BUDGET_EXCEEDED', 'APPROVAL_TOO_LATE']),
};

type Point = 'beforeModelCall' | 'afterModelCall' | 'beforeToolCall' | 'afterToolCall';

const isPlainObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** is a `modify` value well-formed for this hook point? (malformed → deny) */
function validValue(point: Point, v: unknown): boolean {
  if (!isPlainObject(v)) return false;
  switch (point) {
    case 'beforeModelCall': return Array.isArray(v['messages']) && Array.isArray(v['tools']);
    case 'afterModelCall': return isPlainObject(v['message']) && (v['message'] as { role?: unknown }).role === 'assistant';
    case 'beforeToolCall': return isPlainObject(v['args']);
    case 'afterToolCall': return typeof v['result'] === 'string';
  }
}

/** Run every deciding interceptor that implements `point`, in registration order: `modify` feeds the next, the first
 *  deny stops. When the outcome is allowed, every passive interceptor then gets the final value (not awaited; a throw or
 *  a rejected promise goes to `taps.countTapError`, never into the outcome). */
export async function intercept<V extends object, M extends object>(
  interceptors: readonly Interceptor[],
  point: Point,
  ctx: HookCtx,
  value: V,
  merge: (current: V, modified: M) => V,
  taps?: { countTapError(): void },
): Promise<InterceptOutcome<V>> {
  const notes: DecisionNote[] = [];
  let current = value;
  for (const ic of interceptors) {
    if (ic.passive === true) continue;
    const fn = ic[point] as ((c: HookCtx, v: V) => MaybePromise<Decision<M>>) | undefined;
    if (typeof fn !== 'function') continue;
    let d: unknown;
    try { d = await fn.call(ic, ctx, current); }
    catch (err) {
      const reason = `hook ${ic.name} threw: ${err instanceof Error ? err.message : String(err)}`;
      notes.push({ hook: ic.name, action: 'deny', reason });
      return { ok: false, hook: ic.name, reason, code: 'HOOK_DENIED', notes };
    }
    const action = isPlainObject(d) ? d['action'] : undefined;
    if (action === 'allow') { notes.push({ hook: ic.name, action: 'allow' }); continue; }
    if (action === 'deny') {
      const raw = (d as { reason?: unknown }).reason;
      const reason = typeof raw === 'string' && raw.trim() !== '' ? raw : 'denied';
      const rawCode = (d as { code?: unknown }).code;
      const code = typeof rawCode === 'string' && DENY_CODES[point]?.has(rawCode) === true ? rawCode as DenyCode : undefined;
      const budget = code === 'BUDGET_EXCEEDED' ? budgetDenyNote((d as { budget?: unknown }).budget) : undefined;
      notes.push({ hook: ic.name, action: 'deny', reason, ...(code !== undefined ? { code } : {}), ...(budget !== undefined ? { budget } : {}) });
      return { ok: false, hook: ic.name, reason, code: code ?? 'HOOK_DENIED', notes };
    }
    if (action === 'modify') {
      const mv = (d as { value?: unknown }).value;
      if (!validValue(point, mv)) {
        const reason = `hook ${ic.name} returned an invalid value for ${point}`;
        notes.push({ hook: ic.name, action: 'deny', reason });
        return { ok: false, hook: ic.name, reason, code: 'HOOK_DENIED', notes };
      }
      current = merge(current, mv as M);
      notes.push({ hook: ic.name, action: 'modify' });
      continue;
    }
    const reason = `unsupported decision from ${ic.name}: ${typeof action === 'string' ? action : JSON.stringify(d) ?? String(d)}`;
    notes.push({ hook: ic.name, action: 'deny', reason });
    return { ok: false, hook: ic.name, reason, code: 'HOOK_DENIED', notes };
  }
  for (const ic of interceptors) if (ic.passive === true) tapOnce(ic, point, ctx, current, taps);
  return { ok: true, value: current, notes };
}

/** one passive hook: synchronous call, never awaited; failures are counted, never thrown */
function tapOnce(ic: Interceptor, point: Point, ctx: HookCtx, value: object, taps: { countTapError(): void } | undefined): void {
  const fn = ic[point] as ((c: HookCtx, v: object) => unknown) | undefined;
  if (typeof fn !== 'function') return;
  const fail = (): void => { try { taps?.countTapError(); } catch { /* the counter never breaks a run */ } };
  try {
    const r = fn.call(ic, ctx, value);
    if (r !== null && typeof r === 'object' && typeof (r as { then?: unknown }).then === 'function') (r as Promise<unknown>).then(undefined, fail);
  } catch {
    fail();
  }
}

/** Where a run sits in a trace. Everything is optional: a bare run starts its own trace. */
export interface TraceContext {
  traceId?: string;
  parentSpanId?: string;
  /** use a fixed run span id (e.g. to link from outside); default: new */
  runId?: string;
  sessionId?: string;
  agent?: AgentRef;
  /** `steward serve` D14: the serve key that asked for this run; stamped on every event only when `keyId` matches
   *  `CALLER_KEY_ID_RE` (never for a missing or malformed id); runs started by this run inherit it */
  caller?: CallerRef;
  /** run span name (default 'agent.run') */
  name?: string;
}

/** a serve key id: 16 lowercase hex (the Console's key id form) */
export const CALLER_KEY_ID_RE = /^[0-9a-f]{16}$/;
/** the stamped copy, or the reason it was dropped (a class, never the value) */
const callerOf = (c: unknown): CallerRef | { dropped: string } => {
  if (c === null || typeof c !== 'object') return { dropped: 'not an object' };
  const keyId = (c as { keyId?: unknown }).keyId;
  if (typeof keyId !== 'string') return { dropped: 'keyId is not a string' };
  return CALLER_KEY_ID_RE.test(keyId) ? { keyId } : { dropped: 'keyId is not 16 lowercase hex' };
};

/** Per-run envelope helper used by the loop and the orchestrators. */
export class RunTrace {
  readonly traceId: string;
  readonly runId: string;
  readonly parentSpanId: string | undefined;
  readonly sessionId: string | undefined;
  readonly agent: AgentRef | undefined;
  readonly caller: CallerRef | undefined;
  readonly name: string;
  readonly startedAt = Date.now();

  constructor(readonly telemetry: Telemetry, trace: TraceContext | undefined) {
    this.traceId = isTraceId(trace?.traceId) ? trace.traceId : newTraceId();
    this.runId = isSpanId(trace?.runId) ? trace.runId : newSpanId();
    this.parentSpanId = isSpanId(trace?.parentSpanId) ? trace.parentSpanId : undefined;
    this.sessionId = trace?.sessionId;
    this.agent = trace?.agent;
    const c = trace?.caller !== undefined ? callerOf(trace.caller) : undefined;
    if (c !== undefined && 'dropped' in c) telemetry.invalidCaller?.(c.dropped);
    this.caller = c !== undefined && 'keyId' in c ? c : undefined;
    this.name = trace?.name ?? 'agent.run';
  }

  /** envelope fields for a span inside this run: parent = the run span by default; `null` = no parent (a root run) */
  envelope(spanId: string, parent?: string | null): { traceId: string; spanId: string; runId: string; parentSpanId?: string; sessionId?: string; agent?: AgentRef; caller?: CallerRef } {
    const parentSpanId = parent === undefined ? this.runId : parent;
    return {
      traceId: this.traceId, spanId, runId: this.runId,
      ...(parentSpanId !== null ? { parentSpanId } : {}),
      ...(this.sessionId !== undefined ? { sessionId: this.sessionId } : {}),
      ...(this.agent !== undefined ? { agent: this.agent } : {}),
      ...(this.caller !== undefined ? { caller: { keyId: this.caller.keyId } } : {}),
    };
  }

  /** the context for one hook call: `signal` = the caller's signal (when given) or `deadlineAt` passing, whichever
   *  first; the timer goes through `clampMs` (a negative, fractional or ≥ 2^31 delay would throw or fire at once) */
  hookCtx(spanId: string, hop: number, deadlineAt: number, caller?: AbortSignal): HookCtx {
    const left = deadlineAt - Date.now();
    const timer = left <= 0 ? AbortSignal.abort(new DOMException('the hook deadline has passed', 'TimeoutError')) : AbortSignal.timeout(clampMs(left));
    return {
      projectId: this.telemetry.projectId, traceId: this.traceId, runId: this.runId, spanId, hop,
      deadlineAt, signal: caller ? AbortSignal.any([caller, timer]) : timer,
      ...(this.sessionId !== undefined ? { sessionId: this.sessionId } : {}),
      ...(this.agent !== undefined ? { agent: this.agent } : {}),
    };
  }

  /** context for a run started BY this run (fan-out child): same trace, parented to `parentSpanId` (default this run) */
  child(overrides: Omit<TraceContext, 'traceId'> & { parentSpanId?: string } = {}): TraceContext {
    return {
      traceId: this.traceId,
      parentSpanId: overrides.parentSpanId ?? this.runId,
      ...(overrides.sessionId !== undefined ? { sessionId: overrides.sessionId } : this.sessionId !== undefined ? { sessionId: this.sessionId } : {}),
      ...(overrides.agent !== undefined ? { agent: overrides.agent } : {}),
      ...(overrides.name !== undefined ? { name: overrides.name } : {}),
      ...(overrides.runId !== undefined ? { runId: overrides.runId } : {}),
      ...(overrides.caller !== undefined ? { caller: overrides.caller } : this.caller !== undefined ? { caller: { keyId: this.caller.keyId } } : {}),
    };
  }

  start(): void {
    this.telemetry.emit({ type: 'run.start', name: this.name, ...this.envelope(this.runId, this.parentSpanId ?? null) });
  }

  end(r: { status: 'ok' | 'error' | 'aborted'; hops: number; errorCode?: string; stopReason?: string }): void {
    this.telemetry.emit({
      type: 'run.end', name: this.name, status: r.status, hops: r.hops, ms: Date.now() - this.startedAt,
      ...(r.errorCode !== undefined ? { errorCode: r.errorCode } : {}),
      ...(r.stopReason !== undefined ? { stopReason: r.stopReason } : {}),
      ...this.envelope(this.runId, this.parentSpanId ?? null),
    });
  }
}
