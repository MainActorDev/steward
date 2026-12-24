/** The content half of an ingest (phase-4 plan K11, D14, D15, L8): what happens to the body's valid content items
 *  before the write transaction, and the content statement inside it.
 *
 *  Before the transaction (`prepareContent`): read the project's switch and rules → off: every item `CONTENT_OFF` →
 *  tombstoned run or session: `CONTENT_DELETED` (D14) → otherwise one scheduler batch (built-ins, then the project's
 *  rules, K12) → a refusal (`REDACTION_FAILED` / `BUSY` / `BUDGET`) refuses this batch's remaining items, never stores
 *  them unredacted, and the batch's spans are still written → re-cut any text the markers grew past 65,536 bytes.
 *  Inside the transaction (`ingest/write.ts`): the switch is re-read under `FOR SHARE` (L8) and the tombstones again
 *  (after the inheritance), then `insertContent`: rows de-duplicated on `(span_id, kind, seq)` (first wins), sorted by
 *  that key, `ON CONFLICT DO NOTHING` (a replay changes nothing, `received_at` included). */

import type { Pool, PoolClient } from 'pg';
import type { RedactionScheduler } from './scheduler.ts';
import { recut, type WireRule } from './redact.ts';
import { PREFIX_KIND } from './schema.ts';
import { deletedItems } from './tombstones.ts';
import type { Rejected, ValidContent } from '../ingest/validate.ts';

export interface StoreRow {
  index: number; sha256: Buffer; item: ValidContent['item'];
  text: string; toolCalls: { id: string; name: string; arguments: string }[] | null;
  consoleRedactions: number; truncated: boolean; storedBytes: number;
}

export interface PreparedContent { enabled: boolean; rows: StoreRow[]; rejected: Rejected[] }

export interface ContentDeps {
  pool: Pool;
  scheduler: RedactionScheduler;
  log: (msg: string, extra: Record<string, unknown>) => void;
}

const bytes = (s: string): number => Buffer.byteLength(s, 'utf8');

/** the project's content switch and rules (no lock; re-read under `FOR SHARE` in the transaction) */
export async function contentSettings(db: Pool | PoolClient, projectId: string): Promise<{ enabled: boolean; rules: WireRule[] }> {
  const r = await db.query<{ content_enabled: boolean; redaction_rules: WireRule[] }>(`SELECT content_enabled, redaction_rules FROM projects WHERE id = $1 AND deleting_at IS NULL`, [projectId]); // phase-9 D19 (site 8)
  const row = r.rows[0];
  return { enabled: row?.content_enabled === true, rules: row?.redaction_rules ?? [] };
}

/** one minute's bucket for the blame counters */
const minuteOf = (d: Date): Date => new Date(Math.floor(d.getTime() / 60_000) * 60_000);

/** K12/K23: a `REDACTION_BUSY` counted against the project that caused it, or pool-wide when nobody is named */
export async function recordBusy(pool: Pool, blamed: readonly (string | null)[], now: Date): Promise<void> {
  const m = minuteOf(now);
  for (const b of blamed) {
    if (b === null) await pool.query(`INSERT INTO redaction_pool_busy (minute, busy) VALUES ($1, 1) ON CONFLICT (minute) DO UPDATE SET busy = redaction_pool_busy.busy + 1`, [m]);
    else await pool.query(`INSERT INTO redaction_blame (project_id, minute, busy_caused) SELECT $1, $2, 1 WHERE EXISTS (SELECT 1 FROM projects WHERE id = $1 AND deleting_at IS NULL)
      ON CONFLICT (project_id, minute) DO UPDATE SET busy_caused = redaction_blame.busy_caused + 1`, [b, m]);
  }
}

export async function prepareContent(d: ContentDeps, projectId: string, items: readonly ValidContent[], skewMs: number, now: Date): Promise<PreparedContent> {
  if (items.length === 0) return { enabled: (await contentSettings(d.pool, projectId)).enabled, rows: [], rejected: [] };
  const s = await contentSettings(d.pool, projectId);
  const refuse = (list: readonly ValidContent[], code: Rejected['code']): Rejected[] => list.map((v) => ({ index: v.index, code, sha256: v.sha256 }));
  if (!s.enabled) return { enabled: false, rows: [], rejected: refuse(items, 'CONTENT_OFF') };

  // D14 before spending redaction time (checked again inside the transaction)
  const gone = await deletedItems(d.pool, projectId, items.map((v) => ({ runId: v.item.runId, sessionId: v.item.sessionId ?? null, ts: v.item.ts })), skewMs);
  const rejected = refuse(items.filter((_, i) => gone[i]), 'CONTENT_DELETED');
  const live = items.filter((_, i) => !gone[i]);
  if (live.length === 0) return { enabled: true, rows: [], rejected };

  // one batch: per item its text, then each tool call's arguments
  const strings: string[] = [];
  for (const v of live) { strings.push(v.item.text); for (const t of v.item.toolCalls ?? []) strings.push(t.arguments); }
  const r = await d.scheduler.submit(projectId, s.rules, strings);
  if (!r.ok) {
    if (r.code === 'REDACTION_FAILED') {
      // K12: the project page names the rule; set before answering
      await d.pool.query(`UPDATE projects SET redaction_failed_at = $2, redaction_failed_rule = $3 WHERE id = $1`, [projectId, now, r.rule]);
    } else if (r.code === 'REDACTION_BUSY') {
      await recordBusy(d.pool, r.blame ?? [null], now);
    }
    return { enabled: true, rows: [], rejected: [...rejected, ...refuse(live, r.code)] };
  }

  const rows: StoreRow[] = [];
  let k = 0;
  for (const v of live) {
    const text = r.strings[k]!;
    let n = r.redactions[k]!;
    k += 1;
    const args: string[] = [];
    for (let j = 0; j < (v.item.toolCalls ?? []).length; j++) { args.push(r.strings[k]!); n += r.redactions[k]!; k += 1; }
    const cut = recut(text, args);
    rows.push({
      index: v.index, sha256: v.sha256, item: v.item, text: cut.text,
      toolCalls: v.item.toolCalls ? v.item.toolCalls.map((t, j) => ({ id: t.id, name: t.name, arguments: cut.args[j]! })) : null,
      consoleRedactions: n, truncated: v.item.truncated || cut.cut,
      storedBytes: bytes(cut.text) + cut.args.reduce((x, a) => x + bytes(a), 0),
    });
  }
  return { enabled: true, rows, rejected };
}

const keyOf = (r: StoreRow): string => `${r.item.spanId}\u0000${r.item.kind}\u0000${String(r.item.seq).padStart(7, '0')}`;

/** one row per (span_id, kind, seq) — the first in the batch — sorted by that key */
export function contentRows(rows: readonly StoreRow[]): StoreRow[] {
  const m = new Map<string, StoreRow>();
  for (const r of rows) { const k = keyOf(r); if (!m.has(k)) m.set(k, r); }
  return [...m.values()].sort((a, b) => { const x = keyOf(a); const y = keyOf(b); return x < y ? -1 : x > y ? 1 : 0; });
}

const col = <T>(rows: readonly T[], f: (r: T) => unknown): unknown[] => rows.map(f);

/** the content statement; returns how many rows were new */
export async function insertContent(c: PoolClient, projectId: string, input: readonly StoreRow[], now: Date): Promise<number> {
  const rows = contentRows(input);
  if (rows.length === 0) return 0;
  const r = await c.query(
    `INSERT INTO content (project_id, span_id, kind, seq, trace_id, run_id, session_id, role, text, tool_calls, tool_call_id, error,
        bytes, stored_bytes, truncated, redactions_sdk, redactions_console, prefix, ts, received_at)
     SELECT $1, s, k, q, t, r, se, ro, tx, tc, tci, er, b, sb, tr, rs, rc, pf, to_timestamp(ts / 1000.0), $20
       FROM unnest($2::text[], $3::text[], $4::int[], $5::text[], $6::text[], $7::text[], $8::text[], $9::text[], $10::jsonb[], $11::text[], $12::bool[],
                   $13::int[], $14::int[], $15::bool[], $16::int[], $17::int[], $18::jsonb[], $19::float8[])
         AS x (s, k, q, t, r, se, ro, tx, tc, tci, er, b, sb, tr, rs, rc, pf, ts)
     ON CONFLICT (project_id, span_id, kind, seq) DO NOTHING`,
    [
      projectId, col(rows, (x) => x.item.spanId), col(rows, (x) => x.item.kind), col(rows, (x) => x.item.seq), col(rows, (x) => x.item.traceId),
      col(rows, (x) => x.item.runId), col(rows, (x) => x.item.sessionId ?? null), col(rows, (x) => x.item.role ?? null), col(rows, (x) => x.text),
      col(rows, (x) => (x.toolCalls ? JSON.stringify(x.toolCalls) : null)), col(rows, (x) => x.item.toolCallId ?? null), col(rows, (x) => x.item.error === true),
      col(rows, (x) => x.item.bytes), col(rows, (x) => x.storedBytes), col(rows, (x) => x.truncated), col(rows, (x) => x.item.redactions),
      col(rows, (x) => Math.min(x.consoleRedactions, 2_147_483_647)),
      col(rows, (x) => (x.item.kind === PREFIX_KIND ? JSON.stringify({ count: x.item.prefixCount, spanId: x.item.prefixSpanId, runId: x.item.prefixRunId }) : null)),
      col(rows, (x) => x.item.ts), now,
    ],
  );
  return r.rowCount ?? 0;
}
