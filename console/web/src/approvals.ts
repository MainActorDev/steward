/** Pure helpers of the Approvals inbox (owner pick A1, sketch approvals.js; plan §6.4, §11.1 rows 2–3a, §13b).
 *  Times on this page come from the server's clock (Done-when 5): an answer carries the server's `now`, and the time
 *  since the answer arrived is added with the browser's clock, so a browser clock that is off by an hour still counts
 *  down the right minutes. Arguments are the stored, redacted TEXT and are never parsed (p4: a credential marker can
 *  leave it invalid JSON; Done-when 7). */
import type { ApprovalRow, ApprovalsResponse, SpanRow } from '@/api/types';
import { bytes, rel } from '@/format';

/** D32 (owner ruling): a decider's name as the sketch shows it — the part of the actor label before " <" ("Ana Lima"
 *  from "Ana Lima <ana@example.org>"), the whole label when it has no "<" (the logins-off "local (logins off)"). The full
 *  label goes in a `title`, so two people with one name stay tellable apart. */
export function personName(label: string): string {
  const i = label.indexOf(' <');
  return i > 0 ? label.slice(0, i) : label;
}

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

// ------------------------------------------------------------------ decisions (chunk B; approvals.js:102-113, 164-190)

/** the deny reason's limit (`routes-api.ts` REASON_MAX_CHARS) and the edited arguments' (`APPROVAL_ARGS_MAX_BYTES`) */
export const REASON_MAX = 500;
export const EDIT_MAX_BYTES = 65_536;

/** the edit dialog's own checks before anything is sent (approvals.js:168-173): valid JSON, an object, at most 64 KiB
 *  as the server measures it (the UTF-8 bytes of the re-serialised object) */
export function checkEdit(text: string): { ok: true; args: Record<string, unknown> } | { ok: false; error: string } {
  let v: unknown;
  try { v = JSON.parse(text); } catch (e) {
    const m = e instanceof Error ? e.message : 'unreadable';
    return { ok: false, error: `This is not valid JSON: ${m.charAt(0).toLowerCase()}${m.slice(1).replace(/\.$/, '')}.` };
  }
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return { ok: false, error: 'Arguments must be a JSON object ({…}), not an array or a value.' };
  const n = argBytes(JSON.stringify(v));
  if (n > EDIT_MAX_BYTES) return { ok: false, error: `The edited arguments are ${(n / 1000).toFixed(1)} KB; the limit is 64 KiB.` }; // one decimal, as drawn
  return { ok: true, args: v as Record<string, unknown> };
}

/** a notice above the list after a decision or a race (§11.1 row 7) */
export interface Notice { tone: 'warning' | 'info'; title: string; body: string }

const WORD: Record<string, string> = { approved: 'approved', denied: 'denied', edited: 'edited' };

export function alreadyDecided(tool: string, state: string, by: string | null, decidedAt: string | null, nowServer: number): Notice {
  const when = decidedAt ? `decided ${rel(decidedAt, Math.max(nowServer, Date.parse(decidedAt))).text}` : 'decided';
  return { tone: 'warning', title: `Already ${WORD[state] ?? state} by ${by ? personName(by) : 'another admin'}`, body: `${tool} was ${when}, before your answer. The row moved to History.` };
}
export const expiredNotice = (tool: string): Notice => ({ tone: 'warning', title: `${tool} expired while the dialog was open`, body: 'Nothing was sent; the app denied the call at its deadline. The row moved to History.' });
export const cancelledNotice = (tool: string): Notice => ({ tone: 'info', title: `${tool} was cancelled: the run was stopped`, body: 'The app stopped the run while it waited, so there is nothing to decide.' });
export const approvedNotice = (tool: string): Notice => ({ tone: 'info', title: `Approved ${tool}`, body: 'The app continues the run with the original arguments.' });
export const goneDecidedNotice = (tool: string, state: string): Notice => ({
  tone: 'info', title: `${state === 'denied' ? 'Denied' : state === 'edited' ? 'Approved with edits' : 'Approved'} ${tool}`,
  body: 'Recorded and audited. The app was not waiting, so the tool will probably not run; a restarted app asks again as a new row.',
});

/** what a refused decision does: a race ends the dialog with a notice; the edit's own refusals stay on its field; the
 *  rest show as a form alert inside the dialog */
export type Refusal = { kind: 'notice'; notice: Notice } | { kind: 'field'; message: string } | { kind: 'alert' };
export function refusal(code: string, detail: string | null, body: Record<string, unknown>, tool: string, nowServer: number): Refusal {
  const str = (k: string): string | null => (typeof body[k] === 'string' ? (body[k] as string) : null);
  if (code === 'APPROVAL_ALREADY_DECIDED') return { kind: 'notice', notice: alreadyDecided(tool, str('state') ?? 'decided', str('decidedBy'), str('decidedAt'), nowServer) };
  if (code === 'APPROVAL_EXPIRED') return { kind: 'notice', notice: expiredNotice(tool) };
  if (code === 'APPROVAL_CANCELLED') return { kind: 'notice', notice: cancelledNotice(tool) };
  if (code === 'APPROVAL_EDIT_SECRET') return { kind: 'field', message: 'The edit contains a secret pattern (APPROVAL_EDIT_SECRET). Secrets are not typed into the Console; remove it and let the tool read its own credentials.' };
  if (code === 'APPROVAL_INVALID' || code === 'APPROVAL_EDIT_NOT_ALLOWED') return { kind: 'field', message: `${(detail ?? 'the Console refused the arguments').replace(/^./, (c) => c.toUpperCase()).replace(/\.?$/, '.')} (${code})` };
  return { kind: 'alert' };
}

// ------------------------------------------------------------------ History (chunk C; approvals.js:70-82, 147-153)

/** the Result pill: from `outcome` first (D19: an answer the app discarded as too late is never a plain "Approved";
 *  Done-when 10), then from `state` */
export function historyPill(h: Pick<ApprovalRow, 'state' | 'outcome'>): { status: string; label: string } {
  if (h.outcome === 'too_late') return { status: 'warn', label: h.state === 'edited' ? 'Edited, too late' : 'Approved, too late' };
  const m: Record<string, { status: string; label: string }> = {
    approved: { status: 'ok', label: 'Approved' }, edited: { status: 'ok', label: 'Edited' }, denied: { status: 'denied', label: 'Denied' },
    expired: { status: 'aborted', label: 'Expired' }, cancelled: { status: 'aborted', label: 'Cancelled' },
  };
  return m[h.state] ?? { status: 'neutral', label: h.state };
}

/** the Note cell (one line, cut with an ellipsis; the full text in `title`); `muted` for "no reason given" */
export function historyNote(h: Pick<ApprovalRow, 'state' | 'outcome' | 'reason' | 'decidedAppGone'>): { text: string; muted: boolean } | null {
  if (h.outcome === 'too_late') return { text: 'not run: the answer reached the app after its deadline', muted: false };
  if (h.state === 'expired') return { text: 'nobody decided in time; the app denied the call', muted: false };
  if (h.state === 'cancelled') return { text: 'the run was stopped', muted: false };
  if (h.state === 'denied') return h.reason ? { text: `“${h.reason}”`, muted: false } : { text: 'no reason given', muted: true };
  // D26: an approval (or edit) the app was not waiting for never ran the step (approvals.js:80)
  if ((h.state === 'approved' || h.state === 'edited') && h.decidedAppGone) return { text: 'the app was not waiting; nothing ran', muted: false };
  if (h.state === 'edited') return { text: 'ran with edited arguments', muted: false };
  return null;
}

// ------------------------------------------------------------------ run page and peek notes (chunk C; approvals.js:199-232)

export type SpanApproval = NonNullable<SpanRow['approval']>;

/** the gated tool span a run's note is about: a waiting one first, else the latest to start */
export function gatedSpan(spans: readonly SpanRow[]): (SpanRow & { approval: SpanApproval }) | null {
  const g = spans.filter((s): s is SpanRow & { approval: SpanApproval } => s.approval !== undefined);
  return g.find((s) => s.approval.state === 'pending') ?? [...g].sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt))[0] ?? null;
}

/** the tool's name on a span (`attrs.tool`, else the span name) */
export const spanTool = (s: Pick<SpanRow, 'name' | 'attrs'>): string => (typeof s.attrs['tool'] === 'string' ? s.attrs['tool'] : s.name);

/** the person's deny reason from the span's own decision note (the SDK writes "denied by <who>: <reason>"); null when
 *  there is none (the reason itself never travels in the trace's `approval` field, D20) */
export function denyReason(s: Pick<SpanRow, 'attrs'>, by: string | null): string | null {
  const ds = Array.isArray(s.attrs['decisions']) ? (s.attrs['decisions'] as { action?: string; reason?: string }[]) : [];
  const r = ds.find((d) => d.action === 'deny')?.reason;
  if (typeof r !== 'string') return null;
  const m = /^denied by (.+?): ([\s\S]+)$/.exec(r);
  if (m && (by === null || m[1] === by)) return m[2]!;
  return null;
}

/** the note's words for a decided call (the waiting note has its own countdown and link) */
export function decidedNote(a: SpanApproval, tool: string, reason: string | null): { tone: 'warning' | 'info'; icon: 'denied' | 'info'; title: string; body: string } {
  const by = a.decidedBy ? personName(a.decidedBy) : 'an admin';
  if (a.outcome === 'too_late') return { tone: 'warning', icon: 'denied', title: `${a.state === 'edited' ? 'Edited' : 'Approved'} by ${by}, too late: not run`, body: `The answer reached the app after its deadline, so ${tool} did not run (APPROVAL_TOO_LATE).` };
  switch (a.state) {
    case 'approved': return { tone: 'info', icon: 'info', title: `Approved by ${by}`, body: a.decidedAppGone ? `The app was not waiting, so ${tool} did not run.` : `${tool} ran with the original arguments.` };
    case 'edited': return { tone: 'info', icon: 'info', title: `Edited by ${by}`, body: a.decidedAppGone ? `The app was not waiting, so ${tool} did not run.` : `${tool} ran with edited arguments.` };
    case 'denied': return { tone: 'warning', icon: 'denied', title: reason ? `Denied by ${by}: “${reason}”` : `Denied by ${by}`, body: 'The model was told the call was refused and continued.' };
    case 'expired': return { tone: 'warning', icon: 'denied', title: 'Approval timed out', body: `Nobody decided before the deadline; the app denied ${tool}.` };
    default: return { tone: 'info', icon: 'info', title: 'Approval cancelled', body: `The run was stopped while ${tool} waited.` };
  }
}
