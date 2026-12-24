/** Cost of one model call (wave 0). Prices are USD per million tokens and come
 *  from the serving registry member (`served.pricing`, set by the router) or,
 *  for providers used directly, from the telemetry price table keyed by the
 *  served model name. No price → cost unknown (`usd: null`), never 0.
 *
 *  Console phase 9 (stage 9.1, §6.2): published as the subpath `@mainactordev/steward/telemetry/pricing`, so the
 *  Console prices OTLP model spans with this exact formula and rounding (D7) and parses LiteLLM price files with the same
 *  rules (V13). The server reaches the SDK only through subpaths (E13), so this module and its runtime imports stay free
 *  of the loop, providers, sinks and `node:` builtins, and erasable (plain `node` loads it); imports of types are erased. */

import type { Pricing, Served, Usage } from '../provider/types.ts';
import type { Cost, EventUsage } from './events.ts';

export type { Pricing };
export { parseLiteLLMPrices, LiteLLMImportError, LITELLM_MAX_MODELS, LITELLM_MODEL_NAME_MAX, PRICE_PER_MTOK_MAX } from './prices-litellm.ts';
export type { LiteLLMPrices, LiteLLMImportCode } from './prices-litellm.ts';

/** model name → price, for providers that don't go through the router */
export type PriceTable = Readonly<Record<string, Pricing>>;

/** Steward usage → the four billed parts. Cache parts are inside promptTokens, so they are subtracted from input. */
export function normalizeUsage(u: Usage | null | undefined): EventUsage | undefined {
  if (!u) return undefined;
  const cacheRead = Math.max(0, u.cacheReadTokens ?? 0);
  const cacheWrite = Math.max(0, u.cacheWriteTokens ?? 0);
  return { input: Math.max(0, u.promptTokens - cacheRead - cacheWrite), cacheRead, cacheWrite, output: Math.max(0, u.completionTokens) };
}

export function pricingFor(served: Served | undefined, prices: PriceTable | undefined, requestedModel: string): Pricing | undefined {
  if (served?.pricing) return served.pricing;
  const name = served?.model ?? requestedModel;
  return prices && Object.hasOwn(prices, name) ? prices[name] : undefined;
}

export function costOf(usage: EventUsage | undefined, pricing: Pricing | undefined): Cost {
  if (!usage || !pricing) return { usd: null, priced: false };
  const usd = (usage.input * pricing.inputPerMTok
    + usage.cacheRead * (pricing.cacheReadPerMTok ?? pricing.inputPerMTok)
    + usage.cacheWrite * (pricing.cacheWritePerMTok ?? pricing.inputPerMTok)
    + usage.output * pricing.outputPerMTok) / 1e6;
  return { usd: Math.round(usd * 1e9) / 1e9, priced: true };
}
