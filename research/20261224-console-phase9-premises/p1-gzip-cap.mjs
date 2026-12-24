// p1: streaming inflate with a byte cap (zip-bomb guard) vs zlib maxOutputLength
import zlib from 'node:zlib';
const CAP = 1024 * 1024;
const bomb = zlib.gzipSync(Buffer.alloc(200 * 1024 * 1024, 0x20)); // 200 MiB of spaces
console.log('node', process.version, 'bomb compressed bytes', bomb.length);
let t = performance.now();
try { zlib.gunzipSync(bomb, { maxOutputLength: CAP }); console.log('sync: no error (BAD)'); }
catch (e) { console.log('sync maxOutputLength ->', e.code, 'ms', (performance.now() - t).toFixed(1)); }
t = performance.now();
await new Promise((res) => {
  const g = zlib.createGunzip(); let n = 0; let stopped = false;
  g.on('data', (c) => { n += c.length; if (n > CAP && !stopped) { stopped = true; g.destroy(); console.log('stream cap hit at', n, 'bytes, ms', (performance.now() - t).toFixed(1)); res(); } });
  g.on('end', () => { if (!stopped) { console.log('stream ended', n); res(); } });
  g.on('error', () => {});
  g.end(bomb);
});
const ok = zlib.gzipSync(Buffer.alloc(CAP, 0x20));
try { const out = zlib.gunzipSync(ok, { maxOutputLength: CAP }); console.log('exactly 1 MiB accepted', out.length); } catch (e) { console.log('exactly 1 MiB refused', e.code); }
try { zlib.gunzipSync(zlib.gzipSync(Buffer.alloc(CAP + 1)), { maxOutputLength: CAP }); console.log('1 MiB+1 accepted (BAD)'); } catch (e) { console.log('1 MiB + 1 refused', e.code); }
