/** Console budget guard (Console stage 5.1, plan 20261221T152000Z-butler-console-v1-phase-5, §6.2, D2, D5, D15).
 *
 *  The project's monthly budget state comes from the Console: every 2xx ack of the exporter's POST carries a `budget`
 *  block (Console 0.3+), and `GET /v1/budget` (same key) answers the same block. The guard is a deciding interceptor
 *  (`steward.budget`) on `beforeModelCall`: only `hard` denies, with `code: 'BUDGET_EXCEEDED'`.
 *
 *  Fail open (C11): errors, timeouts and non-2xx answers (incl. 401/403, R18) leave the last known state unchanged; a
 *  state whose `periodEnd` has passed reads as `unknown` (allow) until the Console answers, so a new month is never
 *  blocked by an offline Console. At the first model call of a run the guard checks (`GET`, 1 s timeout) when the state
 *  is `unknown` (incl. a fresh process, R7), older than 60 s, or `hard`; at most one GET is in flight, and while `hard`
 *  at most one per 10 s. A Console without budgets (0.2: no `budget` in the ack, `GET` → 404) gives `unsupported`, which
 *  allows. Once a budget answer was seen, an ack without `budget` (the Console's budget query failed, D15) keeps the
 *  last state. The deny reason names the limit and period, never the key. One log line per state change. A deny also
 *  carries `budget` (SDK 0.16.0): state, spend, limits and period end of the last known block, the numbers the deny was
 *  decided on, for the Console's denied-span box. */

import type { HookCtx, Interceptor, Decision, ModelCallValue } from '../telemetry/hooks.ts';
import type { BudgetDenyNote } from '../telemetry/events.ts';

export type BudgetState = 'disabled' | 'unknown' | 'none' | 'ok' | 'soft' | 'hard' | 'unsupported';

/** the Console's `budget` block (§6.3); USD as numbers, limits `null` when unset, period bounds as ISO strings */
export interface BudgetBlock {
  state: 'none' | 'ok' | 'soft' | 'hard';
  spentUsd: number;
  softUsd: number | null;
  hardUsd: number | null;
  periodStart: string;
  periodEnd: string;
  /** Console 0.7.0+ (phase 9, OQ6 c): spend of all the project's apps, OpenTelemetry apps included; the soft alert
   *  counts it, while `spentUsd` is the spend the hard limit counts (Steward apps, which the guard can stop). Absent
   *  from older Consoles; an unreadable value is left out and the block stays usable. */
  allSpentUsd?: number;
}

/** what `exp.budget` shows (D2) */
export interface BudgetSnapshot {
  state: BudgetState;
  spentUsd: number | null;
  softUsd: number | null;
  hardUsd: number | null;
  periodEnd: string | null;
  /** epoch ms of the last answer that set the state; null = never */
  checkedAt: number | null;
}

export interface BudgetStats {
  budgetState: BudgetState;
  /** `GET /v1/budget` requests made */
  budgetChecks: number;
  /** checks that failed (network, timeout, non-2xx other than 404, unreadable body); the state stayed as it was */
  budgetCheckErrors: number;
  /** model calls the guard denied */
  budgetDenied: number;
}

export interface BudgetGuard {
  readonly interceptor: Interceptor;
  /** every 2xx answer of the ingest POST, with its parsed body (null when unreadable) */
  onAck(body: unknown): void;
  snapshot(): BudgetSnapshot;
  stats(): BudgetStats;
}

export const BUDGET_GUARD_NAME = 'steward.budget';
export const BUDGET_CHECK_TIMEOUT_MS = 1_000;
export const BUDGET_STALE_MS = 60_000;
export const BUDGET_HARD_SPACING_MS = 10_000;
const SEEN_RUNS_MAX = 1_024;

const BLOCK_STATES = new Set(['none', 'ok', 'soft', 'hard']);
const usd = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** a well-formed `budget` block, or null (an unreadable block counts as absent) */
export function parseBudgetBlock(v: unknown): BudgetBlock | null {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return null;
  const b = v as Record<string, unknown>;
  if (typeof b['state'] !== 'string' || !BLOCK_STATES.has(b['state'])) return null;
  if (!usd(b['spentUsd'])) return null;
  if (b['softUsd'] !== null && !usd(b['softUsd'])) return null;
  if (b['hardUsd'] !== null && !usd(b['hardUsd'])) return null;
  if (typeof b['periodStart'] !== 'string' || typeof b['periodEnd'] !== 'string' || Number.isNaN(Date.parse(b['periodEnd']))) return null;
  return {
    state: b['state'] as BudgetBlock['state'], spentUsd: b['spentUsd'], softUsd: b['softUsd'] as number | null,
    hardUsd: b['hardUsd'] as number | null, periodStart: b['periodStart'], periodEnd: b['periodEnd'],
    ...(usd(b['allSpentUsd']) && b['allSpentUsd'] >= 0 ? { allSpentUsd: b['allSpentUsd'] } : {}),
  };
}

export interface BudgetGuardOptions {
  /** `GET` URL, e.g. https://console.example.com/v1/budget */
  url: string;
  key: string;
  fetchImpl: typeof fetch;
  now: () => number;
  log: (line: string) => void;
  /** aborted by the exporter's `close()` */
  signal: AbortSignal;
}

export function budgetGuard(o: BudgetGuardOptions): BudgetGuard {
  let state: Exclude<BudgetState, 'disabled'> = 'unknown';
  let block: BudgetBlock | null = null;
  let periodEndMs: number | null = null;
  let checkedAt: number | null = null;
  /** a budget block was seen once: an ack without one no longer means `unsupported` (D15) */
  let seenBlock = false;
  let lastGetAt = -Infinity;
  let inflight: Promise<void> | null = null;
  let logged: BudgetState = 'unknown';
  const seenRuns = new Set<string>();
  const st = { budgetChecks: 0, budgetCheckErrors: 0, budgetDenied: 0 };

  /** the state as it reads now: a period that has ended is `unknown` (allow) until the Console answers */
  const effective = (): Exclude<BudgetState, 'disabled'> =>
    periodEndMs !== null && o.now() >= periodEndMs ? 'unknown' : state;

  const noteChange = (): void => {
    const s = effective();
    if (s === logged) return;
    o.log(`steward console budget: state ${logged} → ${s}`);
    logged = s;
  };

  const applyBlock = (b: BudgetBlock): void => {
    block = b; state = b.state; periodEndMs = Date.parse(b.periodEnd); checkedAt = o.now(); seenBlock = true;
    noteChange();
  };
  const applyUnsupported = (): void => {
    block = null; state = 'unsupported'; periodEndMs = null; checkedAt = o.now();
    noteChange();
  };

  const check = async (): Promise<void> => {
    lastGetAt = o.now();
    st.budgetChecks += 1;
    try {
      const res = await o.fetchImpl(o.url, {
        method: 'GET',
        headers: { authorization: `Bearer ${o.key}` },
        signal: AbortSignal.any([AbortSignal.timeout(BUDGET_CHECK_TIMEOUT_MS), o.signal]),
      });
      if (res.status === 404) { await res.body?.cancel().catch(() => undefined); applyUnsupported(); return; } // Console 0.2
      if (res.status < 200 || res.status >= 300) { await res.body?.cancel().catch(() => undefined); st.budgetCheckErrors += 1; return; }
      const body = await res.json() as unknown;
      // §6.3: `GET /v1/budget` answers `{ budget: { … } }`, the same envelope as the ack's field; anything else is an error
      const raw = body !== null && typeof body === 'object' && !Array.isArray(body) ? (body as { budget?: unknown }).budget : undefined;
      const b = parseBudgetBlock(raw);
      if (b) applyBlock(b); else st.budgetCheckErrors += 1;
    } catch {
      st.budgetCheckErrors += 1; // network error or timeout: the last known state stands (C11)
    }
  };

  const needsCheck = (): boolean => {
    const s = effective();
    if (s === 'hard') return o.now() - lastGetAt >= BUDGET_HARD_SPACING_MS;
    if (s === 'unknown') return true;
    return checkedAt === null || o.now() - checkedAt > BUDGET_STALE_MS;
  };

  const reason = (): string => {
    const b = block;
    if (!b || b.hardUsd === null) return 'the project\'s monthly hard budget is reached';
    return `the project's monthly hard budget is reached: spent ${b.spentUsd} USD of the ${b.hardUsd} USD hard limit for the period ${b.periodStart} – ${b.periodEnd}`;
  };

  /** the block the deny is decided on (state `hard` is only ever set from a block); none when the state came otherwise */
  const note = (): { budget: BudgetDenyNote } | Record<string, never> => {
    const b = block;
    if (!b || b.state !== 'hard') return {};
    return { budget: { state: 'hard', spentUsd: b.spentUsd, softUsd: b.softUsd, hardUsd: b.hardUsd, periodEnd: b.periodEnd } };
  };

  const interceptor: Interceptor = {
    name: BUDGET_GUARD_NAME,
    async beforeModelCall(ctx: HookCtx): Promise<Decision<ModelCallValue>> {
      if (!seenRuns.has(ctx.runId)) {
        if (seenRuns.size >= SEEN_RUNS_MAX) seenRuns.clear();
        seenRuns.add(ctx.runId);
        if (needsCheck()) {
          inflight ??= check().finally(() => { inflight = null; });
          await inflight;
        }
      }
      noteChange();
      if (effective() !== 'hard') return { action: 'allow' };
      st.budgetDenied += 1;
      return { action: 'deny', reason: reason(), code: 'BUDGET_EXCEEDED', ...note() };
    },
  };

  return {
    interceptor,
    onAck(body: unknown): void {
      const raw = body !== null && typeof body === 'object' ? (body as { budget?: unknown }).budget : undefined;
      const b = parseBudgetBlock(raw);
      if (b) applyBlock(b);
      else if (!seenBlock) applyUnsupported();
    },
    snapshot: (): BudgetSnapshot => {
      const b = block;
      return {
        state: effective(), spentUsd: b?.spentUsd ?? null, softUsd: b?.softUsd ?? null, hardUsd: b?.hardUsd ?? null,
        periodEnd: b?.periodEnd ?? null, checkedAt,
      };
    },
    stats: (): BudgetStats => ({ budgetState: effective(), ...st }),
  };
}

export const DISABLED_BUDGET: BudgetSnapshot = Object.freeze({ state: 'disabled', spentUsd: null, softUsd: null, hardUsd: null, periodEnd: null, checkedAt: null });
