/** steward serve — load and check the entry file (plan D4, §6.1). The loader imports the file once at startup; a throw,
 *  a missing default export or a bad shape refuses startup with `SERVE_ENTRY_INVALID` and the file's path. Objects are
 *  strict: an unknown key (a typo such as `agnets`) refuses instead of silently dropping a setting. */

import { resolve } from 'node:path';
import { CALLER_PARAMS } from './openai/responses.ts';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import { ServeStartupError } from './config.ts';
import { AGENT_NAME_RE, type ServeDefinition } from './define.ts';
import { AGENT_ALIAS_RE, AGENT_ID_RE, parseAgentConfig } from '../console/agents.ts';

const fn = (what: string) => z.custom<(...a: never[]) => unknown>((v) => typeof v === 'function', { message: `must be ${what}` });
const objWith = (what: string, methods: readonly string[]) => z.custom<object>(
  (v) => v !== null && typeof v === 'object' && methods.every((m) => typeof (v as Record<string, unknown>)[m] === 'function'),
  { message: `must be ${what}` },
);

const policy = z.strictObject({ name: z.string().min(1), allows: z.enum(['read', 'draft', 'act']) });
const budget = z.strictObject({
  maxHops: z.number().int().positive().optional(),
  maxTokens: z.number().int().positive().optional(),
  wallMs: z.number().int().positive().max(2 ** 31 - 1).optional(),
});
/** the settings every agent kind shares (the entry file and the JSON config entry check them the same way) */
export const agentCommon = {
  description: z.string().max(1_000).optional(),
  policy: policy.optional(),
  budget: budget.optional(),
  approvals: z.strictObject({ tools: z.array(z.string().min(1)) }).optional(),
  exposeToolIO: z.boolean().optional(),
  resumeOnRestart: z.boolean().optional(),
  callerParams: z.array(z.enum(CALLER_PARAMS)).refine((a) => new Set(a).size === a.length, 'duplicate').optional(),
};
/** a code agent's model params (checked against the provider at startup: `agentParamsProblem`) */
export const agentParams = z.record(z.string().min(1).max(64), z.union([z.string().max(1_000), z.number(), z.boolean(), z.null()]));
const codeAgent = z.strictObject({
  ...agentCommon,
  systemPrompt: z.string().min(1),
  model: z.string().min(1),
  tools: z.array(z.string().min(1)).optional(),
  params: agentParams.optional(),
});
const consoleAgent = z.strictObject({
  ...agentCommon,
  console: z.strictObject({
    agentId: z.string().regex(AGENT_ID_RE, `must match ${AGENT_ID_RE}`),
    alias: z.string().regex(AGENT_ALIAS_RE, `must match ${AGENT_ALIAS_RE}`),
  }),
  fallback: z.custom<object>((v) => parseAgentConfig(v) !== null, { message: 'must be { systemPrompt, model, tools, params }' }).optional(),
});
const agent = z.union([codeAgent, consoleAgent]);

export const STORAGE_RE = /^(sqlite:.+|postgres(ql)?:\/\/.+)$/;
const definitionSchema = z.strictObject({
  provider: objWith('a Provider or ModelRouter (an object with complete())', ['complete']),
  agents: z.record(z.string(), agent)
    .refine((a) => Object.keys(a).length > 0, { message: 'at least one agent' })
    .superRefine((a, ctx) => {
      for (const name of Object.keys(a)) {
        if (!AGENT_NAME_RE.test(name)) ctx.addIssue({ code: 'custom', path: [name], message: `agent names must match ${AGENT_NAME_RE}` });
      }
    }),
  tools: objWith('a ToolRegistry', ['register', 'get', 'list']).optional(),
  mcpServers: z.record(z.string(), z.record(z.string(), z.unknown())).optional(),
  storage: z.union([
    z.string().regex(STORAGE_RE, 'must be sqlite:<path>, postgres://… or a Storage instance'),
    objWith('a Storage instance', ['createSession', 'getSession']),
  ]).optional(),
  runStore: z.string().regex(STORAGE_RE, 'must be sqlite:<path> or postgres://…').optional(),
  hooks: z.strictObject({
    interceptors: z.array(z.unknown()).optional(),
    observers: z.array(fn('a function')).optional(),
    redact: fn('a function (text, info) => string').optional(),
  }).optional(),
});

/** the first problem, as `path: what` (names keys of the operator's own file, never values) */
export function describeIssue(issue: z.core.$ZodIssue): string {
  const where = issue.path.map(String).join('.');
  if (issue.code === 'unrecognized_keys') return `${where === '' ? '' : `${where}: `}unknown key(s) ${issue.keys.join(', ')}`;
  if (issue.code === 'invalid_union') {
    // an agent that is neither kind: show the closest branch's first problem
    const inner = issue.errors.map((e) => e[0]).filter((e): e is z.core.$ZodIssue => e !== undefined)
      .sort((a, b) => b.path.length - a.path.length)[0];
    if (inner) return describeIssue({ ...inner, path: [...issue.path, ...inner.path] });
    return `${where}: must be a code agent { systemPrompt, model } or a Console agent { console: { agentId, alias } }`;
  }
  return `${where === '' ? '(root)' : where}: ${issue.message}`;
}

/** Check a default export; returns it unchanged or throws `SERVE_ENTRY_INVALID` naming `path`. */
export function checkServeDefinition(value: unknown, path: string): ServeDefinition {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new ServeStartupError('SERVE_ENTRY_INVALID', `${path}: the default export must be defineServe({ … })`);
  }
  const r = definitionSchema.safeParse(value);
  if (!r.success) {
    const first = r.error.issues[0];
    throw new ServeStartupError('SERVE_ENTRY_INVALID', `${path}: ${first ? describeIssue(first) : 'invalid'}`);
  }
  return value as ServeDefinition;
}

/** Import the entry file once and check its default export. */
export async function loadEntry(file: string, cwd: string = process.cwd()): Promise<ServeDefinition> {
  const abs = resolve(cwd, file);
  let mod: Record<string, unknown>;
  try {
    mod = await import(pathToFileURL(abs).href) as Record<string, unknown>;
  } catch (e) {
    const name = e instanceof Error ? e.name : typeof e;
    const msg = e instanceof Error ? (e.message.split('\n')[0] ?? '').slice(0, 200) : '';
    throw new ServeStartupError('SERVE_ENTRY_INVALID', `${abs}: the entry file could not be loaded (${name}${msg === '' ? '' : `: ${msg}`})`);
  }
  if (!Object.hasOwn(mod, 'default')) {
    throw new ServeStartupError('SERVE_ENTRY_INVALID', `${abs}: the default export must be defineServe({ … })`);
  }
  return checkServeDefinition(mod['default'], abs);
}
