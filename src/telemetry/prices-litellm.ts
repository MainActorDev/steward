/** LiteLLM price file → price map, as a pure function (Console phase 9, stage 9.1, §6.2, §6.5 V13). No registry, no
 *  `node:fs`, no package: the Console's `POST /api/model-prices/import` route (9.2) passes the parsed JSON body, and
 *  `importLiteLLMPrices` (the `steward-prices` CLI) matches registry models against the same map. Steward still ships no
 *  price data (see `prices-import.ts`): this only reads the file the caller hands over.
 *
 *  The file is untrusted input, so (V13, research r3-q6 (b)):
 *  - the result is a `Map`, never a plain object (copying a parsed `"__proto__"` key into `{}` replaces its prototype);
 *  - the names `__proto__`, `constructor` and `prototype` are refused, as are empty names, names over 200 code points
 *    and names holding control characters (the price routes take the model name as a path part), and LiteLLM's
 *    documentation entry `sample_spec` (its prices are 0, so it would otherwise become a free "model");
 *  - a price must be a finite number ≥ 0 and at most 1,000,000 USD per million tokens (`1e400` parses to `Infinity`;
 *    the bound is the one the price-table edit route applies, so an import never stores a price the edit form refuses);
 *    a cache price that is present but not such a number refuses the whole entry (dropping it would silently price
 *    cache tokens at the input price);
 *  - every refused entry is counted in `skipped`;
 *  - more than 30,000 models in one file is refused as a whole (`IMPORT_TOO_MANY`), before any entry is read.
 *
 *  Prices are converted from USD per token to USD per million tokens without float dust (8e-7 × 1e6 =
 *  0.7999999999999999 otherwise), and a `-0` price is stored as 0. Erasable TS: plain `node` loads it through the `./telemetry/pricing` subpath. */

import type { Pricing } from '../provider/types.ts';

/** more top-level entries than this → `IMPORT_TOO_MANY` (the whole file is refused). Sized at about 4× the real file:
 *  LiteLLM's `model_prices_and_context_window.json` held 7,774 entries (6.6 MB) on 2026-12-24 and roughly tripled in
 *  the two years before, so a tighter cap would soon refuse every import of the real file. */
export const LITELLM_MAX_MODELS = 30_000;
/** longest model name kept, in code points */
export const LITELLM_MODEL_NAME_MAX = 200;
/** highest price kept, USD per million tokens (the bound the Console's price-table routes apply) */
export const PRICE_PER_MTOK_MAX = 1_000_000;

export type LiteLLMImportCode = 'IMPORT_INVALID' | 'IMPORT_TOO_MANY';

/** the file as a whole cannot be used; the message names the rule, never a model name or a value from the file */
export class LiteLLMImportError extends Error {
  readonly code: LiteLLMImportCode;
  constructor(code: LiteLLMImportCode, message: string) {
    super(message);
    this.name = 'LiteLLMImportError';
    this.code = code;
  }
}

export interface LiteLLMPrices {
  /** model name (as written in the file) → price per million tokens */
  table: ReadonlyMap<string, Pricing>;
  /** entries refused by the rules above (incl. entries without usable input and output prices) */
  skipped: number;
}

const REFUSED_NAMES: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype']);
/** LiteLLM's own documentation entry at the top of the file: not a model, yet its prices are the number 0, so without
 *  this it would be imported as a model priced at 0 */
const PLACEHOLDER_NAMES: ReadonlySet<string> = new Set(['sample_spec']);
// C0 and C1 control characters and DEL
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;

/** USD per token → USD per million tokens, without float dust; `+ 0` turns a `-0` into 0 */
const perM = (perToken: number): number => Math.round(perToken * 1e12) / 1e6 + 0;

/** a price in the file (USD per token) → per million tokens, or null when it is not a usable price */
function price(v: unknown): number | null {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) return null;
  const m = perM(v);
  return Number.isFinite(m) && m <= PRICE_PER_MTOK_MAX ? m : null;
}

function nameOk(name: string): boolean {
  if (name.length === 0 || REFUSED_NAMES.has(name) || PLACEHOLDER_NAMES.has(name) || CONTROL.test(name)) return false;
  // a code point is 1 or 2 UTF-16 units: short strings need no count, very long ones are refused without one
  if (name.length <= LITELLM_MODEL_NAME_MAX) return true;
  if (name.length > 2 * LITELLM_MODEL_NAME_MAX) return false;
  let n = 0;
  for (const _ of name) if (++n > LITELLM_MODEL_NAME_MAX) return false;
  return true;
}

/** one entry → its price, or null when it is refused */
function entryPricing(v: unknown): Pricing | null {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return null;
  const e = v as Record<string, unknown>;
  const input = price(e['input_cost_per_token']);
  const output = price(e['output_cost_per_token']);
  if (input === null || output === null) return null;
  const rawRead = e['cache_read_input_token_cost'];
  const rawWrite = e['cache_creation_input_token_cost'];
  const read = rawRead === undefined || rawRead === null ? undefined : price(rawRead);
  const write = rawWrite === undefined || rawWrite === null ? undefined : price(rawWrite);
  if (read === null || write === null) return null;
  return {
    inputPerMTok: input,
    outputPerMTok: output,
    ...(read !== undefined ? { cacheReadPerMTok: read } : {}),
    ...(write !== undefined ? { cacheWritePerMTok: write } : {}),
  };
}

/** Parse a LiteLLM-format price file (`model_prices_and_context_window.json`, already `JSON.parse`d). Throws
 *  `LiteLLMImportError` when the file is not a JSON object (`IMPORT_INVALID`) or has more than 30,000 entries
 *  (`IMPORT_TOO_MANY`); otherwise returns every usable entry and the count of refused ones. */
export function parseLiteLLMPrices(json: unknown): LiteLLMPrices {
  if (json === null || typeof json !== 'object' || Array.isArray(json)) {
    throw new LiteLLMImportError('IMPORT_INVALID', 'not a LiteLLM price file: expected a JSON object of models');
  }
  const names = Object.keys(json);
  if (names.length > LITELLM_MAX_MODELS) {
    throw new LiteLLMImportError('IMPORT_TOO_MANY', `too many models in one file (max ${LITELLM_MAX_MODELS})`);
  }
  const table = new Map<string, Pricing>();
  let skipped = 0;
  for (const name of names) {
    const p = nameOk(name) ? entryPricing((json as Record<string, unknown>)[name]) : null;
    if (p === null) skipped++;
    else table.set(name, p);
  }
  return { table, skipped };
}
