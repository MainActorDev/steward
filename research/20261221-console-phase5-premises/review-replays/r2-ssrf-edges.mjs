// r2 (reviewer): SSRF guard edges the plan's p3 did not try.
// (A) p3's exact block list + unmap function against more IPv6 spellings; (B) does net.BlockList map ::ffff:a.b.c.d to
// IPv4 rules by itself?; (C) NODE_USE_ENV_PROXY + HTTPS_PROXY: does node:https with a pinned `lookup` still go through
// the env proxy (the proxy then resolves the name itself, so the pin and the address check are bypassed)?;
// (D) does a URL parse error carry the raw input (a webhook URL with a token) as an enumerable property a logger prints?
// usage: node r2-ssrf-edges.mjs   (run twice: plain, and with NODE_USE_ENV_PROXY=1 HTTPS_PROXY=http://127.0.0.1:<port>
//        where <port> is printed by the plain run's proxy... simpler: the script re-spawns itself with the env set)
import net from 'node:net'; import http from 'node:http'; import https from 'node:https'; import { spawnSync } from 'node:child_process';
if (process.argv[2] === 'child') {
  // child: env proxy set by the parent. Pinned lookup to 127.0.0.1 (a "checked" address); host is a name.
  let lookups = 0; const pin = (h, o, cb) => { lookups++; return o && o.all ? cb(null, [{ address: '127.0.0.1', family: 4 }]) : cb(null, '127.0.0.1', 4); };
  const r = await new Promise((res) => { const q = https.request({ host: 'webhook.example.com', port: 443, path: '/hooks/SECRET-TOKEN', method: 'POST', lookup: pin, timeout: 2000 }, (s) => { s.resume(); res(`HTTP ${s.statusCode}`); }); q.on('error', (e) => res(`error ${e.code ?? e.message}`)); q.on('timeout', () => { q.destroy(); res('timeout'); }); q.end('{}'); });
  console.log(`  child (NODE_USE_ENV_PROXY=${process.env.NODE_USE_ENV_PROXY ?? 'unset'}): result ${r}; pinned lookup calls ${lookups}`);
  const r2 = await new Promise((res) => { const q = https.request({ host: 'webhook.example.com', port: 443, path: '/x', method: 'POST', lookup: pin, timeout: 2000, agent: new https.Agent() }, (s) => { s.resume(); res(`HTTP ${s.statusCode}`); }); q.on('error', (e) => res(`error ${e.code ?? e.message}`)); q.on('timeout', () => { q.destroy(); res('timeout'); }); q.end('{}'); });
  console.log(`  child, same request with an explicit new https.Agent(): result ${r2}`);
  process.exit(0);
}
console.log('node', process.version);
const BLOCK4 = ['0.0.0.0/8','10.0.0.0/8','100.64.0.0/10','127.0.0.0/8','169.254.0.0/16','172.16.0.0/12','192.0.0.0/24','192.168.0.0/16','198.18.0.0/15','224.0.0.0/4','240.0.0.0/4'];
const bl = new net.BlockList();
for (const c of BLOCK4) { const [b, m] = c.split('/'); bl.addSubnet(b, Number(m), 'ipv4'); }
for (const [b, m] of [['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8], ['64:ff9b::', 96], ['2001:db8::', 32], ['2002::', 16], ['fec0::', 10]]) bl.addSubnet(b, m, 'ipv6');
function blocked(addr) { // p3's function, verbatim
  let a = addr.replace(/^\[|\]$/g, ''); const fam = net.isIP(a); if (!fam) return 'not an IP';
  if (fam === 6) { const m = a.toLowerCase().match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/) ; if (m) a = m[1]; }
  if (net.isIP(a) === 6 && /^::ffff:[0-9a-f]+:[0-9a-f]+$/i.test(a)) { const [hi, lo] = a.slice(7).split(':').map((x) => parseInt(x, 16)); a = `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`; }
  return bl.check(a, net.isIP(a) === 4 ? 'ipv4' : 'ipv6') ? 'BLOCKED' : 'allowed';
}
console.log('A p3 block list on more spellings (what a resolver or a literal can produce):');
for (const [a, what] of [
  ['0:0:0:0:0:ffff:7f00:1', 'mapped, expanded'], ['::FFFF:127.0.0.1', 'mapped, upper case'], ['0000::ffff:a9fe:a9fe', 'mapped metadata, zero-padded'],
  ['::127.0.0.1', 'IPv4-compatible (deprecated ::/96)'], ['::7f00:1', 'IPv4-compatible, hex'], ['::ffff:0:7f00:1', 'IPv4-translated (SIIT ::ffff:0:0:0/96)'],
  ['64:ff9b:1::a9fe:a9fe', 'local-use NAT64 64:ff9b:1::/48 (RFC 8215) → 169.254.169.254'], ['2001:0:4136:e378:8000:63bf:80ff:fffe', 'Teredo 2001::/32 (embeds 127.0.0.1 obfuscated)'],
  ['100::1', 'discard-only 100::/64'], ['192.0.0.170', 'NAT64 discovery (in 192.0.0.0/24)'], ['255.255.255.255', 'broadcast']]) console.log('  ', a.padEnd(40), blocked(a).padEnd(8), what);
console.log('B net.BlockList with ONLY the IPv4 rule 127.0.0.0/8, checked with IPv6 spellings (no unmapping):');
const b2 = new net.BlockList(); b2.addSubnet('127.0.0.0', 8, 'ipv4');
for (const a of ['::ffff:127.0.0.1', '::ffff:7f00:1', '0:0:0:0:0:ffff:7f00:1', '::127.0.0.1']) console.log('  ', a.padEnd(28), b2.check(a, 'ipv6') ? 'BLOCKED' : 'allowed');
console.log('C env proxy vs pinned lookup (proxy = a local server that records CONNECT lines):');
const seen = []; const proxy = http.createServer(); proxy.on('connect', (req, sock) => { sock.on('error', () => {}); seen.push(`CONNECT ${req.url}`); sock.end('HTTP/1.1 502 Bad Gateway\r\n\r\n'); }); proxy.on('clientError', (e, sock) => sock.destroy()); proxy.on('request', (q, s) => { seen.push(`${q.method} ${q.url}`); s.end(); });
await new Promise((r) => proxy.listen(0, '127.0.0.1', r)); const purl = `http://127.0.0.1:${proxy.address().port}`;
for (const env of [{}, { NODE_USE_ENV_PROXY: '1', HTTPS_PROXY: purl, HTTP_PROXY: purl }]) {
  const out = await new Promise((res) => { const c = spawnSync(process.execPath, [new URL(import.meta.url).pathname, 'child'], { env: { PATH: process.env.PATH, ...env }, encoding: 'utf8', timeout: 20000 }); res(c.stdout + c.stderr); });
  process.stdout.write(out.split('\n').filter(Boolean).map((l) => l + '\n').join(''));
}
await new Promise((r) => setTimeout(r, 200));
console.log('   proxy saw:', JSON.stringify(seen));
proxy.close();
console.log('D URL parse error on a webhook URL carrying a token:');
try { new URL('https://hooks.example.com /services/T000/B000/SECRETTOKEN'); } catch (e) { console.log('   code', e.code, '| enumerable keys', JSON.stringify(Object.keys(e)), '| e.input =', JSON.stringify(e.input), '| JSON.stringify(e) =', JSON.stringify(e)); }
