/** The redaction scheduler (phase-4 plan D6, K12, OD1, review H2 + N2). Project rules are regular expressions an admin
 *  wrote, and one catastrophic pattern can run for seconds; they therefore run on a small pool of worker threads that
 *  no project, and no group of misbehaving projects, can monopolise:
 *  - `workers` workers (default 2), each running ONE batch at a time; the queues live here, so terminating a worker loses
 *    only the batch it was running (the only one refused and blamed);
 *  - per-project FIFO queues, at most one running batch per project;
 *  - a free worker takes the oldest waiting batch of a CLEAN project first, then of a SUSPECT project (a
 *    `REDACTION_FAILED` in the current budget window, or more than half its budget used) — but suspects together hold at
 *    most `workers − 1` workers, so one worker always serves clean projects (with 1 worker, suspects wait until clean);
 *  - deadline `deadlineMs` from the moment a worker STARTS the batch; on timeout, `error` or `exit` the worker is
 *    terminated and replaced, that batch is refused `REDACTION_FAILED` naming the rule it was in (shared memory);
 *  - budget: `budgetMs` of worker time per project per rolling `windowMs` (60 s), checked before a batch starts (so a
 *    project overshoots by at most one deadline); over it → `REDACTION_BUDGET` without running;
 *  - queue cap: a batch waiting longer than `queueMs` is refused `REDACTION_BUSY`, blamed on the waiting project when it
 *    was not eligible (its own batch running, or held back as a suspect), else on the suspect projects holding workers
 *    at that moment, else on nobody (a pool-wide count). A clean project is never blamed for another's slowness.
 *  Content is never returned unredacted: every refusal returns no text. */

import { Worker } from 'node:worker_threads';
import type { WireRule } from './redact.ts';

export type RefusalCode = 'REDACTION_FAILED' | 'REDACTION_BUSY' | 'REDACTION_BUDGET';
export type RedactResult =
  | { ok: true; strings: string[]; redactions: number[]; workerMs: number }
  | { ok: false; code: RefusalCode; rule: string | null; blame?: (string | null)[] };

export interface SchedulerEvent {
  type: 'start' | 'done' | 'failed' | 'busy' | 'budget';
  projectId: string; at: number; slot?: number; suspect?: boolean; ms?: number; rule?: string | null; blame?: (string | null)[];
  /** on `start`: how long the batch waited in its queue */
  waited?: number;
}

export interface SchedulerOptions {
  workers: number; deadlineMs: number; budgetMs: number; queueMs: number;
  /** the budget's rolling window (default 60 s; tests scale it down) */
  windowMs?: number;
  /** a batch's worker failed (timeout, error, exit): the project's `redaction_failed_at` / rule (K12) */
  onFailure?: (projectId: string, rule: string | null) => void;
  /** test seam: every scheduling event */
  onEvent?: (e: SchedulerEvent) => void;
  /** one log line per worker failure: project and rule, never text */
  log?: (msg: string, extra: Record<string, unknown>) => void;
  /** test seams: the worker file, and a string that makes the worker exit mid-batch */
  workerFile?: URL;
  crashOn?: string;
}

const WORKER_FILE = new URL('./redact-worker.ts', import.meta.url);

interface Job {
  id: number; projectId: string; rules: WireRule[]; strings: string[]; enqueuedAt: number; startedAt: number;
  capTimer: ReturnType<typeof setTimeout> | null; resolve: (r: RedactResult) => void;
}

interface Slot {
  index: number; worker: Worker | null; ready: boolean; job: Job | null; timer: ReturnType<typeof setTimeout> | null;
  progress: Int32Array; sab: SharedArrayBuffer;
  /** the project whose failed batch this slot's booting worker replaces (it still holds the slot); null otherwise */
  replacing: string | null;
}

let nextId = 1;

export class RedactionScheduler {
  readonly workers: number;
  readonly deadlineMs: number;
  readonly budgetMs: number;
  readonly queueMs: number;
  readonly windowMs: number;
  private readonly o: SchedulerOptions;
  private readonly slots: Slot[] = [];
  private readonly queues = new Map<string, Job[]>();
  private readonly running = new Set<string>();
  private readonly usage = new Map<string, { at: number; ms: number }[]>();
  private readonly failedAt = new Map<string, number>();
  private closed = false;
  private started = false;

  constructor(o: SchedulerOptions) {
    if (o.queueMs < o.deadlineMs + 250) throw new Error(`the redaction queue cap (${o.queueMs} ms) must be at least the deadline (${o.deadlineMs} ms) + 250 ms`);
    this.o = o;
    this.workers = o.workers;
    this.deadlineMs = o.deadlineMs;
    this.budgetMs = o.budgetMs;
    this.queueMs = o.queueMs;
    this.windowMs = o.windowMs ?? 60_000;
  }

  /** worker ms the project used in the current window */
  used(projectId: string, now = performance.now()): number {
    const u = this.usage.get(projectId);
    if (!u) return 0;
    while (u.length > 0 && u[0]!.at <= now - this.windowMs) u.shift();
    return u.reduce((s, x) => s + x.ms, 0);
  }

  /** a `REDACTION_FAILED` in the current window, or more than half the budget used */
  suspect(projectId: string, now = performance.now()): boolean {
    const f = this.failedAt.get(projectId);
    return (f !== undefined && f > now - this.windowMs) || this.used(projectId, now) > this.budgetMs / 2;
  }

  /** the projects whose batches are running now, with whether each is a suspect (tests, the System page) */
  holders(now = performance.now()): { projectId: string; suspect: boolean }[] {
    return this.slots.filter((s) => s.job !== null).map((s) => ({ projectId: s.job!.projectId, suspect: this.suspect(s.job!.projectId, now) }));
  }

  /** redact `strings` (built-ins, then `rules`) for one batch of `projectId` */
  submit(projectId: string, rules: WireRule[], strings: string[]): Promise<RedactResult> {
    if (this.closed) return Promise.resolve({ ok: false, code: 'REDACTION_BUSY', rule: null });
    this.boot();
    const now = performance.now();
    if (this.used(projectId, now) >= this.budgetMs) {
      this.emit({ type: 'budget', projectId, at: now });
      return Promise.resolve({ ok: false, code: 'REDACTION_BUDGET', rule: null });
    }
    return new Promise<RedactResult>((resolve) => {
      const job: Job = { id: nextId++, projectId, rules, strings, enqueuedAt: now, startedAt: 0, capTimer: null, resolve };
      job.capTimer = setTimeout(() => this.capReached(job), this.queueMs);
      const q = this.queues.get(projectId);
      if (q) q.push(job); else this.queues.set(projectId, [job]);
      this.pump();
    });
  }

  async close(): Promise<void> {
    this.closed = true;
    for (const q of this.queues.values()) for (const j of q) { if (j.capTimer) clearTimeout(j.capTimer); j.resolve({ ok: false, code: 'REDACTION_BUSY', rule: null }); }
    this.queues.clear();
    await Promise.all(this.slots.map(async (s) => {
      if (s.timer) clearTimeout(s.timer);
      if (s.job) { s.job.resolve({ ok: false, code: 'REDACTION_BUSY', rule: null }); s.job = null; }
      const w = s.worker;
      s.worker = null;
      if (w) await w.terminate().catch(() => undefined);
    }));
  }

  // ------------------------------------------------------------------------------------------------------ internals

  private emit(e: SchedulerEvent): void { this.o.onEvent?.(e); }

  private boot(): void {
    if (this.started) return;
    this.started = true;
    for (let i = 0; i < this.workers; i++) {
      const sab = new SharedArrayBuffer(4);
      const slot: Slot = { index: i, worker: null, ready: false, job: null, timer: null, sab, progress: new Int32Array(sab), replacing: null };
      this.slots.push(slot);
      this.spawn(slot);
    }
  }

  private spawn(slot: Slot): void {
    if (this.closed) return;
    const w = new Worker(this.o.workerFile ?? WORKER_FILE, { workerData: { progress: slot.sab, ...(this.o.crashOn !== undefined ? { crashOn: this.o.crashOn } : {}) } });
    slot.worker = w;
    slot.ready = false;
    w.on('message', (m: { type: string; id?: number; strings?: string[]; redactions?: number[] }) => {
      if (slot.worker !== w) return;
      if (m.type === 'ready') { slot.ready = true; slot.replacing = null; this.pump(); return; }
      const job = slot.job;
      if (!job || m.id !== job.id) return;
      if (m.type === 'done') this.finish(slot, job, { ok: true, strings: m.strings ?? [], redactions: m.redactions ?? [], workerMs: performance.now() - job.startedAt });
      else if (m.type === 'failed') this.fail(slot, 'error');
    });
    w.on('error', () => { if (slot.worker === w) this.lost(slot, 'error'); });
    w.on('exit', () => { if (slot.worker === w) this.lost(slot, 'exit'); });
    w.unref();
  }

  /** the slot's worker died (error, exit): its batch (if any) fails; an idle worker is just replaced */
  private lost(slot: Slot, why: 'error' | 'exit'): void {
    if (this.closed) return;
    if (slot.job) this.fail(slot, why);
    else { slot.worker = null; this.spawn(slot); }
  }

  private record(projectId: string, ms: number, now: number): void {
    const u = this.usage.get(projectId);
    if (u) u.push({ at: now, ms }); else this.usage.set(projectId, [{ at: now, ms }]);
  }

  private finish(slot: Slot, job: Job, r: RedactResult): void {
    if (slot.timer) { clearTimeout(slot.timer); slot.timer = null; }
    const now = performance.now();
    const ms = now - job.startedAt;
    this.record(job.projectId, ms, now);
    slot.job = null;
    this.running.delete(job.projectId);
    this.emit({ type: 'done', projectId: job.projectId, at: now, slot: slot.index, ms });
    job.resolve(r);
    this.pump();
  }

  /** timeout, error or exit while running `slot.job`: terminate + replace, refuse that batch only, blame its rule */
  private fail(slot: Slot, why: 'timeout' | 'error' | 'exit'): void {
    const job = slot.job;
    if (!job) return;
    if (slot.timer) { clearTimeout(slot.timer); slot.timer = null; }
    const idx = Atomics.load(slot.progress, 0);
    const rule = idx > 0 ? (job.rules[idx - 1]?.name ?? null) : null;
    const now = performance.now();
    const ms = now - job.startedAt;
    this.record(job.projectId, ms, now);
    this.failedAt.set(job.projectId, now);
    slot.job = null;
    this.running.delete(job.projectId);
    const w = slot.worker;
    slot.worker = null;
    slot.ready = false;
    if (w) void w.terminate().catch(() => undefined);
    this.o.log?.('redaction worker failed; the batch\'s content is refused', { projectId: job.projectId, rule, reason: why, ms: Math.round(ms) });
    this.o.onFailure?.(job.projectId, rule);
    this.emit({ type: 'failed', projectId: job.projectId, at: now, slot: slot.index, ms, rule });
    job.resolve({ ok: false, code: 'REDACTION_FAILED', rule });
    slot.replacing = job.projectId;
    this.spawn(slot);
    this.pump();
  }

  /** workers held by suspects, counting a worker still booting after a failure as held (it was a suspect's batch that
   *  killed it, and a clean project cannot use it yet either) */
  private suspectHolders(now: number): number {
    return this.slots.filter((s) => (s.job !== null && this.suspect(s.job.projectId, now)) || (s.job === null && !s.ready)).length;
  }

  /** the next batch for a free worker: clean projects first (oldest batch first), then suspects within their share */
  private pick(now: number): Job | null {
    let clean: Job | null = null;
    let bad: Job | null = null;
    for (const [p, q] of this.queues) {
      if (q.length === 0 || this.running.has(p)) continue;
      const head = q[0]!;
      if (this.suspect(p, now)) { if (!bad || head.enqueuedAt < bad.enqueuedAt) bad = head; } else if (!clean || head.enqueuedAt < clean.enqueuedAt) clean = head;
    }
    if (clean) return clean;
    if (bad && this.suspectHolders(now) < this.workers - 1) return bad;
    return null;
  }

  private dequeue(job: Job): void {
    const q = this.queues.get(job.projectId);
    if (!q) return;
    const i = q.indexOf(job);
    if (i >= 0) q.splice(i, 1);
    if (q.length === 0) this.queues.delete(job.projectId);
    if (job.capTimer) { clearTimeout(job.capTimer); job.capTimer = null; }
  }

  private pump(): void {
    if (this.closed) return;
    for (const slot of this.slots) {
      if (!slot.ready || slot.job !== null || slot.worker === null) continue;
      for (;;) {
        const now = performance.now();
        const job = this.pick(now);
        if (!job) return;
        this.dequeue(job);
        if (this.used(job.projectId, now) >= this.budgetMs) { // checked again before it starts
          this.emit({ type: 'budget', projectId: job.projectId, at: now });
          job.resolve({ ok: false, code: 'REDACTION_BUDGET', rule: null });
          continue;
        }
        this.start(slot, job, now);
        break;
      }
    }
  }

  private start(slot: Slot, job: Job, now: number): void {
    slot.job = job;
    this.running.add(job.projectId);
    job.startedAt = now;
    Atomics.store(slot.progress, 0, 0);
    this.emit({ type: 'start', projectId: job.projectId, at: now, slot: slot.index, suspect: this.suspect(job.projectId, now), waited: now - job.enqueuedAt });
    slot.timer = setTimeout(() => this.fail(slot, 'timeout'), this.deadlineMs);
    slot.worker!.postMessage({ type: 'redact', id: job.id, rules: job.rules, strings: job.strings });
  }

  /** the queue cap: refuse `REDACTION_BUSY` and name who caused it */
  private capReached(job: Job): void {
    job.capTimer = null;
    const q = this.queues.get(job.projectId);
    if (!q || !q.includes(job)) return;
    this.dequeue(job);
    const now = performance.now();
    const own = this.running.has(job.projectId) || (this.suspect(job.projectId, now) && this.suspectHolders(now) >= this.workers - 1);
    let blame: (string | null)[];
    if (own) blame = [job.projectId];
    else {
      // a running suspect batch, or a worker still booting to replace a suspect's failed batch, holds its slot
      const held = this.slots.map((s) => (s.job !== null ? s.job.projectId : !s.ready ? s.replacing : null));
      const holders = [...new Set(held.filter((p): p is string => p !== null && this.suspect(p, now)))];
      blame = holders.length > 0 ? holders : [null];
    }
    this.emit({ type: 'busy', projectId: job.projectId, at: now, blame });
    job.resolve({ ok: false, code: 'REDACTION_BUSY', rule: null, blame }); // null = nobody named (the pool-wide count)
  }
}
