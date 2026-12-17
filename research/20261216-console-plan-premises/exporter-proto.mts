// Prototype (a model of the seam, not the seam): the SDK's consoleExporter status-code table against a
// scripted fake Console (node:http on port 0). Planned home: src/console/exporter.ts (plan Stage 1.1).
// Run: node <this file> [mutation]
// Mutations: drop-on-5xx | drop-on-401 | drop-on-413 | retry-400 | drop-newest | ignore-retry-after | no-backoff-cap | close-break
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomBytes } from 'node:crypto';

const MUT = process.argv[2] ?? 'none';
const results: { name: string; ok: boolean; detail: string }[] = [];
const check = (name: string, ok: boolean, detail = '') => { results.push({ name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`); };

// ------------------------------------------------------------------------------------------- the exporter model
interface Ev { type: string; spanId: string; projectId: string; pad?: string }
interface Stats { queued: number; sent: number; dropped: number; rejected: number; batches: number; retries: number; splits: number; authFailing: boolean; lastStatus: number | null }
interface Opts {
  url: string; key: string; batchSize?: number; batchBytes?: number; flushMs?: number; maxQueue?: number; timeoutMs?: number;
  sleep?: (ms: number) => Promise<void>; random?: () => number; log?: (line: string) => void; now?: () => number;
}
const BACKOFF_BASE = 1_000, BACKOFF_CAP = 60_000, AUTH_INTERVAL = 60_000, RETRY_AFTER_MAX = 300_000;
function retryAfterMs(h: string | null, now: number): number | null {
  if (!h) return null;
  if (/^\d+$/.test(h.trim())) return Math.min(RETRY_AFTER_MAX, Number(h) * 1000);
  const t = Date.parse(h); return Number.isNaN(t) ? null : Math.min(RETRY_AFTER_MAX, Math.max(0, t - now));
}
function consoleExporter(o: Opts) {
  const batchSize = o.batchSize ?? 200, batchBytes = o.batchBytes ?? 512 * 1024, maxQueue = o.maxQueue ?? 10_000, timeoutMs = o.timeoutMs ?? 5_000;
  const sleep = o.sleep ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms).unref?.()));
  const random = o.random ?? Math.random, log = o.log ?? (() => {}), now = o.now ?? Date.now;
  const instanceId = randomBytes(8).toString('hex');
  type Item = { e: Ev; bytes: number };
  const queue: Item[] = []; // the head batch stays here until it is resolved
  let inFlight = 0; // how many items at the head belong to the POST in flight
  const st: Stats = { queued: 0, sent: 0, dropped: 0, rejected: 0, batches: 0, retries: 0, splits: 0, authFailing: false, lastStatus: null };
  let attempt = 0, lastAuthLog = -Infinity, closed = false, loop: Promise<void> | null = null, wake: (() => void) | null = null;
  const forced: number[] = []; // pending split sizes for the head (413)

  const observe = (e: Ev) => {
    if (closed) return;
    try {
      queue.push({ e, bytes: Buffer.byteLength(JSON.stringify(e)) + 1 });
      if (queue.length > maxQueue) {
        if (MUT === 'drop-newest') queue.pop(); else queue.splice(inFlight, 1); // oldest not in a POST in flight
        st.dropped += 1;
      }
      if (queue.length - inFlight >= batchSize) wake?.();
    } catch { /* never into the run */ }
  };
  const cut = (): Item[] => {
    const limit = forced.length ? forced[0]! : batchSize;
    let n = 0, bytes = 0;
    while (n < queue.length && n < limit && (n === 0 || bytes + queue[n]!.bytes <= batchBytes)) { bytes += queue[n]!.bytes; n++; }
    return queue.slice(0, n);
  };
  const backoff = (ra: number | null): number => {
    if (ra !== null && MUT !== 'ignore-retry-after') return ra;
    const exp = BACKOFF_BASE * 2 ** Math.min(Math.max(0, attempt - 1), 20); // 1 s, 2 s, 4 s … per failed attempt
    const cap = MUT === 'no-backoff-cap' ? exp : Math.min(BACKOFF_CAP, exp);
    return Math.floor(random() * cap); // full jitter
  };
  async function sendOnce(): Promise<'done' | 'empty'> {
    const batch = cut();
    if (batch.length === 0) return 'empty';
    inFlight = batch.length;
    let status = 0, ra: number | null = null, body: any = null;
    try {
      const res = await fetch(o.url, { method: 'POST', signal: AbortSignal.timeout(timeoutMs),
        headers: { 'content-type': 'application/json', authorization: `Bearer ${o.key}` },
        body: JSON.stringify({ events: batch.map((b) => b.e), exporter: { dropped: st.dropped, rejected: st.rejected, sdkVersion: 'proto', instanceId } }) });
      status = res.status; ra = retryAfterMs(res.headers.get('retry-after'), now());
      body = await res.json().catch(() => null);
    } catch { status = 0; }
    inFlight = 0; st.lastStatus = status;
    const resolve = () => { queue.splice(0, batch.length); if (forced.length) forced.shift(); attempt = 0; };
    if (status >= 200 && status < 300) {
      resolve(); st.batches += 1; st.authFailing = false;
      const rej = Array.isArray(body?.rejected) ? body.rejected.length : 0;
      st.sent += batch.length - rej; st.rejected += rej; return 'done';
    }
    const retryable = status === 0 || status === 408 || status === 429 || status >= 500;
    if (retryable && MUT === 'drop-on-5xx' && status >= 500) { resolve(); st.dropped += batch.length; return 'done'; }
    if (retryable || (MUT === 'retry-400' && status === 400)) { st.retries += 1; attempt += 1; await sleep(backoff(ra)); return 'done'; }
    if (status === 401 || status === 403) {
      if (MUT === 'drop-on-401') { resolve(); st.rejected += batch.length; return 'done'; }
      st.authFailing = true; st.retries += 1;
      if (now() - lastAuthLog >= 60_000) { log(`console exporter: key refused (${status}); keeping ${queue.length} events, retrying every 60 s`); lastAuthLog = now(); }
      await sleep(AUTH_INTERVAL); return 'done';
    }
    if (status === 413 && batch.length > 1 && MUT !== 'drop-on-413') {
      const half = Math.ceil(batch.length / 2); if (forced.length) forced.shift(); forced.unshift(half, batch.length - half); st.splits += 1; return 'done';
    }
    resolve(); st.rejected += batch.length; log(`console exporter: batch of ${batch.length} refused (${status}); dropped`); return 'done';
  }
  const run = async () => { while (!closed || queue.length) { if ((await sendOnce()) === 'empty') { if (closed) { if (MUT === 'close-break') break; continue; } /* re-check: events may have arrived while the empty cut was awaited (found by T10) */ await new Promise<void>((r) => { wake = r; setTimeout(r, o.flushMs ?? 1_000).unref?.(); }); wake = null; } } };
  loop = run();
  return {
    observe,
    stats: (): Stats => ({ ...st, queued: queue.length }),
    async close(deadlineMs = 5_000) {
      closed = true; wake?.();
      await Promise.race([loop, new Promise((r) => setTimeout(r, deadlineMs))]);
      if (queue.length) { st.dropped += queue.length; queue.length = 0; }
    },
  };
}

// ------------------------------------------------------------------------------------------- the fake Console
type Script = (req: { n: number; bytes: number; events: Ev[] }) => { status: number; headers?: Record<string, string>; body?: unknown; store?: boolean };
async function fakeConsole(script: Script) {
  const stored = new Map<string, Ev>(); let requests = 0; let maxBody = 0; const keys = new Set<string>();
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks); maxBody = Math.max(maxBody, raw.length); requests++;
      keys.add(String(req.headers.authorization));
      const events: Ev[] = JSON.parse(raw.toString()).events;
      const a = script({ n: requests, bytes: raw.length, events });
      if (a.store) for (const e of events) stored.set(`${e.spanId}:${e.type}`, e); // idempotent on its natural key
      res.writeHead(a.status, { 'content-type': 'application/json', ...(a.headers ?? {}) });
      res.end(JSON.stringify(a.body ?? { accepted: events.length, rejected: [] }));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1/events`;
  return { url, stored, server, get requests() { return requests; }, get maxBody() { return maxBody; }, keys };
}
let seq = 0;
const mk = (n: number, pad = 0): Ev[] => Array.from({ length: n }, () => ({ type: 'tool.end', spanId: (seq++).toString(16).padStart(16, '0'), projectId: 'pa', ...(pad ? { pad: 'x'.repeat(pad) } : {}) }));
const recSleep = () => { const delays: number[] = []; return { delays, sleep: async (ms: number) => { delays.push(ms); await new Promise((r) => setTimeout(r, 2)); } }; };
const until = async (cond: () => boolean, ms = 4_000) => { const t0 = Date.now(); while (!cond() && Date.now() - t0 < ms) await new Promise((r) => setTimeout(r, 5)); return cond(); };

// T1 5xx (incl. Caddy's 502 while the Console restarts) and network errors: retried; every event stored once
{
  const fc = await fakeConsole(({ n }) => (n <= 3 ? { status: n === 2 ? 502 : 503 } : { status: 200, store: true }));
  const s = recSleep(); const x = consoleExporter({ url: fc.url, key: 'stw_k_s', sleep: s.sleep, flushMs: 10 });
  const ev = mk(450); ev.forEach(x.observe);
  const ok = await until(() => fc.stored.size === 450);
  check('T1 5xx is retried until stored; every event stored once', ok && x.stats().dropped === 0, `stored ${fc.stored.size}/450 requests ${fc.requests} retries ${x.stats().retries} dropped ${x.stats().dropped}`);
  await x.close(200); fc.server.close();
}
// T2 network error (Console down) then back on the same port
{
  const fc = await fakeConsole(() => ({ status: 200, store: true }));
  const port = (fc.server.address() as AddressInfo).port; fc.server.close();
  const s = recSleep(); const x = consoleExporter({ url: fc.url, key: 'k', sleep: s.sleep, flushMs: 10 });
  mk(300).forEach(x.observe);
  await until(() => x.stats().retries >= 3, 2_000);
  const down = x.stats();
  const back = http.createServer(fc.server.listeners('request')[0] as any); await new Promise<void>((r) => back.listen(port, '127.0.0.1', r));
  const ok = await until(() => fc.stored.size === 300);
  check('T2 connection refused keeps the queue; delivered when the Console is back', ok && down.retries >= 3 && x.stats().dropped === 0, `retries while down ${down.retries}; stored ${fc.stored.size}/300`);
  await x.close(200); back.close();
}
// T3 429 with Retry-After honoured; backoff is full jitter capped at 60 s
{
  const fc = await fakeConsole(({ n }) => (n === 1 ? { status: 429, headers: { 'retry-after': '7' } } : n <= 12 ? { status: 503 } : { status: 200, store: true }));
  const s = recSleep(); const x = consoleExporter({ url: fc.url, key: 'k', sleep: s.sleep, random: () => 0.999, flushMs: 10 });
  mk(10).forEach(x.observe);
  await until(() => fc.stored.size === 10);
  const capOk = s.delays.slice(1).every((d) => d <= 60_000) && Math.max(...s.delays.slice(1)) >= 59_000;
  check('T3 Retry-After: 7 waits 7 s', s.delays[0] === 7_000, `first delay ${s.delays[0]}`);
  check('T3 backoff grows 1 s → 60 s and never above 60 s', capOk, `delays ${s.delays.slice(1).join(',')}`);
  await x.close(200); fc.server.close();
}
// T4 401 (key revoked or rotated): keep the queue, retry at the slowest interval, one log line per minute; deliver after the key works
{
  let authOk = false; const logs: string[] = [];
  const fc = await fakeConsole(() => (authOk ? { status: 200, store: true } : { status: 401, body: { type: 'about:blank', title: 'key refused' } }));
  const s = recSleep(); const x = consoleExporter({ url: fc.url, key: 'k', sleep: s.sleep, log: (l) => logs.push(l), flushMs: 10 });
  mk(250).forEach(x.observe);
  await until(() => s.delays.length >= 5, 2_000);
  const during = x.stats();
  authOk = true;
  const ok = await until(() => fc.stored.size === 250);
  check('T4 401 keeps every event and reports authFailing', during.authFailing && during.queued === 250 && during.rejected === 0, JSON.stringify({ authFailing: during.authFailing, queued: during.queued, rejected: during.rejected }));
  check('T4 401 retries at the slowest interval (60 s) and logs at most once a minute', s.delays.slice(0, 5).every((d) => d === 60_000) && logs.length === 1, `delays ${s.delays.slice(0, 5).join(',')} logs ${logs.length}`);
  check('T4 after the key works again every event is stored', ok && !x.stats().authFailing, `stored ${fc.stored.size}/250`);
  await x.close(200); fc.server.close();
}
// T5 413: the batch is split in half until it fits; nothing lost
{
  const fc = await fakeConsole(({ bytes }) => (bytes > 40_000 ? { status: 413 } : { status: 200, store: true }));
  const x = consoleExporter({ url: fc.url, key: 'k', sleep: recSleep().sleep, flushMs: 10 });
  mk(200, 600).forEach(x.observe); // ~130 KB batch
  const ok = await until(() => fc.stored.size === 200);
  check('T5 413 splits the batch and stores everything', ok && x.stats().splits > 0 && x.stats().rejected === 0, `stored ${fc.stored.size}/200 splits ${x.stats().splits} rejected ${x.stats().rejected}`);
  await x.close(200); fc.server.close();
}
// T6 other 4xx (malformed batch): dropped and counted as rejected; the queue moves on
{
  const fc = await fakeConsole(({ n }) => (n === 1 ? { status: 400 } : { status: 200, store: true }));
  const x = consoleExporter({ url: fc.url, key: 'k', batchSize: 50, sleep: recSleep().sleep, flushMs: 10 });
  mk(100).forEach(x.observe);
  const ok = await until(() => fc.stored.size === 50, 1_500);
  check('T6 a 400 batch is dropped as rejected and the next batch still goes', ok && x.stats().rejected === 50 && fc.requests === 2, `stored ${fc.stored.size} rejected ${x.stats().rejected} requests ${fc.requests}`);
  await x.close(200); fc.server.close();
}
// T7 bounded memory: past maxQueue the OLDEST events are dropped and counted
{
  let up = false;
  const fc = await fakeConsole(() => (up ? { status: 200, store: true } : { status: 503 }));
  const x = consoleExporter({ url: fc.url, key: 'k', maxQueue: 1_000, batchSize: 200, sleep: recSleep().sleep, flushMs: 10 });
  const ev = mk(1_300); ev.forEach(x.observe);
  const queuedWhileDown = x.stats().queued;
  up = true;
  await until(() => fc.stored.size >= 1_000);
  const newestKept = ev.slice(-1000).every((e) => fc.stored.has(`${e.spanId}:${e.type}`)); // r2: all of the newest 1,000 (r1 checked the newest 800)
  check('T7 overflow drops the oldest, keeps the newest, counts the drops', x.stats().dropped === 300 && queuedWhileDown === 1_000 && newestKept && fc.stored.size === 1_000,
    `dropped ${x.stats().dropped} stored ${fc.stored.size} newest kept ${newestKept}`);
  await x.close(200); fc.server.close();
}
// T8 a lost ack: the Console stored the batch but the answer never arrived (502 after storing) -> resend changes nothing
{
  const fc = await fakeConsole(({ n }) => (n === 1 ? { status: 502, store: true } : { status: 200, store: true }));
  const x = consoleExporter({ url: fc.url, key: 'k', sleep: recSleep().sleep, flushMs: 10 });
  mk(120).forEach(x.observe);
  await until(() => fc.requests >= 2);
  check('T8 a resent batch after a lost ack is stored once (idempotent server)', fc.stored.size === 120 && fc.requests === 2, `stored ${fc.stored.size} requests ${fc.requests}`);
  await x.close(200); fc.server.close();
}
// T9 batches are cut at 512 KiB, so a 1 MiB server limit is never hit by a normal batch
{
  const fc = await fakeConsole(() => ({ status: 200, store: true }));
  const x = consoleExporter({ url: fc.url, key: 'k', sleep: recSleep().sleep, flushMs: 10 });
  mk(200, 8_000).forEach(x.observe); // ~1.6 MB of events
  await until(() => fc.stored.size === 200);
  check('T9 no request body above 512 KiB + envelope', fc.maxBody <= 512 * 1024 + 512 && fc.stored.size === 200, `max body ${fc.maxBody} B`);
  await x.close(200); fc.server.close();
}
// T10 close() flushes what is queued within its deadline
{
  const fc = await fakeConsole(() => ({ status: 200, store: true }));
  const x = consoleExporter({ url: fc.url, key: 'k', flushMs: 60_000 });
  mk(37).forEach(x.observe);
  await x.close(2_000);
  check('T10 close() flushes a partial batch before the timer', fc.stored.size === 37, `stored ${fc.stored.size}/37`);
  fc.server.close();
}

const failed = results.filter((r) => !r.ok).length;
console.log(`mutation = ${MUT}`);
console.log(`RESULT ${failed === 0 ? 'GREEN' : 'RED'} (${results.length - failed}/${results.length} pass)`);
process.exit(failed === 0 ? 0 : 1);
