/** Fill registry model prices from a LiteLLM-format price file the user
 *  downloads (model_prices_and_context_window.json). Steward ships no price
 *  data: the file is large, its keys don't match Steward model ids, and its
 *  repo's licence reports NOASSERTION (checked 2026-12-16). This only reads
 *  the file you point it at and proposes `pricing` for each registry model. */

import type { Pricing } from '../provider/types.ts';
import type { ModelDef, Registry } from '../provider/router.ts';
import { parseLiteLLMPrices } from './prices-litellm.ts';

export interface PriceMatch { modelId: string; model: string; key: string; pricing: Pricing; hadPricing: boolean }
export interface PriceImport { matched: PriceMatch[]; unmatched: Array<{ modelId: string; model: string; tried: string[] }> }

/** the keys tried for one model, in order: exact model, `<provider id>/<model>`, `<provider kind>/<model>` */
export function candidateKeys(m: ModelDef, registry: Registry): string[] {
  const prov = registry.providers.find((p) => p.id === m.provider);
  const keys = [m.model, `${m.provider}/${m.model}`, ...(prov ? [`${prov.kind}/${m.model}`] : [])];
  return [...new Set(keys)];
}

/** Match registry models against a LiteLLM file. The file is read by `parseLiteLLMPrices` (Console phase 9, V13): an
 *  entry it refuses (bad name, non-finite or negative price, a broken cache price) is never matched, and a file over
 *  10,000 entries throws `LiteLLMImportError` (`IMPORT_TOO_MANY`). Exact name first, then a case-insensitive match. */
export function importLiteLLMPrices(litellm: Record<string, unknown>, registry: Registry): PriceImport {
  const { table } = parseLiteLLMPrices(litellm);
  const lower = new Map<string, string>();
  for (const k of table.keys()) if (!lower.has(k.toLowerCase())) lower.set(k.toLowerCase(), k);
  const out: PriceImport = { matched: [], unmatched: [] };
  for (const m of registry.models) {
    const tried = candidateKeys(m, registry);
    let hit: { key: string; pricing: Pricing } | null = null;
    for (const t of tried) {
      const key = table.has(t) ? t : lower.get(t.toLowerCase());
      const pricing = key !== undefined ? table.get(key) : undefined;
      if (key !== undefined && pricing) { hit = { key, pricing }; break; }
    }
    if (!hit) { out.unmatched.push({ modelId: m.id, model: m.model, tried }); continue; }
    out.matched.push({ modelId: m.id, model: m.model, key: hit.key, pricing: { ...hit.pricing }, hadPricing: m.pricing !== undefined });
  }
  return out;
}

/** a new registry with the matched prices applied; models that already have pricing keep it unless `overwrite` */
export function applyPrices(registry: Registry, imp: PriceImport, overwrite = false): Registry {
  const byId = new Map(imp.matched.map((m) => [m.modelId, m.pricing]));
  return {
    ...registry,
    models: registry.models.map((m) => {
      const p = byId.get(m.id);
      if (!p || (m.pricing && !overwrite)) return m;
      return { ...m, pricing: p };
    }),
  };
}
