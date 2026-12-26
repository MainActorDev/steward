/** steward serve tests: a real serve app on port 0 (createServeHttp + registerRunRoutes + RunManager over an in-memory
 *  SQLite run store and sessions) with a scripted streaming provider; two callers, `Bearer a` and `Bearer b`. */

import { createServeHttp, type ServeHttp, type ServeHttpOptions } from '../../src/serve/server.ts';
import { registerAgentRoutes, registerRunRoutes, type RunRoutesOptions } from '../../src/serve/routes.ts';
import { RunManager } from '../../src/serve/runs.ts';
import { registerOpenAIRoutes } from '../../src/serve/openai/routes.ts';
import { ServeLimits, type LimitOptions } from '../../src/serve/limits.ts';
import { SqliteRunStore } from '../../src/serve/store-sqlite.ts';
import { SqliteStorage } from '../../src/memory/sqlite.ts';
import type { Authenticator } from '../../src/serve/auth.ts';
import type { ServeAgent, ServeCodeAgent, ServeDefinition } from '../../src/serve/define.ts';
import type { ToolRegistry } from '../../src/tools.ts';
import type { RunStore } from '../../src/serve/store.ts';
import type { Provider } from '../../src/provider/types.ts';
import type { AgentLoader } from '../../src/console/agents.ts';
import { ScriptedStreamProvider } from './serve-provider.ts';
import { createTelemetry, type Interceptor } from '../../src/telemetry/hooks.ts';
import type { StewardEvent } from '../../src/telemetry/events.ts';
import type { PriceTable } from '../../src/telemetry/pricing.ts';

export const twoCallers: Authenticator = {
  mode: 'static', ready: () => true,
  authenticate: async (h) => (h === 'Bearer a' ? { ok: true, principal: { id: 'key:aaaaaaaaaaaaaaaa', keyId: 'aaaaaaaaaaaaaaaa' } }
    : h === 'Bearer b' ? { ok: true, principal: { id: 'key:bbbbbbbbbbbbbbbb', keyId: 'bbbbbbbbbbbbbbbb' } }
      : { ok: false, status: 401, code: 'UNAUTHENTICATED' }),
};

export interface ServeAppOptions {
  limits?: Partial<LimitOptions>;
  waitMaxMs?: number;
  holdMaxMs?: number;
  agent?: Partial<ServeCodeAgent>;
  /** more agents next to `support` */
  agents?: Record<string, ServeAgent>;
  tools?: ToolRegistry;
  /** the model provider (default a ScriptedStreamProvider over `script`) */
  provider?: Provider;
  /** Console agents' loaders by agent name */
  consoleAgents?: ReadonlyMap<string, AgentLoader>;
  /** also register the OpenAI-compatible routes */
  openaiRoutes?: boolean;
  /** also register GET /v1/agents */
  agentRoutes?: boolean;
  http?: Partial<ServeHttpOptions>;
  routes?: Partial<RunRoutesOptions>;
  storeSpy?: (s: RunStore) => void;
  /** run on another app's store and sessions (a restart of the same process' data); the store is not opened again */
  reuse?: { store: SqliteRunStore; sessions: SqliteStorage };
  /** the limits' clock (default Date.now) */
  limitsNow?: () => number;
  /** interceptors installed as the CLI does (telemetry on the run manager), given the limits and the run's caller */
  interceptors?: (limits: ServeLimits, callerOf: (traceId: string) => string | null) => Interceptor[];
  /** more telemetry observers, given the same (with `interceptors`) */
  observers?: (limits: ServeLimits, callerOf: (traceId: string) => string | null) => ((e: StewardEvent) => void)[];
  /** telemetry prices (with `interceptors`) */
  prices?: PriceTable;
}

export type ServeApp = Awaited<ReturnType<typeof serveApp>>;

const open: { http: ServeHttp; m: RunManager }[] = [];
/** call in afterEach */
export async function closeServeApps(): Promise<void> {
  for (const o of open.splice(0)) { await o.http.close(); await o.m.close(); }
}

export async function serveApp(script: ConstructorParameters<typeof ScriptedStreamProvider>[0], o: ServeAppOptions = {}) {
  const provider = new ScriptedStreamProvider(script);
  const def: ServeDefinition = {
    provider: o.provider ?? provider, agents: { support: { systemPrompt: 'p', model: 'scripted-model', ...(o.agent ?? {}) }, ...(o.agents ?? {}) },
    ...(o.tools ? { tools: o.tools } : {}),
  };
  const store = o.reuse?.store ?? SqliteRunStore.memory();
  if (o.reuse === undefined) await store.open('t', 60_000, Date.now());
  o.storeSpy?.(store);
  const sessions = o.reuse?.sessions ?? SqliteStorage.memory();
  const logs: string[] = [];
  const log = (l: string): void => { logs.push(l); };
  const limits = new ServeLimits(o.limits ?? {}, o.limitsNow);
  let mref: RunManager | null = null;
  const telemetry = o.interceptors
    ? createTelemetry({
      projectId: 'local', log,
      observers: [(e) => { mref?.observe(e); }, ...(o.observers?.(limits, (t) => mref?.callerOfTrace(t) ?? null) ?? [])],
      interceptors: o.interceptors(limits, (t) => mref?.callerOfTrace(t) ?? null),
      ...(o.prices ? { prices: o.prices } : {}),
    })
    : undefined;
  const m = new RunManager({ store, sessions, def, log, coalesce: { maxMs: 5 }, ...(o.consoleAgents ? { consoleAgents: o.consoleAgents } : {}), ...(telemetry ? { telemetry } : {}) });
  mref = m;
  const http = createServeHttp({ host: '127.0.0.1', port: 0, auth: twoCallers, log, ...(o.http ?? {}) });
  const runRoutes = registerRunRoutes(http.app, {
    manager: m, store, sessions, def, limits, waitMaxMs: o.waitMaxMs ?? 55_000, log, drainMs: 0,
    ...(o.holdMaxMs !== undefined ? { holdMaxMs: o.holdMaxMs } : {}), ...(o.routes ?? {}),
  });
  if (o.agentRoutes) registerAgentRoutes(http.app, def, (name) => m.agentView(name));
  if (o.openaiRoutes) registerOpenAIRoutes(http.app, { def, manager: m, limits, runRoutes, store, sessions, ...(o.holdMaxMs !== undefined ? { holdMaxMs: o.holdMaxMs } : {}) });
  const { port } = await http.listen();
  open.push({ http, m });
  const base = `http://127.0.0.1:${port}`;
  const call = async (method: string, path: string, who: 'a' | 'b' = 'a', body?: unknown, headers: Record<string, string> = {}, signal?: AbortSignal) => {
    const res = await fetch(base + path, {
      method, headers: { authorization: `Bearer ${who}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}), ...(signal ? { signal } : {}),
    });
    const text = await res.text();
    return { status: res.status, headers: res.headers, text, json: (text.startsWith('{') ? JSON.parse(text) : null) as Record<string, any> };
  };
  return { base, call, provider, store, m, limits, logs, http, sessions, def, runRoutes };
}

/** parse an SSE body into blocks (comments and `retry:` dropped) */
export function sse(text: string): Array<{ id?: string; event?: string; data?: unknown }> {
  return text.split('\n\n').filter((b) => b.trim() !== '' && !b.startsWith(':') && !b.startsWith('retry:')).map((b) => {
    const o: { id?: string; event?: string; data?: unknown } = {};
    for (const line of b.split('\n')) {
      const i = line.indexOf(': ');
      const k = line.slice(0, i); const v = line.slice(i + 2);
      if (k === 'id') o.id = v; else if (k === 'event') o.event = v; else if (k === 'data') o.data = JSON.parse(v);
    }
    return o;
  });
}

/** yield to the event loop until `cond` holds (no fixed sleeps) */
export async function until(cond: () => boolean | Promise<boolean>, ms = 5_000): Promise<void> {
  const end = Date.now() + ms;
  while (!(await cond())) {
    if (Date.now() > end) throw new Error('until: timed out');
    await new Promise((r) => setTimeout(r, 2));
  }
}
