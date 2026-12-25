/** The OTLP decode worker (stage 9.2, owner ruling): decode (JSON or protobuf, the depth cap) and `mapBatch` off the
 *  request thread, under the pool's per-worker memory limit. Persistent: one job at a time,
 *  → { id, enc, body: Uint8Array, projectId, nowMs } ← { id, ok: true, map } | { id, ok: false, status: 400, message }.
 *  Only the compact `MapResult` crosses back (allow-listed, truncated attributes and the content texts); the decoded
 *  object graph stays here and is garbage. A body that needs more memory than the limit ends this worker
 *  (ERR_WORKER_OUT_OF_MEMORY): the pool answers that request 413 and starts a new worker. Never echoes input.
 *
 *  Loaded through tsx (the pool passes `--import tsx`): unlike the other workers its imports are not all erasable (the
 *  generated protobuf files declare TypeScript enums). */

import { parentPort } from 'node:worker_threads';
import { decodeJson, decodeProto, OtlpBodyError } from './decode-json.ts';
import { mapBatch } from './map.ts';

const port = parentPort;
if (port === null) throw new Error('decode-worker.ts runs as a worker thread');

port.on('message', (m: { id: number; enc: 'json' | 'protobuf'; body: Uint8Array; projectId: string; nowMs: number }) => {
  try {
    const buf = Buffer.from(m.body.buffer, m.body.byteOffset, m.body.byteLength);
    const decoded = m.enc === 'protobuf' ? decodeProto(buf) : decodeJson(buf);
    const map = mapBatch(m.projectId, decoded, new Date(m.nowMs));
    port.postMessage({ id: m.id, ok: true, map });
  } catch (err) {
    if (err instanceof OtlpBodyError) port.postMessage({ id: m.id, ok: false, status: 400, message: err.message });
    else if (err instanceof RangeError || err instanceof SyntaxError) port.postMessage({ id: m.id, ok: false, status: 400, message: 'the body could not be decoded' });
    else port.postMessage({ id: m.id, ok: false, status: 500, message: 'internal error' });
  }
});
