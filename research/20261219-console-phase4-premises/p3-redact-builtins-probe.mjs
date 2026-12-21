// Phase-4 planning probe P3: candidate built-in SDK redaction patterns (model of src/console/redact.ts, not the code).
// Measures catches on planted secrets, false redactions on legitimate values, cost on 72 KiB, adversarial timing,
// and the leak when text is cut BEFORE redaction. Run: node p3-redact-builtins-probe.mjs [mutation]
import { randomBytes, randomUUID, createHash } from 'node:crypto';
const MUT = process.argv[2] ?? 'none';

const luhn = (d) => { let s = 0; for (let i = 0; i < d.length; i++) { let n = d.charCodeAt(d.length - 1 - i) - 48; if (i % 2) { n *= 2; if (n > 9) n -= 9; } s += n; } return s % 10 === 0; };
const CARD_PREFIX = /^(?:4|5[1-5]|2[2-7]|3[47]|6(?:011|5|4[4-9])|35|30[0-5]|36|38)/;
const BUILTINS = [
  ['private_key', /-----BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)?-----|$(?![\s\S]))/g],
  ['bearer', /\b(?:Bearer|Basic)[ \t]+[A-Za-z0-9\-._~+/]{16,}=*/gi],
  ['api_key', /(?<![A-Za-z0-9_-])(?:sk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}|sk_(?:live|test)_[A-Za-z0-9]{16,}|rk_live_[A-Za-z0-9]{16,}|A(?:KIA|SIA)[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{40,}|xox[abposr]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{35}|glpat-[A-Za-z0-9_-]{20,}|npm_[A-Za-z0-9]{36}|hf_[A-Za-z0-9]{30,}|stw_[0-9a-f]{16}_[A-Za-z0-9_-]{43})/g],
  ['jwt', /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g],
  ['credential', /(["']?)(?:password|passwd|pwd|secret|client_secret|api[_-]?key|access[_-]?token|auth[_-]?token)\1\s*[:=]\s*(["'])(?!\$\{)[^"'\s]{6,}\2/gi],
  ['credential', /^[A-Z0-9_]*(?:PASSWORD|SECRET|TOKEN|API_KEY|APIKEY)[A-Z0-9_]*=(?!\$)\S{6,}$/gm],
  ['card', /\b(?:\d[ -]?){12,18}\d\b/g],
];
function redact(text) {
  let s = text; const hits = {};
  for (const [cls, re] of BUILTINS) {
    if (MUT === 'no-card-check' || cls !== 'card') {
      if (MUT === 'no-private-key-eof' && cls === 'private_key') { s = s.replace(/-----BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]{0,40}PRIVATE KEY-----/g, () => { hits[cls] = (hits[cls] ?? 0) + 1; return `[REDACTED:${cls}]`; }); continue; }
      s = s.replace(re, () => { hits[cls] = (hits[cls] ?? 0) + 1; return `[REDACTED:${cls}]`; });
    } else {
      s = s.replace(re, (m) => { const d = m.replace(/[ -]/g, ''); if (d.length < 13 || d.length > 19 || !CARD_PREFIX.test(d) || !luhn(d)) return m; hits[cls] = (hits[cls] ?? 0) + 1; return `[REDACTED:${cls}]`; });
    }
  }
  return { s, hits };
}

const b64 = (n) => randomBytes(n).toString('base64');
const alnum = (n) => Array.from(randomBytes(n), (b) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'[b % 62]).join('');
const pem = `-----BEGIN RSA PRIVATE KEY-----\n${b64(1200).match(/.{1,64}/g).join('\n')}\n-----END RSA PRIVATE KEY-----`;
const PLANTED = {
  'openai sk-': `key is sk-${alnum(48)} ok`, 'anthropic sk-ant-': `sk-ant-api03-${alnum(80)}`, 'openai sk-proj-': `export OPENAI=sk-proj-${alnum(60)}`,
  'stripe sk_live_': `sk_live_${alnum(24)}`, 'aws AKIA': `aws_access_key_id = AKIA${alnum(16).toUpperCase().replace(/[^A-Z0-9]/g, 'X')}`,
  'github ghp_': `token ghp_${alnum(36)}`, 'github_pat_': `github_pat_${alnum(22)}_${alnum(59)}`, 'slack xoxb-': `xoxb-123456789012-${alnum(24)}`,
  'google AIza': `AIza${alnum(35)}`, 'gitlab glpat-': `glpat-${alnum(20)}`, 'npm_': `npm_${alnum(36)}`, 'hf_': `hf_${alnum(34)}`,
  'steward key': `stw_${randomBytes(8).toString('hex')}_${randomBytes(32).toString('base64url')}`,
  'bearer header': `Authorization: Bearer ${b64(32)}`, 'basic header': `Authorization: Basic ${Buffer.from('user:pass-word-1').toString('base64')}`,
  'jwt': `eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.${alnum(43)}`, 'pem rsa': pem, 'pem unterminated (cut)': pem.slice(0, 900),
  'json password': '{"password": "hunter2hunter2"}', 'env SECRET=': 'DB_SECRET=s3cr3t-value-123', 'yaml api_key': "api_key: 'abcd1234efgh'",
  'visa 16': 'card 4111 1111 1111 1111 exp 12/29', 'mastercard dashed': '5555-5555-5555-4444', 'amex 15': '378282246310005', 'visa no sep': '4012888888881881',
};
const GOOD = [];
const now = Date.now();
for (let i = 0; i < 2000; i++) GOOD.push(String(now - i * 7919_123));                // epoch ms (13 digits)
for (let i = 0; i < 2000; i++) GOOD.push(String(Math.floor((now - i * 86400_000) / 1000))); // epoch s
for (let i = 0; i < 2000; i++) GOOD.push(randomUUID());
for (let i = 0; i < 2000; i++) GOOD.push(randomBytes(16).toString('hex'));             // trace ids
for (let i = 0; i < 2000; i++) GOOD.push(createHash('sha1').update(String(i)).digest('hex')); // git shas
for (let i = 0; i < 500; i++) GOOD.push(b64(3000));                                    // base64 blobs (images, files)
for (let i = 0; i < 500; i++) GOOD.push(`sha512-${b64(64)}`);                          // npm integrity
for (let i = 0; i < 2000; i++) GOOD.push(`+62 812-${1000 + (i % 9000)}-${String(1000 + i).slice(-4)}`); // phones
for (let i = 0; i < 2000; i++) GOOD.push(`Rp ${(i * 12345.67).toFixed(2)} / IDR ${i * 1000000}`);    // amounts
for (let i = 0; i < 2000; i++) GOOD.push(`order #${String(1000000000000 + i * 104729)}`);            // 13-digit order ids
for (let i = 0; i < 2000; i++) GOOD.push(`ref ${String(9000000000000000 + i * 7)}`);                // 16-digit ids starting with 9
for (let i = 0; i < 2000; i++) GOOD.push(`ISBN 978-${String(1000000000 + i * 31).slice(0, 10)}`);
GOOD.push('Use a Bearer token in the Authorization header.', 'const password = process.env.PASSWORD;', 'DB_PASSWORD=${DB_PASSWORD}', 'password: at least 12 characters', '"password": ""', 'the secret is out', 'sk-learn is a library', 'ask-ant-colony', 'risk-analysis-report-2026-final-draft-version');
const visaLike = []; for (let i = 0; i < 20000; i++) visaLike.push('4' + Array.from(randomBytes(15), (b) => b % 10).join(''));

const lines = [];
let caught = 0;
for (const [name, text] of Object.entries(PLANTED)) {
  const { s, hits } = redact(text);
  const secretLeft = name === 'pem unterminated (cut)' ? s.includes(pem.slice(40, 80)) : /[A-Za-z0-9]{12,}/.test(s.replace(/\[REDACTED:[a-z_]+\]/g, '').replace(/(aws_access_key_id|Authorization|export OPENAI|DB_SECRET)/g, ''));
  const ok = Object.keys(hits).length > 0 && !secretLeft;
  if (ok) caught++;
  lines.push(`planted ${name.padEnd(24)} -> ${ok ? 'redacted' : 'MISSED'} ${JSON.stringify(hits)}`);
}
lines.push(`CATCH: ${caught}/${Object.keys(PLANTED).length}`);
const fp = GOOD.filter((g) => redact(g).s !== g);
lines.push(`FALSE REDACTIONS on ${GOOD.length} legitimate values: ${fp.length}${fp.length ? ` e.g. ${JSON.stringify(fp.slice(0, 3))}` : ''}`);
const vfp = visaLike.filter((g) => redact(g).s !== g).length;
lines.push(`random 16-digit numbers starting with 4 (look like Visa): ${vfp}/${visaLike.length} redacted (${(100 * vfp / visaLike.length).toFixed(1)} %, Luhn passes ~10 %)`);

// cost on the app's thread: 72 KiB (64 KiB + 8 KiB window) of ordinary text, of digits, and adversarial shapes
const words = Array.from({ length: 20000 }, (_, i) => ['the', 'model', 'called', 'tool', 'with', 'args', String(i), 'and', 'result'][i % 9]).join(' ').slice(0, 72 * 1024);
const digits = Array.from({ length: 72 * 1024 }, (_, i) => String(i % 10)).join('');
const adversarial = {
  'BEGIN without END x2000': '-----BEGIN PRIVATE KEY-----'.repeat(2000).slice(0, 72 * 1024),
  'Bearer + spaces': ('Bearer ' + ' '.repeat(50)).repeat(1500).slice(0, 72 * 1024),
  'digits with dashes': '1-'.repeat(36 * 1024),
  'password=" x many': ('password="' + 'x'.repeat(5)).repeat(4000).slice(0, 72 * 1024),
  'eyJ chains': ('eyJ' + 'a'.repeat(9) + '.').repeat(6000).slice(0, 72 * 1024),
};
for (const [name, text] of Object.entries({ 'words 72 KiB': words, 'digits 72 KiB': digits, ...adversarial })) {
  const t0 = performance.now(); for (let i = 0; i < 5; i++) redact(text); const ms = (performance.now() - t0) / 5;
  lines.push(`cost ${name.padEnd(26)} ${ms.toFixed(2)} ms per item`);
}
// cut-then-redact vs redact-then-cut, a PEM key straddling the 64 KiB cut
const filler = 'x'.repeat(64 * 1024 - 600);
const text = `${filler}\n${pem}\n tail`;
const cutFirst = redact(text.slice(0, 64 * 1024)).s;
const redactFirst = redact(text.slice(0, 72 * 1024)).s.slice(0, 64 * 1024);
lines.push(`cut at 64 KiB THEN redact: key material left = ${cutFirst.includes(pem.slice(100, 140))} (pattern ${MUT === 'no-private-key-eof' ? 'needs END' : 'accepts end of text'})`);
lines.push(`redact the 72 KiB window THEN cut: key material left = ${redactFirst.includes(pem.slice(100, 140))}`);
console.log(`mutation: ${MUT}\n${lines.join('\n')}`);
