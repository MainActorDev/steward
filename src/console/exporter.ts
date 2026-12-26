/** Console exporter: an `Observer` that sends Steward's telemetry events to a Steward Console
 *  (`POST <url>` with a per-project key), in batches, as the ONLY retry layer between an app and the Console.
 *
 *  What each answer means (design `docs/design/20261216T092837Z-steward-console.md`, §Console exporter):
 *  - 2xx → delivered; per-item rejections in the body (`rejected: [{ index, code }]`) are counted as `rejected`.
 *  - network error, timeout, 408, 429, 5xx → the batch stays at the head of the queue and is retried with full-jitter
 *    exponential backoff (1 s → 60 s); `Retry-After` (seconds or an HTTP date, capped at 300 s) replaces the jitter.
 *  - 401 / 403 (key revoked or rotated) → keep everything, retry every 60 s, `stats().authFailing`, one log line a minute.
 *  - 413 → split the batch in half and retry; a one-event batch that is still too large is dropped as `rejected`.
 *  - any other 4xx → the batch is malformed: dropped and counted as `rejected`.
 *
 *  Bounded memory: past `maxQueue` the oldest event not in the POST in flight is dropped and counted. One POST is in
 *  flight at a time. Events still in memory when the process exits without `close()` are lost; `close()` flushes with a
 *  deadline. The exporter never throws into a run and never keeps a process alive (every timer is unref'd).
 *
 *  Run content (Console stage 4.1, plan 20261219T000000Z-butler-console-v1-phase-4): only with `content` set. The
 *  exporter then offers `interceptors` (a passive capture, `./content.ts`) for the app's `createTelemetry`, sends
 *  content items in the body's own `content` array (`{ events, content, exporter }`; a Console older than 0.2.0 reads
 *  only `events`), and reads every 2xx answer's `content: 'on' | 'off'` (absent = `unsupported`): nothing is sent before
 *  an answer says `on`. Content shares the FIFO with telemetry but has its own byte cap (`maxContentBytes`), and any
 *  overflow drops the oldest content item first, a telemetry event only when no content item is queued. Without
 *  `content` the body, the stats and the interceptors are exactly what they were.
 *
 *  Budget guard (Console stage 5.1, plan 20261221T152000Z-butler-console-v1-phase-5, §6.2): only with `budget: true`.
 *  The exporter then reads every 2xx answer's `budget` block, offers the `steward.budget` interceptor in `interceptors`
 *  (it denies model calls while the project is over its hard limit, fails open on the last known state, `./budget.ts`)
 *  and exposes the state as `budget`. Without `budget` nothing is fetched and the body is unchanged.
 *
 *  Approvals (Console stage 6.1, plan 20261222T101016Z-butler-console-v1-phase-6, §6.2): only with `approvals`. The
 *  exporter then offers the deciding `steward.approvals` interceptor in `interceptors` (after the budget guard): a gated
 *  tool call waits for a person's answer through `/v1/approvals` and is denied when none can be had (fail closed,
 *  `./approvals.ts`). Its requests are independent of the event queue. Without `approvals` nothing changes. */

import { randomBytes } from 'node:crypto';
import type { StewardEvent } from '../telemetry/events.ts';
import type { Interceptor, Observer } from '../telemetry/hooks.ts';
import { STEWARD_VERSION } from '../version.ts';
import { DISABLED_BUDGET, budgetGuard, type BudgetGuard, type BudgetSnapshot, type BudgetState } from './budget.ts';
import { DISABLED_APPROVAL_STATS, approvalsGate, checkApprovalsOptions, type ApprovalStats, type ApprovalsGate, type ApprovalsOptions } from './approvals.ts';
import { DEFAULT_MAX_CONTENT_BYTES, checkContentOptions, contentCapture, type ContentCapture, type ContentOptions, type ContentState, type PreparedContent } from './content.ts';

export interface ConsoleExporterOptions {
  /** the full ingest URL, e.g. https://console.example.com/v1/events */
  url: string;
  /** the project key, `stw_<keyId>_<secret>`; sent as `Authorization: Bearer <key>` */
  key: string;
  /** events per POST (default 200) */
  batchSize?: number;
  /** serialised events per POST (default 512 KiB), so a batch stays under the Console's 1 MiB body limit */
  batchBytes?: number;
  /** how long a partial batch waits before it is sent (default 1000 ms) */
  flushMs?: number;
  /** events kept in memory (default 10,000); past it the oldest is dropped and counted */
  maxQueue?: number;
  /** per POST (default 5000 ms) */
  timeoutMs?: number;
  /** capture run content (redacted, capped, sent only once the Console says the project stores content); nothing is
   *  captured without it. Turned on in code only, never by environment. */
  content?: true | ContentOptions;
  /** read the project's budget from the Console and offer the `steward.budget` interceptor (denies model calls while
   *  the project is over its hard limit; fails open when the Console is unreachable). Off by default. */
  budget?: true;
  /** ask a person (through the Console's approvals inbox) before the listed tools run; a call is denied when no
   *  approval arrives in time or the Console cannot take it. Put `exp.interceptors` after the app's own interceptors so
   *  those deny first. Off by default. */
  approvals?: ApprovalsOptions;
  // test seams
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  random?: () => number;
  /** default: console.warn; the key never appears in a line */
  log?: (line: string) => void;
}

/** the approvals counters (`ApprovalStats`) are all zero without `approvals` */
export interface ConsoleExporterStats extends ApprovalStats {
  /** events in memory, including the batch in flight */
  queued: number;
  /** events the Console accepted */
  sent: number;
  /** events lost on this side: queue overflow, not serialisable, still queued when `close()` gave up */
  dropped: number;
  /** events the Console refused: malformed batch (4xx), per-item rejections, a single event over the size limit */
  rejected: number;
  /** POSTs answered 2xx */
  batches: number;
  /** failed attempts that will be (or were) retried, incl. auth failures */
  retries: number;
  /** 413 splits */
  splits: number;
  /** the last answer was 401/403; cleared by the next 2xx */
  authFailing: boolean;
  /** HTTP status of the last attempt; 0 = network error or timeout; null = nothing sent yet */
  lastStatus: number | null;
  // ------------------------------------------------------------------ run content (all zero / 'disabled' without `content`)
  /** `disabled` (no `content` option), `unknown` (holding until the first answer), `on`, `off`, `unsupported` */
  contentState: ContentState;
  /** items waiting in the hold buffer for the Console's first answer */
  contentHeld: number;
  /** content items in the queue (not counted in `queued`), and their bytes */
  contentQueued: number;
  contentQueuedBytes: number;
  /** content items the Console accepted */
  contentSent: number;
  /** content items lost on this side: hold or queue overflow, still queued at `close()` (also counted in `dropped`
   *  when they had reached the queue) */
  contentDropped: number;
  /** content items the Console refused (`contentRejected`, also counted in `rejected`) */
  contentRejected: number;
  /** items dropped because the app's `redact` failed or the capture failed (never sent unredacted) */
  contentErrors: number;
  /** characters replaced by U+FFFD in captured content */
  contentSanitized: number;
  /** items discarded because the Console said `off` / `unsupported` (not losses) */
  contentSkipped: number;
  /** POSTs answered 2xx that carried content only (`batches` counts the POSTs that carried telemetry) */
  contentBatches: number;
  // ------------------------------------------------------------------ budget guard (zero / 'disabled' without `budget`)
  /** `disabled` (no `budget` option), `unknown`, `none`, `ok`, `soft`, `hard`, `unsupported` (Console without budgets) */
  budgetState: BudgetState;
  /** `GET /v1/budget` requests made */
  budgetChecks: number;
  /** checks that failed; the last known state stood */
  budgetCheckErrors: number;
  /** model calls the guard denied */
  budgetDenied: number;
}

export interface ConsoleExporter {
  observe: Observer;
  /** add to `createTelemetry({ interceptors: [...yours, ...exp.interceptors] })`; empty unless `content`, `budget` or
   *  `approvals` is set */
  readonly interceptors: readonly Interceptor[];
  /** the budget state as last read (`state: 'disabled'` without `budget`) */
  readonly budget: BudgetSnapshot;
  /** finishes pending content capture, then sends what is queued now; resolves when it is delivered, or after an attempt
   *  fails (the exporter keeps retrying) */
  flush(): Promise<void>;
  /** stops accepting events, sends what is queued (one last attempt even during a backoff), waits at most
   *  `deadlineMs` (default 5000); whatever is still queued then is counted as dropped */
  close(deadlineMs?: number): Promise<void>;
  stats(): ConsoleExporterStats;
}

const BACKOFF_BASE_MS = 1_000;
const BACKOFF_CAP_MS = 60_000;
const AUTH_RETRY_MS = 60_000;
const RETRY_AFTER_MAX_MS = 300_000;
const LOG_EVERY_MS = 60_000;

/** `Retry-After` in ms: delta-seconds or an HTTP date, capped; null when absent or unreadable. */
export function retryAfterMs(header: string | null, now: number): number | null {
  if (!header) return null;
  const h = header.trim();
  if (/^\d+$/.test(h)) return Math.min(RETRY_AFTER_MAX_MS, Number(h) * 1000);
  const at = Date.parse(h);
  return Number.isNaN(at) ? null : Math.min(RETRY_AFTER_MAX_MS, Math.max(0, at - now));
}

type Outcome =
  | { kind: 'ok' }
  | { kind: 'retry'; waitMs: number | null }
  | { kind: 'auth' }
  | { kind: 'split' }
  | { kind: 'refused' };

export function consoleExporter(opts: ConsoleExporterOptions): ConsoleExporter {
  let parsed: URL;
  try { parsed = new URL(opts.url); } catch { throw new TypeError(`consoleExporter: url is not a valid URL: ${JSON.stringify(opts.url)}`); }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new TypeError(`consoleExporter: url must be http(s), got ${parsed.protocol}`);
  if (typeof opts.key !== 'string' || opts.key.trim() === '' || /\s/.test(opts.key)) throw new TypeError('consoleExporter: key must be a non-empty string without spaces');
  if (opts.approvals !== undefined) checkApprovalsOptions(opts.approvals);
  if (typeof opts.content === 'object' && opts.content !== null) checkContentOptions(opts.content);

  const batchSize = Math.max(1, Math.floor(opts.batchSize ?? 200));
  const batchBytes = Math.max(1, Math.floor(opts.batchBytes ?? 512 * 1024));
  const flushMs = Math.max(1, opts.flushMs ?? 1_000);
  const maxQueue = Math.max(1, Math.floor(opts.maxQueue ?? 10_000));
  const timeoutMs = Math.max(1, opts.timeoutMs ?? 5_000);
  const fetchImpl = opts.fetchImpl ?? fetch;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => { setTimeout(r, ms).unref?.(); }));
  const now = opts.now ?? Date.now;
  const random = opts.random ?? Math.random;
  const log = opts.log ?? ((line: string) => { console.warn(line); });
  const instanceId = randomBytes(8).toString('hex');
  const maxContentBytes = Math.max(1, Math.floor((typeof opts.content === 'object' ? opts.content.maxContentBytes : undefined) ?? DEFAULT_MAX_CONTENT_BYTES));

  /** `content`: a content item (its run and session, so a loss can make the capture forget their lists) */
  interface Item { json: string; bytes: number; content?: { runId: string; sessionId?: string } }
  /** the head batch stays here until it is resolved (delivered, refused or dropped) */
  const queue: Item[] = [];
  /** how many items at the head belong to the POST in flight (never dropped by overflow) */
  let inFlight = 0;
  /** pending sizes for the head after a 413 split */
  const forced: number[] = [];
  const st = { sent: 0, dropped: 0, rejected: 0, batches: 0, retries: 0, splits: 0, authFailing: false, lastStatus: null as number | null };
  const cst = { sent: 0, dropped: 0, rejected: 0, batches: 0 };
  let contentItems = 0;
  let contentBytes = 0;
  let attempt = 0;
  let lastAuthLog = -Infinity;
  let closed = false;
  let stopped = false;
  let flushWanted = false;
  /** the head batch failed and its wait is over: send it again at once, without the flush timer */
  let retrying = false;
  /** the flush timer ran out: send the partial batch */
  let timerDue = false;
  let flushWaiters: Array<() => void> = [];
  let wake: (() => void) | null = null;
  let closeSignal!: () => void;
  const closedP = new Promise<void>((r) => { closeSignal = r; });
  const abort = new AbortController();

  const settleFlush = (): void => {
    flushWanted = false;
    const ws = flushWaiters; flushWaiters = [];
    for (const w of ws) w();
  };

  /** takes one item off the queue (never one in flight) and counts it as lost */
  const dropAt = (i: number): void => {
    const [it] = queue.splice(i, 1);
    st.dropped += 1;
    if (it?.content) { contentItems -= 1; contentBytes -= it.bytes; cst.dropped += 1; capture?.forget(it.content); }
  };
  /** K7: past a limit the oldest content item not in flight goes first; a telemetry event only when none is queued */
  const oldestContent = (): number => { for (let i = inFlight; i < queue.length; i++) if (queue[i]!.content) return i; return -1; };
  const overflow = (): void => {
    while (queue.length > maxQueue) {
      const c = oldestContent();
      if (c >= 0) dropAt(c); else if (queue.length > inFlight) dropAt(inFlight); else break;
    }
    while (contentBytes > maxContentBytes) { const c = oldestContent(); if (c < 0) break; dropAt(c); }
  };

  const observe: Observer = (e: StewardEvent) => {
    if (closed) return;
    try { capture?.onEvent(e); } catch { /* never into the run */ }
    try {
      const json = JSON.stringify(e);
      queue.push({ json, bytes: Buffer.byteLength(json) + 1 });
      overflow(); // the oldest not in flight (content first)
      if (queue.length - inFlight >= batchSize) wake?.();
    } catch {
      st.dropped += 1; // never into the run (the observer contract)
    }
  };

  const enqueueContent = (p: PreparedContent): void => {
    if (stopped) { st.dropped += 1; cst.dropped += 1; return; }
    queue.push({ json: p.json, bytes: p.bytes, content: { runId: p.runId, ...(p.sessionId !== undefined ? { sessionId: p.sessionId } : {}) } });
    contentItems += 1; contentBytes += p.bytes;
    overflow();
    if (queue.length - inFlight >= batchSize) wake?.();
  };

  const capture: ContentCapture | undefined = opts.content !== undefined
    ? contentCapture({ options: opts.content === true ? {} : opts.content, enqueue: enqueueContent, log, now })
    : undefined;

  const guard: BudgetGuard | undefined = opts.budget === true
    ? budgetGuard({ url: new URL('budget', parsed).href, key: opts.key, fetchImpl, now, log, signal: abort.signal })
    : undefined;

  const gate: ApprovalsGate | undefined = opts.approvals !== undefined
    ? approvalsGate({ url: new URL('approvals', parsed).href, key: opts.key, options: opts.approvals, fetchImpl, now, random, log, signal: abort.signal })
    : undefined;

  const cut = (): Item[] => {
    const limit = forced.length ? forced[0]! : batchSize;
    let n = 0; let bytes = 0;
    while (n < queue.length && n < limit && (n === 0 || bytes + queue[n]!.bytes <= batchBytes)) { bytes += queue[n]!.bytes; n++; }
    return queue.slice(0, n);
  };

  /** the head batch is finished with: take it off the queue */
  const resolveHead = (n: number): void => {
    for (let i = 0; i < n && i < queue.length; i++) if (queue[i]!.content) { contentItems -= 1; contentBytes -= queue[i]!.bytes; }
    queue.splice(0, n);
    if (forced.length) forced.shift();
    attempt = 0;
  };

  const backoffMs = (retryAfter: number | null): number => {
    if (retryAfter !== null) return retryAfter;
    const exp = BACKOFF_BASE_MS * 2 ** Math.min(Math.max(0, attempt - 1), 20); // 1 s, 2 s, 4 s … per failed attempt
    return Math.floor(random() * Math.min(BACKOFF_CAP_MS, exp)); // full jitter
  };

  async function sendOnce(batch: Item[]): Promise<Outcome> {
    inFlight = batch.length;
    const events = batch.filter((b) => !b.content);
    const content = batch.filter((b) => b.content);
    let status = 0; let retryAfter: number | null = null; let body: unknown = null;
    try {
      const exporterBlock = JSON.stringify({ dropped: st.dropped, rejected: st.rejected, sdkVersion: STEWARD_VERSION, instanceId });
      const res = await fetchImpl(opts.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${opts.key}` },
        body: capture
          ? `{"events":[${events.map((b) => b.json).join(',')}],"content":[${content.map((b) => b.json).join(',')}],"exporter":${exporterBlock}}`
          : `{"events":[${events.map((b) => b.json).join(',')}],"exporter":${exporterBlock}}`,
        signal: AbortSignal.any([AbortSignal.timeout(timeoutMs), abort.signal]),
      });
      status = res.status;
      retryAfter = retryAfterMs(res.headers.get('retry-after'), now());
      body = await res.json().catch(() => null);
    } catch {
      status = 0; // network error, timeout, or close() gave up
    }
    inFlight = 0;
    st.lastStatus = status;
    if (status >= 200 && status < 300) {
      resolveHead(batch.length);
      const b = (body !== null && typeof body === 'object' ? body : {}) as { rejected?: unknown; contentRejected?: unknown; content?: unknown };
      const rej = Array.isArray(b.rejected) ? Math.min(events.length, b.rejected.length) : 0;
      let crej = 0;
      if (Array.isArray(b.contentRejected)) {
        crej = Math.min(content.length, b.contentRejected.length);
        for (const r of b.contentRejected) { // a refused item was never stored: its session must not be skipped later
          const i = (r as { index?: unknown } | null)?.index;
          const it = typeof i === 'number' ? content[i] : undefined;
          if (it?.content) capture?.forget(it.content);
        }
      }
      if (events.length > 0) st.batches += 1; else cst.batches += 1;
      st.sent += events.length - rej; st.rejected += rej + crej; st.authFailing = false;
      cst.sent += content.length - crej; cst.rejected += crej;
      if (capture) capture.setState(b.content === 'on' ? 'on' : b.content === 'off' ? 'off' : 'unsupported'); // re-read on every 2xx
      if (guard) { try { guard.onAck(body); } catch { /* never breaks the send loop */ } }
      return { kind: 'ok' };
    }
    if (status === 0 || status === 408 || status === 429 || status >= 500) {
      st.retries += 1; attempt += 1;
      return { kind: 'retry', waitMs: retryAfter };
    }
    if (status === 401 || status === 403) {
      st.retries += 1; st.authFailing = true;
      if (now() - lastAuthLog >= LOG_EVERY_MS) {
        lastAuthLog = now();
        log(`steward console exporter: key refused (${status}); keeping ${queue.length} events, retrying every 60 s`);
      }
      return { kind: 'auth' };
    }
    if (status === 413 && batch.length > 1) {
      const half = Math.ceil(batch.length / 2);
      if (forced.length) forced.shift();
      forced.unshift(half, batch.length - half);
      st.splits += 1;
      return { kind: 'split' };
    }
    resolveHead(batch.length);
    st.rejected += batch.length;
    for (const it of content) { cst.rejected += 1; if (it.content) capture?.forget(it.content); }
    log(`steward console exporter: batch of ${batch.length} events refused (${status}); dropped`);
    return { kind: 'refused' };
  }

  /** wait for the flush timer, a full batch, flush() or close() */
  const idle = (): Promise<void> => new Promise<void>((r) => {
    const t = setTimeout(() => { wake = null; timerDue = true; r(); }, flushMs);
    t.unref?.();
    wake = () => { clearTimeout(t); wake = null; r(); };
  });

  const loop = (async (): Promise<void> => {
    while (!stopped) {
      const waiting = queue.length - inFlight;
      if (waiting === 0 || (waiting < batchSize && forced.length === 0 && !retrying && !timerDue && !closed && !flushWanted)) {
        if (waiting === 0) settleFlush();
        if (closed && waiting === 0) break;
        await idle();
        continue; // re-check: events may have arrived while waiting (an empty cut is never trusted after a wait)
      }
      timerDue = false;
      const batch = cut();
      const out = await sendOnce(batch);
      if (stopped) break;
      retrying = out.kind === 'retry' || out.kind === 'auth';
      if (out.kind === 'retry' || out.kind === 'auth') {
        settleFlush(); // flush() reports the failed attempt; the exporter keeps the events and retries
        if (closed) break; // close(): one last attempt only; what is left is dropped by close()
        await Promise.race([sleep(out.kind === 'auth' ? AUTH_RETRY_MS : backoffMs(out.waitMs)), closedP]);
      }
    }
    settleFlush();
  })();

  return {
    observe,
    interceptors: Object.freeze([...(guard ? [guard.interceptor] : []), ...(gate ? [gate.interceptor] : []), ...(capture ? [capture.interceptor] : [])]),
    get budget(): BudgetSnapshot { return guard ? guard.snapshot() : DISABLED_BUDGET; },
    flush(): Promise<void> {
      try { capture?.drain(); } catch { /* never throws */ }
      if (stopped || queue.length === 0) return Promise.resolve();
      return new Promise<void>((r) => { flushWaiters.push(r); flushWanted = true; wake?.(); });
    },
    async close(deadlineMs = 5_000): Promise<void> {
      if (!closed) { try { capture?.drain(); } catch { /* never throws */ } closed = true; closeSignal(); wake?.(); }
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([loop, new Promise<void>((r) => { timer = setTimeout(r, deadlineMs); timer.unref?.(); })]);
      clearTimeout(timer);
      if (!stopped) { stopped = true; abort.abort(); wake?.(); }
      capture?.close();
      if (queue.length) { st.dropped += queue.length; cst.dropped += contentItems; queue.length = 0; inFlight = 0; contentItems = 0; contentBytes = 0; }
      settleFlush();
    },
    stats: (): ConsoleExporterStats => {
      const c = capture?.stats();
      return {
        queued: queue.length - contentItems, ...st,
        contentState: capture ? capture.state() : 'disabled',
        contentHeld: c?.held ?? 0,
        contentQueued: contentItems,
        contentQueuedBytes: contentBytes,
        contentSent: cst.sent,
        contentDropped: cst.dropped + (c?.dropped ?? 0),
        contentRejected: cst.rejected,
        contentErrors: c?.errors ?? 0,
        contentSanitized: c?.sanitized ?? 0,
        contentSkipped: c?.skipped ?? 0,
        contentBatches: cst.batches,
        ...(guard ? guard.stats() : { budgetState: 'disabled' as const, budgetChecks: 0, budgetCheckErrors: 0, budgetDenied: 0 }),
        ...(gate ? gate.stats() : DISABLED_APPROVAL_STATS),
      };
    },
  };
}
