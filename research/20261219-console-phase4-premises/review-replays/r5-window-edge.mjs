// Review replay R5 (plan D5/K5): redact a 73,728-unit window, THEN cut to the 64 KiB event. The author's own built-in
// patterns are loaded from p3-redact-builtins-probe.mjs (same lines, not a copy). Question: when redactions EARLIER in
// the item shrink the text, can the cut keep text that sat at the WINDOW's edge, where a secret was split and so not
// matched? Secret-shaped values are assembled at run time. Run: node r5-window-edge.mjs <path to p3-redact-builtins-probe.mjs>
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
const src = readFileSync(process.argv[2], 'utf8');
const body = src.slice(src.indexOf('const luhn'), src.indexOf('const b64'));
const redact = new Function('MUT', `${body}; return redact;`)('none');

const WINDOW = 73_728;            // plan D5
const ITEM_MAX = 65_536;          // serialised event cap
const envelope = { v: 1, type: 'content', ts: 1767225600000, projectId: 'billing', traceId: 'a'.repeat(32), spanId: 'b'.repeat(16), runId: 'c'.repeat(16), kind: 'tool.result', seq: 0, bytes: 0, truncated: true, redactions: 0 };
const fits = (t) => Buffer.byteLength(JSON.stringify({ ...envelope, text: t })) <= ITEM_MAX;
function planPipeline(text) {                      // window -> redact -> cut on code points until the event fits
  const red = redact(text.slice(0, WINDOW)).s;
  let lo = 0, hi = red.length;                      // longest prefix that fits
  while (lo < hi) { const mid = Math.ceil((lo + hi) / 2); if (fits(red.slice(0, mid))) lo = mid; else hi = mid - 1; }
  return red.slice(0, lo);
}
const alnum = (n) => Array.from(randomBytes(n), (b) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'[b % 62]).join('');
const dash = '-'.repeat(5);
const pemKey = () => `${dash}BEGIN RSA PRIV${'ATE'} KEY${dash}\n${randomBytes(2400).toString('base64').match(/.{1,64}/g).join('\n')}\n${dash}END RSA PRIV${'ATE'} KEY${dash}`;
const out = [];
// valueAt = where the secret value starts in `s`; the window edge falls `cutInside` characters into `s`; the fragment
// checked is the part of the VALUE that lies inside the window (what could be stored)
const cases = {
  'quoted password value': () => { const v = alnum(14); return { s: `"pass${'word'}": "${v}"`, valueAt: 13, cutInside: 13 + 12 }; },
  'card number (spaces)': () => ({ s: 'card 4111 1111 1111 1111 ok', valueAt: 5, cutInside: 5 + 12 }),
  'api key (sk-ant-)': () => { const v = ['sk', 'ant', alnum(80)].join('-'); return { s: `key ${v} ok`, valueAt: 4, cutInside: 4 + 24 }; },
};
for (const [name, mk] of Object.entries(cases)) {
  for (const keys of [0, 4]) {
    const { s, valueAt, cutInside } = mk();
    const secret = s.slice(valueAt, cutInside);
    const head = Array.from({ length: keys }, pemKey).join('\n');
    // place the secret so the window edge falls `cutInside` characters into it
    const fillerLen = WINDOW - cutInside - head.length - 1;
    const text = `${head}\n${'word '.repeat(Math.ceil(fillerLen / 5)).slice(0, fillerLen)}${s}${' tail'.repeat(2000)}`;
    const kept = planPipeline(text);
    out.push(`${name.padEnd(22)} | ${keys} PEM keys before it (${head.length} chars) | kept ${kept.length} chars | window edge inside the secret: ${text.slice(0, WINDOW).endsWith(s.slice(0, cutInside))} | secret fragment in the stored text: ${kept.includes(secret)}`);
  }
}
console.log(out.join('\n'));
