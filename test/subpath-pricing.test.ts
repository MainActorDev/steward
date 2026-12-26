/** Console phase 9, stage 9.1 (plan 20261224T143000Z-butler-console-v1-phase-9, §6.2, §5.1 D7): the Console server
 *  reaches SDK values only through `package.json` subpaths (E13). This stage publishes `./telemetry/pricing` (the cost
 *  formula and rounding the OTLP receiver prices with, and the LiteLLM parser) and `./telemetry/otel-names`, and adds
 *  `isCostUsd` to the existing `./telemetry/events` subpath. Each subpath must hand out the SAME objects as the package
 *  index, load under plain `node` (erasable TS, no tsx), and reach at run time only its own allowed files: no loop,
 *  provider, sink, `node:` builtin or package. `import type` lines are erased by type stripping, so they are listed
 *  separately and may only point at type-only modules. */

import { describe, expect, it } from 'vitest';
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { z } from 'zod';
import * as pricingSub from '@mainactordev/steward/telemetry/pricing';
import * as namesSub from '@mainactordev/steward/telemetry/otel-names';
import * as eventsSub from '@mainactordev/steward/telemetry/events';
import * as index from '../src/index.ts';
import * as litellmModule from '../src/telemetry/prices-litellm.ts';

const run = promisify(execFile);
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const file = (p: string): string => join(ROOT, ...p.split('/'));

/** Every module specifier a file imports or re-exports, split into runtime and type-only (`import type` / `export type`). */
function specifiers(path: string): { runtime: string[]; typeOnly: string[] } {
  const src = readFileSync(path, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const runtime: string[] = [];
  const typeOnly: string[] = [];
  for (const m of src.matchAll(/(?:^|\n)\s*(import|export)\s+(type\s+)?[^'"`;]*?\bfrom\s*['"]([^'"]+)['"]/g)) (m[2] ? typeOnly : runtime).push(m[3]!);
  for (const m of src.matchAll(/(?:^|\n)\s*import\s*['"]([^'"]+)['"]/g)) runtime.push(m[1]!);
  for (const m of src.matchAll(/\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g)) runtime.push(m[1]!);
  return { runtime, typeOnly };
}

/** the files plain `node` loads from `entry` (runtime imports only), any non-relative import, and the type-only targets */
function walk(entry: string): { files: string[]; bad: string[]; typeTargets: string[] } {
  const seen = new Set<string>();
  const bad: string[] = [];
  const typeTargets = new Set<string>();
  const visit = (f: string): void => {
    if (seen.has(f)) return;
    seen.add(f);
    const { runtime, typeOnly } = specifiers(f);
    for (const spec of runtime) {
      if (!spec.startsWith('.')) { bad.push(`${relative(ROOT, f)} imports ${spec}`); continue; }
      visit(resolve(dirname(f), spec));
    }
    for (const spec of typeOnly) typeTargets.add(spec.startsWith('.') ? relative(ROOT, resolve(dirname(f), spec)) : spec);
  };
  visit(entry);
  const files = [...seen].map((f) => relative(ROOT, f)).sort();
  return { files, bad, typeTargets: [...typeTargets].filter((t) => !files.includes(t)).sort() };
}

/** r3-q1 (research/20261224-console-phase9-premises/r3/out): the released `/v1/events` cost rule vs the helper, 13 values,
 *  identical on Node 24.12 and 24.24. `null` is the unpriced case (the schema's `.nullable()`), not a cost. */
const R3_Q1: Array<[string, unknown, boolean | 'n/a']> = [
  ['0.0012', 0.0012, true], ['0', 0, true], ['-0', -0, true], ['-0.0001', -0.0001, false], ['-1e300', -1e300, false],
  ['NaN', NaN, false], ['Infinity', Infinity, false], ['-Infinity', -Infinity, false], ['1e300', 1e300, true],
  ['Number.MAX_VALUE', Number.MAX_VALUE, true], ['5e-324', 5e-324, true], ['"0.5" (string)', '0.5', false], ['null', null, 'n/a'],
];

describe('subpath exports (E13)', () => {
  it('package.json exports ./telemetry/pricing and ./telemetry/otel-names next to the released subpaths', () => {
    const pkg = JSON.parse(readFileSync(file('package.json'), 'utf8')) as { exports: Record<string, string> };
    expect(pkg.exports).toMatchObject({
      '.': './src/index.ts',
      './telemetry/events': './src/telemetry/events.ts',
      './telemetry/hooks': './src/telemetry/hooks.ts',
      './telemetry/pricing': './src/telemetry/pricing.ts',
      './telemetry/otel-names': './src/telemetry/otel-names.ts',
      './console/redact': './src/console/redact.ts',
      './console/eval-contract': './src/console/eval-contract.ts',
    });
  });

  it('each subpath hands out the same objects as the package index', () => {
    for (const k of ['costOf', 'normalizeUsage', 'pricingFor', 'parseLiteLLMPrices', 'LiteLLMImportError', 'LITELLM_MAX_MODELS', 'LITELLM_MODEL_NAME_MAX', 'PRICE_PER_MTOK_MAX'] as const) expect(pricingSub[k], k).toBe(index[k]);
    // the subpath re-exports the parser module's own objects (not a wrapper that the index would then copy too)
    for (const k of ['parseLiteLLMPrices', 'LiteLLMImportError', 'LITELLM_MAX_MODELS', 'LITELLM_MODEL_NAME_MAX', 'PRICE_PER_MTOK_MAX'] as const) expect(pricingSub[k], k).toBe(litellmModule[k]);
    expect(namesSub.OTEL).toBe(index.OTEL);
    expect(namesSub.OPERATION).toBe(index.OPERATION);
    expect(eventsSub.isCostUsd).toBe(index.isCostUsd);
    expect(eventsSub.budgetDenyNote).toBe(index.budgetDenyNote);
    expect(eventsSub.TELEMETRY_SCHEMA_VERSION).toBe(index.TELEMETRY_SCHEMA_VERSION);
  });

  it('./telemetry/pricing reaches only pricing.ts and the LiteLLM parser at run time; its types come from provider/types.ts and events.ts', () => {
    const w = walk(file('src/telemetry/pricing.ts'));
    expect(w.bad).toEqual([]);
    expect(w.files).toEqual(['src/telemetry/prices-litellm.ts', 'src/telemetry/pricing.ts']);
    expect(w.typeTargets.every((t) => ['src/provider/types.ts', 'src/telemetry/events.ts'].includes(t)), w.typeTargets.join()).toBe(true);
  });

  it('./telemetry/otel-names and ./telemetry/events import nothing at run time', () => {
    for (const [entry, own] of [['src/telemetry/otel-names.ts', 'src/telemetry/otel-names.ts'], ['src/telemetry/events.ts', 'src/telemetry/events.ts']] as const) {
      const w = walk(file(entry));
      expect(w.bad, entry).toEqual([]);
      expect(w.files, entry).toEqual([own]);
      expect(w.typeTargets.every((t) => t === 'src/provider/types.ts' || t === 'src/telemetry/codes.ts'), w.typeTargets.join()).toBe(true);
    }
  });

  it('./telemetry/codes imports nothing at all, not even types (the Console web type-checks its error meanings against it)', () => {
    const w = walk(file('src/telemetry/codes.ts'));
    expect([w.bad, w.files, w.typeTargets]).toEqual([[], ['src/telemetry/codes.ts'], []]);
    const s = specifiers(file('src/telemetry/codes.ts'));
    expect([s.runtime, s.typeOnly]).toEqual([[], []]);
  });

  it('the walk itself finds imports (guards against a scan that matches nothing)', () => {
    const s = specifiers(file('src/telemetry/pricing.ts'));
    expect(s.typeOnly).toEqual(expect.arrayContaining(['../provider/types.ts', './events.ts']));
    expect(specifiers(file('src/telemetry/sinks/otlp.ts')).runtime.length).toBeGreaterThan(0);
    expect(walk(file('src/console/budget.ts')).typeTargets).toContain('src/telemetry/hooks.ts');
  });

  it('plain node (no tsx) loads all three subpaths and computes with them', async () => {
    const env = { ...process.env };
    delete env['NODE_OPTIONS'];
    const url = (p: string): string => JSON.stringify(pathToFileURL(file(p)).href);
    const script = `
      const p = await import(${url('src/telemetry/pricing.ts')});
      const n = await import(${url('src/telemetry/otel-names.ts')});
      const e = await import(${url('src/telemetry/events.ts')});
      const usage = p.normalizeUsage({ promptTokens: 1000, completionTokens: 200, cacheReadTokens: 300 });
      console.log(JSON.stringify({
        usage, cost: p.costOf(usage, { inputPerMTok: 3, outputPerMTok: 15, cacheReadPerMTok: 0.3 }),
        unknown: p.costOf(usage, undefined), name: n.OTEL.STEWARD_COST_USD, op: n.OPERATION.CHAT,
        cost0: e.isCostUsd(0), costNeg: e.isCostUsd(-1), costStr: e.isCostUsd('1'),
        note: e.budgetDenyNote({ state: 'hard', spentUsd: 12, softUsd: null, hardUsd: 10, periodEnd: '2027-01-01T00:00:00.000Z', x: 1 }), noteBad: e.budgetDenyNote({ state: 'ok' }) ?? null,
        parsed: [...p.parseLiteLLMPrices({ 'gpt-x': { input_cost_per_token: 3e-6, output_cost_per_token: 1.5e-5 } }).table],
      }));`;
    const { stdout } = await run(process.execPath, ['--input-type=module', '--no-warnings', '-e', script], { env, timeout: 15_000 });
    expect(JSON.parse(stdout.trim())).toEqual({
      usage: { input: 700, cacheRead: 300, cacheWrite: 0, output: 200 },
      cost: { usd: 0.00519, priced: true }, unknown: { usd: null, priced: false },
      name: 'steward.cost.usd', op: 'chat', cost0: true, costNeg: false, costStr: false,
      note: { state: 'hard', spentUsd: 12, softUsd: null, hardUsd: 10, periodEnd: '2027-01-01T00:00:00.000Z' }, noteBad: null,
      parsed: [['gpt-x', { inputPerMTok: 3, outputPerMTok: 15 }]],
    });
  });
});

describe('isCostUsd (D7): the released cost rule, one function', () => {
  // the released ingest schema's cost (console/server/src/ingest/schema.ts: `usd: z.number().nonnegative().nullable()`)
  const released = z.object({ usd: z.number().nonnegative().nullable() });
  // the 9.2 shape (r4, R5): the released rule with the helper on top, so its refusal text and JSON Schema stay the same
  const withHelper = z.object({ usd: z.number().nonnegative().refine(eventsSub.isCostUsd).nullable() });

  it.each(R3_Q1)('r3-q1 %s → %s', (_name, v, expected) => {
    if (expected === 'n/a') { expect(released.safeParse({ usd: v }).success).toBe(true); return; }
    expect(eventsSub.isCostUsd(v)).toBe(expected);
    expect(released.safeParse({ usd: v }).success).toBe(expected);
  });

  it('JSON cannot carry NaN; 1e400 parses to Infinity (refused); -0 parses to -0 (accepted)', () => {
    expect(eventsSub.isCostUsd(JSON.parse('1e400'))).toBe(false);
    expect(Object.is(JSON.parse('-0'), -0)).toBe(true);
    expect(eventsSub.isCostUsd(JSON.parse('-0'))).toBe(true);
  });

  it('r4-a (1): `.nonnegative().refine(isCostUsd)` gives the released result AND message for every value, and the same JSON Schema', () => {
    const msg = (r: { success: boolean; error?: { issues: Array<{ code: string; message: string }> } }): string =>
      r.success ? 'ok' : `${r.error!.issues[0]!.code}: ${r.error!.issues[0]!.message}`;
    const values: unknown[] = [0.0012, 0, -0, -0.0001, NaN, Infinity, -Infinity, 1e300, Number.MAX_VALUE, 5e-324, '0.5', null, true];
    for (const v of values) expect(msg(withHelper.safeParse({ usd: v })), String(v)).toBe(msg(released.safeParse({ usd: v })));
    expect(msg(withHelper.safeParse({ usd: -0.0001 }))).toBe('too_small: Too small: expected number to be >=0');
    expect(msg(withHelper.safeParse({ usd: NaN }))).toBe('invalid_type: Invalid input: expected number, received NaN');
    expect(JSON.stringify(z.toJSONSchema(withHelper).properties)).toBe(JSON.stringify(z.toJSONSchema(released).properties));
    expect(JSON.stringify(z.toJSONSchema(withHelper).properties)).toBe('{"usd":{"anyOf":[{"type":"number","minimum":0},{"type":"null"}]}}');
  });

  it('has no upper bound (the OTLP receiver adds its own bound on a kept cost in 9.2)', () => {
    expect(eventsSub.isCostUsd(1_000_000.01)).toBe(true);
    expect(eventsSub.isCostUsd(Number.MAX_VALUE)).toBe(true);
  });
});

describe('costOf through the subpath (D7: the receiver prices with this exact formula)', () => {
  it('an unknown price is null and unpriced, never 0', () => {
    expect(pricingSub.costOf({ input: 1000, cacheRead: 0, cacheWrite: 0, output: 10 }, undefined)).toEqual({ usd: null, priced: false });
    expect(pricingSub.costOf(undefined, { inputPerMTok: 1, outputPerMTok: 1 })).toEqual({ usd: null, priced: false });
    expect(pricingSub.pricingFor(undefined, { 'gpt-x': { inputPerMTok: 1, outputPerMTok: 2 } }, 'gpt-y')).toBeUndefined();
  });

  it('rounds away float dust to 1e-9 USD (3 tokens at 0.1 USD/MTok is 3e-7, not 3.0000000000000004e-7)', () => {
    expect(pricingSub.costOf({ input: 3, cacheRead: 0, cacheWrite: 0, output: 0 }, { inputPerMTok: 0.1, outputPerMTok: 0 }).usd).toBe(3e-7);
  });

  it('a zero price is a real price (cost 0, priced)', () => {
    expect(pricingSub.costOf({ input: 10, cacheRead: 0, cacheWrite: 0, output: 10 }, { inputPerMTok: 0, outputPerMTok: 0 })).toEqual({ usd: 0, priced: true });
  });
});
