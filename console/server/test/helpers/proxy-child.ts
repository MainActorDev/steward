/** Child process for the R2 proxy test (§13 done-when 15): runs with `NODE_USE_ENV_PROXY=1` and `HTTPS_PROXY` set
 *  before Node starts. It listens as the proxy recorder on the port the parent named, sends one webhook through
 *  `sendAttempt` (explicit agent + pinned lookup), then a control request on the default agent. Prints one JSON line. */

import https from 'node:https';
import net from 'node:net';
import { sendAttempt } from '../../src/webhooks/send.ts';
import { startReceiver } from './receiver.ts';

const port = Number(process.argv[2]);
const seen: string[] = [];
const rec = net.createServer((s) => { s.once('data', (b) => { seen.push(b.toString('latin1').split('\r\n')[0]!); s.destroy(); }); });
await new Promise<void>((r) => rec.listen(port, '127.0.0.1', r));
const rx = await startReceiver();
let pinnedLookups = 0;
const resolver = rx.send.resolver!;
const result = await sendAttempt(rx.url('/ok/pinned'), {}, '{}', { ...rx.send, resolver: async (h) => { pinnedLookups += 1; return resolver(h); } });
const seenAfterPinned = seen.length;
const control = await new Promise<string>((resolve) => {
  const q = https.request({ hostname: 'hook.test', port: rx.port, path: '/ok/control', method: 'POST', ca: rx.send.ca, timeout: 3_000 }, (r) => { r.resume(); resolve(`HTTP ${r.statusCode}`); });
  q.on('error', (e: NodeJS.ErrnoException) => resolve(`error ${e.code ?? e.message}`));
  q.on('timeout', () => q.destroy(new Error('timeout')));
  q.end('{}');
});
await new Promise((r) => setTimeout(r, 100));
process.stdout.write(`${JSON.stringify({ result, pinnedLookups, seenAfterPinned, seen, control, receiverPaths: rx.got.map((g) => g.path) })}\n`);
await rx.close();
rec.close();
