/** The Console's configuration, read once from the environment (plan §5.5). Only this module and the entry points
 *  read `process.env`. An invalid value throws `ConfigError` naming the variable, never echoing a secret. */

import { Client } from 'pg';
import { z } from 'zod';

export interface Config {
  databaseUrl: string;
  host: string;
  port: number;
  /** false = no accounts, loopback only (C4) */
  logins: boolean;
  logLevel: string;
}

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
};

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
  return {
    databaseUrl,
    host: read(env, 'STEWARD_CONSOLE_HOST'),
    port: read(env, 'STEWARD_CONSOLE_PORT'),
    logins: read(env, 'STEWARD_CONSOLE_LOGINS') === 'on',
    logLevel: read(env, 'STEWARD_CONSOLE_LOG_LEVEL'),
  };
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
  if (seen.user !== want.user || seen.host !== want.host || seen.database !== want.database) fail('is read differently by node-postgres (percent-encode reserved characters)');
}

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
