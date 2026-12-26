// p9 (r4, N3): STEWARD_SERVE_TRUST_PROXY as a list of addresses/CIDRs. The same list (1) goes to Fastify's
// `trustProxy` (X-Forwarded-For honoured only from those peers) and (2) exempts only those peers from the
// per-address open-connection cap (64 here scaled to 4). A close by the cap logs one warning per peer per minute.
import Fastify from 'fastify';
import net from 'node:net';
import proxyAddr from './node_modules/@fastify/proxy-addr/index.js';
const out = { node: process.version };
const PER_ADDR = 4;
const run = async (trustList) => {
  const trusted = proxyAddr.compile(trustList.length ? trustList : []);
  const app = Fastify({ trustProxy: trustList.length ? trustList : false });
  const open = new Map(); const warnings = []; const lastWarn = new Map();
  app.server.on('connection', (s) => {
    const a = s.remoteAddress;
    if (trusted(a, 0)) return; // a listed proxy: exempt from the per-address cap
    const n = (open.get(a) ?? 0) + 1;
    if (n > PER_ADDR) {
      if (Date.now() - (lastWarn.get(a) ?? 0) > 60_000) { lastWarn.set(a, Date.now()); warnings.push(`serve: closed a connection from ${a}: over ${PER_ADDR} open connections per address; behind a reverse proxy, list it in STEWARD_SERVE_TRUST_PROXY`); }
      s.destroy(); return;
    }
    open.set(a, n); s.on('close', () => open.set(a, (open.get(a) ?? 1) - 1));
  });
  app.get('/ip', async (req) => ({ ip: req.ip }));
  await app.listen({ host: '127.0.0.1', port: 0 });
  const port = app.server.address().port;
  const socks = await Promise.all(Array.from({ length: PER_ADDR + 3 }, () => new Promise((res) => { const s = net.connect(port, '127.0.0.1', () => res(s)); s.on('error', () => {}); })));
  await new Promise((r) => setTimeout(r, 300));
  const closed = socks.filter((s) => s.destroyed || s.readyState !== 'open').length;
  socks.forEach((s) => s.destroy()); await new Promise((r) => setTimeout(r, 200));
  const ip = await (await fetch(`http://127.0.0.1:${port}/ip`, { headers: { 'x-forwarded-for': '203.0.113.9' } })).json();
  await app.close();
  return { trustList, opened: PER_ADDR + 3, closedByCap: closed, warnings, requestIpWithXff: ip.ip };
};
out.listedProxy = await run(['127.0.0.1/32', '10.0.0.0/8']);
out.unlistedPeer = await run(['10.0.0.0/8']);
out.noList = await run([]);
console.log(JSON.stringify(out, null, 1));
