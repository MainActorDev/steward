/** Standard Webhooks v1 signing (phase-5 plan D6, R5, p2): `webhook-signature: v1,<base64 HMAC-SHA256>` over
 *  `<webhook-id>.<webhook-timestamp>.<body>`, keyed with the base64-DECODED part of the `whsec_` secret (using the
 *  string as raw bytes is the common bug), timestamp in unix SECONDS. The sender computes a fresh timestamp and
 *  signature at every attempt; `webhook-id` (`msg_<delivery id>`) stays the same for the message. */

import { createHmac, randomBytes } from 'node:crypto';

export const newWebhookSecret = (): string => `whsec_${randomBytes(32).toString('base64')}`;

export function signWebhook(secret: string, id: string, timestampSec: number, body: string): string {
  const key = Buffer.from(secret.replace(/^whsec_/, ''), 'base64');
  return `v1,${createHmac('sha256', key).update(`${id}.${timestampSec}.${body}`).digest('base64')}`;
}

export function webhookHeaders(secret: string, id: string, body: string, now: Date): Record<string, string> {
  const ts = Math.floor(now.getTime() / 1000);
  return { 'webhook-id': id, 'webhook-timestamp': String(ts), 'webhook-signature': signWebhook(secret, id, ts, body) };
}
