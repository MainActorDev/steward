// Phase-4 r4 probe P9b (diff-check N2): p9's scheduler model extended. A model of the planned scheduler, not the code.
// Added to p9: (1) any number of bad projects (each with a catastrophic rule, a crafted item every 100 ms) and two
// good ones (B, C; normal batches every 100 ms); (2) the r4 reservation: a project is SUSPECT while it has a
// REDACTION_FAILED in the current budget window or has used more than half its budget; suspect projects together
// hold at most workers - 1 workers, so one worker always serves non-suspect projects; (3) the queue cap is above the
// deadline plus a worker boot (r4: deadline 1.5 s, cap 2 s; here scaled 4x: 375 / 500 ms), so a good batch outlasts
// the first, not-yet-suspect hold; (4) blame: a REDACTION_BUSY is counted against the project(s) whose batches held
// the workers when it expired (or against the waiting project itself when the reservation, not the pool, held it
// back), and the admin banner lists a project only for its own FAILED / BUDGET refusals or BUSY it caused; (5) order:
// a free worker goes to the oldest waiting batch of a CLEAN project first, suspects after (r3 used plain round-robin).
// Run: node p9b-scheduler-n-bad-probe.mjs <mode> <bad projects> [workers]
//   mode = reserve (r4) | no-reserve (mutation) | cap-below-deadline (mutation: r3's 250 / 500)
//        | round-robin (mutation: r3's plain round-robin order instead of clean projects first, oldest batch first)
//        | blame-holders (mutation: BUSY blamed on every project holding a worker)
import { Worker } from 'node:worker_threads';
import { monitorEventLoopDelay } from 'node:perf_hooks';

const [MODE = 'reserve', badArg = '2', workersArg = '2'] = process.argv.slice(2);
const BAD = Number(badArg);
const CFG = {
  workers: Number(workersArg),
  reserve: MODE !== 'no-reserve',
  order: MODE === 'round-robin' ? 'round-robin' : 'clean-first-oldest',
  blame: MODE === 'blame-holders' ? 'holders' : 'r4',
  deadlineMs: MODE === 'cap-below-deadline' ? 500 : 375,   // plan r4: 1,500 (scaled 4x)
  queueCapMs: MODE === 'cap-below-deadline' ? 250 : 500,   // plan r4: 2,000 (scaled 4x)
  budgetMs: 1_000, windowMs: 6_000,                         // as p9
  runMs: 12_000,
};
const WORKER_SRC = `
const { parentPort } = require('node:worker_threads');
const cache = new Map();
parentPort.on('message', ({ id, rules, texts }) => {
  const key = JSON.stringify(rules);
  let res = cache.get(key);
  if (!res) { res = rules.map((r) => ({ name: r.name, re: new RegExp(r.pattern, 'gu') })); cache.set(key, res); }
  let count = 0;
  const out = texts.map((t) => { let s = t; for (const r of res) { parentPort.postMessage({ id, progress: r.name }); s = s.replace(r.re, () => { count++; return '[REDACTED:rule:' + r.name + ']'; }); } return s; });
  parentPort.postMessage({ id, out, count });
});`;

class Slot {
  constructor() { this.spawn(); this.busy = null; }
  spawn() { this.w = new Worker(WORKER_SRC, { eval: true }); this.w.unref(); }
  run(job, onDone) {
    this.busy = job; job.startedAt = performance.now(); let rule = null;
    const timer = setTimeout(() => {
      this.w.removeAllListeners('message'); const old = this.w; this.spawn(); old.terminate();
      this.busy = null; onDone({ refused: 'REDACTION_FAILED', rule });
    }, CFG.deadlineMs);
    this.w.on('message', (m) => {
      if (m.id !== job.id) return;
      if (m.progress) { rule = m.progress; return; }
      clearTimeout(timer); this.w.removeAllListeners('message'); this.busy = null; onDone({ stored: m.count });
    });
    this.w.postMessage({ id: job.id, rules: job.rules, texts: job.texts });
  }
}
const slots = Array.from({ length: CFG.workers }, () => new Slot());
const queues = new Map(); const running = new Map(); const spent = new Map(); const failedAt = new Map();
const caused = new Map(); // project -> BUSY refusals it caused (incl. its own reservation waits)
let rr = []; let seq = 0;
const used = (p, now) => (spent.get(p) ?? []).filter((x) => x.at > now - CFG.windowMs).reduce((s, x) => s + x.ms, 0);
const suspect = (p, now) => (failedAt.get(p) ?? -Infinity) > now - CFG.windowMs || used(p, now) > CFG.budgetMs / 2;
const suspectsRunning = (now) => slots.filter((s) => s.busy && suspect(s.busy.project, now)).length;
function submit(project, rules, texts) {
  return new Promise((resolve) => {
    const job = { id: ++seq, project, rules, texts, at: performance.now(), resolve, heldBack: false };
    if (used(project, job.at) >= CFG.budgetMs) { resolve({ refused: 'REDACTION_BUDGET', waited: 0 }); return; }
    if (!queues.has(project)) { queues.set(project, []); rr.push(project); }
    queues.get(project).push(job);
    pump();
  });
}
function nextJob(now) {
  if (CFG.order === 'round-robin') {
    for (let i = 0; i < rr.length; i++) {
      const p = rr[0]; rr.push(rr.shift());
      const q = queues.get(p);
      if (!q.length || (running.get(p) ?? 0) >= 1) continue;
      if (CFG.reserve && suspect(p, now) && suspectsRunning(now) >= CFG.workers - 1) { q[0].heldBack = true; continue; }
      return q.shift();
    }
    return undefined;
  }
  // r4: clean projects first, oldest waiting batch first; suspects after them, within the reservation
  const heads = [...queues.entries()].filter(([p, q]) => q.length && (running.get(p) ?? 0) < 1)
    .map(([p, q]) => ({ p, q, sus: suspect(p, now), at: q[0].at })).sort((a, b) => (a.sus - b.sus) || (a.at - b.at));
  for (const h of heads) {
    if (CFG.reserve && h.sus && suspectsRunning(now) >= CFG.workers - 1) { h.q[0].heldBack = true; continue; }
    return h.q.shift();
  }
  return undefined;
}
function expire(now) {
  for (const q of queues.values()) for (let i = q.length - 1; i >= 0; i--) if (now - q[i].at > CFG.queueCapMs) {
    const [j] = q.splice(i, 1);
    // blame: the waiting project itself when it was not eligible (its own batch running, or held back by the
    // reservation); else the SUSPECT projects holding workers; else nobody (a pool-wide 'busy' count, no name)
    const ineligible = j.heldBack || (running.get(j.project) ?? 0) >= 1;
    const holders = CFG.blame === 'holders' ? [...new Set(slots.filter((s) => s.busy).map((s) => s.busy.project))]
      : ineligible ? [j.project] : [...new Set(slots.filter((s) => s.busy && suspect(s.busy.project, now)).map((s) => s.busy.project))];
    if (!holders.length) holders.push('(pool)');
    for (const h of holders) caused.set(h, (caused.get(h) ?? 0) + 1);
    j.resolve({ refused: 'REDACTION_BUSY', waited: now - j.at, blamed: holders });
  }
}
function pump() {
  const now = performance.now(); expire(now);
  for (const s of slots) {
    if (s.busy) continue;
    let job = nextJob(now);
    while (job && used(job.project, now) >= CFG.budgetMs) { job.resolve({ refused: 'REDACTION_BUDGET', waited: now - job.at }); job = nextJob(now); }
    if (!job) continue;
    running.set(job.project, (running.get(job.project) ?? 0) + 1);
    s.run(job, (r) => {
      const end = performance.now();
      running.set(job.project, running.get(job.project) - 1);
      const arr = spent.get(job.project) ?? []; arr.push({ at: end, ms: end - job.startedAt }); spent.set(job.project, arr);
      if (r.refused === 'REDACTION_FAILED') failedAt.set(job.project, end);
      job.resolve({ ...r, waited: job.startedAt - job.at });
      pump();
    });
  }
}
setInterval(pump, 20).unref();

const rulesG = Array.from({ length: 20 }, (_, i) => ({ name: `g${i}`, pattern: `cust-${i}-[0-9]{6,}|acct_${i}[A-Za-z0-9]{8}` }));
const textsG = Array.from({ length: 16 }, (_, k) => Array.from({ length: 64 }, (_, i) => `line ${k}.${i} words 1234 cust-3-123456 x\n`).join('').slice(0, 4096));
const rulesA = [{ name: 'a-ok', pattern: 'order-[0-9]{5}' }, { name: 'a-evil', pattern: '(a+)+$' }];
const bads = Array.from({ length: BAD }, (_, i) => `A${i + 1}`);
const results = Object.fromEntries([...bads, 'B', 'C'].map((p) => [p, []]));
const T0 = performance.now(); const WARM_MS = 4 * CFG.deadlineMs; // 'warm': submitted after the bad projects' first timeouts
const lag = monitorEventLoopDelay({ resolution: 1 }); lag.enable();
const timers = [];
for (const [p, rules, texts] of [...bads.map((b) => [b, rulesA, ['a'.repeat(34) + '!']]), ['B', rulesG, textsG], ['C', rulesG, textsG]]) {
  timers.push(setInterval(() => { const at = performance.now(); submit(p, rules, texts).then((r) => results[p].push({ ...r, ackMs: performance.now() - at, warm: at - T0 > WARM_MS })); }, 100));
}
await new Promise((r) => setTimeout(r, CFG.runMs));
for (const t of timers) clearInterval(t);
await new Promise((r) => setTimeout(r, CFG.deadlineMs + CFG.queueCapMs + 300));
lag.disable();
const pct = (a, q) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))] : NaN; };
const sum = (p) => {
  const r = results[p]; const by = {};
  for (const x of r) { const k = x.refused ?? 'stored'; by[k] = (by[k] ?? 0) + 1; }
  const ack = r.map((x) => x.ackMs); const warm = r.filter((x) => x.warm).map((x) => x.ackMs);
  return `${p}: ${r.length} batches ${JSON.stringify(by)}; ack p99 ${pct(ack, 0.99).toFixed(0)} / max ${Math.max(...ack).toFixed(0)} ms; warm (after ${WARM_MS} ms) p99 ${pct(warm, 0.99).toFixed(0)} / max ${Math.max(...warm).toFixed(0)} ms`;
};
const own = (p) => results[p].filter((x) => x.refused === 'REDACTION_FAILED' || x.refused === 'REDACTION_BUDGET').length;
const listedR4 = Object.keys(results).filter((p) => own(p) > 0 || (caused.get(p) ?? 0) > 0);
const innocentNamed = listedR4.filter((p) => p === 'B' || p === 'C');
const listedR3 = Object.keys(results).filter((p) => results[p].some((x) => x.refused));
const blamedRules = [...new Set(bads.flatMap((b) => results[b].filter((x) => x.rule).map((x) => x.rule)))];
console.log([
  `mode ${MODE}, ${BAD} bad project(s), ${CFG.workers} workers: ${JSON.stringify(CFG)} node ${process.version}`,
  ...bads.map(sum), sum('B'), sum('C'),
  `good projects refused: B ${results.B.filter((x) => x.refused).length}, C ${results.C.filter((x) => x.refused).length}; FAILED refusals blame: ${blamedRules.join(',') || '-'}`,
  `banner lists (r4 rule: own FAILED/BUDGET or BUSY caused): ${listedR4.join(',') || '-'}; (r3 rule: any refusal): ${listedR3.join(',') || '-'}; innocent named (r4 rule): ${innocentNamed.join(',') || 'none'}`,
  `BUSY caused by: ${JSON.stringify(Object.fromEntries(caused))}`,
  `main event loop delay: max ${(lag.max / 1e6).toFixed(1)} ms`,
].join('\n'));
process.exit(0);
