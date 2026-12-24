/** The OTLP writer (phase-9 plan D2, D3, D11, D16, D17, §5.1 D2/D11, r3 V3; stage 9.2). One transaction per request:
 *
 *  `SET LOCAL log_parameter_max_length_on_error = 0` (D16) → `pg_advisory_xact_lock(hashtextextended('otlp:' ||
 *  project, 0))` (D2, p8: serialises one project's OTLP batches; `/v1/events` never takes it) → daily admission
 *  (D11: per-project cap, install cap, floor) → root lookups for the traces that need one → spans INSERT sorted by span
 *  id, `ON CONFLICT DO NOTHING` (D3: insert-only, a native row is never overwritten, p10) → re-point the trace's
 *  placeholder rows (`run_id = 'otlp:' || trace_id`) in `spans`, `usage` AND `content` to a root this batch stored
 *  (V3, r3-q5) → usage INSERT `DO NOTHING` (cost: kept Steward cost, else the table, else NULL; `budgeted` = Steward
 *  scope) → content (switch re-read `FOR SHARE`; tombstones checked with the RESOLVED run id) → rejections (hash only)
 *  → `otlp_daily` counters → the key's `last_used_at`.
 *
 *  Steward-scope spans carry `steward.run.id` and never get a placeholder, so the re-point never touches a row the
 *  native writer upserts (no lock-order pair with `/v1/events`, r3-q2). */

import type { PoolClient } from 'pg';
import type { OtlpConfig } from '../config.ts';
import type { IngestKey } from '../ingest/key-auth.ts';
import { insertContent, type StoreRow } from '../content/write.ts';
import { deletedItems, hasTombstones } from '../content/tombstones.ts';
import type { ContentItem } from '../content/schema.ts';
import { pricesFor } from '../prices/store.ts';
import { addDaily, admitBatch } from './daily.ts';
import { priceUsage, type MapResult, type MappedSpan, type RejectReason } from './map.ts';

export const placeholderOf = (traceId: string): string => `otlp:${traceId}`;

/** a content item already redacted outside the transaction (by span id + kind + seq) */
export interface RedactedContent { spanId: string; kind: string; seq: number; text: string; consoleRedactions: number; truncated: boolean; bytes: number }

export interface OtlpWriteInput {
  map: MapResult;
  caps: Pick<OtlpConfig, 'spansPerDay' | 'spansPerDayTotal' | 'spansPerDayFloor'>;
  /** null = the project's content switch was off when the batch was prepared (re-read here) */
  content: RedactedContent[] | null;
  /** content items dropped before the transaction (switch off, redaction refused) */
  contentDropped: number;
  now: Date;
}

export interface OtlpWriteResult {
  accepted: number;
  rejected: Map<RejectReason | 'project cap' | 'install cap', number>;
  storedSpans: number;
  usageRows: number;
  runIds: string[];
}

const col = <T>(rows: readonly T[], f: (r: T) => unknown): unknown[] => rows.map(f);
const bySpan = (a: MappedSpan, b: MappedSpan): number => (a.spanId < b.spanId ? -1 : a.spanId > b.spanId ? 1 : 0);

export async function writeOtlp(c: PoolClient, key: IngestKey, input: OtlpWriteInput): Promise<OtlpWriteResult> {
  const project = key.projectId;
  const m = input.map;
  const rejected: OtlpWriteResult['rejected'] = new Map();
  for (const r of m.rejected) rejected.set(r.reason, (rejected.get(r.reason) ?? 0) + 1);

  await c.query('SET LOCAL log_parameter_max_length_on_error = 0');
  await c.query(`SELECT pg_advisory_xact_lock(hashtextextended('otlp:' || $1, 0))`, [project]);

  // D11: admission in batch order
  const adm = await admitBatch(c, project, m.spans.length, input.caps);
  if (adm.rejectedProjectCap > 0) rejected.set('project cap', adm.rejectedProjectCap);
  if (adm.rejectedInstallCap > 0) rejected.set('install cap', adm.rejectedInstallCap);
  const spans = m.spans.slice(0, adm.accepted);

  // D2: roots stored by this batch, then the committed roots of the other traces that need one
  const batchRoots = new Map<string, string>();
  for (const s of [...spans].sort(bySpan)) if (s.parentSpanId === null && s.kind === 'run' && !batchRoots.has(s.traceId)) batchRoots.set(s.traceId, s.spanId);
  const need = [...new Set(spans.filter((s) => s.runId === null && !batchRoots.has(s.traceId)).map((s) => s.traceId))].sort();
  const dbRoots = new Map<string, string>();
  if (need.length > 0) {
    const r = await c.query<{ trace_id: string; span_id: string }>(
      `SELECT DISTINCT ON (trace_id) trace_id, span_id FROM spans
        WHERE project_id = $1 AND trace_id = ANY($2::text[]) AND kind = 'run' AND parent_span_id IS NULL
        ORDER BY trace_id, span_id`,
      [project, need],
    );
    for (const row of r.rows) dbRoots.set(row.trace_id, row.span_id);
  }
  const runOf = (s: MappedSpan): string => s.runId ?? batchRoots.get(s.traceId) ?? dbRoots.get(s.traceId) ?? placeholderOf(s.traceId);

  const rows = [...spans].sort(bySpan);
  let storedSpans = 0;
  if (rows.length > 0) {
    const r = await c.query(
      `INSERT INTO spans (project_id, span_id, trace_id, parent_span_id, run_id, session_id, agent_id, agent_version, kind, name, status, error_code, started_at, ended_at, attrs)
       SELECT $1, s, t, ps, r, se, a, NULL, k, n, st, ec, t0, t1, at
         FROM unnest($2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::text[], $8::text[], $9::text[], $10::text[], $11::text[], $12::timestamptz[], $13::timestamptz[], $14::jsonb[])
           AS x (s, t, ps, r, se, a, k, n, st, ec, t0, t1, at)
       ON CONFLICT (project_id, span_id) DO NOTHING`,
      [
        project, col(rows, (s) => s.spanId), col(rows, (s) => s.traceId), col(rows, (s) => s.parentSpanId), col(rows, runOf),
        col(rows, (s) => s.sessionId), col(rows, (s) => s.agentId), col(rows, (s) => s.kind), col(rows, (s) => s.name), col(rows, (s) => s.status),
        col(rows, (s) => s.errorCode), col(rows, (s) => s.startedAt), col(rows, (s) => s.endedAt), col(rows, (s) => JSON.stringify(s.attrs)),
      ],
    );
    storedSpans = r.rowCount ?? 0;
  }

  // D2 + V3: early children of the roots this batch stored move under them — spans, usage and content together
  if (batchRoots.size > 0) {
    const traces = [...batchRoots.keys()].sort();
    const roots = traces.map((t) => batchRoots.get(t)!);
    for (const table of ['spans', 'usage', 'content'] as const) {
      await c.query(
        `UPDATE ${table} x SET run_id = m.root FROM unnest($2::text[], $3::text[]) AS m (trace, root)
          WHERE x.project_id = $1 AND x.trace_id = m.trace AND x.run_id = 'otlp:' || m.trace`,
        [project, traces, roots],
      );
    }
  }

  // usage (D6, D7, OQ6 c)
  const withUsage = rows.filter((s) => s.usage !== null);
  let costFallbacks = 0;
  if (withUsage.length > 0) {
    const prices = await pricesFor(c, withUsage.flatMap((s) => [s.usage!.model, ...(s.usage!.provider !== null ? [`${s.usage!.provider}/${s.usage!.model}`] : [])]));
    const cost = withUsage.map((s) => priceUsage(s.usage!, prices));
    costFallbacks = withUsage.filter((s) => s.usage!.costFallback).length;
    await c.query(
      `INSERT INTO usage (project_id, span_id, trace_id, run_id, session_id, agent_id, agent_version, provider, model_id, model,
          input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, priced, ts, budgeted)
       SELECT $1, s, t, r, se, a, NULL, pr, NULL, mo, i, cr, cw, o, cu, pc, ts, b
         FROM unnest($2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::text[], $8::text[], $9::int8[], $10::int8[], $11::int8[], $12::int8[], $13::numeric[], $14::bool[], $15::timestamptz[], $16::bool[])
           AS x (s, t, r, se, a, pr, mo, i, cr, cw, o, cu, pc, ts, b)
       ON CONFLICT (project_id, span_id) DO NOTHING`,
      [
        project, col(withUsage, (s) => s.spanId), col(withUsage, (s) => s.traceId), col(withUsage, runOf), col(withUsage, (s) => s.sessionId),
        col(withUsage, (s) => s.agentId), col(withUsage, (s) => s.usage!.provider), col(withUsage, (s) => s.usage!.model),
        col(withUsage, (s) => s.usage!.input), col(withUsage, (s) => s.usage!.cacheRead), col(withUsage, (s) => s.usage!.cacheWrite), col(withUsage, (s) => s.usage!.output),
        cost.map((x) => x.usd), cost.map((x) => x.priced), col(withUsage, (s) => s.endedAt), col(withUsage, (s) => s.usage!.budgeted),
      ],
    );
  }

  // content (D8): only for admitted spans; the switch re-read under FOR SHARE; tombstones with the resolved run id
  let contentDropped = input.contentDropped;
  const admitted = new Map(rows.map((s) => [s.spanId, s]));
  let items = (input.content ?? []).filter((x) => admitted.has(x.spanId));
  contentDropped += (input.content ?? []).length - items.length;
  if (items.length > 0) {
    const p = await c.query<{ content_enabled: boolean }>('SELECT content_enabled FROM projects WHERE id = $1 FOR SHARE', [project]);
    if (p.rows[0]?.content_enabled !== true) { contentDropped += items.length; items = []; }
  }
  if (items.length > 0) {
    const store: StoreRow[] = items.map((x, index) => {
      const s = admitted.get(x.spanId)!;
      const item: ContentItem = {
        v: 1, type: 'content', ts: Number(s.endUs / 1000n), projectId: project, traceId: s.traceId, spanId: s.spanId, runId: runOf(s),
        ...(s.sessionId !== null ? { sessionId: s.sessionId } : {}),
        kind: x.kind, seq: x.seq, text: x.text, bytes: x.bytes, truncated: x.truncated, redactions: 0, sanitized: 0,
      };
      return { index, sha256: Buffer.alloc(0), item, text: x.text, toolCalls: null, consoleRedactions: x.consoleRedactions, truncated: x.truncated, storedBytes: Buffer.byteLength(x.text, 'utf8') };
    });
    let keep = store;
    if (await hasTombstones(c, project)) {
      const gone = await deletedItems(c, project, store.map((r) => ({ runId: r.item.runId, sessionId: r.item.sessionId ?? null, ts: r.item.ts })), 0);
      keep = store.filter((_, i) => !gone[i]);
      contentDropped += store.length - keep.length;
    }
    await insertContent(c, project, keep, input.now);
  }

  // rejections: one row per distinct item hash (released table and codes)
  let newRejections = 0;
  if (m.rejected.length > 0) {
    const uniq = new Map(m.rejected.map((r) => [r.sha256.toString('hex'), r]));
    const list = [...uniq.values()].sort((a, b) => Buffer.compare(a.sha256, b.sha256));
    const r = await c.query<{ inserted: boolean }>(
      `INSERT INTO ingest_rejections (key_id, item_sha256, project_id, code)
       SELECT $1, h, $2, code FROM unnest($3::bytea[], $4::text[]) AS x (h, code)
       ON CONFLICT (key_id, item_sha256) DO UPDATE SET last_seen_at = now()
       RETURNING (xmax = 0) AS inserted`,
      [key.id, project, col(list, (x) => x.sha256), col(list, (x) => x.code)],
    );
    newRejections = r.rows.filter((x) => x.inserted).length;
  }

  await addDaily(c, project, {
    spans: adm.accepted, rejected: m.rejected.length, rejectedProjectCap: adm.rejectedProjectCap, rejectedInstallCap: adm.rejectedInstallCap,
    contentDropped, costFallbacks, attrsTooDeep: m.counts.attrsTooDeep, stewardScope: rows.filter((s) => s.steward).length,
  });
  await c.query('UPDATE project_keys SET last_used_at = $2, rejected_total = rejected_total + $3 WHERE id = $1', [key.id, input.now, newRejections]);

  return { accepted: adm.accepted, rejected, storedSpans, usageRows: withUsage.length, runIds: [...new Set(rows.map(runOf).filter((r) => !r.startsWith('otlp:')))] };
}

/** the partial-success `errorMessage`: reason classes and counts only, never a value, id or attribute name (D5) */
export function partialMessage(rejected: OtlpWriteResult['rejected'], caps: Pick<OtlpConfig, 'spansPerDay' | 'spansPerDayTotal'>): string {
  const total = [...rejected.values()].reduce((a, b) => a + b, 0);
  const fmt = (n: number): string => n.toLocaleString('en-US');
  const parts = [...rejected].map(([reason, n]) => {
    if (reason === 'project cap') return `daily span limit reached for this project (${fmt(caps.spansPerDay)}): ${fmt(n)}`;
    if (reason === 'install cap') return `daily span limit reached for this Console (${fmt(caps.spansPerDayTotal)}); resets at 00:00 UTC: ${fmt(n)}`;
    return `${reason} (${fmt(n)})`;
  });
  return `${fmt(total)} spans rejected: ${parts.join('; ')}`;
}
