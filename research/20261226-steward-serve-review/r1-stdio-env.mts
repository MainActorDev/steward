// r1: what env a stdio MCP child really gets when the client passes an explicit env (D8 claim: "listed + PATH only")
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path'; import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const srv = join(here, 'r1-env-server.mjs');
writeFileSync(srv, `import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
const s = new McpServer({ name: 'env', version: '0' });
s.registerTool('env', { description: 'env keys', inputSchema: {} }, async () => ({ content: [{ type: 'text', text: JSON.stringify({ keys: Object.keys(process.env).sort(), cwd: process.cwd(), hasConsoleKey: 'STEWARD_CONSOLE_KEY' in process.env }) }] }));
await s.connect(new StdioServerTransport());`);
process.env.STEWARD_CONSOLE_KEY = 'planted-console-key';
const out: Record<string, unknown> = { node: process.version };
for (const [label, env] of [['explicit {PATH}', { PATH: process.env.PATH ?? '' }], ['explicit {PATH, HOME:undefined,...}', { PATH: process.env.PATH ?? '', HOME: undefined, LOGNAME: undefined, SHELL: undefined, TERM: undefined, USER: undefined }]] as const) {
  const c = new Client({ name: 'r1', version: '0' });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [srv], env: env as Record<string, string>, cwd: here, stderr: 'pipe' }));
  const r = await c.callTool({ name: 'env', arguments: {} });
  out[label] = JSON.parse((r.content as { text: string }[])[0]!.text);
  await c.close();
}
console.log(JSON.stringify(out, null, 1));
