// p10 (r5, N7): one trust-list parser for STEWARD_SERVE_TRUST_PROXY feeding BOTH matchers (Fastify's proxy-addr for
// trustProxy, net.BlockList for the per-address connection count). Refuses: presets, hostnames, zone ids, host bits set,
// IPv4 prefixes shorter than /8, IPv6 shorter than /32, and IPv6 ranges that embed IPv4 (::ffff:0:0/96, 64:ff9b::/96,
// ::/96) unless their IPv4 part passes the IPv4 rule (they are converted to IPv4 first). Then checks agreement.
import net from 'node:net';
import proxyAddr from './node_modules/@fastify/proxy-addr/index.js';
const MIN4 = 8, MIN6 = 32;
const v6bits = (a) => { // expand an IPv6 address to a 128-bit BigInt
  const [head, tail] = a.includes('::') ? a.split('::') : [a, null];
  const parse = (s) => (s ? s.split(':') : []).flatMap((g) => g.includes('.') ? (() => { const b = g.split('.').map(Number); return [((b[0] << 8) | b[1]).toString(16), ((b[2] << 8) | b[3]).toString(16)]; })() : [g]);
  const h = parse(head), t = tail === null ? [] : parse(tail);
  const groups = tail === null ? h : [...h, ...Array(8 - h.length - t.length).fill('0'), ...t];
  return groups.reduce((acc, g) => (acc << 16n) | BigInt(parseInt(g, 16)), 0n);
};
const v4bits = (a) => a.split('.').reduce((acc, o) => (acc << 8n) | BigInt(Number(o)), 0n);
const EMBED = [['::ffff:0:0', 96], ['64:ff9b::', 96], ['::', 96]].map(([p, l]) => [v6bits(p), l]);
export function parseTrustList(raw) {
  const out = [];
  for (const item of raw.split(',').map((x) => x.trim()).filter(Boolean)) {
    if (item.includes('%')) throw new Error(`${item}: zone ids are not accepted`);
    const [addr, lenText, extra] = item.split('/');
    if (extra !== undefined) throw new Error(`${item}: not an address or CIDR`);
    const fam = net.isIP(addr);
    if (fam === 0) throw new Error(`${item}: not an IP address (presets and host names are not accepted)`);
    const max = fam === 4 ? 32 : 128;
    if (lenText !== undefined && !/^\d{1,3}$/.test(lenText)) throw new Error(`${item}: bad prefix length`);
    let len = lenText === undefined ? max : Number(lenText);
    if (len > max) throw new Error(`${item}: prefix longer than /${max}`);
    let bits = fam === 4 ? v4bits(addr) : v6bits(addr);
    const hostMask = (1n << BigInt(max - len)) - 1n;
    if ((bits & hostMask) !== 0n) throw new Error(`${item}: host bits set (did you mean the network address?)`);
    if (fam === 6) {
      const emb = EMBED.find(([p, l]) => len >= l && (bits >> 32n) === (p >> 32n));
      if (emb) { // IPv6 range embedding IPv4: judge it as IPv4
        const v4 = bits & 0xffffffffn; const l4 = len - 96;
        if (l4 < MIN4) throw new Error(`${item}: covers more than an IPv4 /${MIN4} (embedded IPv4)`);
        if (emb[0] === EMBED[0][0]) { out.push({ family: 4, network: [24n, 16n, 8n, 0n].map((s) => String((v4 >> s) & 255n)).join('.'), prefix: l4, source: item }); continue; }
      } else if (len < MIN6) throw new Error(`${item}: IPv6 prefix shorter than /${MIN6}`);
      out.push({ family: 6, network: addr, prefix: len, source: item });
    } else {
      if (len < MIN4) throw new Error(`${item}: IPv4 prefix shorter than /${MIN4}`);
      out.push({ family: 4, network: addr, prefix: len, source: item });
    }
  }
  return out;
}
const cases = ['10.0.0.0/8', '127.0.0.1', '192.168.1.0/24', 'fd12:3456:789a::/48', '::ffff:10.0.0.0/104', '2001:db8::/32',
  '0.0.0.0/1', '128.0.0.0/1', '0.0.0.0/0', '::/0', '::ffff:0:0/96', '64:ff9b::/96', 'fd00::/8', 'uniquelocal', 'loopback',
  '10.0.0.1/8', 'fe80::1%eth0', 'proxy.local', '10.0.0.0/33', '1', '*', 'true', '10.0.0.0/8/1'];
const result = { node: process.version, accepted: {}, refused: {} };
for (const c of cases) { try { result.accepted[c] = parseTrustList(c).map(({ family, network, prefix }) => `${network}/${prefix} (v${family})`); } catch (e) { result.refused[c] = e.message.slice(c.length + 2); } }
// agreement: every accepted entry, both matchers, a peer table incl. mapped peers
const accepted = Object.keys(result.accepted);
const entries = parseTrustList(accepted.join(','));
const bl = new net.BlockList(); for (const e of entries) bl.addSubnet(e.network, e.prefix, e.family === 4 ? 'ipv4' : 'ipv6');
const pa = proxyAddr.compile(entries.map((e) => `${e.network}/${e.prefix}`));
const peers = ['10.1.2.3', '11.0.0.1', '127.0.0.1', '127.0.0.2', '192.168.1.9', '192.168.2.9', 'fd12:3456:789a::1', 'fd12:3456:789b::1', '2001:db8::5', '2001:db9::5',
  '::ffff:10.1.2.3', '::ffff:11.0.0.1', '::ffff:127.0.0.1', '::ffff:192.168.1.9', '8.8.8.8', '::1'];
const unmap = (a) => (/^::ffff:\d+\.\d+\.\d+\.\d+$/i.test(a) ? a.slice(7) : a); // serve unmaps a mapped peer before BlockList, as proxy-addr does
result.agreement = peers.map((peer) => { const u = unmap(peer); const b = bl.check(u, net.isIP(u) === 4 ? 'ipv4' : 'ipv6'); const p = pa(peer, 0); return { peer, blockList: b, proxyAddr: p, agree: b === p }; });
result.allAgree = result.agreement.every((r) => r.agree);
console.log(JSON.stringify(result, null, 1));
