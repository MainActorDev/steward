// r6: how @fastify/proxy-addr (what Fastify's `trustProxy` list uses, and p9's exemption check) parses and matches
// list entries that a STEWARD_SERVE_TRUST_PROXY parser must decide on: IPv6, IPv4-mapped IPv6 peers, CIDR edges,
// netmask form, named presets, "whole internet" spellings other than `/0`.
import proxyAddr from './node_modules/@fastify/proxy-addr/index.js';
import net from 'node:net';
const out = { node: process.version };
const lists = {
  'v4 /8': ['10.0.0.0/8'], 'v4 host bits set 10.0.0.1/8': ['10.0.0.1/8'], 'v4 netmask 255.0.0.0': ['10.0.0.0/255.0.0.0'],
  'v6 fd00::/8': ['fd00::/8'], 'mapped ::ffff:10.0.0.0/104': ['::ffff:10.0.0.0/104'],
  'preset uniquelocal': ['uniquelocal'], 'preset loopback': ['loopback'],
  '0.0.0.0/0': ['0.0.0.0/0'], '::/0': ['::/0'], '0.0.0.0/1 + 128.0.0.0/1': ['0.0.0.0/1', '128.0.0.0/1'], '::ffff:0:0/96': ['::ffff:0:0/96'],
  'hostname proxy.local': ['proxy.local'], 'v4 /33': ['10.0.0.0/33'], 'empty string': [''], 'zone fe80::1%eth0': ['fe80::1%eth0'],
};
const peers = ['10.0.0.1', '::ffff:10.0.0.1', '203.0.113.9', '::ffff:203.0.113.9', 'fd00::1', '::1', '127.0.0.1', '::ffff:127.0.0.1'];
for (const [label, list] of Object.entries(lists)) {
  try { const t = proxyAddr.compile(list); out[label] = Object.fromEntries(peers.map((p) => [p, t(p, 0)])); }
  catch (e) { out[label] = { throws: e.message }; }
}
// what a dual-stack listener reports for an IPv4 client
const s = net.createServer((c) => { out.dualStackPeerOfV4Client = c.remoteAddress; c.destroy(); });
await new Promise((r) => s.listen(0, '::', r));
await new Promise((r) => { const c = net.connect(s.address().port, '127.0.0.1'); c.on('close', r); c.on('error', r); });
s.close();
console.log(JSON.stringify(out, null, 1));
