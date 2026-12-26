/** steward serve — process configuration from the environment (plan §9, D17, D22, N3, N7).
 *
 *  Every refusal is a `ServeStartupError` with a stable code and a message that names the variable, never a key's value.
 *  `STEWARD_SERVE_TRUST_PROXY` goes through ONE parser (`parseTrustList`) whose normalised entries feed both Fastify's
 *  `trustProxy` (proxy-addr) and the per-address connection count (`net.BlockList`), so the two can never disagree
 *  (p10: proxy-addr and BlockList agree on every accepted entry, mapped peers included). */

import net from 'node:net';

export type ServeStartupCode =
  | 'SERVE_CONFIG_INVALID' | 'SERVE_OPEN_BIND' | 'SERVE_ENTRY_INVALID' | 'SERVE_CONSOLE_TOO_OLD'
  | 'SERVE_TOOL_COLLISION' | 'SERVE_TOOL_NAME' | 'SERVE_STORE_LEASED' | 'SERVE_MCP_CONNECT';

/** a refusal to start; `message` is safe to print (names a variable or path, never a secret) */
export class ServeStartupError extends Error {
  readonly code: ServeStartupCode;
  constructor(code: ServeStartupCode, message: string) {
    super(message);
    this.name = 'ServeStartupError';
    this.code = code;
  }
}

const invalid = (msg: string): ServeStartupError => new ServeStartupError('SERVE_CONFIG_INVALID', msg);

// ---------------------------------------------------------------------------------------------------------------
// Trusted proxies (N3, N7)

/** one accepted trust-list entry, normalised; `cidr` is the text both matchers are fed */
export interface TrustEntry {
  readonly family: 4 | 6;
  readonly network: string;
  readonly prefix: number;
  readonly cidr: string;
  readonly source: string;
}

/** the largest IPv4 block accepted (10.0.0.0/8, the largest private block) and IPv6 block (one provider allocation) */
export const TRUST_MIN_PREFIX_V4 = 8;
export const TRUST_MIN_PREFIX_V6 = 32;

const v4bits = (a: string): bigint => a.split('.').reduce((acc, o) => (acc << 8n) | BigInt(Number(o)), 0n);
function v6bits(a: string): bigint {
  const parts = a.split('::');
  const parse = (s: string | undefined): string[] => (s ? s.split(':') : []).flatMap((g) => {
    if (!g.includes('.')) return [g];
    const b = g.split('.').map(Number);
    return [(((b[0] ?? 0) << 8) | (b[1] ?? 0)).toString(16), (((b[2] ?? 0) << 8) | (b[3] ?? 0)).toString(16)];
  });
  const h = parse(parts[0]);
  const t = parts.length > 1 ? parse(parts[1]) : null;
  const groups = t === null ? h : [...h, ...Array<string>(8 - h.length - t.length).fill('0'), ...t];
  return groups.reduce((acc, g) => (acc << 16n) | BigInt(parseInt(g, 16)), 0n);
}
const v4text = (bits: bigint): string => [24n, 16n, 8n, 0n].map((s) => String((bits >> s) & 255n)).join('.');

/** IPv6 ranges that embed IPv4 addresses; they are judged by their IPv4 part (`::ffff:0:0/96` is all of IPv4) */
const EMBEDS: readonly { prefix: bigint; len: number; mapped: boolean }[] = [
  { prefix: v6bits('::ffff:0:0'), len: 96, mapped: true },
  { prefix: v6bits('64:ff9b::'), len: 96, mapped: false },
  { prefix: v6bits('::'), len: 96, mapped: false },
];

/** Parse `STEWARD_SERVE_TRUST_PROXY`: comma-separated IPv4/IPv6 addresses or CIDRs. Refuses presets and host names,
 *  zone ids, host bits set, over-long prefixes, IPv4 shorter than /8, IPv6 shorter than /32, and IPv4-embedding IPv6
 *  ranges whose IPv4 part is shorter than /8. A `::ffff:a.b.c.d/n` range is normalised to its IPv4 form. */
export function parseTrustList(raw: string): TrustEntry[] {
  const out: TrustEntry[] = [];
  for (const item of raw.split(',').map((x) => x.trim()).filter((x) => x !== '')) {
    const bad = (why: string): ServeStartupError => invalid(`STEWARD_SERVE_TRUST_PROXY: "${item}": ${why}`);
    if (item.includes('%')) throw bad('zone ids are not accepted');
    const pieces = item.split('/');
    if (pieces.length > 2) throw bad('not an address or CIDR');
    const addr = pieces[0] ?? '';
    const lenText = pieces[1];
    const fam = net.isIP(addr);
    if (fam === 0) throw bad('not an IP address (presets, host names, hop counts and "true" are not accepted)');
    const max = fam === 4 ? 32 : 128;
    if (lenText !== undefined && !/^\d{1,3}$/.test(lenText)) throw bad('bad prefix length');
    const len = lenText === undefined ? max : Number(lenText);
    if (len > max) throw bad(`prefix longer than /${max}`);
    const bits = fam === 4 ? v4bits(addr) : v6bits(addr);
    const hostMask = (1n << BigInt(max - len)) - 1n;
    if ((bits & hostMask) !== 0n) throw bad('host bits set (did you mean the network address?)');
    if (fam === 4) {
      if (len < TRUST_MIN_PREFIX_V4) throw bad(`IPv4 prefix shorter than /${TRUST_MIN_PREFIX_V4}`);
      out.push({ family: 4, network: addr, prefix: len, cidr: `${addr}/${len}`, source: item });
      continue;
    }
    const emb = EMBEDS.find((e) => len >= e.len && (bits >> 32n) === (e.prefix >> 32n));
    if (emb) {
      const l4 = len - 96;
      if (l4 < TRUST_MIN_PREFIX_V4) throw bad(`covers more than an IPv4 /${TRUST_MIN_PREFIX_V4} (embedded IPv4)`);
      if (emb.mapped) {
        const v4 = v4text(bits & 0xffffffffn);
        out.push({ family: 4, network: v4, prefix: l4, cidr: `${v4}/${l4}`, source: item });
        continue;
      }
    } else if (len < TRUST_MIN_PREFIX_V6) throw bad(`IPv6 prefix shorter than /${TRUST_MIN_PREFIX_V6}`);
    const network = addr.toLowerCase();
    out.push({ family: 6, network, prefix: len, cidr: `${network}/${len}`, source: item });
  }
  return out;
}

const MAPPED_RE = /^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/i;

/** a `net.BlockList` matcher over the parsed entries; a mapped peer (`::ffff:a.b.c.d`) is unmapped first, as
 *  proxy-addr does, so both matchers give the same answer */
export function trustMatcher(entries: readonly TrustEntry[]): (peer: string) => boolean {
  if (entries.length === 0) return () => false;
  const bl = new net.BlockList();
  for (const e of entries) bl.addSubnet(e.network, e.prefix, e.family === 4 ? 'ipv4' : 'ipv6');
  return (peer: string): boolean => {
    const m = MAPPED_RE.exec(peer);
    const addr = m?.[1] ?? peer;
    const fam = net.isIP(addr);
    if (fam === 0) return false;
    return bl.check(addr, fam === 4 ? 'ipv4' : 'ipv6');
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Environment

export type ServeAuthMode = 'none' | 'static' | 'console';

/** fixed server settings (D22) that are not environment variables; tests may override them through `ServeHttpOptions` */
export const SERVE_DEFAULTS = Object.freeze({
  port: 8787,
  headersTimeoutMs: 10_000,
  connectionsCheckingIntervalMs: 1_000,
  connectionTimeoutMs: 60_000,
  keepAliveTimeoutMs: 72_000,
  maxRequestsPerSocket: 1_000,
  perAddressMax: 64,
  bodyLimit: 1_048_576,
  /** a static key is at least this long (§9) */
  staticKeyMin: 32,
});

export interface ServeConfig {
  host: string;
  port: number;
  auth: ServeAuthMode;
  /** set only in `static` mode; never print it */
  staticKey?: string;
  consoleUrl?: string;
  /** the serve process's own ingest key; never print it */
  consoleKey?: string;
  /** the ingest key's project (events name it; the Console rejects another project's) */
  consoleProject?: string;
  configPath?: string;
  storage?: string;
  corsOrigins: string[];
  drainMs: number;
  trustProxy: TrustEntry[];
  staleIfErrorS: number;
  maxConnections: number;
  requestTimeoutMs: number;
  headersTimeoutMs: number;
  holdMaxS: number;
  /** retention (§7; review round 2): run rows are deleted this many days after creation */
  retentionRunsDays: number;
  /** a run's events are deleted this many hours after it ends */
  retentionEventsHours: number;
  /** idempotency keys are forgotten this many hours after their first request */
  retentionIdempotencyHours: number;
  /** the optional session idle TTL in days; unset = sessions are kept until deleted */
  sessionTtlDays?: number;
}

type Env = Readonly<Record<string, string | undefined>>;

function intVar(env: Env, name: string, def: number, min: number, max: number): number {
  const raw = env[name];
  if (raw === undefined || raw.trim() === '') return def;
  const t = raw.trim();
  if (!/^\d{1,10}$/.test(t)) throw invalid(`${name}: must be a whole number from ${min} to ${max}`);
  const n = Number(t);
  if (n < min || n > max) throw invalid(`${name}: must be a whole number from ${min} to ${max}`);
  return n;
}

/** STEWARD_SERVE_SESSION_TTL_DAYS: unset or empty = off (sessions kept, like OpenAI's Conversations); else 1–3,650 */
function sessionTtl(env: Env): { sessionTtlDays?: number } {
  const raw = (env['STEWARD_SERVE_SESSION_TTL_DAYS'] ?? '').trim();
  if (raw === '') return {};
  const n = /^\d{1,10}$/.test(raw) ? Number(raw) : NaN;
  if (!(n >= 1 && n <= 3_650)) throw invalid('STEWARD_SERVE_SESSION_TTL_DAYS: must be a whole number from 1 to 3650 (unset keeps sessions)');
  return { sessionTtlDays: n };
}

/** loopback binds: 127.0.0.0/8, ::1 and the name `localhost` */
export function isLoopbackHost(host: string): boolean {
  if (host === 'localhost') return true;
  const fam = net.isIP(host);
  if (fam === 4) return host.startsWith('127.');
  if (fam === 6) return v6bits(host) === 1n;
  return false;
}

function origins(raw: string | undefined): string[] {
  if (raw === undefined || raw.trim() === '') return [];
  const out: string[] = [];
  for (const item of raw.split(',').map((x) => x.trim()).filter((x) => x !== '')) {
    const bad = invalid(`STEWARD_SERVE_CORS_ORIGINS: "${item}" is not an origin (scheme://host[:port], no path; "*" is not accepted)`);
    let u: URL;
    try { u = new URL(item); } catch { throw bad; }
    if ((u.protocol !== 'https:' && u.protocol !== 'http:') || u.origin !== item.replace(/\/$/, '') || u.username !== '' || u.password !== '') throw bad;
    out.push(u.origin);
  }
  return out;
}

function consoleUrl(raw: string): string {
  let u: URL;
  try { u = new URL(raw); } catch { throw invalid('STEWARD_CONSOLE_URL: not a URL'); }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw invalid('STEWARD_CONSOLE_URL: must be http(s)');
  if (u.username !== '' || u.password !== '' || u.search !== '' || u.hash !== '') throw invalid('STEWARD_CONSOLE_URL: no credentials, query or fragment');
  return u.href.replace(/\/+$/, '');
}

/** Read the `STEWARD_SERVE_*` (and `STEWARD_CONSOLE_*`) variables; throws `ServeStartupError` on any bad value. */
export function parseServeEnv(env: Env): ServeConfig {
  const host = (env['STEWARD_SERVE_HOST'] ?? '').trim() || '127.0.0.1';
  const port = intVar(env, 'STEWARD_SERVE_PORT', SERVE_DEFAULTS.port, 0, 65_535);

  const rawConsoleUrl = (env['STEWARD_CONSOLE_URL'] ?? '').trim();
  const rawConsoleKey = (env['STEWARD_CONSOLE_KEY'] ?? '').trim();
  const rawKey = env['STEWARD_SERVE_KEY'] ?? '';
  const rawAuth = (env['STEWARD_SERVE_AUTH'] ?? '').trim();
  let auth: ServeAuthMode;
  if (rawAuth === '') auth = rawConsoleUrl !== '' ? 'console' : rawKey !== '' ? 'static' : 'none';
  else if (rawAuth === 'none' || rawAuth === 'static' || rawAuth === 'console') auth = rawAuth;
  else throw invalid('STEWARD_SERVE_AUTH: must be none, static or console');

  if (rawKey !== '' && rawKey.length < SERVE_DEFAULTS.staticKeyMin) {
    throw invalid(`STEWARD_SERVE_KEY: must be at least ${SERVE_DEFAULTS.staticKeyMin} characters`);
  }
  if (auth === 'static' && rawKey === '') throw invalid('STEWARD_SERVE_AUTH=static needs STEWARD_SERVE_KEY');
  let cUrl: string | undefined;
  if (rawConsoleUrl !== '') cUrl = consoleUrl(rawConsoleUrl);
  if (auth === 'console' && (cUrl === undefined || rawConsoleKey === '')) {
    throw invalid('STEWARD_SERVE_AUTH=console needs STEWARD_CONSOLE_URL and STEWARD_CONSOLE_KEY');
  }
  const rawProject = (env['STEWARD_CONSOLE_PROJECT'] ?? '').trim();
  if (cUrl !== undefined && rawConsoleKey !== '') {
    if (rawProject === '') throw invalid('STEWARD_CONSOLE_PROJECT: required with STEWARD_CONSOLE_URL and STEWARD_CONSOLE_KEY (the key\'s project id; the Console rejects events of another project)');
    if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(rawProject)) throw invalid('STEWARD_CONSOLE_PROJECT: must match ^[a-z0-9][a-z0-9_-]{0,63}$');
  }
  if (auth === 'none' && !isLoopbackHost(host)) {
    throw new ServeStartupError('SERVE_OPEN_BIND', `STEWARD_SERVE_HOST: "${host}" is not a loopback address; without auth serve binds only to loopback (set STEWARD_SERVE_KEY or a Console)`);
  }

  const headersTimeoutMs = SERVE_DEFAULTS.headersTimeoutMs;
  const requestTimeoutMs = intVar(env, 'STEWARD_SERVE_REQUEST_TIMEOUT_MS', 30_000, 1, 600_000);
  if (requestTimeoutMs < headersTimeoutMs) {
    throw invalid(`STEWARD_SERVE_REQUEST_TIMEOUT_MS: must be at least the headers timeout (${headersTimeoutMs} ms)`);
  }
  const trustRaw = env['STEWARD_SERVE_TRUST_PROXY'] ?? '';
  const configPath = (env['STEWARD_SERVE_CONFIG'] ?? '').trim();
  // the JSON config entry (plan D5) lands in stage S3; until then a set variable is refused, never silently ignored
  if (configPath !== '') throw invalid('STEWARD_SERVE_CONFIG: the JSON config entry is not supported yet; pass an entry file (steward serve ./agents.ts)');
  const storage = (env['STEWARD_SERVE_STORAGE'] ?? '').trim();
  return {
    host, port, auth,
    ...(auth === 'static' ? { staticKey: rawKey } : {}),
    ...(cUrl !== undefined ? { consoleUrl: cUrl } : {}),
    ...(rawConsoleKey !== '' ? { consoleKey: rawConsoleKey } : {}),
    ...(cUrl !== undefined && rawConsoleKey !== '' ? { consoleProject: rawProject } : {}),
    ...(configPath !== '' ? { configPath } : {}),
    ...(storage !== '' ? { storage } : {}),
    corsOrigins: origins(env['STEWARD_SERVE_CORS_ORIGINS']),
    drainMs: intVar(env, 'STEWARD_SERVE_DRAIN_MS', 30_000, 0, 600_000),
    trustProxy: parseTrustList(trustRaw),
    staleIfErrorS: intVar(env, 'STEWARD_SERVE_STALE_IF_ERROR_S', 600, 0, 3_600),
    maxConnections: intVar(env, 'STEWARD_SERVE_MAX_CONNECTIONS', 1_024, 1, 65_535),
    requestTimeoutMs,
    headersTimeoutMs,
    holdMaxS: intVar(env, 'STEWARD_SERVE_HOLD_MAX_S', 540, 60, 3_600),
    retentionRunsDays: intVar(env, 'STEWARD_SERVE_RETENTION_RUNS_DAYS', 30, 1, 3_650),
    retentionEventsHours: intVar(env, 'STEWARD_SERVE_RETENTION_EVENTS_HOURS', 24, 1, 8_760),
    retentionIdempotencyHours: intVar(env, 'STEWARD_SERVE_RETENTION_IDEMPOTENCY_HOURS', 24, 1, 8_760),
    ...sessionTtl(env),
  };
}
