// Probe: does async crypto.argon2 run off the event loop? Uses monitorEventLoopDelay and keeps
// measuring for 300 ms after the work so a blocked loop is captured too.
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { monitorEventLoopDelay, performance } from 'node:perf_hooks';
const argon2 = promisify(crypto.argon2);
const P = { memory: 19456, passes: 2, parallelism: 1, tagLength: 32 };
const one = (sync) => sync
  ? Promise.resolve(crypto.argon2Sync('argon2id', { message: 'pw-xxxxxxxxxxxx', nonce: crypto.randomBytes(16), ...P }))
  : argon2('argon2id', { message: 'pw-xxxxxxxxxxxx', nonce: crypto.randomBytes(16), ...P });
async function measure(label, n, sync) {
  const h = monitorEventLoopDelay({ resolution: 5 }); h.enable();
  // a probe timer that records the gap between ticks
  let maxGap = 0; let last = performance.now();
  const t = setInterval(() => { const x = performance.now(); maxGap = Math.max(maxGap, x - last); last = x; }, 5);
  await new Promise((r) => setTimeout(r, 50));
  const t0 = performance.now();
  await Promise.all(Array.from({ length: n }, () => one(sync)));
  const wall = performance.now() - t0;
  await new Promise((r) => setTimeout(r, 300));
  clearInterval(t); h.disable();
  console.log(`${label}: n=${n} wall ${wall.toFixed(0)} ms; max timer gap ${maxGap.toFixed(0)} ms; eld max ${(h.max / 1e6).toFixed(0)} ms p99 ${(h.percentile(99) / 1e6).toFixed(0)} ms`);
}
console.log(`node ${process.version} UV_THREADPOOL_SIZE=${process.env.UV_THREADPOOL_SIZE ?? '(default 4)'}`);
await one(false); // warm up
await measure('async x1', 1, false);
await measure('async x4', 4, false);
await measure('async x8', 8, false);
await measure('sync  x1', 1, true);
await measure('sync  x8', 8, true);
