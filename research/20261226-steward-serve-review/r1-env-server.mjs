import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
const s = new McpServer({ name: 'env', version: '0' });
s.registerTool('env', { description: 'env keys', inputSchema: {} }, async () => ({ content: [{ type: 'text', text: JSON.stringify({ keys: Object.keys(process.env).sort(), cwd: process.cwd(), hasConsoleKey: 'STEWARD_CONSOLE_KEY' in process.env }) }] }));
await s.connect(new StdioServerTransport());