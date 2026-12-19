// Phase-4 planning probe P5: project regex rules in a worker thread with a deadline (model of the seam).
// Measures: round trip for 1 MiB of content with 20 rules; main-loop lag meanwhile; an evil rule ends at the deadline
// (worker terminated, a fresh worker answers the next batch). Run: node p5-worker-redact-probe.mjs
import { Worker } from 'node:worker_threads';
import { monitorEventLoopDelay } from 'node:perf_hooks';

const WORKER_SRC = `
const { parentPort } = require('node:worker_threads');
parentPort.on('message', ({ id, rules, texts }) => {
  const res = rules.map((r) => { try { return { name: r.name, re: new RegExp(r.pattern, r.flags) }; } catch (e) { return { name: r.name, err: String(e) }; } });
  let count = 0;
  const out = texts.map((t) => { let s = t; for (const r of res) { if (!r.re) continue; s = s.replace(r.re, () => { count++; return '[REDACTED:rule:' + r.name + ']'; }); } return s; });
  parentPort.postMessage({ id, out, count });
});`;

function makeWorker() { return new Worker(WORKER_SRC, { eval: true }); }
let worker = makeWorker();
let seq = 0;
function redact(rules, texts, deadlineMs) {
  const id = ++seq;
  return new Promise((resolve) => {
    const t = setTimeout(async () => { worker.removeListener('message', on); await worker.terminate(); worker = makeWorker(); resolve({ timeout: true }); }, deadlineMs);
    const on = (m) => { if (m.id !== id) return; clearTimeout(t); worker.removeListener('message', on); resolve(m); };
    worker.on('message', on);
    worker.postMessage({ id, rules, texts });
  });
}

const rules = Array.from({ length: 20 }, (_, i) => ({ name: `r${i}`, pattern: `cust-${i}-[0-9]{6,}|acct_${i}[A-Za-z0-9]{8}`, flags: 'gu' }));
const line = (i) => `line ${i} some ordinary words and numbers 1234 cust-3-123456 x\n`;
const texts = Array.from({ length: 16 }, (_, k) => Array.from({ length: 1024 }, (_, i) => line(k * 1024 + i)).join('').slice(0, 64 * 1024));
const h = monitorEventLoopDelay({ resolution: 1 }); h.enable();
const out = [];
for (let round = 1; round <= 3; round++) {
  const t0 = performance.now();
  const r = await redact(rules, texts, 2000);
  out.push(`round ${round}: 20 rules x 16 items x 64 KiB (1 MiB) -> ${r.count} replacements in ${(performance.now() - t0).toFixed(1)} ms`);
}
await new Promise((r) => setTimeout(r, 50));
h.disable();
out.push(`main event loop delay during the 3 rounds: max ${(h.max / 1e6).toFixed(1)} ms, p99 ${(h.percentile(99) / 1e6).toFixed(1)} ms`);

const evil = [{ name: 'evil', pattern: '(a+)+$', flags: 'gu' }];
const h2 = monitorEventLoopDelay({ resolution: 1 }); h2.enable();
const t1 = performance.now();
const e = await redact(evil, ['a'.repeat(40) + '!'], 500);
out.push(`evil rule (a+)+$ on 40 a's + '!': ${e.timeout ? 'timed out' : 'answered'} after ${(performance.now() - t1).toFixed(0)} ms (deadline 500 ms)`);
await new Promise((r) => setTimeout(r, 50));
h2.disable();
out.push(`main event loop delay during the evil rule: max ${(h2.max / 1e6).toFixed(1)} ms`);
const t2 = performance.now();
const after = await redact(rules, texts.slice(0, 2), 2000);
out.push(`next batch on the fresh worker: ${after.timeout ? 'timed out' : `${after.count} replacements`} in ${(performance.now() - t2).toFixed(1)} ms`);
// mutation: the same evil rule on the MAIN thread (what an in-handler regex would do)
const t3 = performance.now();
/(a+)+$/u.test('a'.repeat(27) + '!');
out.push(`mutation (rule on the main thread, 27 a's): main thread blocked ${(performance.now() - t3).toFixed(0)} ms`);
await worker.terminate();
console.log(out.join('\n'));
