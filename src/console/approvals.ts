/** Console approvals interceptor `steward.approvals` (Console stage 6.1, plan 20261222T101016Z-butler-console-v1-phase-6,
 *  §6.2, §8, D6, D9, D11, D17, D19). Only with the exporter's `approvals` option.
 *
 *  A deciding `beforeToolCall` hook: for a gated tool it asks a person through the Console and waits for the answer.
 *  - The args go through the redaction contract (`redactText`, kind `approval.args`) and a 64 KiB cut before they leave
 *    the process; a redaction error denies the call and nothing is sent (D9).
 *  - `POST /v1/approvals` with `expiresInMs = min(30 min, ctx.deadlineAt − now − 1 s)`, recomputed on EVERY attempt;
 *    ≤ 0 → deny `approval timed out` without a request (D6). Network errors, 5xx and 429 are retried with backoff
 *    (250 ms → 4 s, jitter; `Retry-After` wins) until that value reaches 0.
 *  - Long-poll `GET /v1/approvals/:id?wait=<pollWaitS>` with `any(ctx.signal, timeout(pollWaitS + 1 s))`; `pending`
 *    (also `superseded`) → poll again; network errors, 5xx, 429 → poll again after backoff, until the deadline.
 *  - After every non-pending answer the SDK re-checks its own deadline (D17): past it → deny `approval timed out` with
 *    code `APPROVAL_TOO_LATE` whatever the answer, and an `approved`/`edited` answer is reported back with
 *    `DELETE …?reason=too_late` (1 s; D19). Otherwise: approved → allow, edited → modify (the edited args), denied →
 *    deny "denied by <label>: <reason>", expired → "approval timed out", cancelled → "approval cancelled".
 *  - `ctx.signal`: Stop → `DELETE /v1/approvals/:id` (1 s) and deny `aborted`; the wall → deny `approval timed out`.
 *  - Fail closed (D9): 400/401/403/404 and any other refusal → deny `approvals unavailable: <status>`, one log line per
 *    class per process; never the key. A Console without approvals (0.3.0) answers 404 to every call.
 *  - Nothing is resumed (D11): a restarted process runs with new run and span ids, so it posts a new row. */

import type { Decision, HookCtx, Interceptor, ToolCallValue } from '../telemetry/hooks.ts';
import { clampMs } from '../telemetry/hooks.ts';
import { cutText, redactText, type RedactFn } from './redact.ts';

export interface ApprovalsOptions {
  /** the tools that need a person's approval: names, or a predicate (a throw denies the call). The predicate's third
   *  argument names the run making the call (`traceId`, shared by the runs it starts), so a host serving several agents
   *  can apply each agent's own list (`steward serve`); two-argument predicates keep working */
  tools: readonly string[] | ((tool: string, args: Record<string, unknown>, ctx: ApprovalToolContext) => boolean);
  /** the app's own redaction for the args shown to the approver, after the built-ins (as `content.redact`) */
  redact?: RedactFn;
  /** seconds each long-poll asks the Console to wait (0–25, default 25) */
  pollWaitS?: number;
  /** called once when a gated call starts waiting for a person (the Console row exists); never given the args. A throw
   *  or a rejected promise is logged once per process and never reaches the run (`steward serve` D12: run state
   *  `waiting_approval`, SSE `approval.waiting`) */
  onWait?: (info: ApprovalWaitInfo) => void | Promise<void>;
  /** called once when that wait ends, with the outcome (D12: SSE `approval.settled`); errors as for `onWait` */
  onSettle?: (info: ApprovalSettleInfo) => void | Promise<void>;
}

/** what the `tools` predicate learns about the call besides its tool and args */
export interface ApprovalToolContext { traceId: string }

export interface ApprovalRef {
  approvalId: string;
  tool: string;
  runId: string;
  spanId: string;
  traceId: string;
  sessionId?: string;
}
export interface ApprovalWaitInfo extends ApprovalRef {
  /** when the Console expires the row (ISO 8601, the SDK's clock) */
  expiresAt: string;
}
/** `expired` includes an answer that came after the SDK's deadline (`APPROVAL_TOO_LATE`); `cancelled` a Stop or a row
 *  cancelled elsewhere; `error` a refusal, an unreadable answer or the exporter closing */
export type ApprovalOutcome = 'approved' | 'edited' | 'denied' | 'expired' | 'cancelled' | 'error';
export interface ApprovalSettleInfo extends ApprovalRef {
  outcome: ApprovalOutcome;
}

export interface ApprovalStats {
  /** approvals the Console accepted (`POST` answered 200/201) */
  approvalsRequested: number;
  approvalsApproved: number;
  /** denied by a person */
  approvalsDenied: number;
  approvalsEdited: number;
  /** timed out: no time left to ask, the deadline passed while waiting, the Console said `expired`, or the answer
   *  came after the SDK's deadline (`APPROVAL_TOO_LATE`) */
  approvalsExpired: number;
  /** cancelled: the run was stopped while waiting, or the Console said `cancelled` */
  approvalsCancelled: number;
  /** calls denied because approvals were unavailable or failed (refusals, unreadable answers, redaction errors) */
  approvalErrors: number;
}

export const APPROVALS_INTERCEPTOR = 'steward.approvals';
export const APPROVAL_MAX_EXPIRES_MS = 30 * 60_000;
/** kept back from the deadline so the deny reaches the loop in time (D6) */
export const APPROVAL_DEADLINE_MARGIN_MS = 1_000;
export const APPROVAL_ARGS_MAX_BYTES = 65_536;
export const APPROVAL_REPORT_TIMEOUT_MS = 1_000;
const POST_TIMEOUT_MS = 10_000;
const BACKOFF_BASE_MS = 250;
const BACKOFF_CAP_MS = 4_000;
/** a pending answer faster than this (a Console that does not hold the poll) is followed by this pause */
const MIN_POLL_SPACING_MS = 250;
const TIMED_OUT = 'approval timed out';

export const DISABLED_APPROVAL_STATS: ApprovalStats = Object.freeze({
  approvalsRequested: 0, approvalsApproved: 0, approvalsDenied: 0, approvalsEdited: 0, approvalsExpired: 0, approvalsCancelled: 0, approvalErrors: 0,
});

/** validates the option at app start (a bad value throws here, never inside a run) */
export function checkApprovalsOptions(o: unknown): ApprovalsOptions {
  if (o === null || typeof o !== 'object') throw new TypeError('consoleExporter: approvals must be an object');
  const a = o as Partial<ApprovalsOptions>;
  if (typeof a.tools !== 'function' && !(Array.isArray(a.tools) && a.tools.every((t) => typeof t === 'string'))) {
    throw new TypeError('consoleExporter: approvals.tools must be a list of tool names or a function');
  }
  if (a.redact !== undefined && typeof a.redact !== 'function') throw new TypeError('consoleExporter: approvals.redact must be a function');
  if (a.pollWaitS !== undefined && (typeof a.pollWaitS !== 'number' || !Number.isInteger(a.pollWaitS) || a.pollWaitS < 0 || a.pollWaitS > 25)) {
    throw new TypeError('consoleExporter: approvals.pollWaitS must be a whole number of seconds from 0 to 25');
  }
  if (a.onWait !== undefined && typeof a.onWait !== 'function') throw new TypeError('consoleExporter: approvals.onWait must be a function');
  if (a.onSettle !== undefined && typeof a.onSettle !== 'function') throw new TypeError('consoleExporter: approvals.onSettle must be a function');
  return a as ApprovalsOptions;
}

/** the longest cut of `text` (redaction-marker-safe, `cutText`) whose UTF-8 form fits `max` bytes */
export function cutToBytes(text: string, max: number): { text: string; truncated: boolean } {
  if (Buffer.byteLength(text) <= max) return { text, truncated: false };
  let lo = 0;
  let hi = Math.min(text.length, max);
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (Buffer.byteLength(cutText(text, mid)) <= max) lo = mid; else hi = mid - 1;
  }
  return { text: cutText(text, lo), truncated: true };
}

/** `Retry-After` in ms (delta-seconds or an HTTP date), or null */
function retryAfter(header: string | null, now: number): number | null {
  if (!header) return null;
  const h = header.trim();
  if (/^\d+$/.test(h)) return Number(h) * 1000;
  const at = Date.parse(h);
  return Number.isNaN(at) ? null : Math.max(0, at - now);
}

/** resolves after `ms`, or at once when `signal` aborts */
function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise<void>((resolve) => {
    if (signal.aborted) { resolve(); return; }
    const done = (): void => { clearTimeout(t); signal.removeEventListener('abort', done); resolve(); };
    const t = setTimeout(done, clampMs(ms));
    t.unref?.();
    signal.addEventListener('abort', done, { once: true });
  });
}

const isTimeout = (s: AbortSignal): boolean => s.reason instanceof DOMException && s.reason.name === 'TimeoutError';

export interface ApprovalsGateOptions {
  /** the approvals base, e.g. https://console.example.com/v1/approvals */
  url: string;
  key: string;
  options: ApprovalsOptions;
  fetchImpl: typeof fetch;
  now: () => number;
  random: () => number;
  log: (line: string) => void;
  /** aborted by the exporter's `close()`: a waiting call is denied */
  signal: AbortSignal;
}

export interface ApprovalsGate {
  readonly interceptor: Interceptor;
  stats(): ApprovalStats;
}

type Answer = { state: string; decision?: { by?: unknown; reason?: unknown; editedArgs?: unknown } };

export function approvalsGate(o: ApprovalsGateOptions): ApprovalsGate {
  const opts = checkApprovalsOptions(o.options);
  const pollWaitS = opts.pollWaitS ?? 25;
  const names = typeof opts.tools === 'function' ? null : new Set(opts.tools);
  const st: ApprovalStats = { ...DISABLED_APPROVAL_STATS };
  const logged = new Set<string>();
  const logOnce = (cls: string, line: string): void => {
    if (logged.has(cls)) return;
    logged.add(cls);
    o.log(line);
  };
  const auth = { authorization: `Bearer ${o.key}` };
  /** D12: a callback never reaches the run — a throw or a rejection is logged once per callback, never its text */
  const notify = <I>(name: 'onWait' | 'onSettle', fn: ((info: I) => void | Promise<void>) | undefined, info: I): void => {
    if (fn === undefined) return;
    const failed = (): void => { logOnce(`callback:${name}`, `steward console approvals: the ${name} callback failed; the run goes on`); };
    try {
      const r: unknown = fn(info);
      if (r !== null && typeof r === 'object' && typeof (r as { then?: unknown }).then === 'function') (r as Promise<void>).then(undefined, failed);
    } catch { failed(); }
  };

  const gated = (v: ToolCallValue, traceId: string): boolean =>
    names !== null ? names.has(v.tool)
      : (opts.tools as (t: string, a: Record<string, unknown>, c: ApprovalToolContext) => boolean)(v.tool, structuredClone(v.args), { traceId }) === true;

  const backoff = (attempt: number): number => {
    const exp = Math.min(BACKOFF_CAP_MS, BACKOFF_BASE_MS * 2 ** Math.min(attempt, 10));
    return Math.floor(exp / 2 + o.random() * (exp / 2));
  };

  /** `DELETE` (cancel, or the too-late report); waits at most 1 s, never throws */
  const del = async (id: string, query: string): Promise<boolean> => {
    try {
      const res = await o.fetchImpl(`${o.url}/${encodeURIComponent(id)}${query}`, {
        method: 'DELETE', headers: auth, signal: AbortSignal.timeout(APPROVAL_REPORT_TIMEOUT_MS),
      });
      await res.body?.cancel().catch(() => undefined);
      return res.ok;
    } catch {
      return false;
    }
  };

  const unavailable = (status: number | string): Decision<{ args: Record<string, unknown> }> => {
    st.approvalErrors += 1;
    logOnce(`unavailable:${status}`, `steward console approvals: the Console refused an approval (${status}); gated tool calls are denied`);
    return { action: 'deny', reason: `approvals unavailable: ${status}` };
  };
  const timedOut = (): Decision<{ args: Record<string, unknown> }> => { st.approvalsExpired += 1; return { action: 'deny', reason: TIMED_OUT }; };
  /** the run's signal aborted: Stop → cancel the row and deny `aborted`; the wall → `approval timed out`, and (not
   *  awaited) the too-late report: an approve that was given in time may still be on its way, and the row must not read
   *  only "approved" (D19; the Console changes nothing on a row that is not approved/edited) */
  const onAbort = async (ctx: HookCtx, id: string | null): Promise<Decision<{ args: Record<string, unknown> }>> => {
    if (isTimeout(ctx.signal) || o.now() >= ctx.deadlineAt) {
      if (id !== null) void del(id, '?reason=too_late');
      return timedOut();
    }
    st.approvalsCancelled += 1;
    if (id !== null) await del(id, '');
    return { action: 'deny', reason: 'aborted' };
  };
  /** the exporter closed (a graceful shutdown, unlike a crash): cancel the row so an approver is not asked about a call
   *  that can no longer run (an approve would read "approved" with nothing run), then deny */
  const closed = async (id: string | null): Promise<Decision<{ args: Record<string, unknown> }>> => {
    if (id !== null) await del(id, '');
    return unavailable('exporter closed');
  };

  const interceptor: Interceptor = {
    name: APPROVALS_INTERCEPTOR,
    async beforeToolCall(ctx: HookCtx, v: ToolCallValue): Promise<Decision<{ args: Record<string, unknown> }>> {
      let isGated: boolean;
      try { isGated = gated(v, ctx.traceId); }
      catch { st.approvalErrors += 1; logOnce('predicate', 'steward console approvals: the tools predicate threw; the call is denied'); return { action: 'deny', reason: 'approvals unavailable: the tools predicate failed' }; }
      if (!isGated) return { action: 'allow' };

      // D9: redact and cut before anything leaves the process; any failure denies and sends nothing
      let args: string; let argsRedactions: number; let argsTruncated: boolean;
      try {
        const r = redactText(JSON.stringify(v.args) ?? '{}', { kind: 'approval.args', tool: v.tool, runId: ctx.runId, spanId: ctx.spanId }, opts.redact);
        const cut = cutToBytes(r.text, APPROVAL_ARGS_MAX_BYTES);
        args = cut.text; argsRedactions = r.redactions; argsTruncated = cut.truncated;
      } catch {
        st.approvalErrors += 1;
        logOnce('redact', 'steward console approvals: the approval args could not be redacted; the call is denied and nothing was sent');
        return { action: 'deny', reason: 'approvals unavailable: the args could not be redacted' };
      }

      // 1–2. create, retrying with expiresInMs recomputed on every attempt (D6)
      let id: string | null = null;
      let expiresAtMs = 0;
      for (let attempt = 0; id === null; attempt++) {
        if (o.signal.aborted) return closed(null);
        if (ctx.signal.aborted) return onAbort(ctx, null);
        const expiresInMs = Math.min(APPROVAL_MAX_EXPIRES_MS, Math.floor(ctx.deadlineAt - o.now() - APPROVAL_DEADLINE_MARGIN_MS));
        if (expiresInMs <= 0) return timedOut();
        const body = JSON.stringify({
          spanId: ctx.spanId, runId: ctx.runId, traceId: ctx.traceId, ...(ctx.sessionId !== undefined ? { sessionId: ctx.sessionId } : {}),
          tool: v.tool, args, argsRedactions, argsTruncated, expiresInMs,
        });
        let status = 0; let wait: number | null = null; let parsed: unknown = null;
        try {
          const res = await o.fetchImpl(o.url, {
            method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body,
            signal: AbortSignal.any([ctx.signal, o.signal, AbortSignal.timeout(POST_TIMEOUT_MS)]),
          });
          status = res.status;
          wait = retryAfter(res.headers.get('retry-after'), o.now());
          parsed = await res.json().catch(() => null);
        } catch { status = 0; }
        const got = parsed !== null && typeof parsed === 'object' ? (parsed as { id?: unknown }).id : undefined;
        if ((status === 200 || status === 201) && typeof got === 'string' && got !== '') {
          id = got;
          expiresAtMs = o.now() + expiresInMs;
          st.approvalsRequested += 1;
          break;
        }
        if (ctx.signal.aborted || o.signal.aborted) continue; // the loop's top decides (Stop, the wall, close())
        if (status === 200 || status === 201) return unavailable('unreadable answer');
        if (status !== 0 && status !== 429 && status < 500) return unavailable(status);
        await pause(wait ?? backoff(attempt), AbortSignal.any([ctx.signal, o.signal]));
      }

      // D12: the row exists, so a person is being asked; every way out of the wait below settles it exactly once
      const ref: ApprovalRef = { approvalId: id, tool: v.tool, runId: ctx.runId, spanId: ctx.spanId, traceId: ctx.traceId, ...(ctx.sessionId !== undefined ? { sessionId: ctx.sessionId } : {}) };
      notify('onWait', opts.onWait, { ...ref, expiresAt: new Date(expiresAtMs).toISOString() });
      const settle = (outcome: ApprovalOutcome, d: Decision<{ args: Record<string, unknown> }>): Decision<{ args: Record<string, unknown> }> => {
        notify('onSettle', opts.onSettle, { ...ref, outcome });
        return d;
      };

      // 3. long-poll until an answer, the deadline, Stop or close()
      for (let attempt = 0; ;) {
        if (o.signal.aborted) return settle('error', await closed(id));
        if (ctx.signal.aborted) {
          const d = await onAbort(ctx, id);
          return settle(d.action === 'deny' && d.reason === 'aborted' ? 'cancelled' : 'expired', d);
        }
        if (o.now() >= ctx.deadlineAt) return settle('expired', timedOut());
        const t0 = o.now();
        let status = 0; let wait: number | null = null; let a: Answer | null = null;
        try {
          const res = await o.fetchImpl(`${o.url}/${encodeURIComponent(id)}?wait=${pollWaitS}`, {
            method: 'GET', headers: auth, signal: AbortSignal.any([ctx.signal, o.signal, AbortSignal.timeout((pollWaitS + 1) * 1000)]),
          });
          status = res.status;
          wait = retryAfter(res.headers.get('retry-after'), o.now());
          const parsed = await res.json().catch(() => null) as unknown;
          if (parsed !== null && typeof parsed === 'object' && typeof (parsed as { state?: unknown }).state === 'string') a = parsed as Answer;
        } catch { status = 0; }
        // an answer read in full is judged below (D17 first); an aborted request goes back to the loop's top
        if (a === null && (ctx.signal.aborted || o.signal.aborted)) continue;
        if (status === 0 || status === 429 || status >= 500) {
          await pause(wait ?? backoff(attempt++), AbortSignal.any([ctx.signal, o.signal]));
          continue;
        }
        if (status !== 200) return settle('error', unavailable(status));
        if (a === null) return settle('error', unavailable('unreadable answer'));
        attempt = 0;
        if (a.state === 'pending') {
          const took = o.now() - t0;
          if (took < MIN_POLL_SPACING_MS) await pause(MIN_POLL_SPACING_MS - took, AbortSignal.any([ctx.signal, o.signal]));
          continue;
        }
        // D17: the SDK's own fence, whatever the answer says; D19: report a discarded approve
        if (o.now() >= ctx.deadlineAt) {
          st.approvalsExpired += 1;
          if (a.state === 'approved' || a.state === 'edited') {
            if (!await del(id, '?reason=too_late')) logOnce('too_late', 'steward console approvals: could not report an approval that came too late; the tool did not run');
          }
          return settle('expired', { action: 'deny', reason: TIMED_OUT, code: 'APPROVAL_TOO_LATE' });
        }
        const d = a.decision !== null && typeof a.decision === 'object' ? a.decision : {};
        switch (a.state) {
          case 'approved':
            st.approvalsApproved += 1;
            return settle('approved', { action: 'allow' });
          case 'edited': {
            const edited = d.editedArgs;
            if (edited === null || typeof edited !== 'object' || Array.isArray(edited)) return settle('error', unavailable('unreadable answer'));
            st.approvalsEdited += 1;
            return settle('edited', { action: 'modify', value: { args: edited as Record<string, unknown> } });
          }
          case 'denied': {
            st.approvalsDenied += 1;
            const by = typeof d.by === 'string' && d.by !== '' ? d.by : 'an approver';
            const why = typeof d.reason === 'string' && d.reason.trim() !== '' ? d.reason : 'no reason given';
            return settle('denied', { action: 'deny', reason: `denied by ${by}: ${why}` });
          }
          case 'expired':
            return settle('expired', timedOut());
          case 'cancelled':
            st.approvalsCancelled += 1;
            return settle('cancelled', { action: 'deny', reason: 'approval cancelled' });
          default:
            return settle('error', unavailable(`unknown state ${JSON.stringify(a.state.slice(0, 40))}`));
        }
      }
    },
  };

  return { interceptor, stats: () => ({ ...st }) };
}
