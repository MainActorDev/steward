import { describe, expect, it } from 'vitest';
import { abs, bytes, costCell, delta, dur, mid, pct, rel, tok, usd } from './format';

// Expected strings are the sketch's own outputs (sketches/console/src/core.js:34-64, run in Node 24 with en-US).
describe('format: the sketch formatters', () => {
  it('usd: 2 decimals from $1, 4 below; null stays null', () => {
    expect(usd(12.5)).toBe('$12.50');
    expect(usd(1234.567)).toBe('$1,234.57');
    expect(usd(0.0412)).toBe('$0.0412');
    expect(usd(0)).toBe('$0.0000');
    expect(usd(null)).toBeNull();
  });
  it('tok: compact from 10,000 with the exact count in the title', () => {
    expect(tok(9999)).toEqual({ text: '9,999', title: '9,999 tokens' });
    expect(tok(12_400)).toEqual({ text: '12.4K', title: '12,400 tokens' });
    expect(tok(1_250_000)).toEqual({ text: '1.3M', title: '1,250,000 tokens' });
    expect(tok(null).text).toBe('—');
  });
  it('dur: ms, s, m s, h m', () => {
    expect(dur(840)).toBe('840 ms');
    expect(dur(1234)).toBe('1.23 s');
    expect(dur(12_345)).toBe('12.3 s');
    expect(dur(75_000)).toBe('1m 15s');
    expect(dur(3_725_000)).toBe('1h 2m');
    expect(dur(null)).toBe('—');
  });
  it('abs: UTC with seconds', () => {
    expect(abs('2026-12-18T10:04:05.123Z')).toBe('2026-12-18 10:04:05 UTC');
    expect(abs(null)).toBe('—');
  });
  it('rel: seconds, minutes, hours, days; future; absolute title', () => {
    const now = Date.parse('2026-12-18T12:00:00.000Z');
    expect(rel('2026-12-18T11:59:57.000Z', now)).toEqual({ text: '3 s ago', title: '2026-12-18 11:59:57 UTC' });
    expect(rel('2026-12-18T11:57:00.000Z', now).text).toBe('3 min ago');
    expect(rel('2026-12-18T09:00:00.000Z', now).text).toBe('3 h ago');
    expect(rel('2026-12-15T12:00:00.000Z', now).text).toBe('3 d ago');
    expect(rel('2026-12-18T13:00:00.000Z', now).text).toBe('in 1 h');
    expect(rel('2026-12-18T12:00:00.000Z', now).text).toBe('1 s ago');
    expect(rel(null, now).text).toBe('—');
  });
  it('bytes: powers of 1000', () => {
    expect(bytes(9_400_000)).toBe('9.4 MB');
    expect(bytes(410_000_000)).toBe('410 MB');
    expect(bytes(512)).toBe('512 B');
    expect(bytes(null)).toBe('—');
  });
  it('mid: middle truncation', () => {
    expect(mid('7c1e5b2a90d4a9f2')).toBe('7c1e…a9f2');
    expect(mid('short')).toBe('short');
    expect(mid('conv_8f2a41d0c39e4b7aa1f3', 6)).toBe('conv_8…7aa1f3');
  });
  it('pct and delta', () => {
    expect(pct(0.004)).toBe('0.4%');
    expect(pct(0.41)).toBe('41%');
    expect(delta(110, 100, 30)).toEqual({ text: '+10% vs previous 30 d', tone: 'warn' });
    expect(delta(90, 100, 7)).toEqual({ text: '-10% vs previous 7 d', tone: 'good' });
    expect(delta(101, 100, 30)?.tone).toBe('neutral');
    expect(delta(5, 0, 30)).toBeNull();
  });
  it('costCell: unpriced, priced, partly unpriced', () => {
    expect(costCell(null, 3)).toEqual({ kind: 'unpriced' });
    expect(costCell(0.0412, 0)).toEqual({ kind: 'priced', text: '$0.0412', title: '0.0412 USD', plus: null, plusTitle: null, plusSr: null });
    expect(costCell(1.5, 2)).toMatchObject({ text: '$1.50', plus: ' + 2 unpriced' });
    expect(costCell(1.5, 2, true)).toMatchObject({ plus: '+2', plusSr: '+ 2 unpriced calls' }); // D33: the space is a margin
  });
});
