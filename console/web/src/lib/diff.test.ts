import { describe, expect, it } from 'vitest';
import type { AgentConfig } from '@/api/types';
import { DIFF_CELL_CAP, fieldChanges, lineDiff, noFieldChange } from './diff';

const cfg = (o: Partial<AgentConfig> = {}): AgentConfig => ({ systemPrompt: '', model: 'claude-sonnet-4-5', tools: ['lookup_order'], params: { temperature: 0.2 }, ...o });

describe('version diff (plan §13b Done-when 6)', () => {
  it('marks added and removed lines in order, keeping the common start and end', () => {
    const d = lineDiff('a\nb\nc\nd', 'a\nB\nc\nd\ne');
    expect(d.tooLarge).toBe(false);
    if (d.tooLarge) return;
    expect(d.lines).toEqual([
      { mark: ' ', text: 'a' }, { mark: '-', text: 'b' }, { mark: '+', text: 'B' }, { mark: ' ', text: 'c' }, { mark: ' ', text: 'd' }, { mark: '+', text: 'e' },
    ]);
    expect([d.added, d.removed]).toEqual([2, 1]);
  });
  it('added means in the compared version, removed means only in the base (never swapped)', () => {
    const d = lineDiff('old line', 'new line');
    if (d.tooLarge) throw new Error('unexpected');
    expect(d.lines).toEqual([{ mark: '-', text: 'old line' }, { mark: '+', text: 'new line' }]);
  });
  it('identical prompts: every line unchanged, 0 added, 0 removed', () => {
    const d = lineDiff('x\ny', 'x\ny');
    if (d.tooLarge) throw new Error('unexpected');
    expect([d.added, d.removed, d.lines.every((l) => l.mark === ' ')]).toEqual([0, 0, true]);
  });
  it('the cap counts cells after trimming: a long common part does not count', () => {
    const common = Array.from({ length: 5000 }, (_, i) => `line ${i}`).join('\n');
    const d = lineDiff(`${common}\nA`, `${common}\nB`, 1);
    expect(d.tooLarge).toBe(false);
  });
  it('refuses above 4,000,000 cells; 2,000 × 2,000 is still compared', () => {
    expect(DIFF_CELL_CAP).toBe(4_000_000);
    const a = Array.from({ length: 2000 }, (_, i) => `a${i}`).join('\n'), b = Array.from({ length: 2000 }, (_, i) => `b${i}`).join('\n');
    const at = lineDiff(a, b);
    expect(at.tooLarge).toBe(false);
    const over = lineDiff(`${a}\na-extra`, `${b}\nb-extra`);
    expect(over).toEqual({ tooLarge: true, cells: 2001 * 2001 });
  });
  it('the worst case inside the 32 KiB limit (16,384 × 16,384 one-character lines) is refused in < 50 ms', () => {
    const a = Array.from({ length: 16_384 }, (_, i) => (i % 2 ? 'a' : 'b')).join('\n');
    const b = Array.from({ length: 16_384 }, (_, i) => (i % 2 ? 'b' : 'a')).join('\n');
    const t = performance.now();
    const d = lineDiff(a, b);
    const ms = performance.now() - t;
    expect(d).toEqual({ tooLarge: true, cells: 16_384 * 16_384 });
    expect(ms).toBeLessThan(50);
  });
});

describe('field changes (§19.6 Fields)', () => {
  it('model a → b, tools + / −, params added / removed / changed (keys sorted)', () => {
    const f = fieldChanges(cfg({ tools: ['search_kb'], params: { temperature: 0.3, key: 'x' } }), cfg({ model: 'claude-opus-4-1', tools: ['lookup_order'], params: { temperature: 0.2, locale_fallback: 'en' } }));
    expect(f.model).toEqual({ from: 'claude-sonnet-4-5', to: 'claude-opus-4-1' });
    expect(f.tools).toEqual({ added: ['lookup_order'], removed: ['search_kb'] });
    expect(f.params).toEqual([{ key: 'key', kind: 'removed' }, { key: 'locale_fallback', kind: 'added', to: 'en' }, { key: 'temperature', kind: 'changed', from: 0.3, to: 0.2 }]);
    expect(noFieldChange(f)).toBe(false);
  });
  it('nothing changed: "Model, tools and params are unchanged." (a null param value is a value, not a removal)', () => {
    const f = fieldChanges(cfg({ params: { stop: null } }), cfg({ params: { stop: null } }));
    expect(noFieldChange(f)).toBe(true);
    expect(fieldChanges(cfg({ params: {} }), cfg({ params: { stop: null } })).params).toEqual([{ key: 'stop', kind: 'added', to: null }]);
  });
});
