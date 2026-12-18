// Phase 3 plan r4, finding N1: ONE browser-wide live stream for all projects. A model of the r4 design, not the route.
// Server: GET /api/live (all projects the session can read; events carry the project id), plain HTTP/1.1 (the
// logins-off, no-Caddy install). Client: one Web Lock + one BroadcastChannel named 'steward-live' per browser; the
// leader reads the stream with fetch(); every tab keeps only the events of the project it shows.
//   T10 7 tabs on 7 projects: 1 server stream, tab 6's API call answers, tab 7 loads, each tab gets only its project's events
//   T11 the leader tab closes: another tab takes over, still 1 stream, events keep arriving
//   T12 server-side filter: a session that may read only p0 and p1 gets no event for p2 (the route filters, not the tab)
//   T13 coalescing: 50 publishes for 3 projects within 1 s reach the stream as ≤ 2 messages carrying all 3 projects
// Usage: [CHROME_PATH=…] node live-all-projects-probe.mjs   (prints and writes out/r4-live-all-projects.txt)
import Fastify from 'fastify';
import { chromium } from '@playwright/test';
import { writeFileSync, mkdirSync } from 'node:fs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail) => results.push(`${ok ? 'PASS' : 'FAIL'} ${name} — ${detail}`);

// ---- server: one stream per browser; per stream a pending map flushed at most once per second
const streams = new Map(); // raw → { canRead, pending: Map<projectId, Set|null>, timer, messages }
const app = Fastify();
const CLIENT = `
const ev = []; window.__ev = ev; window.__leader = false;
const project = new URLSearchParams(location.search).get('project');
function parse(block) { const o = {}; for (const l of block.split('\\n')) { const i = l.indexOf(':'); if (i > 0) o[l.slice(0, i)] = l.slice(i + 1).trim(); } return o.event ? o : null; }
async function readStream(url, onEvent) {
  const res = await fetch(url, { headers: { accept: 'text/event-stream' } });
  if (!res.ok) return;
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader(); let buf = '';
  for (;;) { const { value, done } = await reader.read(); if (done) break; buf += value; let i;
    while ((i = buf.indexOf('\\n\\n')) >= 0) { const e = parse(buf.slice(0, i)); buf = buf.slice(i + 2); if (e) onEvent(e); } }
}
const mine = (data) => { const p = JSON.parse(data).projects; if (project in p) ev.push(p[project]); };
const bc = new BroadcastChannel('steward-live');
bc.onmessage = (m) => mine(m.data);
navigator.locks.request('steward-live', async () => { window.__leader = true;
  await readStream('/api/live', (e) => { if (e.event === 'runs') { mine(e.data); bc.postMessage(e.data); } }); });
window.ping = async () => { const ac = new AbortController(); const t = setTimeout(() => ac.abort(), 4000);
  try { await fetch('/api/ping', { signal: ac.signal, cache: 'no-store' }); return 'ok'; } catch { return 'timeout'; } finally { clearTimeout(t); } };
`;
app.get('/p', async (req, reply) => reply.type('text/html').send('<!doctype html><title>p</title><script type="module" src="/p.js"></script>'));
app.get('/p.js', async (req, reply) => reply.type('text/javascript').send(CLIENT));
app.get('/api/ping', async () => ({ ok: true }));
app.get('/api/live', (req, reply) => {
  // the probe's stand-in for "projects this session can read": all, unless ?only=p0,p1 (T12)
  const only = typeof req.query.only === 'string' ? new Set(req.query.only.split(',')) : null;
  reply.hijack();
  const raw = reply.raw;
  raw.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store, no-transform' });
  raw.write('event: hello\ndata: {}\n\n');
  const st = { canRead: (p) => only === null || only.has(p), pending: new Map(), timer: null, messages: 0 };
  streams.set(raw, st);
  const hb = setInterval(() => raw.write(': ping\n\n'), 1000);
  req.raw.on('close', () => { streams.delete(raw); clearInterval(hb); clearTimeout(st.timer); });
});
await app.listen({ host: '127.0.0.1', port: 0 });
const origin = `http://127.0.0.1:${app.server.address().port}`;
let lastFlush = 0;
function flush(raw, st) {
  st.timer = null;
  const projects = {};
  for (const [p, ids] of st.pending) projects[p] = ids === null || ids.size > 100 ? null : [...ids];
  st.pending.clear(); st.messages++; lastFlush = Date.now();
  raw.write(`event: runs\ndata: ${JSON.stringify({ projects })}\n\n`);
}
function publish(projectId, runIds) {
  for (const [raw, st] of streams) {
    if (!st.canRead(projectId)) continue;
    const cur = st.pending.get(projectId) ?? new Set();
    for (const r of runIds) cur.add(r);
    st.pending.set(projectId, cur);
    if (!st.timer) st.timer = setTimeout(() => flush(raw, st), st.sent ? 1000 : 0), st.sent = true;
  }
}

const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
const head = `live-all-projects-probe fastify ${(await import('fastify/package.json', { with: { type: 'json' } })).default.version} chromium ${browser.version()} node ${process.version}`;

// T10 + T11
{
  const ctx = await browser.newContext();
  const pages = [];
  for (let i = 0; i < 6; i++) { const p = await ctx.newPage(); await p.goto(`${origin}/p?project=p${i}`, { waitUntil: 'domcontentloaded', timeout: 8000 }).catch(() => {}); pages.push(p); await sleep(150); }
  await sleep(800);
  const ping6 = await pages[5].evaluate(() => window.ping()).catch(() => 'error');
  const p7 = await ctx.newPage();
  const t0 = Date.now();
  const load7 = await p7.goto(`${origin}/p?project=p6`, { waitUntil: 'domcontentloaded', timeout: 5000 }).then(() => 'loaded').catch(() => 'timeout');
  const loadMs = Date.now() - t0;
  pages.push(p7); await sleep(500);
  const ping7 = await p7.evaluate(() => window.ping()).catch(() => 'error');
  const leaders = (await Promise.all(pages.map((p) => p.evaluate(() => window.__leader)))).filter(Boolean).length;
  publish('p3', ['r-p3']); await sleep(1300); publish('p6', ['r-p6']); await sleep(1300);
  const got = await Promise.all(pages.map((p) => p.evaluate(() => window.__ev.length)));
  const ok = streams.size === 1 && leaders === 1 && ping6 === 'ok' && load7 === 'loaded' && ping7 === 'ok' && got.join(',') === '0,0,0,1,0,0,1';
  check('T10 one lock "steward-live", 7 tabs on 7 projects, HTTP/1.1', ok, `server streams=${streams.size} leaders=${leaders}; tab 6 ping=${ping6}; tab 7 load=${load7} in ${loadMs} ms, ping=${ping7}; events per tab (p0..p6) after publishing p3 and p6 = ${got.join(',')}`);
  const li = (await Promise.all(pages.map((p) => p.evaluate(() => window.__leader)))).indexOf(true);
  await pages[li].close(); await sleep(1200);
  const rest = pages.filter((_, i) => i !== li);
  const leaders2 = (await Promise.all(rest.map((p) => p.evaluate(() => window.__leader)))).filter(Boolean).length;
  const target = rest.find((p) => !p.isClosed());
  const tp = new URL(target.url()).searchParams.get('project');
  const before = await target.evaluate(() => window.__ev.length);
  publish(tp, ['r-after']); await sleep(1300);
  const after = await target.evaluate(() => window.__ev.length);
  check('T11 leader tab closed → another tab leads, 1 stream, events still arrive', streams.size === 1 && leaders2 === 1 && after === before + 1, `closed leader was tab ${li}; streams=${streams.size} leaders=${leaders2}; tab on ${tp} events ${before} → ${after}`);
  await ctx.close(); await sleep(500);
}
// T12 server-side filter (Node client, no browser needed)
{
  const res = await fetch(`${origin}/api/live?only=p0,p1`);
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let text = '';
  const pump = (async () => { for (;;) { const { value, done } = await reader.read(); if (done) break; text += value; } })();
  await sleep(200);
  publish('p2', ['hidden']); await sleep(1200); publish('p1', ['shown']); await sleep(1200);
  await reader.cancel().catch(() => {}); await pump.catch(() => {});
  check('T12 route filters by readable projects: p2 never sent, p1 sent', !text.includes('hidden') && text.includes('shown') && !text.includes('"p2"'), `stream text holds p1=${text.includes('"p1"')} p2=${text.includes('"p2"')}`);
}
// T13 coalescing across projects
{
  const res = await fetch(`${origin}/api/live`);
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let text = '';
  const pump = (async () => { for (;;) { const { value, done } = await reader.read(); if (done) break; text += value; } })();
  await sleep(200);
  for (let i = 0; i < 50; i++) { publish(`p${i % 3}`, [`r${i}`]); await sleep(15); }
  await sleep(1300);
  await reader.cancel().catch(() => {}); await pump.catch(() => {});
  const msgs = text.split('\n\n').filter((b) => b.startsWith('event: runs'));
  const all = msgs.map((m) => Object.keys(JSON.parse(m.split('data: ')[1]).projects)).flat();
  check('T13 50 publishes for 3 projects in ~0.8 s → ≤ 2 messages, all 3 projects carried', msgs.length <= 2 && ['p0', 'p1', 'p2'].every((p) => all.includes(p)), `${msgs.length} messages; projects carried: ${[...new Set(all)].sort().join(',')}`);
}
await browser.close(); await app.close();
const failed = results.filter((r) => r.startsWith('FAIL')).length;
const text = `${head}\n${results.join('\n')}\n${failed === 0 ? 'ALL PASS' : `${failed} FAILED`}\n`;
mkdirSync('out', { recursive: true }); writeFileSync('out/r4-live-all-projects.txt', text); console.log(text);
process.exit(0);
