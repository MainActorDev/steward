/** REVIEW MODEL (K12 / D6): loads the rules worker the way the plan says (a `.ts` worker importing the SDK through a
 *  package subpath) and measures (1) whether it loads, (2) a normal batch, (3) a catastrophic rule against a deadline:
 *  does terminate() really stop the thread (CPU after terminate), does the main loop stay free, which rule was running,
 *  (4) a second project's batch queued behind the catastrophic one on the same single worker. */
import { Worker } from 'node:worker_threads';
import { monitorEventLoopDelay } from 'node:perf_hooks';

const WORKER = new URL('./r4-redact-worker.ts', import.meta.url);
type Reply = { id?: number; out?: string[]; count?: number; progress?: number; rule?: string; ready?: boolean; execArgv?: string[]; exports?: string[] };

function start(variant: 'redact' | 'hooks'): Promise<{ w: Worker; ready: Reply } | { error: string }> {
  return new Promise((resolve) => {
    let w: Worker;
    try { w = new Worker(WORKER, { workerData: { variant } }); } catch (e) { resolve({ error: `constructor: ${(e as Error).message.split('\n')[0]}` }); return; }
    const t = setTimeout(() => { void w.terminate(); resolve({ error: 'no ready message in 15 s' }); }, 15_000);
    w.once('error', (e) => { clearTimeout(t); resolve({ error: `${(e as { code?: string }).code ?? e.name}: ${e.message.split('\n')[0]}` }); });
    w.on('message', (m: Reply) => { if (m.ready) { clearTimeout(t); resolve({ w, ready: m }); } });
  });
}

function ask(w: Worker, id: number, rules: { name: string; pattern: string }[], texts: string[], deadlineMs: number): Promise<{ ok: boolean; ms: number; lastRule: string | null; count?: number }> {
  const t0 = performance.now();
  let lastRule: string | null = null;
  return new Promise((resolve) => {
    const onMsg = (m: Reply) => {
      if (m.progress === id) lastRule = m.rule ?? null;
      if (m.id === id) { clearTimeout(timer); w.off('message', onMsg); resolve({ ok: true, ms: performance.now() - t0, lastRule, count: m.count ?? 0 }); }
    };
    const timer = setTimeout(() => { w.off('message', onMsg); resolve({ ok: false, ms: performance.now() - t0, lastRule }); }, deadlineMs);
    w.on('message', onMsg);
    w.postMessage({ id, rules, texts });
  });
}

const cpuMs = (): number => { const u = process.cpuUsage(); return (u.user + u.system) / 1000; };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function runChecks(label: string): Promise<string[]> {
  const out: string[] = [`== ${label}: node ${process.version}, main execArgv ${JSON.stringify(process.execArgv)}`];
  const rules = Array.from({ length: 20 }, (_, i) => ({ name: `r${i}`, pattern: `cust-${i}-[0-9]{6,}|acct_${i}[A-Za-z0-9]{8}` }));
  const line = (i: number) => `line ${i} some ordinary words and numbers 1234 cust-3-123456 x\n`;
  const texts = Array.from({ length: 16 }, (_, k) => Array.from({ length: 1024 }, (_, i) => line(k * 1024 + i)).join('').slice(0, 64 * 1024));
  let live: Worker | null = null;
  for (const variant of ['redact', 'hooks'] as const) {
    const s = await start(variant);
    if ('error' in s) { out.push(`1. worker importing the SDK subpath (${variant}): FAILED to load: ${s.error}`); continue; }
    out.push(`1. worker importing the SDK subpath (${variant}): loaded; worker execArgv ${JSON.stringify(s.ready.execArgv)}; exports ${JSON.stringify(s.ready.exports)}`);
    const r = await ask(s.w, 1, rules, texts, 5_000);
    out.push(`2. ${variant}: 20 rules x 1 MiB -> ${r.ok ? `${r.count} replacements in ${r.ms.toFixed(1)} ms` : 'timed out'}`);
    if (variant === 'redact') live = s.w; else await s.w.terminate();
  }
  if (!live) { out.push('3./4. skipped: no worker loaded'); return out; }

  // 3. catastrophic rule against a 500 ms deadline
  const h = monitorEventLoopDelay({ resolution: 1 }); h.enable();
  const evil = [{ name: 'ok_rule', pattern: 'cust-[0-9]+' }, { name: 'evil_rule', pattern: '(a+)+$' }];
  const e = await ask(live, 2, evil, ['a'.repeat(40) + '!'], 500);
  const tt = performance.now();
  await live.terminate();
  const termMs = performance.now() - tt;
  const c0 = cpuMs(); await sleep(1000); const c1 = cpuMs();
  h.disable();
  out.push(`3. catastrophic rule: ${e.ok ? 'answered (?)' : `deadline hit at ${e.ms.toFixed(0)} ms`}; rule running at the deadline (progress messages): ${e.lastRule}; terminate() resolved in ${termMs.toFixed(1)} ms; process CPU in the 1 s after terminate: ${(c1 - c0).toFixed(0)} ms (≈0 = the regex really stopped); main-loop delay max ${(h.max / 1e6).toFixed(1)} ms`);

  // 4. head-of-line: project A's batch (catastrophic) then project B's batch (ordinary), one worker, each with its own
  //    500 ms deadline counted from SUBMISSION (the simplest reading of "2 s per batch")
  const s2 = await start('redact');
  if ('error' in s2) { out.push(`4. skipped: ${s2.error}`); return out; }
  const pa = ask(s2.w, 10, evil, ['a'.repeat(40) + '!'], 500);
  const pb = ask(s2.w, 11, rules, texts.slice(0, 2), 500);
  const [ra, rb] = await Promise.all([pa, pb]);
  await s2.w.terminate();
  out.push(`4. one worker, A (catastrophic) then B (ordinary, another project) submitted together, deadline from submission: A ${ra.ok ? 'answered' : `refused at ${ra.ms.toFixed(0)} ms`}; B ${rb.ok ? `answered in ${rb.ms.toFixed(0)} ms` : `refused at ${rb.ms.toFixed(0)} ms (B's content would be REDACTION_FAILED for A's rule)`}`);
  // same, deadline counted from when the worker STARTS B (A's deadline, then a fresh worker, then B)
  const s3 = await start('redact');
  if ('error' in s3) return out;
  const t0 = performance.now();
  const a3 = await ask(s3.w, 20, evil, ['a'.repeat(40) + '!'], 500);
  await s3.w.terminate();
  const s4 = await start('redact');
  if ('error' in s4) return out;
  const b3 = await ask(s4.w, 21, rules, texts.slice(0, 2), 500);
  await s4.w.terminate();
  out.push(`4b. deadline from start, queue re-sent to a fresh worker: A ${a3.ok ? 'answered' : 'refused'}; B answered=${b3.ok} after ${(performance.now() - t0).toFixed(0)} ms in total (B waited out A's whole deadline)`);
  return out;
}
