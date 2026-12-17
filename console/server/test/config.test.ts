/** loadConfig refusals per variable, the DATABASE_URL rule (E40, P2) and the loopback rule (C4). No database. */

import { describe, expect, it } from 'vitest';
import { assertSafeBind, BindError, checkDatabaseUrl, ConfigError, isLoopbackAddress, loadConfig, LOOPBACK_ONLY } from '../src/config.ts';

const HEX = 'a3f09c2b7e5d41f6a3f09c2b7e5d41f6a3f09c2b7e5d41f6a3f09c2b7e5d41f6';
const DB = `postgres://steward_console:${HEX}@postgres:5432/steward`;
const env = (over: Record<string, string | undefined> = {}): NodeJS.ProcessEnv => ({ DATABASE_URL: DB, ...over });

function configError(fn: () => unknown): ConfigError {
  try { fn(); } catch (err) { if (err instanceof ConfigError) return err; throw err; }
  throw new Error('expected a ConfigError');
}

describe('loadConfig', () => {
  it('defaults: 127.0.0.1:7430, logins off, info', () => {
    expect(loadConfig(env())).toEqual({ databaseUrl: DB, host: '127.0.0.1', port: 7430, logins: false, logLevel: 'info' });
  });

  it('reads every stage-1.2 variable', () => {
    expect(loadConfig(env({ STEWARD_CONSOLE_HOST: '0.0.0.0', STEWARD_CONSOLE_PORT: '8080', STEWARD_CONSOLE_LOGINS: 'on', STEWARD_CONSOLE_LOG_LEVEL: 'debug' })))
      .toEqual({ databaseUrl: DB, host: '0.0.0.0', port: 8080, logins: true, logLevel: 'debug' });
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
