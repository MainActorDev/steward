/** The version body check (phase-7 plan D1, D2, D18; §13 done-when 7, 7b, 13), before any SQL:
 *  - D1 shape and limits in the units that are stored: UTF-8 bytes for the prompt, params and the whole canonical text;
 *    code points for model, tool names, param keys and values, and the note (500 emoji pass, 501 fail);
 *  - U+0000 and lone surrogates in any key or string → `AGENT_VERSION_INVALID` naming the path only;
 *  - D2: a built-in secret class in any string → `AGENT_VERSION_SECRET` naming path + class only; a `params` key is
 *    named by position (`config.params[n] (key)`), never by its text;
 *  - D18: the canonical text (D1 key order, params keys sorted) and its sha256/bytes; params order does not change it. */

import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { plantedValues } from '../../../test/helpers/planted-secrets.ts';
import { HttpProblem } from '../src/http/problem.ts';
import { validateVersionBody } from '../src/agents/validate.ts';

const base = () => ({ systemPrompt: 'You answer support questions.', model: 'gpt-x', tools: ['search', 'lookup'], params: { temperature: 0.2, mode: 'short', strict: true, seed: null } });

function refusal(body: unknown): HttpProblem {
  try { validateVersionBody(body); } catch (e) { if (e instanceof HttpProblem) return e; throw e; }
  throw new Error('accepted');
}

describe('validateVersionBody: accepted shapes and the canonical text', () => {
  it('canonical text: D1 key order, params keys sorted; sha256 and UTF-8 bytes of that text', () => {
    const v = validateVersionBody({ config: base(), note: 'first' });
    const text = '{"systemPrompt":"You answer support questions.","model":"gpt-x","tools":["search","lookup"],"params":{"mode":"short","seed":null,"strict":true,"temperature":0.2}}';
    expect(v.canonical).toBe(text);
    expect(v.sha256).toBe(createHash('sha256').update(text).digest('hex'));
    expect(v.bytes).toBe(Buffer.byteLength(text));
    expect(v.note).toBe('first');
    expect(v.config).toEqual(JSON.parse(text));
  });

  it('D18: the same config with params (and top-level keys) in another order has the same hash', () => {
    const a = validateVersionBody({ config: base() });
    const b = validateVersionBody({ config: { params: { seed: null, strict: true, temperature: 0.2, mode: 'short' }, tools: ['search', 'lookup'], model: 'gpt-x', systemPrompt: 'You answer support questions.' } });
    expect(b.sha256).toBe(a.sha256);
    expect(b.canonical).toBe(a.canonical);
    expect(a.note).toBeNull();
  });

  it('limits at the edge pass: a 32 KiB prompt, 128 tools, 200-code-point model, 500-emoji note, 1,000-code-point param value', () => {
    const v = validateVersionBody({
      config: { systemPrompt: 'é'.repeat(16_384), model: '😀'.repeat(200), tools: Array.from({ length: 128 }, (_, i) => `t${i}`), params: { k: '😀'.repeat(1_000) } },
      note: '😀'.repeat(500),
    });
    expect(v.note).toBe('😀'.repeat(500));
    expect(validateVersionBody({ config: { ...base(), tools: [], params: {} } }).config.tools).toEqual([]);
  });

  it('a __proto__ params key stays a plain key', () => {
    const v = validateVersionBody(JSON.parse('{"config":{"systemPrompt":"p","model":"m","tools":[],"params":{"__proto__":"x"}}}'));
    expect(Object.keys(v.config.params)).toEqual(['__proto__']);
    expect(Object.getPrototypeOf(v.config.params)).toBe(Object.prototype);
  });
});

describe('validateVersionBody: refusals name the path only', () => {
  const cases: Array<[string, unknown, string]> = [
    ['not an object', 'x', 'body'],
    ['unknown body key (not named)', { config: base(), extra: 1 }, 'body'],
    ['no config', {}, 'config'],
    ['unknown config key (not named)', { config: { ...base(), temperature: 1 } }, 'config'],
    ['missing model', { config: { systemPrompt: 'p', tools: [], params: {} } }, 'config.model'],
    ['prompt over 32 KiB (bytes)', { config: { ...base(), systemPrompt: 'é'.repeat(16_385) } }, 'config.systemPrompt'],
    ['empty model', { config: { ...base(), model: '' } }, 'config.model'],
    ['model of 201 code points', { config: { ...base(), model: 'a'.repeat(201) } }, 'config.model'],
    ['129 tools', { config: { ...base(), tools: Array.from({ length: 129 }, (_, i) => `t${i}`) } }, 'config.tools'],
    ['duplicate tool', { config: { ...base(), tools: ['a', 'a'] } }, 'config.tools[1]'],
    ['empty tool name', { config: { ...base(), tools: ['a', ''] } }, 'config.tools[1]'],
    ['tool of 129 code points', { config: { ...base(), tools: ['x'.repeat(129)] } }, 'config.tools[0]'],
    ['non-string tool', { config: { ...base(), tools: [1] } }, 'config.tools[0]'],
    ['nested param', { config: { ...base(), params: { a: 1, b: { c: 1 } } } }, 'config.params[1]'],
    ['array param', { config: { ...base(), params: { a: [1] } } }, 'config.params[0]'],
    ['param key over 64', { config: { ...base(), params: { ['k'.repeat(65)]: 1 } } }, 'config.params[0] (key)'],
    ['empty param key', { config: { ...base(), params: { '': 1 } } }, 'config.params[0] (key)'],
    ['param string over 1,000', { config: { ...base(), params: { a: 'x'.repeat(1_001) } } }, 'config.params[0]'],
    ['params over 4 KiB', { config: { ...base(), params: Object.fromEntries(Array.from({ length: 5 }, (_, i) => [`k${i}`, 'x'.repeat(900)])) } }, 'config.params'],
    ['note of 501 emoji (code points)', { config: base(), note: '😀'.repeat(501) }, 'note'],
    ['empty note', { config: base(), note: '' }, 'note'],
    ['non-string note', { config: base(), note: 5 }, 'note'],
    ['U+0000 in the prompt', { config: { ...base(), systemPrompt: 'a\u0000b' } }, 'config.systemPrompt'],
    ['lone surrogate in the prompt', { config: { ...base(), systemPrompt: 'a\uD800b' } }, 'config.systemPrompt'],
    ['U+0000 in a tool name', { config: { ...base(), tools: ['ok', 'a\u0000'] } }, 'config.tools[1]'],
    ['lone surrogate in a param key', { config: { ...base(), params: { ok: 1, ['k\uDC00']: 1 } } }, 'config.params[1] (key)'],
    ['U+0000 in a param value', { config: { ...base(), params: { a: 'x\u0000' } } }, 'config.params[0]'],
    ['U+0000 in the note', { config: base(), note: 'n\u0000' }, 'note'],
  ];
  for (const [name, body, path] of cases) {
    it(`${name} → 400 AGENT_VERSION_INVALID naming ${path}`, () => {
      const p = refusal(body);
      expect(p.status).toBe(400);
      expect(p.code).toBe('AGENT_VERSION_INVALID');
      expect(p.message.startsWith(`${path}: `), p.message).toBe(true);
    });
  }

  it('the whole canonical text over 64 KiB → config (each part within its own limit)', () => {
    // 32 KiB prompt + 128 tools × 128 code points of 3-byte characters (~48 KiB) > 64 KiB
    const p = refusal({ config: { ...base(), systemPrompt: 'a'.repeat(32_768), tools: Array.from({ length: 128 }, (_, i) => `${i}`.padEnd(128, '€')) } });
    expect(p.code).toBe('AGENT_VERSION_INVALID');
    expect(p.message).toMatch(/^config: /);
  });

  it('an invalid value is never echoed (the prompt text and a long param value are absent from the message)', () => {
    const p = refusal({ config: { ...base(), systemPrompt: 'SECRETPROMPT\u0000', params: { a: 'LONGVALUE'.repeat(200) } } });
    expect(p.message).not.toMatch(/SECRETPROMPT|LONGVALUE/);
  });
});

describe('validateVersionBody: D2 secret refusal names path + class only', () => {
  for (const s of plantedValues()) {
    it(`${s.name} in the prompt, a tool name, a param value and the note → AGENT_VERSION_SECRET (${s.cls}), value absent`, () => {
      const where: Array<[string, unknown]> = [
        // on its own line inside the prompt: the credential class (`NAME=value`) matches a whole line only (the plan's
        // "guard, not a guarantee": `Use this: NAME=value` mid-line is not one of the built-in classes)
        ['config.systemPrompt', { config: { ...base(), systemPrompt: `Use this:\n${s.text}\nthanks` } }],
        ['config.params[0]', { config: { ...base(), params: { a: s.text.slice(0, 1_000) } } }],
        ['note', { config: base(), note: s.text.slice(0, 500) }],
      ];
      // a tool name is ≤ 128 code points; only values that fit are planted there
      if ([...s.text].length <= 128) where.push(['config.tools[1]', { config: { ...base(), tools: ['ok', s.text] } }]);
      for (const [path, body] of where) {
        const p = refusal(body);
        expect(p.code, path).toBe('AGENT_VERSION_SECRET');
        expect(p.status).toBe(400);
        expect(p.message, path).toContain(`${path} (${s.cls})`);
        expect(p.message, path).not.toContain(s.secret);
        expect(JSON.stringify(p.body), path).not.toContain(s.secret.slice(0, 16));
      }
    });
  }

  it('a secret-shaped params key → config.params[n] (key); the key text is not in the answer (r3 V6)', () => {
    const key = ['sk', 'proj', 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8S9t0'].join('-').slice(0, 64);
    const p = refusal({ config: { ...base(), params: { a: 1, b: 2, c: 3, [key]: 'x' } } });
    expect(p.code).toBe('AGENT_VERSION_SECRET');
    expect(p.message).toContain('config.params[3] (key) (api_key)');
    expect(JSON.stringify(p.body)).not.toContain(key.slice(0, 12));
  });

  it('shape errors are reported before secrets (one answer, never both)', () => {
    const sk = ['sk', 'A'.repeat(48)].join('-');
    expect(refusal({ config: { ...base(), systemPrompt: sk, model: '' } }).code).toBe('AGENT_VERSION_INVALID');
  });
});
