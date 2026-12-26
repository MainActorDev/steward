// r7: the plan (§9, r4) puts the trusted list into a `net.BlockList` for the per-address count (p9 used proxy-addr).
// Does BlockList match an IPv4 rule against the IPv4-mapped IPv6 peer a dual-stack listener reports, and how does a
// socket's own remoteAddress/remoteFamily look? Also host bits set, and a mapped-form rule.
import net from 'node:net';
const out = { node: process.version };
const bl = new net.BlockList();
bl.addSubnet('10.0.0.0', 8, 'ipv4'); bl.addAddress('127.0.0.1', 'ipv4'); bl.addSubnet('fd00::', 8, 'ipv6');
const q = [['10.0.0.1', 'ipv4'], ['::ffff:10.0.0.1', 'ipv6'], ['::ffff:a00:1', 'ipv6'], ['127.0.0.1', 'ipv4'], ['::ffff:127.0.0.1', 'ipv6'], ['fd00::1', 'ipv6'], ['203.0.113.9', 'ipv4'], ['::ffff:203.0.113.9', 'ipv6']];
out.v4Rules = Object.fromEntries(q.map(([a, t]) => [`${a} (${t})`, bl.check(a, t)]));
const hb = new net.BlockList(); try { hb.addSubnet('10.0.0.1', 8, 'ipv4'); out.hostBitsSet = { '10.200.0.1': hb.check('10.200.0.1', 'ipv4') }; } catch (e) { out.hostBitsSet = { throws: e.message }; }
const s = net.createServer((c) => { out.dualStackSocket = { remoteAddress: c.remoteAddress, remoteFamily: c.remoteFamily, check: bl.check(c.remoteAddress, c.remoteFamily === 'IPv6' ? 'ipv6' : 'ipv4') }; c.destroy(); });
await new Promise((r) => s.listen(0, '::', r));
await new Promise((r) => { const c = net.connect(s.address().port, '127.0.0.1'); c.on('close', r); c.on('error', r); });
s.close();
console.log(JSON.stringify(out, null, 1));
