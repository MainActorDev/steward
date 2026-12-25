/** A fixed pool of OTLP decode workers (stage 9.2, owner ruling; the price-import worker's pattern). A hostile body
 *  (tiny attributes or arrays nested to the depth cap) blocked the request thread for 2.2 s at 64 MiB, and a 64 MB
 *  protobuf body of nested arrays ran the whole process out of heap (`build-9.2/probe-decode-block.txt`). Here:
 *   - `poolSize()` persistent workers (2, or 1 on a one-core machine), started on first use, each with a memory limit
 *     (`decodeLimitMb`, below) on its own heap;
 *   - one job per worker at a time; a request waits in a queue of at most `QUEUE_MAX` (16); a full queue answers
 *     503 + Retry-After 5 (§6.3), counted for System;
 *   - a worker that runs out of memory answers its request 413 and is replaced; the process keeps running.
 *  The body's bytes are copied once and transferred; only the compact `MapResult` comes back. */

import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import type { MapResult } from './map.ts';

export const DECODE_WORKER_FILE = fileURLToPath(new URL('./decode-worker.ts', import.meta.url));
export const QUEUE_MAX = 16;
export const POOL_MAX = 2;
/** 2, or fewer on a machine with fewer cores */
export const poolSize = (): number => Math.max(1, Math.min(POOL_MAX, availableParallelism()));

/** The heap a LEGITIMATE batch needs (`bench/otlp-legit-heap.ts`: the A12 recording's spans copied to fill the cap;
 *  heap used after decode + map, garbage included): 4 MiB → JSON 49 MB, protobuf 103 MB; 64 MiB → JSON 228 MB,
 *  protobuf 320 MB. Peak(cap) interpolates the protobuf line (the larger) between the two points; the limit is
 *  2 × peak with a floor of 256 MB: 256 MB at the 4 MiB default, 640 MB at 64 MiB. */
export function decodeLimitMb(capBytes: number): number {
  const mib = capBytes / 1_048_576;
  const peak = 103 + ((320 - 103) * (mib - 4)) / 60;
  return Math.max(256, Math.ceil(2 * peak));
}
/** the young generation per worker (V8's default semi-spaces would let one worker's scavenges use more) */
export const YOUNG_MB = 32;

export type DecodeOutcome =
  | { ok: true; map: MapResult }
  | { ok: false; status: 400 | 413 | 500 | 503; code: 'INVALID_BATCH' | 'BODY_TOO_LARGE' | 'INTERNAL' | 'DECODE_BUSY'; message: string };

export interface DecodePoolStats { workers: number; limitMb: number; busy: number; queued: number; queueFull: number; outOfMemory: number }

interface Job { id: number; enc: 'json' | 'protobuf'; body: Uint8Array; projectId: string; nowMs: number; resolve: (o: DecodeOutcome) => void }
interface Slot { w: Worker | null; job: Job | null }

export interface DecodePool { run(enc: 'json' | 'protobuf', body: Buffer, projectId: string, now: Date): Promise<DecodeOutcome>; stats(): DecodePoolStats; close(): Promise<void> }

export function createDecodePool(o: { capBytes: number; size?: number; queueMax?: number; limitMb?: number; workerFile?: string }): DecodePool {
  const size = o.size ?? poolSize();
  const limitMb = o.limitMb ?? decodeLimitMb(o.capBytes);
  const queueMax = o.queueMax ?? QUEUE_MAX;
  const slots: Slot[] = Array.from({ length: size }, () => ({ w: null, job: null }));
  const queue: Job[] = [];
  let nextId = 1;
  let queueFull = 0;
  let outOfMemory = 0;
  let closed = false;

  const fixSha = (map: MapResult): MapResult => {
    // structured clone turns a Buffer into a plain Uint8Array; the writer binds these as bytea
    for (const r of map.rejected) r.sha256 = Buffer.from(r.sha256.buffer, r.sha256.byteOffset, r.sha256.byteLength);
    return map;
  };

  const start = (slot: Slot): Worker => {
    // tsx loads the worker (the Console runs under `node --import tsx`; the generated protobuf files hold TypeScript
    // enums, which plain type stripping refuses), also when the parent was started without it (tests)
    const w = new Worker(o.workerFile ?? DECODE_WORKER_FILE, { execArgv: ['--import', 'tsx'], resourceLimits: { maxOldGenerationSizeMb: limitMb, maxYoungGenerationSizeMb: YOUNG_MB } });
    w.unref();
    w.on('message', (m: { id: number; ok: boolean; map?: MapResult; status?: 400 | 500; message?: string }) => {
      const job = slot.job;
      if (!job || job.id !== m.id) return;
      slot.job = null;
      job.resolve(m.ok ? { ok: true, map: fixSha(m.map!) } : { ok: false, status: m.status!, code: m.status === 400 ? 'INVALID_BATCH' : 'INTERNAL', message: m.message! });
      pump();
    });
    const died = (err: unknown): void => {
      if (slot.w !== w) return;
      slot.w = null;
      const job = slot.job;
      slot.job = null;
      const oom = (err as { code?: unknown } | undefined)?.code === 'ERR_WORKER_OUT_OF_MEMORY';
      if (oom) outOfMemory += 1;
      job?.resolve(oom
        ? { ok: false, status: 413, code: 'BODY_TOO_LARGE', message: 'the body decodes to more than this Console accepts' }
        : { ok: false, status: 500, code: 'INTERNAL', message: 'internal error' });
      pump();
    };
    w.on('error', died);
    w.on('exit', () => died(undefined));
    slot.w = w;
    return w;
  };

  const pump = (): void => {
    if (closed) return;
    for (const slot of slots) {
      if (slot.job !== null) continue;
      const job = queue.shift();
      if (!job) return;
      slot.job = job;
      const w = slot.w ?? start(slot);
      w.postMessage({ id: job.id, enc: job.enc, body: job.body, projectId: job.projectId, nowMs: job.nowMs }, [job.body.buffer as ArrayBuffer]);
    }
  };

  return {
    run(enc, body, projectId, now) {
      if (closed) return Promise.resolve({ ok: false, status: 503, code: 'DECODE_BUSY', message: 'the Console is shutting down; retry' });
      const busy = slots.filter((s) => s.job !== null).length;
      if (busy === slots.length && queue.length >= queueMax) {
        queueFull += 1;
        return Promise.resolve({ ok: false, status: 503, code: 'DECODE_BUSY', message: 'too many batches are being decoded; retry' });
      }
      return new Promise<DecodeOutcome>((resolve) => {
        // copy into a buffer we own, then transfer it (Fastify's buffer may share a pooled ArrayBuffer)
        const owned = new Uint8Array(body.byteLength);
        owned.set(body);
        queue.push({ id: nextId++, enc, body: owned, projectId, nowMs: now.getTime(), resolve });
        pump();
      });
    },
    stats: () => ({ workers: size, limitMb, busy: slots.filter((s) => s.job !== null).length, queued: queue.length, queueFull, outOfMemory }),
    async close() {
      closed = true;
      for (const j of queue.splice(0)) j.resolve({ ok: false, status: 503, code: 'DECODE_BUSY', message: 'the Console is shutting down; retry' });
      await Promise.all(slots.map(async (s) => { const w = s.w; s.w = null; if (w) await w.terminate(); }));
    },
  };
}
