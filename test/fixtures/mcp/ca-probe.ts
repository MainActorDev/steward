/** Run by test/mcp-client-http.test.ts in a child process started with NODE_EXTRA_CA_CERTS (review NL3): an HTTPS server
 *  whose certificate only that environment variable trusts, reached through `pinnedFetch` with an UNRELATED `extraCa`.
 *  Setting `extraCa` must drop nothing Node already trusts. Prints the status, or the error, as JSON. */
import https from 'node:https';
import type { AddressInfo } from 'node:net';
import { readFileSync } from 'node:fs';
import { pinnedFetch } from '../../../src/tools/mcp-client.ts';

const key = readFileSync(process.env['SRV_KEY']!);
const cert = readFileSync(process.env['SRV_CERT']!);
const extra = readFileSync(process.env['EXTRA_CA']!);
const srv = https.createServer({ key, cert }, (_req, res) => { res.writeHead(200).end('ok'); });
await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
const port = (srv.address() as AddressInfo).port;
const f = pinnedFetch({
  resolver: async () => [{ address: '127.0.0.1', family: 4 }], allow: (a) => a === '127.0.0.1',
  extraCa: extra, requestTimeoutMs: 5_000, streamHeadersTimeoutMs: 5_000,
});
try {
  const r = await f(`https://env.test:${port}/`, { method: 'POST', body: '{}' });
  console.log(JSON.stringify({ status: r.status, body: await r.text() }));
} catch (e) {
  console.log(JSON.stringify({ error: (e as Error).message }));
} finally {
  srv.closeAllConnections(); srv.close();
}
