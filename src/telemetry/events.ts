/** Telemetry event schema v1 (wave 0). Every event is plain JSON: a separate
 *  process (the Steward Console, an OTLP backend) can ingest it. Events carry
 *  sizes, codes and token counts — never message text, tool arguments or tool
 *  results. Every `*.end` event repeats `name` and carries `ms`, so a span can
 *  be built from the end event alone (start = ts − ms).
 *
 *  The one exception is `ContentEvent` (Console stage 4.1, schema v1, an additive type): captured run content, already
 *  redacted. It is deliberately NOT part of `StewardEvent`, so it never reaches an `Observer` (the OTLP exporter, the
 *  SQLite sink, `memorySink`, an app's own observers): only the Console exporter builds it and sends it, in its own
 *  `content` array of the ingest body (plan 20261219T000000Z-butler-console-v1-phase-4, D1, §6.1). */

import type { Pricing } from '../provider/types.ts';

export const TELEMETRY_SCHEMA_VERSION = 1 as const;

export interface AgentRef { id: string; version?: string }

/** Who asked for the run (`steward serve` D14, schema v1 additive): only for a caller authenticated by a serve key,
 *  named by the key's id (16 lowercase hex). The Console validates it (a serve key of the event's project) before it
 *  charges usage to the key; an invalid one stays in the span's attributes only. */
export interface CallerRef { keyId: string }

export interface EventBase {
  v: typeof TELEMETRY_SCHEMA_VERSION;
  /** epoch ms */
  ts: number;
  projectId: string;
  /** 32 hex; shared by a run and the runs it starts */
  traceId: string;
  /** 16 hex */
  spanId: string;
  parentSpanId?: string;
  /** the run span's spanId */
  runId: string;
  /** conversation session / workflow run id */
  sessionId?: string;
  /** `version` is filled from wave 2 */
  agent?: AgentRef;
  /** set by `trace.caller` (serve-key callers only); every event of the run and of the runs it starts */
  caller?: CallerRef;
}

/** Which model served a call (from the provider's answer). */
export interface ServedRef { model: string; kind?: string; modelId?: string; provider?: string; attempts?: number }

/** Normalised usage: `input` is UNCACHED input; the four parts add up to everything billed. */
export interface EventUsage { input: number; cacheRead: number; cacheWrite: number; output: number }

/** `usd: null` + `priced: false` when no price is known — never 0. */
export interface Cost { usd: number | null; priced: boolean }

/** The cost rule of the event wire (Console phase 9, D7): a known `cost.usd` is a finite number ≥ 0. It is the rule the
 *  Console's `/v1/events` schema applies (`z.number().nonnegative()`, which refuses NaN and ±Infinity), kept as ONE
 *  function so the Console's OTLP receiver reuses it instead of restating it. `-0` passes (JSON keeps it, and it sums as
 *  0); a numeric string does not. It has no upper bound: callers that need one (the OTLP receiver's bound on a kept
 *  cost) add it on top. Loaded by plain `node` through the `./telemetry/events` subpath, so it stays erasable TS. */
export function isCostUsd(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0;
}

/** Why a hook denied (Console stage 5.1, D1): a closed set, so the loop's error codes stay closed. */
/** `APPROVAL_TOO_LATE` (Console 6.1, D19): an approval answered after the SDK's deadline; kept at `beforeToolCall` only */
export type DenyCode = 'HOOK_DENIED' | 'BUDGET_EXCEEDED' | 'APPROVAL_TOO_LATE' | 'KEY_REVOKED';

/** `code`: only on a `beforeModelCall` or `beforeToolCall` deny whose interceptor named a code known at that point
 *  (additive, schema v1). `budget`: only on a deny whose kept code is `BUDGET_EXCEEDED`, when well-formed (additive,
 *  schema v1, SDK 0.16.0) — what the budget guard knew when it denied. */
export interface DecisionNote { hook: string; action: 'allow' | 'deny' | 'modify'; reason?: string; code?: DenyCode; budget?: BudgetDenyNote }

/** The budget a `BUDGET_EXCEEDED` deny was decided on (the Console budget guard's last known block at the moment of the
 *  deny): USD as numbers, limits `null` when unset, `periodEnd` an ISO time (the end of the budget's UTC month). */
export interface BudgetDenyNote { state: 'hard'; spentUsd: number; softUsd: number | null; hardUsd: number | null; periodEnd: string }

const PERIOD_END_MAX = 64;
const usdOrNull = (v: unknown): v is number | null => v === null || isCostUsd(v);

/** A copy of a well-formed budget note with only its five fields, or `undefined` (a malformed note is left out; the
 *  deny it rides on stands). Erasable TS, loaded through the `./telemetry/events` subpath like `isCostUsd`. */
export function budgetDenyNote(v: unknown): BudgetDenyNote | undefined {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return undefined;
  const b = v as Record<string, unknown>;
  const { state, spentUsd, softUsd, hardUsd, periodEnd } = b;
  if (state !== 'hard' || !isCostUsd(spentUsd) || !usdOrNull(softUsd) || !usdOrNull(hardUsd)) return undefined;
  if (typeof periodEnd !== 'string' || periodEnd.length > PERIOD_END_MAX || Number.isNaN(Date.parse(periodEnd))) return undefined;
  return { state, spentUsd, softUsd, hardUsd, periodEnd };
}

export type SpanStatus = 'ok' | 'error' | 'denied';

export type StewardEvent =
  | (EventBase & { type: 'run.start'; name: string })
  | (EventBase & { type: 'run.end'; name: string; status: 'ok' | 'error' | 'aborted'; errorCode?: string; stopReason?: string; hops: number; ms: number })
  | (EventBase & { type: 'model.start'; name: string; hop: number; requestedModel: string; finalAnswer?: true })
  | (EventBase & { type: 'model.end'; name: string; hop: number; requestedModel: string; status: SpanStatus; errorCode?: string; served?: ServedRef; usage?: EventUsage; cost?: Cost; ms: number; decisions?: DecisionNote[]; finalAnswer?: true })
  | (EventBase & { type: 'tool.start'; name: string; hop: number; tool: string; invocationId?: string; argBytes: number })
  | (EventBase & { type: 'tool.end'; name: string; hop: number; tool: string; invocationId?: string; status: SpanStatus; errorCode?: string; argBytes: number; resultBytes: number; ms: number; decisions?: DecisionNote[] })
  | (EventBase & { type: 'workflow.start'; name: string; workflowId: string })
  | (EventBase & { type: 'workflow.end'; name: string; workflowId: string; status: 'ok' | 'error' | 'paused'; errorCode?: string; ms: number });

export type StewardEventType = StewardEvent['type'];

/** An event before the envelope is stamped (the emitter adds v/ts/projectId). */
export type EventBody = StewardEvent extends infer E ? (E extends StewardEvent ? Omit<E, 'v' | 'ts' | 'projectId'> : never) : never;

/** What a content item holds (§6.1): model input by position, the model's answer, tool arguments, tool results;
 *  `model.input.prefix` says that the leading messages of a call were stored with an earlier call (D16). */
export type ContentKind = 'model.input' | 'model.input.prefix' | 'model.output' | 'tool.args' | 'tool.result';

/** a tool call of an assistant message, as captured (arguments redacted like the text) */
export interface ContentToolCall { id: string; name: string; arguments: string }

/** One captured, redacted content item (schema v1, type `content`; never in the `StewardEvent` union, D1). */
export interface ContentEvent extends Omit<EventBase, 'parentSpanId'> {
  type: 'content';
  kind: ContentKind;
  /** `model.input`: index in the list the provider received; every other kind: 0 */
  seq: number;
  /** model items only: system | user | assistant | tool */
  role?: string;
  /** after redaction, cut so the serialised item is ≤ 65,536 bytes; images are `[image: <name>]` placeholders */
  text: string;
  /** assistant messages that asked for tools */
  toolCalls?: ContentToolCall[];
  /** tool messages: the call they answer */
  toolCallId?: string;
  /** `tool.result` of a failed tool */
  error?: true;
  /** UTF-8 bytes of the original text plus tool-call arguments (clamped to 2,147,483,647) */
  bytes: number;
  /** something was cut (the redaction window or the size cap) */
  truncated: boolean;
  /** built-in redactions in the SDK */
  redactions: number;
  /** characters replaced by U+FFFD (NUL, unpaired surrogates) */
  sanitized: number;
  /** `model.input.prefix` only: how many leading messages were not stored again, and the call that last captured them */
  prefixCount?: number;
  prefixSpanId?: string;
  prefixRunId?: string;
}

/** Everything a Console accepts: telemetry events and content items (each in its own body array). */
export type ConsoleEvent = StewardEvent | ContentEvent;

export type { Pricing };
