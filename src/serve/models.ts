/** steward serve — which model a run uses, and which params reach it (S2 owner decisions on dead controls).
 *
 *  An agent names a model (`model`: a model or combo id). A model router (`createModelRouter`) serves any enabled id
 *  of its registry: each run gets the router's chain for its agent's model, resolved once at run start. Any other
 *  provider is one model and serves only its own `model`. Startup refuses an agent (or a Console agent's fallback)
 *  whose model the provider can't serve; a Console version naming one is skipped at run time (`runs.ts`).
 *
 *  Params: what the provider accepts for that model — a router's `acceptedParams(model)` (every chain member), an
 *  adapter's `acceptedParams` list, or nothing for a provider that declares none. */

import type { Provider } from '../provider/types.ts';
import { checkParams, type ModelParams, type ParamSpecs, type ParamsCheck } from '../provider/params.ts';
import type { ServeDefinition } from './define.ts';

interface RouterLike {
  route(model?: string): Provider['complete'];
  chain(model?: string): unknown[];
  acceptedParams(model?: string): ParamSpecs;
  readsImages?(model?: string): boolean;
  readsImageDetail?(model?: string): boolean;
  readersCoolingMs?(model?: string): number;
}

function isRouter(p: Provider): p is Provider & RouterLike {
  const r = p as Partial<RouterLike>;
  return typeof r.route === 'function' && typeof r.chain === 'function' && typeof r.acceptedParams === 'function';
}

/** why `provider` can't serve `model`, or null when it can */
export function modelProblem(provider: Provider, model: string): string | null {
  if (isRouter(provider)) {
    try { provider.chain(model); return null; } catch { return 'not an enabled model or combo of the model router'; }
  }
  return provider.model === model ? null : `the provider serves only ${JSON.stringify(provider.model)} (use a model router for several models)`;
}

/** the first agent (or Console fallback) whose model the provider can't serve, as one line; null when all can */
export function agentModelProblem(def: Pick<ServeDefinition, 'provider' | 'agents'>): string | null {
  for (const [name, a] of Object.entries(def.agents)) {
    const [where, model] = 'console' in a ? [`agents.${name}.fallback`, a.fallback?.model] : [`agents.${name}`, a.model];
    if (model === undefined) continue;
    const why = modelProblem(def.provider, model);
    if (why !== null) return `${where}: model ${JSON.stringify(model)}: ${why}`;
  }
  return null;
}

/** the first code agent whose `params` the provider won't send for its model (an unknown key or an invalid value), as
 *  one line naming the key, never the value; null when all fit. A code agent's author can fix the file, so this
 *  refuses startup; a Console version's params are checked per version at run time (logged once and dropped). */
export function agentParamsProblem(def: Pick<ServeDefinition, 'provider' | 'agents'>): string | null {
  for (const [name, a] of Object.entries(def.agents)) {
    if ('console' in a || a.params === undefined) continue;
    const c = paramsForRun(def.provider, a.model, a.params);
    const unknown = c.unknown[0];
    if (unknown !== undefined) return `agents.${name}.params.${unknown}: not a parameter model ${JSON.stringify(a.model)} takes`;
    const invalid = c.invalid[0];
    if (invalid !== undefined) return `agents.${name}.params.${invalid}: not a valid value for model ${JSON.stringify(a.model)}`;
  }
  return null;
}

/** the provider one run uses: a router's chain for `model`, resolved now (cooldowns as of this run's start) */
export function providerForRun(provider: Provider, model: string): Provider {
  if (!isRouter(provider)) return provider;
  return { model, image: readsImages(provider, model), imageDetail: sendsImageDetail(provider, model), complete: provider.route(model) };
}

/** S3 review M4: whether a run on `model` may carry pictures — a router's `readsImages(model)` (some enabled member is
 *  marked `image: true`), otherwise the provider's own `image` flag. Unknown = no (a picture is never sent on a guess). */
export function readsImages(provider: Provider, model: string): boolean {
  if (isRouter(provider)) {
    try { return provider.readsImages?.(model) === true; } catch { return false; }
  }
  return provider.image === true;
}

/** S3 diff check M7: how long until a run on `model` can send a picture (every reader cooling down), 0 when it can now */
export function imageCooldownMs(provider: Provider, model: string): number {
  if (!isRouter(provider)) return 0;
  try { return provider.readersCoolingMs?.(model) ?? 0; } catch { return 0; }
}

/** S3 review L5: whether a run on `model` sends a picture's `detail` level (every reader OpenAI-compatible) */
export function sendsImageDetail(provider: Provider, model: string): boolean {
  if (isRouter(provider)) {
    try { return provider.readsImageDetail?.(model) === true; } catch { return false; }
  }
  return provider.imageDetail === true;
}

/** the params `provider` sends for `model` */
export function acceptedParamsOf(provider: Provider, model: string): ParamSpecs {
  if (isRouter(provider)) return provider.acceptedParams(model);
  const own = (provider as { acceptedParams?: unknown }).acceptedParams;
  return own !== null && typeof own === 'object' ? own as ParamSpecs : {};
}

/** check an agent's params against what the run's provider sends for its model */
export function paramsForRun(provider: Provider, model: string, params: ModelParams | undefined): ParamsCheck {
  return checkParams(acceptedParamsOf(provider, model), params);
}

/** a param key as it may appear in a log line (Console keys are ≤ 64 chars; anything odd is not echoed) */
export function loggableKey(k: string): string {
  return /^[A-Za-z0-9_.-]{1,64}$/.test(k) ? k : '<unprintable>';
}
