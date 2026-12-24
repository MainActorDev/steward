/** Trend chart geometry (contract §20.11): axis floor, ticks, marks ordered by time (plan 13b break: "trend points
 *  ordered by id not time"), daily band. */
import { describe, expect, it } from 'vitest';
import { axisFloor, dailyPaths, H, runMarks, W, xOf, yOf, yTicks } from '@/evalTrend';
import type { EvalTrendPoint } from '@/api/types';

const NOW = Date.parse('2026-12-18T09:40:00.000Z');
const DAY = 86_400_000;
const at = (msAgo: number): string => new Date(NOW - msAgo).toISOString();
const pt = (runId: string, msAgo: number, passRate: number, verdict: EvalTrendPoint['verdict'] = 'pass'): EvalTrendPoint => ({ runId, receivedAt: at(msAgo), passRate, verdict, agentVersion: '7', gitRef: 'refs/heads/main' });

describe('trend geometry', () => {
  it('the y floor reproduces the sketch: round labels, at least 10 points, 5 % steps within 20 points of 100 %, else 10 %', () => {
    // the four sample suites on the sketch's own data (evals.js generator) with their gates
    const ticks = (v: number[]) => yTicks(axisFloor(v)).map((t) => Math.round(t.v * 1000) / 10);
    expect(ticks([0.84, 0.86, 0.93, 0.9])).toEqual([100, 90, 80]); // support-replies, as drawn
    expect(ticks([0.903, 0.951, 0.93])).toEqual([100, 95, 90]); // triage-routing, as drawn
    expect(ticks([0.979, 1, 0.95])).toEqual([100, 95, 90]); // refund-policy (sketch shortcut: its default 100/90/80)
    expect(ticks([0.906, 0.938])).toEqual([100, 95, 90]); // retrieval-kb, no gate (sketch shortcut: 100/90/80)
    expect(ticks([0.86])).toEqual([100, 90, 80]); // 85 would label the middle 92.5 %: one step lower
    expect(ticks([0.72, 0.9])).toEqual([100, 85, 70]); // span 28 points → 10 % steps
    expect(ticks([0.55])).toEqual([100, 75, 50]);
    expect(ticks([1, 1])).toEqual([100, 95, 90]); // all 100 %: still 10 points
    expect(axisFloor([])).toBe(0.8);
    expect(axisFloor([0])).toBe(0);
    for (let p = 0; p <= 100; p++) {
      const t = ticks([p / 100]);
      expect(t.every((x) => Number.isInteger(x)), `lowest ${p}`).toBe(true);
      expect(100 - t[2]!, `lowest ${p}`).toBeGreaterThanOrEqual(10);
    }
    expect(yOf(1, 0.8)).toBe(10);
    expect(yOf(0.8, 0.8)).toBe(H - 10);
  });

  it('x by time over the range: the range start at 0, now at the right edge, clamped', () => {
    expect(xOf(NOW, NOW, 30)).toBe(W);
    expect(xOf(NOW - 30 * DAY, NOW, 30)).toBe(0);
    expect(xOf(NOW - 15 * DAY, NOW, 30)).toBe(W / 2);
    expect(xOf(NOW - 99 * DAY, NOW, 30)).toBe(0);
  });

  it('marks run oldest → newest by time (then id), whatever order or ids the points carry; a line only from 2 runs', () => {
    const pts = [pt('a-newest', 25 * 60_000, 0.86, 'fail'), pt('z-oldest', 20 * DAY, 0.92), pt('m-middle', 2 * DAY, 0.93)];
    const { marks, line } = runMarks(pts, NOW, 30, 0.8);
    expect(marks.map((m) => m.runId)).toEqual(['z-oldest', 'm-middle', 'a-newest']);
    expect(marks.map((m) => m.cx)).toEqual([...marks.map((m) => m.cx)].sort((a, b) => a - b));
    expect(marks[2]!.verdict).toBe('fail');
    expect(line).toMatch(/^M[\d.]+,[\d.]+L[\d.]+,[\d.]+L[\d.]+,[\d.]+$/);
    expect(runMarks([pts[0]!], NOW, 30, 0.8).line).toBeNull();
  });

  it('daily mode: a closed band (max along, min back) and a mean line, days in order', () => {
    const b = (day: string, min: number, mean: number, max: number) => ({ day, runs: 7, meanPassRate: mean, minPassRate: min, maxPassRate: max, pass: 5, fail: 2, none: 0 });
    const p = dailyPaths([b('2026-12-17', 0.9, 0.93, 0.96), b('2026-12-10', 0.89, 0.92, 0.95)], NOW, 90, 0.8)!;
    expect(p.band.startsWith('M')).toBe(true);
    expect(p.band.endsWith('Z')).toBe(true);
    expect(p.band.split('L')).toHaveLength(4);
    const xs = p.mean.slice(1).split('L').map((s) => Number(s.split(',')[0]));
    expect(xs[0]).toBeLessThan(xs[1]!);
    expect(dailyPaths([], NOW, 90, 0.8)).toBeNull();
  });
});
