/** steward serve — persisted delta coalescing (plan §7: "Deltas are persisted coalesced (≤ 4 KiB or 250 ms per row);
 *  live subscribers get every delta").
 *
 *  Consecutive `text.delta` events merge into one stored row of at most `maxBytes` UTF-8 bytes, closed after `maxMs` or
 *  when any other event arrives (which is written right after it, so stored order equals live order). A row's `seq` is
 *  its LAST delta's sequence and `data.from` its first. `onRowClosed(seq)` fires for every row written (merged or not),
 *  so the live stream can put an SSE `id:` on row boundaries only: a re-join after `Last-Event-ID: n` then never needs to
 *  split a stored row. Writes go out one batch at a time, in order; a failed write is reported and later writes go on. */

import type { RunEvent } from './store.ts';

export const COALESCE_MAX_BYTES = 4_096;
export const COALESCE_MAX_MS = 250;

export interface DeltaCoalescerOptions {
  write: (rows: RunEvent[]) => Promise<void>;
  onRowClosed?: (seq: number) => void;
  onError?: (e: unknown) => void;
  maxBytes?: number;
  maxMs?: number;
  /** test seams */
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
}

interface Pending { from: number; seq: number; at: number; parts: string[]; bytes: number }

export class DeltaCoalescer {
  private readonly o: DeltaCoalescerOptions;
  private readonly maxBytes: number;
  private readonly maxMs: number;
  private pending: Pending | null = null;
  private timer: unknown = null;
  private chain: Promise<void> = Promise.resolve();

  constructor(o: DeltaCoalescerOptions) {
    this.o = o;
    this.maxBytes = o.maxBytes ?? COALESCE_MAX_BYTES;
    this.maxMs = o.maxMs ?? COALESCE_MAX_MS;
  }

  push(e: RunEvent): void {
    const text = e.type === 'text.delta' ? (e.data as { delta?: unknown } | null)?.delta : undefined;
    if (typeof text !== 'string') {
      const rows = this.take();
      rows.push(e);
      this.emit(rows);
      return;
    }
    const bytes = Buffer.byteLength(text, 'utf8');
    if (this.pending !== null && this.pending.bytes + bytes > this.maxBytes) this.emit(this.take());
    if (this.pending === null) {
      this.pending = { from: e.seq, seq: e.seq, at: e.at, parts: [text], bytes };
      this.arm();
    } else {
      this.pending.parts.push(text);
      this.pending.bytes += bytes;
      this.pending.seq = e.seq;
      this.pending.at = e.at;
    }
    if (this.pending.bytes >= this.maxBytes) this.emit(this.take());
  }

  /** write the pending row now (the timer's job) */
  flush(): void {
    this.emit(this.take());
  }

  /** flush and wait for every write */
  async end(): Promise<void> {
    this.flush();
    await this.drain();
  }

  /** wait for the writes queued so far */
  drain(): Promise<void> {
    return this.chain;
  }

  private arm(): void {
    const set = this.o.setTimer ?? ((fn: () => void, ms: number) => { const t = setTimeout(fn, ms); t.unref(); return t; });
    this.timer = set(() => { this.timer = null; this.flush(); }, this.maxMs);
  }

  private take(): RunEvent[] {
    const p = this.pending;
    if (p === null) return [];
    this.pending = null;
    if (this.timer !== null) {
      const clear = this.o.clearTimer ?? ((t: unknown) => { clearTimeout(t as ReturnType<typeof setTimeout>); });
      clear(this.timer);
      this.timer = null;
    }
    const data = p.from === p.seq ? { delta: p.parts.join('') } : { delta: p.parts.join(''), from: p.from };
    return [{ seq: p.seq, type: 'text.delta', data, at: p.at }];
  }

  private emit(rows: RunEvent[]): void {
    if (rows.length === 0) return;
    for (const r of rows) this.o.onRowClosed?.(r.seq);
    this.chain = this.chain.then(() => this.o.write(rows)).catch((e: unknown) => { this.o.onError?.(e); });
  }
}
