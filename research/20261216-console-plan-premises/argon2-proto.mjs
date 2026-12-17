// Prototype (a model of the seam, not the seam): Console password hashing with Node's built-in
// crypto.argon2 (Argon2id), OWASP parameters m = 19 MiB, t = 2, p = 1, stored as a PHC string.
// Run: node argon2-proto.mjs [mutation]
// Mutations (each must turn an assertion red):
//   fixed-salt      every hash uses the same salt
//   verify-defaults verify ignores the parameters stored in the PHC string and uses today's defaults
//   accept-all      verify returns true without comparing
//   argon2i         hash with argon2i instead of argon2id
//   sync            hash with argon2Sync on the event loop (event-loop lag assertion)
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { monitorEventLoopDelay, performance } from 'node:perf_hooks';

const MUT = process.argv[2] ?? 'none';
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`); };

console.log(`node ${process.version}; typeof crypto.argon2 = ${typeof crypto.argon2}; mutation = ${MUT}`);
const warnings = [];
process.on('warning', (w) => warnings.push(`${w.name}: ${w.message}`));

const argon2 = promisify(crypto.argon2);
const OWASP = { memory: 19456, passes: 2, parallelism: 1, tagLength: 32 }; // memory in KiB = 19 MiB
const b64 = (b) => Buffer.from(b).toString('base64').replace(/=+$/, '');
const unb64 = (s) => Buffer.from(s, 'base64');
const FIXED = Buffer.alloc(16, 7);

async function hashPassword(plain, params = OWASP) {
  const nonce = MUT === 'fixed-salt' ? FIXED : crypto.randomBytes(16);
  const algo = MUT === 'argon2i' ? 'argon2i' : 'argon2id';
  const tag = MUT === 'sync'
    ? crypto.argon2Sync(algo, { message: plain, nonce, ...params })
    : await argon2(algo, { message: plain, nonce, ...params });
  return `$${algo}$v=19$m=${params.memory},t=${params.passes},p=${params.parallelism}$${b64(nonce)}$${b64(tag)}`;
}

const PHC = /^\$argon2id\$v=19\$m=(\d+),t=(\d+),p=(\d+)\$([A-Za-z0-9+/]+)\$([A-Za-z0-9+/]+)$/;
async function verifyPassword(plain, stored) {
  if (MUT === 'accept-all') return true;
  const m = PHC.exec(stored);
  if (!m) return false;
  const params = MUT === 'verify-defaults'
    ? OWASP
    : { memory: Number(m[1]), passes: Number(m[2]), parallelism: Number(m[3]), tagLength: unb64(m[5]).length };
  const expected = unb64(m[5]);
  const actual = await argon2('argon2id', { message: plain, nonce: unb64(m[4]), ...params });
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

// 1. Known-answer test: RFC 9106 §5.3 Argon2id test vector (proves the algorithm and parameter mapping)
const kat = crypto.argon2Sync('argon2id', {
  message: Buffer.alloc(32, 1), nonce: Buffer.alloc(16, 2), secret: Buffer.alloc(8, 3), associatedData: Buffer.alloc(12, 4),
  memory: 32, passes: 3, parallelism: 4, tagLength: 32,
}).toString('hex');
check('RFC 9106 Argon2id test vector', kat === '0d640df58d78766c08c037a34a8b53c9d01ef0452d75b65eb52520e96b01e659', kat);

// 2. round trip, wrong password, two hashes of one password differ (random salt)
const h1 = await hashPassword('correct horse battery staple');
const h2 = await hashPassword('correct horse battery staple');
check('PHC string is argon2id with OWASP params', /^\$argon2id\$v=19\$m=19456,t=2,p=1\$/.test(h1), h1.slice(0, 40));
check('right password verifies', await verifyPassword('correct horse battery staple', h1));
check('wrong password refused', !(await verifyPassword('correct horse battery stapl3', h1)));
check('two hashes of one password differ (random salt)', h1 !== h2);

// 3. a hash made with older/other parameters still verifies (params read from the stored string)
const older = await hashPassword('rotate me', { memory: 12288, passes: 3, parallelism: 1, tagLength: 32 });
check('hash with other stored params verifies (params read from PHC)', await verifyPassword('rotate me', older));

// 4. timing per hash (sequential), 20 runs
const times = [];
for (let i = 0; i < 20; i++) { const t0 = performance.now(); await hashPassword(`pw-${i}-xxxxxxxx`); times.push(performance.now() - t0); }
times.sort((a, b) => a - b);
const pct = (p) => times[Math.min(times.length - 1, Math.floor(p * times.length))];
console.log(`TIMING sequential hash ms: min ${times[0].toFixed(1)} p50 ${pct(0.5).toFixed(1)} p95 ${pct(0.95).toFixed(1)} max ${times.at(-1).toFixed(1)}`);

// 5. burst of 8 concurrent hashes (login burst) and the event-loop lag meanwhile
// monitorEventLoopDelay + 100 ms of measuring after the burst, so a blocked loop is captured even when
// the work is synchronous (a plain setInterval probe misses it: it is cleared before it can fire)
const eld = monitorEventLoopDelay({ resolution: 5 }); eld.enable();
await new Promise((r) => setTimeout(r, 30));
const tb = performance.now();
await Promise.all(Array.from({ length: 8 }, (_, i) => hashPassword(`burst-${i}-yyyyyyyy`)));
const burst = performance.now() - tb;
await new Promise((r) => setTimeout(r, 100));
eld.disable();
const maxLag = eld.max / 1e6 - 5;
console.log(`TIMING burst of 8 concurrent hashes: ${burst.toFixed(0)} ms total; max event-loop lag ${maxLag.toFixed(1)} ms; rss ${(process.memoryUsage().rss / 2 ** 20).toFixed(0)} MiB`);
check('event loop stays responsive during a burst (lag < 50 ms)', maxLag < 50, `${maxLag.toFixed(1)} ms`);

console.log(`WARNINGS ${JSON.stringify(warnings)}`);
const failed = results.filter((r) => !r.ok).length;
console.log(`RESULT ${failed === 0 ? 'GREEN' : 'RED'} (${results.length - failed}/${results.length} pass)`);
process.exitCode = failed === 0 ? 0 : 1;
