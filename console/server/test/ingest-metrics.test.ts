/** The ingest metrics ring (phase-3 plan P11): every status counted, 5-minute window, 50,000-entry cap. No database. */

import { describe, expect, it } from 'vitest';
import { IngestMetrics, METRICS_CAP } from '../src/ingest/metrics.ts';

const MIN = 60_000;

describe('ingest metrics ring (P11)', () => {
  it('counts every status, the error rate and p95 over 5 minutes', () => {
    let t = 1_000_000;
    const m = new IngestMetrics({ now: () => t });
    for (let k = 0; k < 18; k++) m.record(200, 10 + k, 100);
    m.record(401, 1, 0);
    m.record(429, 2, 0);
    const s = m.summary();
    expect(s).toMatchObject({ requests: 20, errorRate: 0.1, eventsPerMin: 360, capped: false, windowSeconds: 300, total: { requests: 20, errors: 2, events: 1800 } });
    expect(s.p95AckMs).toBe(26);
    t += 6 * MIN;
    expect(m.summary()).toMatchObject({ requests: 0, errorRate: null, p95AckMs: null, total: { requests: 20 } });
  });
  it('never holds more than 50,000 entries; a full ring says capped and measures its own window', () => {
    let t = 0;
    const m = new IngestMetrics({ now: () => t });
    for (let k = 0; k < METRICS_CAP + 1234; k++) { t += 1; m.record(200, 1, 1); }
    expect(m.length).toBe(METRICS_CAP);
    const s = m.summary();
    expect(s.requests).toBe(METRICS_CAP);
    expect(s.capped).toBe(true);
    expect(s.total.requests).toBe(METRICS_CAP + 1234);
  });
  it('0.1.1 (D17): sanitized events are counted in the window and since start, and leave the window with it', () => {
    let t = 1_000_000;
    const m = new IngestMetrics({ now: () => t });
    m.record(200, 1, 10, 2);
    m.record(200, 1, 10);
    m.record(200, 1, 5, 1);
    expect(m.summary()).toMatchObject({ sanitized: 3, total: { events: 25, sanitized: 3 } });
    t += 6 * MIN;
    expect(m.summary()).toMatchObject({ sanitized: 0, total: { sanitized: 3 } });
  });
});
