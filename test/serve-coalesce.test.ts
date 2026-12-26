/** steward serve S2 chunk B (plan §7): deltas are persisted coalesced, at most 4 KiB or 250 ms per row; every other
 *  event flushes the pending row first, so stored order equals live order. The row's `seq` is the LAST merged delta's
 *  sequence (`from` the first), and the coalescer reports each closed row so the live stream can mark it with an SSE
 *  `id:` (re-join resumes only at row boundaries). */

import { describe, expect, it } from 'vitest';
import { DeltaCoalescer, COALESCE_MAX_BYTES, COALESCE_MAX_MS } from '../src/serve/coalesce.ts';
import type { RunEvent } from '../src/serve/store.ts';

function harness(o: { maxBytes?: number; maxMs?: number } = {}) {
  const rows: RunEvent[] = [];
  const closed: number[] = [];
  let timer: { fn: () => void; ms: number } | null = null;
  const c = new DeltaCoalescer({
    ...o,
    write: async (batch) => { rows.push(...batch); },
    onRowClosed: (seq) => { closed.push(seq); },
    setTimer: (fn, ms) => { timer = { fn, ms }; return 1; },
    clearTimer: () => { timer = null; },
  });
  return { c, rows, closed, fire: () => { const t = timer; timer = null; t?.fn(); }, timer: () => timer };
}
const delta = (seq: number, text: string): RunEvent => ({ seq, type: 'text.delta', data: { delta: text }, at: 1_000 + seq });

describe('DeltaCoalescer', () => {
  it('defaults are 4 KiB and 250 ms', () => {
    expect([COALESCE_MAX_BYTES, COALESCE_MAX_MS]).toEqual([4_096, 250]);
  });

  it('merges consecutive deltas into one row with seq = last, from = first', async () => {
    const h = harness();
    h.c.push(delta(1, 'Hel'));
    h.c.push(delta(2, 'lo'));
    h.c.push(delta(3, '!'));
    expect(h.rows).toEqual([]);
    expect(h.timer()?.ms).toBe(250);
    h.fire();
    await h.c.drain();
    expect(h.rows).toEqual([{ seq: 3, type: 'text.delta', data: { delta: 'Hello!', from: 1 }, at: 1_003 }]);
    expect(h.closed).toEqual([3]);
  });

  it('size test: 20,000 one-byte deltas become rows of at most 4 KiB, text intact, in order', async () => {
    const h = harness();
    let text = '';
    for (let i = 1; i <= 20_000; i++) { const ch = String.fromCharCode(97 + (i % 26)); text += ch; h.c.push(delta(i, ch)); }
    await h.c.end();
    expect(h.rows.length).toBe(Math.ceil(20_000 / 4_096));
    for (const r of h.rows) expect(Buffer.byteLength((r.data as { delta: string }).delta)).toBeLessThanOrEqual(4_096);
    expect(h.rows.map((r) => (r.data as { delta: string }).delta).join('')).toBe(text);
    expect(h.rows.map((r) => r.seq)).toEqual(h.closed);
    expect(h.rows[h.rows.length - 1]?.seq).toBe(20_000);
  });

  it('bytes, not characters: multibyte text is cut by UTF-8 size; one delta over the cap is a row of its own', async () => {
    const h = harness({ maxBytes: 10 });
    h.c.push(delta(1, '€€€')); // 9 bytes
    h.c.push(delta(2, '€'));   // would make 12
    h.c.push(delta(3, 'x'.repeat(25)));
    await h.c.end();
    expect(h.rows.map((r) => [r.seq, (r.data as { delta: string }).delta])).toEqual([[1, '€€€'], [2, '€'], [3, 'x'.repeat(25)]]);
  });

  it('another event flushes the pending row first, then is written itself (stored order = live order)', async () => {
    const h = harness();
    h.c.push(delta(1, 'a'));
    h.c.push(delta(2, 'b'));
    h.c.push({ seq: 3, type: 'tool.start', data: { name: 'lookup' }, at: 2_000 });
    h.c.push(delta(4, 'c'));
    await h.c.end();
    expect(h.rows.map((r) => [r.seq, r.type])).toEqual([[2, 'text.delta'], [3, 'tool.start'], [4, 'text.delta']]);
    expect(h.closed).toEqual([2, 3, 4]);
    expect(h.timer()).toBeNull();
  });

  it('writes happen one batch at a time, in order, even when a write is slow; a failed write is reported, later ones go on', async () => {
    const rows: number[] = [];
    const errors: unknown[] = [];
    let n = 0;
    const c = new DeltaCoalescer({
      write: async (batch) => {
        n += 1;
        if (n === 1) await new Promise((r) => setTimeout(r, 30));
        if (n === 2) throw new Error('db down');
        rows.push(...batch.map((b) => b.seq));
      },
      onError: (e) => { errors.push(e); },
    });
    c.push({ seq: 1, type: 'run.start', data: {}, at: 0 });
    c.push({ seq: 2, type: 'model.start', data: {}, at: 0 });
    c.push({ seq: 3, type: 'model.end', data: {}, at: 0 });
    await c.end();
    expect(rows).toEqual([1, 3]);
    expect(errors).toHaveLength(1);
  });
});
