import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
const s = new McpServer({ name: 'probe-stdio', version: '0.0.1' });
s.registerTool('search', { description: 'search docs', inputSchema: { q: z.string() } }, async ({ q }) => ({ content: [{ type: 'text', text: 'found ' + q }] }));
s.registerTool('slow', { description: 'sleeps', inputSchema: { ms: z.number() } }, async ({ ms }) => { await new Promise(r => setTimeout(r, ms)); return { content: [{ type: 'text', text: 'done' }] }; });
s.registerTool('boom', { description: 'fails', inputSchema: {} }, async () => ({ isError: true, content: [{ type: 'text', text: 'it broke' }] }));
await s.connect(new StdioServerTransport());
