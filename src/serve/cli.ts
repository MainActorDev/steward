/** steward — the command line (plan D21): `steward serve <entry file>`. `bin/steward.ts` only gates the Node version
 *  and wires the real process in; everything else lives here so it is type-checked and tested in process.
 *
 *  Startup order: environment (no user code runs on a bad config) → entry file → Console probe (console auth) →
 *  listen. A refusal prints one line `steward serve: <CODE>: <message>` and exits 1; usage errors exit 2. One line per
 *  capability is printed at startup (§9); no key is ever printed. SIGTERM/SIGINT close the server and exit 0. */

import { STEWARD_VERSION } from '../version.ts';
import { parseServeEnv, ServeStartupError, SERVE_DEFAULTS, type ServeConfig } from './config.ts';
import { loadEntry } from './entry.ts';
import { loadConfigEntry, type ConfigEntry } from './config-entry.ts';
import { consoleAuth, noneAuth, staticAuth, AUTH_ACTIVE_TTL_MS, AUTH_INACTIVE_TTL_MS, type Authenticator } from './auth.ts';
import { createServeHttp } from './server.ts';
import { registerAgentRoutes, registerRunRoutes } from './routes.ts';
import { registerOpenAIRoutes } from './openai/routes.ts';
import { RunManager, resumeOnRestartProblem } from './runs.ts';
import { agentModelProblem, agentParamsProblem, readsImages } from './models.ts';
import { mcpTools, McpToolsError, type McpTools } from '../tools/mcp-client.ts';
import { ToolRegistry } from '../tools.ts';
import { agentLoader, AgentLoadError, type AgentLoader } from '../console/agents.ts';
import { consoleExporter, type ConsoleExporter } from '../console/exporter.ts';
import { createTelemetry } from '../telemetry/hooks.ts';
import { budgetHooksFor, ServeLimits } from './limits.ts';
import { SqliteStorage } from '../memory/sqlite.ts';
import { PostgresStorage } from '../memory/postgres.ts';
import type { Storage } from '../memory/contract.ts';
import { resolve } from 'node:path';
import { errorClass } from './node-version.ts';
import { openRunStore } from './store-factory.ts';
import { startStoreRuntime, type StoreRuntime } from './store-runtime.ts';
import { hostname } from 'node:os';
import { randomUUID } from 'node:crypto';
import type { ServeDefinition } from './define.ts';

export interface StewardCliIo {
  argv: readonly string[];
  env: Readonly<Record<string, string | undefined>>;
  out: (s: string) => void;
  err: (s: string) => void;
  cwd?: string;
  /** register a shutdown handler (the bin passes `process.once`) */
  onSignal?: (sig: 'SIGTERM' | 'SIGINT', fn: () => void) => void;
}

export const EXIT = Object.freeze({ OK: 0, REFUSED: 1, USAGE: 2, INTERNAL: 3 });

const USAGE = `usage: steward serve <entry file>
       steward serve --config <steward-serve.json>

  Serves the agents the entry file exports (export default defineServe({ … })) over HTTP, or the agents, models and
  MCP servers a JSON config names (--config or STEWARD_SERVE_CONFIG).
  Settings come from STEWARD_SERVE_* and STEWARD_CONSOLE_* environment variables (docs/serve.md).
`;

/** `serve`'s arguments: an entry file, or `--config <file>` / `--config=<file>`; null for a usage error */
function serveArgs(rest: readonly string[]): { file?: string; config?: string } | null {
  let file: string | undefined;
  let config: string | undefined;
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i]!;
    if (a === '--config') {
      const v = rest[i + 1];
      if (v === undefined || v.startsWith('-') || v === '') return null;
      config = v; i++;
    } else if (a.startsWith('--config=')) {
      config = a.slice('--config='.length);
      if (config === '') return null;
    } else if (!a.startsWith('-') && file === undefined) file = a;
  }
  return { ...(file !== undefined ? { file } : {}), ...(config !== undefined ? { config } : {}) };
}

/** the default store when neither STEWARD_SERVE_STORAGE nor the entry file names one */
export const DEFAULT_STORAGE = 'sqlite:./.steward/serve.db';
/** stored `wait` holds (§6.2a) */
export const WAIT_HOLD_MAX_S = 55;

/** a storage spec safe to print: credentials in a URL are masked */
export function describeStorage(spec: ServeDefinition['storage'] | string | undefined): string {
  if (spec === undefined) return DEFAULT_STORAGE;
  if (typeof spec !== 'string') return 'an app-provided Storage instance';
  if (!/^postgres(ql)?:\/\//.test(spec)) return spec;
  try {
    const u = new URL(spec);
    const auth = u.username !== '' || u.password !== '' ? '***@' : '';
    return `${u.protocol}//${auth}${u.host}${u.pathname}`;
  } catch {
    return 'postgres://(unparsable URL)';
  }
}

/** the run store spec: `STEWARD_SERVE_STORAGE`, else the entry's `runStore`, else its `storage` string, else the
 *  default. An entry Storage instance (sessions only) with no run store named refuses: a silent local default would
 *  split runs from sessions and lose them on a container redeploy. */
export function runStoreSpec(c: ServeConfig, def: ServeDefinition): string {
  if (c.storage !== undefined) return c.storage;
  if (def.runStore !== undefined) return def.runStore;
  if (typeof def.storage === 'string') return def.storage;
  if (def.storage !== undefined) {
    throw new ServeStartupError('SERVE_CONFIG_INVALID', 'storage: the entry file passes a Storage instance for sessions; name the run store too: set STEWARD_SERVE_STORAGE or the entry\'s runStore (sqlite:<path> or postgres://…)');
  }
  return DEFAULT_STORAGE;
}

function startupLines(c: ServeConfig, def: ServeDefinition, port: number, limits: ServeLimits, configFile: string | null): string[] {
  const s = (ms: number): string => `${Math.round(ms / 1_000)} s`;
  const auth = c.auth === 'none' ? 'none (loopback only)' : c.auth === 'static' ? 'static key'
    : `console serve keys (cached ${s(AUTH_ACTIVE_TTL_MS)}, unknown keys ${s(AUTH_INACTIVE_TTL_MS)}; during a Console outage a cached key works ${c.staleIfErrorS} s more: worst-case revocation delay ${AUTH_ACTIVE_TTL_MS / 1_000 + c.staleIfErrorS} s)`;
  const consoleLine = c.consoleUrl !== undefined && c.consoleKey !== undefined
    ? `console: ${new URL(c.consoleUrl).origin}`
    : 'console: off (budgets, approvals, traces and Console agents need STEWARD_CONSOLE_URL and STEWARD_CONSOLE_KEY)';
  const agents = Object.entries(def.agents).map(([name, a]) => ('console' in a ? `${name} (console ${a.console.agentId}@${a.console.alias})` : `${name} (${configFile !== null ? 'code-free' : 'code'})`));
  const l = limits.o;
  const trusted = c.trustProxy.length === 0 ? 'none' : c.trustProxy.map((e) => e.cidr).join(', ');
  const lines = [
    `steward serve ${STEWARD_VERSION}: listening on http://${c.host.includes(':') ? `[${c.host}]` : c.host}:${port}`,
    `auth: ${auth}`,
    consoleLine,
    ...(configFile !== null ? [`config: ${configFile} (JSON)`] : []),
    `agents: ${agents.join(', ')}`,
    // S3 review M4: which agents take pictures (a Console agent's model is the version's, checked per run)
    `images: ${Object.entries(def.agents).map(([name, a]) => `${name} (${'console' in a ? 'per Console version' : readsImages(def.provider, a.model) ? 'yes' : 'no'})`).join(', ')}`,
    `mcp servers: ${def.mcpServers === undefined ? 'none' : Object.keys(def.mcpServers).join(', ')}`,
    'openai: POST /v1/responses, GET /v1/models (agents as models)',
    `storage: ${def.storage !== undefined && typeof def.storage !== 'string'
      ? `sessions: ${describeStorage(def.storage)}; runs: ${describeStorage(runStoreSpec(c, def))}`
      : describeStorage(runStoreSpec(c, def))}`,
    `connections: at most ${c.maxConnections}, ${SERVE_DEFAULTS.perAddressMax} per address; trusted proxies: ${trusted}`,
    `limits: ${l.runsPerMinute} run(s)/min per caller (burst ${l.burst}), ${l.concurrentPerCaller} concurrent per caller, ${l.concurrentRuns} per process; streams ${l.streamsPerRun} per run`,
    `deadlines: request ${s(c.requestTimeoutMs)}, headers ${s(c.headersTimeoutMs)}; holds: wait ${WAIT_HOLD_MAX_S} s, unstored and adapter calls ${c.holdMaxS} s`,
    `retention: runs ${c.retentionRunsDays} d, events ${c.retentionEventsHours} h after a run ends, idempotency keys ${c.retentionIdempotencyHours} h`,
    c.sessionTtlDays === undefined ? 'sessions: kept until deleted (STEWARD_SERVE_SESSION_TTL_DAYS unset)'
      : `sessions: deleted after ${c.sessionTtlDays} d idle (never one with an active or interrupted run)`,
  ];
  if (c.trustProxy.length > 0) {
    lines.push(`behind a reverse proxy: set its idle (read) timeout above ${c.holdMaxS + 10} s (nginx defaults to 60 s: proxy_read_timeout ${c.holdMaxS + 60}s;)`);
  }
  return lines;
}

/** the session Storage: the entry's instance, else one opened on the same spec as the run store (same file or
 *  database, its own tables), so sessions and runs never split */
export async function openSessions(spec: string, def: ServeDefinition, cwd: string): Promise<{ sessions: Storage; owned: boolean }> {
  if (def.storage !== undefined && typeof def.storage !== 'string') return { sessions: def.storage, owned: false };
  if (/^postgres(ql)?:\/\/./.test(spec)) {
    const pg = new PostgresStorage(spec);
    await pg.migrate();
    return { sessions: pg, owned: true };
  }
  const path = spec.slice('sqlite:'.length);
  return { sessions: new SqliteStorage(path === ':memory:' ? ':memory:' : resolve(cwd, path)), owned: true };
}

/** refuse definitions this process can't serve (checked after the environment, before listening) */
function checkAgainstConfig(c: ServeConfig, def: ServeDefinition, path: string, code: 'SERVE_ENTRY_INVALID' | 'SERVE_CONFIG_INVALID'): void {
  // OQ2: never auto-resume a run whose tools might repeat a side effect
  const resume = resumeOnRestartProblem(def);
  if (resume !== null) throw new ServeStartupError(code, `${path}: ${resume}`);
  // every run goes to its agent's model: refuse a model the provider can't serve (never run on another one)
  const model = agentModelProblem(def);
  if (model !== null) throw new ServeStartupError(code, `${path}: ${model}`);
  // a code agent's params must be ones its model takes (never dropped silently: the author can fix the file)
  const params = agentParamsProblem(def);
  if (params !== null) throw new ServeStartupError(code, `${path}: ${params}`);
  if (c.consoleUrl !== undefined && c.consoleKey !== undefined) return;
  for (const [name, a] of Object.entries(def.agents)) {
    if ((a.approvals?.tools.length ?? 0) > 0) {
      throw new ServeStartupError(code, `${path}: agents.${name}: approvals need STEWARD_CONSOLE_URL and STEWARD_CONSOLE_KEY`);
    }
    if ('console' in a) {
      throw new ServeStartupError(code, `${path}: agents.${name}: a Console agent needs STEWARD_CONSOLE_URL and STEWARD_CONSOLE_KEY`);
    }
  }
}

/** run the command; resolves with the exit code (for `serve`, once the server has closed after a signal) */
export async function runStewardCli(cliIo: StewardCliIo): Promise<number> {
  // review L2: once a JSON config is loaded, every line printed hides the values it filled from ${env:…}
  let io = cliIo;
  const [cmd, ...rest] = io.argv;
  if (cmd === undefined || cmd === '--help' || cmd === '-h' || cmd === 'help') {
    io.out(USAGE);
    return cmd === undefined ? EXIT.USAGE : EXIT.OK;
  }
  if (cmd !== 'serve') {
    io.err(`steward: unknown command "${cmd.slice(0, 40)}"\n${USAGE}`);
    return EXIT.USAGE;
  }
  const log = (line: string): void => { io.err(`${line}\n`); };
  try {
    const args = serveArgs(rest);
    if (args === null) { io.err(`steward serve: --config needs a file\n${USAGE}`); return EXIT.USAGE; }
    const config = parseServeEnv(io.env);
    const configFile = args.config ?? config.configPath;
    const file = args.file;
    if (configFile !== undefined && file !== undefined) {
      throw new ServeStartupError('SERVE_CONFIG_INVALID', 'pass an entry file or a JSON config (--config / STEWARD_SERVE_CONFIG), not both');
    }
    let def: ServeDefinition;
    let fromConfig: ConfigEntry | null = null;
    if (configFile !== undefined) {
      fromConfig = loadConfigEntry(configFile, io.env, io.cwd ?? process.cwd());
      const scrub = fromConfig.scrub;
      io = { ...cliIo, out: (s) => cliIo.out(scrub(s)), err: (s) => cliIo.err(scrub(s)) };
      def = fromConfig.def;
      checkAgainstConfig(config, def, configFile, 'SERVE_CONFIG_INVALID');
    } else {
      if (file === undefined) throw new ServeStartupError('SERVE_ENTRY_INVALID', 'no entry file given; usage: steward serve ./agents.ts (or --config steward-serve.json)');
      def = await loadEntry(file, io.cwd ?? process.cwd());
      checkAgainstConfig(config, def, file, 'SERVE_ENTRY_INVALID');
    }

    let auth: Authenticator;
    if (config.auth === 'console' && config.consoleUrl !== undefined && config.consoleKey !== undefined) {
      const ca = consoleAuth({ url: config.consoleUrl, key: config.consoleKey, staleIfErrorS: config.staleIfErrorS, log, ...(config.consoleProject !== undefined ? { projectId: config.consoleProject } : {}) });
      await ca.probe();
      auth = ca;
    } else if (config.auth === 'static' && config.staticKey !== undefined) {
      auth = staticAuth(config.staticKey);
    } else {
      auth = noneAuth();
    }

    // the run store: lease (one process per store), restart recovery, renewals and the hourly purge
    let leaseLost = false;
    let stopServe: (() => void) | null = null;
    const store = openRunStore(runStoreSpec(config, def), { cwd: io.cwd ?? process.cwd(), ...(def.hooks?.redact ? { redact: def.hooks.redact } : {}) });
    let runtime: StoreRuntime;
    try {
      runtime = await startStoreRuntime({
        store, owner: `${hostname()}:${process.pid}:${randomUUID().slice(0, 8)}`, log,
        retention: { runsMs: config.retentionRunsDays * 86_400_000, eventsAfterEndMs: config.retentionEventsHours * 3_600_000, idempotencyMs: config.retentionIdempotencyHours * 3_600_000 },
        onLeaseLost: () => { leaseLost = true; stopServe?.(); }, deferPurge: true,
      });
    } catch (e) {
      await store.close().catch(() => {});
      throw e;
    }
    let sessions: Storage;
    let ownSessions = false;
    try {
      ({ sessions, owned: ownSessions } = await openSessions(runStoreSpec(config, def), def, io.cwd ?? process.cwd()));
      if (config.sessionTtlDays !== undefined && typeof sessions.deleteSession !== 'function') {
        if (ownSessions) await (sessions as { close?: () => unknown }).close?.();
        throw new ServeStartupError('SERVE_CONFIG_INVALID', "STEWARD_SERVE_SESSION_TTL_DAYS: the session storage can't delete sessions (no deleteSession); unset it or use a storage that can");
      }
    } catch (e) {
      await runtime.stop().catch(() => {});
      throw e;
    }
    const closeSessions = async (): Promise<void> => { if (ownSessions) await (sessions as { close?: () => unknown }).close?.(); };

    // MCP tools (S1's mcpTools): connected before listening, next to the code tools; closed after the drain
    let mcp: McpTools | null = null;
    let served: ServeDefinition = def;
    if (def.mcpServers !== undefined && Object.keys(def.mcpServers).length > 0) {
      try {
        mcp = await mcpTools(def.mcpServers, {
          ...fromConfig?.mcp,
          reservedNames: def.tools?.list().map((t) => t.name) ?? [],
          log: (e) => { log(`serve: ${e.event} ${e.server}`); },
        });
      } catch (e) {
        await closeSessions().catch(() => {});
        await runtime.stop().catch(() => {});
        if (e instanceof McpToolsError) throw new ServeStartupError(e.code, e.message);
        throw e;
      }
      const merged = new ToolRegistry();
      for (const t of def.tools?.list() ?? []) merged.register(t);
      for (const t of mcp.tools) merged.register(t);
      served = { ...def, tools: merged };
    }
    // Console agents: one loader per agent (refreshing in the background); an agent with no version and no fallback
    // answers 503 AGENT_UNAVAILABLE until a load succeeds
    const loaders = new Map<string, AgentLoader>();
    if (config.consoleUrl !== undefined && config.consoleKey !== undefined) {
      for (const [name, a] of Object.entries(def.agents)) {
        if (!('console' in a)) continue;
        loaders.set(name, agentLoader({
          url: config.consoleUrl, key: config.consoleKey, agentId: a.console.agentId, alias: a.console.alias,
          ...(a.fallback !== undefined ? { fallback: a.fallback } : {}), log,
        }));
      }
      await Promise.all([...loaders].map(([name, l]) => l.ready().catch((e: unknown) => {
        log(`serve: agents.${name}: no version yet (${e instanceof AgentLoadError ? e.code : errorClass(e)}); runs answer 503 AGENT_UNAVAILABLE until it loads`);
      })));
    }
    const closeExtras = async (): Promise<void> => {
      await Promise.all([...loaders.values()].map((l) => l.close().catch(() => {})));
      await mcp?.close().catch(() => {});
    };
    // telemetry: always (model events on the run's stream, usage and cost on the row); to the Console when one is set,
    // with trace.caller for serve-key callers and content capture skipped for unstored runs (§7, r4 N2b)
    let manager: RunManager | null = null;
    const exporter: ConsoleExporter | null = config.consoleUrl !== undefined && config.consoleKey !== undefined
      ? consoleExporter({
        url: `${config.consoleUrl.replace(/\/+$/, '')}/v1/events`, key: config.consoleKey, log,
        content: { skip: (c) => manager?.skipContent(c) ?? true },
        // D16: the project budget guard (denies model calls while the project is at its hard limit; admission reads it)
        budget: true,
        ...(Object.values(def.agents).some((a) => (a.approvals?.tools.length ?? 0) > 0) ? {
          approvals: {
            // option 1: each agent's own list, through the calling run's trace
            tools: (t: string, _a: Record<string, unknown>, ctx: { traceId: string }) => manager?.approvalGated(t, ctx) ?? true,
            onWait: (i: { traceId: string; approvalId: string; tool: string; expiresAt: string }) => manager?.onApprovalWait(i),
            onSettle: (i: { traceId: string; approvalId: string; outcome: string }) => manager?.onApprovalSettle(i),
          },
        } : {}),
      })
      : null;
    // one set of limits for every way in: a caller's runs, waiters and streams count the same through either API
    const limits = new ServeLimits(fromConfig?.limits ?? {});
    if (exporter) limits.projectBudget = () => exporter.budget;
    // S4: the serve key guard and local accounting (the key's and the project's spend since the last answer)
    const budget = budgetHooksFor(limits, auth, (t) => manager?.callerOfTrace(t) ?? null);
    const telemetry = createTelemetry({
      projectId: config.consoleProject ?? 'local', log,
      observers: [...(exporter ? [exporter.observe] : []), (e) => { manager?.observe(e); },...budget.observers, ...(def.hooks?.observers ?? [])],
      // S4: the serve key guard (last known key state) before the exporter's project guard and approvals
      interceptors: [...(def.hooks?.interceptors ?? []), ...budget.interceptors, ...(exporter ? exporter.interceptors : [])],
    });
    manager = new RunManager({ store, sessions, def: served, log, telemetry, consoleAgents: loaders });
    if (config.sessionTtlDays !== undefined) {
      const ttlMs = config.sessionTtlDays * 86_400_000;
      const runs = manager;
      runtime.setSessionExpiry(async (at) => {
        const n = await runs.expireIdleSessions(at, ttlMs);
        if (n > 0) log(`serve: deleted ${n} session(s) idle over ${config.sessionTtlDays} d`);
      });
    }
    const closeExporter = async (): Promise<void> => { await exporter?.close(); };

    const http = createServeHttp({
      host: config.host, port: config.port, auth, trustProxy: config.trustProxy, corsOrigins: config.corsOrigins,
      requestTimeoutMs: config.requestTimeoutMs, headersTimeoutMs: config.headersTimeoutMs, maxConnections: config.maxConnections, log,
    });
    const runs = manager;
    registerAgentRoutes(http.app, def, (name) => runs.agentView(name));
    const runRoutes = registerRunRoutes(http.app, { manager, store, sessions, def: served, limits, waitMaxMs: WAIT_HOLD_MAX_S * 1_000, holdMaxMs: config.holdMaxS * 1_000, drainMs: config.drainMs, log });
    registerOpenAIRoutes(http.app, { def: served, manager, limits, runRoutes, store, sessions, holdMaxMs: config.holdMaxS * 1_000 });
    let port: number;
    try {
      ({ port } = await http.listen());
    } catch (e) {
      await closeExtras();
      await closeSessions().catch(() => {});
      await runtime.stop().catch(() => {});
      const code = (e as { code?: unknown }).code;
      throw new ServeStartupError('SERVE_CONFIG_INVALID', `STEWARD_SERVE_HOST/STEWARD_SERVE_PORT: cannot listen on ${config.host}:${config.port} (${typeof code === 'string' ? code : 'error'})`);
    }
    io.out(`${startupLines(config, def, port, limits, configFile !== undefined ? resolve(io.cwd ?? process.cwd(), configFile) : null).join('\n')}\n`);
    // retention and the session TTL start once the server answers (review L7: a large purge never delays startup)
    runtime.startPurging();
    const rec = runtime.recovery;
    if (rec.requeued.length + rec.interrupted.length + rec.interruptedBefore.length + rec.failedUnstored.length > 0) {
      const back = await manager.recover(rec);
      io.out(`store: after a restart, ${rec.requeued.length} queued run(s) start again, ${rec.interrupted.length + rec.interruptedBefore.length} interrupted: ${back.started.length - rec.requeued.length < 0 ? 0 : back.started.length - rec.requeued.length} resumed on their own (resumeOnRestart), ${back.left.length} wait for POST /v1/runs/{id}/resume; ${rec.failedUnstored.length} unstored run(s) failed (SERVE_RESTARTED)\n`);
    }

    return await new Promise<number>((resolveExit) => {
      let closing = false;
      const stop = (): void => {
        if (closing) return;
        closing = true;
        http.close().then(() => manager.close()).then(closeExtras).then(closeExporter).then(closeSessions).then(() => runtime.stop()).then(
          () => { io.out('steward serve: stopped\n'); resolveExit(leaseLost ? EXIT.REFUSED : EXIT.OK); },
          (e: unknown) => { io.err(`steward serve: INTERNAL: close failed (${errorClass(e)})\n`); resolveExit(EXIT.INTERNAL); },
        );
      };
      stopServe = stop;
      io.onSignal?.('SIGTERM', stop);
      io.onSignal?.('SIGINT', stop);
    });
  } catch (e) {
    if (e instanceof ServeStartupError) {
      io.err(`steward serve: ${e.code}: ${e.message}\n`);
      return EXIT.REFUSED;
    }
    // the class and code only: a message could carry a URL, a value from the environment or content
    io.err(`steward serve: INTERNAL: ${errorClass(e)}; please report it\n`);
    return EXIT.INTERNAL;
  }
}
