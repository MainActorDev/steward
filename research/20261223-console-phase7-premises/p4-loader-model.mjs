// p4: a prototype of the 7.1 agent loader (plan §6.2) against a node:http stub of the 7.2 route.
// Proves the loader's state machine, not the build: first start with no Console (fallback / fail loudly),
// ETag revalidation (304 keeps the cached object, no body parsed), Console down after a load (keeps the last
// version), alias moved (new version on the next refresh), a run keeps the version it started with,
// 404 shapes (catch-all NOT_FOUND of an older Console vs ALIAS_NOT_FOUND), 401 keeps the cache.
// Usage: node p4-loader-model.mjs
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';

let alias = { version: 3, config: { systemPrompt: 'You are v3', model: 'm', tools: ['search'], params: {} } };
let mode = 'ok'; // ok | down | old-console | no-alias | bad-key
let hits = { 200: 0, 304: 0 };
const etagOf = (a) => `"${createHash('sha256').update(`${a.version}:${JSON.stringify(a.config)}`).digest('hex').slice(0, 32)}"`;
const srv = createServer((req, res) => {
  if (mode === 'old-console') { res.writeHead(404, { 'content-type': 'application/problem+json' }); return res.end(JSON.stringify({ code: 'NOT_FOUND' })); }
  if (mode === 'no-alias') { res.writeHead(404, { 'content-type': 'application/problem+json' }); return res.end(JSON.stringify({ code: 'ALIAS_NOT_FOUND' })); }
  if (mode === 'bad-key') { res.writeHead(401, { 'content-type': 'application/problem+json' }); return res.end(JSON.stringify({ code: 'KEY_INVALID' })); }
  const et = etagOf(alias);
  if (req.headers['if-none-match'] === et) { hits[304]++; res.writeHead(304, { etag: et }); return res.end(); }
  hits[200]++;
  res.writeHead(200, { etag: et, 'content-type': 'application/json' });
  res.end(JSON.stringify({ agentId: 'bot', alias: 'prod', version: alias.version, config: alias.config }));
});
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}`;
const deadUrl = 'http://127.0.0.1:9'; // nothing listens (discard port)

function loader({ url, fallback, log = (l) => console.log(`   log: ${l}`) }) {
  let cur = null; let etag = null; let lastErr = null; const logged = new Set();
  const once = (k, l) => { if (!logged.has(k)) { logged.add(k); log(l); } };
  async function refresh() {
    try {
      const r = await fetch(`${url()}/v1/agents/bot/aliases/prod`, { headers: { authorization: 'Bearer stw_x_y', ...(etag ? { 'if-none-match': etag } : {}) }, signal: AbortSignal.timeout(2000) });
      if (r.status === 304) { lastErr = null; return 'not-modified'; }
      if (r.status === 200) { const b = await r.json(); cur = { version: String(b.version), config: b.config, source: 'console' }; etag = r.headers.get('etag'); lastErr = null; return 'loaded'; }
      const code = (await r.json().catch(() => ({}))).code ?? `HTTP_${r.status}`;
      lastErr = code; once(code, `agent loader: ${r.status} ${code}${cur ? ', keeping version ' + cur.version : ''}`); return `error ${r.status} ${code}`;
    } catch (e) { lastErr = 'UNREACHABLE'; once('net', `agent loader: Console unreachable${cur ? ', keeping version ' + cur.version : ''}`); return 'unreachable'; }
  }
  return {
    async ready() {
      const r = await refresh();
      if (cur) return cur;
      if (fallback) { cur = { version: 'fallback', config: fallback, source: 'fallback' }; return cur; }
      throw new Error(`agent loader: no version and no fallback (${lastErr})`);
    },
    refresh, current: () => cur,
  };
}

let target = base;
const show = (label, x) => console.log(`${label}: ${x}`);
// 1 first start, Console down, no fallback -> fails loudly
try { await loader({ url: () => deadUrl }).ready(); show('1 first start, Console down, no fallback', 'started (WRONG)'); } catch (e) { show('1 first start, Console down, no fallback', `ready() rejects: ${e.message}`); }
// 2 first start, Console down, with fallback -> fallback
const fb = await loader({ url: () => deadUrl, fallback: { systemPrompt: 'shipped', model: 'm', tools: [], params: {} } }).ready();
show('2 first start, Console down, with fallback', `version=${fb.version} source=${fb.source}`);
// 3 normal load, then revalidation
const L = loader({ url: () => target });
const a = await L.ready(); show('3 load', `version=${a.version} source=${a.source}`);
const runStartVersion = L.current();
for (let i = 0; i < 3; i++) await L.refresh();
show('3 three refreshes, unchanged alias', `200s=${hits[200]} 304s=${hits[304]}, same object kept=${L.current() === runStartVersion}`);
// 4 Console down after a load -> keeps last version
target = deadUrl; show('4 Console down, refresh', `${await L.refresh()}, current version=${L.current().version}`);
// 5 alias moved while down, Console back -> next refresh picks it up; a run that captured v3 keeps v3
alias = { version: 4, config: { ...alias.config, systemPrompt: 'You are v4' } }; target = base;
show('5 alias moved, Console back', `${await L.refresh()}, current version=${L.current().version}, run started on version=${runStartVersion.version}`);
// 6 moved back to v3 -> new ETag (differs from v4's), 200
alias = { version: 3, config: { systemPrompt: 'You are v3', model: 'm', tools: ['search'], params: {} } };
show('6 alias moved back to v3', `${await L.refresh()}, current version=${L.current().version}`);
// 7 an older Console (route missing) vs a missing alias: distinguishable by the problem code
mode = 'old-console';
const L7 = loader({ url: () => base, fallback: { systemPrompt: 'shipped' } }); const v7 = await L7.ready();
show('7 Console without the route (catch-all 404 NOT_FOUND), with fallback', `version=${v7.version}`);
mode = 'no-alias';
try { await loader({ url: () => base }).ready(); } catch (e) { show('7b alias missing, no fallback', `ready() rejects: ${e.message}`); }
// 8 key revoked after a load -> keeps the cache, logs once
mode = 'ok'; const L8 = loader({ url: () => base }); await L8.ready(); mode = 'bad-key';
await L8.refresh(); await L8.refresh();
show('8 key revoked after a load', `current version=${L8.current().version} (logged once)`);
srv.close();
