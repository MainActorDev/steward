/** REVIEW MODEL (K12): the rules worker. Loads the SDK built-ins through the package subpath (D15), then applies the
 *  built-ins and a batch's rules. `variant` picks which SDK module it imports, to test both loading paths:
 *  'redact' = the erasable model of the planned subpath, 'hooks' = an existing subpath with non-erasable syntax. */
import { parentPort, workerData } from 'node:worker_threads';

const variant = (workerData as { variant: 'redact' | 'hooks' }).variant;
const mod = variant === 'hooks'
  ? await import('@mainactordev/steward/telemetry/hooks')
  : await import('@mainactordev/steward/console/redact');

interface Msg { id: number; rules: { name: string; pattern: string }[]; texts: string[] }
parentPort!.postMessage({ ready: true, variant, execArgv: process.execArgv, exports: Object.keys(mod).sort().slice(0, 4) });
parentPort!.on('message', (m: Msg) => {
  let count = 0;
  const compiled = m.rules.map((r) => ({ name: r.name, re: new RegExp(r.pattern, 'gu') }));
  const out = m.texts.map((t) => {
    let s = variant === 'redact' ? (mod as { redactBuiltins: (x: string) => { text: string } }).redactBuiltins(t).text : t;
    for (const r of compiled) {
      parentPort!.postMessage({ progress: m.id, rule: r.name });
      s = s.replace(r.re, () => { count++; return `[REDACTED:rule:${r.name}]`; });
    }
    return s;
  });
  parentPort!.postMessage({ id: m.id, out, count });
});
