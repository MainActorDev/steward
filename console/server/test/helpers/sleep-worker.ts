/** A redaction worker for scheduler tests (same protocol as `src/content/redact-worker.ts`): a string
 *  `SLEEP:<ms>` blocks the worker for exactly that long (Atomics.wait), anything else is echoed. Gives the scheduler
 *  tests worker hold times that do not depend on how fast a regular expression runs on a loaded machine.
 *  `SLEEP_WORKER_BOOT_MS` in the environment when the worker is created delays its `ready` (a slow replacement).
 *  ERASABLE TypeScript only (loaded by plain Node type stripping inside a worker). */

import { parentPort } from 'node:worker_threads';

const port = parentPort;
if (port === null) throw new Error('sleep-worker.ts runs as a worker thread');
const cell = new Int32Array(new SharedArrayBuffer(4));

port.on('message', (m: { type: string; id: number; strings?: string[] }) => {
  if (m.type !== 'redact') return;
  for (const s of m.strings ?? []) {
    const ms = /^SLEEP:(\d+)$/.exec(s);
    if (ms) Atomics.wait(cell, 0, 0, Number(ms[1]));
  }
  port.postMessage({ type: 'done', id: m.id, strings: m.strings ?? [], redactions: (m.strings ?? []).map(() => 0) });
});

const boot = Number(process.env['SLEEP_WORKER_BOOT_MS'] ?? 0);
if (boot > 0) Atomics.wait(cell, 0, 0, boot);
port.postMessage({ type: 'ready' });
