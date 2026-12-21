// p8: model of the webhook sender's isolation (D14). Receivers: projects A1 and A2 hang (never answer), B answers at once.
// Each project has 3 deliveries due at t=0, B's are queued last. Attempt timeout 5 s (scaled here to 500 ms).
// Compare: (a) shared FIFO with 2 workers; (b) 2 workers, at most 1 in flight per project, oldest due first;
// (c) as (b) plus one worker reserved for projects whose last attempt did not fail (the phase-4 N2 rule).
// A project starts 'healthy', so the reserved worker can take a hanging project's FIRST attempt once.
import http from 'node:http';
const TIMEOUT = 500;
const hang = http.createServer(() => {}); const ok = http.createServer((q, s) => { q.resume(); q.on('end', () => s.end('ok')); });
await Promise.all([hang, ok].map((s) => new Promise((r) => s.listen(0, '127.0.0.1', r))));
const url = (p) => `http://127.0.0.1:${(p.startsWith('A') ? hang : ok).address().port}/`;
const send = (p) => new Promise((res) => { const q = http.request(url(p), { method: 'POST', timeout: TIMEOUT }, (s) => { s.resume(); s.on('end', () => res('ok')); }); q.on('timeout', () => { q.destroy(); res('timeout'); }); q.on('error', () => res('error')); q.end('{}'); });
async function run(perProjectCap, reserve = false) {
  const slow = new Set(); // projects whose last attempt timed out or failed
  const queue = []; for (const p of ['A1', 'A2', 'B']) for (let i = 0; i < 3; i++) queue.push(p);
  const inflight = new Map(); const t0 = Date.now(); const doneB = [];
  const pick = (w) => { const i = queue.findIndex((p) => (!perProjectCap || !(inflight.get(p) > 0)) && !(reserve && w === 1 && slow.has(p))); return i < 0 ? undefined : queue.splice(i, 1)[0]; };
  await Promise.all([0, 1].map(async (w) => {
    for (;;) { const p = pick(w); if (p === undefined) { if (!queue.length) return; await new Promise((r) => setTimeout(r, 5)); continue; }
      inflight.set(p, (inflight.get(p) ?? 0) + 1); const r = await send(p); if (r === 'ok') slow.delete(p); else slow.add(p); inflight.set(p, inflight.get(p) - 1); if (p === 'B') doneB.push(Date.now() - t0); }
  }));
  return doneB;
}
const fifo = await run(false), capped = await run(true), reserved = await run(true, true);
console.log('node', process.version, '| attempt timeout', TIMEOUT, 'ms (5 s scaled 1:10)');
console.log('(a) shared FIFO, 2 workers: B delivered at', fifo.join(', '), 'ms');
console.log('(b) 2 workers, <=1 per project: B delivered at', capped.join(', '), 'ms');
console.log('(c) as (b) + worker 2 serves only projects whose last attempt did not fail: B delivered at', reserved.join(', '), 'ms');
hang.closeAllConnections(); hang.close(); ok.close();
