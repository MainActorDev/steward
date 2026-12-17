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
 *  deadline. The exporter never throws into a run and never keeps a process alive (every timer is unref'd). */

import { randomBytes } from 'node:crypto';
import type { StewardEvent } from '../telemetry/events.ts';
import type { Observer } from '../telemetry/hooks.ts';
import { STEWARD_VERSION } from '../version.ts';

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
  // test seams
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  random?: () => number;
  /** default: console.warn; the key never appears in a line */
  log?: (line: string) => void;
}

export interface ConsoleExporterStats {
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
}

export interface ConsoleExporter {
  observe: Observer;
  /** sends what is queued now; resolves when it is delivered, or after an attempt fails (the exporter keeps retrying) */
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

  interface Item { json: string; bytes: number }
  /** the head batch stays here until it is resolved (delivered, refused or dropped) */
  const queue: Item[] = [];
  /** how many items at the head belong to the POST in flight (never dropped by overflow) */
  let inFlight = 0;
  /** pending sizes for the head after a 413 split */
  const forced: number[] = [];
  const st = { sent: 0, dropped: 0, rejected: 0, batches: 0, retries: 0, splits: 0, authFailing: false, lastStatus: null as number | null };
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

  const observe: Observer = (e: StewardEvent) => {
    if (closed) return;
    try {
      const json = JSON.stringify(e);
      queue.push({ json, bytes: Buffer.byteLength(json) + 1 });
      if (queue.length > maxQueue) { queue.splice(inFlight, 1); st.dropped += 1; } // the oldest not in flight
      if (queue.length - inFlight >= batchSize) wake?.();
    } catch {
      st.dropped += 1; // never into the run (the observer contract)
    }
  };

  const cut = (): Item[] => {
    const limit = forced.length ? forced[0]! : batchSize;
    let n = 0; let bytes = 0;
    while (n < queue.length && n < limit && (n === 0 || bytes + queue[n]!.bytes <= batchBytes)) { bytes += queue[n]!.bytes; n++; }
    return queue.slice(0, n);
  };

  /** the head batch is finished with: take it off the queue */
  const resolveHead = (n: number): void => {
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
    let status = 0; let retryAfter: number | null = null; let body: unknown = null;
    try {
      const res = await fetchImpl(opts.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${opts.key}` },
        body: `{"events":[${batch.map((b) => b.json).join(',')}],"exporter":${JSON.stringify({ dropped: st.dropped, rejected: st.rejected, sdkVersion: STEWARD_VERSION, instanceId })}}`,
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
      const rej = Array.isArray((body as { rejected?: unknown } | null)?.rejected) ? Math.min(batch.length, (body as { rejected: unknown[] }).rejected.length) : 0;
      st.batches += 1; st.sent += batch.length - rej; st.rejected += rej; st.authFailing = false;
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
    flush(): Promise<void> {
      if (stopped || queue.length === 0) return Promise.resolve();
      return new Promise<void>((r) => { flushWaiters.push(r); flushWanted = true; wake?.(); });
    },
    async close(deadlineMs = 5_000): Promise<void> {
      if (!closed) { closed = true; closeSignal(); wake?.(); }
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([loop, new Promise<void>((r) => { timer = setTimeout(r, deadlineMs); timer.unref?.(); })]);
      clearTimeout(timer);
      if (!stopped) { stopped = true; abort.abort(); wake?.(); }
      if (queue.length) { st.dropped += queue.length; queue.length = 0; inFlight = 0; }
      settleFlush();
    },
    stats: (): ConsoleExporterStats => ({ queued: queue.length, ...st }),
  };
}
