/** The suite page's trend chart (contract §20.11, sketch evals.js:117-143): plain SVG geometry, no chart library. The
 *  SVG holds marks only (an 800 × 200 viewBox stretched to the plot); labels are HTML outside it. Pure, so the order,
 *  shapes and axis rules are unit-tested. */
import type { EvalTrendBucket, EvalTrendPoint, EvalVerdict } from '@/api/types';

export const W = 800;
export const H = 200;
const PAD_Y = 10;
const DAY = 86_400_000;

/** the y axis floor (owner rulings: reproduce the sketch's axes on its data; labels are round numbers; the axis spans at
 *  least 10 points): the lowest value drawn (points, daily minimums, the gate's minimum) rounded down to a 5 % step when
 *  the drawn span from 100 % is at most 20 points, else a 10 % step; capped at 90 %; one more step down when the middle
 *  label would not be a whole number (85 → 80, never "92.5%"); 80 % when nothing is drawn. The sketch's
 *  support-replies (lowest 84 %) reads 100 · 90 · 80 %, triage-routing (90.3 %) 100 · 95 · 90 %. Integer percent math. */
export function axisFloor(values: number[]): number {
  const drawn = values.filter((v) => Number.isFinite(v));
  if (!drawn.length) return 0.8;
  const lowest = Math.max(0, Math.floor(Math.min(...drawn) * 1000 + 1e-6) / 10); // percent, one decimal
  const step = 100 - lowest <= 20 ? 5 : 10;
  let floor = Math.min(90, Math.floor(lowest / step + 1e-9) * step);
  if ((100 + floor) % 2 !== 0 || ((100 + floor) / 2) % 5 !== 0) floor = Math.max(0, floor - step);
  return floor / 100;
}
export const yOf = (v: number, lo: number): number => PAD_Y + (1 - (v - lo) / (1 - lo || 1)) * (H - 2 * PAD_Y);
/** x by time: the range's start at 0, now at W */
export const xOf = (at: number, now: number, days: number): number => Math.min(W, Math.max(0, W - ((now - at) / (days * DAY)) * W));
/** the three y labels: 100 %, the middle, the floor (HTML, positioned by % of the plot height) */
export function yTicks(lo: number): { v: number; topPct: number }[] {
  return [1, (1 + lo) / 2, lo].map((v) => ({ v, topPct: Math.round((yOf(v, lo) / H) * 1000) / 10 }));
}

export interface Mark { runId: string; verdict: EvalVerdict; cx: number; cy: number; at: string; passRate: number }
/** one mark per run, oldest first (by time, then id: the server's `ORDER BY received_at, id`), and the line through them */
export function runMarks(points: EvalTrendPoint[], now: number, days: number, lo: number): { marks: Mark[]; line: string | null } {
  const sorted = [...points].sort((a, b) => (a.receivedAt === b.receivedAt ? (a.runId < b.runId ? -1 : 1) : a.receivedAt < b.receivedAt ? -1 : 1));
  const marks = sorted.map((p) => ({ runId: p.runId, verdict: p.verdict, cx: r1(xOf(Date.parse(p.receivedAt), now, days)), cy: r1(yOf(p.passRate, lo)), at: p.receivedAt, passRate: p.passRate }));
  return { marks, line: marks.length > 1 ? `M${marks.map((m) => `${m.cx},${m.cy}`).join('L')}` : null };
}
/** daily mode (D29, more than 500 runs in the range): the min–max band and the mean line, one bucket per UTC day */
export function dailyPaths(buckets: EvalTrendBucket[], now: number, days: number, lo: number): { band: string; mean: string } | null {
  if (!buckets.length) return null;
  const pts = [...buckets].sort((a, b) => (a.day < b.day ? -1 : 1)).map((b) => ({ x: r1(xOf(Date.parse(`${b.day}T12:00:00.000Z`), now, days)), lo: r1(yOf(b.minPassRate, lo)), hi: r1(yOf(b.maxPassRate, lo)), mean: r1(yOf(b.meanPassRate, lo)) }));
  return {
    band: `M${pts.map((p) => `${p.x},${p.hi}`).join('L')}L${[...pts].reverse().map((p) => `${p.x},${p.lo}`).join('L')}Z`,
    mean: `M${pts.map((p) => `${p.x},${p.mean}`).join('L')}`,
  };
}
const r1 = (n: number): number => Math.round(n * 10) / 10;
