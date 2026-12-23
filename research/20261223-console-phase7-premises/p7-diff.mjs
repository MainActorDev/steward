// p7: the version diff's cost in a JS engine (plan §13b item 6: a small line diff, no dependency).
// Planned algorithm: trim the common prefix and suffix, then a line LCS table over the middle, REFUSED when the middle's
// cell count (n x m) exceeds a cap (4,000,000 cells, e.g. 2,000 x 2,000 lines) → "too large to compare line by line",
// as GitHub's "Large diffs are not rendered by default". Measures time and table size per case.
// Usage: node p7-diff.mjs
const CAP = 4_000_000;
function diff(a, b) {
  const A = a.split('\n'), B = b.split('\n');
  let pre = 0; while (pre < A.length && pre < B.length && A[pre] === B[pre]) pre++;
  let suf = 0; while (suf < A.length - pre && suf < B.length - pre && A[A.length - 1 - suf] === B[B.length - 1 - suf]) suf++;
  const x = A.slice(pre, A.length - suf), y = B.slice(pre, B.length - suf);
  const n = x.length, m = y.length;
  if (n * m > CAP) return { tooLarge: true, cells: n * m };
  const w = m + 1; const t = new Uint16Array((n + 1) * w); // LCS ≤ 65,535 lines (a 32 KiB prompt has ≤ 16,385 lines)
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) t[i * w + j] = x[i] === y[j] ? t[(i + 1) * w + j + 1] + 1 : Math.max(t[(i + 1) * w + j], t[i * w + j + 1]);
  const ops = []; let i = 0, j = 0;
  while (i < n && j < m) { if (x[i] === y[j]) { ops.push(['=', x[i]]); i++; j++; } else if (t[(i + 1) * w + j] >= t[i * w + j + 1]) ops.push(['-', x[i++]]); else ops.push(['+', y[j++]]); }
  while (i < n) ops.push(['-', x[i++]]); while (j < m) ops.push(['+', y[j++]]);
  return { tooLarge: false, cells: n * m, tableBytes: t.byteLength, added: ops.filter((o) => o[0] === '+').length, removed: ops.filter((o) => o[0] === '-').length };
}
const line = (k, i) => `${k} line ${i}: You are a helpful support agent. Answer briefly and cite the order id.`;
const big = (k, nLines) => Array.from({ length: nLines }, (_, i) => line(k, i)).join('\n');
function timeIt(label, a, b) {
  const t = performance.now(); const r = diff(a, b); const ms = performance.now() - t;
  console.log(`${label}: ${ms.toFixed(1)} ms, bytes ${Buffer.byteLength(a)} vs ${Buffer.byteLength(b)}, ${JSON.stringify(r)}`);
}
// realistic: a 30 KiB prompt (~370 lines), 20 lines changed in the middle
const base = big('a', 370); const lines = base.split('\n'); for (let i = 100; i < 120; i++) lines[i] = line('b', i);
timeIt('1 realistic 30 KiB prompt, 20 lines changed', base, lines.join('\n'));
// fully different 32 KiB prompts of ~80-byte lines (~400 lines each)
timeIt('2 two different 32 KiB prompts (~400 lines each)', big('a', 400), big('b', 400));
// the cap boundary: 2,000 x 2,000 different short lines (each side ≤ 32 KiB: 2,000 lines of ≤ 15 bytes)
const short = (k, n) => Array.from({ length: n }, (_, i) => `${k}${i}`).join('\n');
timeIt('3 cap boundary 2,000 x 2,000 different short lines', short('a', 2000), short('b', 2000));
// worst case inside the 32 KiB limit: 16,384 one-char lines each, all different → refused by the cap at once
const ones = (c, n) => Array.from({ length: n }, () => c).join('\n');
timeIt('4 worst case 16,384 x 16,384 one-char lines', ones('a', 16384), ones('b', 16384));
// without the cap (break): table size the worst case would need
console.log(`4b break, no cap: the worst case needs a ${(16385 * 16385 * 2 / 2 ** 20).toFixed(0)} MiB Uint16 table and ~268 M cell steps`);
