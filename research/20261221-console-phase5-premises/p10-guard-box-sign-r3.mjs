// p10: r3 claims for the address guard, URL errors, the secret box AAD and retry signing (R9, R10, R11, R14, R5).
import net from 'node:net'; import { randomBytes, createCipheriv, createDecipheriv, createHmac } from 'node:crypto';
console.log('node', process.version);
// R9 + R11: one mechanism. IPv4 block list as before; IPv6: allow only 2000::/3, then block the translation/doc ranges.
const v4 = new net.BlockList();
for (const c of ['0.0.0.0/8','10.0.0.0/8','100.64.0.0/10','127.0.0.0/8','169.254.0.0/16','172.16.0.0/12','192.0.0.0/24','192.0.2.0/24','192.168.0.0/16','198.18.0.0/15','198.51.100.0/24','203.0.113.0/24','224.0.0.0/4','240.0.0.0/4']) { const [b, m] = c.split('/'); v4.addSubnet(b, Number(m), 'ipv4'); }
const global6 = new net.BlockList(); global6.addSubnet('2000::', 3, 'ipv6');
const bad6 = new net.BlockList(); for (const [b, m] of [['64:ff9b::', 96], ['64:ff9b:1::', 48], ['2001::', 32], ['2001:db8::', 32], ['2002::', 16]]) bad6.addSubnet(b, m, 'ipv6');
function verdict(addr) {
  const fam = net.isIP(addr); if (!fam) return 'not an IP';
  if (fam === 4) return v4.check(addr, 'ipv4') ? 'BLOCKED' : 'allowed';
  if (v4.check(addr, 'ipv6')) return 'BLOCKED (v4 rule via mapped form)'; // BlockList applies IPv4 rules to ::ffff:a.b.c.d itself (R11)
  if (!global6.check(addr, 'ipv6')) return 'BLOCKED (outside 2000::/3)';
  return bad6.check(addr, 'ipv6') ? 'BLOCKED (translation/doc range)' : 'allowed';
}
console.log('1 address verdicts:');
for (const a of ['127.0.0.1','169.254.169.254','8.8.8.8','::1','::','::127.0.0.1','::7f00:1','::ffff:127.0.0.1','::ffff:7f00:1','0:0:0:0:0:ffff:7f00:1','::ffff:0:7f00:1','64:ff9b::a9fe:a9fe','64:ff9b:1::a9fe:a9fe','2001::1','2001:db8::1','2002:7f00:1::','100::1','fc00::1','fd00::1','fe80::1','ff02::1','2606:4700:4700::1111','2a00:1450:4001:80b::200e','::ffff:8.8.8.8'])
  console.log('  ', a.padEnd(26), verdict(a));
// R10: a parse error carries the raw URL; the planned route maps every failure to a reason class and drops the error.
const bad = 'https://hooks.example.com /services/T000/B000/SECRETTOKEN';
try { new URL(bad); } catch (e) { console.log('2 raw URL error: enumerable keys', JSON.stringify(Object.keys(e)), '| JSON has token:', JSON.stringify(e).includes('SECRETTOKEN'), '| String has token:', String(e).includes('SECRETTOKEN'), '| stack has token:', String(e.stack).includes('SECRETTOKEN')); }
function checkWebhookUrl(raw) { let u; try { u = new URL(raw); } catch { return { ok: false, problem: { status: 400, code: 'WEBHOOK_URL_REFUSED', reason: 'unparsable' } }; }
  if (u.protocol !== 'https:') return { ok: false, problem: { status: 400, code: 'WEBHOOK_URL_REFUSED', reason: 'not_https' } }; return { ok: true, host: u.hostname }; }
for (const raw of [bad, 'http://hooks.example.com/services/SECRETTOKEN', 'https://hooks.example.com/services/SECRETTOKEN']) { const r = checkWebhookUrl(raw); console.log('3 planned check →', JSON.stringify(r), '| token in answer:', JSON.stringify(r).includes('SECRETTOKEN')); }
// R14: AAD binds project, column and the project's created_at
const key = randomBytes(32);
const seal = (p, aad) => { const iv = randomBytes(12); const c = createCipheriv('aes-256-gcm', key, iv); c.setAAD(Buffer.from(aad)); const ct = Buffer.concat([c.update(p), c.final()]); return { iv, ct, tag: c.getAuthTag() }; };
const open = (b, aad) => { try { const d = createDecipheriv('aes-256-gcm', key, b.iv, { authTagLength: 16 }); d.setAAD(Buffer.from(aad)); d.setAuthTag(b.tag); return Buffer.concat([d.update(b.ct), d.final()]).toString(); } catch { return 'REFUSED'; } };
const aad = (col, created) => `project_webhooks:p1:${col}:${created}`;
const urlBox = seal('https://hooks.example.com/x', aad('url', '2026-12-01T00:00:00.000Z')), secBox = seal('whsec_abc', aad('secret', '2026-12-01T00:00:00.000Z'));
console.log('4 AAD: url box as url:', open(urlBox, aad('url', '2026-12-01T00:00:00.000Z')), '| url box read as secret (columns swapped):', open(urlBox, aad('secret', '2026-12-01T00:00:00.000Z')), '| secret box under a re-created project (new created_at):', open(secBox, aad('secret', '2026-12-21T00:00:00.000Z')));
// R5: retry signing. Receiver tolerance 5 min (spec / libraries). Attempt 3 at +6 min.
const secret = 'whsec_' + randomBytes(32).toString('base64'); const id = 'msg_00000000-0000-0000-0000-000000000001'; const body = '{"type":"budget.threshold_crossed"}';
const sign = (ts) => 'v1,' + createHmac('sha256', Buffer.from(secret.slice(6), 'base64')).update(`${id}.${ts}.${body}`).digest('base64');
const verify = (h, now) => (Math.abs(now - Number(h.ts)) > 300 ? 'refused: timestamp out of tolerance' : h.sig === sign(h.ts) ? 'ok' : 'refused: signature');
const t1 = 1798000000, t3 = t1 + 360;
console.log('5 attempt 3 at +6 min, timestamp+signature reused from attempt 1:', verify({ ts: String(t1), sig: sign(String(t1)) }, t3));
console.log('5 attempt 3 at +6 min, fresh timestamp+signature, same webhook-id:', verify({ ts: String(t3), sig: sign(String(t3)) }, t3));
