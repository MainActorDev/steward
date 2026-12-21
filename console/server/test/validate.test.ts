/** Stage 4.0b (plan phase 4 §10b.2-4, D17): the poison walk is a pure function over parsed JSON. It checks every key
 *  and every string value at any depth (arrays and objects nested three levels and more), refuses an item for a
 *  poisoned key or identity field, sanitises free text to U+FFFD, leaves emoji and the text `\u0000` alone, and costs
 *  ≤ 10 ms for 1,000 events of ~1.4 KiB (p7: 1.7–3.6 ms on the laptop). `validate` applies it before the project and
 *  schema checks, to known and unknown types, and the exporter block is checked with it. */

import { describe, expect, it } from 'vitest';
import { hasPoison, IDENTITY_FIELDS, isPoisoned, sanitizeText, walkItem } from '../src/ingest/poison.ts';
import { parseExporterBlock, validate } from '../src/ingest/validate.ts';

const NUL = '\u0000';
const HIGH = '\uD800';
const LOW = '\uDC00';
const EMOJI = '\uD83D\uDE00';
const ids = { v: 1, ts: 1, projectId: 'pa', traceId: 'a'.repeat(32), spanId: 'b'.repeat(16), runId: 'c'.repeat(16) };
const modelEnd = (o: Record<string, unknown> = {}): Record<string, unknown> => ({
  ...ids, type: 'model.end', name: 'model.call', hop: 0, requestedModel: 'm', status: 'ok', ms: 2,
  served: { model: 'm', kind: 'k', modelId: 'id', provider: 'p' }, usage: { input: 1, cacheRead: 0, cacheWrite: 0, output: 1 },
  cost: { usd: null, priced: false }, decisions: [{ hook: 'h', action: 'allow', reason: 'r' }], ...o,
});

describe('isPoisoned / sanitizeText', () => {
  it.each([
    ['a NUL', `a${NUL}b`, true, 'a\uFFFDb'],
    ['a lone high surrogate', `a${HIGH}b`, true, 'a\uFFFDb'],
    ['a lone low surrogate', `a${LOW}b`, true, 'a\uFFFDb'],
    ['a high surrogate at the end', `ab${HIGH}`, true, 'ab\uFFFD'],
    ['a low surrogate at the start', `${LOW}ab`, true, '\uFFFDab'],
    ['two high surrogates then a low one', `${HIGH}${HIGH}${LOW}`, true, `\uFFFD${HIGH}${LOW}`],
    ['a pair then a stray low', `${HIGH}${LOW}${LOW}`, true, `${HIGH}${LOW}\uFFFD`],
    ['an emoji (a pair)', `a${EMOJI}b`, false, `a${EMOJI}b`],
    ['the six characters \\u0000', 'a\\u0000b', false, 'a\\u0000b'],
    ['plain text', 'hello', false, 'hello'],
    ['an emoji sliced in half', EMOJI.repeat(3).slice(0, 5), true, `${EMOJI}${EMOJI}\uFFFD`],
  ])('%s', (_n, s, poisoned, clean) => {
    expect(isPoisoned(s)).toBe(poisoned);
    expect(sanitizeText(s)).toBe(clean);
  });
});

describe('walkItem: keys and values at any depth', () => {
  it('a clean item comes back as the same object (no copy)', () => {
    const e = modelEnd();
    const w = walkItem(e);
    expect(w).toEqual({ verdict: 'clean', item: e });
    expect(w.verdict === 'clean' && w.item).toBe(e);
  });

  it.each(IDENTITY_FIELDS.map((f) => [f]))('identity field %s (and anything nested under it) → refused', (f) => {
    for (const ch of [NUL, HIGH, LOW]) {
      expect(walkItem({ ...modelEnd(), [f]: `x${ch}` }).verdict).toBe('refused');
      expect(walkItem({ ...modelEnd(), [f]: { a: [{ b: `x${ch}` }] } }).verdict).toBe('refused');
    }
  });

  it('a poisoned key refuses at the top and three levels down, in arrays too', () => {
    for (const ch of [NUL, HIGH, LOW]) {
      expect(walkItem({ ...modelEnd(), [`k${ch}`]: 1 }).verdict).toBe('refused');
      expect(walkItem({ ...modelEnd(), extra: { a: { b: { [`k${ch}`]: 1 } } } }).verdict).toBe('refused');
      expect(walkItem({ ...modelEnd(), extra: [[{ c: [{ [`k${ch}`]: 'x' }] }]] }).verdict).toBe('refused');
      expect(walkItem({ ...modelEnd(), decisions: [{ [`k${ch}`]: 'x' }] }).verdict).toBe('refused');
    }
  });

  it('free text three levels down (objects and arrays) is sanitised in a copy; the input is not changed', () => {
    const e = modelEnd({ extra: { a: [{ b: [`x${NUL}`, 'ok', `y${LOW}`] }] }, decisions: [{ hook: 'h', action: 'allow', reason: `r${HIGH}` }], stopReason: `s${NUL}` });
    const w = walkItem(e);
    expect(w.verdict).toBe('sanitized');
    if (w.verdict !== 'sanitized') return;
    expect(w.strings).toBe(4);
    expect(w.item).toEqual({ ...e, extra: { a: [{ b: ['x\uFFFD', 'ok', 'y\uFFFD'] }] }, decisions: [{ hook: 'h', action: 'allow', reason: 'r\uFFFD' }], stopReason: 's\uFFFD' });
    expect((e['extra'] as { a: Array<{ b: string[] }> }).a[0]!.b[0]).toBe(`x${NUL}`);
    expect(w.item).not.toBe(e);
    expect((w.item as typeof e)['served']).toBe(e['served']); // untouched branches are shared, not copied
  });

  it('identity wins: an item with poisoned free text AND a poisoned identity field is refused', () => {
    expect(walkItem(modelEnd({ stopReason: `s${NUL}`, name: `n${NUL}` })).verdict).toBe('refused');
  });

  it('an unknown type is walked the same way (its identity fields refuse, its other values are sanitised)', () => {
    expect(walkItem({ ...ids, type: `x.new${NUL}` }).verdict).toBe('refused');
    expect(walkItem({ ...ids, type: 'x.new', note: { deep: [`n${HIGH}`] } })).toMatchObject({ verdict: 'sanitized', item: { note: { deep: ['n\uFFFD'] } } });
  });

  it('numbers, booleans and null pass', () => {
    expect(walkItem({ ...ids, type: 'x', a: [1, true, null, { b: 2.5 }] }).verdict).toBe('clean');
  });

  it('hasPoison: any key or value at any depth', () => {
    expect(hasPoison({ a: [{ b: 'ok' }] })).toBe(false);
    expect(hasPoison({ a: [{ b: `x${LOW}` }] })).toBe(true);
    expect(hasPoison({ a: [{ [`k${NUL}`]: 1 }] })).toBe(true);
    expect(hasPoison({ a: EMOJI })).toBe(false);
  });

  it('1,000 events of ~1.4 KiB → the walk takes ≤ 10 ms per batch', () => {
    const big = Array.from({ length: 1000 }, () => modelEnd({ extra: 'x'.repeat(900), nested: { a: ['y'.repeat(20), { b: 'z' }] }, note: `emoji ${EMOJI}` }));
    const kib = Buffer.byteLength(JSON.stringify(big)) / 1024 / 1000;
    expect(kib).toBeGreaterThan(1.2);
    expect(kib).toBeLessThan(1.6);
    for (let i = 0; i < 3; i++) big.forEach((x) => walkItem(x)); // warm up
    const runs: number[] = [];
    for (let i = 0; i < 9; i++) {
      const t0 = performance.now();
      for (const e of big) if (walkItem(e).verdict !== 'clean') throw new Error('unexpected');
      runs.push(performance.now() - t0);
    }
    runs.sort((a, b) => a - b);
    expect(runs[4]!, `median of 9 runs: ${runs[4]!.toFixed(2)} ms`).toBeLessThanOrEqual(10);
  });
});

describe('validate: the walk comes before the project and schema checks', () => {
  it('a poisoned projectId is INVALID_EVENT (the walk runs first), not PROJECT_MISMATCH', () => {
    expect(validate([modelEnd({ projectId: `pa${NUL}` })], 'pa').rejected.map((r) => r.code)).toEqual(['INVALID_EVENT']);
  });

  it('free text: the valid event carries U+FFFD, and `sanitized` counts events, not strings', () => {
    const v = validate([modelEnd({ stopReason: `a${NUL}`, extra: `b${HIGH}` }), modelEnd({ spanId: 'd'.repeat(16) })], 'pa');
    expect(v.rejected).toEqual([]);
    expect(v.sanitized).toBe(1);
    expect(v.valid[0]).toMatchObject({ stopReason: 'a\uFFFD', extra: 'b\uFFFD' });
  });

  it('an unknown type: stored sanitised, its hash is the item as received, its type column cleaned too', () => {
    const v = validate([{ ...ids, type: `x.${'t'.repeat(125)}${EMOJI}`, note: `n${LOW}` }], 'pa');
    expect(v.sanitized).toBe(1);
    expect(v.unknown).toHaveLength(1);
    expect(JSON.parse(v.unknown[0]!.json).note).toBe('n\uFFFD');
    expect(v.unknown[0]!.type).toBe(`x.${'t'.repeat(125)}\uFFFD`); // the 128-unit cut split the emoji
  });

  it('a poisoned item among valid ones: only its index is refused', () => {
    const v = validate([modelEnd(), modelEnd({ tool: `t${NUL}` }), modelEnd()], 'pa');
    expect(v.rejected.map((r) => [r.index, r.code])).toEqual([[1, 'INVALID_EVENT']]);
    expect(v.valid).toHaveLength(2);
  });

  it('an item nested too deep to serialise or walk is refused alone, the batch goes on', () => {
    let deep: unknown = 'x';
    for (let i = 0; i < 20_000; i++) deep = [deep];
    const v = validate([modelEnd(), { ...ids, type: 'x.deep', deep }, modelEnd()], 'pa');
    expect(v.rejected.map((r) => [r.index, r.code])).toEqual([[1, 'INVALID_EVENT']]);
    expect(v.valid).toHaveLength(2);
  });

  it('parseExporterBlock: a poisoned value or key → null; a good block → its stats', () => {
    const good = { dropped: 1, rejected: 0, sdkVersion: '0.9.0', instanceId: 'abc' };
    expect(parseExporterBlock(good)).toEqual(good);
    expect(parseExporterBlock({ ...good, sdkVersion: `0.9${NUL}` })).toBeNull();
    expect(parseExporterBlock({ ...good, sdkVersion: `0.9${LOW}` })).toBeNull();
    expect(parseExporterBlock({ ...good, [`x${HIGH}`]: 1 })).toBeNull();
    expect(parseExporterBlock({ ...good, dropped: -1 })).toBeNull();
  });
});
