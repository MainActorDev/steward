/** steward serve — parsing a `POST /v1/responses` body for the OpenAI Responses adapter (plan §6.3).
 *
 *  `model` names an agent. `input` is a string or message items (`user` / `assistant`, a string or text parts); the
 *  last item must be a user message — it is the turn, the items before it are history. Tools run on the server, so
 *  `function_call_output` items are refused (`unsupported_input`); pictures come as `input_image` base64 data URLs.
 *  The agent owns its prompt, tools and sampling: `instructions`, `temperature`, `top_p` and `max_output_tokens` are
 *  refused (`unsupported_parameter`) unless the agent lists them in `callerParams`; `tools`, `tool_choice`,
 *  `reasoning` and a non-text `text.format` are always refused (a caller's tools would need client-run calls). Any
 *  other field is refused as OpenAI refuses one it doesn't know (`unknown_parameter`), so a parameter the caller
 *  relies on is never silently dropped. */

import type { ModelParams } from '../../provider/params.ts';
import type { ImagePart } from '../../provider/types.ts';
import type { ServeDefinition } from '../define.ts';
import type { OpenAIErrorCode } from './errors.ts';

/** the parameters refused unless the agent opts in (the first four) or always (the rest) */
export const REFUSED_PARAMS = ['instructions', 'temperature', 'top_p', 'max_output_tokens', 'tools', 'tool_choice', 'reasoning', 'text.format'] as const;
/** what an agent may list in `callerParams` */
export const CALLER_PARAMS = ['instructions', 'temperature', 'top_p', 'max_output_tokens'] as const;
export type CallerParam = (typeof CALLER_PARAMS)[number];

// accepted and ignored (checked below where a value could ask for something serve doesn't do)
const IGNORED = new Set(['user', 'parallel_tool_calls', 'truncation', 'stream_options', 'service_tier', 'prompt_cache_key', 'safety_identifier', 'include']);

/** OpenAI's `include` values (Responses API); one of these may be named back in an error, never anything else */
export const OPENAI_INCLUDES: readonly string[] = Object.freeze([
  'code_interpreter_call.outputs', 'computer_call_output.output.image_url', 'file_search_call.results', 'message.input_image.image_url',
  'message.output_text.logprobs', 'reasoning.encrypted_content', 'web_search_call.action.sources', 'web_search_call.results',
]);
/** the `include` values serve honors: none yet (it returns no reasoning, logprobs or tool outputs) */
export const HONORED_INCLUDES: ReadonlySet<string> = new Set<string>();
const KNOWN = new Set(['model', 'input', 'stream', 'background', 'store', 'metadata', 'previous_response_id', 'conversation', 'text', ...REFUSED_PARAMS, ...IGNORED]);

export interface ResponsesRequest {
  agent: string;
  /** the turn: the last user message's text */
  input: string;
  /** the items before it, as plain messages */
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  stream: boolean;
  background: boolean;
  store: boolean;
  metadata?: Record<string, string>;
  previousResponseId?: string;
  /** a session id */
  conversation?: string;
  instructions?: string;
  /** opted-in sampling params, in the SDK's provider-neutral names */
  params?: ModelParams;
  /** pictures of the turn (data URLs only: serve never fetches a URL) */
  images?: ImagePart[];
  /** where the turn's first picture is (`input[i].content[j]`), for a refusal that names it */
  imagesAt?: string;
  /** where the turn's first picture with a detail level is (`input[i].content[j].detail`) */
  detailAt?: string;
}

/** pictures serve takes: base64 data URLs of these types; at most this many per turn */
const DATA_URL_RE = /^data:([^;,]*)(;base64)?,(.*)$/s;
const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;
export const IMAGES_PER_TURN_MAX = 8;

/** `value`: the refused value, set only when it is one of OpenAI's own names (`OPENAI_INCLUDES`) */
export type ParseResult = { ok: true; request: ResponsesRequest } | { ok: false; code: OpenAIErrorCode; param: string; value?: string | number };

/** OpenAI's documented ranges for the caller parameters (openai-openapi: `ModelResponseProperties.temperature` 0–2,
 *  `top_p` 0–1; `CreateResponse.max_output_tokens` an integer, minimum 16) */
export const OPENAI_PARAM_RANGES: Readonly<Record<'temperature' | 'top_p' | 'max_output_tokens', { type: 'decimal' | 'integer'; min: number; max?: number }>> = Object.freeze({
  temperature: { type: 'decimal', min: 0, max: 2 },
  top_p: { type: 'decimal', min: 0, max: 1 },
  max_output_tokens: { type: 'integer', min: 16 },
});

/** the range refusal for `v` (OpenAI's codes), or null when it is inside */
export function rangeRefusal(param: string, type: 'decimal' | 'integer', v: number, min: number | undefined, max: number | undefined): ParseResult | null {
  if (min !== undefined && v < min) return { ok: false, code: type === 'integer' ? 'integer_below_min_value' : 'decimal_below_min_value', param, value: min };
  if (max !== undefined && v > max) return { ok: false, code: type === 'integer' ? 'integer_above_max_value' : 'decimal_above_max_value', param, value: max };
  return null;
}

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const fail = (code: OpenAIErrorCode, param: string): ParseResult => ({ ok: false, code, param });

export type PartsResult = { ok: true; text: string; images: ImagePart[] } | { ok: false; code: OpenAIErrorCode; param: string };

/** a message item's text and pictures; a refusal with its own code and the exact param (review L6) for a picture serve
 *  can't take, `unsupported_input` for any other part (a file, audio) */
export function partsOf(content: unknown, at = 'input'): PartsResult {
  if (typeof content === 'string') return { ok: true, text: content, images: [] };
  const no = (code: OpenAIErrorCode, param: string): PartsResult => ({ ok: false, code, param });
  if (!Array.isArray(content)) return no('unsupported_input', at);
  let text = '';
  const images: ImagePart[] = [];
  for (const [j, p] of content.entries()) {
    if (!isObj(p)) return no('unsupported_input', at);
    if ((p['type'] === 'input_text' || p['type'] === 'output_text') && typeof p['text'] === 'string') { text += p['text']; continue; }
    if (p['type'] === 'input_image') {
      const where = `${at}.content[${j}].image_url`;
      if (typeof p['image_url'] !== 'string') return no('image_url_unsupported', where);
      const m = DATA_URL_RE.exec(p['image_url']);
      if (m === null) return no(p['image_url'].startsWith('data:') ? 'invalid_image_data' : 'image_url_unsupported', where);
      if (!IMAGE_TYPES.has(m[1]!.toLowerCase())) return no('image_format_unsupported', where);
      if (m[2] === undefined || !BASE64_RE.test(m[3]!) || m[3]!.length % 4 !== 0) return no('invalid_image_data', where);
      // review L5: OpenAI's detail — auto (the default) everywhere; low and high where the model's adapter sends them
      // (checked per run); original has no Chat Completions equivalent; anything else is not a detail level
      const d = p['detail'];
      if (d !== undefined && d !== null && d !== 'auto' && d !== 'low' && d !== 'high') return no(d === 'original' ? 'unsupported_parameter' : 'invalid_request', `${at}.content[${j}].detail`);
      images.push({ type: 'image', mimeType: m[1]!.toLowerCase(), data: m[3]!, ...(d === 'low' || d === 'high' ? { detail: d } : {}) });
      continue;
    }
    return no('unsupported_input', at);
  }
  return { ok: true, text, images };
}

/** OpenAI's metadata: up to 16 pairs, string keys of at most 64 characters, string values of at most 512 */
export function isMetadata(m: unknown): m is Record<string, string> {
  return isObj(m) && Object.keys(m).length <= 16 && Object.entries(m).every(([k, v]) => k.length <= 64 && typeof v === 'string' && v.length <= 512);
}

export function parseResponsesRequest(body: unknown, def: Pick<ServeDefinition, 'agents'>): ParseResult {
  if (!isObj(body)) return fail('invalid_request', 'body');
  if (typeof body['model'] !== 'string') return fail('invalid_request', 'model');
  const agent = body['model'];
  if (!Object.hasOwn(def.agents, agent)) return fail('model_not_found', 'model');
  const optIn = new Set<string>(def.agents[agent]!.callerParams ?? []);

  for (const k of Object.keys(body)) if (!KNOWN.has(k)) return fail('unknown_parameter', k);
  if (body['truncation'] !== undefined && body['truncation'] !== 'disabled') return fail('unsupported_parameter', 'truncation');
  // a tier serve can't give is refused, not silently downgraded
  const tier = body['service_tier'];
  if (tier !== undefined && tier !== null && tier !== 'auto' && tier !== 'default') return fail('unsupported_parameter', 'service_tier');
  // an include serve doesn't honor is refused: a caller asking for, e.g., reasoning.encrypted_content must not get a silent miss
  const include = body['include'];
  if (include !== undefined && include !== null) {
    if (!Array.isArray(include)) return fail('invalid_request', 'include');
    for (let i = 0; i < include.length; i++) {
      const v: unknown = include[i];
      if (typeof v === 'string' && HONORED_INCLUDES.has(v)) continue;
      return typeof v === 'string' && OPENAI_INCLUDES.includes(v)
        ? { ok: false, code: 'unsupported_parameter', param: `include[${i}]`, value: v }
        : fail('unsupported_parameter', `include[${i}]`);
    }
  }
  for (const p of ['tools', 'tool_choice', 'reasoning'] as const) if (body[p] !== undefined) return fail('unsupported_parameter', p);
  if (body['text'] !== undefined) {
    if (!isObj(body['text'])) return fail('invalid_request', 'text');
    // review M3: no key of text is ignored. format: only plain text; verbosity is OpenAI's and can't be honored yet
    // (no provider seam carries it); anything else is unknown
    for (const k of Object.keys(body['text'])) {
      if (k === 'verbosity') return fail('unsupported_parameter', 'text.verbosity');
      if (k !== 'format') return fail('unknown_parameter', `text.${k}`);
    }
    const f = body['text']['format'];
    if (f !== undefined && !(isObj(f) && f['type'] === 'text')) return fail('unsupported_parameter', 'text.format');
    if (isObj(f)) for (const k of Object.keys(f)) if (k !== 'type') return fail('unknown_parameter', `text.format.${k}`);
  }

  const req: ResponsesRequest = { agent, input: '', history: [], stream: false, background: false, store: true };
  for (const flag of ['stream', 'background', 'store'] as const) {
    const v = body[flag];
    if (v === undefined || v === null) continue;
    if (typeof v !== 'boolean') return fail('invalid_request', flag);
    req[flag] = v;
  }
  if (!req.store && req.background) return fail('unsupported_parameter', 'store');

  // the agent's opt-ins
  if (body['instructions'] !== undefined && body['instructions'] !== null) {
    if (!optIn.has('instructions')) return fail('unsupported_parameter', 'instructions');
    if (typeof body['instructions'] !== 'string') return fail('invalid_request', 'instructions');
    req.instructions = body['instructions'];
  }
  const params: Record<string, number> = {};
  for (const [p, as] of [['temperature', 'temperature'], ['top_p', 'top_p'], ['max_output_tokens', 'max_tokens']] as const) {
    const v = body[p];
    if (v === undefined || v === null) continue;
    if (!optIn.has(p)) return fail('unsupported_parameter', p);
    if (typeof v !== 'number' || !Number.isFinite(v) || (p === 'max_output_tokens' && !Number.isInteger(v))) return fail('invalid_request', p);
    // review M2: out of OpenAI's range is a 400 naming the parameter, never a silent drop (the provider's own, narrower
    // range is checked per run, against the model the run uses: RunManager.start)
    const r = OPENAI_PARAM_RANGES[p];
    const refused = rangeRefusal(p, r.type, v, r.min, r.max);
    if (refused !== null) return refused;
    params[as] = v;
  }
  if (Object.keys(params).length > 0) req.params = params;

  if (body['metadata'] !== undefined && body['metadata'] !== null) {
    const m = body['metadata'];
    if (!isMetadata(m)) return fail('invalid_request', 'metadata');
    req.metadata = m as Record<string, string>;
  }
  const prev = body['previous_response_id'];
  if (prev !== undefined && prev !== null) {
    if (typeof prev !== 'string' || prev === '') return fail('invalid_request', 'previous_response_id');
    req.previousResponseId = prev;
  }
  const conv = body['conversation'];
  if (conv !== undefined && conv !== null) {
    if (req.previousResponseId !== undefined) return fail('invalid_request', 'conversation');
    const id = typeof conv === 'string' ? conv : isObj(conv) && typeof conv['id'] === 'string' ? conv['id'] : null;
    if (id === null || id === '') return fail('invalid_request', 'conversation');
    req.conversation = id;
  }

  // input: a string, or message items ending in a user message
  const input = body['input'];
  if (typeof input === 'string') {
    if (input === '') return fail('invalid_request', 'input');
    req.input = input;
    return { ok: true, request: req };
  }
  if (!Array.isArray(input) || input.length === 0) return fail('invalid_request', 'input');
  const msgs: Array<{ role: 'user' | 'assistant'; content: string }> = [];
  let images: ImagePart[] = [];
  let imagesAt: string | undefined;
  for (const [i, item] of input.entries()) {
    if (!isObj(item)) return fail('invalid_request', 'input');
    if (item['type'] !== undefined && item['type'] !== 'message') return fail('unsupported_input', 'input');
    if (item['role'] !== 'user' && item['role'] !== 'assistant') return fail('unsupported_input', 'input');
    const parts = partsOf(item['content'], `input[${i}]`);
    if (!parts.ok) return fail(parts.code, parts.param === `input[${i}]` ? 'input' : parts.param);
    // pictures ride the turn only: history is stored as text, so an earlier picture would be lost silently
    if (parts.images.length > 0 && i !== input.length - 1) {
      const j = Array.isArray(item['content']) ? (item['content'] as unknown[]).findIndex((p) => isObj(p) && p['type'] === 'input_image') : 0;
      return fail('image_in_history_unsupported', `input[${i}].content[${j}]`);
    }
    images = parts.images;
    if (images.length > 0 && Array.isArray(item['content'])) imagesAt = `input[${i}].content[${(item['content'] as unknown[]).findIndex((p) => isObj(p) && p['type'] === 'input_image')}]`;
    msgs.push({ role: item['role'], content: parts.text });
  }
  const last = msgs[msgs.length - 1]!;
  if (last.role !== 'user' || (last.content === '' && images.length === 0)) return fail('invalid_request', 'input');
  if (images.length > IMAGES_PER_TURN_MAX) return fail('too_many_images', 'input');
  req.input = last.content;
  req.history = msgs.slice(0, -1);
  if (images.length > 0) req.images = images;
  if (imagesAt !== undefined) req.imagesAt = imagesAt;
  const lastItem = input[input.length - 1] as Record<string, unknown>;
  if (images.some((x) => x.detail !== undefined) && Array.isArray(lastItem['content'])) {
    req.detailAt = `input[${input.length - 1}].content[${(lastItem['content'] as unknown[]).findIndex((p) => isObj(p) && p['type'] === 'input_image' && (p['detail'] === 'low' || p['detail'] === 'high'))}].detail`;
  }
  return { ok: true, request: req };
}
