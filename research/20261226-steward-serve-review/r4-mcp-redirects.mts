// r4: MCP SDK 1.32.3 (fresh frozen install) streamable HTTP redirects under the default policy: is every hop made
// through the supplied `fetch` (so serve's address guard sees it), and is a cross-origin 307 left unfollowed?
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createServer } from 'node:http';
const out: Record<string, unknown> = { node: process.version, sdk: (await import('@modelcontextprotocol/sdk/package.json', { with: { type: 'json' } })).default.version };
const hits: string[] = [];
const other = createServer((req, res) => { hits.push('other:' + req.url); res.writeHead(500).end(); });
await new Promise<void>((r) => other.listen(0, '127.0.0.1', () => r()));
const otherPort = (other.address() as { port: number }).port;
const srv = createServer((req, res) => {
  hits.push('main:' + req.method + ' ' + req.url);
  if (req.url === '/same') { res.writeHead(307, { location: '/private-hop' }).end(); return; }
  if (req.url === '/cross') { res.writeHead(307, { location: `http://localhost:${otherPort}/x` }).end(); return; }
  res.writeHead(404).end();
});
await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
const port = (srv.address() as { port: number }).port;
for (const path of ['/same', '/cross']) {
  const seen: string[] = [];
  const guarded = (async (u: string | URL, init?: RequestInit) => { seen.push(`${init?.method ?? 'GET'} ${new URL(String(u)).pathname} redirect=${init?.redirect}`); return fetch(u, init); }) as typeof fetch;
  const c = new Client({ name: 'r4', version: '0' });
  try { await c.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}${path}`), { fetch: guarded })); out[path] = 'connected?'; }
  catch (e) { out[path] = { error: (e as Error).message.slice(0, 200), fetchCalls: seen }; }
}
out.serverHits = hits;
srv.close(); other.close();
console.log(JSON.stringify(out, null, 1));
