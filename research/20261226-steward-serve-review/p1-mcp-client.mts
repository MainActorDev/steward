// p1: the MCP client already inside the SDK's dependency (@modelcontextprotocol/sdk) can list and call tools over
// stdio and streamable HTTP; what a tool result looks like; what a name collision and a slow tool look like.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { createServer } from 'node:http';
import { z } from 'zod';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const out: Record<string, unknown> = { node: process.version, sdk: (await import('@modelcontextprotocol/sdk/package.json', { with: { type: 'json' } })).default.version };

// a stdio server script (child process)
const serverSrc = join(here, 'p1-stdio-server.mjs');
writeFileSync(serverSrc, `import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
const s = new McpServer({ name: 'probe-stdio', version: '0.0.1' });
s.registerTool('search', { description: 'search docs', inputSchema: { q: z.string() } }, async ({ q }) => ({ content: [{ type: 'text', text: 'found ' + q }] }));
s.registerTool('slow', { description: 'sleeps', inputSchema: { ms: z.number() } }, async ({ ms }) => { await new Promise(r => setTimeout(r, ms)); return { content: [{ type: 'text', text: 'done' }] }; });
s.registerTool('boom', { description: 'fails', inputSchema: {} }, async () => ({ isError: true, content: [{ type: 'text', text: 'it broke' }] }));
await s.connect(new StdioServerTransport());
`);

const t0 = Date.now();
const stdio = new Client({ name: 'steward-serve-probe', version: '0' });
const env = { PATH: process.env.PATH ?? '' }; // explicit env: the child gets only what the config passes (D-trust)
await stdio.connect(new StdioClientTransport({ command: process.execPath, args: [serverSrc], env, cwd: here, stderr: 'pipe' }));
out.stdioConnectMs = Date.now() - t0;
const tl = await stdio.listTools();
out.stdioTools = tl.tools.map((t) => ({ name: t.name, inputSchema: t.inputSchema }));
out.stdioCall = await stdio.callTool({ name: 'search', arguments: { q: 'x' } });
out.stdioErrorTool = await stdio.callTool({ name: 'boom', arguments: {} });
try { await stdio.callTool({ name: 'slow', arguments: { ms: 2000 } }, undefined, { timeout: 300 }); out.slow = 'returned'; }
catch (e) { out.slowTimeout = { cls: (e as Error).constructor.name, code: (e as { code?: unknown }).code, message: (e as Error).message }; }
const ac = new AbortController(); setTimeout(() => ac.abort(), 100);
try { await stdio.callTool({ name: 'slow', arguments: { ms: 2000 } }, undefined, { signal: ac.signal }); }
catch (e) { out.slowAbort = { cls: (e as Error).constructor.name, message: (e as Error).message }; }
try { await stdio.callTool({ name: 'nope', arguments: {} }); out.unknownTool = 'no throw'; }
catch (e) { out.unknownTool = { cls: (e as Error).constructor.name, code: (e as { code?: unknown }).code, message: (e as Error).message }; }

// streamable HTTP server (stateless, the shape mountMcp uses)
const http = createServer(async (req, res) => {
  const s = new McpServer({ name: 'probe-http', version: '0.0.1' });
  s.registerTool('search', { description: 'search tickets', inputSchema: { q: z.string() } }, async ({ q }) => ({ content: [{ type: 'text', text: 'ticket ' + q }] }));
  const tr = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  res.on('close', () => { void tr.close(); void s.close(); });
  await s.connect(tr);
  let body = ''; req.on('data', (c) => { body += c; }); await new Promise((r) => req.on('end', r));
  await tr.handleRequest(req, res, body ? JSON.parse(body) : undefined);
});
await new Promise<void>((r) => http.listen(0, '127.0.0.1', () => r()));
const port = (http.address() as { port: number }).port;
const hc = new Client({ name: 'steward-serve-probe', version: '0' });
await hc.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`), { requestInit: { headers: { authorization: 'Bearer probe' } } }));
const ht = await hc.listTools();
out.httpTools = ht.tools.map((t) => t.name);
out.httpCall = await hc.callTool({ name: 'search', arguments: { q: 'y' } });
// collision: both servers expose `search`
const names = [...tl.tools.map((t) => `docs.${t.name}`), ...ht.tools.map((t) => `tickets.${t.name}`)];
out.collision = { raw: ['search', 'search'], prefixed: names, providerSafe: names.map((n) => /^[a-zA-Z0-9_-]{1,64}$/.test(n)), underscored: names.map((n) => n.replace('.', '__')).map((n) => /^[a-zA-Z0-9_-]{1,64}$/.test(n)) };
await stdio.close(); await hc.close(); http.close();
console.log(JSON.stringify(out, null, 2));
