/** loadConfig refusals per variable, the DATABASE_URL rule (E40, P2) and the loopback rule (C4). No database. */

import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_WEB_DIR, assertSafeBind, BindError, checkDatabaseUrl, ConfigError, isLoopbackAddress, loadConfig, LOOPBACK_ONLY, DEFAULT_REDACT, DEFAULT_OTLP } from '../src/config.ts';

const HEX = 'a3f09c2b7e5d41f6a3f09c2b7e5d41f6a3f09c2b7e5d41f6a3f09c2b7e5d41f6';
const DB = `postgres://steward_console:${HEX}@postgres:5432/steward`;
const env = (over: Record<string, string | undefined> = {}): NodeJS.ProcessEnv => ({ DATABASE_URL: DB, ...over });

function configError(fn: () => unknown): ConfigError {
  try { fn(); } catch (err) { if (err instanceof ConfigError) return err; throw err; }
  throw new Error('expected a ConfigError');
}

describe('loadConfig', () => {
  it('stage 9.2 (§9): the OTLP switch, body cap (1–64 MiB, default 4 MiB) and the daily caps with the floor (0 = off)', () => {
    expect(DEFAULT_OTLP).toEqual({ enabled: true, maxBytes: 4 * 1024 * 1024, spansPerDay: 20_000, spansPerDayTotal: 50_000, spansPerDayFloor: 2_000 });
    expect(loadConfig(env({ STEWARD_CONSOLE_OTLP: 'off', STEWARD_CONSOLE_OTLP_MAX_BYTES: '67108864', STEWARD_CONSOLE_OTLP_SPANS_PER_DAY: '0', STEWARD_CONSOLE_OTLP_SPANS_PER_DAY_TOTAL: '100000', STEWARD_CONSOLE_OTLP_SPANS_PER_DAY_FLOOR: '0' })).otlp)
      .toEqual({ enabled: false, maxBytes: 64 * 1024 * 1024, spansPerDay: 0, spansPerDayTotal: 100_000, spansPerDayFloor: 0 });
    expect(loadConfig(env({ STEWARD_CONSOLE_OTLP_MAX_BYTES: '1048576' })).otlp?.maxBytes).toBe(1_048_576);
    for (const bad of ['1048575', '67108865', '4MiB', '-1', '1e6']) expect(configError(() => loadConfig(env({ STEWARD_CONSOLE_OTLP_MAX_BYTES: bad }))).variable).toBe('STEWARD_CONSOLE_OTLP_MAX_BYTES');
    expect(configError(() => loadConfig(env({ STEWARD_CONSOLE_OTLP: 'yes' }))).variable).toBe('STEWARD_CONSOLE_OTLP');
    expect(configError(() => loadConfig(env({ STEWARD_CONSOLE_OTLP_SPANS_PER_DAY_FLOOR: 'x' }))).variable).toBe('STEWARD_CONSOLE_OTLP_SPANS_PER_DAY_FLOOR');
  });

  it('stage 6.2 (§9): the approval wait caps; per-project above the instance cap refuses to start', () => {
    expect(loadConfig(env({ STEWARD_CONSOLE_APPROVAL_WAITS: '400', STEWARD_CONSOLE_APPROVAL_WAITS_PER_PROJECT: '400' })).approvalWaits).toEqual({ max: 400, perProject: 400 });
    expect(() => loadConfig(env({ STEWARD_CONSOLE_APPROVAL_WAITS: '40' }))).toThrow(/STEWARD_CONSOLE_APPROVAL_WAITS_PER_PROJECT: must not exceed STEWARD_CONSOLE_APPROVAL_WAITS \(40\)/);
    expect(() => loadConfig(env({ STEWARD_CONSOLE_APPROVAL_WAITS: '0' }))).toThrow(ConfigError);
    expect(() => loadConfig(env({ STEWARD_CONSOLE_APPROVAL_WAITS_PER_PROJECT: 'x' }))).toThrow(ConfigError);
  });
  it('defaults: 127.0.0.1:7430, logins off, info', () => {
    expect(loadConfig(env())).toEqual({ databaseUrl: DB, host: '127.0.0.1', port: 7430, logins: false, logLevel: 'info', publicUrl: 'http://127.0.0.1:7430', trustProxy: [], backupDir: null, backupKeep: 14, skipPreMigrationDump: false, jobs: true, diskBudgetGb: null, webDir: resolve(DEFAULT_WEB_DIR), redact: DEFAULT_REDACT, approvalWaits: { max: 200, perProject: 50 }, otlp: DEFAULT_OTLP });
  });

  it('reads every stage-1.2 and stage-1.3 variable', () => {
    expect(loadConfig(env({
      STEWARD_CONSOLE_HOST: '0.0.0.0', STEWARD_CONSOLE_PORT: '8080', STEWARD_CONSOLE_LOGINS: 'on', STEWARD_CONSOLE_LOG_LEVEL: 'debug',
      STEWARD_CONSOLE_PUBLIC_URL: 'https://console.example.com/', STEWARD_CONSOLE_TRUST_PROXY: '172.29.84.0/24, ::1',
    }))).toEqual({ databaseUrl: DB, host: '0.0.0.0', port: 8080, logins: true, logLevel: 'debug', publicUrl: 'https://console.example.com', trustProxy: ['172.29.84.0/24', '::1'], backupDir: null, backupKeep: 14, skipPreMigrationDump: false, jobs: true, diskBudgetGb: null, webDir: resolve(DEFAULT_WEB_DIR), redact: DEFAULT_REDACT, approvalWaits: { max: 200, perProject: 50 }, otlp: DEFAULT_OTLP });
  });

  it('reads the stage-1.5 variables: backup dir (absolute, trailing slash dropped), dumps kept, the pre-migration override', () => {
    expect(loadConfig(env({ STEWARD_CONSOLE_BACKUP_DIR: '/backups/', STEWARD_CONSOLE_BACKUP_KEEP: '30', STEWARD_CONSOLE_SKIP_PRE_MIGRATION_DUMP: '1' })))
      .toMatchObject({ backupDir: '/backups', backupKeep: 30, skipPreMigrationDump: true });
    expect(loadConfig(env({ STEWARD_CONSOLE_BACKUP_DIR: '' }))).toMatchObject({ backupDir: null, backupKeep: 14, skipPreMigrationDump: false });
    for (const [variable, value] of [['STEWARD_CONSOLE_BACKUP_DIR', 'backups'], ['STEWARD_CONSOLE_BACKUP_KEEP', '0'], ['STEWARD_CONSOLE_BACKUP_KEEP', 'ten'], ['STEWARD_CONSOLE_SKIP_PRE_MIGRATION_DUMP', 'yes']] as const) {
      expect(configError(() => loadConfig(env({ [variable]: value }))).variable).toBe(variable);
    }
  });

  it('reads the stage-3.1 variables: STEWARD_CONSOLE_JOBS (on/off, default on) and STEWARD_CONSOLE_DISK_BUDGET_GB (1-1,000,000)', () => {
    expect(loadConfig(env({ STEWARD_CONSOLE_JOBS: 'off', STEWARD_CONSOLE_DISK_BUDGET_GB: '250' }))).toMatchObject({ jobs: false, diskBudgetGb: 250 });
    expect(loadConfig(env({ STEWARD_CONSOLE_JOBS: '', STEWARD_CONSOLE_DISK_BUDGET_GB: '' }))).toMatchObject({ jobs: true, diskBudgetGb: null, redact: DEFAULT_REDACT });
    for (const [variable, value] of [['STEWARD_CONSOLE_JOBS', 'no'], ['STEWARD_CONSOLE_DISK_BUDGET_GB', '0'], ['STEWARD_CONSOLE_DISK_BUDGET_GB', '1000001'], ['STEWARD_CONSOLE_DISK_BUDGET_GB', '1.5']] as const) {
      expect(configError(() => loadConfig(env({ [variable]: value }))).variable).toBe(variable);
    }
  });

  it('STEWARD_CONSOLE_PUBLIC_URL defaults to http://127.0.0.1:<port> with logins off and is required with logins on', () => {
    expect(loadConfig(env({ STEWARD_CONSOLE_PORT: '9000' })).publicUrl).toBe('http://127.0.0.1:9000');
    expect(configError(() => loadConfig(env({ STEWARD_CONSOLE_LOGINS: 'on' }))).message).toMatch(/^STEWARD_CONSOLE_PUBLIC_URL: is required when STEWARD_CONSOLE_LOGINS=on/);
  });

  it.each(['ftp://x.example', 'https://u:p@x.example', 'https://x.example/console', 'https://x.example/?a=1', 'https://x.example/#f', 'not a url'])(
    'refuses STEWARD_CONSOLE_PUBLIC_URL=%s', (v) => {
      expect(configError(() => loadConfig(env({ STEWARD_CONSOLE_PUBLIC_URL: v }))).variable).toBe('STEWARD_CONSOLE_PUBLIC_URL');
    });

  it('every STEWARD_CONSOLE_TRUST_PROXY value it accepts, Fastify accepts too', async () => {
    const { default: Fastify } = await import('fastify');
    for (const v of ['172.29.84.0/24', '10.0.0.1', '::1', 'fd00::/8', '::ffff:10.0.0.0/104', '192.168.0.0/16, 127.0.0.1/32']) {
      const app = Fastify({ trustProxy: loadConfig(env({ STEWARD_CONSOLE_TRUST_PROXY: v })).trustProxy });
      app.get('/', async (req) => ({ ip: req.ip }));
      expect((await app.inject({ url: '/' })).statusCode, v).toBe(200);
      await app.close();
    }
  });

  it.each(['172.29.84.0/33', '10.0.0.0/8/1', 'proxy.local', '300.1.1.1', '::1/129', '10.0.0.0/x', '0.0.0.0/0', '::/0', ':::', '1:2'])('refuses STEWARD_CONSOLE_TRUST_PROXY=%s', (v) => {
    expect(configError(() => loadConfig(env({ STEWARD_CONSOLE_TRUST_PROXY: v }))).variable).toBe('STEWARD_CONSOLE_TRUST_PROXY');
  });

  it('an empty value means the default', () => {
    expect(loadConfig(env({ STEWARD_CONSOLE_PORT: '', STEWARD_CONSOLE_LOGINS: '' }))).toMatchObject({ port: 7430, logins: false });
  });

  it.each([
    ['DATABASE_URL', { DATABASE_URL: undefined }],
    ['STEWARD_CONSOLE_PORT', { STEWARD_CONSOLE_PORT: 'eighty' }],
    ['STEWARD_CONSOLE_PORT', { STEWARD_CONSOLE_PORT: '70000' }],
    ['STEWARD_CONSOLE_PORT', { STEWARD_CONSOLE_PORT: '-1' }],
    ['STEWARD_CONSOLE_LOGINS', { STEWARD_CONSOLE_LOGINS: 'yes' }],
    ['STEWARD_CONSOLE_LOG_LEVEL', { STEWARD_CONSOLE_LOG_LEVEL: 'verbose' }],
    ['STEWARD_CONSOLE_HOST', { STEWARD_CONSOLE_HOST: 'two words' }],
  ])('refuses a bad %s and names it', (variable, over) => {
    const e = configError(() => loadConfig(env(over)));
    expect(e.variable).toBe(variable);
    expect(e.message.startsWith(`${variable}: `)).toBe(true);
  });
});

describe('DATABASE_URL rule (E40) — node-postgres must read it exactly as written', () => {
  const HOSTILE = "p@ss&w:rd/x#y?z'q";
  it.each([
    ['a hex password', DB],
    ['postgresql:// scheme', `postgresql://steward_console:${HEX}@postgres:5432/steward`],
    ['no port', `postgres://steward_console:${HEX}@postgres/steward`],
    ['IPv6 host', `postgres://steward_console:${HEX}@[::1]:5432/steward`],
    ['no password (PGPASSWORD or trust)', 'postgres://steward_console@postgres:5432/steward'],
    ['the hostile password percent-encoded', `postgres://steward_console:${encodeURIComponent(HOSTILE)}@postgres:5432/steward`],
    ['a quote and & : in the password, raw (read back intact)', "postgres://steward_console:p'q&r:s@postgres:5432/steward"],
  ])('accepts %s', (_label, url) => {
    expect(() => checkDatabaseUrl(url)).not.toThrow();
  });

  it.each([
    ['p@ss&word:/x raw (node-postgres would read host ss&word)', 'postgres://steward_console:p@ss&word:/x@postgres:5432/steward', 'p@ss&word:/x'],
    ['the hostile @ & : / # ? and quote password raw', `postgres://steward_console:${HOSTILE}@postgres:5432/steward`, HOSTILE],
    ['a raw # in the password', 'postgres://u:abc#def@postgres:5432/steward', 'abc#def'],
    ['a raw ? in the password', 'postgres://u:abc?def@postgres:5432/steward', 'abc?def'],
    ['a raw / in the password', 'postgres://u:abc/def@postgres:5432/steward', 'abc/def'],
    ['not a URL', 'steward_console:secretpw@postgres/steward', 'secretpw'],
    ['another scheme', 'mysql://u:secretpw@db/steward', 'secretpw'],
    ['no database', 'postgres://u:secretpw@postgres:5432/', 'secretpw'],
    ['two path segments', 'postgres://u:secretpw@postgres:5432/steward/x', 'secretpw'],
    ['a fragment', 'postgres://u:secretpw@postgres:5432/steward#frag', 'secretpw'],
  ])('refuses %s, without echoing the password', (_label, url, secret) => {
    const e = configError(() => checkDatabaseUrl(url));
    expect(e.variable).toBe('DATABASE_URL');
    expect(e.message).not.toContain(secret);
    expect(e.message).toMatch(/openssl rand -hex 32/);
  });
});

describe('DATABASE_URL TLS options (r3 diff check P2)', () => {
  it.each([
    '?sslmode=require',
    '?sslmode=verify-full',
    '?sslmode=disable',
    '?uselibpqcompat=true&sslmode=require',
  ])('accepts a query string %s and node-postgres turns TLS on or off accordingly', async (q) => {
    const url = `${DB}${q}`;
    expect(() => checkDatabaseUrl(url)).not.toThrow();
    const { Client } = await import('pg');
    const ssl = (new Client({ connectionString: url }) as unknown as { ssl: unknown }).ssl;
    if (q.includes('disable')) expect(ssl).toBe(false); else expect(ssl).toBeTruthy();
  });

  it('accepts sslrootcert pointing at a readable file; refuses one that cannot be read', () => {
    const file = new URL('../package.json', import.meta.url).pathname;
    expect(() => checkDatabaseUrl(`${DB}?sslmode=verify-full&sslrootcert=${encodeURIComponent(file)}`)).not.toThrow();
    const e = configError(() => checkDatabaseUrl(`${DB}?sslmode=verify-full&sslrootcert=/nonexistent/ca.pem`));
    expect(e.message).toMatch(/TLS file/);
  });

  it.each([
    ['host=evil (would redirect the connection)', '?host=evil'],
    ['user=postgres', '?user=postgres'],
    ['options=-c… (server settings)', '?options=-cstatement_timeout%3D0'],
    ['an unknown sslmode', '?sslmode=sometimes'],
  ])('refuses a query parameter %s, naming PGSSLMODE as the alternative', (_label, q) => {
    const e = configError(() => checkDatabaseUrl(`${DB}${q}`));
    expect(e.message).toMatch(/query parameter/);
    expect(e.message).toMatch(/PGSSLMODE/);
    expect(e.message).not.toContain(HEX);
  });
});

describe('the loopback rule (C4; A3 boot half)', () => {
  it.each(['127.0.0.1', '127.1.2.3', '::1', '[::1]', '::ffff:127.0.0.1'])('%s is loopback', (h) => expect(isLoopbackAddress(h)).toBe(true));
  it.each(['0.0.0.0', '::', '192.168.1.10', '10.0.0.5', 'localhost', 'console.example.com', '128.0.0.1', '127.0.0.256', '::ffff:10.0.0.1'])('%s is not', (h) => expect(isLoopbackAddress(h)).toBe(false));

  it('logins off + a non-loopback host → BindError with the reason', () => {
    expect(() => assertSafeBind({ host: '0.0.0.0', logins: false })).toThrow(BindError);
    expect(() => assertSafeBind({ host: '0.0.0.0', logins: false })).toThrow(LOOPBACK_ONLY);
  });
  it('logins off on loopback, and logins on anywhere, are allowed', () => {
    expect(() => assertSafeBind({ host: '127.0.0.1', logins: false })).not.toThrow();
    expect(() => assertSafeBind({ host: '0.0.0.0', logins: true })).not.toThrow();
  });
});
