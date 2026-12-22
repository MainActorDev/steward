/** An independent Standard Webhooks verifier written from the spec text (p2), never from src/: v1 signatures, the
 *  base64-decoded `whsec_` key, ±5 min timestamp tolerance, constant-time compare. */

import { createHmac, timingSafeEqual } from 'node:crypto';

export function specVerify(secret: string, h: Record<string, string | undefined>, body: string, nowSec: number): 'ok' | string {
  const id = h['webhook-id']; const ts = h['webhook-timestamp']; const sigs = h['webhook-signature'];
  if (!id || !ts || !sigs) return 'missing headers';
  if (!/^\d+$/.test(ts) || Math.abs(nowSec - Number(ts)) > 300) return 'timestamp out of tolerance';
  const want = createHmac('sha256', Buffer.from(secret.slice('whsec_'.length), 'base64')).update(`${id}.${ts}.${body}`).digest();
  for (const part of sigs.split(' ')) {
    const [v, b64] = part.split(',');
    if (v !== 'v1' || !b64) continue;
    const got = Buffer.from(b64, 'base64');
    if (got.length === want.length && timingSafeEqual(got, want)) return 'ok';
  }
  return 'no matching signature';
}

