/** One span's content (phase-4 plan K16, K17, §9): `GET /api/projects/:id/spans/:spanId/content`, a member read (C4;
 *  not audited, D10 / owner Q2).
 *  State: items exist → `shown` (also while the project's content is off now, D8: `contentEnabled` says so), with the
 *  `prefix` of a `model.input.prefix` item; else project off → `off`; else a run tombstone for the span's run, or a
 *  session tombstone for its session with the run started at or before it → `deleted` (`purged` when a project-wide
 *  delete wrote it), with when and by whom; else the span's `received_at` (the Console's clock, never the app's `ts`)
 *  older than the content retention → `expired`; else `none` (never captured). Unknown span → 404 (span retention).
 *  Paging: `kind, seq` order, at most 200 items or 1 MiB of text per page (at least one item), an opaque cursor
 *  `{ v: 1, k: 'content', kind, seq }`; a cursor of another list → 400 INVALID_CURSOR. Items' text is returned exactly
 *  as stored. */

import type { Pool } from 'pg';
import { HttpProblem } from '../http/problem.ts';
import type { ContentResponse } from '../read/schemas.ts';
import { PREFIX_KIND } from './schema.ts';

export const PAGE_ITEMS = 200;
export const PAGE_BYTES = 1024 * 1024;

interface Pos { kind: string; seq: number }

export function encodeContentCursor(p: Pos): string {
  return Buffer.from(JSON.stringify({ v: 1, k: 'content', kind: p.kind, seq: p.seq })).toString('base64url');
}

export function decodeContentCursor(raw: string): Pos {
  const bad = (d: string): HttpProblem => new HttpProblem(400, 'INVALID_CURSOR', d);
  let c: Record<string, unknown>;
  try {
    if (!/^[A-Za-z0-9_-]{1,1024}$/.test(raw)) throw new Error('shape');
    c = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as Record<string, unknown>;
  } catch { throw bad('the cursor is not valid; start again from the first page'); }
  if (c === null || typeof c !== 'object' || c['v'] !== 1) throw bad('the cursor is not valid; start again from the first page');
  if (c['k'] !== 'content') throw bad(`the cursor belongs to another list (${String(c['k'])}); start again from the first page`);
  if (typeof c['kind'] !== 'string' || c['kind'].length === 0 || c['kind'].length > 32 || !Number.isInteger(c['seq']) || (c['seq'] as number) < 0 || (c['seq'] as number) > 1_000_000) {
    throw bad('the cursor is not valid; start again from the first page');
  }
  return { kind: c['kind'], seq: c['seq'] as number };
}

interface Row {
  kind: string; seq: number; role: string | null; text: string; tool_calls: { id: string; name: string; arguments: string }[] | null;
  tool_call_id: string | null; error: boolean; bytes: number; stored_bytes: number; truncated: boolean;
  redactions_sdk: number; redactions_console: number; prefix: { count: number; spanId: string; runId: string } | null; ts: Date; received_at: Date;
}

export async function readSpanContent(pool: Pool, projectId: string, spanId: string, cursor: string | undefined, now: Date): Promise<ContentResponse> {
  const after = cursor !== undefined ? decodeContentCursor(cursor) : null;
  const p = await pool.query<{ content_enabled: boolean; retention_content_days: number }>(`SELECT content_enabled, retention_content_days FROM projects WHERE id = $1 AND deleting_at IS NULL`, [projectId]); // phase-9 D19 (site 8)
  const project = p.rows[0];
  if (!project) throw new HttpProblem(404, 'NOT_FOUND', 'no such project');
  const s = await pool.query<{ run_id: string; session_id: string | null; kind: string; received_at: Date; run_started_at: Date | null; started_at: Date }>(
    `SELECT s.run_id, s.session_id, s.kind, s.received_at, s.started_at, r.started_at AS run_started_at
       FROM spans s LEFT JOIN spans r ON r.project_id = s.project_id AND r.span_id = s.run_id AND r.kind = 'run'
      WHERE s.project_id = $1 AND s.span_id = $2`, [projectId, spanId]);
  const span = s.rows[0];
  if (!span) throw new HttpProblem(404, 'NOT_FOUND', 'no such span in this project (never received, or older than the project\'s span retention)');

  const rows = (await pool.query<Row>(
    `SELECT kind, seq, role, text, tool_calls, tool_call_id, error, bytes, stored_bytes, truncated, redactions_sdk, redactions_console, prefix, ts, received_at
       FROM content WHERE project_id = $1 AND span_id = $2 AND ($3::text IS NULL OR (kind, seq) > ($3::text COLLATE "C", $4::int))
      ORDER BY kind COLLATE "C", seq LIMIT ${PAGE_ITEMS + 1}`,
    [projectId, spanId, after?.kind ?? null, after?.seq ?? 0])).rows;
  const page: Row[] = [];
  let size = 0;
  for (const r of rows.slice(0, PAGE_ITEMS)) {
    const b = r.stored_bytes;
    if (page.length > 0 && size + b > PAGE_BYTES) break;
    page.push(r);
    size += b;
  }
  const more = page.length < rows.length;
  const base = { contentEnabled: project.content_enabled, retentionContentDays: project.retention_content_days };

  if (page.length > 0 || after !== null) {
    const pre = page.find((r) => r.kind === PREFIX_KIND)?.prefix ?? (after === null ? null
      : (await pool.query<{ prefix: Row['prefix'] }>(`SELECT prefix FROM content WHERE project_id = $1 AND span_id = $2 AND kind = $3 LIMIT 1`, [projectId, spanId, PREFIX_KIND])).rows[0]?.prefix ?? null);
    return {
      ...base, state: 'shown', prefix: pre, deleted: null,
      items: page.map((r) => ({
        kind: r.kind, seq: r.seq, role: r.role, text: r.text, toolCalls: r.tool_calls, toolCallId: r.tool_call_id, error: r.error,
        bytes: r.bytes, storedBytes: r.stored_bytes, truncated: r.truncated, redactions: { sdk: r.redactions_sdk, console: r.redactions_console },
        ts: r.ts.toISOString(), receivedAt: r.received_at.toISOString(),
      })),
      next: more ? encodeContentCursor(page[page.length - 1]!) : null,
    };
  }
  const empty = { ...base, prefix: null, items: [], next: null };
  if (!project.content_enabled) return { ...empty, state: 'off', deleted: null };
  const t = await pool.query<{ deleted_at: Date; actor_label: string; scope: string }>(
    `SELECT deleted_at, actor_label, scope FROM content_tombstones WHERE project_id = $1 AND run_id = $2
     UNION ALL SELECT deleted_at, actor_label, 'session' FROM content_session_tombstones
      WHERE project_id = $1 AND session_id = $3 AND $4::timestamptz <= deleted_at
     ORDER BY 1 LIMIT 1`, [projectId, span.run_id, span.session_id, span.run_started_at ?? span.started_at]);
  const tomb = t.rows[0];
  if (tomb) {
    return { ...empty, state: tomb.scope === 'project' ? 'purged' : 'deleted', deleted: { at: tomb.deleted_at.toISOString(), by: tomb.actor_label, scope: tomb.scope } };
  }
  if (span.received_at.getTime() < now.getTime() - project.retention_content_days * 86_400_000) return { ...empty, state: 'expired', deleted: null };
  return { ...empty, state: 'none', deleted: null };
}

