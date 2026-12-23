/** The approvals waiter registry (phase-6 plan D3, D4, D11, D18). In-process, one Console instance by design: a parked
 *  long-poll holds no database client, only an entry here, and is answered when the decision (or a cancel) commits.
 *  - keyed by (project id from the key, approval id) (r4, W2): a poll from another project's key can never find, and so
 *    never supersede or wake, a parked waiter of this project;
 *  - caps checked before the route does any database work, in this order: one waiter per key (a new poll answers the
 *    old one `superseded` and takes its slot), then the per-project cap, then the instance cap; a refusal is
 *    `503 APPROVAL_WAITS_FULL` + `Retry-After: 2` with `scope: project | instance`;
 *  - the route registers BEFORE its first read (D18), so a decision committed between the read and the parking still
 *    resolves the waiter;
 *  - a waiter ends exactly once: `wake` (a decision, a cancel, an expiry), its timer, `superseded`, `shutdown` (the
 *    app's `preClose`, D4/V7) or `closed` (the client went away, D18: the route then skips its final re-read, so a dead
 *    client never writes `last_polled_at`). Ending frees its slot synchronously.
 *  `appGone` (D11) is the inbox's rule: no parked waiter for the row AND no poll for 30 s. */

import { HttpProblem } from '../http/problem.ts';

export type WaitEnd = 'wake' | 'timeout' | 'superseded' | 'shutdown' | 'closed';

export interface ApprovalWaitsConfig {
  /** `STEWARD_CONSOLE_APPROVAL_WAITS`: parked polls per instance (default 200) */
  max: number;
  /** `STEWARD_CONSOLE_APPROVAL_WAITS_PER_PROJECT`: parked polls per project (default 50, ≤ max) */
  perProject: number;
}

export const DEFAULT_APPROVAL_WAITS: ApprovalWaitsConfig = { max: 200, perProject: 50 };
/** D11: a pending row whose app is not parked and has not polled for this long reads "app gone" */
export const APP_GONE_AFTER_MS = 30_000;
export const WAITS_FULL_RETRY_AFTER_S = 2;

export class ApprovalWaitsFull extends HttpProblem {
  constructor(readonly scope: 'instance' | 'project') {
    super(503, 'APPROVAL_WAITS_FULL', `too many approval polls are waiting (${scope}); retry later`, { 'retry-after': String(WAITS_FULL_RETRY_AFTER_S) });
  }
  override get body() { return { ...super.body, scope: this.scope }; }
}

/** `503 SHUTTING_DOWN` for a poll the closing Console will not hold. `Connection: close` ends the client's keep-alive
 *  socket with the answer: an idle keep-alive socket left by a 503 sent just before the server's own close would
 *  otherwise hold `app.close()` until its keep-alive timeout (seen once in CI under load). */
export class ShuttingDown extends HttpProblem {
  constructor() {
    super(503, 'SHUTTING_DOWN', 'the Console is restarting; poll again', { 'retry-after': String(WAITS_FULL_RETRY_AFTER_S), connection: 'close' });
  }
}

export interface Waiter {
  readonly projectId: string;
  readonly approvalId: string;
  /** settles once with how the wait ended */
  readonly ended: Promise<WaitEnd>;
  /** (re)sets the timer: the wait ends `timeout` after `ms` (clamped to [0, 2³¹−1]) unless it ended before */
  arm(ms: number): void;
  /** ends the wait (default `closed`) and frees the slot; no-op once ended */
  end(how?: WaitEnd): void;
}

const keyOf = (projectId: string, approvalId: string): string => `${projectId}\u0000${approvalId}`;
const clampMs = (x: number): number => Math.max(0, Math.min(Math.floor(x), 2_147_483_647));

export class ApprovalWaiters {
  readonly max: number;
  readonly perProject: number;
  private readonly byKey = new Map<string, Waiter>();
  private readonly projects = new Map<string, number>();
  /** set when the Console starts closing: a request already past the key check then must not park */
  private closing = false;

  constructor(c: ApprovalWaitsConfig = DEFAULT_APPROVAL_WAITS) {
    if (c.perProject > c.max) throw new Error(`the per-project approval wait cap (${c.perProject}) must not exceed the instance cap (${c.max})`);
    this.max = c.max;
    this.perProject = c.perProject;
  }

  /** parks a poll for (project, approval) or throws `ApprovalWaitsFull`; synchronous, no I/O (D4) */
  park(projectId: string, approvalId: string): Waiter {
    if (this.closing) throw new ShuttingDown();
    const key = keyOf(projectId, approvalId);
    this.byKey.get(key)?.end('superseded'); // frees its slot synchronously
    if ((this.projects.get(projectId) ?? 0) >= this.perProject) throw new ApprovalWaitsFull('project');
    if (this.byKey.size >= this.max) throw new ApprovalWaitsFull('instance');

    let resolve!: (e: WaitEnd) => void;
    const ended = new Promise<WaitEnd>((r) => { resolve = r; });
    let timer: ReturnType<typeof setTimeout> | null = null;
    let done = false;
    const w: Waiter = {
      projectId, approvalId, ended,
      arm: (ms) => {
        if (done) return;
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => w.end('timeout'), clampMs(ms));
      },
      end: (how = 'closed') => {
        if (done) return;
        done = true;
        if (timer) clearTimeout(timer);
        if (this.byKey.get(key) === w) this.byKey.delete(key);
        const n = (this.projects.get(projectId) ?? 1) - 1;
        if (n <= 0) this.projects.delete(projectId); else this.projects.set(projectId, n);
        resolve(how);
      },
    };
    this.byKey.set(key, w);
    this.projects.set(projectId, (this.projects.get(projectId) ?? 0) + 1);
    return w;
  }

  /** a row changed (after its commit): the parked poll re-reads and answers */
  wake(projectId: string, approvalId: string): void {
    this.byKey.get(keyOf(projectId, approvalId))?.end('wake');
  }

  isParked(projectId: string, approvalId: string): boolean {
    return this.byKey.has(keyOf(projectId, approvalId));
  }

  /** `preClose`: every parked poll answers `503 SHUTTING_DOWN` */
  endAll(how: WaitEnd = 'shutdown'): void {
    if (how === 'shutdown') this.closing = true;
    for (const w of [...this.byKey.values()]) w.end(how);
  }

  /** §6.4 `/api/system` `longPolls` (chunk E serves it) */
  counts(): { open: number; cap: number; perProjectCap: number; byProject: { projectId: string; open: number }[] } {
    return {
      open: this.byKey.size, cap: this.max, perProjectCap: this.perProject,
      byProject: [...this.projects.entries()].map(([projectId, open]) => ({ projectId, open })).sort((a, b) => b.open - a.open || (a.projectId < b.projectId ? -1 : 1)),
    };
  }
}

/** D11: a pending row's app is gone when no poll for it is parked here AND its last poll is older than 30 s (a live
 *  app between two polls, up to a 4 s backoff or a `Retry-After: 2`, never reads as gone) */
export function appGone(parked: boolean, lastPolledAt: Date | null, createdAt: Date, nowMs: number): boolean {
  if (parked) return false;
  return nowMs - (lastPolledAt ?? createdAt).getTime() > APP_GONE_AFTER_MS;
}
