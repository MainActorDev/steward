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
  it('the y floor: 80 % unless something lower is drawn, in 10 % steps; ticks 100 % · middle · floor', () => {
    expect(axisFloor([0.86, 0.93, 0.9])).toBe(0.8);
    expect(axisFloor([0.72, 0.9])).toBe(0.7);
    expect(axisFloor([0.7])).toBe(0.7);
    expect(axisFloor([])).toBe(0.8);
    expect(axisFloor([0])).toBe(0);
    expect(yTicks(0.8).map((t) => Math.round(t.v * 100))).toEqual([100, 90, 80]);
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
