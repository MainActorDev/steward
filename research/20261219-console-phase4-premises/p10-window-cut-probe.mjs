// Phase-4 r3 probe P10 (review M1, L5): a model of the r3 cut rule, not the SDK code. Matches of every built-in are
// collected on the ORIGINAL window [0, W), overlapping matches resolved (earliest start, then longest), and the output
// is built from input [0, W - M) plus every marker whose match STARTS before W - M. Nothing at or after input W - M is
// stored, so a secret split by the window edge W cannot leave a fragment (needs M >= the longest match of any class
// whose pattern is not prefix-closed). The size cut then never splits a marker and backs off to whitespace within 256
// code units. Uses the author's p3 patterns (loaded, not copied) and the reviewer's r5 shapes.
// Run: node p10-window-cut-probe.mjs <p3-redact-builtins-probe.mjs> [mutation: none | cut-at-window-edge | no-marker-guard]
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
const src = readFileSync(process.argv[2], 'utf8');
const MUT = process.argv[3] ?? 'none';
const body = src.slice(src.indexOf('const luhn'), src.indexOf('function redact'));
const { BUILTINS, CARD_PREFIX, luhn } = new Function('MUT', `${body}; return { BUILTINS, CARD_PREFIX, luhn };`)('none');

const W = 73_728; const M = 4_096; const ITEM_MAX = 65_536;
function collect(win) {
  const ms = [];
  for (const [cls, re0] of BUILTINS) {
    const re = new RegExp(re0.source, re0.flags.includes('g') ? re0.flags : re0.flags + 'g');
    for (const m of win.matchAll(re)) {
      if (cls === 'card') { const d = m[0].replace(/[ -]/g, ''); if (d.length < 13 || d.length > 19 || !CARD_PREFIX.test(d) || !luhn(d)) continue; }
      ms.push({ s: m.index, e: m.index + m[0].length, cls });
    }
  }
  ms.sort((a, b) => a.s - b.s || b.e - a.e);
  const keep = []; let end = -1;
  for (const m of ms) if (m.s >= end) { keep.push(m); end = m.e; }
  return keep;
}
function redactAndCut(text) {
  const long = text.length > W;
  const win = text.slice(0, W);
  const limit = !long ? win.length : MUT === 'cut-at-window-edge' ? W : W - M;
  let out = ''; let i = 0; const markers = [];
  for (const m of collect(win)) {
    if (m.s >= limit) break;
    out += win.slice(i, m.s); markers.push([out.length, out.length + `[REDACTED:${m.cls}]`.length]); out += `[REDACTED:${m.cls}]`; i = m.e;
  }
  if (i < limit) out += win.slice(i, limit);
  // size cut: longest prefix whose event fits; never inside a marker; back off to whitespace within 256
  const env = { v: 1, type: 'content', ts: 1, projectId: 'p', traceId: 'a'.repeat(32), spanId: 'b'.repeat(16), runId: 'c'.repeat(16), kind: 'tool.result', seq: 0, bytes: 0, truncated: true, redactions: 0 };
  const fits = (t) => Buffer.byteLength(JSON.stringify({ ...env, text: t })) <= ITEM_MAX;
  if (fits(out)) return out;
  let lo = 0, hi = out.length;
  while (lo < hi) { const mid = Math.ceil((lo + hi) / 2); if (fits(out.slice(0, mid))) lo = mid; else hi = mid - 1; }
  if (MUT !== 'no-marker-guard') for (const [a, b] of markers) if (lo > a && lo < b) lo = a;
  const ws = out.lastIndexOf(' ', lo); if (ws > lo - 256 && ws > 0) lo = ws;
  return out.slice(0, lo);
}
const alnum = (n) => Array.from(randomBytes(n), (b) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'[b % 62]).join('');
const dash = '-'.repeat(5);
const pemKey = () => `${dash}BEGIN RSA PRIV${'ATE'} KEY${dash}\n${randomBytes(2400).toString('base64').match(/.{1,64}/g).join('\n')}\n${dash}END RSA PRIV${'ATE'} KEY${dash}`;
const cases = {
  'quoted password value': () => { const v = alnum(14); return { s: `"pass${'word'}": "${v}"`, valueAt: 13, cutInside: 25 }; },
  'card number (spaces)': () => ({ s: 'card 4111 1111 1111 1111 ok', valueAt: 5, cutInside: 17 }),
  'api key (sk-ant-)': () => { const v = ['sk', 'ant', alnum(80)].join('-'); return { s: `key ${v} ok`, valueAt: 4, cutInside: 28 }; },
};
const lines = [`mutation ${MUT}; W=${W} M=${M}`];
let leaks = 0;
for (const [name, mk] of Object.entries(cases)) {
  for (const keys of [0, 4, 8]) {
    const { s, valueAt, cutInside } = mk();
    const secret = s.slice(valueAt, cutInside);
    const head = Array.from({ length: keys }, pemKey).join('\n');
    const fillerLen = W - cutInside - head.length - 1;
    const text = `${head}\n${'word '.repeat(Math.ceil(fillerLen / 5)).slice(0, fillerLen)}${s}${' tail'.repeat(2000)}`;
    const kept = redactAndCut(text);
    const leak = kept.includes(secret); if (leak) leaks++;
    lines.push(`${name.padEnd(22)} | ${keys} PEM keys before (${head.length} chars) | stored ${kept.length} chars | fragment stored: ${leak} | marker split: ${/\[REDACTED:[a-z_]*$/.test(kept)}`);
  }
}
// a marker exactly at the size cut (many short keys so the cut lands inside one)
const many = Array.from({ length: 4000 }, () => `x ${['sk', 'ant', alnum(30)].join('-')}`).join(' ');
const k2 = redactAndCut(many + ' end'.repeat(30000));
lines.push(`size cut over a text full of markers (with spaces; r3 case, the whitespace back-off hides the guard): ends inside a marker: ${/\[REDACTED:[a-z_]*$/.test(k2)}`);
// r4 (diff-check N8a): the constructed input of test 11.2-3. No whitespace anywhere; each unit is a 23-char key
// (sk- + 20) followed by two U+0001 (6 JSON bytes each), so the redacted output (18-char marker + 12 bytes) grows past
// 64 KiB and the size cut lands inside a marker ~90 % of the time. 20 offsets ('.' x k in front).
let inside = 0;
for (let k = 0; k < 20; k++) {
  const unit = () => `sk-${alnum(20)}\u0001\u0001`;
  const text = '.'.repeat(k) + '\u0001\u0001' + Array.from({ length: 3000 }, unit).join('');
  const kept = redactAndCut(text);
  if (/\[REDACTED:[a-z_]*$/.test(kept)) inside++;
}
lines.push(`constructed no-whitespace input (20 offsets): size cut ended inside a marker in ${inside}/20`);
lines.push(`LEAKS: ${leaks}`);
console.log(lines.join('\n'));
