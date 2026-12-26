/** steward serve S2 chunk C (plan D15, §8): per-caller and per-process limits. Every cap is checked before any store
 *  work (the routes call these first); refusals carry a `Retry-After`. */

import { describe, expect, it } from 'vitest';
import { ServeLimits, LIMIT_DEFAULTS } from '../src/serve/limits.ts';

function clock(t = 1_000_000) { return { now: () => t, advance: (ms: number) => { t += ms; } }; }

describe('ServeLimits', () => {
  it('defaults are the plan\'s caps (§8)', () => {
    expect(LIMIT_DEFAULTS).toEqual({
      runsPerMinute: 60, burst: 10, concurrentPerCaller: 4, concurrentRuns: 32,
      waitersPerCaller: 8, waitersPerProcess: 512, streamsPerRun: 4, streamsPerCaller: 16, streamsPerProcess: 256,
    });
  });

  describe('run rate (token bucket per caller)', () => {
    it('allows a burst, then refuses with RATE_LIMITED and the seconds until the next token; refills at runsPerMinute', () => {
      const c = clock();
      const l = new ServeLimits({ runsPerMinute: 60, burst: 3 }, c.now);
      expect([l.takeRun('a'), l.takeRun('a'), l.takeRun('a')].every((r) => r.ok)).toBe(true);
      expect(l.takeRun('a')).toEqual({ ok: false, code: 'RATE_LIMITED', retryAfterS: 1 });
      expect(l.takeRun('b').ok).toBe(true); // per caller
      c.advance(999);
      expect(l.takeRun('a').ok).toBe(false);
      c.advance(1);
      expect(l.takeRun('a').ok).toBe(true);
    });

    it('a slow rate reports the real wait', () => {
      const c = clock();
      const l = new ServeLimits({ runsPerMinute: 2, burst: 1 }, c.now);
      expect(l.takeRun('a').ok).toBe(true);
      expect(l.takeRun('a')).toEqual({ ok: false, code: 'RATE_LIMITED', retryAfterS: 30 });
    });
  });

  describe('concurrent runs', () => {
    it('per caller, then per process; a release frees the slot once (double release is harmless)', () => {
      const l = new ServeLimits({ concurrentPerCaller: 2, concurrentRuns: 3 });
      const a1 = l.acquireRun('a'); const a2 = l.acquireRun('a');
      expect(l.acquireRun('a')).toEqual({ ok: false, code: 'SERVE_BUSY', retryAfterS: 1 });
      const b1 = l.acquireRun('b');
      expect(l.acquireRun('c')).toEqual({ ok: false, code: 'SERVE_BUSY', retryAfterS: 1 }); // process cap 3
      if (!a1.ok || !a2.ok || !b1.ok) throw new Error('unexpected');
      a1.release(); a1.release();
      expect(l.counts()).toMatchObject({ runs: 2 });
      expect(l.acquireRun('c').ok).toBe(true);
    });
  });

  describe('waiters (r3 M4) and streams', () => {
    it('the 9th waiter of one caller and the 513th of the process are refused', () => {
      const l = new ServeLimits();
      const held = Array.from({ length: 8 }, () => l.acquireWaiter('a'));
      expect(held.every((h) => h.ok)).toBe(true);
      expect(l.acquireWaiter('a')).toEqual({ ok: false, code: 'SERVE_BUSY', retryAfterS: 1 });
      for (let i = 0; i < 63; i++) for (let j = 0; j < 8; j++) expect(l.acquireWaiter(`c${i}`).ok).toBe(true);
      expect(l.counts().waiters).toBe(512);
      expect(l.acquireWaiter('z')).toEqual({ ok: false, code: 'SERVE_BUSY', retryAfterS: 1 });
      const h0 = held[0]!; if (h0.ok) h0.release();
      expect(l.acquireWaiter('z').ok).toBe(true);
    });

    it('streams: per run, per caller, per process', () => {
      const l = new ServeLimits({ streamsPerRun: 2, streamsPerCaller: 3, streamsPerProcess: 4 });
      expect(l.acquireStream('a', 'r1').ok).toBe(true);
      expect(l.acquireStream('a', 'r1').ok).toBe(true);
      expect(l.acquireStream('a', 'r1').ok).toBe(false); // per run
      expect(l.acquireStream('a', 'r2').ok).toBe(true);
      expect(l.acquireStream('a', 'r3').ok).toBe(false); // per caller
      expect(l.acquireStream('b', 'r4').ok).toBe(true);
      expect(l.acquireStream('c', 'r5').ok).toBe(false); // per process
    });
  });

  it('idle callers leave no state behind (no unbounded maps)', () => {
    const c = clock();
    const l = new ServeLimits({ runsPerMinute: 60, burst: 2 }, c.now);
    for (let i = 0; i < 1_000; i++) l.takeRun(`k${i}`);
    c.advance(60_000);
    l.takeRun('fresh'); // a sweep runs at most once a minute
    expect(l.counts().buckets).toBe(1);
    const r = l.acquireRun('x'); if (r.ok) r.release();
    expect(l.counts()).toMatchObject({ runs: 0, callersWithRuns: 0 });
  });
});
