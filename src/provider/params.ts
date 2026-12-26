/** Per-call model parameters (sampling and length knobs) — an additive seam on `Provider.complete`.
 *
 *  A caller passes provider-neutral names in `opts.params` (`runLoop` takes them as `LoopDeps.params` and sends them on
 *  every model call). Each adapter declares what it accepts (`PARAMS_BY_KIND`) and maps only those into its request;
 *  keys it doesn't accept, and values of the wrong type or out of range, are not sent. `checkParams` tells a caller
 *  which keys would be dropped and why (serve logs them once per agent). An adapter that ignores `params` still
 *  satisfies `Provider` — the field is optional. */

/** what a caller may pass: the Console's agent `params` shape (flat scalars) */
export type ModelParams = Readonly<Record<string, string | number | boolean | null>>;

export interface ParamSpec {
  type: 'number' | 'integer' | 'string';
  min?: number;
  max?: number;
  /** string length cap */
  maxChars?: number;
}

export type ParamSpecs = Readonly<Record<string, ParamSpec>>;

const MAX_TOKENS: ParamSpec = { type: 'integer', min: 1, max: 1_000_000 };

/** the parameters each adapter kind accepts, with the ranges its API documents */
const fz = (o: Record<string, ParamSpec>): ParamSpecs => Object.freeze(o);

export const PARAMS_BY_KIND: Readonly<Record<'openai' | 'anthropic' | 'mock' | 'claude-cli', ParamSpecs>> = Object.freeze({
  openai: fz({
    temperature: { type: 'number', min: 0, max: 2 },
    top_p: { type: 'number', min: 0, max: 1 },
    max_tokens: MAX_TOKENS,
    presence_penalty: { type: 'number', min: -2, max: 2 },
    frequency_penalty: { type: 'number', min: -2, max: 2 },
    seed: { type: 'integer', min: -(2 ** 53) + 1, max: 2 ** 53 - 1 },
    stop: { type: 'string', maxChars: 1_000 },
  }),
  anthropic: fz({
    temperature: { type: 'number', min: 0, max: 1 },
    top_p: { type: 'number', min: 0, max: 1 },
    top_k: { type: 'integer', min: 1, max: 1_000_000 },
    max_tokens: MAX_TOKENS,
    stop: { type: 'string', maxChars: 1_000 },
  }),
  /** the mock records what it got; it takes the union so tests can pass any of the above */
  mock: fz({
    temperature: { type: 'number', min: 0, max: 2 },
    top_p: { type: 'number', min: 0, max: 1 },
    top_k: { type: 'integer', min: 1, max: 1_000_000 },
    max_tokens: MAX_TOKENS,
    presence_penalty: { type: 'number', min: -2, max: 2 },
    frequency_penalty: { type: 'number', min: -2, max: 2 },
    seed: { type: 'integer', min: -(2 ** 53) + 1, max: 2 ** 53 - 1 },
    stop: { type: 'string', maxChars: 1_000 },
  }),
  /** the Claude CLI takes no sampling flags */
  'claude-cli': Object.freeze({}),
});

export interface ParamsCheck {
  /** the keys and values that will be sent */
  accepted: Record<string, string | number>;
  /** keys the adapter doesn't take */
  unknown: string[];
  /** keys it takes, with a value of the wrong type or out of range */
  invalid: string[];
}

function valid(spec: ParamSpec, v: unknown): v is string | number {
  if (spec.type === 'string') return typeof v === 'string' && v.length > 0 && v.length <= (spec.maxChars ?? 1_000);
  if (typeof v !== 'number' || !Number.isFinite(v)) return false;
  if (spec.type === 'integer' && !Number.isInteger(v)) return false;
  return (spec.min === undefined || v >= spec.min) && (spec.max === undefined || v <= spec.max);
}

/** split `params` by what `specs` accepts; a `null` value means "not set" and is neither sent nor reported */
export function checkParams(specs: ParamSpecs, params: ModelParams | undefined): ParamsCheck {
  const out: ParamsCheck = { accepted: {}, unknown: [], invalid: [] };
  if (params === undefined) return out;
  for (const [k, v] of Object.entries(params)) {
    if (v === null) continue;
    const spec = Object.hasOwn(specs, k) ? specs[k] : undefined;
    if (spec === undefined) out.unknown.push(k);
    else if (valid(spec, v)) out.accepted[k] = v;
    else out.invalid.push(k);
  }
  return out;
}

/** the parameters every spec set accepts, each with the narrowest range (a chain of models: a value is sent whichever
 *  member serves the call) */
export function intersectSpecs(sets: readonly ParamSpecs[]): ParamSpecs {
  if (sets.length === 0) return {};
  const out: Record<string, ParamSpec> = {};
  for (const [k, first] of Object.entries(sets[0]!)) {
    if (!sets.every((s) => Object.hasOwn(s, k) && s[k]!.type === first.type)) continue;
    const mins = sets.map((s) => s[k]!.min).filter((x): x is number => x !== undefined);
    const maxs = sets.map((s) => s[k]!.max).filter((x): x is number => x !== undefined);
    const chars = sets.map((s) => s[k]!.maxChars).filter((x): x is number => x !== undefined);
    out[k] = {
      type: first.type,
      ...(mins.length ? { min: Math.max(...mins) } : {}),
      ...(maxs.length ? { max: Math.min(...maxs) } : {}),
      ...(chars.length ? { maxChars: Math.min(...chars) } : {}),
    };
  }
  return out;
}
