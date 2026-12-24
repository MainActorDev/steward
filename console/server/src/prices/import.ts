/** Runs one LiteLLM price-file parse in a worker thread (phase-9 plan §6.5, owner's ruling). A worker per import:
 *  imports are rare and admin-only, so a fresh worker (no pool) keeps the code small and a crashed or hung parse
 *  takes nothing else down. At most `MAX_IMPORTS` at once on this instance (each holds up to 32 MiB plus the parsed
 *  copy); a parse that outlives `deadlineMs` is terminated. The body's bytes are transferred, not copied. */

import { Worker } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import type { Pricing } from '@mainactordev/steward/telemetry/pricing';

export const IMPORT_WORKER_FILE = fileURLToPath(new URL('./import-worker.ts', import.meta.url));
export const MAX_IMPORTS = 1;
export const IMPORT_DEADLINE_MS = 30_000;

export type ParseOutcome =
  | { ok: true; table: ReadonlyMap<string, Pricing>; skipped: number }
  | { ok: false; code: 'IMPORT_INVALID' | 'IMPORT_TOO_MANY' | 'IMPORT_BUSY' | 'IMPORT_FAILED' };

let running = 0;

export function parseInWorker(body: Buffer, o: { deadlineMs?: number; workerFile?: string } = {}): Promise<ParseOutcome> {
  if (running >= MAX_IMPORTS) return Promise.resolve({ ok: false, code: 'IMPORT_BUSY' });
  running += 1;
  return new Promise<ParseOutcome>((resolve) => {
    const w = new Worker(o.workerFile ?? IMPORT_WORKER_FILE);
    let done = false;
    const finish = (r: ParseOutcome): void => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      running -= 1;
      void w.terminate();
      resolve(r);
    };
    const timer = setTimeout(() => finish({ ok: false, code: 'IMPORT_FAILED' }), o.deadlineMs ?? IMPORT_DEADLINE_MS);
    timer.unref();
    w.once('message', (m: ParseOutcome) => finish(m.ok ? { ok: true, table: m.table, skipped: m.skipped } : { ok: false, code: m.code }));
    w.once('error', () => finish({ ok: false, code: 'IMPORT_FAILED' }));
    w.once('exit', () => finish({ ok: false, code: 'IMPORT_FAILED' }));
    // copy into a fresh buffer we own, then transfer it (Fastify's buffer may share a pooled ArrayBuffer)
    const owned = new Uint8Array(body.byteLength);
    owned.set(body);
    w.postMessage({ body: owned }, [owned.buffer]);
  });
}
