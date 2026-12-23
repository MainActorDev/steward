/** The body of `POST /api/projects/:id/agents/:agentId/versions` (phase-7 plan D1, D2, D18, D20), checked in full
 *  before any SQL, in the units that are stored:
 *  - D1: `{ config: { systemPrompt, model, tools, params }, note? }`, nothing else. Prompt ≤ 32 KiB (UTF-8 bytes);
 *    model 1–200 code points; tools ≤ 128 unique names of 1–128 code points; params flat, ≤ 4 KiB serialised, keys 1–64
 *    code points, values a string ≤ 1,000 code points, a finite number, a boolean or null; note absent, null or 1–500
 *    code points; the whole canonical text ≤ 64 KiB (UTF-8 bytes, the `config_bytes` that is stored).
 *  - U+0000 or a lone surrogate in any key or string → `400 AGENT_VERSION_INVALID` naming the path only (`jsonb` would
 *    fail `22P05`/`22P02` and the PostgreSQL log's CONTEXT line would quote the text around it).
 *  - D2: the SDK's built-in secret classes over every string (prompt, model, tool names, params keys and string values,
 *    the note) → `400 AGENT_VERSION_SECRET` naming path + class only. A guard, not a guarantee: only the built-in
 *    classes are found.
 *  - Paths never carry request text: tools and params are named by position (`config.tools[1]`, `config.params[3]`,
 *    `config.params[3] (key)`). A params position is the key's index in the request object's own key order
 *    (`Object.keys` after `JSON.parse`, which the web app's dialog builds the same way), so a secret-shaped key is
 *    never echoed (r3 V6).
 *  - D18: the canonical text (D1 key order, params keys sorted by code unit) is built once here; its sha256 is the
 *    `config_sha256` stored with the version and the only thing the "unchanged" check and the ETag compare. */

import { createHash } from 'node:crypto';
import { findBuiltins } from '@mainactordev/steward/console/redact';
import { HttpProblem, ProblemWith } from '../http/problem.ts';
import { isPoisoned } from '../ingest/poison.ts';

export const VERSION_LIMITS = Object.freeze({
  systemPromptBytes: 32_768, modelChars: 200, tools: 128, toolChars: 128, paramsBytes: 4_096, paramKeyChars: 64, paramStringChars: 1_000, configBytes: 65_536, noteChars: 500,
});

export type ParamValue = string | number | boolean | null;
export interface VersionConfig { systemPrompt: string; model: string; tools: string[]; params: Record<string, ParamValue> }
export interface ValidVersion {
  /** the canonical config object (D1 key order, params sorted) */
  config: VersionConfig;
  /** its canonical JSON text: what is inserted, hashed and counted */
  canonical: string;
  sha256: string;
  bytes: number;
  note: string | null;
}

const CONFIG_KEYS = ['systemPrompt', 'model', 'tools', 'params'] as const;
const BODY_KEYS = new Set(['config', 'note']);
const bytesOf = (s: string): number => Buffer.byteLength(s, 'utf8');
/** code points (D1: every character limit counts code points, as the 7.1 SDK does) */
const charsOf = (s: string): number => { let n = 0; for (const _ of s) n += 1; return n; };
const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v) && (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null);

const invalid = (path: string, why: string): HttpProblem => new HttpProblem(400, 'AGENT_VERSION_INVALID', `${path}: ${why}`);
const POISON = 'holds U+0000 or an unpaired surrogate';
/** a byte-limit refusal carries the measured size and the limit (numbers only, never content; the 7.0 sketch's
 *  "The config is 66.2 KB; the limit is 64 KiB") */
const tooLarge = (path: string, bytes: number, limit: number): HttpProblem =>
  new ProblemWith(400, 'AGENT_VERSION_INVALID', `${path}: larger than ${limit} bytes`, { path, bytes, limit });

/** a string field: type, poison, then its limit (never quoting the value) */
function text(v: unknown, path: string, limit: { chars?: number; bytes?: number; min?: number }): string {
  if (typeof v !== 'string') throw invalid(path, 'must be a string');
  if (isPoisoned(v)) throw invalid(path, POISON);
  if (v.length < (limit.min ?? 0)) throw invalid(path, 'must not be empty');
  if (limit.chars !== undefined && charsOf(v) > limit.chars) throw invalid(path, `longer than ${limit.chars} characters`);
  if (limit.bytes !== undefined && bytesOf(v) > limit.bytes) throw tooLarge(path, bytesOf(v), limit.bytes);
  return v;
}

/** D1 + D2 + D18; throws an `HttpProblem` (400) naming paths only */
export function validateVersionBody(body: unknown): ValidVersion {
  if (!isPlainObject(body)) throw invalid('body', 'must be a JSON object');
  // an unknown key is not named: its text is request text (it could be a pasted secret)
  if (Object.keys(body).some((k) => !BODY_KEYS.has(k))) throw invalid('body', 'unknown field (only config and note)');
  const c = body['config'];
  if (!isPlainObject(c)) throw invalid('config', 'must be an object with systemPrompt, model, tools and params');
  if (Object.keys(c).some((k) => !(CONFIG_KEYS as readonly string[]).includes(k))) throw invalid('config', 'unknown field (only systemPrompt, model, tools and params)');
  for (const k of CONFIG_KEYS) if (!Object.hasOwn(c, k)) throw invalid(`config.${k}`, 'missing');

  const strings: Array<[string, string]> = [];
  const systemPrompt = text(c['systemPrompt'], 'config.systemPrompt', { bytes: VERSION_LIMITS.systemPromptBytes });
  strings.push(['config.systemPrompt', systemPrompt]);
  const model = text(c['model'], 'config.model', { chars: VERSION_LIMITS.modelChars, min: 1 });
  strings.push(['config.model', model]);

  const rawTools = c['tools'];
  if (!Array.isArray(rawTools)) throw invalid('config.tools', 'must be an array of tool names');
  if (rawTools.length > VERSION_LIMITS.tools) throw invalid('config.tools', `more than ${VERSION_LIMITS.tools} tools`);
  const seen = new Set<string>();
  const tools: string[] = [];
  rawTools.forEach((t: unknown, i) => {
    const name = text(t, `config.tools[${i}]`, { chars: VERSION_LIMITS.toolChars, min: 1 });
    if (seen.has(name)) throw invalid(`config.tools[${i}]`, 'listed twice');
    seen.add(name);
    tools.push(name);
    strings.push([`config.tools[${i}]`, name]);
  });

  const rawParams = c['params'];
  if (!isPlainObject(rawParams)) throw invalid('config.params', 'must be an object of flat values');
  const entries: Array<[string, ParamValue]> = [];
  Object.keys(rawParams).forEach((k, i) => {
    text(k, `config.params[${i}] (key)`, { chars: VERSION_LIMITS.paramKeyChars, min: 1 });
    strings.push([`config.params[${i}] (key)`, k]);
    const v = rawParams[k];
    const path = `config.params[${i}]`;
    if (typeof v === 'string') { text(v, path, { chars: VERSION_LIMITS.paramStringChars }); strings.push([path, v]); }
    else if (typeof v === 'number') { if (!Number.isFinite(v)) throw invalid(path, 'must be a finite number'); }
    else if (typeof v !== 'boolean' && v !== null) throw invalid(path, 'must be a string, number, boolean or null');
    entries.push([k, v as ParamValue]);
  });
  entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  // Object.fromEntries defines own data properties: a `__proto__` key stays a key
  const params = Object.fromEntries(entries) as Record<string, ParamValue>;
  const paramsBytes = bytesOf(JSON.stringify(params));
  if (paramsBytes > VERSION_LIMITS.paramsBytes) throw tooLarge('config.params', paramsBytes, VERSION_LIMITS.paramsBytes);

  let note: string | null = null;
  if (body['note'] !== undefined && body['note'] !== null) {
    note = text(body['note'], 'note', { chars: VERSION_LIMITS.noteChars, min: 1 });
    strings.push(['note', note]);
  }

  const config: VersionConfig = { systemPrompt, model, tools, params };
  const canonical = JSON.stringify(config);
  const bytes = bytesOf(canonical);
  if (bytes > VERSION_LIMITS.configBytes) throw tooLarge('config', bytes, VERSION_LIMITS.configBytes);

  // D2, after the shape: one answer per request, paths and classes only
  const found: string[] = [];
  for (const [path, s] of strings) {
    const classes = [...new Set(findBuiltins(s).map((m) => m.cls))];
    if (classes.length > 0) found.push(`${path} (${classes.join(', ')})`);
  }
  if (found.length > 0) {
    throw new HttpProblem(400, 'AGENT_VERSION_SECRET', `a value that looks like a secret; secrets cannot be stored in an agent version: ${found.join('; ')}`);
  }

  return { config, canonical, sha256: createHash('sha256').update(canonical).digest('hex'), bytes, note };
}
