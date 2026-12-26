/** The outbound address guard, shared by the Console's webhook sender and the SDK's MCP client (`steward serve` plan
 *  §12a; moved here from `console/server/src/webhooks/ssrf.ts`, published as the subpath `./net/address-guard`, which
 *  the Console re-imports: one source, E13). Origin: Console phase-5 plan D9, R9, R10, R11, p3, p10.
 *  One mechanism, `net.BlockList`.
 *  IPv4: private, loopback, link-local (incl. the metadata address), CGNAT, benchmark, documentation, multicast and
 *  reserved ranges are refused; `BlockList` applies the IPv4 rules to every `::ffff:` spelling too. IPv6: only global
 *  unicast `2000::/3` is allowed, minus the translation and documentation ranges, so `::/96`, `::ffff:0:0:0/96`,
 *  `100::/64`, ULA, link-local and multicast are refused by construction (never a block list for IPv6).
 *
 *  `checkWebhookUrl` parses inside its own `try` and answers a reason class only: a URL parse error carries the whole
 *  URL (token included) in an enumerable `input`, so it is never rethrown or logged (R10). */

import { lookup as dnsLookup } from 'node:dns/promises';
import net from 'node:net';

export type RefusalReason = 'unparsable' | 'not_https' | 'blocked_address' | 'dns';

const V4 = new net.BlockList();
for (const c of ['0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16', '172.16.0.0/12', '192.0.0.0/24', '192.0.2.0/24',
  '192.88.99.0/24', '192.168.0.0/16', '198.18.0.0/15', '198.51.100.0/24', '203.0.113.0/24', '224.0.0.0/4', '240.0.0.0/4']) {
  const [b, m] = c.split('/');
  V4.addSubnet(b!, Number(m), 'ipv4');
}
const GLOBAL6 = new net.BlockList();
GLOBAL6.addSubnet('2000::', 3, 'ipv6');
const BAD6 = new net.BlockList();
for (const [b, m] of [['64:ff9b::', 96], ['64:ff9b:1::', 48], ['2001::', 32], ['2001:db8::', 32], ['2002::', 16]] as const) BAD6.addSubnet(b, m, 'ipv6');

/** `::ffff:a.b.c.d` in any spelling → `a.b.c.d` (only the exact `::ffff:0:0/96` mapping); null otherwise */
export function unmapIpv4(addr: string): string | null {
  let h: string;
  try { h = new URL(`http://[${addr}]/`).hostname; } catch { return null; }
  const m = /^\[::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})\]$/.exec(h);
  if (!m) return null;
  const hi = parseInt(m[1]!, 16); const lo = parseInt(m[2]!, 16);
  return `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
}

/** true when a webhook may connect to this IP literal */
export function addressAllowed(addr: string): boolean {
  const fam = net.isIP(addr);
  if (fam === 4) return !V4.check(addr, 'ipv4');
  if (fam !== 6) return false;
  const mapped = unmapIpv4(addr);
  if (mapped !== null) return !V4.check(mapped, 'ipv4');
  if (V4.check(addr, 'ipv6')) return false; // a mapped IPv4 address under an IPv4 rule
  return GLOBAL6.check(addr, 'ipv6') && !BAD6.check(addr, 'ipv6');
}

export type UrlCheck = { ok: true; url: URL; host: string } | { ok: false; reason: RefusalReason };

export function checkWebhookUrl(raw: unknown): UrlCheck {
  if (typeof raw !== 'string') return { ok: false, reason: 'unparsable' };
  let u: URL;
  try { u = new URL(raw); } catch { return { ok: false, reason: 'unparsable' }; }
  if (u.protocol !== 'https:') return { ok: false, reason: 'not_https' };
  if (u.username || u.password) return { ok: false, reason: 'unparsable' };
  return { ok: true, url: u, host: u.hostname.replace(/^\[|\]$/g, '') };
}

export interface ResolvedAddress { address: string; family: 4 | 6 }
export type Resolver = (host: string) => Promise<ResolvedAddress[]>;

export const systemResolver: Resolver = async (host) =>
  (await dnsLookup(host, { all: true, verbatim: true })).map((a) => ({ address: a.address, family: a.family === 6 ? 6 : 4 }));

export class GuardError extends Error {
  readonly reason: 'blocked_address' | 'dns';
  constructor(reason: 'blocked_address' | 'dns') { super(reason); this.name = 'GuardError'; this.reason = reason; }
}

/** Resolves ONCE and refuses if ANY answer is blocked; returns the address to pin the connection to. An IP literal
 *  host is checked as is. `allow` is a test seam (local receivers on loopback). */
export async function resolveChecked(host: string, resolver: Resolver, allow: (addr: string) => boolean = addressAllowed): Promise<ResolvedAddress> {
  const fam = net.isIP(host);
  let answers: ResolvedAddress[];
  if (fam !== 0) answers = [{ address: host, family: fam === 6 ? 6 : 4 }];
  else {
    try { answers = await resolver(host); } catch { throw new GuardError('dns'); }
  }
  if (answers.length === 0) throw new GuardError('dns');
  if (answers.some((a) => !allow(a.address))) throw new GuardError('blocked_address');
  return answers[0]!;
}
