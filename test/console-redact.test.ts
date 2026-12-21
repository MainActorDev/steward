/** Console stage 4.1 (plan 20261219T000000Z-butler-console-v1-phase-4, D4, D5, D17, K4, 11.2-2): the shared redaction
 *  contract `src/console/redact.ts`. Planted values are built at run time (never literal secrets in the repo). */

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { alnum, dash, hex, jwt, pem, plantedValues, upnum } from './helpers/planted-secrets.ts';
import {
  BUILTIN_PATTERNS, CREDENTIAL_VALUE_MAX, REDACT_MARGIN, REDACT_WINDOW, RedactError, cutText, findBuiltins, redactBuiltins, redactText, sanitizeText,
  type BuiltinClass,
} from '../src/console/redact.ts';

const INFO = { kind: 'tool.result', runId: 'r'.repeat(16), spanId: 's'.repeat(16) };
/** appends the Luhn check digit */
const withLuhn = (body: string): string => {
  for (let c = 0; c <= 9; c++) {
    const d = `${body}${c}`;
    let sum = 0;
    for (let i = 0; i < d.length; i++) { let n = d.charCodeAt(d.length - 1 - i) - 48; if (i % 2 === 1) { n *= 2; if (n > 9) n -= 9; } sum += n; }
    if (sum % 10 === 0) return d;
  }
  throw new Error('unreachable');
};

describe('built-in classes (D4)', () => {
  it('the catch list: 25 planted values, each redacted by the right class, nothing of the value left', () => {
    const planted = plantedValues();
    expect(planted).toHaveLength(25);
    for (const p of planted) {
      const r = redactText(p.text, INFO);
      expect(r.text, p.name).toContain(`[REDACTED:${p.cls}]`);
      expect(r.text.includes(p.secret), p.name).toBe(false);
      expect(r.redactions, p.name).toBeGreaterThanOrEqual(1);
    }
  });

  it('the false-positive list: every value of the p3 corpus (≥ 21,000) is unchanged', () => {
    const values = readFileSync(fileURLToPath(new URL('./fixtures/redact-good-values.txt', import.meta.url)), 'utf8').split('\n').filter((l) => l !== '');
    expect(values.length).toBeGreaterThanOrEqual(21_000);
    const changed = values.filter((g) => redactText(g, INFO).text !== g);
    expect(changed.slice(0, 5)).toEqual([]);
  });

  it('disclosed limit: about 1 in 10 random 16-digit numbers starting with 4 is redacted as a possible card (Luhn)', () => {
    let hit = 0;
    for (let i = 0; i < 20_000; i++) {
      const n = `4${Array.from(randomBytes(15), (b) => b % 10).join('')}`;
      if (redactText(n, INFO).text !== n) hit += 1;
    }
    expect(hit / 20_000).toBeGreaterThan(0.08);
    expect(hit / 20_000).toBeLessThan(0.12);
  });

  // ------------------------------------------------------------------------------------------- the window rule's premise
  const prefixClosed: Array<{ name: string; cls: BuiltinClass; long: () => string; min: number }> = [
    { name: 'PEM key', cls: 'private_key', long: () => pem(6000), min: 31 },
    { name: 'Bearer', cls: 'bearer', long: () => `Bearer${' '.repeat(16)}${alnum(6000)}`, min: 6 + 16 + 16 },
    { name: 'Basic', cls: 'bearer', long: () => `Basic ${alnum(6000)}==`, min: 6 + 16 },
    { name: 'sk-ant-', cls: 'api_key', long: () => ['sk', 'ant', alnum(6000)].join('-'), min: 27 },
    { name: 'sk_test_', cls: 'api_key', long: () => `sk_${'test'}_${alnum(6000)}`, min: 24 },
    { name: 'rk_live_', cls: 'api_key', long: () => `rk_${'live'}_${alnum(6000)}`, min: 24 },
    { name: 'ghs_', cls: 'api_key', long: () => `gh${'s'}_${alnum(6000)}`, min: 40 },
    { name: 'github_pat_', cls: 'api_key', long: () => `github${'_pat'}_${alnum(6000)}`, min: 51 },
    { name: 'xoxp-', cls: 'api_key', long: () => `xo${'xp'}-${alnum(6000)}`, min: 15 },
    { name: 'glpat-', cls: 'api_key', long: () => `gl${'pat'}-${alnum(6000)}`, min: 26 },
    { name: 'hf_', cls: 'api_key', long: () => `h${'f'}_${alnum(6000)}`, min: 33 },
    { name: 'JWT', cls: 'jwt', long: () => jwt(300, 6000, 400), min: 11 },
  ];
  it.each(prefixClosed)('$name: prefix-closed — cut at any point past its first $min characters, it still matches to the cut', ({ cls, long, min }) => {
    const full = long();
    expect(min).toBeLessThanOrEqual(REDACT_MARGIN);
    for (let cut = min; cut <= full.length; cut += cut < 200 ? 1 : 97) {
      const ms = findBuiltins(full.slice(0, cut));
      expect(ms[0], `cut ${cut}`).toMatchObject({ start: 0, end: cut, cls });
    }
  });

  const bounded: Array<{ name: string; cls: BuiltinClass; longest: () => string }> = [
    { name: 'AWS key', cls: 'api_key', longest: () => `AS${'IA'}${upnum(16)}` },
    { name: 'Google key', cls: 'api_key', longest: () => `AI${'za'}${alnum(35)}` },
    { name: 'npm token', cls: 'api_key', longest: () => `np${'m'}_${alnum(36)}` },
    { name: 'Steward key', cls: 'api_key', longest: () => `st${'w'}_${hex(8)}_${randomBytes(32).toString('base64url')}` },
    { name: 'quoted credential', cls: 'credential', longest: () => `"client_${'secret'}"${' '.repeat(16)}:${' '.repeat(16)}"${alnum(CREDENTIAL_VALUE_MAX)}"` },
    { name: 'env credential', cls: 'credential', longest: () => `${'A'.repeat(64)}PASS${'WORD'}${'B'.repeat(64)}=${alnum(CREDENTIAL_VALUE_MAX)}` },
    { name: 'card', cls: 'card', longest: () => withLuhn('411111111111111111').replace(/(\d)(?=\d)/g, '$1-') }, // 19 digits, 18 dashes
  ];
  it.each(bounded)('$name: bounded — its longest match is ≤ M = 4,096 code units', ({ cls, longest }) => {
    const s = longest();
    const ms = findBuiltins(s);
    expect(ms[0]).toMatchObject({ start: 0, cls });
    expect(ms[0]!.end - ms[0]!.start).toBeLessThanOrEqual(REDACT_MARGIN);
  });

  it('every built-in pattern is either bounded or covered by a prefix-closed case', () => {
    const classesWithPrefix = new Set(prefixClosed.map((p) => p.cls));
    for (const p of BUILTIN_PATTERNS) {
      if (!p.bounded) expect(classesWithPrefix.has(p.cls), p.cls).toBe(true);
      else expect(bounded.some((b) => b.cls === p.cls), p.cls).toBe(true);
    }
  });

  it('a credential value of 1,025 characters is not matched (the bound); 1,024 is', () => {
    const q = (n: number) => `"pass${'word'}": "${alnum(n)}"`;
    expect(redactText(q(CREDENTIAL_VALUE_MAX), INFO).text).toBe('[REDACTED:credential]');
    expect(redactText(q(CREDENTIAL_VALUE_MAX + 1), INFO).redactions).toBe(0);
    const e = (n: number) => `API_TO${'KEN'}=${alnum(n)}`;
    expect(redactText(e(CREDENTIAL_VALUE_MAX), INFO).text).toBe('[REDACTED:credential]');
    expect(redactText(e(CREDENTIAL_VALUE_MAX + 1), INFO).redactions).toBe(0);
  });

  it('adversarial inputs: each ≤ 5 ms per 72 KiB item', () => {
    const K72 = 72 * 1024;
    const fill = (unit: string): string => unit.repeat(Math.ceil(K72 / unit.length)).slice(0, K72 - 1) + ' ';
    const inputs: Record<string, string> = {
      words: fill('the model called tool with args 12 and result '),
      digits: fill('0123456789'),
      'BEGIN without END': fill(`${dash}BEGIN PRIV${'ATE'} KEY${dash}`),
      'Bearer + spaces': fill(`Bearer${' '.repeat(50)}`),
      'digits with dashes': fill('1-'),
      'password=" many': fill(`pass${'word'}="xxxxx`),
      'eyJ chains': fill(`eyJ${'a'.repeat(9)}.`),
      'eyJ- chains': fill('eyJ-'),
      'eyJ short payload chains': fill(`eyJ${'a'.repeat(8)}.eyJa.`),
      'sk- chains': fill('sk-'),
      'one long token run': `${'a'.repeat(K72 - 1)} `,
      'env lines': fill(`${'A'.repeat(70)}_TOKEN=\n`),
      'quote soup': fill(`"secret" : '`),
    };
    for (const [name, text] of Object.entries(inputs)) {
      const times: number[] = [];
      for (let i = 0; i < 5; i++) { const t0 = performance.now(); redactText(text, INFO); times.push(performance.now() - t0); }
      expect(Math.min(...times), name).toBeLessThanOrEqual(5);
    }
  });

  it('overlapping matches are merged: no tail of a longer match is left in the clear', () => {
    const key = ['sk', alnum(30)].join('-');
    const r = redactText(`Authorization: Bearer ${key}`, INFO);
    expect(r.text).toBe('Authorization: [REDACTED:bearer]');
    const ms = findBuiltins(`x Basic ${alnum(20)} y`);
    expect(ms).toHaveLength(1);
  });
});

describe('JSON-escaped text (tool-call arguments, tool args): one level of escapes undone', () => {
  it('every planted value inside a JSON string, after an escaped newline, is redacted with nothing of it left', () => {
    for (const v of plantedValues()) {
      const json = JSON.stringify({ note: `see below:\n${v.text}\nthanks` });
      const out = redactBuiltins(json).text;
      expect(out, v.name).not.toContain(JSON.stringify(v.secret).slice(1, -1));
      expect(out, v.name).toContain(`[REDACTED:${v.cls}]`);
    }
  });

  it('a quoted credential inside escaped quotes ({\\"password\\": \\"…\\"}) is redacted; the JSON around it survives', () => {
    const val = alnum(14);
    const json = JSON.stringify({ body: JSON.stringify({ password: val }) });
    const out = redactBuiltins(json).text;
    expect(out).not.toContain(val);
    expect(out.startsWith('{"body":"{')).toBe(true);
  });

  it('only two-character escapes are undone (the M bound holds); text without a backslash is searched once', () => {
    const key = ['sk', alnum(30)].join('-');
    expect(redactBuiltins(`x\\u0041${key}`).text).toContain(key); // \u0041 is not undone: the key stays glued (known limit)
    expect(redactBuiltins(`x\\n${key}`).text).toBe('x\\n[REDACTED:api_key]');
  });
});

describe('sanitise (D17)', () => {
  it('U+0000 and unpaired surrogates become U+FFFD, counted; paired surrogates (emoji) and the six characters \\u0000 as text stay', () => {
    expect(sanitizeText('a\u0000b')).toEqual({ text: 'a\uFFFDb', sanitized: 1 });
    expect(sanitizeText('x\uD83D')).toEqual({ text: 'x\uFFFD', sanitized: 1 });
    expect(sanitizeText('\uDE00y')).toEqual({ text: '\uFFFDy', sanitized: 1 });
    expect(sanitizeText('ok \uD83D\uDE00 \\u0000')).toEqual({ text: 'ok \uD83D\uDE00 \\u0000', sanitized: 0 });
  });

  it('a sanitised text is still redacted', () => {
    const key = ['sk', alnum(30)].join('-');
    const r = redactText(`\u0000${key}\uD800`, INFO);
    expect(r).toEqual({ text: '\uFFFD[REDACTED:api_key]\uFFFD', redactions: 1, sanitized: 2 });
  });
});

describe('the window rule (D5): redact first, then cut, nothing kept from the last M units of the window', () => {
  it('a text no longer than the window is redacted whole', () => {
    const t = `${'w '.repeat(1000)}${['sk', alnum(30)].join('-')}`;
    const r = redactBuiltins(t);
    expect(r.windowed).toBe(false);
    expect(r.text.endsWith('[REDACTED:api_key]')).toBe(true);
  });

  it('a longer text keeps input [0, W − M) plus markers that start there; a PEM key across W − M is a marker, not a fragment', () => {
    const key = pem(3000);
    const head = 'x'.repeat(REDACT_WINDOW - REDACT_MARGIN - 500);
    const r = redactBuiltins(`${head}\n${key}\n${'tail '.repeat(5000)}`);
    expect(r.windowed).toBe(true);
    expect(r.text).toBe(`${head}\n[REDACTED:private_key]`);
    const plain = redactBuiltins('y'.repeat(REDACT_WINDOW + 10));
    expect(plain.text.length).toBe(REDACT_WINDOW - REDACT_MARGIN);
  });

  it('a match that starts at or after W − M is dropped with the rest (no marker, no fragment)', () => {
    const key = ['sk', alnum(40)].join('-');
    const head = 'z'.repeat(REDACT_WINDOW - REDACT_MARGIN + 10);
    const r = redactBuiltins(`${head}${key}${'q'.repeat(10_000)}`);
    expect(r.text).toBe(head.slice(0, REDACT_WINDOW - REDACT_MARGIN));
  });

  it('the cut at W − M never splits a surrogate pair', () => {
    const t = `${'a'.repeat(REDACT_WINDOW - REDACT_MARGIN - 1)}\uD83D\uDE00${'b'.repeat(10_000)}`;
    const r = redactBuiltins(t);
    expect(r.text).toBe('a'.repeat(REDACT_WINDOW - REDACT_MARGIN - 1));
    expect(sanitizeText(r.text).sanitized).toBe(0);
  });
});

describe("the app's function (K4)", () => {
  it('runs after the built-ins (it cannot see or undo them)', () => {
    const key = ['sk', alnum(30)].join('-');
    let seen = '';
    const r = redactText(`k=${key} customer C-123456`, INFO, (t) => { seen = t; return t.replace(/C-\d{6}/g, '[REDACTED:app]'); });
    expect(seen).toBe('k=[REDACTED:api_key] customer C-123456');
    expect(r.text).toBe('k=[REDACTED:api_key] customer [REDACTED:app]');
  });

  it('a throw or a non-string answer is a RedactError that never carries the text', () => {
    const secret = `secret-${alnum(20)}`;
    expect(() => redactText(secret, INFO, () => { throw new Error(`bad ${secret}`); })).toThrow(RedactError);
    try { redactText(secret, INFO, () => { throw new Error(`bad ${secret}`); }); } catch (err) { expect(String(err)).not.toContain(secret); }
    expect(() => redactText(secret, INFO, (() => 42) as unknown as (t: string) => string)).toThrow(/returned number/);
    expect(() => redactText(secret, INFO, (() => null) as unknown as (t: string) => string)).toThrow(/returned null/);
  });

  it("its answer is sanitised again", () => {
    expect(redactText('ok', INFO, () => 'a\u0000')).toEqual({ text: 'a\uFFFD', redactions: 0, sanitized: 1 });
  });
});

describe('cutText (K5 size cut)', () => {
  it('cuts on a code-point boundary', () => {
    expect(cutText('ab\uD83D\uDE00cd', 3)).toBe('ab');
  });

  it('never ends inside a marker: a cut inside one moves to its start', () => {
    const t = `${'x'.repeat(10)}[REDACTED:api_key]${'y'.repeat(10)}`;
    for (let at = 11; at < 28; at++) expect(cutText(t, at)).toBe('x'.repeat(10));
    expect(cutText(t, 28)).toBe(`${'x'.repeat(10)}[REDACTED:api_key]`);
  });

  it('backs off to the last whitespace within 256 code units, not further', () => {
    expect(cutText(`aaa bbbbbbbb`, 9)).toBe('aaa');
    const far = `aaa ${'b'.repeat(300)}`;
    expect(cutText(far, 300)).toBe(far.slice(0, 300));
  });
});
