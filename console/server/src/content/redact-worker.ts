/** The redaction worker (phase-4 plan D6, K12, K13): one batch at a time, sent by the scheduler on the main thread
 *  (which keeps every queue, so terminating this worker loses only the batch it is running). Messages:
 *    → { type: 'redact', id, rules, strings }  ← { type: 'done', id, strings, redactions } | { type: 'failed', id }
 *    → { type: 'check', id, rule, limitMs }     ← { type: 'checked', id, result }   (the separate rule-check worker)
 *  On boot it posts { type: 'ready' }. Before each rule it stores the rule's index + 1 in the shared `progress` word
 *  (`workerData.progress`), so a timeout names the rule. Never logs, never echoes text in an error.
 *
 *  ERASABLE TypeScript only (M4): loaded by plain Node type stripping under Vitest and by tsx in the image. */

import { parentPort, workerData } from 'node:worker_threads';
import { checkRule, compileRule, redactString, type WireRule } from './redact.ts';

interface Data { progress: SharedArrayBuffer; crashOn?: string }

const port = parentPort;
if (port === null) throw new Error('redact-worker.ts runs as a worker thread');
const data = workerData as Data;
const progress = new Int32Array(data.progress);

port.on('message', (m: { type: string; id: number; rules?: WireRule[]; strings?: string[]; rule?: WireRule; limitMs?: number }) => {
  if (m.type === 'redact') {
    try {
      const rules = (m.rules ?? []).map(compileRule);
      const out: string[] = [];
      const counts: number[] = [];
      for (const s of m.strings ?? []) {
        // test seam (K12 crash case): a worker that dies mid-batch
        if (data.crashOn !== undefined && s.includes(data.crashOn)) process.exit(3);
        const r = redactString(s, rules, progress);
        out.push(r.text);
        counts.push(r.redactions);
      }
      port.postMessage({ type: 'done', id: m.id, strings: out, redactions: counts });
    } catch {
      port.postMessage({ type: 'failed', id: m.id }); // never the error text: it can quote input
    }
  } else if (m.type === 'check' && m.rule) {
    port.postMessage({ type: 'checked', id: m.id, result: checkRule(m.rule, m.limitMs ?? 200) });
  }
});

port.postMessage({ type: 'ready' });
