/** steward serve S2 (plan §9, D22, N3, N7, p10): environment parsing and the one trust-list parser that feeds both
 *  Fastify's `trustProxy` (proxy-addr) and the per-address connection count (`net.BlockList`). */

import { describe, expect, it } from 'vitest';
import net from 'node:net';
import { createRequire } from 'node:module';
import { parseTrustList, trustMatcher, parseServeEnv, ServeStartupError, SERVE_DEFAULTS } from '../src/serve/config.ts';

// proxy-addr is what Fastify's `trustProxy` compiles a list with; resolve it through fastify itself (pnpm keeps it nested)
const requireFromFastify = createRequire(createRequire(import.meta.url).resolve('fastify'));
const proxyAddr = requireFromFastify('@fastify/proxy-addr') as { compile(list: string[]): (addr: string, i: number) => boolean };

const refusal = (fn: () => unknown): string => {
  try { fn(); } catch (e) {
    expect(e).toBeInstanceOf(ServeStartupError);
    return `${(e as ServeStartupError).code}: ${(e as Error).message}`;
  }
  return 'accepted';
};

describe('parseTrustList (p10: 23 cases)', () => {
  const accepted: Record<string, string[]> = {
    '10.0.0.0/8': ['10.0.0.0/8'],
    '127.0.0.1': ['127.0.0.1/32'],
    '192.168.1.0/24': ['192.168.1.0/24'],
    'fd12:3456:789a::/48': ['fd12:3456:789a::/48'],
    '::ffff:10.0.0.0/104': ['10.0.0.0/8'],
    '2001:db8::/32': ['2001:db8::/32'],
  };
  const refused: Record<string, RegExp> = {
    '0.0.0.0/1': /IPv4 prefix shorter than \/8/,
    '128.0.0.0/1': /IPv4 prefix shorter than \/8/,
    '0.0.0.0/0': /IPv4 prefix shorter than \/8/,
    '::/0': /IPv6 prefix shorter than \/32|embedded IPv4/,
    '::ffff:0:0/96': /embedded IPv4/,
    '64:ff9b::/96': /embedded IPv4/,
    'fd00::/8': /IPv6 prefix shorter than \/32/,
    uniquelocal: /not an IP address/,
    loopback: /not an IP address/,
    '10.0.0.1/8': /host bits set/,
    'fe80::1%eth0': /zone ids/,
    'proxy.local': /not an IP address/,
    '10.0.0.0/33': /prefix longer than \/32/,
    '1': /not an IP address/,
    '*': /not an IP address/,
    true: /not an IP address/,
    '10.0.0.0/8/1': /not an address or CIDR/,
  };

  it('accepts the 6 plain addresses and CIDRs, normalised (an IPv4-mapped range becomes IPv4)', () => {
    for (const [item, want] of Object.entries(accepted)) {
      expect(parseTrustList(item).map((e) => e.cidr), item).toEqual(want);
    }
  });

  it('refuses the 17 others, each with its own reason, as SERVE_CONFIG_INVALID', () => {
    expect(Object.keys(accepted).length + Object.keys(refused).length).toBe(23);
    for (const [item, why] of Object.entries(refused)) {
      const r = refusal(() => parseTrustList(item));
      expect(r, item).toMatch(/^SERVE_CONFIG_INVALID: /);
      expect(r, item).toMatch(why);
    }
  });

  it('a list is refused as a whole when one entry is bad; empty = nobody trusted', () => {
    expect(refusal(() => parseTrustList('10.0.0.0/8,*'))).toMatch(/SERVE_CONFIG_INVALID/);
    expect(parseTrustList('')).toEqual([]);
    expect(parseTrustList(' , ')).toEqual([]);
  });

  it('proxy-addr (Fastify trustProxy) and net.BlockList agree on 16 peers incl. 4 mapped ones', () => {
    const entries = parseTrustList(Object.keys(accepted).join(','));
    const pa = proxyAddr.compile(entries.map((e) => e.cidr));
    const bl = trustMatcher(entries);
    const peers = ['10.1.2.3', '11.0.0.1', '127.0.0.1', '127.0.0.2', '192.168.1.9', '192.168.2.9', 'fd12:3456:789a::1',
      'fd12:3456:789b::1', '2001:db8::5', '2001:db9::5', '::ffff:10.1.2.3', '::ffff:11.0.0.1', '::ffff:127.0.0.1',
      '::ffff:192.168.1.9', '8.8.8.8', '::1'];
    const table = peers.map((p) => [p, bl(p), pa(p, 0)] as const);
    for (const [p, b, a] of table) expect(b, p).toBe(a);
    // and the table is not trivially all-false or all-true
    expect(table.filter(([, b]) => b).map(([p]) => p)).toEqual(['10.1.2.3', '127.0.0.1', '192.168.1.9', 'fd12:3456:789a::1',
      '2001:db8::5', '::ffff:10.1.2.3', '::ffff:127.0.0.1', '::ffff:192.168.1.9']);
  });

  it('the matcher is a net.BlockList fed from the parse (unmaps ::ffff:a.b.c.d first)', () => {
    const m = trustMatcher(parseTrustList('10.0.0.0/8'));
    expect(m('::ffff:10.9.9.9')).toBe(true);
    expect(m('10.9.9.9')).toBe(true);
    expect(m('11.0.0.0')).toBe(false);
    expect(m('not-an-ip')).toBe(false);
    expect(net.isIP('::ffff:10.9.9.9')).toBe(6);
  });
});

describe('parseServeEnv (§9)', () => {
  const KEY = 'k'.repeat(32);

  it('defaults: 127.0.0.1:8787, auth none, the stated limits', () => {
    const c = parseServeEnv({});
    expect(c).toMatchObject({
      host: '127.0.0.1', port: 8787, auth: 'none', trustProxy: [], corsOrigins: [], drainMs: 30_000,
      staleIfErrorS: 600, maxConnections: 1024, requestTimeoutMs: 30_000, headersTimeoutMs: 10_000, holdMaxS: 540,
    });
    expect(SERVE_DEFAULTS).toMatchObject({ perAddressMax: 64, bodyLimit: 1_048_576, keepAliveTimeoutMs: 72_000,
      connectionTimeoutMs: 60_000, maxRequestsPerSocket: 1000, connectionsCheckingIntervalMs: 1_000 });
    expect(c).not.toHaveProperty('staticKey');
  });

  it('derives the auth mode: console when the Console URL is set, else static when a key is set, else none', () => {
    expect(parseServeEnv({ STEWARD_CONSOLE_URL: 'https://c.example.com', STEWARD_CONSOLE_KEY: 'stw_x', STEWARD_CONSOLE_PROJECT: 'p1' }).auth).toBe('console');
    expect(parseServeEnv({ STEWARD_CONSOLE_URL: 'https://c.example.com', STEWARD_CONSOLE_KEY: 'stw_x', STEWARD_CONSOLE_PROJECT: 'p1' }).consoleProject).toBe('p1');
    expect(() => parseServeEnv({ STEWARD_CONSOLE_URL: 'https://c.example.com', STEWARD_CONSOLE_KEY: 'stw_x' })).toThrow(/STEWARD_CONSOLE_PROJECT: required/);
    expect(() => parseServeEnv({ STEWARD_CONSOLE_URL: 'https://c.example.com', STEWARD_CONSOLE_KEY: 'stw_x', STEWARD_CONSOLE_PROJECT: 'Bad Project' })).toThrow(/STEWARD_CONSOLE_PROJECT: must match/);
    expect(parseServeEnv({ STEWARD_SERVE_KEY: KEY }).auth).toBe('static');
    expect(parseServeEnv({ STEWARD_SERVE_KEY: KEY }).staticKey).toBe(KEY);
    expect(parseServeEnv({ STEWARD_SERVE_AUTH: 'none' }).auth).toBe('none');
  });

  it('none refuses a non-loopback bind (SERVE_OPEN_BIND); loopback names and addresses pass', () => {
    for (const host of ['0.0.0.0', '::', '192.168.1.10', 'example.com']) {
      expect(refusal(() => parseServeEnv({ STEWARD_SERVE_HOST: host })), host).toMatch(/^SERVE_OPEN_BIND: /);
    }
    for (const host of ['127.0.0.1', '127.1.2.3', '::1', 'localhost']) expect(parseServeEnv({ STEWARD_SERVE_HOST: host }).host).toBe(host);
    // with a key, a public bind is fine
    expect(parseServeEnv({ STEWARD_SERVE_HOST: '0.0.0.0', STEWARD_SERVE_KEY: KEY }).host).toBe('0.0.0.0');
  });

  it('refuses bad values with the variable name and never echoes a key', () => {
    const secret = 'short-secret-value';
    const r = refusal(() => parseServeEnv({ STEWARD_SERVE_KEY: secret }));
    expect(r).toMatch(/^SERVE_CONFIG_INVALID: STEWARD_SERVE_KEY/);
    expect(r).not.toContain(secret);
    const cases: Record<string, Record<string, string>> = {
      STEWARD_SERVE_AUTH: { STEWARD_SERVE_AUTH: 'basic' },
      'STEWARD_SERVE_AUTH=static': { STEWARD_SERVE_AUTH: 'static' },
      'STEWARD_SERVE_AUTH=console': { STEWARD_SERVE_AUTH: 'console' },
      STEWARD_SERVE_PORT: { STEWARD_SERVE_PORT: '70000' },
      'STEWARD_SERVE_PORT ': { STEWARD_SERVE_PORT: '80a' },
      STEWARD_SERVE_STALE_IF_ERROR_S: { STEWARD_SERVE_STALE_IF_ERROR_S: '3601' },
      STEWARD_SERVE_HOLD_MAX_S: { STEWARD_SERVE_HOLD_MAX_S: '59' },
      STEWARD_SERVE_MAX_CONNECTIONS: { STEWARD_SERVE_MAX_CONNECTIONS: '0' },
      STEWARD_SERVE_DRAIN_MS: { STEWARD_SERVE_DRAIN_MS: '-1' },
      STEWARD_SERVE_CORS_ORIGINS: { STEWARD_SERVE_CORS_ORIGINS: '*' },
      'STEWARD_SERVE_CORS_ORIGINS ': { STEWARD_SERVE_CORS_ORIGINS: 'https://a.example.com/path' },
      STEWARD_SERVE_TRUST_PROXY: { STEWARD_SERVE_TRUST_PROXY: 'true' },
      STEWARD_CONSOLE_URL: { STEWARD_CONSOLE_URL: 'ftp://x', STEWARD_CONSOLE_KEY: 'stw_x' },
    };
    for (const [name, env] of Object.entries(cases)) {
      expect(refusal(() => parseServeEnv(env)), name).toMatch(new RegExp(`^SERVE_CONFIG_INVALID: ${name.trim().split('=')[0]}`));
    }
  });

  it('retention (review round 2): runs 30 d, events 24 h, idempotency keys 24 h by default; positive bounded whole numbers only, refusals name the variable', () => {
    expect(parseServeEnv({})).toMatchObject({ retentionRunsDays: 30, retentionEventsHours: 24, retentionIdempotencyHours: 24 });
    expect(parseServeEnv({ STEWARD_SERVE_RETENTION_RUNS_DAYS: '1', STEWARD_SERVE_RETENTION_EVENTS_HOURS: '8760', STEWARD_SERVE_RETENTION_IDEMPOTENCY_HOURS: ' 1 ' }))
      .toMatchObject({ retentionRunsDays: 1, retentionEventsHours: 8760, retentionIdempotencyHours: 1 });
    expect(parseServeEnv({ STEWARD_SERVE_RETENTION_RUNS_DAYS: '3650' }).retentionRunsDays).toBe(3650);
    const bad: Record<string, string[]> = {
      STEWARD_SERVE_RETENTION_RUNS_DAYS: ['0', '-1', '1.5', '30d', 'x', '3651', '1e3'],
      STEWARD_SERVE_RETENTION_EVENTS_HOURS: ['0', '8761', '24h', ' '.repeat(0) + '+1'],
      STEWARD_SERVE_RETENTION_IDEMPOTENCY_HOURS: ['0', '8761', 'off'],
    };
    for (const [name, values] of Object.entries(bad)) {
      for (const v of values) expect(refusal(() => parseServeEnv({ [name]: v })), `${name}=${v}`).toMatch(new RegExp(`^SERVE_CONFIG_INVALID: ${name}: must be a whole number from 1 to \\d+$`));
    }
  });

  it('session idle TTL (review round 2): off unless set; 1-3,650 days; anything else refused naming the variable', () => {
    expect(parseServeEnv({}).sessionTtlDays).toBeUndefined();
    expect(parseServeEnv({ STEWARD_SERVE_SESSION_TTL_DAYS: '' }).sessionTtlDays).toBeUndefined();
    expect(parseServeEnv({ STEWARD_SERVE_SESSION_TTL_DAYS: '7' }).sessionTtlDays).toBe(7);
    expect(parseServeEnv({ STEWARD_SERVE_SESSION_TTL_DAYS: '3650' }).sessionTtlDays).toBe(3650);
    for (const v of ['0', '-1', '7d', 'off', '3651', '1.5']) {
      expect(refusal(() => parseServeEnv({ STEWARD_SERVE_SESSION_TTL_DAYS: v })), v).toMatch(/^SERVE_CONFIG_INVALID: STEWARD_SERVE_SESSION_TTL_DAYS: must be a whole number from 1 to 3650 \(unset keeps sessions\)$/);
    }
  });

  it('the stale-if-error bounds 0 and 3,600 are accepted', () => {
    expect(parseServeEnv({ STEWARD_SERVE_STALE_IF_ERROR_S: '0' }).staleIfErrorS).toBe(0);
    expect(parseServeEnv({ STEWARD_SERVE_STALE_IF_ERROR_S: '3600' }).staleIfErrorS).toBe(3600);
  });

  it('a request timeout under the 10 s headers timeout refuses startup (Node accepts the inversion silently, p7b)', () => {
    expect(refusal(() => parseServeEnv({ STEWARD_SERVE_REQUEST_TIMEOUT_MS: '9999' }))).toMatch(/^SERVE_CONFIG_INVALID: STEWARD_SERVE_REQUEST_TIMEOUT_MS.*headers timeout/);
    expect(parseServeEnv({ STEWARD_SERVE_REQUEST_TIMEOUT_MS: '10000' }).requestTimeoutMs).toBe(10_000);
  });

  it('CORS origins: an explicit allow-list of origins, normalised', () => {
    expect(parseServeEnv({ STEWARD_SERVE_CORS_ORIGINS: 'https://a.example.com, http://localhost:5173' }).corsOrigins)
      .toEqual(['https://a.example.com', 'http://localhost:5173']);
  });

  it('the trust list parses through the same parser', () => {
    expect(parseServeEnv({ STEWARD_SERVE_TRUST_PROXY: '10.0.0.0/8,::1' }).trustProxy.map((e) => e.cidr)).toEqual(['10.0.0.0/8', '::1/128']);
  });
});
