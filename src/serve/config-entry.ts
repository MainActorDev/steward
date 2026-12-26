/** steward serve — the JSON config entry (plan D5, §6.4): `steward serve --config steward-serve.json` or
 *  `STEWARD_SERVE_CONFIG`, for deployments with no code of their own (Console agents, code-free agents, MCP tools).
 *
 *  - Strict, `version: 1`: an unknown field anywhere refuses startup (`SERVE_CONFIG_INVALID`), so a typo never silently
 *    drops a limit or a server.
 *  - `${env:NAME}` (VS Code's syntax) is resolved only inside string values and only AFTER the JSON is parsed, so a value
 *    can never change the file's structure (a quote in a token stays part of that string), keys are never touched,
 *    and a number written as `"${env:N}"` stays a string the schema refuses (no coercion). An unset or empty variable
 *    refuses, naming the field and the variable, never a value.
 *  - Models: the model router's registry v2 inline (`models`, checked strictly here, cross-checked by the router) or by
 *    path (`modelsPath`, the router's own file format, relative to this file); absent, the legacy single-model env.
 *    Provider secrets are env var NAMES (`apiKeyEnv`), never values in the file.
 *  - Messages name keys and paths of the operator's own file, never a value (a value may come from the environment). */

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { z } from 'zod';
import { ServeStartupError } from './config.ts';
import { AGENT_NAME_RE, type ServeAgent, type ServeDefinition } from './define.ts';
import { agentCommon, agentParams, describeIssue, STORAGE_RE } from './entry.ts';
import { AGENT_ALIAS_RE, AGENT_ID_RE, parseAgentConfig } from '../console/agents.ts';
import { ModelRouter, legacyRegistry, parseRegistry, type Registry } from '../provider/router.ts';
import type { LimitOptions } from './limits.ts';
import type { McpServerConfig } from '../tools/mcp-client.ts';

/** a config file larger than this is refused (a config is a few KiB) */
export const CONFIG_MAX_BYTES = 1_048_576;

const ENV_REF = /\$\{env:([^}]*)\}/g;
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

const posInt = (max: number) => z.number().int().positive().max(max);
const permission = z.enum(['read', 'draft', 'act']);
const stringMap = z.record(z.string(), z.string());

const stdioServer = z.strictObject({
  command: z.string().min(1), args: z.array(z.string()).optional(), env: stringMap.optional(), cwd: z.string().min(1).optional(),
  permission: permission.optional(), callTimeoutMs: posInt(3_600_000).optional(),
});
const httpServer = z.strictObject({
  url: z.string().min(1), headers: stringMap.optional(), allowPrivateNetwork: z.boolean().optional(),
  permission: permission.optional(), callTimeoutMs: posInt(3_600_000).optional(),
});

const registrySchema = z.strictObject({
  version: z.literal(2),
  defaultCombo: z.string().min(1),
  providers: z.array(z.strictObject({
    id: z.string().min(1), kind: z.enum(['openai', 'anthropic', 'claude-cli', 'mock']), baseUrl: z.string().min(1).optional(), apiKeyEnv: z.string().min(1),
  })),
  models: z.array(z.strictObject({
    id: z.string().min(1), provider: z.string().min(1), model: z.string().min(1), priority: z.number(), enabled: z.boolean(),
    maxOutputTokens: posInt(10_000_000).optional(), timeoutMs: posInt(2 ** 31 - 1).optional(), image: z.boolean().optional(),
    claude: z.strictObject({ binPath: z.string().optional(), mcpConfigPath: z.string().optional() }).optional(),
    pricing: z.strictObject({ inputPerMTok: z.number().min(0), outputPerMTok: z.number().min(0), cacheReadPerMTok: z.number().min(0).optional(), cacheWritePerMTok: z.number().min(0).optional() }).optional(),
  })),
  combos: z.array(z.strictObject({ id: z.string().min(1), members: z.array(z.string().min(1)).min(1), strategy: z.literal('fallback') })),
  cooldownMs: posInt(86_400_000).optional(),
});

const limitsSchema = z.strictObject({
  runsPerMinute: posInt(1_000_000).optional(), burst: posInt(1_000_000).optional(),
  concurrentPerCaller: posInt(100_000).optional(), concurrentRuns: posInt(100_000).optional(),
  waitersPerCaller: posInt(100_000).optional(), waitersPerProcess: posInt(1_000_000).optional(),
  streamsPerRun: posInt(100_000).optional(), streamsPerCaller: posInt(100_000).optional(), streamsPerProcess: posInt(1_000_000).optional(),
});

const fileSchema = z.strictObject({
  version: z.literal(1),
  agents: z.array(z.record(z.string(), z.unknown())).min(1, 'at least one agent'),
  models: z.unknown().optional(),
  modelsPath: z.string().min(1).optional(),
  mcpServers: z.record(z.string(), z.record(z.string(), z.unknown())).optional(),
  tools: z.strictObject({ callTimeoutMs: posInt(3_600_000).optional(), resultMaxBytes: posInt(16_777_216).optional(), connectTimeoutMs: posInt(600_000).optional() }).optional(),
  limits: limitsSchema.optional(),
  storage: z.string().regex(STORAGE_RE, 'must be sqlite:<path> or postgres://…').optional(),
});

const codeFreeAgent = z.strictObject({
  name: z.string().regex(AGENT_NAME_RE, `must match ${AGENT_NAME_RE}`),
  ...agentCommon,
  systemPrompt: z.string().min(1),
  model: z.string().min(1),
  tools: z.array(z.string().min(1)).optional(),
  params: agentParams.optional(),
});
const consoleAliasAgent = z.strictObject({
  name: z.string().regex(AGENT_NAME_RE, `must match ${AGENT_NAME_RE}`),
  ...agentCommon,
  agentId: z.string().regex(AGENT_ID_RE, `must match ${AGENT_ID_RE}`),
  alias: z.string().regex(AGENT_ALIAS_RE, `must match ${AGENT_ALIAS_RE}`),
  fallback: z.custom<object>((v) => parseAgentConfig(v) !== null, { message: 'must be { systemPrompt, model, tools, params }' }).optional(),
});

/** a string value the file filled from the environment: its template (as written) and what it became */
interface EnvFill { template: string; value: string }

/** review L2: replace every value filled from `${env:…}` in `text` with the template it came from (`${env:NAME}`), so no
 *  message or startup line ever prints one; whole words only (a value inside a longer word is left alone), JSON-escaped
 *  forms too, longest first */
export function envScrubber(fills: readonly EnvFill[]): (text: string) => string {
  const pairs: Array<[string, string]> = [];
  for (const f of fills) {
    if (f.value === '') continue;
    pairs.push([f.value, f.template]);
    const escaped = JSON.stringify(f.value).slice(1, -1);
    if (escaped !== f.value) pairs.push([escaped, f.template]);
  }
  pairs.sort((a, b) => b[0].length - a[0].length);
  const res = pairs.map(([v, t]) => [new RegExp(`(?<![A-Za-z0-9_])${v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![A-Za-z0-9_])`, 'g'), t] as const);
  return (text) => res.reduce((acc, [re, t]) => acc.replace(re, () => t), text);
}

/** what the CLI needs from the file besides the definition */
export interface ConfigEntry {
  /** review L2: hides every value filled from `${env:…}` (apply to every line printed while serving this file) */
  scrub: (text: string) => string;
  def: ServeDefinition;
  /** over `LIMIT_DEFAULTS` */
  limits: Partial<LimitOptions>;
  /** MCP tool options (`mcpTools`) */
  mcp: { callTimeoutMs?: number; resultMaxBytes?: number; connectTimeoutMs?: number };
}

export interface ConfigEntryOptions {
  /** the file as the operator named it (prefixes every message) */
  path: string;
  env: Readonly<Record<string, string | undefined>>;
  /** the file's directory: `modelsPath` is relative to it */
  dir: string;
}

const refuse = (path: string, what: string): ServeStartupError => new ServeStartupError('SERVE_CONFIG_INVALID', `${path}: ${what}`);
const where = (p: ReadonlyArray<string | number>): string => p.map(String).join('.');

/** review L4: `JSON.parse` keeps `__proto__` as an own key, and copying the object later would drop it (or set a
 *  prototype): refuse it, `constructor` and `prototype` anywhere, as unknown keys, before anything copies the tree */
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
function forbiddenKeys(v: unknown, at: Array<string | number>, path: string): void {
  if (Array.isArray(v)) { v.forEach((x, i) => forbiddenKeys(x, [...at, i], path)); return; }
  if (v === null || typeof v !== 'object') return;
  const bad = Object.keys(v).filter((k) => FORBIDDEN_KEYS.has(k));
  if (bad.length > 0) throw refuse(path, `${at.length === 0 ? '' : `${where(at)}: `}unknown key(s) ${bad.join(', ')}`);
  for (const [k, x] of Object.entries(v)) forbiddenKeys(x, [...at, k], path);
}

/** resolve `${env:NAME}` inside string values only (keys untouched); an unset or empty variable refuses; every filled
 *  value is recorded in `fills` */
function interpolate(v: unknown, env: ConfigEntryOptions['env'], at: Array<string | number>, path: string, fills: EnvFill[] = []): unknown {
  if (typeof v === 'string') {
    if (!v.includes('${env:')) return v;
    const out = v.replace(ENV_REF, (_m, name: string) => {
      if (!ENV_NAME.test(name)) throw refuse(path, `${where(at)}: \${env:…} needs a variable name ([A-Za-z_][A-Za-z0-9_]*)`);
      const val = env[name];
      if (val === undefined || val === '') throw refuse(path, `${where(at)}: \${env:${name}} is not set`);
      fills.push({ template: `\${env:${name}}`, value: val });
      return val;
    });
    fills.push({ template: v, value: out });
    return out;
  }
  if (Array.isArray(v)) return v.map((x, i) => interpolate(x, env, [...at, i], path, fills));
  if (v !== null && typeof v === 'object') {
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, interpolate(x, env, [...at, k], path, fills)]));
  }
  return v;
}

function check<S extends z.ZodType>(schema: S, v: unknown, at: Array<string | number>, path: string): z.output<S> {
  const r = schema.safeParse(v);
  if (!r.success) {
    // a typo shows as the unknown key, not as the required field it misspelled
    const first = r.error.issues.find((x) => x.code === 'unrecognized_keys') ?? r.error.issues[0];
    throw refuse(path, first ? describeIssue({ ...first, path: [...at, ...first.path] }) : `${where(at)}: invalid`);
  }
  return r.data;
}

/** a router error's text without any JSON snippet of the definition it quotes (a value may come from the env) */
const routerMessage = (e: unknown): string => {
  const m = e instanceof Error ? e.message : 'invalid';
  const cut = m.indexOf(': {');
  return (cut >= 0 ? m.slice(0, cut) : m).slice(0, 200);
};

function modelRouter(models: unknown, modelsPath: string | undefined, o: ConfigEntryOptions): ModelRouter {
  if (models !== undefined && modelsPath !== undefined) throw refuse(o.path, 'models, modelsPath: name one, not both');
  let registry: Registry;
  if (models !== undefined) {
    const shaped = check(registrySchema, models, ['models'], o.path);
    try { registry = parseRegistry(JSON.stringify(shaped)); } catch (e) { throw refuse(o.path, `models: ${routerMessage(e)}`); }
  } else if (modelsPath !== undefined) {
    const abs = resolve(o.dir, modelsPath);
    let text: string;
    try { text = readFileSync(abs, 'utf8'); } catch (e) { throw refuse(o.path, `modelsPath: cannot read ${abs} (${String((e as { code?: unknown }).code ?? 'error')})`); }
    try { registry = parseRegistry(text); } catch (e) { throw refuse(o.path, `modelsPath: ${e instanceof SyntaxError ? 'not valid JSON' : routerMessage(e)}`); }
  } else {
    const legacy = legacyRegistry({ ...o.env });
    if (legacy === null) throw refuse(o.path, 'models: no model registry: add "models" or "modelsPath", or set STEWARD_PROVIDER_BASE_URL, STEWARD_MODEL and STEWARD_API_KEY');
    registry = legacy;
  }
  // provider keys are read from this environment per call (apiKeyEnv), never from the file
  return new ModelRouter({ env: { ...o.env } }, registry);
}

/** Parse and check a config file's text; throws `SERVE_CONFIG_INVALID` naming `o.path`. */
export function parseConfigEntry(text: string, o: ConfigEntryOptions): ConfigEntry {
  if (Buffer.byteLength(text, 'utf8') > CONFIG_MAX_BYTES) throw refuse(o.path, `larger than ${CONFIG_MAX_BYTES} bytes`);
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { throw refuse(o.path, 'not valid JSON (${env:NAME} goes inside string values only)'); }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw refuse(o.path, 'must be a JSON object { "version": 1, "agents": [ … ] }');
  forbiddenKeys(raw, [], o.path);
  const fills: EnvFill[] = [];
  const filled = interpolate(raw, o.env, [], o.path, fills);
  const scrub = envScrubber(fills);
  try {
    return build(filled, o, scrub);
  } catch (e) {
    // review L2: a check or the router may quote a value; one filled from the environment is never printed
    if (e instanceof ServeStartupError) throw new ServeStartupError(e.code, scrub(e.message));
    throw e;
  }
}

function build(filled: unknown, o: ConfigEntryOptions, scrub: (text: string) => string): ConfigEntry {
  const file = check(fileSchema, filled, [], o.path);

  const agents: Record<string, ServeAgent> = {};
  file.agents.forEach((a, i) => {
    const isAlias = Object.hasOwn(a, 'agentId') || Object.hasOwn(a, 'alias');
    // parsed JSON never holds `undefined`, so the zod output fits the optional fields as they are
    if (isAlias) {
      const { name, agentId, alias, ...common } = check(consoleAliasAgent, a, ['agents', i], o.path);
      if (Object.hasOwn(agents, name)) throw refuse(o.path, `agents.${i}.name: duplicate agent name ${name}`);
      agents[name] = { console: { agentId, alias }, ...common } as unknown as ServeAgent;
    } else {
      const { name, ...rest } = check(codeFreeAgent, a, ['agents', i], o.path);
      if (Object.hasOwn(agents, name)) throw refuse(o.path, `agents.${i}.name: duplicate agent name ${name}`);
      agents[name] = rest as unknown as ServeAgent;
    }
  });

  const mcpServers: Record<string, McpServerConfig> = {};
  for (const [name, s] of Object.entries(file.mcpServers ?? {})) {
    mcpServers[name] = (Object.hasOwn(s, 'url') ? check(httpServer, s, ['mcpServers', name], o.path) : check(stdioServer, s, ['mcpServers', name], o.path)) as McpServerConfig;
  }

  const def: ServeDefinition = {
    provider: modelRouter(file.models, file.modelsPath, o),
    agents,
    ...(file.mcpServers !== undefined ? { mcpServers } : {}),
    ...(file.storage !== undefined ? { storage: file.storage } : {}),
  };
  return { def, limits: { ...file.limits } as Partial<LimitOptions>, mcp: { ...file.tools } as ConfigEntry['mcp'], scrub };
}

/** Read the config file (relative to `cwd`) and parse it. */
export function loadConfigEntry(file: string, env: ConfigEntryOptions['env'], cwd: string): ConfigEntry {
  const abs = resolve(cwd, file);
  let text: string;
  try { text = readFileSync(abs, 'utf8'); } catch (e) {
    throw refuse(file, `cannot read the config file (${String((e as { code?: unknown }).code ?? 'error')})`);
  }
  return parseConfigEntry(text, { path: file, env, dir: dirname(abs) });
}
