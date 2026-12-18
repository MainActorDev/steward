// Phase 3 SSE probe: the planned live view (`GET /api/projects/:id/live`) as a model on the repo's locked Fastify,
// with the planned publisher, the 200-stream cap, the session re-check, heartbeats and shutdown. A model of the seam,
// not the seam. Optional: through Caddy 2.11.9 with the repo's Caddyfile shape (`encode zstd gzip` + reverse_proxy).
// Usage: node --import tsx sse-probe.mts [mutation]   mutations: no-close-listener | cap-after-hijack | no-preclose | no-flush-headers | no-no-transform
import { createRequire } from 'node:module';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
const require = createRequire(process.env.REPO_PKG!);
const Fastify = require('fastify') as typeof import('fastify').default;
const mutation = process.argv[2] ?? 'none';
const CADDY = process.env.CADDY_BIN;
const results: string[] = [];
let failed = 0;
const check = (name: string, ok: boolean, detail = ''): void => { results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`); if (!ok) failed++; };

// ---------------------------------------------------------------- the planned publisher (in-process, one instance)
type Sub = { projectId: string; send: (event: string, data: unknown) => void; end: (reason: string) => void };
class Publisher {
  private subs = new Set<Sub>();
  readonly cap: number;
  constructor(cap: number) { this.cap = cap; }
  get open(): number { return this.subs.size; }
  tryAdd(s: Sub): boolean { if (this.subs.size >= this.cap) return false; this.subs.add(s); return true; }
  remove(s: Sub): void { this.subs.delete(s); }
  publishRuns(projectId: string, runIds: string[]): void { for (const s of this.subs) if (s.projectId === projectId) s.send('runs', { runIds }); }
  endAll(reason: string): void { for (const s of [...this.subs]) s.end(reason); }
}

const bootId = Math.random().toString(16).slice(2, 10);
function buildApp(pub: Publisher, sessionOk: () => boolean, heartbeatMs: number) {
  const app = Fastify({ logger: false });
  // stand-in for the app's onRequest session hook: a cookie must be present
  app.addHook('onRequest', async (req, reply) => {
    if (req.url.startsWith('/api/') && !/sess=ok/.test(req.headers.cookie ?? '')) {
      await reply.code(401).type('application/problem+json').send({ status: 401, code: 'UNAUTHENTICATED' });
    }
  });
  if (mutation !== 'no-preclose') app.addHook('preClose', async () => { pub.endAll('shutdown'); });
  app.get<{ Params: { id: string } }>('/api/projects/:id/live', async (req, reply) => {
    let seq = 0;
    let closed = false;
    const raw = reply.raw;
    const sub: Sub = {
      projectId: req.params.id,
      send: (event, data) => { if (!closed) raw.write(`id: ${bootId}-${++seq}\nevent: ${event}\ndata: ${JSON.stringify(data)}\n\n`); },
      end: (reason) => { if (closed) return; sub.send('bye', { reason }); closed = true; pub.remove(sub); clearInterval(hb); raw.end(); },
    };
    if (mutation !== 'cap-after-hijack' && pub.open >= pub.cap) {
      return reply.code(503).header('retry-after', '10').type('application/problem+json').send({ status: 503, code: 'LIVE_STREAMS_FULL' });
    }
    reply.hijack();
    if (mutation === 'cap-after-hijack' && !pub.tryAdd(sub)) { raw.writeHead(503); raw.end(); return; }
    if (mutation !== 'cap-after-hijack') pub.tryAdd(sub);
    raw.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': mutation === 'no-no-transform' ? 'no-store' : 'no-store, no-transform' /* r3 (review L2): no-store like every /api response */, 'x-accel-buffering': 'no', connection: 'keep-alive' });
    if (mutation !== 'no-flush-headers') raw.flushHeaders();
    raw.write(`retry: 3000\n\n`);
    sub.send('hello', { bootId, heartbeatMs, lastEventId: req.headers['last-event-id'] ?? null });
    const hb = setInterval(() => { if (!sessionOk()) { sub.end('signed-out'); return; } if (!closed) raw.write(`: ping\n\n`); }, heartbeatMs);
    if (mutation !== 'no-close-listener') req.raw.on('close', () => { closed = true; pub.remove(sub); clearInterval(hb); });
  });
  return app;
}

// ---------------------------------------------------------------- a tiny SSE client over node:http
interface Client { events: { event: string; data: string; id?: string; at: number }[]; comments: number; status: number; headers: http.IncomingHttpHeaders; close: () => void; ended: Promise<void>; body: string }
function connect(port: number, path: string, cookie = 'sess=ok', lastEventId?: string): Promise<Client> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path, headers: { cookie, accept: 'text/event-stream', 'accept-encoding': 'gzip, zstd', ...(lastEventId ? { 'last-event-id': lastEventId } : {}) } }, (res) => {
      let endResolve!: () => void;
      const c: Client = { events: [], comments: 0, status: res.statusCode ?? 0, headers: res.headers, close: () => req.destroy(), ended: new Promise((r) => { endResolve = r; }), body: '' };
      let buf = '';
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => {
        c.body += chunk; buf += chunk;
        let i: number;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, i); buf = buf.slice(i + 2);
          if (block.startsWith(':')) { c.comments++; continue; }
          const ev: { event: string; data: string; id?: string; at: number } = { event: 'message', data: '', at: Date.now() };
          for (const line of block.split('\n')) {
            const [k, ...v] = line.split(': ');
            if (k === 'event') ev.event = v.join(': '); else if (k === 'data') ev.data = v.join(': '); else if (k === 'id') ev.id = v.join(': ');
          }
          if (ev.data || ev.event !== 'message') c.events.push(ev);
        }
      });
      res.on('end', () => endResolve()); res.on('close', () => endResolve());
      resolve(c);
    });
    req.on('error', reject);
    req.end();
  });
}
const waitFor = async (f: () => boolean, ms = 2000): Promise<boolean> => { const t = Date.now() + ms; while (Date.now() < t) { if (f()) return true; await sleep(10); } return f(); };

// ---------------------------------------------------------------- run
const CAP = 200;
const pub = new Publisher(CAP);
let sessionValid = true;
const app = buildApp(pub, () => sessionValid, 300);
await app.listen({ port: 0, host: '127.0.0.1' });
const port = (app.server.address() as { port: number }).port;

// S1 headers, hello, publish to the right project only, latency
const a = await connect(port, '/api/projects/pa/live');
const b = await connect(port, '/api/projects/pb/live');
await waitFor(() => a.events.length > 0 && b.events.length > 0);
check('S1 200 + text/event-stream + no-transform + no compression', a.status === 200 && /text\/event-stream/.test(String(a.headers['content-type'])) && /no-transform/.test(String(a.headers['cache-control'])) && a.headers['content-encoding'] === undefined, `${a.status} ${a.headers['content-type']} ${a.headers['cache-control']} enc=${a.headers['content-encoding']}`);
check('S1 hello event first, with an id <bootId>-<seq>', a.events[0]?.event === 'hello' && /^[0-9a-f]+-1$/.test(a.events[0]?.id ?? ''), JSON.stringify(a.events[0]));
const t0 = Date.now();
pub.publishRuns('pa', ['r1', 'r2']);
await waitFor(() => a.events.some((e) => e.event === 'runs'));
const got = a.events.find((e) => e.event === 'runs');
check('S1 a publish reaches the project\'s stream', !!got && got.data === '{"runIds":["r1","r2"]}', `${got ? got.at - t0 : -1} ms`);
await sleep(50);
check('S1 another project\'s stream gets nothing', !b.events.some((e) => e.event === 'runs'));
// S5 heartbeat comments
await sleep(700);
check('S5 heartbeat comments arrive (300 ms interval in the probe)', a.comments >= 2, `${a.comments} comments in ~750 ms`);
// S4 no session → 401 before the stream, nothing counted
const before = pub.open;
const n = await connect(port, '/api/projects/pa/live', 'none');
await waitFor(() => n.body.length > 0);
check('S4 no session → 401 problem, no stream counted', n.status === 401 && pub.open === before, `${n.status} open=${pub.open}`);
a.close(); b.close();
await waitFor(() => pub.open === 0);
check('S2 a client disconnect frees its slot', pub.open === 0, `open=${pub.open}`);

// S2 cap: 200 open, the 201st → 503 + Retry-After; one leaves → a new one is accepted; all leave → 0
const many: Client[] = [];
for (let i = 0; i < CAP; i++) many.push(await connect(port, '/api/projects/pa/live'));
await waitFor(() => pub.open === CAP);
const over = await connect(port, '/api/projects/pa/live');
await waitFor(() => over.body.length > 0 || over.status !== 200);
check('S2 the 201st stream → 503 LIVE_STREAMS_FULL + Retry-After', over.status === 503 && over.headers['retry-after'] === '10' && /LIVE_STREAMS_FULL/.test(over.body), `${over.status} retry-after=${over.headers['retry-after']} open=${pub.open}`);
many[0]!.close();
await waitFor(() => pub.open === CAP - 1);
const again = await connect(port, '/api/projects/pa/live');
await waitFor(() => again.events.length > 0);
check('S2 after one leaves, a new stream is accepted', again.status === 200 && pub.open === CAP, `open=${pub.open}`);
for (const c of [...many.slice(1), again]) c.close();
await waitFor(() => pub.open === 0, 3000);
check('S2 all leave → 0 open (no leak)', pub.open === 0, `open=${pub.open}`);

// S7 session revoked → the stream ends at the next heartbeat with bye/signed-out
const s7 = await connect(port, '/api/projects/pa/live');
await waitFor(() => s7.events.length > 0);
sessionValid = false;
const t7 = Date.now();
await Promise.race([s7.ended, sleep(2000)]);
check('S7 a revoked session ends the stream at the next heartbeat (bye signed-out)', s7.events.some((e) => e.event === 'bye' && /signed-out/.test(e.data)), `${Date.now() - t7} ms`);
sessionValid = true;
await waitFor(() => pub.open === 0);

// S6 Last-Event-ID is read; no replay (design: a reconnecting client refetches)
const s6 = await connect(port, '/api/projects/pa/live', 'sess=ok', `${bootId}-41`);
await waitFor(() => s6.events.length > 0);
check('S6 reconnect with Last-Event-ID → hello echoing it, no replayed events', s6.events.length === 1 && s6.events[0]!.event === 'hello' && JSON.parse(s6.events[0]!.data).lastEventId === `${bootId}-41`);

// S8 through Caddy 2.11.9 with `encode zstd gzip` (the repo's Caddyfile shape): is the stream compressed and buffered?
if (CADDY) {
  const caddyPort = 18000 + Math.floor(Math.random() * 1000);
  const cfg = `{\n  admin off\n  auto_https off\n}\n:${caddyPort} {\n  encode zstd gzip\n  reverse_proxy 127.0.0.1:${port} {\n    transport http {\n      read_timeout 0\n      write_timeout 0\n    }\n  }\n}\n`;
  writeFileSync(`${process.env.SCRATCH}/Caddyfile`, cfg);
  const caddy = spawn(CADDY, ['run', '--config', `${process.env.SCRATCH}/Caddyfile`, '--adapter', 'caddyfile'], { stdio: 'ignore' });
  await sleep(1500);
  const c = await connect(caddyPort, '/api/projects/pa/live');
  await waitFor(() => c.events.length > 0 || c.body.length > 0, 3000);
  const t8 = Date.now();
  pub.publishRuns('pa', ['r9']);
  await waitFor(() => c.events.some((e) => e.event === 'runs'), 3000);
  const ev = c.events.find((e) => e.event === 'runs');
  check('S8 via Caddy encode+reverse_proxy: hello arrives', c.events[0]?.event === 'hello', `status ${c.status} enc=${c.headers['content-encoding']} bodyLen=${c.body.length}`);
  check('S8 via Caddy: a published event arrives within 500 ms (not buffered)', !!ev && ev.at - t8 < 500, `${ev ? ev.at - t8 : 'never'} ms, content-encoding=${c.headers['content-encoding']}`);
  c.close();
  caddy.kill('SIGTERM');
}

// S3 shutdown with open streams: app.close() must finish quickly (the 30 s SIGTERM drain must not wait on streams)
const open5: Client[] = [];
for (let i = 0; i < 5; i++) open5.push(await connect(port, '/api/projects/pa/live'));
await waitFor(() => pub.open === 5);
const t3 = Date.now();
const closing = app.close();
const finished = await Promise.race([closing.then(() => true), sleep(5000).then(() => false)]);
await Promise.race([Promise.all(open5.map((c) => c.ended)), sleep(2000)]);
check('S3 app.close() with 5 open streams finishes within 5 s; clients get bye/shutdown', finished && open5.every((c) => c.events.some((e) => e.event === 'bye' && /shutdown/.test(e.data))), `${finished ? Date.now() - t3 + ' ms' : 'still open after 5 s'}`);

mkdirSync('out', { recursive: true });
const text = `sse-probe (mutation: ${mutation}) fastify ${require('fastify/package.json').version} node ${process.version}\n${results.join('\n')}\n${failed === 0 ? 'ALL PASS' : `${failed} FAILED`}\n`;
writeFileSync(`out/${process.env.OUT_PREFIX ?? "sse"}.${mutation}.txt`, text);
console.log(text);
process.exit(0);
