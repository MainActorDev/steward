/** steward serve — per-caller and per-process limits (plan D15, §8; LiteLLM's per-key `rpm_limit` /
 *  `max_parallel_requests`, the Console's per-key token bucket and long-poll caps).
 *
 *  All checks are in-memory and synchronous, so the routes run them before any store or database work. A refusal is
 *  `RATE_LIMITED` (the run rate) or `SERVE_BUSY` (a concurrency, waiter or stream cap), always with `retryAfterS`.
 *  Each `acquire*` returns a `release` that frees the slot exactly once. Idle callers leave no state behind.
 *
 *  Steward serve S4 (plan D16, §6.5; owner rulings):
 *  - `checkBudget` refuses a new run `BUDGET_EXCEEDED` while the caller's serve key is at its hard monthly limit (until
 *    `refusedUntil`) or the project is (until `periodEnd`; both → the later). The project state is the newer of the
 *    authorize answer's `budget` (`budgetAt`) and the exporter's budget guard (`projectBudget`, `checkedAt`). A hard
 *    state whose period has ended no longer refuses (fail open until the next answer, as the SDK's budget guard).
 *  - A serve key's Console `limits` replace the per-caller `runsPerMinute` and `concurrentPerCaller` for that caller;
 *    when the serve config file sets the per-caller value itself, the stricter of the two applies. With a key's rate,
 *    the burst is capped at it, so a key limited to N runs a minute never starts more than N at once.
 *  - Inside running runs, `keyBudgetInterceptor` denies model calls (`BUDGET_EXCEEDED`) of a run whose serve key was
 *    last seen at its hard limit (each admission notes the key's block): the project guard's "last known state" rule,
 *    so a key that crosses its limit stops its other runs at their next model call once any request shows it.
 *  - While a serve key has live runs, its presented key is kept in memory (never logged; dropped with its last run),
 *    and the key guard re-authorizes it before a model call when its last refresh is older than the authorize cache's
 *    TTL: at most one Console call per key per TTL, shared by every concurrent run (one refresh in flight per key). A
 *    refreshed `hard` state stops the next model call; a failed refresh follows the authenticator's stale-if-error rules
 *    (the cached answer within the window; beyond it the last known state stands, as the SDK's budget guard). */

import type { Decision, HookCtx, Interceptor, ModelCallValue } from '../telemetry/hooks.ts';
import { AUTH_ACTIVE_TTL_MS, type Authenticator, type AuthResult, type KeyBudgetBlock, type Principal } from './auth.ts';

/** the key guard's memory: the last known budget block of this many serve keys (oldest forgotten) */
export const KEY_STATES_MAX = 10_000;
export const KEY_GUARD_NAME = 'steward.serve.keyBudget';

/** a serve key's limits from the Console (absent = serve's per-caller value) */
export interface CallerLimits { runsPerMinute?: number; concurrentRuns?: number }

/** the exporter budget guard's view of the project (`BudgetSnapshot`'s fields admission needs) */
export interface ProjectBudgetView { state: string; periodEnd: string | null; checkedAt: number | null }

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

export type LimitRefusal = { ok: false; code: 'RATE_LIMITED' | 'SERVE_BUSY' | 'BUDGET_EXCEEDED'; retryAfterS: number };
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
  /** the per-caller limits the serve config set itself (a key's limit can only tighten these) */
  private readonly explicit: Readonly<Partial<LimitOptions>>;
  /** the exporter's budget guard, when serve exports to a Console with the guard on (set by the CLI) */
  projectBudget: (() => ProjectBudgetView | null) | null = null;
  private readonly now: () => number;
  private readonly buckets = new Map<string, { tokens: number; at: number; rate: number; burst: number }>();
  /** the last known budget block per serve key id (admission notes it) */
  private readonly keyStates = new Map<string, { kb: KeyBudgetBlock; at: number }>();
  /** the presented key of each serve-key caller with live runs (`key:<id>` → key), for the in-run refresh */
  private readonly tokens = new Map<string, string>();
  /** the key guard's last refresh per caller, and the refresh in flight */
  private readonly refreshedAt = new Map<string, number>();
  /** serve-key callers whose key a refresh found inactive (revoked or unknown) while runs were live: their runs get no
   *  more model calls; the entry goes with the caller's last run (a new request with the key is refused at auth) */
  private readonly revoked = new Set<string>();
  private readonly refreshing = new Map<string, Promise<void>>();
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
    this.explicit = Object.freeze(Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<LimitOptions>);
    this.now = now;
    this.lastSweep = now();
  }

  /** a caller's own limit: the key's replaces serve's default; with a configured value the stricter applies */
  private perCaller(name: 'runsPerMinute' | 'concurrentPerCaller', key: number | undefined): number {
    if (key === undefined) return this.o[name];
    const set = this.explicit[name];
    return set === undefined ? key : Math.min(set, key);
  }

  /** D16: `BUDGET_EXCEEDED` while the key or the project is at its hard limit; null = admit */
  checkBudget(p: Pick<Principal, 'budget' | 'budgetAt' | 'keyBudget' | 'keyId'> | undefined): LimitRefusal | null {
    const t = this.now();
    let until = 0;
    const kb = p?.keyBudget;
    if (kb !== undefined && p?.keyId !== undefined) this.noteKey(p.keyId, kb, p.budgetAt ?? t);
    if (kb?.state === 'hard' && kb.refusedUntil !== undefined) {
      const u = Date.parse(kb.refusedUntil);
      if (u > t) until = Math.max(until, u);
    }
    // the project: the newer of the authorize answer's block and the exporter's guard
    const g = this.projectBudget?.() ?? null;
    const guardKnown = g !== null && g.checkedAt !== null && ['none', 'ok', 'soft', 'hard'].includes(g.state);
    const fromAuth = p?.budget !== undefined ? { state: p.budget.state, periodEnd: p.budget.periodEnd, at: p.budgetAt ?? 0 } : null;
    const fromGuard = guardKnown ? { state: g.state, periodEnd: g.periodEnd, at: g.checkedAt ?? 0 } : null;
    const project = fromAuth && fromGuard ? (fromGuard.at > fromAuth.at ? fromGuard : fromAuth) : fromAuth ?? fromGuard;
    if (project?.state === 'hard' && project.periodEnd !== null) {
      const u = Date.parse(project.periodEnd);
      if (u > t) until = Math.max(until, u);
    }
    return until > t ? { ok: false, code: 'BUDGET_EXCEEDED', retryAfterS: Math.max(1, Math.ceil((until - t) / 1_000)) } : null;
  }

  /** note a key's block as of `at` (when the authorize answer came); an older answer (a cached one) never replaces a
   *  newer state, so a refresh served from the cache cannot undo a hard state another request just showed */
  private noteKey(keyId: string, kb: KeyBudgetBlock, at: number): void {
    const known = this.keyStates.get(keyId);
    if (known !== undefined && known.at > at) return;
    this.keyStates.delete(keyId);
    this.keyStates.set(keyId, { kb, at });
    while (this.keyStates.size > KEY_STATES_MAX) {
      const oldest = this.keyStates.keys().next();
      if (oldest.done === true) break;
      this.keyStates.delete(oldest.value);
    }
  }

  /** keep a serve-key caller's presented key while it has live runs (call after `acquireRun` succeeded) */
  rememberToken(caller: string, token: string | null): void {
    if (token !== null && caller.startsWith('key:') && this.runs.get(caller) > 0) this.tokens.set(caller, token);
  }

  /** before a model call: refresh the caller's key when the key's last answer is older than the TTL and no refresh was
   *  tried within the TTL (an outage: one try per TTL); one refresh in flight per key, every concurrent call waits */
  private async refreshKey(caller: string, refresh: (token: string) => Promise<AuthResult>): Promise<void> {
    const running = this.refreshing.get(caller);
    if (running) { await running; return; }
    const token = this.tokens.get(caller);
    const last = this.refreshedAt.get(caller);
    const t = this.now();
    if (token === undefined) return;
    const answeredAt = this.keyStates.get(caller.slice(4))?.at;
    if (answeredAt !== undefined && t - answeredAt <= AUTH_ACTIVE_TTL_MS) return;
    if (last !== undefined && t - last <= AUTH_ACTIVE_TTL_MS) return;
    this.refreshedAt.set(caller, t);
    const p = refresh(token).then((r) => {
      if (r.ok) {
        if (r.principal.keyId !== undefined && r.principal.keyBudget !== undefined) this.noteKey(r.principal.keyId, r.principal.keyBudget, r.principal.budgetAt ?? 0);
      } else if (r.status === 401) {
        // the Console answered the key inactive (revoked or unknown): its runs stop, the key leaves memory
        this.revoked.add(caller);
        this.tokens.delete(caller);
      }
      // any other failure answers nothing new: the authenticator applied stale-if-error; the last known state stands
    }, () => {}).finally(() => { this.refreshing.delete(caller); });
    this.refreshing.set(caller, p);
    await p;
  }

  /** the in-run key guard: `callerOf(traceId)` names the run's caller (`key:<id>`, or null when serve has no such run);
   *  `refresh` re-authorizes a presented key (the Console authenticator, its cache and stale-if-error rules) */
  keyBudgetInterceptor(callerOf: (traceId: string) => string | null, refresh?: (token: string) => Promise<AuthResult>): Interceptor {
    return {
      name: KEY_GUARD_NAME,
      beforeModelCall: async (ctx: HookCtx): Promise<Decision<ModelCallValue>> => {
        const caller = callerOf(ctx.traceId);
        if (caller === null || !caller.startsWith('key:')) return { action: 'allow' };
        if (refresh) await this.refreshKey(caller, refresh);
        if (this.revoked.has(caller)) return { action: 'deny', code: 'KEY_REVOKED', reason: 'the serve key was revoked; its runs may use no more model calls' };
        const kb = this.keyStates.get(caller.slice(4))?.kb;
        if (kb?.state !== 'hard' || kb.refusedUntil === undefined || Date.parse(kb.refusedUntil) <= this.now()) return { action: 'allow' };
        return { action: 'deny', code: 'BUDGET_EXCEEDED', reason: `the serve key's monthly hard budget is reached; its runs may use no more model calls until ${kb.refusedUntil}` };
      },
    };
  }

  /** one run creation for `caller` (token bucket: `burst` at once, refilled at `runsPerMinute`) */
  takeRun(caller: string, key: CallerLimits = {}): { ok: true } | LimitRefusal {
    const t = this.now();
    this.sweep(t);
    const perMin = this.perCaller('runsPerMinute', key.runsPerMinute);
    const burst = key.runsPerMinute === undefined ? this.o.burst : Math.max(1, Math.min(this.o.burst, perMin));
    const rate = perMin / 60_000; // tokens per ms
    const b = this.buckets.get(caller) ?? { tokens: burst, at: t, rate, burst };
    b.tokens = Math.min(burst, b.tokens + (t - b.at) * rate);
    b.at = t;
    b.rate = rate;
    b.burst = burst;
    this.buckets.set(caller, b);
    if (b.tokens >= 1 - 1e-9) { b.tokens -= 1; return { ok: true }; }
    return { ok: false, code: 'RATE_LIMITED', retryAfterS: Math.max(1, Math.ceil((1 - b.tokens) / rate / 1_000)) };
  }

  acquireRun(caller: string, key: CallerLimits = {}): Slot {
    if (this.runs.get(caller) >= this.perCaller('concurrentPerCaller', key.concurrentRuns) || this.runsTotal >= this.o.concurrentRuns) return BUSY;
    this.runs.inc(caller);
    this.runsTotal += 1;
    return {
      ok: true,
      release: this.once(() => {
        this.runs.dec(caller);
        this.runsTotal -= 1;
        // the presented key is kept only while the caller has live runs
        if (this.runs.get(caller) === 0) { this.tokens.delete(caller); this.refreshedAt.delete(caller); this.revoked.delete(caller); }
      }),
    };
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

  counts(): { runs: number; callersWithRuns: number; waiters: number; streams: number; buckets: number; keyStates: number; tokens: number; revoked: number } {
    return { runs: this.runsTotal, callersWithRuns: this.runs.size, waiters: this.waitersTotal, streams: this.streamsTotal, buckets: this.buckets.size, keyStates: this.keyStates.size, tokens: this.tokens.size, revoked: this.revoked.size };
  }

  private once(fn: () => void): () => void {
    let done = false;
    return () => { if (!done) { done = true; fn(); } };
  }

  /** forget buckets that refilled to full (at most once a minute) */
  private sweep(t: number): void {
    if (t - this.lastSweep < SWEEP_MS) return;
    this.lastSweep = t;
    for (const [k, b] of this.buckets) if (b.tokens + (t - b.at) * b.rate >= b.burst) this.buckets.delete(k);
  }
}

/** the key guard serve installs for an authenticator: none without serve keys; with Console serve keys, the guard that
 *  re-authorizes each key with live runs through that authenticator (its cache, single flight and stale-if-error) */
export function keyGuardFor(limits: ServeLimits, auth: Authenticator, callerOf: (traceId: string) => string | null): Interceptor | null {
  if (auth.mode !== 'console') return null;
  return limits.keyBudgetInterceptor(callerOf, (token) => auth.authenticate(`Bearer ${token}`));
}
