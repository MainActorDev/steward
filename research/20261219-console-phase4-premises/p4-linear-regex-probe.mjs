// Phase-4 planning probe P4: can the Console run admin-written regex rules without catastrophic backtracking?
// Run: node [flags] p4-linear-regex-probe.mjs <label>
import v8 from 'node:v8';
const label = process.argv[2] ?? 'plain';
const evil = 'a'.repeat(28) + '!';
const t = (f) => { const t0 = process.hrtime.bigint(); let r; try { r = f(); } catch (e) { r = `throws ${e.constructor.name}: ${e.message.slice(0, 80)}`; } return [Number(process.hrtime.bigint() - t0) / 1e6, r]; };
const out = [];
out.push(`node ${process.version} [${label}] execArgv=${JSON.stringify(process.execArgv)}`);

// 1. the l flag as the process starts
let [ms, r] = t(() => new RegExp('(a+)+$', 'l'));
out.push(`1. new RegExp('(a+)+$','l') -> ${typeof r === 'string' ? r : 'compiled'} (${ms.toFixed(2)} ms)`);
if (typeof r !== 'string') { [ms, r] = t(() => r.test(evil)); out.push(`   evil input test -> ${r} in ${ms.toFixed(2)} ms`); }

// 2. turn the engine on at run time, then compile
if (label === 'runtime') {
  v8.setFlagsFromString('--enable-experimental-regexp-engine');
  [ms, r] = t(() => new RegExp('(a+)+$', 'l'));
  out.push(`2. after v8.setFlagsFromString: new RegExp(..,'l') -> ${typeof r === 'string' ? r : 'compiled'}`);
  if (typeof r !== 'string') { [ms, r] = t(() => r.test(evil)); out.push(`   evil input test -> ${r} in ${ms.toFixed(2)} ms`); }
}

// 3. features the linear engine refuses (a rule using them is refused at save time)
for (const [name, src] of [['backreference', '(a)\\1'], ['lookahead', 'a(?=b)'], ['lookbehind', '(?<=a)b'], ['class+quantifier', 'sk-[A-Za-z0-9_-]{20,}'], ['alternation', '(?:password|secret)\\s*[:=]\\s*\\S{6,}'], ['unicode prop', '\\p{L}+']]) {
  const [, rr] = t(() => new RegExp(src, 'gul'));
  out.push(`3. ${name.padEnd(16)} /${src}/gul -> ${typeof rr === 'string' ? rr : 'ok'}`);
}

// 4. the backtracking engine on the same evil input (what a plain RegExp rule does to the event loop)
for (const n of [20, 24, 26, 28]) {
  const re = /(a+)+$/;
  const [ms2] = t(() => re.test('a'.repeat(n) + '!'));
  out.push(`4. backtracking /(a+)+$/ on ${n} a's + '!' -> ${ms2.toFixed(1)} ms`);
}

// 5. linear engine throughput on 1 MiB of text with 20 ordinary rules
try {
  const rules = Array.from({ length: 20 }, (_, i) => new RegExp(`cust-${i}-[0-9]{6,}|acct_${i}[A-Za-z0-9]{8}`, 'gl'));
  const text = Array.from({ length: 1024 * 1024 / 64 }, (_, i) => `line ${i} some ordinary words and numbers 1234 cust-3-123456 x\n`).join('').slice(0, 1024 * 1024);
  const [ms3, n] = t(() => { let s = text; let c = 0; for (const re of rules) s = s.replace(re, () => { c++; return '[REDACTED:rule]'; }); return c; });
  out.push(`5. 20 linear rules over 1 MiB -> ${n} replacements in ${ms3.toFixed(1)} ms`);
  const rulesB = Array.from({ length: 20 }, (_, i) => new RegExp(`cust-${i}-[0-9]{6,}|acct_${i}[A-Za-z0-9]{8}`, 'g'));
  const [ms4, n4] = t(() => { let s = text; let c = 0; for (const re of rulesB) s = s.replace(re, () => { c++; return '[REDACTED:rule]'; }); return c; });
  out.push(`5b. same 20 rules, backtracking engine -> ${n4} replacements in ${ms4.toFixed(1)} ms`);
} catch (e) { out.push(`5. linear throughput: ${e.message}`); }
console.log(out.join('\n'));
