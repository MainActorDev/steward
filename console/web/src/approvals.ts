/** Pure helpers of the Approvals inbox (owner pick A1, sketch approvals.js; plan §6.4, §11.1 rows 2–3a, §13b).
 *  Times on this page come from the server's clock (Done-when 5): an answer carries the server's `now`, and the time
 *  since the answer arrived is added with the browser's clock, so a browser clock that is off by an hour still counts
 *  down the right minutes. Arguments are the stored, redacted TEXT and are never parsed (p4: a credential marker can
 *  leave it invalid JSON; Done-when 7). */
import type { ApprovalRow, ApprovalsResponse } from '@/api/types';
import { bytes } from '@/format';

/** the pending list's cap (`routes-api.ts` PENDING_MAX): more waiting rows than this read "500 of N" */
export const PENDING_MAX = 500;
const MIN = 60_000;

/** `m:ss` (approvals.js:18), never negative */
export function mmss(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** the server's clock now: its `now` at the answer plus the time since the answer arrived (`receivedAt`, local) */
export function serverNow(answerNow: string, receivedAt: number, localNow: number): number {
  return Date.parse(answerNow) + Math.max(0, localNow - receivedAt);
}

/** ms until the approval expires on the server's clock (0 once past) */
export function timeLeft(a: Pick<ApprovalRow, 'expiresAt'>, nowServer: number): number {
  return Math.max(0, Date.parse(a.expiresAt) - nowServer);
}

/** under a minute left: the warn tone and the screen-reader note (approvals.js:67) */
export const isSoon = (ms: number): boolean => ms < MIN;

/** the Arguments column: "N redacted", "cut at 64 KiB", else the text's size (approvals.js:128). The size is the stored
 *  text's UTF-8 length: the list answer has no byte count, and for clean arguments the stored text is what the app sent */
export function argNote(a: Pick<ApprovalRow, 'args' | 'argsRedactions' | 'argsTruncated'>): string {
  if (a.argsRedactions) return `${a.argsRedactions} redacted`;
  if (a.argsTruncated) return 'cut at 64 KiB';
  return bytes(argBytes(a.args));
}

export const argBytes = (text: string): number => new TextEncoder().encode(text).length;

/** why Edit is off (approvals.js:90), or null when the arguments can be edited */
export function editWhy(a: Pick<ApprovalRow, 'argsRedactions' | 'argsTruncated'>): string | null {
  if (a.argsRedactions) return 'Edit is off: the arguments hold redacted values, and an edit would send the markers to the tool.';
  if (a.argsTruncated) return 'Edit is off: the arguments were cut at 64 KiB, so the full text is not here.';
  return null;
}

/** the arguments as text pieces, the redaction markers marked (approvals.js:85); rendered as text nodes, never HTML */
export type ArgPiece = { mark: boolean; text: string };
const MARK = /\[REDACTED:[a-z0-9_:-]+\]/g;
export function argPieces(text: string): ArgPiece[] {
  const out: ArgPiece[] = [];
  let at = 0;
  for (const m of text.matchAll(MARK)) {
    if (m.index > at) out.push({ mark: false, text: text.slice(at, m.index) });
    out.push({ mark: true, text: m[0] });
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push({ mark: false, text: text.slice(at) });
  return out;
}

/** the Waiting heading's count: "4", or "500 of 812" past the list cap (6.2 `total`) */
export function waitingCount(r: Pick<ApprovalsResponse, 'approvals' | 'total'>): string {
  const total = r.total ?? r.approvals.length;
  return total > r.approvals.length ? `${r.approvals.length} of ${total}` : String(total);
}

/** the nav badge (extra E1): the inbox's own `total`; null hides it (0, or no answer yet) */
export function badgeCount(r: Pick<ApprovalsResponse, 'approvals' | 'total'> | null | undefined): number | null {
  if (!r) return null;
  const n = r.total ?? r.approvals.length;
  return n > 0 ? n : null;
}
