/** steward serve — per-caller and per-process limits (plan D15, §8; LiteLLM's per-key `rpm_limit` /
 *  `max_parallel_requests`, the Console's per-key token bucket and long-poll caps).
 *
 *  All checks are in-memory and synchronous, so the routes run them before any store or database work. A refusal is
 *  `RATE_LIMITED` (the run rate) or `SERVE_BUSY` (a concurrency, waiter or stream cap), always with `retryAfterS`.
 *  Each `acquire*` returns a `release` that frees the slot exactly once. Idle callers leave no state behind. */

export interface LimitOptions {
  runsPerMinute: number;
  burst: number;
  concurrentPerCaller: number;
  concurrentRuns: number;
  waitersPerCaller: number;
  waitersPerProcess: number;
  streamsPerRun: number;
  streamsPerCaller: number;
  streamsPerProcess: number;
}

export const LIMIT_DEFAULTS: Readonly<LimitOptions> = Object.freeze({
  runsPerMinute: 60, burst: 10, concurrentPerCaller: 4, concurrentRuns: 32,
  waitersPerCaller: 8, waitersPerProcess: 512, streamsPerRun: 4, streamsPerCaller: 16, streamsPerProcess: 256,
});

export type LimitRefusal = { ok: false; code: 'RATE_LIMITED' | 'SERVE_BUSY'; retryAfterS: number };
export type Slot = { ok: true; release: () => void } | LimitRefusal;

const BUSY: LimitRefusal = Object.freeze({ ok: false, code: 'SERVE_BUSY', retryAfterS: 1 }) as LimitRefusal;
const SWEEP_MS = 60_000;

/** a counter keyed by name that forgets keys at zero */
class Counts {
  private readonly m = new Map<string, number>();
  get(k: string): number { return this.m.get(k) ?? 0; }
  inc(k: string): void { this.m.set(k, this.get(k) + 1); }
  dec(k: string): void { const n = this.get(k) - 1; if (n <= 0) this.m.delete(k); else this.m.set(k, n); }
  get size(): number { return this.m.size; }
}

export class ServeLimits {
  readonly o: Readonly<LimitOptions>;
  private readonly now: () => number;
  private readonly buckets = new Map<string, { tokens: number; at: number }>();
  private lastSweep: number;
  private readonly runs = new Counts();
  private runsTotal = 0;
  private readonly waiters = new Counts();
  private waitersTotal = 0;
  private readonly streamsByCaller = new Counts();
  private readonly streamsByRun = new Counts();
  private streamsTotal = 0;

  constructor(o: Partial<LimitOptions> = {}, now: () => number = Date.now) {
    this.o = Object.freeze({ ...LIMIT_DEFAULTS, ...o });
    this.now = now;
    this.lastSweep = now();
  }

  /** one run creation for `caller` (token bucket: `burst` at once, refilled at `runsPerMinute`) */
  takeRun(caller: string): { ok: true } | LimitRefusal {
    const t = this.now();
    this.sweep(t);
    const rate = this.o.runsPerMinute / 60_000; // tokens per ms
    const b = this.buckets.get(caller) ?? { tokens: this.o.burst, at: t };
    b.tokens = Math.min(this.o.burst, b.tokens + (t - b.at) * rate);
    b.at = t;
    this.buckets.set(caller, b);
    if (b.tokens >= 1 - 1e-9) { b.tokens -= 1; return { ok: true }; }
    return { ok: false, code: 'RATE_LIMITED', retryAfterS: Math.max(1, Math.ceil((1 - b.tokens) / rate / 1_000)) };
  }

  acquireRun(caller: string): Slot {
    if (this.runs.get(caller) >= this.o.concurrentPerCaller || this.runsTotal >= this.o.concurrentRuns) return BUSY;
    this.runs.inc(caller);
    this.runsTotal += 1;
    return { ok: true, release: this.once(() => { this.runs.dec(caller); this.runsTotal -= 1; }) };
  }

  acquireWaiter(caller: string): Slot {
    if (this.waiters.get(caller) >= this.o.waitersPerCaller || this.waitersTotal >= this.o.waitersPerProcess) return BUSY;
    this.waiters.inc(caller);
    this.waitersTotal += 1;
    return { ok: true, release: this.once(() => { this.waiters.dec(caller); this.waitersTotal -= 1; }) };
  }

  acquireStream(caller: string, runId: string): Slot {
    if (this.streamsByRun.get(runId) >= this.o.streamsPerRun || this.streamsByCaller.get(caller) >= this.o.streamsPerCaller
      || this.streamsTotal >= this.o.streamsPerProcess) return BUSY;
    this.streamsByRun.inc(runId);
    this.streamsByCaller.inc(caller);
    this.streamsTotal += 1;
    return { ok: true, release: this.once(() => { this.streamsByRun.dec(runId); this.streamsByCaller.dec(caller); this.streamsTotal -= 1; }) };
  }

  counts(): { runs: number; callersWithRuns: number; waiters: number; streams: number; buckets: number } {
    return { runs: this.runsTotal, callersWithRuns: this.runs.size, waiters: this.waitersTotal, streams: this.streamsTotal, buckets: this.buckets.size };
  }

  private once(fn: () => void): () => void {
    let done = false;
    return () => { if (!done) { done = true; fn(); } };
  }

  /** forget buckets that refilled to full (at most once a minute) */
  private sweep(t: number): void {
    if (t - this.lastSweep < SWEEP_MS) return;
    this.lastSweep = t;
    const rate = this.o.runsPerMinute / 60_000;
    for (const [k, b] of this.buckets) if (b.tokens + (t - b.at) * rate >= this.o.burst) this.buckets.delete(k);
  }
}
