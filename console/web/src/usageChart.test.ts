import { describe, expect, it } from 'vitest';
import type { UsageResponse } from './api/types';
import { BASE, chart, PLOT, tickLabel, xIndices } from './usageChart';

const sums = { calls: 0, inputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 0, tokens: 0, costUsd: null, unpricedCalls: 0, unpricedTokens: 0 };
function usage(days: number, perDay: (i: number) => UsageResponse['days'][number]['byModel'], models: { model: string; costUsd: number | null }[]): UsageResponse {
  const ds = Array.from({ length: days }, (_, i) => ({ day: `2026-12-${String(i + 1).padStart(2, '0')}`, byModel: perDay(i) }));
  const all = ds.flatMap((d) => d.byModel);
  const priced = all.filter((b) => b.costUsd !== null);
  return {
    range: `${days}d` as UsageResponse['range'], from: '2026-12-01T00:00:00.000Z', to: '2026-12-31T00:00:00.000Z',
    totals: { ...sums, calls: all.reduce((a, b) => a + b.calls, 0), tokens: all.reduce((a, b) => a + b.tokens, 0), costUsd: priced.length ? priced.reduce((a, b) => a + (b.costUsd ?? 0), 0) : null },
    previous: { calls: 0, tokens: 0, costUsd: null, unpricedCalls: 0 }, days: ds,
    byModel: models.map((m) => ({ ...sums, model: m.model, provider: null, costUsd: m.costUsd })), byAgent: [],
  };
}

describe('usage chart (SVG, no library)', () => {
  it('x labels at the first day, ⅓, ⅔ and the last (30 d → 0, 10, 20, 29; the sketch)', () => {
    expect(xIndices(30)).toEqual([0, 10, 20, 29]);
    expect(xIndices(7)).toEqual([0, 2, 5, 6]);
    expect(xIndices(90)).toEqual([0, 30, 60, 89]);
  });
  it('the y scale is max × 1.1 with ticks at 0, ½ and 1 (the sketch: $0.0 / $1.2 / $2.3)', () => {
    const u = usage(30, (i) => [{ model: 'gpt-4.1', calls: 1, tokens: 100, costUsd: i === 3 ? 2.1 : 1, unpricedCalls: 0 }], [{ model: 'gpt-4.1', costUsd: 31 }]);
    const c = chart(u);
    expect(c.ticks.map((t) => t.label)).toEqual(['$0.0', '$1.2', '$2.3']);
    const tallest = c.bars.find((b) => b.day === '2026-12-04')!;
    expect(tallest.h).toBeCloseTo(PLOT / 1.1, 6);
    expect(tallest.y + tallest.h).toBeCloseTo(BASE, 6);
    expect(c.bars).toHaveLength(30);
    expect(c.bars[0]!.title).toBe('2026-12-01 · gpt-4.1: $1.00');
    expect(c.ariaLabel).toBe('Cost per day for the last 30 days, stacked by model');
  });
  it('stacks models per day; an unpriced model is not drawn and the legend says so', () => {
    const u = usage(7, () => [{ model: 'a', calls: 1, tokens: 10, costUsd: 0.5, unpricedCalls: 0 }, { model: 'b', calls: 1, tokens: 10, costUsd: 0.25, unpricedCalls: 0 }, { model: 'q', calls: 3, tokens: 900, costUsd: null, unpricedCalls: 3 }],
      [{ model: 'a', costUsd: 3.5 }, { model: 'b', costUsd: 1.75 }, { model: 'q', costUsd: null }]);
    const c = chart(u);
    expect(c.bars.filter((b) => b.day === '2026-12-01').map((b) => b.model)).toEqual(['a', 'b']);
    const [a, b] = c.bars.filter((x) => x.day === '2026-12-01');
    expect(b!.y + b!.h).toBeCloseTo(a!.y, 6);
    expect(c.legend).toEqual([{ model: 'a', cat: 1, notDrawn: false }, { model: 'b', cat: 2, notDrawn: false }, { model: 'q', cat: 3, notDrawn: true }]);
    expect(c.sub).toBe('last 7 days, UTC');
  });
  it('empty days draw nothing; all unpriced → tokens per day in millions', () => {
    const u = usage(30, (i) => (i % 2 ? [] : [{ model: 'q', calls: 2, tokens: 2_000_000, costUsd: null, unpricedCalls: 2 }]), [{ model: 'q', costUsd: null }]);
    const c = chart(u);
    expect(c.allUnpriced).toBe(true);
    expect(c.caption).toBe('Tokens per day (no prices known)');
    expect(c.bars).toHaveLength(15);
    expect(c.ticks.map((t) => t.label)).toEqual(['0.0M', '1.1M', '2.2M']);
    expect(c.legend[0]!.notDrawn).toBe(false);
    expect(c.ariaLabel).toBe('Tokens per day for the last 30 days, stacked by model');
  });
  it('small values keep enough decimals to tell the ticks apart', () => {
    expect(tickLabel(0.0275, 0.055, false)).toBe('$0.028');
    expect(tickLabel(0, 0.055, false)).toBe('$0.000');
    expect(tickLabel(1.15, 2.3, false)).toBe('$1.1');
  });
});
