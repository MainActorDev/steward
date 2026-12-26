/** MCP client tool source (`steward serve` plan §12a, S1; D6, D7, D8, §13d, §15): `mcpTools(servers, opts)` connects to
 *  MCP servers over stdio or streamable HTTP and hands their tools out as `ToolDef`s named `<server>__<tool>`.
 *
 *  - Names (D6): a server name matches `^[a-zA-Z0-9-]{1,24}$`; the full name must pass the provider tool-name rule
 *    `^[a-zA-Z0-9_-]{1,64}$`; a collision with a code tool (`reservedNames`) or another server's tool refuses startup.
 *  - The list is fixed at startup (D7): each tool's description + input schema is hashed and logged; a
 *    `notifications/tools/list_changed` is logged once per connection and ignored; after a reconnect a tool whose hash
 *    changed (or that vanished) stays `TOOL_UNAVAILABLE` until restart.
 *  - Stdio (D8, M1): no shell, a fixed `cwd`, and an env of exactly `PATH` plus the listed keys. The SDK merges its own
 *    default list (`HOME, LOGNAME, SHELL, TERM, USER` on POSIX) under an explicit env, so every other key of that list
 *    is passed as `undefined` (Node's `spawn` drops those). stderr goes to a bounded ring, never to results or logs.
 *    A dead child is restarted with backoff (1 s doubling to 30 s); meanwhile its tools answer `TOOL_UNAVAILABLE`.
 *  - Streamable HTTP (§15 SSRF): https, or http only for a loopback host; every request goes through `pinnedFetch`
 *    (`node:http(s)` with an explicit `Agent`, the address guard resolving and checking EVERY hop, the connection pinned
 *    to the checked address, never following a redirect itself). The SDK's default `redirectPolicy: 'same-origin'`
 *    follows a same-origin 307/308 by calling this fetch again (so the new hop is re-resolved and re-guarded: DNS
 *    rebinding is refused) and treats a cross-origin redirect as an error. Private addresses need `allowPrivateNetwork`;
 *    link-local and cloud metadata addresses are refused always.
 *  - Calls: a per-call timeout (default 60 s) cut to the run's `deadlineAt` and composed with the run's abort signal;
 *    `isError` results become tool errors; text is cut at 64 KiB with a marker; non-text parts become placeholders.
 *  Failure codes on the tool span (via `ToolError`): `TOOL_UNAVAILABLE`, `TOOL_TIMEOUT`, `ABORTED`, `TOOL_THREW`. */

import { createHash } from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import net, { type LookupFunction } from 'node:net';
import { Readable } from 'node:stream';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { DEFAULT_INHERITED_ENV_VARS, StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import { ErrorCode, McpError, ToolListChangedNotificationSchema } from '@modelcontextprotocol/sdk/types.js';
import { addressAllowed, GuardError, resolveChecked, systemResolver, unmapIpv4, type ResolvedAddress, type Resolver } from '../net/address-guard.ts';
import { ToolError, type Permission, type ToolDef } from '../tools.ts';
import { STEWARD_VERSION } from '../version.ts';

// ── config ──────────────────────────────────────────────────────────────────────────────────────────────────────

interface McpServerCommon {
  /** the permission every tool of this server needs (default `'act'`: MCP tool annotations are untrusted hints) */
  permission?: Permission;
  /** per-call timeout for this server's tools (default: `McpToolsOptions.callTimeoutMs`) */
  callTimeoutMs?: number;
}
export interface McpStdioServer extends McpServerCommon {
  command: string;
  args?: string[];
  /** the child's env besides `PATH` — nothing else of this process is passed */
  env?: Record<string, string>;
  /** default: this process's cwd at startup */
  cwd?: string;
}
export interface McpHttpServer extends McpServerCommon {
  url: string;
  headers?: Record<string, string>;
  /** allow private, loopback and CGNAT addresses for this server (link-local and metadata stay refused) */
  allowPrivateNetwork?: boolean;
}
export type McpServerConfig = McpStdioServer | McpHttpServer;

export interface BackoffOptions { initialMs?: number; maxMs?: number }

export interface McpToolsOptions {
  /** names already taken (code tools): a clash refuses startup */
  reservedNames?: Iterable<string>;
  callTimeoutMs?: number;
  resultMaxBytes?: number;
  connectTimeoutMs?: number;
  reconnect?: BackoffOptions;
  /** codes, names and hashes only — never arguments, results, stderr, URLs or headers */
  log?: (e: McpLogEvent) => void;
  /** test seams for HTTP servers: the DNS resolver, the base address check (link-local/metadata stay refused) and an
   *  extra trusted CA */
  resolver?: Resolver;
  allow?: (addr: string) => boolean;
  ca?: string | Buffer;
}

export type McpLogEvent =
  | { event: 'mcp.connected'; server: string; transport: 'stdio' | 'http'; tools: Array<{ name: string; hash: string }> }
  | { event: 'mcp.list_changed_ignored'; server: string }
  | { event: 'mcp.down'; server: string; retryInMs: number }
  | { event: 'mcp.reconnect_failed'; server: string; attempt: number; retryInMs: number }
  | { event: 'mcp.reconnected'; server: string }
  | { event: 'mcp.tool_changed'; server: string; tool: string };

export type McpToolsErrorCode = 'SERVE_TOOL_NAME' | 'SERVE_TOOL_COLLISION' | 'SERVE_CONFIG_INVALID' | 'SERVE_MCP_CONNECT';

/** A startup refusal. `message` names the server (and tool), never a URL, header, command line or server text. */
export class McpToolsError extends Error {
  readonly code: McpToolsErrorCode;
  readonly server: string | undefined;
  /** for `SERVE_MCP_CONNECT`: `blocked_address`, `dns`, `redirect`, `timeout` or `connect` */
  readonly reason: string | undefined;
  constructor(code: McpToolsErrorCode, message: string, server?: string, reason?: string) {
    super(message);
    this.name = 'McpToolsError';
    this.code = code;
    this.server = server;
    this.reason = reason;
  }
}

export interface McpTools {
  tools: ToolDef[];
  status(): Record<string, 'up' | 'down' | 'closed'>;
  /** the last 8 KiB a stdio server wrote to stderr (for operator diagnostics; never sent to telemetry) */
  stderr(server: string): string;
  close(): Promise<void>;
}

export const DEFAULT_CALL_TIMEOUT_MS = 60_000;
export const DEFAULT_RESULT_MAX_BYTES = 64 * 1024;
export const DEFAULT_CONNECT_TIMEOUT_MS = 15_000;
const STDERR_RING_BYTES = 8 * 1024;
const MAX_TIMER_MS = 2 ** 31 - 1;
const SERVER_NAME_RE = /^[a-zA-Z0-9-]{1,24}$/;
const TOOL_NAME_RE = /^[a-zA-Z0-9_-]{1,64}$/;

/** reconnect delay before attempt `attempt` (0-based): `initialMs` doubling, capped at `maxMs` (1 s → 30 s) */
export function backoffMs(attempt: number, o: BackoffOptions = {}): number {
  const initial = o.initialMs ?? 1_000;
  const max = o.maxMs ?? 30_000;
  return Math.min(max, initial * 2 ** Math.min(Math.max(0, attempt), 30));
}

/** the longest prefix of `s` of at most `maxBytes` UTF-8 bytes that ends on a character boundary */
export function cutUtf8(s: string, maxBytes: number): string {
  const b = Buffer.from(s, 'utf8');
  if (b.length <= maxBytes) return s;
  let end = Math.max(0, maxBytes);
  while (end > 0 && (b[end]! & 0xc0) === 0x80) end--;
  return b.subarray(0, end).toString('utf8');
}

function tailUtf8(s: string, maxBytes: number): string {
  const b = Buffer.from(s, 'utf8');
  if (b.length <= maxBytes) return s;
  let start = b.length - maxBytes;
  while (start < b.length && (b[start]! & 0xc0) === 0x80) start++;
  return b.subarray(start).toString('utf8');
}

function cutResult(s: string, maxBytes: number): string {
  const full = Buffer.byteLength(s);
  if (full <= maxBytes) return s;
  const kept = cutUtf8(s, maxBytes);
  return `${kept}\n[result cut: ${Buffer.byteLength(kept)} of ${full} bytes kept]`;
}

function canonical(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(canonical);
  if (v !== null && typeof v === 'object') {
    return Object.fromEntries(Object.keys(v as object).sort().map((k) => [k, canonical((v as Record<string, unknown>)[k])]));
  }
  return v;
}

/** D7: what a tool means to the model — its description and input schema */
function toolHash(description: string, schema: unknown): string {
  return createHash('sha256').update(JSON.stringify(canonical({ description, inputSchema: schema }))).digest('hex');
}

/** a short label from server-supplied metadata: one line, no brackets, at most 100 chars */
const label = (v: unknown): string => (typeof v === 'string' ? v.replace(/[\r\n[\]]+/g, ' ').slice(0, 100) : 'unknown');
const b64Bytes = (v: unknown): number => (typeof v === 'string' ? Buffer.byteLength(v, 'base64') : 0);

/** a tool result as text for the model: text parts as is, other parts as placeholders, cut at `maxBytes` */
export function formatResult(result: unknown, maxBytes: number): string {
  const r = (result ?? {}) as { content?: unknown; structuredContent?: unknown };
  const parts: string[] = [];
  for (const raw of Array.isArray(r.content) ? r.content : []) {
    const c = (raw ?? {}) as Record<string, unknown>;
    switch (c['type']) {
      case 'text': parts.push(typeof c['text'] === 'string' ? c['text'] : ''); break;
      case 'image': parts.push(`[image: ${label(c['mimeType'])}, ${b64Bytes(c['data'])} bytes]`); break;
      case 'audio': parts.push(`[audio: ${label(c['mimeType'])}, ${b64Bytes(c['data'])} bytes]`); break;
      case 'resource_link': parts.push(`[resource link: ${label(c['name'])}${typeof c['mimeType'] === 'string' ? ` (${label(c['mimeType'])})` : ''}]`); break;
      case 'resource': {
        const res = (c['resource'] ?? {}) as Record<string, unknown>;
        parts.push(typeof res['text'] === 'string' ? res['text'] : `[resource: ${label(res['mimeType'])}, ${b64Bytes(res['blob'])} bytes]`);
        break;
      }
      default: parts.push(`[${label(c['type'])} content]`);
    }
  }
  const text = parts.length === 0 && r.structuredContent !== undefined ? JSON.stringify(r.structuredContent) : parts.join('\n');
  return cutResult(text, maxBytes);
}

// ── addresses ───────────────────────────────────────────────────────────────────────────────────────────────────

/** refused for every server, `allowPrivateNetwork` or not: link-local (incl. 169.254.169.254) and cloud metadata */
const METADATA = new net.BlockList();
METADATA.addSubnet('169.254.0.0', 16, 'ipv4');
METADATA.addAddress('100.100.100.200', 'ipv4'); // Alibaba Cloud metadata (inside CGNAT, which allowPrivateNetwork opens)
METADATA.addSubnet('fe80::', 10, 'ipv6');
METADATA.addAddress('fd00:ec2::254', 'ipv6'); // AWS IMDS over IPv6 (inside ULA)
const LOOPBACK = new net.BlockList();
LOOPBACK.addSubnet('127.0.0.0', 8, 'ipv4');
LOOPBACK.addAddress('::1', 'ipv6');

function inList(list: net.BlockList, addr: string): boolean {
  const fam = net.isIP(addr);
  if (fam === 4) return list.check(addr, 'ipv4');
  if (fam !== 6) return false;
  const mapped = unmapIpv4(addr);
  return mapped !== null ? list.check(mapped, 'ipv4') : list.check(addr, 'ipv6');
}
/** true for link-local and cloud metadata addresses (in any IPv4-mapped spelling); non-IPs count as metadata */
export function isMetadataAddress(addr: string): boolean { return net.isIP(addr) === 0 || inList(METADATA, addr); }
const isLoopbackAddress = (addr: string): boolean => inList(LOOPBACK, addr);
const isLoopbackHost = (host: string): boolean => host.toLowerCase() === 'localhost' || isLoopbackAddress(host);

/** parses a configured MCP URL in our own `try` (a parse error carries the whole URL, tokens included) */
function checkMcpUrl(raw: unknown): URL | null {
  if (typeof raw !== 'string') return null;
  let u: URL;
  try { u = new URL(raw); } catch { return null; }
  if (u.username || u.password) return null;
  if (u.protocol === 'https:') return u;
  if (u.protocol === 'http:' && isLoopbackHost(u.hostname.replace(/^\[|\]$/g, ''))) return u;
  return null;
}

/** a guard refusal inside `pinnedFetch` (the reason class only, never the URL) */
export class McpFetchRefusal extends Error {
  readonly reason: string;
  constructor(reason: string) { super(`MCP request refused: ${reason}`); this.name = 'McpFetchRefusal'; this.reason = reason; }
}

export interface PinnedFetchOptions {
  allowPrivateNetwork?: boolean;
  resolver?: Resolver;
  allow?: (addr: string) => boolean;
  ca?: string | Buffer;
  /** total deadline of a non-GET request: DNS, connect, TLS, headers and body */
  requestTimeoutMs: number;
  /** a GET opens the server's event stream, which lives long: only its response headers have a deadline */
  streamHeadersTimeoutMs: number;
  /** response body cap of a non-GET request (default 16 MiB) */
  maxBodyBytes?: number;
  /** per hop: the status, or the refusal reason */
  onHop?: (h: { status?: number; refusal?: string }) => void;
}

export type PinnedFetch = (url: string | URL, init?: RequestInit) => Promise<Response>;

/** `fetch` for MCP over streamable HTTP: one request per call, never follows a redirect (the SDK's same-origin policy
 *  calls it again per hop), the address guard on every call, the socket pinned to the checked address. */
export function pinnedFetch(o: PinnedFetchOptions): PinnedFetch {
  const maxBody = o.maxBodyBytes ?? 16 * 1024 * 1024;
  return async (input, init = {}) => {
    const u = checkMcpUrl(String(input));
    if (u === null) { o.onHop?.({ refusal: 'not_https' }); throw new McpFetchRefusal('not_https'); }
    const host = u.hostname.replace(/^\[|\]$/g, '');
    const loopHost = isLoopbackHost(host);
    const allowed = (a: string): boolean => {
      if (isMetadataAddress(a)) return false;
      if (u.protocol === 'http:') return isLoopbackAddress(a);
      if (o.allowPrivateNetwork === true) return true;
      if (loopHost && isLoopbackAddress(a)) return true;
      return (o.allow ?? addressAllowed)(a);
    };
    const method = (init.method ?? 'GET').toUpperCase();
    const isStream = method === 'GET';
    const signals: AbortSignal[] = [];
    if (init.signal) signals.push(init.signal);
    if (!isStream) signals.push(AbortSignal.timeout(Math.min(MAX_TIMER_MS, Math.max(1, o.requestTimeoutMs))));
    const signal = signals.length > 0 ? AbortSignal.any(signals) : undefined;
    let pinned: ResolvedAddress;
    try {
      pinned = await Promise.race([
        resolveChecked(host, o.resolver ?? systemResolver, allowed),
        new Promise<never>((_, rej) => {
          if (!signal) return;
          if (signal.aborted) rej(new McpFetchRefusal('timeout'));
          signal.addEventListener('abort', () => rej(new McpFetchRefusal('timeout')), { once: true });
        }),
      ]);
    } catch (err) {
      const reason = err instanceof GuardError ? err.reason : err instanceof McpFetchRefusal ? err.reason : 'dns';
      o.onHop?.({ refusal: reason });
      throw new McpFetchRefusal(reason);
    }
    const lookup: LookupFunction = (_h, opts, cb) => {
      if ((opts as { all?: boolean }).all) (cb as unknown as (e: null, a: ResolvedAddress[]) => void)(null, [pinned]);
      else cb(null, pinned.address, pinned.family);
    };
    const headers: Record<string, string> = {};
    new Headers(init.headers).forEach((v, k) => { headers[k] = v; });
    const body = init.body;
    if (body !== undefined && body !== null && typeof body !== 'string') throw new TypeError('MCP request body must be a string');
    if (typeof body === 'string') headers['content-length'] = String(Buffer.byteLength(body));
    const secure = u.protocol === 'https:';
    const agent = secure ? new https.Agent({ keepAlive: false }) : new http.Agent({ keepAlive: false });
    const request = secure ? https.request : http.request;
    return new Promise<Response>((resolve, reject) => {
      let headersTimer: NodeJS.Timeout | undefined;
      const req = request({
        protocol: u.protocol, hostname: host, port: u.port || (secure ? 443 : 80), path: `${u.pathname}${u.search}`, method, agent, lookup, headers,
        ...(signal ? { signal } : {}),
        ...(secure && o.ca !== undefined ? { ca: o.ca } : {}),
        ...(secure && net.isIP(host) === 0 ? { servername: host } : {}),
      }, (res) => {
        clearTimeout(headersTimer);
        const status = res.statusCode ?? 0;
        o.onHop?.({ status });
        const rh = new Headers();
        for (const [k, v] of Object.entries(res.headers)) {
          if (Array.isArray(v)) for (const x of v) rh.append(k, x);
          else if (v !== undefined) rh.set(k, v);
        }
        res.on('close', () => { agent.destroy(); });
        if (!isStream) {
          let read = 0;
          res.on('data', (c: Buffer) => { read += c.length; if (read > maxBody) res.destroy(new Error('MCP response body too large')); });
        }
        const nullBody = status === 204 || status === 205 || status === 304 || method === 'HEAD';
        if (nullBody) res.resume();
        const stream = nullBody ? null : (Readable.toWeb(res) as unknown as ConstructorParameters<typeof Response>[0]);
        try { resolve(new Response(stream, { status, statusText: res.statusMessage ?? '', headers: rh })); }
        catch (err) { res.destroy(); reject(err); }
      });
      if (isStream) headersTimer = setTimeout(() => { req.destroy(new McpFetchRefusal('timeout')); }, Math.min(MAX_TIMER_MS, Math.max(1, o.streamHeadersTimeoutMs)));
      req.on('error', (err) => {
        clearTimeout(headersTimer);
        agent.destroy();
        if (init.signal?.aborted) reject(init.signal.reason instanceof Error ? init.signal.reason : new DOMException('aborted', 'AbortError'));
        else if (signal?.aborted) reject(new McpFetchRefusal('timeout'));
        else reject(err);
      });
      req.end(typeof body === 'string' ? body : undefined);
    });
  };
}

// ── servers ─────────────────────────────────────────────────────────────────────────────────────────────────────

interface ListedTool { name: string; description: string; inputSchema: Record<string, unknown>; hash: string }

interface ServerState {
  name: string;
  cfg: McpServerConfig;
  kind: 'stdio' | 'http';
  status: 'up' | 'down' | 'closed';
  client: Client | null;
  /** MCP tool name → hash pinned at startup (D7) */
  pinned: Map<string, string>;
  /** tools whose hash changed (or that vanished) after a reconnect: unavailable until restart */
  changed: Set<string>;
  stderr: string;
  attempt: number;
  timer: NodeJS.Timeout | null;
  /** the last pinned-fetch hop: a refusal reason or whether it answered a redirect */
  lastHop: { status?: number; refusal?: string };
}

const isHttp = (c: McpServerConfig): c is McpHttpServer => typeof (c as McpHttpServer).url === 'string';

/** D8, M1: `PATH` plus the listed keys; every other SDK default key `undefined` so the SDK's merge cannot add it */
function childEnv(listed: Record<string, string> | undefined): Record<string, string> {
  const env: Record<string, string | undefined> = {};
  for (const k of DEFAULT_INHERITED_ENV_VARS) env[k] = undefined;
  const pathKey = process.platform === 'win32' ? (Object.keys(process.env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH') : 'PATH';
  delete env[pathKey];
  if (process.env[pathKey] !== undefined) env[pathKey] = process.env[pathKey];
  Object.assign(env, listed ?? {});
  return env as Record<string, string>; // the SDK types env as strings; `spawn` skips the `undefined` values
}

/** Connects to MCP servers and returns their tools. Refuses (throws `McpToolsError`) on a bad name, a collision, an
 *  invalid config or a server that cannot be reached at startup; nothing is left running after a refusal. */
export async function mcpTools(servers: Record<string, McpServerConfig>, opts: McpToolsOptions = {}): Promise<McpTools> {
  const callTimeoutMs = opts.callTimeoutMs ?? DEFAULT_CALL_TIMEOUT_MS;
  const resultMaxBytes = opts.resultMaxBytes ?? DEFAULT_RESULT_MAX_BYTES;
  const connectTimeoutMs = opts.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS;
  const log = (e: McpLogEvent): void => { try { opts.log?.(e); } catch { /* a logger never breaks a run */ } };

  const states: ServerState[] = [];
  for (const [name, cfg] of Object.entries(servers)) {
    if (!SERVER_NAME_RE.test(name)) throw new McpToolsError('SERVE_TOOL_NAME', `MCP server name "${label(name)}" must match ${SERVER_NAME_RE}`, name);
    const stdioOk = typeof (cfg as McpStdioServer).command === 'string' && (cfg as McpStdioServer).command !== '';
    if (stdioOk === isHttp(cfg)) throw new McpToolsError('SERVE_CONFIG_INVALID', `MCP server "${name}" needs exactly one of command or url`, name);
    if (isHttp(cfg) && checkMcpUrl(cfg.url) === null) {
      throw new McpToolsError('SERVE_CONFIG_INVALID', `MCP server "${name}": url must be https (http only for a loopback host), without user info`, name);
    }
    states.push({ name, cfg, kind: isHttp(cfg) ? 'http' : 'stdio', status: 'down', client: null, pinned: new Map(), changed: new Set(), stderr: '', attempt: 0, timer: null, lastHop: {} });
  }

  const transportFor = (st: ServerState): Transport => {
    const cfg = st.cfg;
    if (isHttp(cfg)) {
      const fetch = pinnedFetch({
        ...(cfg.allowPrivateNetwork !== undefined ? { allowPrivateNetwork: cfg.allowPrivateNetwork } : {}),
        ...(opts.resolver !== undefined ? { resolver: opts.resolver } : {}),
        ...(opts.allow !== undefined ? { allow: opts.allow } : {}),
        ...(opts.ca !== undefined ? { ca: opts.ca } : {}),
        requestTimeoutMs: Math.max(cfg.callTimeoutMs ?? callTimeoutMs, connectTimeoutMs) + 5_000,
        streamHeadersTimeoutMs: connectTimeoutMs,
        onHop: (h) => { st.lastHop = h; },
      });
      // redirectPolicy stays the SDK default 'same-origin' (L3): never 'follow'
      return new StreamableHTTPClientTransport(new URL(cfg.url), { fetch, requestInit: { headers: { ...(cfg.headers ?? {}) } } });
    }
    const t = new StdioClientTransport({
      command: cfg.command, args: [...(cfg.args ?? [])], env: childEnv(cfg.env), cwd: cfg.cwd ?? process.cwd(), stderr: 'pipe',
    });
    t.stderr?.on('data', (chunk: Buffer | string) => { st.stderr = tailUtf8(st.stderr + String(chunk), STDERR_RING_BYTES); });
    return t;
  };

  /** one connection: initialize + the full tool list; on failure nothing stays running */
  const connect = async (st: ServerState): Promise<{ client: Client; tools: ListedTool[] }> => {
    const client = new Client({ name: 'steward', version: STEWARD_VERSION }, { capabilities: {} });
    let listChangedLogged = false;
    client.setNotificationHandler(ToolListChangedNotificationSchema, async () => {
      if (!listChangedLogged) { listChangedLogged = true; log({ event: 'mcp.list_changed_ignored', server: st.name }); }
    });
    try {
      await client.connect(transportFor(st), { timeout: connectTimeoutMs, maxTotalTimeout: connectTimeoutMs });
      const tools: ListedTool[] = [];
      let cursor: string | undefined;
      for (let page = 0; page < 100; page++) {
        const r = await client.listTools(cursor !== undefined ? { cursor } : undefined, { timeout: connectTimeoutMs, maxTotalTimeout: connectTimeoutMs });
        for (const t of r.tools) {
          const description = t.description ?? '';
          const inputSchema = (t.inputSchema ?? { type: 'object' }) as Record<string, unknown>;
          tools.push({ name: t.name, description, inputSchema, hash: toolHash(description, inputSchema) });
        }
        if (r.nextCursor === undefined) break;
        cursor = r.nextCursor;
      }
      return { client, tools };
    } catch (err) {
      await client.close().catch(() => undefined);
      throw err;
    }
  };

  const goLive = (st: ServerState, client: Client): void => {
    st.client = client;
    st.status = 'up';
    st.attempt = 0;
    client.onclose = () => {
      if (st.client !== client || st.status !== 'up') return; // our own close, or a replaced connection
      st.client = null;
      st.status = 'down';
      if (st.kind === 'stdio') schedule(st, backoffMs(0, opts.reconnect), 'down');
    };
  };

  const schedule = (st: ServerState, delay: number, why: 'down' | 'failed'): void => {
    if (why === 'down') log({ event: 'mcp.down', server: st.name, retryInMs: delay });
    else log({ event: 'mcp.reconnect_failed', server: st.name, attempt: st.attempt, retryInMs: delay });
    st.timer = setTimeout(() => { void reconnect(st); }, delay);
    st.timer.unref();
  };

  const reconnect = async (st: ServerState): Promise<void> => {
    st.timer = null;
    if (st.status !== 'down') return;
    let got: { client: Client; tools: ListedTool[] };
    try { got = await connect(st); }
    catch {
      if (st.status !== 'down') return;
      st.attempt++;
      schedule(st, backoffMs(st.attempt, opts.reconnect), 'failed');
      return;
    }
    if (st.status !== 'down') { await got.client.close().catch(() => undefined); return; }
    const now = new Map(got.tools.map((t) => [t.name, t.hash]));
    for (const [tool, hash] of st.pinned) {
      if (now.get(tool) !== hash && !st.changed.has(tool)) { st.changed.add(tool); log({ event: 'mcp.tool_changed', server: st.name, tool: `${st.name}__${tool}` }); }
    }
    goLive(st, got.client);
    log({ event: 'mcp.reconnected', server: st.name });
  };

  const closeAll = async (): Promise<void> => {
    await Promise.all(states.map(async (st) => {
      st.status = 'closed';
      if (st.timer) { clearTimeout(st.timer); st.timer = null; }
      const c = st.client;
      st.client = null;
      if (c) await c.close().catch(() => undefined);
    }));
  };

  // startup: connect every server; any failure refuses startup and closes the rest
  const results = await Promise.allSettled(states.map((st) => connect(st)));
  const listed = new Map<ServerState, ListedTool[]>();
  results.forEach((r, i) => { if (r.status === 'fulfilled') { goLive(states[i]!, r.value.client); listed.set(states[i]!, r.value.tools); } });
  const failed = results.findIndex((r) => r.status === 'rejected');
  if (failed >= 0) {
    const st = states[failed]!;
    const err = (results[failed] as PromiseRejectedResult).reason as unknown;
    const reason = st.lastHop.refusal ?? (st.lastHop.status !== undefined && st.lastHop.status >= 300 && st.lastHop.status < 400 ? 'redirect'
      : err instanceof McpError && err.code === ErrorCode.RequestTimeout ? 'timeout' : 'connect');
    await closeAll();
    throw new McpToolsError('SERVE_MCP_CONNECT', `MCP server "${st.name}" could not be reached at startup (${reason})`, st.name, reason);
  }

  const taken = new Set(opts.reservedNames ?? []);
  const tools: ToolDef[] = [];
  try {
    for (const st of states) {
      const hashes: Array<{ name: string; hash: string }> = [];
      for (const t of listed.get(st) ?? []) {
        const full = `${st.name}__${t.name}`;
        if (!TOOL_NAME_RE.test(full)) throw new McpToolsError('SERVE_TOOL_NAME', `MCP tool "${label(full)}" must match ${TOOL_NAME_RE}`, st.name);
        if (taken.has(full)) throw new McpToolsError('SERVE_TOOL_COLLISION', `MCP tool "${full}" collides with another tool`, st.name);
        taken.add(full);
        st.pinned.set(t.name, t.hash);
        hashes.push({ name: full, hash: t.hash });
        tools.push(makeTool(st, t, full));
      }
      log({ event: 'mcp.connected', server: st.name, transport: st.kind, tools: hashes });
    }
  } catch (err) {
    await closeAll();
    throw err;
  }

  function makeTool(st: ServerState, t: ListedTool, full: string): ToolDef {
    const perCall = st.cfg.callTimeoutMs ?? callTimeoutMs;
    return {
      name: full,
      description: t.description,
      parameters: t.inputSchema,
      permission: st.cfg.permission ?? 'act',
      async execute(args, ctx) {
        const client = st.client;
        if (st.status !== 'up' || client === null) throw new ToolError('TOOL_UNAVAILABLE', `MCP server "${st.name}" is unavailable`);
        if (st.changed.has(t.name)) throw new ToolError('TOOL_UNAVAILABLE', `MCP tool "${full}" changed after a reconnect and is unavailable`);
        if (ctx.signal?.aborted) throw new ToolError('ABORTED', 'the run was stopped before the tool ran');
        const left = ctx.deadlineAt !== undefined ? ctx.deadlineAt - Date.now() : Infinity;
        if (left <= 0) throw new ToolError('TOOL_TIMEOUT', `MCP tool "${full}" had no time left to run`);
        const ms = Math.min(MAX_TIMER_MS, Math.max(1, Math.floor(Math.min(perCall, left))));
        const timer = AbortSignal.timeout(ms);
        const signal = ctx.signal ? AbortSignal.any([ctx.signal, timer]) : timer;
        let res: unknown;
        try {
          res = await client.callTool({ name: t.name, arguments: args }, undefined, { signal, timeout: ms, maxTotalTimeout: ms });
        } catch (err) {
          if (ctx.signal?.aborted) throw new ToolError('ABORTED', `MCP tool "${full}" was stopped with the run`);
          if (timer.aborted || (err instanceof McpError && err.code === ErrorCode.RequestTimeout)) throw new ToolError('TOOL_TIMEOUT', `MCP tool "${full}" timed out after ${ms} ms`);
          if (err instanceof McpError && err.code !== ErrorCode.ConnectionClosed && st.status === 'up') throw new ToolError('TOOL_THREW', `MCP tool "${full}" failed (MCP error ${err.code})`);
          throw new ToolError('TOOL_UNAVAILABLE', `MCP server "${st.name}" is unavailable`);
        }
        const text = formatResult(res, resultMaxBytes);
        if ((res as { isError?: unknown }).isError === true) throw new ToolError('TOOL_THREW', text === '' ? `MCP tool "${full}" reported an error` : text);
        return text;
      },
    };
  }

  return {
    tools,
    status: () => Object.fromEntries(states.map((st) => [st.name, st.status])),
    stderr: (server) => states.find((st) => st.name === server)?.stderr ?? '',
    close: closeAll,
  };
}
