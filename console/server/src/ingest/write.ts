/** The ingest write (E3, E34, E6): one transaction per batch, one multi-row statement per table built from arrays
 *  (`unnest`). Before each statement the rows are de-duplicated in memory and sorted by their key, so a batch never
 *  touches one key twice (Postgres error 21000) and concurrent batches lock rows in the same order (no deadlocks).
 *
 *  Statement order (the lock order every batch follows): [the project row FOR SHARE] → spans → [tombstone inheritance]
 *  → usage → [content] → unknown_events → ingest_rejections → the key.
 *  - stage 4.2 (K11, L8, D14): a batch that carries content, or a run span (a late child of a deleted run must inherit
 *    its tombstone), first takes the project row `FOR SHARE` (content deletes and the `PATCH` of the switch take it
 *    `FOR UPDATE`), re-reads the content switch there (content redacted just before an admin turned it off is refused
 *    `CONTENT_OFF`), and — only when the project has tombstones — locks the batch's run ids, applies the tombstone
 *    inheritance after the spans and re-checks every content item's tombstones before the content statement.
 *  - spans: one statement for starts and ends together. A start inserts an `open` row and never changes an existing
 *    one; an end writes every field except `received_at` (an end carries everything, so end-before-start makes a
 *    complete row and the late start changes nothing). One statement, so a batch holding the start of X and the end of
 *    Y cannot deadlock with one holding the start of Y and the end of X.
 *  - usage: one row per `model.end` with usage, `DO NOTHING` (the first write wins; a replay changes nothing).
 *  - unknown_events / ingest_rejections: keyed by the item's SHA-256; a resend stores nothing new; `rejected_total`
 *    grows only by rows this batch newly inserted (N6).
 *  - the key: `last_used_at`, `rejected_total`, `exporter_stats` (max-merged per exporter instance), clock skew.
 *  - steward serve S4 (D14): an event's `caller.keyId` becomes `spans.serve_key_id` / `usage.serve_key_id` only when it
 *    is 16 lower-case hex digits and names a `serve` key of this project (one lookup per batch, before the spans; a
 *    revoked key still counts: its run started while it was live). Anything else stores NULL; `attrs` keep `caller` as
 *    sent either way. The first validated key of a span wins (review S4 L2): a later event without caller, or naming another
 *    key, keeps it, and a model call's usage row takes its span's key. */

import type { PoolClient } from 'pg';
import { insertContent, type StoreRow } from '../content/write.ts';
import { deletedItems, hasTombstones, inheritTombstones, lockRuns } from '../content/tombstones.ts';
import type { ExporterStats, IngestEvent } from './schema.ts';
import type { Rejected, Unknown } from './validate.ts';

export interface WriteKey { id: string; projectId: string }
export interface WriteContent {
  /** redacted items ready to store, and the content items already refused (indexes into the body's `content`) */
  rows: StoreRow[]; rejected: Rejected[];
  /** the body had valid content items (before any refusal): the switch is re-read under the lock */
  carries: boolean;
  /** the batch's clock skew estimate (app − Console, ms; 0 when within the flag threshold) */
  skewMs: number;
}
export interface WriteInput { valid: IngestEvent[]; unknown: Unknown[]; rejected: Rejected[]; exporter: ExporterStats | null; now: Date; content?: WriteContent }
export interface WriteResult {
  spans: number; usage: number; unknownInserted: number; rejectionsInserted: number;
  /** stage 4.2: the switch as read under the lock (null when the batch took no lock), items stored, items refused */
  contentEnabled: boolean | null; contentStored: StoreRow[]; contentRejected: Rejected[];
  /** steward serve S4: the serve keys this batch's usage rows were attributed to (their alerts are checked after commit) */
  serveKeysWithUsage: string[];
}

/** an app clock more than this far from the Console's flags the key (design §Ingest "Two clocks") */
export const SKEW_FLAG_MS = 5 * 60_000;

const ENVELOPE = new Set(['v', 'ts', 'projectId', 'traceId', 'spanId', 'parentSpanId', 'runId', 'sessionId', 'agent', 'type', 'name', 'status', 'errorCode']);
const attrsOf = (e: IngestEvent): string => JSON.stringify(Object.fromEntries(Object.entries(e).filter(([k]) => !ENVELOPE.has(k))));
const isEnd = (e: IngestEvent): boolean => !e.type.endsWith('.start');
const kindOf = (type: string): string => type.slice(0, type.indexOf('.'));
const byKey = <T>(key: (x: T) => string) => (a: T, b: T): number => { const x = key(a); const y = key(b); return x < y ? -1 : x > y ? 1 : 0; };

/** one row per span id: the last end in the batch if there is one, else the first start; sorted by span id */
export function spanRows(valid: readonly IngestEvent[]): IngestEvent[] {
  const m = new Map<string, IngestEvent>();
  for (const e of valid) {
    const had = m.get(e.spanId);
    if (!had || isEnd(e)) m.set(e.spanId, e);
  }
  return [...m.values()].sort(byKey((e) => e.spanId));
}

/** one item per hash (the first), sorted by hash */
export function byHash<T extends { sha256: Buffer }>(items: readonly T[]): T[] {
  const m = new Map<string, T>();
  for (const i of items) { const h = i.sha256.toString('hex'); if (!m.has(h)) m.set(h, i); }
  return [...m.values()].sort((a, b) => Buffer.compare(a.sha256, b.sha256));
}

const col = <T>(rows: readonly T[], f: (r: T) => unknown): unknown[] => rows.map(f);

/** the validated serve key of an event, or null */
const attributed = (e: IngestEvent, serveKeys: Set<string>): string | null => {
  const k = callerKeyId(e);
  return k !== null && serveKeys.has(k) ? k : null;
};

/** the 16-hex-digit key id format (`projects/keys.ts` KEY_RE's id part) */
const KEY_ID_RE = /^[0-9a-f]{16}$/;
/** the event's `caller.keyId` when it has the key id format; not yet checked against the project's keys */
export function callerKeyId(e: IngestEvent): string | null {
  const c = (e as Record<string, unknown>)['caller'];
  if (typeof c !== 'object' || c === null || Array.isArray(c)) return null;
  const k = (c as Record<string, unknown>)['keyId'];
  return typeof k === 'string' && KEY_ID_RE.test(k) ? k : null;
}

/** D14: the caller key ids of the batch that are `serve` keys of the project (revoked included) */
async function serveKeysOf(c: PoolClient, projectId: string, events: readonly IngestEvent[]): Promise<Set<string>> {
  const ids = [...new Set(events.map(callerKeyId).filter((k): k is string => k !== null))].sort();
  if (ids.length === 0) return new Set();
  const r = await c.query<{ id: string }>(`SELECT id FROM project_keys WHERE project_id = $1 AND scope = 'serve' AND id = ANY($2::text[])`, [projectId, ids]);
  return new Set(r.rows.map((x) => x.id));
}

async function upsertSpans(c: PoolClient, projectId: string, rows: IngestEvent[], serveKeys: Set<string>): Promise<void> {
  if (rows.length === 0) return;
  await c.query(
    `INSERT INTO spans (project_id, span_id, trace_id, parent_span_id, run_id, session_id, agent_id, agent_version, kind, name, status, error_code, started_at, ended_at, attrs, serve_key_id)
     SELECT $1, s, t, ps, r, se, a, av, k, n, st, ec, to_timestamp(t0 / 1000.0), to_timestamp(t1 / 1000.0), at, sk
       FROM unnest($2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::text[], $8::text[], $9::text[], $10::text[], $11::text[], $12::text[], $13::float8[], $14::float8[], $15::jsonb[], $16::text[])
         AS x (s, t, ps, r, se, a, av, k, n, st, ec, t0, t1, at, sk)
     ON CONFLICT (project_id, span_id) DO UPDATE SET
       trace_id = excluded.trace_id, parent_span_id = excluded.parent_span_id, run_id = excluded.run_id, session_id = excluded.session_id,
       agent_id = excluded.agent_id, agent_version = excluded.agent_version, kind = excluded.kind, name = excluded.name,
       status = excluded.status, error_code = excluded.error_code, started_at = excluded.started_at, ended_at = excluded.ended_at, attrs = excluded.attrs,
       -- review S4 L2: the first validated attribution wins; a later event without caller (or naming another key)
       -- never clears or replaces it
       serve_key_id = COALESCE(spans.serve_key_id, excluded.serve_key_id)
     WHERE excluded.ended_at IS NOT NULL`,
    [
      projectId, col(rows, (e) => e.spanId), col(rows, (e) => e.traceId), col(rows, (e) => e.parentSpanId ?? null), col(rows, (e) => e.runId),
      col(rows, (e) => e.sessionId ?? null), col(rows, (e) => e.agent?.id ?? null), col(rows, (e) => e.agent?.version ?? null), col(rows, (e) => kindOf(e.type)),
      col(rows, (e) => e.name), col(rows, (e) => (isEnd(e) ? e.status : 'open')), col(rows, (e) => (isEnd(e) ? (e.errorCode ?? null) : null)),
      col(rows, (e) => (isEnd(e) ? e.ts - (e.ms ?? 0) : e.ts)), col(rows, (e) => (isEnd(e) ? e.ts : null)), col(rows, attrsOf),
      col(rows, (e) => attributed(e, serveKeys)),
    ],
  );
}

async function insertUsage(c: PoolClient, projectId: string, rows: IngestEvent[], serveKeys: Set<string>): Promise<void> {
  if (rows.length === 0) return;
  await c.query(
    `INSERT INTO usage (project_id, span_id, trace_id, run_id, session_id, agent_id, agent_version, provider, model_id, model,
        input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, priced, ts, serve_key_id)
     SELECT $1, s, t, r, se, a, av, pr, mi, mo, i, cr, cw, o, cu, pc, to_timestamp(ts / 1000.0),
            -- the model span's key (upserted just before, first validated wins), else this event's own
            COALESCE((SELECT sp.serve_key_id FROM spans sp WHERE sp.project_id = $1 AND sp.span_id = x.s), sk)
       FROM unnest($2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::text[], $8::text[], $9::text[], $10::text[], $11::int8[], $12::int8[], $13::int8[], $14::int8[], $15::numeric[], $16::bool[], $17::float8[], $18::text[])
         AS x (s, t, r, se, a, av, pr, mi, mo, i, cr, cw, o, cu, pc, ts, sk)
     ON CONFLICT (project_id, span_id) DO NOTHING`,
    [
      projectId, col(rows, (e) => e.spanId), col(rows, (e) => e.traceId), col(rows, (e) => e.runId), col(rows, (e) => e.sessionId ?? null),
      col(rows, (e) => e.agent?.id ?? null), col(rows, (e) => e.agent?.version ?? null), col(rows, (e) => e.served?.provider ?? e.served?.kind ?? null),
      col(rows, (e) => e.served?.modelId ?? null), col(rows, (e) => e.served?.model ?? e.requestedModel ?? 'unknown'),
      col(rows, (e) => e.usage!.input), col(rows, (e) => e.usage!.cacheRead), col(rows, (e) => e.usage!.cacheWrite), col(rows, (e) => e.usage!.output),
      col(rows, (e) => (e.cost?.priced ? e.cost.usd : null)), col(rows, (e) => e.cost?.priced === true), col(rows, (e) => e.ts),
      col(rows, (e) => attributed(e, serveKeys)),
    ],
  );
}

async function insertUnknown(c: PoolClient, key: WriteKey, items: Unknown[]): Promise<number> {
  if (items.length === 0) return 0;
  const r = await c.query(
    `INSERT INTO unknown_events (project_id, item_sha256, key_id, type, v, raw)
     SELECT $1, h, $2, ty, vv, raw FROM unnest($3::bytea[], $4::text[], $5::int[], $6::jsonb[]) AS x (h, ty, vv, raw)
     ON CONFLICT (project_id, item_sha256) DO NOTHING`,
    [key.projectId, key.id, col(items, (u) => u.sha256), col(items, (u) => u.type), col(items, (u) => u.v), col(items, (u) => u.json)],
  );
  return r.rowCount ?? 0;
}

/** E34: one row per distinct rejected item; returns how many rows this batch newly inserted */
async function recordRejections(c: PoolClient, key: WriteKey, items: Rejected[]): Promise<number> {
  if (items.length === 0) return 0;
  const r = await c.query<{ inserted: boolean }>(
    `INSERT INTO ingest_rejections (key_id, item_sha256, project_id, code)
     SELECT $1, h, $2, code FROM unnest($3::bytea[], $4::text[]) AS x (h, code)
     ON CONFLICT (key_id, item_sha256) DO UPDATE SET last_seen_at = now()
     RETURNING (xmax = 0) AS inserted`,
    [key.id, key.projectId, col(items, (i) => i.sha256), col(items, (i) => i.code)],
  );
  return r.rows.filter((x) => x.inserted).length;
}

/** the largest |ts − now| among the batch's events, signed, when it is over the flag threshold */
export function batchSkewMs(valid: readonly { ts: number }[], now: Date): number | null {
  let worst = 0;
  for (const e of valid) { const d = e.ts - now.getTime(); if (Math.abs(d) > Math.abs(worst)) worst = d; }
  if (Math.abs(worst) <= SKEW_FLAG_MS) return null;
  return Math.max(-2_147_483_647, Math.min(2_147_483_647, worst));
}

async function updateKey(c: PoolClient, key: WriteKey, newRejections: number, exporter: ExporterStats | null, skewMs: number | null, now: Date): Promise<void> {
  await c.query(
    `UPDATE project_keys SET
       last_used_at = $2,
       rejected_total = rejected_total + $3,
       exporter_stats = CASE WHEN $4::text IS NULL THEN exporter_stats ELSE jsonb_set(exporter_stats, ARRAY[$4::text], jsonb_build_object(
         'dropped', GREATEST(COALESCE((exporter_stats -> $4::text ->> 'dropped')::bigint, 0), $5::bigint),
         'rejected', GREATEST(COALESCE((exporter_stats -> $4::text ->> 'rejected')::bigint, 0), $6::bigint),
         'sdkVersion', $7::text, 'at', $2::timestamptz)) END,
       skew_ms = COALESCE($8::integer, skew_ms),
       skew_seen_at = CASE WHEN $8::integer IS NULL THEN skew_seen_at ELSE $2 END
     WHERE id = $1`,
    [key.id, now, newRejections, exporter?.instanceId ?? null, exporter?.dropped ?? 0, exporter?.rejected ?? 0, exporter?.sdkVersion ?? null, skewMs],
  );
}

/** writes one validated batch; the caller holds the transaction (`tx`) */
export async function writeBatch(c: PoolClient, key: WriteKey, input: WriteInput): Promise<WriteResult> {
  const spans = spanRows(input.valid);
  const usage = spans.filter((e) => e.type === 'model.end' && e.usage !== undefined);
  const content = input.content ?? { rows: [], rejected: [], carries: false, skewMs: 0 };
  let rows = content.rows;
  const contentRejected = [...content.rejected];
  const runSpans = spans.filter((e) => e.type === 'run.start' || e.type === 'run.end').map((e) => e.spanId);

  // K11/L8: the project row first (FOR SHARE), the switch re-read there
  let contentEnabled: boolean | null = null;
  let tombstones = false;
  if (content.carries || runSpans.length > 0) {
    const p = await c.query<{ content_enabled: boolean }>('SELECT content_enabled FROM projects WHERE id = $1 FOR SHARE', [key.projectId]);
    contentEnabled = p.rows[0]?.content_enabled === true;
    if (!contentEnabled && rows.length > 0) {
      contentRejected.push(...rows.map((r) => ({ index: r.index, code: 'CONTENT_OFF' as const, sha256: r.sha256 })));
      rows = [];
    }
    tombstones = await hasTombstones(c, key.projectId);
    if (tombstones) await lockRuns(c, key.projectId, [...runSpans, ...rows.map((r) => r.item.runId)]);
  }

  const serveKeys = await serveKeysOf(c, key.projectId, spans);
  await upsertSpans(c, key.projectId, spans, serveKeys);
  // D14: late children and late session runs of deleted content inherit the tombstone (fixed point over the batch)
  if (tombstones) await inheritTombstones(c, key.projectId, [...runSpans, ...rows.map((r) => r.item.runId)], content.skewMs);
  await insertUsage(c, key.projectId, usage, serveKeys);
  if (tombstones && rows.length > 0) {
    const gone = await deletedItems(c, key.projectId, rows.map((r) => ({ runId: r.item.runId, sessionId: r.item.sessionId ?? null, ts: r.item.ts })), content.skewMs);
    contentRejected.push(...rows.filter((_, i) => gone[i]).map((r) => ({ index: r.index, code: 'CONTENT_DELETED' as const, sha256: r.sha256 })));
    rows = rows.filter((_, i) => !gone[i]);
  }
  await insertContent(c, key.projectId, rows, input.now);
  const unknownInserted = await insertUnknown(c, key, byHash(input.unknown));
  const rejectionsInserted = await recordRejections(c, key, byHash([...input.rejected, ...contentRejected]));
  await updateKey(c, key, rejectionsInserted, input.exporter, batchSkewMs(input.valid, input.now), input.now);
  const serveKeysWithUsage = [...new Set(usage.map((e) => attributed(e, serveKeys)).filter((k): k is string => k !== null))].sort();
  return { spans: spans.length, usage: usage.length, unknownInserted, rejectionsInserted, contentEnabled, contentStored: rows, contentRejected, serveKeysWithUsage };
}
