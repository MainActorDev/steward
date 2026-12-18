/** The Usage chart's geometry (sketch blocks.js:243-255): a stacked daily bar chart drawn as plain SVG (S3: no chart
 *  library). Cost per day stacked by model; when nothing in the range is priced, tokens per day instead (in millions).
 *  Models without a price are not drawn in the cost chart and the legend says so. */
import type { UsageResponse } from './api/types';
import { num, usd } from './format';

export const W = 720;
export const H = 200;
export const PAD = 28;
/** the y of the baseline and the drawable height (blocks.js:250-251: H − 20, H − 36) */
export const BASE = H - 20;
export const PLOT = H - 36;

export interface ChartBar { x: number; y: number; w: number; h: number; cat: number; title: string; model: string; day: string }
export interface ChartTick { y: number; label: string }
export interface ChartXLabel { x: number; anchor: 'start' | 'end'; label: string }
export interface LegendItem { model: string; cat: number; notDrawn: boolean }
export interface Chart {
  allUnpriced: boolean; caption: string; sub: string; ariaLabel: string;
  bars: ChartBar[]; ticks: ChartTick[]; xLabels: ChartXLabel[]; legend: LegendItem[];
}

/** the data-viz colour of the i-th model (DESIGN.md: `dataviz-cat-1…6` in order) */
export const catOf = (i: number): number => (i % 6) + 1;

/** a tick value as the sketch writes it (`$1.6`, `2.4M`), with as many decimals as small values need */
export function tickLabel(v: number, max: number, allUnpriced: boolean): string {
  const digits = max > 0 && max < 1 ? Math.min(6, Math.ceil(-Math.log10(max)) + 1) : 1;
  return allUnpriced ? `${v.toFixed(digits)}M` : `$${v.toFixed(digits)}`;
}

/** x-axis label positions: the first day, ⅓, ⅔ and the last day of the range (plan §10.7 row 28; 30 d → 0, 10, 20, 29) */
export function xIndices(n: number): number[] {
  if (n <= 1) return [0];
  return [...new Set([0, Math.round(n / 3), Math.round((2 * n) / 3), n - 1])].filter((i) => i < n);
}

export function chart(u: Pick<UsageResponse, 'days' | 'byModel' | 'totals' | 'range'>): Chart {
  const allUnpriced = u.totals.calls > 0 && u.totals.costUsd === null;
  const models = u.byModel.map((m) => m.model);
  const cat = new Map(models.map((m, i) => [m, catOf(i)]));
  const n = u.days.length;
  const days = Number(u.range.replace('d', ''));
  const bw = (W - PAD) / Math.max(1, n);
  const val = (d: UsageResponse['days'][number], m: string): number => {
    const x = d.byModel.find((b) => b.model === m);
    if (!x) return 0;
    return allUnpriced ? x.tokens / 1e6 : x.costUsd ?? 0;
  };
  const sums = u.days.map((d) => models.reduce((a, m) => a + val(d, m), 0));
  const top = Math.max(0, ...sums);
  const max = top > 0 ? top * 1.1 : 1;
  const bars: ChartBar[] = [];
  u.days.forEach((d, i) => {
    let y = BASE;
    for (const m of models) {
      const v = val(d, m);
      if (!v) continue;
      const h = (v / max) * PLOT;
      y -= h;
      const x = d.byModel.find((b) => b.model === m)!;
      bars.push({ x: PAD + i * bw + 1, y, w: Math.max(0.5, bw - 3), h, cat: cat.get(m)!, model: m, day: d.day, title: `${d.day} · ${m}: ${allUnpriced ? `${num(x.tokens)} tokens` : usd(v)}` });
    }
  });
  const ticks = [0, 0.5, 1].map((f) => ({ y: BASE - f * PLOT, label: tickLabel(max * f, max, allUnpriced) }));
  const xLabels = xIndices(n).map((i) => ({ x: PAD + i * bw + (i === n - 1 && n > 1 ? bw : 0), anchor: (i === n - 1 && n > 1 ? 'end' : 'start') as 'start' | 'end', label: u.days[i]!.day.slice(5) }));
  const legend = u.byModel.map((m) => ({ model: m.model, cat: cat.get(m.model)!, notDrawn: !allUnpriced && m.costUsd === null }));
  return {
    allUnpriced,
    caption: allUnpriced ? 'Tokens per day (no prices known)' : 'Cost per day, by model',
    sub: `last ${days} days, UTC`,
    ariaLabel: `${allUnpriced ? 'Tokens' : 'Cost'} per day for the last ${days} days, stacked by model`,
    bars, ticks, xLabels, legend,
  };
}
