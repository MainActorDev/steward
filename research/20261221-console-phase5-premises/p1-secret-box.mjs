// p1: AES-256-GCM secret box with node:crypto: round trip, tamper detection, wrong key, key-id + rotation, AAD binding.
import { randomBytes, createCipheriv, createDecipheriv, createHash } from 'node:crypto';
const kid = (k) => createHash('sha256').update(k).digest('hex').slice(0, 8);
function seal(key, plain, aad) {
  const iv = randomBytes(12); const c = createCipheriv('aes-256-gcm', key, iv); c.setAAD(Buffer.from(aad));
  const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]); const tag = c.getAuthTag();
  return `v1.${kid(key)}.${iv.toString('base64url')}.${ct.toString('base64url')}.${tag.toString('base64url')}`;
}
function open(keys, box, aad) {
  const [v, k, iv, ct, tag] = box.split('.'); if (v !== 'v1') throw new Error('version');
  const key = keys.find((x) => kid(x) === k); if (!key) throw new Error('UNKNOWN_KEY_ID');
  const d = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'), { authTagLength: 16 }); d.setAAD(Buffer.from(aad));
  d.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([d.update(Buffer.from(ct, 'base64url')), d.final()]).toString('utf8');
}
const k1 = randomBytes(32), k2 = randomBytes(32);
const secret = 'whsec_' + randomBytes(32).toString('base64');
const box = seal(k1, secret, 'project_webhooks:p1');
console.log('node', process.version);
console.log('1 round trip ok:', open([k1], box, 'project_webhooks:p1') === secret, '| box length', box.length, '| contains secret:', box.includes(secret.slice(6, 20)));
const t = (name, f) => { try { f(); console.log(name, 'ACCEPTED (bad)'); } catch (e) { console.log(name, 'refused:', e.message); } };
const parts = box.split('.'); const ctb = Buffer.from(parts[3], 'base64url'); ctb[0] ^= 1;
t('2 flipped ciphertext bit', () => open([k1], [parts[0], parts[1], parts[2], ctb.toString('base64url'), parts[4]].join('.'), 'project_webhooks:p1'));
t('3 wrong AAD (box moved to project p2)', () => open([k1], box, 'project_webhooks:p2'));
t('4 key not configured', () => open([k2], box, 'project_webhooks:p1'));
// truncated tag: without authTagLength Node accepts short tags (CVE-class issue); with it, refused
t('5 tag truncated to 4 bytes', () => open([k1], [parts[0], parts[1], parts[2], parts[3], Buffer.from(parts[4], 'base64url').subarray(0, 4).toString('base64url')].join('.'), 'project_webhooks:p1'));
// rotation: decrypt with old (listed as previous), re-seal with new; afterwards only the new key is needed
const rotated = open([k2, k1], box, 'project_webhooks:p1'); const box2 = seal(k2, rotated, 'project_webhooks:p1');
console.log('6 rotate: re-sealed under new kid', kid(k2), '| opens with new only:', open([k2], box2, 'project_webhooks:p1') === secret);
t('7 old box after old key removed', () => open([k2], box, 'project_webhooks:p1'));
// key parsing: 32 bytes base64 required
for (const s of ['', 'short', randomBytes(31).toString('base64'), randomBytes(32).toString('base64'), randomBytes(32).toString('hex')]) {
  const b = Buffer.from(s, 'base64'); console.log('8 key input len', s.length, '-> decoded bytes', b.length, b.length === 32 ? 'OK' : 'REFUSE');
}
// cost: 10k seal+open
let t0 = performance.now(); for (let i = 0; i < 10000; i++) open([k1], seal(k1, secret, 'a'), 'a'); console.log('9 10k seal+open ms', (performance.now() - t0).toFixed(1));
