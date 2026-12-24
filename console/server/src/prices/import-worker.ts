/** The price-import parse worker (phase-9 plan §6.5 r3 V13, the owner's ruling: off the main thread). One message per
 *  worker: → { body: Uint8Array } ← { ok: true, table: Map, skipped } | { ok: false, code }. `JSON.parse` of a hostile
 *  32 MiB body of tiny keys takes ~0.8 s and the parser's key list ~0.4 s (§6.5 timings), so both run here, never on
 *  the request thread. Never echoes input in an answer.
 *
 *  ERASABLE TypeScript only: loaded by plain Node type stripping under Vitest and by tsx in the image (the redaction
 *  worker's pattern); the parser comes through the SDK subpath, never restated. */

import { parentPort } from 'node:worker_threads';
import { LiteLLMImportError, parseLiteLLMPrices } from '@mainactordev/steward/telemetry/pricing';

const port = parentPort;
if (port === null) throw new Error('import-worker.ts runs as a worker thread');

port.once('message', (m: { body: Uint8Array }) => {
  let json: unknown;
  try {
    json = JSON.parse(Buffer.from(m.body.buffer, m.body.byteOffset, m.body.byteLength).toString('utf8'));
  } catch {
    port.postMessage({ ok: false, code: 'IMPORT_INVALID' });
    return;
  }
  try {
    const r = parseLiteLLMPrices(json);
    port.postMessage({ ok: true, table: r.table, skipped: r.skipped });
  } catch (err) {
    port.postMessage({ ok: false, code: err instanceof LiteLLMImportError ? err.code : 'IMPORT_INVALID' });
  }
});
