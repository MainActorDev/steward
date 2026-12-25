/** The in-process live publisher (phase-3 plan P8, P10, D9). One per app (`buildApp`). The ingest route calls
 *  `publish(projectId, runIds)` after its batch transaction commits; the publisher offers it to every open stream whose
 *  actor may read that project. Each stream coalesces to at most one `runs` message per `coalesceMs` (1 s), merging run
 *  ids per project; above `maxIds` ids for one project that project's entry becomes `null` ("refetch everything").
 *  The first message after a quiet period goes out at once. Nothing here touches the database. */

import { randomBytes } from 'node:crypto';

/** what a stream needs from the publisher; the route builds it around the hijacked response */
export interface LiveStream {
  /** the stream may receive this project's events (`canRead`) */
  readable(projectId: string): boolean;
  /** writes one SSE event; never throws */
  send(event: string, data: unknown): void;
  /** sends `bye` and ends the stream; idempotent */
  end(reason: 'shutdown' | 'signed-out' | 'project-deleted'): void;
}

export interface LivePublisherOptions {
  maxStreams?: number;
  coalesceMs?: number;
  maxIdsPerProject?: number;
  now?: () => number;
}

interface Slot {
  stream: LiveStream; pending: Map<string, Set<string> | null>; lastSentAt: number; timer: ReturnType<typeof setTimeout> | null;
  /** stage 6.2 (D12): projects whose approvals changed since the last `approvals` message, and that message's clock */
  approvals: Set<string>; approvalsSentAt: number; approvalsTimer: ReturnType<typeof setTimeout> | null;
}

export const LIVE_MAX_STREAMS = 200;
export const LIVE_HEARTBEAT_MS = 25_000;

export class LivePublisher {
  readonly bootId: string = randomBytes(4).toString('hex');
  readonly maxStreams: number;
  private readonly coalesceMs: number;
  private readonly maxIds: number;
  private readonly now: () => number;
  private readonly slots = new Map<LiveStream, Slot>();

  constructor(o: LivePublisherOptions = {}) {
    this.maxStreams = o.maxStreams ?? LIVE_MAX_STREAMS;
    this.coalesceMs = o.coalesceMs ?? 1_000;
    this.maxIds = o.maxIdsPerProject ?? 100;
    this.now = o.now ?? Date.now;
  }

  get open(): number { return this.slots.size; }
  full(): boolean { return this.slots.size >= this.maxStreams; }

  /** false when the cap is reached (the route checks `full()` before the hijack; this is the backstop) */
  add(stream: LiveStream): boolean {
    if (this.full()) return false;
    this.slots.set(stream, { stream, pending: new Map(), lastSentAt: 0, timer: null, approvals: new Set(), approvalsSentAt: 0, approvalsTimer: null });
    return true;
  }

  remove(stream: LiveStream): void {
    const s = this.slots.get(stream);
    if (!s) return;
    if (s.timer) clearTimeout(s.timer);
    if (s.approvalsTimer) clearTimeout(s.approvalsTimer);
    this.slots.delete(stream);
  }

  /** stage 6.2 (D12, V11): a project's approvals changed (create, decision, cancel, expiry written, too-late report).
   *  Streams that may read the project get `approvals { projects: { <id>: true } }` — project ids only, never a tool,
   *  args or decision — coalesced to at most one message per `coalesceMs`; the inbox refetches on it. */
  publishApprovals(projectId: string): void {
    for (const s of this.slots.values()) {
      if (!s.stream.readable(projectId)) continue;
      s.approvals.add(projectId);
      if (s.approvalsTimer) continue;
      const wait = s.approvalsSentAt + this.coalesceMs - this.now();
      if (wait <= 0) this.flushApprovals(s);
      else { s.approvalsTimer = setTimeout(() => { s.approvalsTimer = null; this.flushApprovals(s); }, wait); s.approvalsTimer.unref?.(); }
    }
  }

  private flushApprovals(s: Slot): void {
    if (s.approvals.size === 0 || !this.slots.has(s.stream)) return;
    const projects: Record<string, true> = {};
    for (const p of s.approvals) projects[p] = true;
    s.approvals.clear();
    s.approvalsSentAt = this.now();
    s.stream.send('approvals', { projects });
  }

  /** after commit: the distinct run ids a stored batch touched in `projectId` */
  publish(projectId: string, runIds: readonly string[]): void {
    if (runIds.length === 0) return;
    for (const s of this.slots.values()) {
      if (!s.stream.readable(projectId)) continue;
      this.merge(s, projectId, runIds);
      if (s.timer) continue;
      const wait = s.lastSentAt + this.coalesceMs - this.now();
      if (wait <= 0) this.flush(s);
      else { s.timer = setTimeout(() => { s.timer = null; this.flush(s); }, wait); s.timer.unref?.(); }
    }
  }

  /** ends every stream with `bye` (the `preClose` hook, P10) */
  endAll(reason: 'shutdown' | 'signed-out'): void {
    for (const s of [...this.slots.values()]) { this.remove(s.stream); s.stream.end(reason); }
  }

  private merge(s: Slot, projectId: string, runIds: readonly string[]): void {
    if (!s.pending.has(projectId)) s.pending.set(projectId, new Set());
    const set = s.pending.get(projectId)!;
    if (set === null) return;
    for (const id of runIds) set.add(id);
    if (set.size > this.maxIds) s.pending.set(projectId, null);
  }

  private flush(s: Slot): void {
    if (s.pending.size === 0 || !this.slots.has(s.stream)) return;
    const projects: Record<string, string[] | null> = {};
    for (const [p, ids] of s.pending) projects[p] = ids === null ? null : [...ids];
    s.pending.clear();
    s.lastSentAt = this.now();
    s.stream.send('runs', { projects });
  }
}
