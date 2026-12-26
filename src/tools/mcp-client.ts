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
import tls from 'node:tls';
import { Readable } from 'node:stream';
import { StringDecoder } from 'node:string_decoder';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { DEFAULT_INHERITED_ENV_VARS, StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport, StreamableHTTPError } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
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

export interface BackoffOptions {
  initialMs?: number;
  maxMs?: number;
  /** how long a connection must stay up before the backoff starts over at `initialMs` (default `maxMs`, 30 s), so a
   *  child that crashes right after connecting backs off to `maxMs` instead of restarting every second */
  healthyMs?: number;
}

export interface McpToolsOptions {
  /** names already taken (code tools): a clash refuses startup */
  reservedNames?: Iterable<string>;
  callTimeoutMs?: number;
  resultMaxBytes?: number;
  connectTimeoutMs?: number;
  reconnect?: BackoffOptions;
  /** codes, names and hashes only — never arguments, results, stderr, URLs or headers */
  log?: (e: McpLogEvent) => void;
  /** extra CA certificate(s) trusted for HTTPS MCP servers, ADDED to the system roots (`tls.rootCertificates`), so an
   *  internal server behind a private CA verifies and public servers still do. Never turns verification off. */
  extraCa?: string | Buffer | Array<string | Buffer>;
  /** @internal test seam: the DNS resolver for HTTP servers */
  resolver?: Resolver;
  /** @internal test seam: the base address check (link-local and metadata addresses stay refused whatever it says) */
  allow?: (addr: string) => boolean;
}

export type McpLogEvent =
  | { event: 'mcp.connected'; server: string; transport: 'stdio' | 'http'; tools: Array<{ name: string; hash: string }> }
  | { event: 'mcp.list_changed_ignored'; server: string }
  | { event: 'mcp.down'; server: string; retryInMs: number }
  | { event: 'mcp.reconnect_failed'; server: string; attempt: number; retryInMs: number }
  | { event: 'mcp.reconnected'; server: string }
  | { event: 'mcp.healthy'; server: string }
  | { event: 'mcp.session_lost'; server: string }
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
  /** @internal test seam */
  resolver?: Resolver;
  /** @internal test seam */
  allow?: (addr: string) => boolean;
  /** extra CA certificate(s), added to the system roots (see `McpToolsOptions.extraCa`) */
  extraCa?: string | Buffer | Array<string | Buffer>;
  /** total deadline of a non-GET request: DNS, connect, TLS, headers and body */
  requestTimeoutMs: number;
  /** a GET opens the server's event stream, which lives long: only its response headers have a deadline */
  streamHeadersTimeoutMs: number;
  /** response body cap of a non-GET request (default `DEFAULT_MAX_BODY_BYTES`, 16 MiB) */
  maxBodyBytes?: number;
  /** per hop: the status, or the refusal reason */
  onHop?: (h: { status?: number; refusal?: string }) => void;
}

export type PinnedFetch = (url: string | URL, init?: RequestInit) => Promise<Response>;

export const DEFAULT_MAX_BODY_BYTES = 16 * 1024 * 1024;

/** the CA list for HTTPS: every CA Node trusts by default (`tls.getCACertificates('default')`: the bundled roots,
 *  `NODE_EXTRA_CA_CERTS`, and the OS store when `--use-system-ca` is on) plus the extra certificate(s); `undefined`
 *  (Node's default store) when there are none. Node's `ca` option REPLACES that store, so it is listed explicitly
 *  (review L1, NL3). */
export function caWithSystemRoots(extra: string | Buffer | Array<string | Buffer> | undefined): string[] | undefined {
  if (extra === undefined) return undefined;
  const list = (Array.isArray(extra) ? extra : [extra]).map((c) => (typeof c === 'string' ? c : c.toString('utf8')));
  // `default`: what Node trusts without a `ca` option (bundled roots, NODE_EXTRA_CA_CERTS, and the system store when
  // --use-system-ca is on); older Node without getCACertificates: the bundled roots
  const base = typeof tls.getCACertificates === 'function' ? tls.getCACertificates('default') : tls.rootCertificates;
  return [...base, ...list];
}

/** `fetch` for MCP over streamable HTTP: one request per call, never follows a redirect (the SDK's same-origin policy
 *  calls it again per hop), the address guard on every call, the socket pinned to the checked address. */
export function pinnedFetch(o: PinnedFetchOptions): PinnedFetch {
  const maxBody = o.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;
  const ca = caWithSystemRoots(o.extraCa);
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
        ...(secure && ca !== undefined ? { ca } : {}),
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

/** one connection: its close handler is attached before `connect` starts (review H1), so a connection that dies at any
 *  point — even before the server went live — is noticed (`dead`) */
interface Conn {
  client: Client;
  transport: Transport;
  dead: boolean;
  /** calls in flight on this connection */
  inflight: number;
  /** replaced after its HTTP session ended: closed once its last call in flight has answered (closing it earlier would
   *  abort those calls, which then could not tell they too only met the ended session) */
  retired: boolean;
}

interface ServerState {
  name: string;
  cfg: McpServerConfig;
  kind: 'stdio' | 'http';
  status: 'up' | 'down' | 'closed';
  /** the live connection (status `up`) */
  conn: Conn | null;
  /** a connection being made (startup, a reconnect or an HTTP session re-init); `close()` closes it (review M2) */
  pending: Conn | null;
  /** the promise of that attempt, awaited by `close()` */
  connecting: Promise<unknown> | null;
  /** an HTTP session re-init in flight: concurrent calls that saw the 404 share it (review H2) */
  reinit: Promise<boolean> | null;
  /** retired connections still carrying calls (closed by their last call, or by `close()`) */
  retired: Set<Conn>;
  /** MCP tool name → hash pinned at startup (D7) */
  pinned: Map<string, string>;
  /** tools whose hash changed (or that vanished) after a reconnect: unavailable until restart */
  changed: Set<string>;
  stderr: string;
  /** retries since the last healthy period: the next delay is `backoffMs(attempt)` (review M1) */
  attempt: number;
  timer: NodeJS.Timeout | null;
  /** fires after `healthyMs` of a live connection: resets `attempt` */
  healthyTimer: NodeJS.Timeout | null;
  /** the last pinned-fetch hop: a refusal reason or whether it answered a redirect */
  lastHop: { status?: number; refusal?: string };
}

const isHttp = (c: McpServerConfig): c is McpHttpServer => typeof (c as McpHttpServer).url === 'string';

/** MCP spec (2025-03-26+, session management): a 404 to a request that carried a session id means the session ended */
function isSessionLost(err: unknown, conn: Conn): boolean {
  return err instanceof StreamableHTTPError && err.code === 404 && conn.transport instanceof StreamableHTTPClientTransport && conn.transport.sessionId !== undefined;
}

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
    states.push({
      name, cfg, kind: isHttp(cfg) ? 'http' : 'stdio', status: 'down', conn: null, pending: null, connecting: null, reinit: null, retired: new Set(),
      pinned: new Map(), changed: new Set(), stderr: '', attempt: 0, timer: null, healthyTimer: null, lastHop: {},
    });
  }

  const transportFor = (st: ServerState): Transport => {
    const cfg = st.cfg;
    if (isHttp(cfg)) {
      const fetch = pinnedFetch({
        ...(cfg.allowPrivateNetwork !== undefined ? { allowPrivateNetwork: cfg.allowPrivateNetwork } : {}),
        ...(opts.resolver !== undefined ? { resolver: opts.resolver } : {}),
        ...(opts.allow !== undefined ? { allow: opts.allow } : {}),
        ...(opts.extraCa !== undefined ? { extraCa: opts.extraCa } : {}),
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
    // one decoder per child: a character split across two chunks is decoded whole (review L7)
    const decoder = new StringDecoder('utf8');
    t.stderr?.on('data', (chunk: Buffer | string) => { st.stderr = tailUtf8(st.stderr + (typeof chunk === 'string' ? chunk : decoder.write(chunk)), STDERR_RING_BYTES); });
    return t;
  };

  const healthyMs = opts.reconnect?.healthyMs ?? opts.reconnect?.maxMs ?? 30_000;

  /** one connection: initialize + the full tool list; on failure nothing stays running. The close handler is attached
   *  before `connect` starts, and the attempt is visible to `close()` while it runs. */
  const connect = (st: ServerState): Promise<{ conn: Conn; tools: ListedTool[] }> => {
    const client = new Client({ name: 'steward', version: STEWARD_VERSION }, { capabilities: {} });
    const conn: Conn = { client, transport: transportFor(st), dead: false, inflight: 0, retired: false };
    let listChangedLogged = false;
    client.setNotificationHandler(ToolListChangedNotificationSchema, async () => {
      if (!listChangedLogged) { listChangedLogged = true; log({ event: 'mcp.list_changed_ignored', server: st.name }); }
    });
    client.onclose = () => { conn.dead = true; connClosed(st, conn); };
    st.pending = conn;
    const attempt = (async () => {
      try {
        await client.connect(conn.transport, { timeout: connectTimeoutMs, maxTotalTimeout: connectTimeoutMs });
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
        return { conn, tools };
      } catch (err) {
        await client.close().catch(() => undefined);
        throw err;
      } finally {
        if (st.pending === conn) { st.pending = null; st.connecting = null; }
      }
    })();
    st.connecting = attempt;
    return attempt;
  };

  /** a connection closed: only the live one of a live server matters (our own closes and replaced ones do not) */
  const connClosed = (st: ServerState, conn: Conn): void => {
    if (st.conn !== conn || st.status !== 'up') return;
    goDown(st);
  };

  const goDown = (st: ServerState): void => {
    st.conn = null;
    st.status = 'down';
    if (st.healthyTimer) { clearTimeout(st.healthyTimer); st.healthyTimer = null; }
    schedule(st, 'down');
  };

  const goLive = (st: ServerState, conn: Conn): void => {
    if (conn.dead) { // closed between its last answer and now: never mark a dead connection up
      st.status = 'down';
      schedule(st, 'down');
      return;
    }
    st.conn = conn;
    st.status = 'up';
    // M1: the backoff starts over only once this connection stayed up for `healthyMs`
    if (st.healthyTimer) clearTimeout(st.healthyTimer);
    st.healthyTimer = setTimeout(() => {
      st.healthyTimer = null;
      if (st.conn !== conn || st.status !== 'up') return;
      st.attempt = 0;
      log({ event: 'mcp.healthy', server: st.name });
    }, Math.min(MAX_TIMER_MS, Math.max(1, healthyMs)));
    st.healthyTimer.unref();
  };

  /** the next try after `backoffMs(attempt)`; every retry since the last healthy period counts */
  const schedule = (st: ServerState, why: 'down' | 'failed'): void => {
    const delay = backoffMs(st.attempt, opts.reconnect);
    st.attempt++;
    if (why === 'down') log({ event: 'mcp.down', server: st.name, retryInMs: delay });
    else log({ event: 'mcp.reconnect_failed', server: st.name, attempt: st.attempt, retryInMs: delay });
    if (st.timer) clearTimeout(st.timer);
    st.timer = setTimeout(() => { void reconnect(st); }, delay);
    st.timer.unref();
  };

  /** D7 on every new connection: a pinned tool whose hash changed (or that is gone) stays unavailable */
  const recheck = (st: ServerState, tools: ListedTool[]): void => {
    const now = new Map(tools.map((t) => [t.name, t.hash]));
    for (const [tool, hash] of st.pinned) {
      if (now.get(tool) !== hash && !st.changed.has(tool)) { st.changed.add(tool); log({ event: 'mcp.tool_changed', server: st.name, tool: `${st.name}__${tool}` }); }
    }
  };

  /** one reconnect attempt; true when the server is up again */
  const reconnect = async (st: ServerState): Promise<boolean> => {
    st.timer = null;
    if (st.status !== 'down') return st.status === 'up';
    let got: { conn: Conn; tools: ListedTool[] };
    try { got = await connect(st); }
    catch {
      if (st.status === 'down') schedule(st, 'failed');
      return false;
    }
    if (st.status !== 'down') { await got.conn.client.close().catch(() => undefined); return st.status === 'up'; }
    recheck(st, got.tools);
    log({ event: 'mcp.reconnected', server: st.name });
    goLive(st, got.conn);
    return (st.status as ServerState['status']) === 'up'; // goLive may have found the connection dead
  };

  /** H2: an HTTP server answered 404 for our session (MCP spec, session management: the session ended, start a new
   *  one). The server goes down, a new session is made at once (shared by concurrent callers), and on failure the
   *  usual backoff takes over. */
  const sessionLost = (st: ServerState, conn: Conn): Promise<boolean> => {
    if (st.reinit) return st.reinit;
    if (st.conn !== conn || st.status !== 'up') return Promise.resolve(st.status === 'up');
    st.conn = null;
    st.status = 'down';
    if (st.healthyTimer) { clearTimeout(st.healthyTimer); st.healthyTimer = null; }
    log({ event: 'mcp.session_lost', server: st.name });
    conn.retired = true;
    if (conn.inflight === 0) void conn.client.close().catch(() => undefined);
    else st.retired.add(conn);
    st.reinit = (async () => {
      try { return await reconnect(st); } finally { st.reinit = null; }
    })();
    return st.reinit;
  };

  const closeAll = async (): Promise<void> => {
    await Promise.all(states.map(async (st) => {
      st.status = 'closed';
      if (st.timer) { clearTimeout(st.timer); st.timer = null; }
      if (st.healthyTimer) { clearTimeout(st.healthyTimer); st.healthyTimer = null; }
      const conns = [st.conn, st.pending, ...st.retired].filter((c): c is Conn => c !== null);
      st.retired.clear();
      const connecting = st.connecting;
      st.conn = null;
      // M2: an attempt in flight is closed too (its child killed) and awaited, so nothing outlives close()
      await Promise.all(conns.map((c) => c.client.close().catch(() => undefined)));
      if (connecting) await connecting.catch(() => undefined);
    }));
  };

  // startup: every server connects in parallel and goes live as soon as it is listed (so a death during the others'
  // startup is handled, H1); the first failure refuses startup at once and closes everything, attempts in flight too
  const listed = new Map<ServerState, ListedTool[]>();
  const failure: { first?: { st: ServerState; err: unknown } } = {};
  let failNow: () => void = () => undefined;
  const failed = new Promise<void>((r) => { failNow = r; });
  const startups = states.map((st) => (async () => {
    const got = await connect(st);
    if (st.status === 'closed') { await got.conn.client.close().catch(() => undefined); return; }
    for (const t of got.tools) st.pinned.set(t.name, t.hash);
    listed.set(st, got.tools);
    // NL1: logged when this server is listed, before it goes live, so its down/reconnected never come first
    log({ event: 'mcp.connected', server: st.name, transport: st.kind, tools: got.tools.map((t) => ({ name: `${st.name}__${t.name}`, hash: t.hash })) });
    goLive(st, got.conn);
  })().catch((err: unknown) => {
    if (failure.first === undefined && st.status !== 'closed') failure.first = { st, err };
    failNow();
  }));
  await Promise.race([Promise.all(startups), failed]);
  if (failure.first !== undefined) {
    const { st, err } = failure.first;
    const reason = st.lastHop.refusal ?? (st.lastHop.status !== undefined && st.lastHop.status >= 300 && st.lastHop.status < 400 ? 'redirect'
      : err instanceof McpError && err.code === ErrorCode.RequestTimeout ? 'timeout' : 'connect');
    await closeAll();
    await Promise.all(startups);
    throw new McpToolsError('SERVE_MCP_CONNECT', `MCP server "${st.name}" could not be reached at startup (${reason})`, st.name, reason);
  }

  const taken = new Set(opts.reservedNames ?? []);
  const tools: ToolDef[] = [];
  try {
    for (const st of states) {
      for (const t of listed.get(st) ?? []) {
        const full = `${st.name}__${t.name}`;
        if (!TOOL_NAME_RE.test(full)) throw new McpToolsError('SERVE_TOOL_NAME', `MCP tool "${label(full)}" must match ${TOOL_NAME_RE}`, st.name);
        if (taken.has(full)) throw new McpToolsError('SERVE_TOOL_COLLISION', `MCP tool "${full}" collides with another tool`, st.name);
        taken.add(full);
        tools.push(makeTool(st, t, full));
      }
    }
  } catch (err) {
    await closeAll();
    throw err;
  }

  function makeTool(st: ServerState, t: ListedTool, full: string): ToolDef {
    const perCall = st.cfg.callTimeoutMs ?? callTimeoutMs;
    const callOnce = async (conn: Conn, args: Record<string, unknown>, signal: AbortSignal, ms: number): Promise<unknown> => {
      conn.inflight++;
      try { return await conn.client.callTool({ name: t.name, arguments: args }, undefined, { signal, timeout: ms, maxTotalTimeout: ms }); }
      finally {
        conn.inflight--;
        if (conn.retired && conn.inflight === 0) { st.retired.delete(conn); void conn.client.close().catch(() => undefined); }
      }
    };
    return {
      name: full,
      description: t.description,
      parameters: t.inputSchema,
      permission: st.cfg.permission ?? 'act',
      async execute(args, ctx) {
        if (ctx.signal?.aborted) throw new ToolError('ABORTED', 'the run was stopped before the tool ran');
        const left = ctx.deadlineAt !== undefined ? ctx.deadlineAt - Date.now() : Infinity;
        if (left <= 0) throw new ToolError('TOOL_TIMEOUT', `MCP tool "${full}" had no time left to run`);
        // the per-call timer and the run's signal exist before ANY wait, so every wait obeys them (review NM1)
        const ms = Math.min(MAX_TIMER_MS, Math.max(1, Math.floor(Math.min(perCall, left))));
        const timer = AbortSignal.timeout(ms);
        const signal = ctx.signal ? AbortSignal.any([ctx.signal, timer]) : timer;
        /** waits for `p` (a shared session re-init) or the signal, whichever comes first; the re-init itself goes on
         *  for the other callers */
        const obey = <T>(p: Promise<T>): Promise<T> => new Promise<T>((resolve, reject) => {
          const stop = (): void => {
            reject(ctx.signal?.aborted
              ? new ToolError('ABORTED', `MCP tool "${full}" was stopped with the run`)
              : new ToolError('TOOL_TIMEOUT', `MCP tool "${full}" timed out after ${ms} ms`));
          };
          if (signal.aborted) { stop(); return; }
          signal.addEventListener('abort', stop, { once: true });
          p.then((v) => { signal.removeEventListener('abort', stop); resolve(v); }, (e: unknown) => { signal.removeEventListener('abort', stop); reject(e); });
        });
        if (st.reinit) await obey(st.reinit); // a session re-init in flight: wait for it (within this call's limits)
        const conn = st.conn;
        if (st.status !== 'up' || conn === null) throw new ToolError('TOOL_UNAVAILABLE', `MCP server "${st.name}" is unavailable`);
        if (st.changed.has(t.name)) throw new ToolError('TOOL_UNAVAILABLE', `MCP tool "${full}" changed after a reconnect and is unavailable`);
        let res: unknown;
        try {
          res = await callOnce(conn, args, signal, ms);
        } catch (err) {
          if (ctx.signal?.aborted) throw new ToolError('ABORTED', `MCP tool "${full}" was stopped with the run`);
          // H2: our HTTP session ended (404 with a session id). The server did not run the call, so after a new session
          // (whose tool hashes passed D7) it is sent once more.
          if (isSessionLost(err, conn) && !timer.aborted) {
            const up = await obey(sessionLost(st, conn));
            const again = st.conn;
            if (!up || again === null || st.changed.has(t.name)) {
              throw new ToolError('TOOL_UNAVAILABLE', st.changed.has(t.name) ? `MCP tool "${full}" changed after a reconnect and is unavailable` : `MCP server "${st.name}" is unavailable`);
            }
            try { res = await callOnce(again, args, signal, ms); } catch (err2) { return failCall(err2); }
            return finish(res);
          }
          return failCall(err);
        }
        return finish(res);

        function failCall(err: unknown): never {
          if (ctx.signal?.aborted) throw new ToolError('ABORTED', `MCP tool "${full}" was stopped with the run`);
          if (timer.aborted || (err instanceof McpError && err.code === ErrorCode.RequestTimeout)) throw new ToolError('TOOL_TIMEOUT', `MCP tool "${full}" timed out after ${ms} ms`);
          if (err instanceof McpError && err.code !== ErrorCode.ConnectionClosed && st.status === 'up') throw new ToolError('TOOL_THREW', `MCP tool "${full}" failed (MCP error ${err.code})`);
          throw new ToolError('TOOL_UNAVAILABLE', `MCP server "${st.name}" is unavailable`);
        }
        function finish(r: unknown): string {
          const text = formatResult(r, resultMaxBytes);
          if ((r as { isError?: unknown }).isError === true) throw new ToolError('TOOL_THREW', text === '' ? `MCP tool "${full}" reported an error` : text);
          return text;
        }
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
