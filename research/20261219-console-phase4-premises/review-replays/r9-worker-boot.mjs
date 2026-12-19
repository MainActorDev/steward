// Review replay R9 (diff check of plan r3, K12): how long a REPLACEMENT redaction worker takes to be ready, in the
// image's start shape (`node --import tsx`, inherited by the worker) and with plain type stripping. A terminated worker
// is replaced at once (K12); a batch dispatched to it waits for its boot. The worker imports a real SDK module graph
// (src/telemetry/events.ts and src/provider/types.ts, both erasable) the way the planned worker imports redact.ts.
// Run (cwd = <repo>/console/server): node --import tsx <this file> <repo>   |   node <this file> <repo>
import { Worker } from 'node:worker_threads';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const repo = process.argv[2];
const dir = mkdtempSync(join(tmpdir(), 'r9-'));
const file = join(dir, 'boot-worker.ts');
writeFileSync(file, `import { parentPort } from 'node:worker_threads';
import { TELEMETRY_SCHEMA_VERSION } from ${JSON.stringify(pathToFileURL(join(repo, 'src/telemetry/events.ts')).href)};
import { messageText } from ${JSON.stringify(pathToFileURL(join(repo, 'src/provider/types.ts')).href)};
const v: number = TELEMETRY_SCHEMA_VERSION;
parentPort!.postMessage({ ready: true, v, t: messageText({ content: 'x' }) });
`);
const boot = () => new Promise((resolve, reject) => {
  const t0 = performance.now();
  const w = new Worker(pathToFileURL(file));
  w.once('message', () => { const ms = performance.now() - t0; void w.terminate(); resolve(ms); });
  w.once('error', reject);
});
const times = [];
try { for (let i = 0; i < 6; i++) times.push(await boot()); } catch (e) { console.log(`boot failed: ${e.code ?? e.name}: ${String(e.message).split('\n')[0]}`); process.exit(0); }
const s = [...times].sort((a, b) => a - b);
console.log(`node ${process.version}, execArgv ${JSON.stringify(process.execArgv)}: worker ready in ${times.map((x) => x.toFixed(0)).join(', ')} ms (first is cold; median ${s[3].toFixed(0)} ms)`);
