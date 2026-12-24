/** The Console's configuration, read once from the environment (plan §5.5). Only this module and the entry points
 *  read `process.env`. An invalid value throws `ConfigError` naming the variable, never echoing a secret. */

import { isIP } from 'node:net';
import { resolve } from 'node:path';
import { Client } from 'pg';
import { z } from 'zod';
import { fileURLToPath } from 'node:url';
import { MAX_PREVIOUS_KEYS, SecretKeys } from './webhooks/box.ts';
import { DEFAULT_APPROVAL_WAITS, type ApprovalWaitsConfig } from './approvals/waiters.ts';

export interface Config {
  databaseUrl: string;
  host: string;
  port: number;
  /** false = no accounts, loopback only (C4) */
  logins: boolean;
  logLevel: string;
  /** origin of the Console as users reach it: invite and reset links, the CSRF Origin fallback (plan §5.5) */
  publicUrl: string;
  /** CIDRs whose X-Forwarded-For is trusted (E29); empty = none */
  trustProxy: string[];
  /** where dumps go; null = backups off (no backup, no restore check, no pre-migration dump; logged at boot) */
  backupDir: string | null;
  /** daily dumps kept (DC10) */
  backupKeep: number;
  /** `STEWARD_CONSOLE_SKIP_PRE_MIGRATION_DUMP=1`: migrate even if the pre-migration dump failed (E26) */
  skipPreMigrationDump: boolean;
  /** `STEWARD_CONSOLE_JOBS=off`: start no scheduled job (a second instance, the A2 bench child; phase-3 plan §6) */
  jobs: boolean;
  /** `STEWARD_CONSOLE_DISK_BUDGET_GB`: database + dump bytes budget in GB (10^9 bytes); null = the backup volume (P20) */
  diskBudgetGb: number | null;
  /** `STEWARD_CONSOLE_WEB_DIR`: the built web app (stage 3.2, P13); absent = the API only (tests, benches) */
  webDir?: string;
  /** stage 4.2 (phase-4 plan §7, K12): the redaction worker pool */
  redact: RedactConfig;
  /** stage 5.2 (phase-5 plan §9, D8, D12): `STEWARD_CONSOLE_SECRET_KEY` (+ `…_PREVIOUS`); absent = webhooks off */
  secrets?: SecretKeys;
  /** stage 6.2 (phase-6 plan §9, D4): parked approval polls per instance and per project; absent = 200 / 50 */
  approvalWaits?: ApprovalWaitsConfig;
  /** stage 9.2 (phase-9 plan §9, D4, §5.1 D11): the OTLP receiver; absent = `DEFAULT_OTLP` */
  otlp?: OtlpConfig;
}

export interface OtlpConfig {
  /** `STEWARD_CONSOLE_OTLP` (`on` default; `off` → `/otlp` answers 404) */
  enabled: boolean;
  /** `STEWARD_CONSOLE_OTLP_MAX_BYTES` (1–64 MiB, default 4 MiB): the body cap before AND after decompression (OQ1) */
  maxBytes: number;
  /** `STEWARD_CONSOLE_OTLP_SPANS_PER_DAY` (default 20,000; 0 = off): admitted spans per project per UTC day */
  spansPerDay: number;
  /** `STEWARD_CONSOLE_OTLP_SPANS_PER_DAY_TOTAL` (default 50,000; 0 = off): admitted spans per UTC day, install-wide */
  spansPerDayTotal: number;
  /** `STEWARD_CONSOLE_OTLP_SPANS_PER_DAY_FLOOR` (default 2,000; 0 = no floor): each project's first spans of the day
   *  the install-wide cap never refuses (r4 R1; the per-project cap still applies) */
  spansPerDayFloor: number;
}

const MIB = 1024 * 1024;
export const DEFAULT_OTLP: OtlpConfig = { enabled: true, maxBytes: 4 * MIB, spansPerDay: 20_000, spansPerDayTotal: 50_000, spansPerDayFloor: 2_000 };

export interface RedactConfig {
  /** `STEWARD_CONSOLE_REDACT_WORKERS` (1–4, default 2; the rule-check worker is extra) */
  workers: number;
  /** `STEWARD_CONSOLE_REDACT_DEADLINE_MS` (100–30,000, default 1,500): per batch, from its start in a worker */
  deadlineMs: number;
  /** `STEWARD_CONSOLE_REDACT_BUDGET_MS` (1,000–60,000, default 15,000): worker time per project per rolling 60 s */
  budgetMs: number;
  /** `STEWARD_CONSOLE_REDACT_QUEUE_MS` (350–4,000, default 2,000; ≥ deadline + 250): longest wait for a worker */
  queueMs: number;
}

export const DEFAULT_REDACT: RedactConfig = { workers: 2, deadlineMs: 1_500, budgetMs: 15_000, queueMs: 2_000 };

/** `console/web/dist` next to this package (the image sets `STEWARD_CONSOLE_WEB_DIR=/app/console/web/dist`) */
export const DEFAULT_WEB_DIR = fileURLToPath(new URL('../../web/dist/', import.meta.url));

export class ConfigError extends Error {
  readonly variable: string;
  constructor(variable: string, message: string) {
    super(`${variable}: ${message}`);
    this.name = 'ConfigError';
    this.variable = variable;
  }
}

export class BindError extends Error {
  constructor(message: string) { super(message); this.name = 'BindError'; }
}

const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const;

const schema = {
  STEWARD_CONSOLE_HOST: z.string().trim().min(1).regex(/^[^\s/]+$/, 'must be an address or a host name').default('127.0.0.1'),
  STEWARD_CONSOLE_PORT: z.string().trim().regex(/^\d{1,5}$/, 'must be a whole number').transform(Number).pipe(z.number().int().min(0).max(65535)).default(7430),
  STEWARD_CONSOLE_LOGINS: z.enum(['on', 'off']).default('off'),
  STEWARD_CONSOLE_LOG_LEVEL: z.enum(LOG_LEVELS).default('info'),
  STEWARD_CONSOLE_BACKUP_DIR: z.string().trim().regex(/^\//, 'must be an absolute path').optional(),
  STEWARD_CONSOLE_BACKUP_KEEP: z.string().trim().regex(/^\d{1,4}$/, 'must be a whole number').transform(Number).pipe(z.number().int().min(1).max(3650)).default(14),
  STEWARD_CONSOLE_SKIP_PRE_MIGRATION_DUMP: z.enum(['1', '0']).optional(),
  STEWARD_CONSOLE_JOBS: z.enum(['on', 'off']).default('on'),
  STEWARD_CONSOLE_DISK_BUDGET_GB: z.string().trim().regex(/^\d{1,7}$/, 'must be a whole number').transform(Number).pipe(z.number().int().min(1).max(1_000_000)).optional(),
  STEWARD_CONSOLE_WEB_DIR: z.string().trim().min(1).optional(),
  STEWARD_CONSOLE_REDACT_WORKERS: whole(1, 4, DEFAULT_REDACT.workers),
  STEWARD_CONSOLE_REDACT_DEADLINE_MS: whole(100, 30_000, DEFAULT_REDACT.deadlineMs),
  STEWARD_CONSOLE_REDACT_BUDGET_MS: whole(1_000, 60_000, DEFAULT_REDACT.budgetMs),
  STEWARD_CONSOLE_REDACT_QUEUE_MS: whole(350, 4_000, DEFAULT_REDACT.queueMs),
  STEWARD_CONSOLE_APPROVAL_WAITS: whole(1, 100_000, DEFAULT_APPROVAL_WAITS.max),
  STEWARD_CONSOLE_APPROVAL_WAITS_PER_PROJECT: whole(1, 100_000, DEFAULT_APPROVAL_WAITS.perProject),
  STEWARD_CONSOLE_OTLP: z.enum(['on', 'off']).default('on'),
  STEWARD_CONSOLE_OTLP_MAX_BYTES: whole(MIB, 64 * MIB, DEFAULT_OTLP.maxBytes, 8),
  STEWARD_CONSOLE_OTLP_SPANS_PER_DAY: whole(0, 100_000_000, DEFAULT_OTLP.spansPerDay, 9),
  STEWARD_CONSOLE_OTLP_SPANS_PER_DAY_TOTAL: whole(0, 100_000_000, DEFAULT_OTLP.spansPerDayTotal, 9),
  STEWARD_CONSOLE_OTLP_SPANS_PER_DAY_FLOOR: whole(0, 100_000_000, DEFAULT_OTLP.spansPerDayFloor, 9),
};

/** a whole number within [min, max] with a default */
function whole(min: number, max: number, dflt: number, digits = 6) {
  return z.string().trim().regex(new RegExp(`^\\d{1,${digits}}$`), 'must be a whole number').transform(Number).pipe(z.number().int().min(min).max(max)).default(dflt);
}

function read<K extends keyof typeof schema>(env: NodeJS.ProcessEnv, name: K): z.output<(typeof schema)[K]> {
  const raw = env[name];
  const r = schema[name].safeParse(raw === '' ? undefined : raw);
  if (!r.success) throw new ConfigError(name, r.error.issues.map((i) => i.message).join('; '));
  return r.data as z.output<(typeof schema)[K]>;
}

export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const databaseUrl = env['DATABASE_URL'];
  if (!databaseUrl) throw new ConfigError('DATABASE_URL', 'is required');
  checkDatabaseUrl(databaseUrl);
  const port = read(env, 'STEWARD_CONSOLE_PORT');
  const logins = read(env, 'STEWARD_CONSOLE_LOGINS') === 'on';
  return {
    databaseUrl,
    host: read(env, 'STEWARD_CONSOLE_HOST'),
    port,
    logins,
    logLevel: read(env, 'STEWARD_CONSOLE_LOG_LEVEL'),
    publicUrl: readPublicUrl(env['STEWARD_CONSOLE_PUBLIC_URL'], logins, port),
    trustProxy: readTrustProxy(env['STEWARD_CONSOLE_TRUST_PROXY']),
    backupDir: read(env, 'STEWARD_CONSOLE_BACKUP_DIR')?.replace(/\/+$/, '') || null,
    backupKeep: read(env, 'STEWARD_CONSOLE_BACKUP_KEEP'),
    skipPreMigrationDump: read(env, 'STEWARD_CONSOLE_SKIP_PRE_MIGRATION_DUMP') === '1',
    jobs: read(env, 'STEWARD_CONSOLE_JOBS') === 'on',
    diskBudgetGb: read(env, 'STEWARD_CONSOLE_DISK_BUDGET_GB') ?? null,
    webDir: resolve(read(env, 'STEWARD_CONSOLE_WEB_DIR') ?? DEFAULT_WEB_DIR),
    redact: readRedact(env),
    approvalWaits: readApprovalWaits(env),
    otlp: readOtlp(env),
    ...secretsOf(readSecretKeys(env)),
  };
}

const secretsOf = (s: SecretKeys | null): { secrets?: SecretKeys } => (s ? { secrets: s } : {});

// ---------------------------------------------------------------------------------------------- stage 5.2 secret keys

const B64_32 = /^[A-Za-z0-9+/]{43}=?$/;

/** one 32-byte standard-base64 key; the error names the variable and never echoes the value */
function parseKey(name: string, raw: string): Buffer {
  const s = raw.trim();
  const b = B64_32.test(s) ? Buffer.from(s, 'base64') : null;
  if (!b || b.length !== 32) throw new ConfigError(name, 'must be 32 bytes in base64 (openssl rand -base64 32)');
  return b;
}

/** `STEWARD_CONSOLE_SECRET_KEY` (optional: missing = webhooks off, D12) and `STEWARD_CONSOLE_SECRET_KEY_PREVIOUS`
 *  (a comma-separated list of at most 4 keys, D8 (c)). An invalid key refuses to start. */
export function readSecretKeys(env: NodeJS.ProcessEnv): SecretKeys | null {
  const cur = env['STEWARD_CONSOLE_SECRET_KEY'];
  const prevRaw = env['STEWARD_CONSOLE_SECRET_KEY_PREVIOUS'];
  const prevName = 'STEWARD_CONSOLE_SECRET_KEY_PREVIOUS';
  const prev = prevRaw === undefined || prevRaw.trim() === '' ? [] : prevRaw.split(',').map((s) => s.trim()).filter(Boolean);
  if (cur === undefined || cur.trim() === '') {
    if (prev.length > 0) throw new ConfigError(prevName, 'is set but STEWARD_CONSOLE_SECRET_KEY is not');
    return null;
  }
  if (prev.length > MAX_PREVIOUS_KEYS) throw new ConfigError(prevName, `holds at most ${MAX_PREVIOUS_KEYS} keys`);
  const current = parseKey('STEWARD_CONSOLE_SECRET_KEY', cur);
  return new SecretKeys(current, prev.map((p) => parseKey(prevName, p)));
}

/** stage 6.2 (§9, §19): the two long-poll caps; the per-project cap may not exceed the instance cap */
export function readApprovalWaits(env: NodeJS.ProcessEnv): ApprovalWaitsConfig {
  const c = { max: read(env, 'STEWARD_CONSOLE_APPROVAL_WAITS'), perProject: read(env, 'STEWARD_CONSOLE_APPROVAL_WAITS_PER_PROJECT') };
  if (c.perProject > c.max) {
    throw new ConfigError('STEWARD_CONSOLE_APPROVAL_WAITS_PER_PROJECT', `must not exceed STEWARD_CONSOLE_APPROVAL_WAITS (${c.max})`);
  }
  return c;
}

/** stage 9.2 (§9): the OTLP receiver's switch, body cap and the two daily caps with the per-project floor */
export function readOtlp(env: NodeJS.ProcessEnv): OtlpConfig {
  return {
    enabled: read(env, 'STEWARD_CONSOLE_OTLP') === 'on',
    maxBytes: read(env, 'STEWARD_CONSOLE_OTLP_MAX_BYTES'),
    spansPerDay: read(env, 'STEWARD_CONSOLE_OTLP_SPANS_PER_DAY'),
    spansPerDayTotal: read(env, 'STEWARD_CONSOLE_OTLP_SPANS_PER_DAY_TOTAL'),
    spansPerDayFloor: read(env, 'STEWARD_CONSOLE_OTLP_SPANS_PER_DAY_FLOOR'),
  };
}

/** the four redaction settings; the queue cap must outlast a deadline plus a worker boot (N2) */
export function readRedact(env: NodeJS.ProcessEnv): RedactConfig {
  const r: RedactConfig = {
    workers: read(env, 'STEWARD_CONSOLE_REDACT_WORKERS'),
    deadlineMs: read(env, 'STEWARD_CONSOLE_REDACT_DEADLINE_MS'),
    budgetMs: read(env, 'STEWARD_CONSOLE_REDACT_BUDGET_MS'),
    queueMs: read(env, 'STEWARD_CONSOLE_REDACT_QUEUE_MS'),
  };
  if (r.queueMs < r.deadlineMs + 250) {
    throw new ConfigError('STEWARD_CONSOLE_REDACT_QUEUE_MS', `must be at least STEWARD_CONSOLE_REDACT_DEADLINE_MS + 250 (${r.deadlineMs + 250}): a batch must be able to outlast one deadline plus a worker boot`);
  }
  return r;
}

// ---------------------------------------------------------------------------------------------- stage 1.3 variables

/** `STEWARD_CONSOLE_PUBLIC_URL`: an http(s) origin (no path, query, fragment or credentials); required with logins
 *  on, `http://127.0.0.1:<port>` otherwise. Returned as the origin (no trailing slash). */
export function readPublicUrl(raw: string | undefined, logins: boolean, port: number): string {
  const name = 'STEWARD_CONSOLE_PUBLIC_URL';
  if (raw === undefined || raw.trim() === '') {
    if (logins) throw new ConfigError(name, 'is required when STEWARD_CONSOLE_LOGINS=on (e.g. https://console.example.com)');
    return `http://127.0.0.1:${port}`;
  }
  let u: URL;
  try { u = new URL(raw.trim()); } catch { throw new ConfigError(name, 'is not a valid URL'); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new ConfigError(name, 'must start with http:// or https://');
  if (u.username || u.password) throw new ConfigError(name, 'must not hold credentials');
  if ((u.pathname !== '/' && u.pathname !== '') || u.search || u.hash) throw new ConfigError(name, 'must be an origin only (no path, query or fragment)');
  return u.origin;
}

/** `STEWARD_CONSOLE_TRUST_PROXY`: comma-separated IPs or CIDRs (`172.29.84.0/24`, `::1/128`); empty = trust nobody.
 *  A prefix of 0 (everyone) is refused, as Fastify's proxy-addr would refuse it at start with a TypeError. */
export function readTrustProxy(raw: string | undefined): string[] {
  const name = 'STEWARD_CONSOLE_TRUST_PROXY';
  if (raw === undefined || raw.trim() === '') return [];
  return raw.split(',').map((s) => s.trim()).filter(Boolean).map((cidr) => {
    const [ip = '', bits, ...more] = cidr.split('/');
    const kind = isIP(ip);
    if (more.length > 0 || kind === 0) throw new ConfigError(name, 'must be a comma-separated list of IP addresses or CIDRs');
    if (bits !== undefined && (!/^\d{1,3}$/.test(bits) || Number(bits) < 1 || Number(bits) > (kind === 4 ? 32 : 128))) {
      throw new ConfigError(name, 'has a CIDR with an invalid prefix length (1-32 for IPv4, 1-128 for IPv6)');
    }
    return cidr;
  });
}

// ---------------------------------------------------------------------------------------------- DATABASE_URL (E40, P2)

export const DATABASE_URL_HELP =
  'must look like postgres://user:password@host[:port]/database, optionally followed by ?sslmode=require ' +
  '(also sslrootcert, sslcert, sslkey, uselibpqcompat). Percent-encode @ : / ? # % in the password, or use a hex ' +
  'password (openssl rand -hex 32). For TLS, add ?sslmode=… to the URL or set PGSSLMODE (and PGSSLROOTCERT for ' +
  'pg_dump) in the environment; node-postgres and pg_dump both read PGSSLMODE.';

/** user, optional password, ONE '@', host[:port], ONE path segment, optional query; no fragment */
const URL_SHAPE = /^postgres(?:ql)?:\/\/([^:@/?#]+)(?::([^@/?#]*))?@([^/@?#]+)\/([^/?#@]+)(?:\?([^#@]*))?$/;

/** query parameters passed through to node-postgres (TLS only; anything else could override host or user) */
const QUERY_ALLOWED: Record<string, RegExp> = {
  sslmode: /^(disable|prefer|require|verify-ca|verify-full|no-verify)$/,
  sslrootcert: /^.+$/,
  sslcert: /^.+$/,
  sslkey: /^.+$/,
  uselibpqcompat: /^(true|false)$/,
};

const fail = (detail: string): never => { throw new ConfigError('DATABASE_URL', `${detail}; ${DATABASE_URL_HELP}`); };

/** Accepts only a URL that node-postgres reads exactly as written: node-postgres parses `p@ss&word:/x` silently as
 *  host `ss&word` (plan review N3). Never puts the value (or any part of it) into the error. */
export function checkDatabaseUrl(raw: string): void {
  let url: URL;
  try { url = new URL(raw); } catch { return fail('is not a valid URL'); }
  if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') fail('must start with postgres:// or postgresql://');
  const m = URL_SHAPE.exec(raw);
  if (!m) return fail('has an unexpected shape (an unescaped reserved character in the password?)');
  const [, user, password, , database, query] = m;
  for (const [key, value] of new URLSearchParams(query ?? '')) {
    const rule = QUERY_ALLOWED[key];
    if (!rule) fail(`query parameter "${key}" is not allowed (only ${Object.keys(QUERY_ALLOWED).join(', ')})`);
    else if (!rule.test(value)) fail(`query parameter "${key}" has an invalid value`);
  }
  let seen: { user: string; password: string; host: string; database: string };
  try {
    const c = new Client({ connectionString: raw }) as unknown as { user: string; password: string | null; host: string; database: string };
    seen = { user: c.user, password: c.password ?? '', host: c.host, database: c.database };
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    return fail(code === 'ENOENT' || code === 'EACCES' ? 'a TLS file named in the query cannot be read' : 'cannot be read by node-postgres');
  }
  let want: { user: string; password: string; host: string; database: string };
  try {
    want = { user: decodeURIComponent(user!), password: decodeURIComponent(password ?? ''), host: decodeURIComponent(url.hostname), database: decodeURIComponent(database!) };
  } catch { return fail('holds a broken percent-encoding'); }
  if (password !== undefined && seen.password !== want.password) fail('password is not read back intact (percent-encode reserved characters)');
  if (seen.user !== want.user || unbracket(seen.host) !== unbracket(want.host) || seen.database !== want.database) fail('is read differently by node-postgres (percent-encode reserved characters)');
}

/** IPv6 literal without its URL brackets: `new URL().hostname` keeps them ("[::1]"); pg >= 8.23.1
 *  (pg-connection-string 2.14.1) drops them ("::1"), as net.connect needs; older pg kept them. */
const unbracket = (host: string): string => host.replace(/^\[(.+)\]$/, '$1');

// ---------------------------------------------------------------------------------------------- the loopback rule (C4)

export const LOOPBACK_ONLY = 'logins are off; the Console only listens on loopback while logins are off';

/** 127.0.0.0/8 or ::1 (IP literals only: a host name may resolve anywhere) */
export function isLoopbackAddress(host: string): boolean {
  const h = host.replace(/^\[|\]$/g, '').toLowerCase();
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h.startsWith('::ffff:') ? h.slice(7) : h);
  if (v4) return v4.slice(1).every((o) => Number(o) <= 255) && v4[1] === '127';
  return h === '::1' || h === '0:0:0:0:0:0:0:1';
}

/** logins off ⇒ the Console listens on loopback only; else throws BindError (A3 boot half) */
export function assertSafeBind(c: Pick<Config, 'host' | 'logins'>): void {
  if (!c.logins && !isLoopbackAddress(c.host)) {
    throw new BindError(`${LOOPBACK_ONLY} (STEWARD_CONSOLE_HOST is not 127.0.0.0/8 or ::1). Set STEWARD_CONSOLE_HOST=127.0.0.1, or turn logins on with STEWARD_CONSOLE_LOGINS=on.`);
  }
}
