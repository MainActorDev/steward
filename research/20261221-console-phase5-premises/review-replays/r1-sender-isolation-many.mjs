// r1 (reviewer): p8's model with MORE hanging projects than workers. D14 claims (c) delivers a healthy project's
// alert "after at most one timeout"; the reserved worker still takes each hanging project's FIRST attempt.
// Same scheduler code as p8 (2 workers, oldest due first), plus (d): 1 in flight per project, no shared pool cap
// (owner sizing ~10 projects). Hanging projects H1..Hn each have 3 deliveries due before the healthy project B.
// usage: node r1-sender-isolation-many.mjs   (attempt timeout 5 s scaled to 500 ms)
import http from 'node:http';
const TIMEOUT = 500;
const hang = http.createServer(() => {}); const ok = http.createServer((q, s) => { q.resume(); q.on('end', () => s.end('ok')); });
await Promise.all([hang, ok].map((s) => new Promise((r) => s.listen(0, '127.0.0.1', r))));
const url = (p) => `http://127.0.0.1:${(p.startsWith('H') ? hang : ok).address().port}/`;
const send = (p) => new Promise((res) => { const q = http.request(url(p), { method: 'POST', timeout: TIMEOUT }, (s) => { s.resume(); s.on('end', () => res('ok')); }); q.on('timeout', () => { q.destroy(); res('timeout'); }); q.on('error', () => res('error')); q.end('{}'); });
async function run(nHang, workers, perProjectCap, reserve) {
  const slow = new Set(); const queue = [];
  for (let h = 1; h <= nHang; h++) for (let i = 0; i < 3; i++) queue.push(`H${h}`);
  for (let i = 0; i < 3; i++) queue.push('B');
  const inflight = new Map(); const t0 = Date.now(); const doneB = [];
  const pick = (w) => { const i = queue.findIndex((p) => (!perProjectCap || !(inflight.get(p) > 0)) && !(reserve && w === 1 && slow.has(p))); return i < 0 ? undefined : queue.splice(i, 1)[0]; };
  await Promise.all(Array.from({ length: workers }, async (_, w) => {
    for (;;) { const p = pick(w); if (p === undefined) { if (!queue.length) return; await new Promise((r) => setTimeout(r, 5)); continue; }
      inflight.set(p, (inflight.get(p) ?? 0) + 1); const r = await send(p); if (r === 'ok') slow.delete(p); else slow.add(p); inflight.set(p, inflight.get(p) - 1); if (p === 'B') doneB.push(Date.now() - t0); }
  }));
  return doneB[0];
}
console.log('node', process.version, '| attempt timeout', TIMEOUT, 'ms (5 s scaled 1:10); first delivery of healthy project B, ms');
for (const n of [2, 3, 5]) {
  const c = await run(n, 2, true, true);
  const d = await run(n, n + 1, true, false);
  console.log(`hanging projects ${n}: (c) pool 2 + reserved worker → ${c} ms (= ${Math.round(c / TIMEOUT)} timeouts, real ~${(c / 100).toFixed(0)} s) | (d) 1 per project, pool ≥ projects → ${d} ms`);
}
hang.closeAllConnections(); hang.close(); ok.close();
