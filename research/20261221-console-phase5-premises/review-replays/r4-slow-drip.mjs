// r4 (reviewer): D9 says "5 s total timeout" on a node:http(s).request sender. The request's `timeout` option is an
// IDLE-socket timeout: a receiver that drips one byte every 300 ms never trips it. Compare with an AbortSignal deadline.
// Scaled: "total" deadline 1,000 ms; the drip receiver would run for 4 s.  usage: node r4-slow-drip.mjs
import http from 'node:http';
const drip = http.createServer((q, s) => { q.resume(); s.writeHead(200); let n = 0; const t = setInterval(() => { s.write('.'); if (++n >= 13) { clearInterval(t); s.end(); } }, 300); s.on('close', () => clearInterval(t)); });
await new Promise((r) => drip.listen(0, '127.0.0.1', r)); const port = drip.address().port;
const go = (opts) => new Promise((res) => { const t0 = Date.now(); const q = http.request({ host: '127.0.0.1', port, method: 'POST', path: '/', ...opts }, (s) => { s.on('data', () => {}); s.on('end', () => res(`body complete after ${Date.now() - t0} ms`)); s.on('error', (e) => res(`${e.name} ${e.code ?? ''} after ${Date.now() - t0} ms`)); }); q.on('timeout', () => { q.destroy(new Error('idle timeout')); }); q.on('error', (e) => res(`${e.name}: ${e.message} after ${Date.now() - t0} ms`)); q.end('{}'); });
console.log('node', process.version);
console.log('1 request { timeout: 1000 } (idle timeout):', await go({ timeout: 1000 }));
console.log('2 request { signal: AbortSignal.timeout(1000) } (total deadline):', await go({ signal: AbortSignal.timeout(1000) }));
drip.close(); drip.closeAllConnections();
