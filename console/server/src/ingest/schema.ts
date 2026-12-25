/** Schemas of the events the Console understands (schema v1, `src/telemetry/events.ts` of the SDK) and of the batch.
 *  Per type a Zod 4 `looseObject`: unknown fields are kept (an SDK may add a field without a new version). Values are
 *  checked for type and bounds, not against value lists (E31): `status`, `kind`-like fields and `errorCode` are
 *  bounded strings, so a newer SDK's new status is stored, not rejected. Only `type` and `v` are matched exactly. */

import { z } from 'zod';
import { isCostUsd } from '@mainactordev/steward/telemetry/events';

const hex = (n: number) => z.string().regex(new RegExp(`^[0-9a-f]{${n}}$`));
const count = z.number().int().nonnegative();
const status = z.string().min(1).max(32);
const errorCode = z.string().min(1).max(128);

const base = {
  v: z.literal(1),
  ts: z.number().int().nonnegative(),
  projectId: z.string(),
  traceId: hex(32),
  spanId: hex(16),
  parentSpanId: hex(16).optional(),
  runId: hex(16),
  sessionId: z.string().min(1).max(256).optional(),
  agent: z.looseObject({ id: z.string().min(1).max(128), version: z.string().max(128).optional() }).optional(),
  name: z.string().min(1).max(512),
};
const end = { ms: z.number().nonnegative(), status, errorCode: errorCode.optional() };
const usage = z.looseObject({ input: count, cacheRead: count, cacheWrite: count, output: count });
// phase-9 §5.1 D7 (r4 R5): the cost rule is the SDK's `isCostUsd` (finite, >= 0), the same function the OTLP mapper
// calls; `.nonnegative()` stays in front so the refusal text and the JSON Schema are the released ones. Zod 4 runs a
// refine after a failed (non-aborting) `.nonnegative()` and would add a second issue ("custom: Invalid input") to every
// negative cost, so the refine runs only on a value with no issue yet: the released answer stays word for word.
export const costUsd = z.number().nonnegative().refine(isCostUsd, { when: (p) => p.issues.length === 0 }).nullable();
const cost = z.looseObject({ usd: costUsd, priced: z.boolean() })
  .refine((c) => c.priced === (c.usd !== null), 'priced must be true exactly when usd is a number');
const served = z.looseObject({ model: z.string().min(1).max(256), kind: z.string().min(1).max(32).optional(), modelId: z.string().max(256).optional(), provider: z.string().max(128).optional() });

const SCHEMAS = {
  'run.start': z.looseObject({ ...base, type: z.literal('run.start') }),
  'run.end': z.looseObject({ ...base, ...end, type: z.literal('run.end'), hops: count }),
  'model.start': z.looseObject({ ...base, type: z.literal('model.start'), hop: count, requestedModel: z.string().max(256) }),
  'model.end': z.looseObject({ ...base, ...end, type: z.literal('model.end'), hop: count, requestedModel: z.string().max(256), served: served.optional(), usage: usage.optional(), cost: cost.optional() }),
  'tool.start': z.looseObject({ ...base, type: z.literal('tool.start'), hop: count, tool: z.string().max(256), argBytes: count }),
  'tool.end': z.looseObject({ ...base, ...end, type: z.literal('tool.end'), hop: count, tool: z.string().max(256), argBytes: count, resultBytes: count }),
  'workflow.start': z.looseObject({ ...base, type: z.literal('workflow.start'), workflowId: z.string().max(256) }),
  'workflow.end': z.looseObject({ ...base, ...end, type: z.literal('workflow.end'), workflowId: z.string().max(256) }),
} as const;

export type KnownType = keyof typeof SCHEMAS;
export const SCHEMA_VERSIONS = [1] as const;

/** the schema for a known (type, v), or undefined: the item is then stored raw in `unknown_events` */
export function schemaFor(type: string, v: unknown): z.ZodType | undefined {
  if (v !== 1 || !Object.hasOwn(SCHEMAS, type)) return undefined;
  return SCHEMAS[type as KnownType];
}

/** A known event after validation. Fields beyond these are kept (loose objects) and go to `spans.attrs`. */
export interface IngestEvent {
  v: 1; ts: number; projectId: string; type: KnownType; traceId: string; spanId: string; parentSpanId?: string; runId: string;
  sessionId?: string; agent?: { id: string; version?: string }; name: string;
  status?: string; errorCode?: string; ms?: number; requestedModel?: string;
  served?: { model: string; kind?: string; modelId?: string; provider?: string };
  usage?: { input: number; cacheRead: number; cacheWrite: number; output: number };
  cost?: { usd: number | null; priced: boolean };
  [k: string]: unknown;
}

export const MAX_EVENTS = 1_000;
export const ITEM_MAX_BYTES = 64 * 1024;
export const BODY_MAX_BYTES = 1024 * 1024;

/** the batch: `{ events: [...], exporter? }`; the exporter block is optional bookkeeping (E6) */
export const BatchShape = z.looseObject({ events: z.array(z.unknown()).min(1) });

/** E6: the exporter's cumulative counters, per process (`instanceId`); a malformed block is ignored, never fatal */
export const ExporterBlock = z.looseObject({
  dropped: count.max(Number.MAX_SAFE_INTEGER),
  rejected: count.max(Number.MAX_SAFE_INTEGER),
  sdkVersion: z.string().min(1).max(64),
  instanceId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
});
export type ExporterStats = z.output<typeof ExporterBlock>;
