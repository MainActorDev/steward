/** Console phase 9, stage 9.1 (§6.5 V13): `parseLiteLLMPrices` reads an untrusted LiteLLM price file. The tables below
 *  come from research/20261224-console-phase9-premises/r3/out/r3-q6-depth-import.v24.*.txt (b): the same file there kept
 *  `__proto__` and `constructor` in a Map; the approved plan refuses those names too. */

import { describe, expect, it } from 'vitest';
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { promisify } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  parseLiteLLMPrices, LiteLLMImportError, LITELLM_MAX_MODELS, LITELLM_MODEL_NAME_MAX, PRICE_PER_MTOK_MAX,
} from '@mainactordev/steward/telemetry/pricing';
import * as index from '../src/index.ts';
import { importLiteLLMPrices } from '../src/telemetry/prices-import.ts';
import type { Registry } from '../src/provider/router.ts';

const run = promisify(execFile);
const PARSER = pathToFileURL(fileURLToPath(new URL('../src/telemetry/prices-litellm.ts', import.meta.url))).href;
const ok = { input_cost_per_token: 2.5e-6, output_cost_per_token: 1e-5 };

/** r3-q6 (b): the probe's file, byte for byte */
const R3_Q6_FILE = '{"gpt-x":{"input_cost_per_token":2.5e-6,"output_cost_per_token":1e-5},"__proto__":{"input_cost_per_token":1,"output_cost_per_token":1,"polluted":true},"constructor":{"input_cost_per_token":1,"output_cost_per_token":1},"neg":{"input_cost_per_token":-1,"output_cost_per_token":1},"huge":{"input_cost_per_token":1e400,"output_cost_per_token":1},"' + 'm'.repeat(201) + '":{"input_cost_per_token":1,"output_cost_per_token":1}}';

const errorOf = (fn: () => unknown): LiteLLMImportError => {
  try { fn(); } catch (e) { if (e instanceof LiteLLMImportError) return e; throw e; }
  throw new Error('expected LiteLLMImportError');
};

describe('parseLiteLLMPrices (V13)', () => {
  it('r3-q6 (b): keeps gpt-x only, skips __proto__, constructor, a negative, an Infinity and a 201-character name; no prototype pollution', () => {
    const raw: unknown = JSON.parse(R3_Q6_FILE);
    const r = parseLiteLLMPrices(raw);
    expect(r.table).toBeInstanceOf(Map);
    expect([...r.table.keys()]).toEqual(['gpt-x']);
    expect(r.table.get('gpt-x')).toEqual({ inputPerMTok: 2.5, outputPerMTok: 10 });
    expect(r.skipped).toBe(5);
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
    expect(Object.getPrototypeOf(r.table)).toBe(Map.prototype);
  });

  it('a table is a Map: a name like hasOwnProperty or toString is an ordinary model name', () => {
    const r = parseLiteLLMPrices(JSON.parse('{"hasOwnProperty":{"input_cost_per_token":1e-6,"output_cost_per_token":2e-6},"toString":{"input_cost_per_token":0,"output_cost_per_token":0}}'));
    expect(r.table.get('hasOwnProperty')).toEqual({ inputPerMTok: 1, outputPerMTok: 2 });
    expect(r.table.get('toString')).toEqual({ inputPerMTok: 0, outputPerMTok: 0 });
    expect(r.skipped).toBe(0);
  });

  it.each([
    ['__proto__'], ['constructor'], ['prototype'], [''], ['gpt\u0000x'], ['gpt\nx'], ['gpt\u007fx'], ['gpt\u0085x'], ['m'.repeat(201)], ['😀'.repeat(201)],
  ])('refuses the name %j', (name) => {
    const raw = JSON.parse(JSON.stringify({ [name]: ok, keep: ok }));
    const r = parseLiteLLMPrices(raw);
    expect([...r.table.keys()]).toEqual(['keep']);
    expect(r.skipped).toBe(1);
  });

  it('names are counted in code points: 200 characters or 200 emoji are kept, 201 are not', () => {
    expect(LITELLM_MODEL_NAME_MAX).toBe(200);
    const names = ['m'.repeat(200), '😀'.repeat(200), 'é'.repeat(200), 'openai/' + 'x'.repeat(193)];
    const r = parseLiteLLMPrices(Object.fromEntries(names.map((n) => [n, ok])));
    expect([...r.table.keys()]).toEqual(names);
    expect(parseLiteLLMPrices({ ['😀'.repeat(201)]: ok }).skipped).toBe(1);
    expect(parseLiteLLMPrices({ ['m'.repeat(401)]: ok }).skipped).toBe(1);
  });

  it.each([
    ['negative input', { ...ok, input_cost_per_token: -1e-6 }],
    ['negative output', { ...ok, output_cost_per_token: -0.0001 }],
    ['Infinity (1e400 in the file)', { ...ok, input_cost_per_token: Infinity }],
    ['-Infinity', { ...ok, output_cost_per_token: -Infinity }],
    ['NaN', { ...ok, input_cost_per_token: NaN }],
    ['a numeric string', { ...ok, input_cost_per_token: '2.5e-6' }],
    ['missing input', { output_cost_per_token: 1e-5 }],
    ['missing output', { input_cost_per_token: 1e-5 }],
    ['null input', { ...ok, input_cost_per_token: null }],
    ['above 1,000,000 USD per MTok', { ...ok, output_cost_per_token: 1.000001 }],
    ['a finite value whose per-MTok conversion overflows', { ...ok, input_cost_per_token: 1e300 }],
    ['a negative cache read', { ...ok, cache_read_input_token_cost: -1e-7 }],
    ['an Infinity cache write', { ...ok, cache_creation_input_token_cost: Infinity }],
    ['a string cache read', { ...ok, cache_read_input_token_cost: '1e-7' }],
    ['an entry that is not an object', 'gpt-x'],
    ['an entry that is an array', [1, 2]],
    ['an entry that is null', null],
  ])('skips an entry with %s', (_label, entry) => {
    const r = parseLiteLLMPrices({ bad: entry, good: ok });
    expect([...r.table.keys()]).toEqual(['good']);
    expect(r.skipped).toBe(1);
  });

  it('keeps 0 and exactly 1,000,000 USD per MTok; cache prices absent or null are left out, present ones converted', () => {
    expect(PRICE_PER_MTOK_MAX).toBe(1_000_000);
    const r = parseLiteLLMPrices({
      free: { input_cost_per_token: 0, output_cost_per_token: -0 },
      max: { input_cost_per_token: 1, output_cost_per_token: 1 },
      nullCache: { ...ok, cache_read_input_token_cost: null, cache_creation_input_token_cost: null },
      cached: { ...ok, cache_read_input_token_cost: 3e-7, cache_creation_input_token_cost: 3.75e-6 },
    });
    expect(r.skipped).toBe(0);
    expect(r.table.get('free')).toEqual({ inputPerMTok: 0, outputPerMTok: 0 });
    expect(Object.is(r.table.get('free')!.outputPerMTok, 0)).toBe(true); // -0 in the file is stored as 0
    expect(r.table.get('max')).toEqual({ inputPerMTok: 1_000_000, outputPerMTok: 1_000_000 });
    expect(r.table.get('nullCache')).toEqual({ inputPerMTok: 2.5, outputPerMTok: 10 });
    expect(r.table.get('cached')).toEqual({ inputPerMTok: 2.5, outputPerMTok: 10, cacheReadPerMTok: 0.3, cacheWritePerMTok: 3.75 });
  });

  it('converts per-token prices without float dust (8e-7 → 0.8, not 0.7999999999999999)', () => {
    expect(8e-7 * 1e6).not.toBe(0.8);
    expect(1e-7 * 1e6).not.toBe(0.1);
    const r = parseLiteLLMPrices({ a: { input_cost_per_token: 8e-7, output_cost_per_token: 1.5e-5, cache_read_input_token_cost: 1e-7 } });
    expect(r.table.get('a')).toEqual({ inputPerMTok: 0.8, outputPerMTok: 15, cacheReadPerMTok: 0.1 });
  });

  it('keeps LiteLLM fields it does not use out of the price (no extra keys)', () => {
    const r = parseLiteLLMPrices({ a: { ...ok, max_tokens: 8192, litellm_provider: 'openai', mode: 'chat', polluted: true } });
    expect(Object.keys(r.table.get('a')!)).toEqual(['inputPerMTok', 'outputPerMTok']);
  });

  it('30,000 models are parsed; 10,001 refuse the whole file with IMPORT_TOO_MANY before any entry is read', () => {
    expect(LITELLM_MAX_MODELS).toBe(30_000);
    const many = (n: number): Record<string, unknown> => Object.fromEntries(Array.from({ length: n }, (_, i) => [`m-${i}`, ok]));
    expect(parseLiteLLMPrices(many(30_000)).table.size).toBe(30_000);
    let reads = 0;
    const tooMany = new Proxy(many(30_001), { get: (t, k) => { reads++; return Reflect.get(t, k); } });
    const e = errorOf(() => parseLiteLLMPrices(tooMany));
    expect(e.code).toBe('IMPORT_TOO_MANY');
    expect(e.message).toBe('too many models in one file (max 30000)');
    expect(reads).toBe(0);
    // refused entries count toward the cap too: the cap bounds the work, not the result
    const junk = Object.fromEntries(Array.from({ length: 30_001 }, (_, i) => [`m-${i}`, null]));
    expect(errorOf(() => parseLiteLLMPrices(junk)).code).toBe('IMPORT_TOO_MANY');
  });

  it.each([[null], [[]], ['{}'], [42], [undefined], [true]])('refuses a file that is not a JSON object (%j) with IMPORT_INVALID', (v) => {
    const e = errorOf(() => parseLiteLLMPrices(v));
    expect(e.code).toBe('IMPORT_INVALID');
    expect(e.name).toBe('LiteLLMImportError');
  });

  it('an empty file or one with no usable prices is not an error: an empty table and the skipped count', () => {
    expect(parseLiteLLMPrices({})).toEqual({ table: new Map(), skipped: 0 });
    const r = parseLiteLLMPrices({ sample_spec: { input_cost_per_token: 'see docs', output_cost_per_token: 'see docs' }, img: { input_cost_per_pixel: 1e-8 } });
    expect(r.table.size).toBe(0);
    expect(r.skipped).toBe(2);
  });

  it('error messages never quote a name or a value from the file', () => {
    const name = 'secret-model-name-' + 'z'.repeat(20);
    const big = Object.fromEntries(Array.from({ length: 30_001 }, (_, i) => [`${name}-${i}`, ok]));
    expect(errorOf(() => parseLiteLLMPrices(big)).message).not.toContain(name);
    expect(errorOf(() => parseLiteLLMPrices([name])).message).not.toContain(name);
  });

  it('is exported from the package index as the same objects', () => {
    expect(index.parseLiteLLMPrices).toBe(parseLiteLLMPrices);
    expect(index.LiteLLMImportError).toBe(LiteLLMImportError);
  });

  it('plain node (no tsx) loads the parser and applies the rules', async () => {
    const env = { ...process.env };
    delete env['NODE_OPTIONS'];
    const script = `
      const m = await import(${JSON.stringify(PARSER)});
      const r = m.parseLiteLLMPrices(JSON.parse(${JSON.stringify(R3_Q6_FILE)}));
      let code = null;
      try { m.parseLiteLLMPrices(Object.fromEntries(Array.from({ length: 30001 }, (_, i) => ['m' + i, {}]))); } catch (e) { code = [e.name, e.code, e instanceof m.LiteLLMImportError]; }
      console.log(JSON.stringify({ keys: [...r.table.keys()], skipped: r.skipped, isMap: r.table instanceof Map, polluted: ({}).polluted ?? null, code }));`;
    const { stdout } = await run(process.execPath, ['--input-type=module', '--no-warnings', '-e', script], { env, timeout: 15_000 });
    expect(JSON.parse(stdout.trim())).toEqual({ keys: ['gpt-x'], skipped: 5, isMap: true, polluted: null, code: ['LiteLLMImportError', 'IMPORT_TOO_MANY', true] });
  });
});

describe('a synthetic LiteLLM-shaped file (test/fixtures/litellm-sample.json)', () => {
  // SYNTHETIC: invented model names (`example-*`) and invented prices in the field layout of LiteLLM's
  // `model_prices_and_context_window.json` (token, cache, batch and tiered prices, a `sample_spec`-style documentation
  // entry priced 0, an alias entry, per-second / per-character / per-image / per-pixel pricing). No entry is copied from
  // LiteLLM's file: its licence reports NOASSERTION and Steward ships none of that data. The real file's numbers
  // (7,774 entries; 5,321 kept, 2,453 skipped) are a scratch probe recorded in the plan's V13 row.
  const sample = JSON.parse(readFileSync(fileURLToPath(new URL('./fixtures/litellm-sample.json', import.meta.url)), 'utf8')) as Record<string, unknown>;

  it('keeps the 13 token-priced models with their cache prices, converted per million tokens', () => {
    const r = parseLiteLLMPrices(sample);
    expect(Object.keys(sample)).toHaveLength(21);
    expect(Object.keys(sample).filter((k) => k !== 'sample_spec').every((k) => k.includes('example-'))).toBe(true);
    expect(Object.fromEntries(r.table)).toEqual({
      'example-chat-1': { inputPerMTok: 1, outputPerMTok: 2, cacheReadPerMTok: 0.1 },
      'example-chat-1-mini': { inputPerMTok: 0.1, outputPerMTok: 0.2, cacheReadPerMTok: 0.01 },
      'example-reasoning-1': { inputPerMTok: 4, outputPerMTok: 8, cacheReadPerMTok: 0.4 },
      'example-cloud/example-chat-1': { inputPerMTok: 1, outputPerMTok: 2, cacheReadPerMTok: 0.1 },
      'example-chat-2': { inputPerMTok: 3, outputPerMTok: 6, cacheReadPerMTok: 0.3, cacheWritePerMTok: 3.3 },
      'example-tiered/example-chat-3': { inputPerMTok: 5, outputPerMTok: 10, cacheReadPerMTok: 0.5 },
      'example-tiered/example-chat-3-flash': { inputPerMTok: 0.7, outputPerMTok: 1.4, cacheReadPerMTok: 0.07 },
      'example-budget/example-chat-4': { inputPerMTok: 0.8, outputPerMTok: 1.6, cacheReadPerMTok: 0.08, cacheWritePerMTok: 0 },
      'example-router/example-budget/example-chat-5': { inputPerMTok: 0.9, outputPerMTok: 1.8, cacheReadPerMTok: 0.09 },
      'example-code-1': { inputPerMTok: 0.6, outputPerMTok: 1.2, cacheReadPerMTok: 0.06 },
      'example-embed-1': { inputPerMTok: 0.01, outputPerMTok: 0 },
      'example-rerank-1': { inputPerMTok: 0, outputPerMTok: 0 },
      'example-moderation-1': { inputPerMTok: 0, outputPerMTok: 0 },
    });
  });

  it('skips 8: sample_spec (priced 0, not a model), an alias entry, per-second / per-character / per-image / per-pixel pricing', () => {
    const r = parseLiteLLMPrices(sample);
    expect(r.skipped).toBe(8);
    expect(Object.keys(sample).filter((k) => !r.table.has(k))).toEqual([
      'sample_spec', 'example-alias-latest', 'example-transcribe-1', 'example-speech-1', 'example-image-1',
      'example-embed-video-1', '1024-x-1024/50-steps/example-pixel-1', 'example-cloud/example-realtime-audio-1',
    ]);
    // sample_spec is priced 0 like the real file's: only its name keeps it out
    expect(sample['sample_spec']).toMatchObject({ input_cost_per_token: 0, output_cost_per_token: 0 });
    expect(parseLiteLLMPrices({ sample_spec_x: sample['sample_spec'] }).table.get('sample_spec_x')).toEqual({ inputPerMTok: 0, outputPerMTok: 0 });
  });
});

describe('importLiteLLMPrices re-uses the parser (the steward-prices CLI)', () => {
  const registry = {
    providers: [{ id: 'oa', kind: 'openai', baseUrl: 'http://127.0.0.1:1', apiKeyEnv: 'X' }],
    models: [
      { id: 'a', provider: 'oa', model: 'gpt-x' },
      { id: 'b', provider: 'oa', model: 'constructor' },
      { id: 'c', provider: 'oa', model: 'GPT-Y' },
      { id: 'd', provider: 'oa', model: 'gpt-z' },
    ],
  } as unknown as Registry;

  it('never matches a refused entry: a refused exact name falls through to the next candidate key', () => {
    const imp = importLiteLLMPrices({
      'gpt-x': ok, constructor: ok, 'gpt-y': { input_cost_per_token: 1e-6, output_cost_per_token: 2e-6 },
      'gpt-z': { ...ok, input_cost_per_token: -1 }, 'openai/gpt-z': { input_cost_per_token: 4e-6, output_cost_per_token: 8e-6 },
    }, registry);
    expect(imp.matched.map((m) => [m.modelId, m.key, m.pricing.inputPerMTok])).toEqual([['a', 'gpt-x', 2.5], ['c', 'gpt-y', 1], ['d', 'openai/gpt-z', 4]]);
    expect(imp.unmatched.map((u) => u.modelId)).toEqual(['b']);
  });

  it('a matched price is a copy: editing it never changes another match', () => {
    const imp = importLiteLLMPrices({ 'gpt-x': ok }, { ...registry, models: [registry.models[0]!, { id: 'a2', provider: 'oa', model: 'gpt-x' }] } as unknown as Registry);
    imp.matched[0]!.pricing.inputPerMTok = 99;
    expect(imp.matched[1]!.pricing.inputPerMTok).toBe(2.5);
  });

  it('a file over the model cap throws IMPORT_TOO_MANY', () => {
    const big = Object.fromEntries(Array.from({ length: 30_001 }, (_, i) => [`m-${i}`, ok]));
    expect(errorOf(() => importLiteLLMPrices(big, registry)).code).toBe('IMPORT_TOO_MANY');
  });
});
