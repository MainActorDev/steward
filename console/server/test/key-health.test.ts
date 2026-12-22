/** Key health (phase-3 plan P23). No database. */

import { describe, expect, it } from 'vitest';
import { keyHealth } from '../src/read/key-health.ts';

const MIN = 60_000;
const H = 60 * MIN;
const D = 24 * H;

describe('key health (P23)', () => {
  const now = new Date('2027-01-10T12:00:00Z');
  const row = (o: Partial<{ exporter_stats: unknown; rejected_total: unknown; skew_ms: number | null; skew_seen_at: Date | null }>) =>
    ({ exporter_stats: {}, rejected_total: '0', skew_ms: null, skew_seen_at: null, ...o });
  it('a −6 min skew seen an hour ago is flagged; +6 min seen 25 h ago is not; 4 min is not', () => {
    expect(keyHealth(row({ skew_ms: -6 * MIN, skew_seen_at: new Date(now.getTime() - H) }), now)).toMatchObject({ skewFlagged: true, skewMs: -6 * MIN });
    expect(keyHealth(row({ skew_ms: 6 * MIN, skew_seen_at: new Date(now.getTime() - 25 * H) }), now)).toMatchObject({ skewFlagged: false, skewMs: 6 * MIN, skewSeenAt: '2027-01-09T11:00:00.000Z' });
    expect(keyHealth(row({ skew_ms: 4 * MIN, skew_seen_at: now }), now).skewFlagged).toBe(false);
    expect(keyHealth(row({ skew_ms: 6 * MIN, skew_seen_at: new Date(now.getTime() - 23 * H) }), now).skewFlagged).toBe(true);
  });
  it('dropped sums instances seen in the last 30 days; an instance last seen 31 days ago does not count; sdkVersion from the newest', () => {
    const h = keyHealth(row({ rejected_total: '7', exporter_stats: {
      a: { dropped: 5, rejected: 0, sdkVersion: '0.9.0', at: new Date(now.getTime() - 31 * D).toISOString() },
      b: { dropped: 3, rejected: 0, sdkVersion: '1.0.0', at: new Date(now.getTime() - 2 * D).toISOString() },
      c: { dropped: 4, rejected: 0, sdkVersion: '1.1.0', at: new Date(now.getTime() - H).toISOString() },
    } }), now);
    expect(h).toEqual({ dropped: 7, rejected: 7, skewMs: null, skewSeenAt: null, skewFlagged: false, sdkVersion: '1.1.0', contentRefused24h: {}, lastBudgetCheckAt: null });
  });
});
