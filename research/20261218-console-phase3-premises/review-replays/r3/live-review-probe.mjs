// r3 diff-check replay (reviewer): what P26 as WRITTEN does, and the leaner alternative.
//   T6 P26's lock name is per project (`steward-live:<projectId>`): 7 tabs on 7 different projects over HTTP/1.1
//      (logins off, no Caddy) — how many streams, does tab 7 load?
//   T7 visibility in this browser: does a background tab of one window report `hidden`? (needed by the leaner
//      alternative "one fetch stream per VISIBLE tab, closed on hidden, refetch on visible")
//   T8 (dropped: headless reports every tab visible, see T7; the alternative is not measurable here)
//   T9 the leader frozen (CDP Page.setWebLifecycleState frozen, what Chrome does to some background tabs): do the
//      other tabs still get events, and does another tab take over?
// Usage: [CHROME_PATH=…] node live-review-probe.mjs   (prints and writes out/live-review.txt)
import Fastify from 'fastify';
import { chromium } from '@playwright/test';
import { writeFileSync, mkdirSync } from 'node:fs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const lines = [];
const log = (s) => { lines.push(s); console.log(s); };

const streams = new Map(); // raw → project
const app = Fastify();
const CLIENT = `
const ev = []; window.__ev = ev; window.__leader = false;
const project = new URLSearchParams(location.search).get('project') ?? 'p0';
const mode = new URLSearchParams(location.search).get('mode');
function parse(block) { const o = {}; for (const l of block.split('\\n')) { const i = l.indexOf(':'); if (i > 0) o[l.slice(0, i)] = l.slice(i + 1).trim(); } return o.event ? o : null; }
async function readStream(url, onEvent, signal) {
  const res = await fetch(url, { headers: { accept: 'text/event-stream' }, signal });
  if (!res.ok) return;
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader(); let buf = '';
  for (;;) { const { value, done } = await reader.read(); if (done) break; buf += value; let i;
    while ((i = buf.indexOf('\\n\\n')) >= 0) { const e = parse(buf.slice(0, i)); buf = buf.slice(i + 2); if (e) onEvent(e); } }
}
if (mode === 'shared-per-project') {
  const bc = new BroadcastChannel('steward-live:' + project);
  bc.onmessage = (m) => ev.push(m.data);
  navigator.locks.request('steward-live:' + project, async () => { window.__leader = true;
    await readStream('/api/live?project=' + project, (e) => { if (e.event === 'runs') { ev.push(e.data); bc.postMessage(e.data); } }); });
}
if (mode === 'visible-only') {
  let ac = null;
  const open = () => { if (ac) return; ac = new AbortController(); readStream('/api/live?project=' + project, (e) => { if (e.event === 'runs') ev.push(e.data); }, ac.signal).catch(() => {}); };
  const close = () => { ac?.abort(); ac = null; };
  const sync = () => (document.visibilityState === 'visible' ? open() : close());
  document.addEventListener('visibilitychange', sync); sync();
}
window.vis = () => document.visibilityState;
window.ping = async () => { const ac = new AbortController(); const t = setTimeout(() => ac.abort(), 4000);
  try { await fetch('/api/ping', { signal: ac.signal, cache: 'no-store' }); return 'ok'; } catch { return 'timeout'; } finally { clearTimeout(t); } };
`;
app.get('/p', async (req, reply) => reply.type('text/html').send('<!doctype html><title>p</title><script type="module" src="/p.js"></script>'));
app.get('/p.js', async (req, reply) => reply.type('text/javascript').send(CLIENT));
app.get('/api/ping', async () => ({ ok: true }));
app.get('/api/live', (req, reply) => {
  reply.hijack();
  const raw = reply.raw;
  raw.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store, no-transform' });
  raw.write('event: hello\ndata: {}\n\n');
  streams.set(raw, req.query.project);
  const hb = setInterval(() => raw.write(': ping\n\n'), 1000);
  req.raw.on('close', () => { streams.delete(raw); clearInterval(hb); });
});
await app.listen({ host: '127.0.0.1', port: 0 });
const origin = `http://127.0.0.1:${app.server.address().port}`;
const publish = (project, data) => { for (const [s, p] of streams) if (p === project) s.write(`event: runs\ndata: ${data}\n\n`); };

const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
log(`live-review-probe fastify ${(await import('fastify/package.json', { with: { type: 'json' } })).default.version} chromium ${browser.version()} node ${process.version}`);

// T6
{
  const ctx = await browser.newContext();
  const pages = [];
  for (let i = 0; i < 6; i++) { const p = await ctx.newPage(); await p.goto(`${origin}/p?mode=shared-per-project&project=p${i}`, { waitUntil: 'domcontentloaded', timeout: 8000 }).catch(() => {}); pages.push(p); await sleep(150); }
  await sleep(800);
  const ping6 = await pages[5].evaluate(() => window.ping()).catch(() => 'error');
  const p7 = await ctx.newPage();
  const t0 = Date.now();
  const load7 = await p7.goto(`${origin}/p?mode=shared-per-project&project=p6`, { waitUntil: 'domcontentloaded', timeout: 5000 }).then(() => 'loaded').catch(() => 'timeout');
  log(`${ping6 === 'timeout' || load7 === 'timeout' ? 'HANG' : 'OK  '} T6 P26 as written (lock per project), 7 tabs on 7 projects, HTTP/1.1 — streams=${streams.size}; tab 6 ping: ${ping6}; tab 7 page load: ${load7} after ${Date.now() - t0} ms`);
  await ctx.close(); await sleep(500);
}
// T7
{
  const ctx = await browser.newContext();
  const a = await ctx.newPage(); await a.goto(`${origin}/p?mode=none`);
  const b = await ctx.newPage(); await b.goto(`${origin}/p?mode=none`);
  const before = [await a.evaluate(() => window.vis()), await b.evaluate(() => window.vis())];
  await a.bringToFront(); await sleep(200);
  const after = [await a.evaluate(() => window.vis()), await b.evaluate(() => window.vis())];
  log(`INFO T7 visibilityState of two tabs in one context (${process.env.CHROME_PATH ? 'headless shell' : 'default'}): after opening b: a=${before[0]} b=${before[1]}; after a.bringToFront(): a=${after[0]} b=${after[1]}`);
  await ctx.close();
}
// T8 dropped: T7 shows headless Chromium reports every tab visible, so a visible-only client cannot be modelled here
// T9
{
  const ctx = await browser.newContext();
  const pages = [];
  for (let i = 0; i < 3; i++) { const p = await ctx.newPage(); await p.goto(`${origin}/p?mode=shared-per-project&project=p0`, { waitUntil: 'domcontentloaded' }); pages.push(p); await sleep(150); }
  await sleep(800);
  const li = (await Promise.all(pages.map((p) => p.evaluate(() => window.__leader)))).indexOf(true);
  const cdp = await ctx.newCDPSession(pages[li]);
  await cdp.send('Page.setWebLifecycleState', { state: 'frozen' });
  await sleep(300);
  publish('p0', '{"runIds":["f1"]}'); await sleep(1500);
  const others = pages.filter((_, i) => i !== li);
  const got = await Promise.all(others.map((p) => p.evaluate(() => window.__ev.length)));
  const leaders = (await Promise.all(others.map((p) => p.evaluate(() => window.__leader)))).filter(Boolean).length;
  log(`INFO T9 leader tab frozen (Page.setWebLifecycleState frozen) — server streams=${streams.size}; events received by the 2 other tabs=${got.join(',')}; another leader elected=${leaders}`);
  await cdp.send('Page.setWebLifecycleState', { state: 'active' });
  await ctx.close();
}
await browser.close(); await app.close();
mkdirSync('out', { recursive: true });
writeFileSync('out/live-review.txt', lines.join('\n') + '\n');
process.exit(0);
