// p3: SSRF guard (first run also listed ['::ffff:0:0', 96]: net.BlockList then matched EVERY IPv4 address, 8.8.8.8 included —
// out/p3-ssrf.first-run-with-mapped-range.v24.20.txt. Unmap ::ffff:a.b.c.d to IPv4 first and never list the mapped range.)
// p3: SSRF guard building blocks with Node's own fetch (undici) and node:dns/node:net only.
import dns from 'node:dns/promises'; import net from 'node:net'; import http from 'node:http';
console.log('node', process.version);
const v4 = (a) => { const p = a.split('.').map(Number); return (p[0] << 24 >>> 0) + (p[1] << 16) + (p[2] << 8) + p[3]; };
const in4 = (a, cidr) => { const [b, m] = cidr.split('/'); const mask = m === '0' ? 0 : (~0 << (32 - Number(m))) >>> 0; return ((v4(a) & mask) >>> 0) === ((v4(b) & mask) >>> 0); };
const BLOCK4 = ['0.0.0.0/8','10.0.0.0/8','100.64.0.0/10','127.0.0.0/8','169.254.0.0/16','172.16.0.0/12','192.0.0.0/24','192.168.0.0/16','198.18.0.0/15','224.0.0.0/4','240.0.0.0/4'];
const bl = new net.BlockList();
for (const c of BLOCK4) { const [b, m] = c.split('/'); bl.addSubnet(b, Number(m), 'ipv4'); }
for (const [b, m] of [['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8], ['64:ff9b::', 96], ['2001:db8::', 32], ['2002::', 16], ['fec0::', 10]]) bl.addSubnet(b, m, 'ipv6');
function blocked(addr) {
  let a = addr.replace(/^\[|\]$/g, ''); const fam = net.isIP(a); if (!fam) return 'not an IP';
  if (fam === 6) { const m = a.toLowerCase().match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/) ; if (m) a = m[1]; }
  if (net.isIP(a) === 6 && /^::ffff:[0-9a-f]+:[0-9a-f]+$/i.test(a)) { const [hi, lo] = a.slice(7).split(':').map((x) => parseInt(x, 16)); a = `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`; }
  return bl.check(a, net.isIP(a) === 4 ? 'ipv4' : 'ipv6') ? 'BLOCKED' : 'allowed';
}
console.log('1 blocklist (incl. IPv4-mapped IPv6 and metadata):');
for (const a of ['127.0.0.1','10.1.2.3','172.31.255.255','192.168.1.1','169.254.169.254','100.100.100.200','0.0.0.0','::1','::','fe80::1','fd00::1','::ffff:127.0.0.1','::ffff:7f00:1','::ffff:169.254.169.254','64:ff9b::a9fe:a9fe','2002:7f00:1::','8.8.8.8','1.1.1.1','2606:4700:4700::1111'])
  console.log('  ', a.padEnd(24), blocked(a));
// WHATWG URL normalises odd IPv4 forms before we see the host: decimal, octal, hex, short
console.log('2 URL host normalisation:');
for (const u of ['https://2130706433/','https://0x7f.1/','https://0177.0.0.1/','https://127.1/','https://[::ffff:127.0.0.1]/','https://169.254.169.254./','https://localhost/'])
  { try { const h = new URL(u).hostname; console.log('  ', u.padEnd(32), '->', h.padEnd(22), net.isIP(h.replace(/^\[|\]$/g, '')) ? blocked(h) : '(name: resolve first)'); } catch (e) { console.log('  ', u, 'URL error', e.message); } }
// resolve all addresses; any blocked → refuse
const all = await dns.lookup('localhost', { all: true, verbatim: true }); console.log('3 dns.lookup localhost all:', JSON.stringify(all), '→', all.map((x) => blocked(x.address)));
// redirects: fetch follows by default; redirect:'manual' returns the 3xx without following
const target = http.createServer((q, s) => { s.end('INTERNAL'); }); await new Promise((r) => target.listen(0, '127.0.0.1', r));
const redir = http.createServer((q, s) => { s.writeHead(302, { location: `http://127.0.0.1:${target.address().port}/` }); s.end(); }); await new Promise((r) => redir.listen(0, '127.0.0.1', r));
const ru = `http://127.0.0.1:${redir.address().port}/`;
let r = await fetch(ru, { method: 'POST', body: '{}' }); console.log('4 fetch default redirect:', r.status, JSON.stringify(await r.text()), '(follows to the internal target)');
r = await fetch(ru, { method: 'POST', body: '{}', redirect: 'manual' }); console.log('5 fetch redirect:"manual":', r.status, 'location', r.headers.get('location'), '(not followed)');
try { r = await fetch(ru, { method: 'POST', body: '{}', redirect: 'error' }); console.log('6 redirect:"error":', r.status); } catch (e) { console.log('6 fetch redirect:"error" throws:', e.cause?.message ?? e.message); }
// DNS rebinding: pin the checked IP. Node fetch has no `lookup` option; undici's Agent({connect:{lookup}}) is internal (no import without the undici package).
// Pinning without a dependency: connect node:https/http with a custom `lookup` that returns the pre-checked address; TLS still verifies the hostname via servername.
const pinned = (host, addr) => (h, o, cb) => { if (o && o.all) cb(null, [{ address: addr, family: net.isIP(addr) }]); else cb(null, addr, net.isIP(addr)); };
let lookups = 0; const countingLookup = (h, o, cb) => { lookups++; return pinned(h, '127.0.0.1')(h, o, cb); };
const body = await new Promise((res, rej) => { const q = http.request({ host: 'rebind.example.invalid', port: target.address().port, path: '/', method: 'POST', lookup: countingLookup, timeout: 5000 }, (s) => { let d = ''; s.on('data', (c) => (d += c)); s.on('end', () => res(`${s.statusCode} ${d}`)); }); q.on('error', rej); q.end('{}'); });
console.log('7 http.request with pinned lookup to a name that does not resolve:', body, '| lookup calls:', lookups, '(the connection uses only the address we checked)');
// does global fetch accept a `dispatcher`-less lookup? prove it ignores unknown options
try { r = await fetch(`http://rebind.example.invalid:${target.address().port}/`, { lookup: countingLookup }); console.log('8 fetch with {lookup}:', r.status); } catch (e) { console.log('8 fetch ignores a `lookup` option; fails with:', e.cause?.code ?? e.message); }
// timeout via AbortSignal.timeout on a hanging server
const hang = http.createServer(() => {}); await new Promise((r) => hang.listen(0, '127.0.0.1', r));
const t0 = Date.now(); try { await fetch(`http://127.0.0.1:${hang.address().port}/`, { signal: AbortSignal.timeout(500) }); } catch (e) { console.log('9 AbortSignal.timeout(500) on a hanging receiver:', e.name, Date.now() - t0, 'ms'); }
hang.closeAllConnections(); hang.close(); target.close(); redir.close();
