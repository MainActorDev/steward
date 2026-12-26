/** steward serve — the entry-file contract (plan D4, §6.1).
 *
 *    // agents.ts — run with: steward serve ./agents.ts
 *    export default defineServe({ provider, tools, mcpServers, agents: { support: { systemPrompt, model, tools } } });
 *
 *  `defineServe` only types the object (as Vite's `defineConfig` does); `loadEntry` (./entry.ts) checks the shape at
 *  startup and refuses with `SERVE_ENTRY_INVALID` and the file's path. */

import type { Provider } from '../provider/types.ts';
import type { ToolRegistry, Policy } from '../tools.ts';
import type { LoopBudget } from '../loop.ts';
import type { Storage } from '../memory/contract.ts';
import type { Interceptor, Observer } from '../telemetry/hooks.ts';
import type { RedactFn } from '../console/redact.ts';
import type { AgentConfig } from '../console/agents.ts';
import type { McpServerConfig } from '../tools/mcp-client.ts';
import type { CallerParam } from './openai/responses.ts';
import type { ModelParams } from '../provider/params.ts';

/** agent names are the adapter's `model` values */
export const AGENT_NAME_RE = /^[a-z0-9][a-z0-9-]{0,62}$/;

/** settings every agent kind shares */
export interface ServeAgentCommon {
  /** shown by `GET /v1/agents` */
  description?: string;
  /** the tool policy; default READ_ONLY */
  policy?: Policy;
  /** per-run budget; unset fields take the loop's defaults */
  budget?: Partial<LoopBudget>;
  /** tools whose calls wait for a person's decision in the Console (needs a Console) */
  approvals?: { tools: string[] };
  /** tool args and results appear in the run API's events and messages (default off) */
  exposeToolIO?: boolean;
  /** the agent's tools are idempotent: a run cut by a restart resumes on its own (OQ2) */
  resumeOnRestart?: boolean;
  /** OpenAI adapter: the request parameters a caller may set for this agent (default none: the agent owns its prompt
   *  and sampling). `tools`, `tool_choice`, `reasoning` and `text.format` can't be opted in. */
  callerParams?: readonly CallerParam[];
}

/** an agent written in code */
export interface ServeCodeAgent extends ServeAgentCommon {
  systemPrompt: string;
  /** a model id or combo id the provider knows */
  model: string;
  /** the allow-list over code tools and MCP tools (`<server>__<tool>`); default none */
  tools?: string[];
  /** model parameters sent on every call (e.g. `temperature`), checked at startup against what the provider sends for
   *  `model`: an unknown key or an invalid value refuses startup. A caller's opted-in `callerParams` override them for
   *  that run. `null` means unset. */
  params?: ModelParams;
}

/** an agent versioned in the Console, loaded by id and alias (needs `STEWARD_CONSOLE_URL` + `STEWARD_CONSOLE_KEY`) */
export interface ServeConsoleAgent extends ServeAgentCommon {
  console: { agentId: string; alias: string };
  /** used until the first load succeeds, and while the Console can't be reached */
  fallback?: AgentConfig;
}

export type ServeAgent = ServeCodeAgent | ServeConsoleAgent;

export interface ServeHooks {
  interceptors?: Interceptor[];
  observers?: Observer[];
  /** the app's redaction, run after the built-in patterns on every text serve stores (§7) */
  redact?: RedactFn;
}

export interface ServeDefinition {
  provider: Provider;
  agents: Record<string, ServeAgent>;
  /** code tools */
  tools?: ToolRegistry;
  mcpServers?: Record<string, McpServerConfig>;
  /** `sqlite:<path>` or `postgres://…` (sessions AND runs), or a Storage instance (sessions only: then name the run
   *  store with `runStore` or `STEWARD_SERVE_STORAGE`); default SQLite under `./.steward/` */
  storage?: string | Storage;
  /** the run store (`sqlite:<path>` or `postgres://…`); required when `storage` is a Storage instance */
  runStore?: string;
  hooks?: ServeHooks;
}

/** types the entry file's default export; returns its argument unchanged */
export function defineServe<T extends ServeDefinition>(definition: T): T {
  return definition;
}
