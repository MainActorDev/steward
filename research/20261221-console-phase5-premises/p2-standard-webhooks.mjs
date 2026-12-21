// p2: Standard Webhooks signing (spec: github.com/standard-webhooks/standard-webhooks/blob/main/spec/standard-webhooks.md)
// signed content = `${webhook-id}.${webhook-timestamp}.${body}`; key = base64-decode(secret without `whsec_`);
// header webhook-signature = space-separated `v1,<base64 HMAC-SHA256>`; timestamp = integer unix seconds.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
const sign = (secret, id, ts, body) => 'v1,' + createHmac('sha256', Buffer.from(secret.replace(/^whsec_/, ''), 'base64')).update(`${id}.${ts}.${body}`).digest('base64');
// reference verifier (independent: written per the spec text, multiple signatures, tolerance 5 min)
function verify(secrets, headers, body, now = Math.floor(Date.now() / 1000)) {
  const id = headers['webhook-id'], ts = headers['webhook-timestamp'], sigs = headers['webhook-signature'];
  if (!id || !ts || !sigs) return 'missing headers';
  if (!/^\d+$/.test(ts) || Math.abs(now - Number(ts)) > 300) return 'timestamp out of tolerance';
  for (const s of secrets) {
    const want = Buffer.from(sign(s, id, ts, body).slice(3), 'base64');
    for (const part of sigs.split(' ')) { const [v, b64] = part.split(','); if (v !== 'v1' || !b64) continue; const got = Buffer.from(b64, 'base64');
      if (got.length === want.length && timingSafeEqual(got, want)) return 'ok'; }
  }
  return 'no matching signature';
}
// spec test vector (from the standard-webhooks reference libraries' tests)
const vSecret = 'whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw', vId = 'msg_p5jXN8AQM9LWM0D4loKWxJek', vTs = '1614265330', vBody = '{"test": 2432232314}';
const vSig = sign(vSecret, vId, vTs, vBody);
console.log('1 spec vector signature:', vSig, '| equals published g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=:', vSig === 'v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=');
console.log('2 reference verify of vector at its own time:', verify([vSecret], { 'webhook-id': vId, 'webhook-timestamp': vTs, 'webhook-signature': vSig }, vBody, Number(vTs)));
const secret = 'whsec_' + randomBytes(32).toString('base64'); const id = 'msg_' + randomBytes(12).toString('hex');
const ts = String(Math.floor(Date.now() / 1000)); const body = JSON.stringify({ type: 'budget.threshold', data: { projectId: 'p1', threshold: 'soft' } });
const h = { 'webhook-id': id, 'webhook-timestamp': ts, 'webhook-signature': sign(secret, id, ts, body) };
console.log('3 fresh round trip:', verify([secret], h, body));
console.log('4 body changed by one byte:', verify([secret], h, body.replace('soft', 'hard')));
console.log('5 replay with timestamp 10 min old:', verify([secret], { ...h, 'webhook-timestamp': String(Number(ts) - 600), 'webhook-signature': sign(secret, id, String(Number(ts) - 600), body) }, body));
console.log('6 id swapped:', verify([secret], { ...h, 'webhook-id': 'msg_other' }, body));
const secret2 = 'whsec_' + randomBytes(32).toString('base64');
const both = { ...h, 'webhook-signature': `${sign(secret2, id, ts, body)} ${sign(secret, id, ts, body)}` };
console.log('7 rotation window (two signatures, receiver knows only old):', verify([secret], both, body), '| knows only new:', verify([secret2], both, body));
console.log('8 signing with the whsec_ string as raw bytes (common bug) verifies?:', verify([secret], { ...h, 'webhook-signature': 'v1,' + createHmac('sha256', secret).update(`${id}.${ts}.${body}`).digest('base64') }, body));
console.log('9 millisecond timestamp (common bug):', verify([secret], { ...h, 'webhook-timestamp': String(Date.now()), 'webhook-signature': sign(secret, id, String(Date.now()), body) }, body));
