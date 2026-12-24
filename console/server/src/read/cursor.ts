/** Opaque cursors (phase-3 plan P5): base64url JSON `{ v: 1, k, d, t, id, f }` — `k` the list, `d` the direction, `t`
 *  the row's sort time as integer microseconds since the epoch (a decimal string), `id` the tie-breaker, `f` the first
 *  16 hex of SHA-256 over the canonical filter set. A cursor that does not parse, or whose list or filter hash differs
 *  from the request, is 400 INVALID_CURSOR: a filter change restarts at page 1. */

import { createHash } from 'node:crypto';
import { HttpProblem } from '../http/problem.ts';

export type CursorList = 'runs' | 'sessions' | 'approvals' | 'alias_moves'
  // stage 8.2: eval runs (t = received_at µs, id = run uuid) and a run's cases (t = '0' failing / '1' passing, id = case id)
  | 'eval_runs' | 'eval_cases';
export type Direction = 'older' | 'newer';
export interface Cursor { v: 1; k: CursorList; d: Direction; t: string; id: string; f: string }

/** canonical JSON: object keys sorted, arrays kept in order (callers sort set-like arrays) */
function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v !== null && typeof v === 'object') {
    return `{${Object.keys(v).filter((k) => (v as Record<string, unknown>)[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(',')}}`;
  }
  return JSON.stringify(v ?? null);
}

export function filterHash(filters: Record<string, unknown>): string {
  return createHash('sha256').update(canonical(filters)).digest('hex').slice(0, 16);
}

export function encodeCursor(c: Omit<Cursor, 'v'>): string {
  return Buffer.from(JSON.stringify({ v: 1, k: c.k, d: c.d, t: c.t, id: c.id, f: c.f })).toString('base64url');
}

const bad = (detail: string): HttpProblem => new HttpProblem(400, 'INVALID_CURSOR', detail);

export function decodeCursor(raw: string, k: CursorList, f: string): Cursor {
  let c: Record<string, unknown>;
  try {
    if (!/^[A-Za-z0-9_-]{1,1024}$/.test(raw)) throw new Error('shape');
    c = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as Record<string, unknown>;
  } catch { throw bad('the cursor is not valid; start again from the first page'); }
  if (c === null || typeof c !== 'object' || c['v'] !== 1 || (c['d'] !== 'older' && c['d'] !== 'newer')
    || typeof c['t'] !== 'string' || !/^-?\d{1,20}$/.test(c['t']) || typeof c['id'] !== 'string' || c['id'].length === 0 || c['id'].length > 256
    || typeof c['f'] !== 'string' || typeof c['k'] !== 'string') {
    throw bad('the cursor is not valid; start again from the first page');
  }
  if (c['k'] !== k) throw bad(`the cursor belongs to another list (${String(c['k'])}); start again from the first page`);
  if (c['f'] !== f) throw bad('the cursor was made with other filters; start again from the first page');
  return { v: 1, k, d: c['d'], t: c['t'], id: c['id'], f };
}
