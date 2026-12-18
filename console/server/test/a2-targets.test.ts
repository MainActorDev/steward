/** The A2 targets and the nightly run's slack (phase-3 plan §13, §12.2-5): with slack 1 the design's limits; with
 *  slack 2 (the nightly CI run on a shared runner) only a miss by more than 2× fails; errors, missing or dropped live
 *  streams fail whatever the slack. No database. */

import { describe, expect, it } from 'vitest';
import { a2Main, a2Targets, type A2Result } from '../bench/a2.ts';

const stat = (p95: number, errors = 0) => ({ n: 200, errors, p50: p95 / 2, p95, p99: p95, max: p95 });
const result = (over: { runs?: number; trace?: number; usage?: number; ingestP99?: number; liveP95?: number; missing?: number; dropped?: number; opened?: number; errors?: number } = {}): Pick<A2Result, 'routes' | 'ingest' | 'live'> => ({
  routes: {
    'GET /api/projects/:id/runs': stat(over.runs ?? 10, over.errors ?? 0),
    'GET /api/projects/:id/runs/:runId/trace': stat(over.trace ?? 10),
    'GET /api/projects/:id/usage': stat(over.usage ?? 10),
  },
  ingest: { ...stat(10), p99: over.ingestP99 ?? 30, events: 40_000 },
  live: { streams: 200, opened: over.opened ?? 200, batches: 100, p50: 500, p95: over.liveP95 ?? 980, max: 1000, missing: over.missing ?? 0, dropped: over.dropped ?? 0 },
});
const failed = (t: A2Result['targets']) => t.filter((x) => !x.met).map((x) => x.name);

describe('a2Targets', () => {
  it('slack 1: the design limits (300 / 500 / 300 ms p95, ingest p99 500 ms, live p95 1 s), inclusive', () => {
    expect(failed(a2Targets(result({ runs: 300, trace: 500, usage: 300, ingestP99: 500, liveP95: 1000 })))).toEqual([]);
    expect(failed(a2Targets(result({ runs: 300.1 })))).toEqual(['GET /api/projects/:id/runs']);
    expect(failed(a2Targets(result({ trace: 500.1 })))).toEqual(['GET /api/projects/:id/runs/:runId/trace']);
    expect(failed(a2Targets(result({ usage: 301, ingestP99: 501, liveP95: 1001 })))).toEqual(['GET /api/projects/:id/usage', 'ingest ack', 'live (200 streams)']);
  });

  it('slack 2: only a miss by more than 2× fails, and the target text says so', () => {
    const t = a2Targets(result({ runs: 600, trace: 1000, ingestP99: 1000, liveP95: 2000 }), 2);
    expect(failed(t)).toEqual([]);
    expect(t[0]!.target).toBe('p95 ≤ 600 ms (300 × 2), 0 errors');
    expect(failed(a2Targets(result({ runs: 601, trace: 1001, ingestP99: 1001, liveP95: 2001 }), 2))).toEqual(['GET /api/projects/:id/runs', 'GET /api/projects/:id/runs/:runId/trace', 'ingest ack', 'live (200 streams)']);
  });

  it('errors, missing or dropped streams and unopened streams fail whatever the slack', () => {
    for (const over of [{ errors: 1 }, { missing: 1 }, { dropped: 1 }, { opened: 199 }]) expect(failed(a2Targets(result(over), 10)), JSON.stringify(over)).not.toEqual([]);
  });

  it('a slack below 1 or not a number is refused (a2Targets throws; the CLI exits 2 before touching a database)', async () => {
    expect(() => a2Targets(result(), 0.5)).toThrow(RangeError);
    expect(() => a2Targets(result(), Number.NaN)).toThrow(RangeError);
    for (const v of ['0.5', 'two']) expect(await a2Main(['--slack', v], { STEWARD_BENCH_PG: 'postgres://127.0.0.1:1/none' })).toBe(2);
  });
});
