// Phase-4 r3 probe P9 (review H2): a model of the planned redaction scheduler, not the scheduler.
//  - a pool of N redaction workers; each runs ONE batch at a time (no queue inside a worker, so a terminate loses
//    nothing but the running batch); the deadline counts from the moment the worker STARTS the batch;
//  - per-project FIFO; at most one running batch per project; round-robin across projects;
//  - per-project budget of worker time per rolling window; over budget -> content refused without running;
//  - a cap on queue wait; past it -> that batch's content refused (its spans would be written anyway);
//  - rule checks for admins on a separate worker.
// Scenario: project A has a catastrophic rule and posts a crafted item every 100 ms; project B posts a normal batch
// (16 x 4 KiB, 20 rules) every 100 ms; at t=4 s an admin saves an evil rule (check on the admin worker).
// Run: node p9-scheduler-probe.mjs <mode>   mode = planned | single-shared-fifo | shared-fifo-no-budget | no-project-limit
import { Worker } from 'node:worker_threads';
import { monitorEventLoopDelay } from 'node:perf_hooks';

const MODE = process.argv[2] ?? 'planned';
const CFG = {
  workers: MODE.includes('shared-fifo') ? 1 : 2,
  perProject: MODE === 'no-project-limit' ? 99 : 1,
  fair: !MODE.includes('shared-fifo'),
  deadlineMs: 500,          // plan: 2,000 (scaled down 4x for a 12 s probe)
  budgetMs: MODE === 'shared-fifo-no-budget' ? 1e12 : 1_000, windowMs: 6_000, // plan: 15 s per 60 s (25 % of one worker), scaled
  queueCapMs: MODE.includes('shared-fifo') ? 1e12 : 250, // plan: 1,000, scaled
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
  constructor(name) { this.name = name; this.spawn(); this.busy = null; }
  spawn() { this.w = new Worker(WORKER_SRC, { eval: true }); this.w.unref(); }
  run(job, onDone) {
    this.busy = job; job.startedAt = performance.now(); let rule = null;
    const timer = setTimeout(async () => {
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
const slots = Array.from({ length: CFG.workers }, (_, i) => new Slot(`w${i}`));
const queues = new Map(); const running = new Map(); const spent = new Map();
let rr = []; let seq = 0;
const used = (p, now) => (spent.get(p) ?? []).filter((x) => x.at > now - CFG.windowMs).reduce((s, x) => s + x.ms, 0);
const fifo = [];
function submit(project, rules, texts) {
  return new Promise((resolve) => {
    const job = { id: ++seq, project, rules, texts, at: performance.now(), resolve };
    if (used(project, job.at) >= CFG.budgetMs) { resolve({ refused: 'REDACTION_BUDGET', waited: 0 }); return; }
    if (CFG.fair) { if (!queues.has(project)) { queues.set(project, []); rr.push(project); } queues.get(project).push(job); } else fifo.push(job);
    pump();
  });
}
function nextJob(now) {
  if (!CFG.fair) return fifo.shift();
  for (let i = 0; i < rr.length; i++) {
    const p = rr[0]; rr.push(rr.shift());
    const q = queues.get(p);
    if (q.length && (running.get(p) ?? 0) < CFG.perProject) return q.shift();
  }
  return undefined;
}
function expire(now) {
  const all = CFG.fair ? [...queues.values()] : [fifo];
  for (const q of all) for (let i = q.length - 1; i >= 0; i--) if (now - q[i].at > CFG.queueCapMs) { const [j] = q.splice(i, 1); j.resolve({ refused: 'REDACTION_BUSY', waited: now - j.at }); }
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
      job.resolve({ ...r, waited: job.startedAt - job.at });
      pump();
    });
  }
}
setInterval(pump, 20).unref();

// admin rule check on its own worker (K13), 200 ms limit
function adminCheck(pattern) {
  return new Promise((resolve) => {
    const w = new Worker(`const { parentPort } = require('node:worker_threads'); parentPort.on('message', (p) => { const re = new RegExp(p, 'gu'); for (const s of ['a'.repeat(40) + '!', 'x'.repeat(5000)]) s.replace(re, ''); parentPort.postMessage('ok'); });`, { eval: true });
    const t0 = performance.now();
    const t = setTimeout(() => { w.terminate(); resolve({ verdict: 'RULE_TOO_SLOW', ms: performance.now() - t0 }); }, 200);
    w.on('message', () => { clearTimeout(t); w.terminate(); resolve({ verdict: 'ok', ms: performance.now() - t0 }); });
    w.postMessage(pattern);
  });
}

const rulesB = Array.from({ length: 20 }, (_, i) => ({ name: `b${i}`, pattern: `cust-${i}-[0-9]{6,}|acct_${i}[A-Za-z0-9]{8}` }));
const textsB = Array.from({ length: 16 }, (_, k) => Array.from({ length: 64 }, (_, i) => `line ${k}.${i} words 1234 cust-3-123456 x\n`).join('').slice(0, 4096));
const rulesA = [{ name: 'a-ok', pattern: 'order-[0-9]{5}' }, { name: 'a-evil', pattern: '(a+)+$' }];
const results = { A: [], B: [] };
const lag = monitorEventLoopDelay({ resolution: 1 }); lag.enable();
const t0 = performance.now();
let admin = null;
const timers = [];
for (const [p, rules, texts] of [['A', rulesA, ['a'.repeat(34) + '!']], ['B', rulesB, textsB]]) {
  timers.push(setInterval(() => {
    const at = performance.now();
    submit(p, rules, texts).then((r) => results[p].push({ ...r, ackMs: performance.now() - at }));
  }, 100));
}
setTimeout(async () => { admin = await adminCheck('(x+)+y'); }, 4_000);
await new Promise((r) => setTimeout(r, CFG.runMs));
for (const t of timers) clearInterval(t);
await new Promise((r) => setTimeout(r, CFG.deadlineMs + CFG.queueCapMs + 200));
lag.disable();
const pct = (a, q) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))] : NaN; };
const sum = (p) => {
  const r = results[p]; const by = {};
  for (const x of r) { const k = x.refused ?? 'stored'; by[k] = (by[k] ?? 0) + 1; }
  const ack = r.map((x) => x.ackMs);
  return `${p}: ${r.length} batches ${JSON.stringify(by)}; ack p50 ${pct(ack, 0.5).toFixed(0)} / p99 ${pct(ack, 0.99).toFixed(0)} / max ${Math.max(...ack).toFixed(0)} ms`;
};
const blamed = results.A.filter((x) => x.rule).map((x) => x.rule);
console.log([
  `mode ${MODE}: ${JSON.stringify(CFG)} node ${process.version}`,
  sum('A'), sum('B'),
  `A's refusals blame rule: ${[...new Set(blamed)].join(',') || '-'}; B refused for any reason: ${results.B.filter((x) => x.refused).length}`,
  `A worker time used in the last window: ${used('A', performance.now() + 0).toFixed(0)} ms (budget ${CFG.budgetMs} per ${CFG.windowMs} ms)`,
  `admin rule check of (x+)+y on its own worker: ${admin?.verdict} after ${admin?.ms.toFixed(0)} ms`,
  `main event loop delay: max ${(lag.max / 1e6).toFixed(1)} ms, p99 ${(lag.percentile(99) / 1e6).toFixed(1)} ms`,
].join('\n'));
process.exit(0);
