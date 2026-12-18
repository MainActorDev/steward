// Phase 3 plan r3, review finding M5: what a browser tab can do with the live view.
// A Fastify 5 server (HTTP/1.1, like a logins-off install without Caddy) and the same server behind Caddy 2.11.9 with
// `tls internal` (HTTP/2, like the Compose install). Chromium opens 7 tabs of one profile and checks:
//   T1 one EventSource per tab over HTTP/1.1: does tab 7's ordinary API call hang (6 connections per host)?
//   T2 one shared stream per browser (Web Locks leader + BroadcastChannel, fetch-read) over HTTP/1.1: 1 stream, no hang,
//      every tab gets the event, and a new leader takes over when the leader tab closes;
//   T3 one EventSource per tab over HTTP/2 through Caddy: no hang;
//   T4 EventSource after the server ends a 200 stream (`bye`): does the browser reconnect by itself?
//   T5 refusals: what EventSource exposes for 401 / 503 + Retry-After, and what a fetch-read stream exposes.
// Usage: CADDY_BIN=… SCRATCH=… [CHROME_PATH=…] node live-browser-probe.mjs
import Fastify from 'fastify';
import { chromium } from '@playwright/test';
import { spawn } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail) => { results.push(`${ok ? 'PASS' : 'FAIL'} ${name} — ${detail}`); };
const note = (name, detail) => { results.push(`INFO ${name} — ${detail}`); };

// ---- server
const streams = new Set();
let liveOpens = 0, byeOpens = 0;
const app = Fastify();
const CLIENT = `
const ev = []; window.__ev = ev; window.__leader = false;
function parse(block) { const o = {}; for (const l of block.split('\\n')) { const i = l.indexOf(':'); if (i > 0) o[l.slice(0, i)] = l.slice(i + 1).trim(); } return o.event ? o : null; }
async function readStream(url, onEvent) {
  const res = await fetch(url, { headers: { accept: 'text/event-stream' } });
  window.__status = res.status; window.__retryAfter = res.headers.get('retry-after');
  if (!res.ok) return;
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader(); let buf = '';
  for (;;) { const { value, done } = await reader.read(); if (done) break; buf += value; let i;
    while ((i = buf.indexOf('\\n\\n')) >= 0) { const e = parse(buf.slice(0, i)); buf = buf.slice(i + 2); if (e) onEvent(e); } }
}
const mode = new URLSearchParams(location.search).get('mode');
if (mode === 'es') { const es = new EventSource('/api/live'); es.addEventListener('runs', (e) => ev.push(e.data)); }
if (mode === 'shared') {
  const bc = new BroadcastChannel('steward-live');
  bc.onmessage = (m) => ev.push(m.data);
  navigator.locks.request('steward-live', async () => { window.__leader = true;
    await readStream('/api/live', (e) => { if (e.event === 'runs') { ev.push(e.data); bc.postMessage(e.data); } }); });
}
if (mode === 'es-bye') { const es = new EventSource('/api/livebye'); window.__es = es; }
if (mode === 'es-401' || mode === 'es-503') { const es = new EventSource('/api/live' + mode.slice(3));
  es.onerror = (e) => { window.__esError = { readyState: es.readyState, keys: Object.keys(e).join(','), type: e.type }; }; }
if (mode === 'fetch-401' || mode === 'fetch-503') readStream('/api/live' + mode.slice(6), () => {});
window.ping = async () => { const ac = new AbortController(); const t = setTimeout(() => ac.abort(), 4000);
  try { await fetch('/api/ping', { signal: ac.signal, cache: 'no-store' }); return 'ok'; } catch { return 'timeout'; } finally { clearTimeout(t); } };
`;
app.get('/p', async (req, reply) => reply.type('text/html').send('<!doctype html><title>p</title><script type="module" src="/p.js"></script>'));
app.get('/p.js', async (req, reply) => reply.type('text/javascript').send(CLIENT));
app.get('/api/ping', async () => ({ ok: true }));
app.get('/api/live', (req, reply) => {
  reply.hijack(); liveOpens++;
  const raw = reply.raw;
  raw.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store, no-transform' });
  raw.write('retry: 3000\n\nevent: hello\ndata: {}\n\n');
  streams.add(raw);
  const hb = setInterval(() => raw.write(': ping\n\n'), 1000);
  req.raw.on('close', () => { streams.delete(raw); clearInterval(hb); });
});
app.get('/api/livebye', (req, reply) => {
  reply.hijack(); byeOpens++;
  reply.raw.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store, no-transform' });
  reply.raw.end('retry: 1000\n\nevent: hello\ndata: {}\n\nevent: bye\ndata: {"reason":"signed-out"}\n\n');
});
app.get('/api/live401', async (req, reply) => reply.code(401).type('application/problem+json').send({ status: 401, code: 'UNAUTHENTICATED' }));
app.get('/api/live503', async (req, reply) => reply.code(503).header('retry-after', '10').type('application/problem+json').send({ status: 503, code: 'LIVE_STREAMS_FULL' }));
await app.listen({ host: '127.0.0.1', port: 0 });
const port = app.server.address().port;
const publish = (data) => { for (const s of streams) s.write(`event: runs\ndata: ${data}\n\n`); };

// ---- Caddy with tls internal (HTTP/2)
const caddyPort = 19000 + Math.floor(Math.random() * 900);
const cfg = `{\n  admin off\n  skip_install_trust\n  storage file_system ${process.env.SCRATCH}/caddy-data\n}\nhttps://localhost:${caddyPort} {\n  tls internal\n  encode zstd gzip\n  reverse_proxy 127.0.0.1:${port} {\n    flush_interval -1\n  }\n}\n`;
writeFileSync(`${process.env.SCRATCH}/Caddyfile.h2`, cfg);
const caddy = spawn(process.env.CADDY_BIN, ['run', '--config', `${process.env.SCRATCH}/Caddyfile.h2`, '--adapter', 'caddyfile'], { stdio: 'ignore' });
await sleep(2500);

const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
const browserVersion = browser.version();
async function tabs(origin, mode, n) {
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true });
  const pages = [];
  for (let i = 0; i < n; i++) { const p = await ctx.newPage(); await p.goto(`${origin}/p?mode=${mode}`, { waitUntil: 'domcontentloaded', timeout: 8000 }).catch(() => {}); pages.push(p); await sleep(150); }
  return { ctx, pages };
}

// T1
{
  const before = streams.size;
  const { ctx, pages } = await tabs(`http://127.0.0.1:${port}`, 'es', 6);
  await sleep(800);
  const open = streams.size - before;
  const ping6 = await pages[5].evaluate(() => window.ping()).catch((e) => `error ${e.message.split('\n')[0]}`);
  const p7 = await ctx.newPage();
  const t0 = Date.now();
  const load7 = await p7.goto(`http://127.0.0.1:${port}/p?mode=es`, { waitUntil: 'domcontentloaded', timeout: 5000 }).then(() => 'loaded').catch(() => 'timeout');
  check('T1 HTTP/1.1, one EventSource per tab: tab 6 API call and tab 7 page load', ping6 === 'timeout' && load7 === 'timeout', `${open} streams open; tab 6 ping: ${ping6}; tab 7 page load: ${load7} after ${Date.now() - t0} ms (PASS = the hang the review predicts is reproduced)`);
  await ctx.close(); await sleep(500);
}
// T2
{
  const { ctx, pages } = await tabs(`http://127.0.0.1:${port}`, 'shared', 7);
  await sleep(800);
  const leaders = (await Promise.all(pages.map((p) => p.evaluate(() => window.__leader)))).filter(Boolean).length;
  const ping7 = await pages[6].evaluate(() => window.ping());
  publish('{"runIds":["r1"]}'); await sleep(500);
  const got = await Promise.all(pages.map((p) => p.evaluate(() => window.__ev.length)));
  check('T2 HTTP/1.1, one shared stream (Web Locks + BroadcastChannel), 7 tabs', streams.size === 1 && leaders === 1 && ping7 === 'ok' && got.every((n) => n === 1), `streams=${streams.size} leaders=${leaders} tab 7 ping=${ping7} events per tab=${got.join(',')}`);
  const leaderIdx = (await Promise.all(pages.map((p) => p.evaluate(() => window.__leader)))).indexOf(true);
  await pages[leaderIdx].close(); await sleep(1200);
  const rest = pages.filter((_, i) => i !== leaderIdx);
  const leaders2 = (await Promise.all(rest.map((p) => p.evaluate(() => window.__leader)))).filter(Boolean).length;
  publish('{"runIds":["r2"]}'); await sleep(500);
  const got2 = await Promise.all(rest.map((p) => p.evaluate(() => window.__ev.length)));
  check('T2b leader tab closed → another tab takes over', streams.size === 1 && leaders2 === 1 && got2.every((n) => n === 2), `streams=${streams.size} leaders=${leaders2} events per tab=${got2.join(',')}`);
  await ctx.close(); await sleep(500);
}
// T3
{
  const before = streams.size;
  const { ctx, pages } = await tabs(`https://localhost:${caddyPort}`, 'es', 7);
  await sleep(1000);
  const proto = await pages[0].evaluate(() => performance.getEntriesByType('navigation')[0]?.nextHopProtocol).catch(() => '?');
  const ping7 = await pages[6].evaluate(() => window.ping()).catch((e) => `error ${e.message.split('\n')[0]}`);
  publish('{"runIds":["r3"]}'); await sleep(700);
  const got = await Promise.all(pages.map((p) => p.evaluate(() => window.__ev.length).catch(() => -1)));
  check('T3 HTTP/2 through Caddy, one EventSource per tab, 7 tabs', proto === 'h2' && ping7 === 'ok' && got.every((n) => n === 1), `protocol=${proto} streams=${streams.size - before} tab 7 ping=${ping7} events per tab=${got.join(',')}`);
  await ctx.close(); await sleep(500);
}
// T4
{
  const b0 = byeOpens;
  const { ctx } = await tabs(`http://127.0.0.1:${port}`, 'es-bye', 1);
  await sleep(4500);
  check('T4 EventSource after the server ends a 200 stream with `bye`: reconnects by itself', byeOpens - b0 >= 3, `${byeOpens - b0} connections in 4.5 s with retry: 1000 (the app must call close() on bye)`);
  await ctx.close();
}
// T5
{
  for (const code of ['401', '503']) {
    const { ctx, pages } = await tabs(`http://127.0.0.1:${port}`, `es-${code}`, 1);
    await sleep(800);
    const e = await pages[0].evaluate(() => window.__esError);
    note(`T5 EventSource on ${code}`, `error event: ${JSON.stringify(e)} (readyState 2 = CLOSED; no status, no headers)`);
    await ctx.close();
    const f = await tabs(`http://127.0.0.1:${port}`, `fetch-${code}`, 1);
    await sleep(800);
    const st = await f.pages[0].evaluate(() => ({ status: window.__status, retryAfter: window.__retryAfter }));
    check(`T5 fetch-read stream on ${code}: status and Retry-After visible`, st.status === Number(code) && (code === '401' || st.retryAfter === '10'), JSON.stringify(st));
    await f.ctx.close();
  }
}

await browser.close();
caddy.kill();
await app.close().catch(() => {});
const failed = results.filter((r) => r.startsWith('FAIL')).length;
const text = `live-browser-probe fastify ${(await import('fastify/package.json', { with: { type: 'json' } })).default.version} chromium ${browserVersion} node ${process.version}\n${results.join('\n')}\n${failed === 0 ? 'ALL PASS' : `${failed} FAILED`}\n`;
mkdirSync('out', { recursive: true });
writeFileSync('out/r3-live-browser.txt', text);
console.log(text);
process.exit(0);
