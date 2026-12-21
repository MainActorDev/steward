// p9: the r3 webhook sender shape (R2, R3, R8). Three parts:
// A) isolation sweep: deliveries due for N hanging projects (queued first) + 1 healthy project; scheduler (d) =
//    at most 1 in flight per project, pool cap 16; break = a shared cap of 2. Attempt deadline 500 ms (5 s scaled 1:10).
// B) total deadline: a receiver that drips one byte every 100 ms for 3 s; the planned send uses
//    `signal: AbortSignal.timeout(500)` (total) and an explicit agent; compared with the idle `timeout` option alone.
// C) env proxy: a child with NODE_USE_ENV_PROXY=1 and HTTPS_PROXY=<local CONNECT recorder> sends with the planned
//    options (explicit `new https.Agent({ keepAlive: false })`, pinned lookup); the recorder must see nothing.
import http from 'node:http'; import https from 'node:https'; import { spawnSync } from 'node:child_process';
const D = 500;
if (process.argv[2] === 'child') {
  let lookups = 0; const pin = (h, o, cb) => { lookups++; return o && o.all ? cb(null, [{ address: '127.0.0.1', family: 4 }]) : cb(null, '127.0.0.1', 4); };
  const r = await new Promise((res) => { const q = https.request({ host: 'webhook.example.com', port: Number(process.argv[3]), path: '/x', method: 'POST', lookup: pin, agent: new https.Agent({ keepAlive: false }), signal: AbortSignal.timeout(2000) }, (s) => { s.resume(); res(`HTTP ${s.statusCode}`); }); q.on('error', (e) => res(`error ${e.code ?? e.name}`)); q.end('{}'); });
  console.log(`  child NODE_USE_ENV_PROXY=${process.env.NODE_USE_ENV_PROXY ?? 'unset'}: result ${r}; pinned lookup calls ${lookups}`);
  process.exit(0);
}
console.log('node', process.version);
// planned send (http here for the local model; the real one is https with the same options)
const send = (port, opts = {}) => new Promise((res) => { const t0 = Date.now();
  const q = http.request({ host: '127.0.0.1', port, path: '/', method: 'POST', agent: new http.Agent({ keepAlive: false }), ...(opts.idleOnly ? { timeout: D } : { signal: AbortSignal.timeout(D) }) }, (s) => { s.on('data', () => {}); s.on('end', () => res({ r: 'ok', ms: Date.now() - t0 })); s.on('error', () => res({ r: 'timeout', ms: Date.now() - t0 })); });
  q.on('timeout', () => { q.destroy(); res({ r: 'timeout', ms: Date.now() - t0 }); }); q.on('error', (e) => res({ r: e.name === 'AbortError' || e.name === 'TimeoutError' ? 'timeout' : 'error', ms: Date.now() - t0 })); q.end('{}'); });
const hang = http.createServer(() => {}); const ok = http.createServer((q, s) => { q.resume(); q.on('end', () => s.end('ok')); });
const drip = http.createServer((q, s) => { q.resume(); s.writeHead(200); let n = 0; const t = setInterval(() => { s.write('x'); if (++n === 30) { clearInterval(t); s.end(); } }, 100); s.on('close', () => clearInterval(t)); });
await Promise.all([hang, ok, drip].map((s) => new Promise((r) => s.listen(0, '127.0.0.1', r))));
async function sweep(nHanging, cap, perProject) {
  const queue = []; for (let i = 0; i < nHanging; i++) queue.push(`A${i}`); queue.push('B');
  const inflight = new Map(); const t0 = Date.now(); let bAt;
  const pick = () => { const i = queue.findIndex((p) => !perProject || !(inflight.get(p) > 0)); return i < 0 ? undefined : queue.splice(i, 1)[0]; };
  let running = 0; await new Promise((done) => {
    const pump = () => { while (running < cap) { const p = pick(); if (p === undefined) break; running++; inflight.set(p, (inflight.get(p) ?? 0) + 1);
      send((p === 'B' ? ok : hang).address().port).then(() => { running--; inflight.set(p, inflight.get(p) - 1); if (p === 'B') bAt = Date.now() - t0; if (!queue.length && running === 0) done(); else pump(); }); } };
    pump(); });
  return bAt;
}
console.log('A isolation: first delivery of the healthy project, ms (deadline', D, 'ms per attempt)');
for (const n of [1, 2, 3, 5, 15, 17]) console.log(`  hanging ${String(n).padStart(2)}: (d) 1 per project, cap 16 → ${await sweep(n, 16, true)} ms | break: shared cap 2 → ${await sweep(n, 2, true)} ms`);
console.log('B drip receiver (1 byte / 100 ms for 3 s):');
console.log('  idle `timeout` option only:', JSON.stringify(await send(drip.address().port, { idleOnly: true })));
console.log('  AbortSignal.timeout (planned):', JSON.stringify(await send(drip.address().port)));
console.log('C env proxy vs the planned options:');
const seen = []; const proxy = http.createServer(); proxy.on('connect', (req, sock) => { sock.on('error', () => {}); seen.push(`CONNECT ${req.url}`); sock.end('HTTP/1.1 502 Bad Gateway\r\n\r\n'); });
await new Promise((r) => proxy.listen(0, '127.0.0.1', r)); const purl = `http://127.0.0.1:${proxy.address().port}`;
const target = ok.address().port; // plain http server: TLS will fail after connect, which is enough to show where it connected
for (const env of [{}, { NODE_USE_ENV_PROXY: '1', HTTPS_PROXY: purl, HTTP_PROXY: purl }]) {
  const c = spawnSync(process.execPath, [new URL(import.meta.url).pathname, 'child', String(target)], { env: { PATH: process.env.PATH, ...env }, encoding: 'utf8', timeout: 20000 });
  process.stdout.write(c.stdout + (c.stderr ? `  stderr: ${c.stderr.split('\n')[0]}\n` : ''));
}
console.log('  proxy saw:', JSON.stringify(seen));
for (const s of [hang, ok, drip, proxy]) { s.closeAllConnections?.(); s.close(); }
