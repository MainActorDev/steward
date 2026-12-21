/** The content item (phase-4 plan §6.1, K8, K10): `type: 'content'`, `v: 1`, sent in the body's `content` array, never
 *  in `events`. A Zod 4 `looseObject` with the envelope (no `name`), bounded strings rather than value lists (arc E31):
 *  `kind` and `role` are 1–32 characters, not enums, so a newer SDK's new kind is stored, not refused. */

import { z } from 'zod';
import { IDENTITY_FIELDS } from '../ingest/poison.ts';

const hex = (n: number) => z.string().regex(new RegExp(`^[0-9a-f]{${n}}$`));
const int32 = z.number().int().nonnegative().max(2_147_483_647);

export const MAX_CONTENT = 1_000;
export const PREFIX_KIND = 'model.input.prefix';

export const ContentSchema = z.looseObject({
  v: z.literal(1), type: z.literal('content'),
  ts: z.number().int().nonnegative(),
  projectId: z.string(),
  traceId: hex(32), spanId: hex(16), runId: hex(16),
  sessionId: z.string().min(1).max(256).optional(),
  agent: z.looseObject({ id: z.string().min(1).max(128), version: z.string().max(128).optional() }).optional(),
  kind: z.string().min(1).max(32),
  seq: z.number().int().min(0).max(1_000_000),
  role: z.string().min(1).max(32).optional(),
  text: z.string(),
  toolCalls: z.array(z.looseObject({ id: z.string().max(128), name: z.string().max(256), arguments: z.string() })).max(256).optional(),
  toolCallId: z.string().max(128).optional(),
  error: z.boolean().optional(),
  bytes: int32, truncated: z.boolean(), redactions: int32, sanitized: int32,
  prefixCount: int32.optional(), prefixSpanId: hex(16).optional(), prefixRunId: hex(16).optional(),
}).refine((c) => c.kind !== PREFIX_KIND || (c.prefixCount !== undefined && c.prefixSpanId !== undefined && c.prefixRunId !== undefined),
  'a model.input.prefix item needs prefixCount, prefixSpanId and prefixRunId');

export interface ContentItem {
  v: 1; type: 'content'; ts: number; projectId: string; traceId: string; spanId: string; runId: string; sessionId?: string;
  agent?: { id: string; version?: string }; kind: string; seq: number; role?: string; text: string;
  toolCalls?: { id: string; name: string; arguments: string }[]; toolCallId?: string; error?: boolean;
  bytes: number; truncated: boolean; redactions: number; sanitized: number;
  prefixCount?: number; prefixSpanId?: string; prefixRunId?: string;
}

/** D17 for content: the envelope ids and the fields stored in matched columns are identity (a poisoned one refuses the
 *  item); `text`, `toolCalls[]` and everything else are free text, sanitised to U+FFFD (K10) */
export const CONTENT_IDENTITY: readonly string[] = [...IDENTITY_FIELDS, 'kind', 'role', 'toolCallId', 'prefixSpanId', 'prefixRunId'];
