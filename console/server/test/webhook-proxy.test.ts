/** R2 (phase-5 plan D9; §13 done-when 15): with `NODE_USE_ENV_PROXY=1 HTTPS_PROXY=<recorder>` set before Node starts,
 *  a webhook send uses the pinned address and the recorder sees nothing; a control request on the default agent in the
 *  same process does reach the recorder, which proves the proxy env was live. */

import { execFile } from 'node:child_process';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const CHILD = fileURLToPath(new URL('./helpers/proxy-child.ts', import.meta.url));
const SERVER_DIR = fileURLToPath(new URL('../', import.meta.url));

async function freePort(): Promise<number> {
  const s = net.createServer();
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  const p = (s.address() as net.AddressInfo).port;
  await new Promise<void>((r) => s.close(() => r()));
  return p;
}

it('DW 15: the proxy recorder sees nothing from a webhook send; the pinned address is used', async () => {
  const port = await freePort();
  const env = { PATH: process.env['PATH'] ?? '', HOME: process.env['HOME'] ?? '', NODE_USE_ENV_PROXY: '1', HTTPS_PROXY: `http://127.0.0.1:${port}`, https_proxy: `http://127.0.0.1:${port}`, NO_PROXY: '', no_proxy: '' };
  const out = await new Promise<string>((resolve, reject) => execFile(process.execPath, ['--import', 'tsx', CHILD, String(port)], { cwd: SERVER_DIR, env, timeout: 30_000 },
    (err, stdout, stderr) => (err ? reject(new Error(`${err.message}\n${stderr}`)) : resolve(stdout))));
  const r = JSON.parse(out.trim().split('\n').at(-1)!) as { result: unknown; pinnedLookups: number; seenAfterPinned: number; seen: string[]; control: string; receiverPaths: string[] };
  process.stdout.write(`DW 15: ${JSON.stringify(r)}\n`);
  expect(r.result).toEqual({ status: 200, errorClass: null });
  expect(r.pinnedLookups).toBe(1);
  expect(r.seenAfterPinned).toBe(0);
  expect(r.receiverPaths).toContain('/ok/pinned');
  // the control on the default agent went to the proxy: the env was live in the child
  expect(r.seen.some((l) => l.startsWith('CONNECT hook.test:'))).toBe(true);
}, 40_000);
