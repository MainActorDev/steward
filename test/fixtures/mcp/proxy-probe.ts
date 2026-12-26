/** Run by test/mcp-client-http.test.ts in a child process with NODE_USE_ENV_PROXY=1 and HTTP(S)_PROXY set (review L3):
 *  one POST through `pinnedFetch` and, as the control that proves the proxy settings are live in this process, the same
 *  POST through `http.request` with the global agent. Prints both statuses as JSON. */
import http from 'node:http';
import { pinnedFetch } from '../../../src/tools/mcp-client.ts';

const target = process.env['TARGET']!;
const f = pinnedFetch({ requestTimeoutMs: 5_000, streamHeadersTimeoutMs: 5_000 });
const r = await f(target, { method: 'POST', body: '{}' });
await r.text();
const control = await new Promise<number>((resolve, reject) => {
  http.request(target, { method: 'POST' }, (res) => { res.resume(); resolve(res.statusCode ?? 0); }).on('error', reject).end('{}');
});
console.log(JSON.stringify({ pinned: r.status, control }));
