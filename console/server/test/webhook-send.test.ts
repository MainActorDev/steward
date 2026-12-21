/** Webhook signing, the address guard and one send (phase-5 plan D6, D9, R8, R9, R11; §13 done-when 4, 6, 16):
 *  the signer against the Standard Webhooks spec vector and an independent verifier written from the spec text (p2);
 *  every A13 address refused; a name with a public and a private answer refused; one DNS lookup per send (the pin);
 *  a redirect to an internal address is not followed; TLS verifies the host name; a drip receiver ends as `timeout`
 *  at ≈ 5 s (the total deadline, not the idle timer); URL parse errors answer a reason class only. */

import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { signWebhook, webhookHeaders } from '../src/webhooks/sign.ts';
import { addressAllowed, checkWebhookUrl, resolveChecked, GuardError } from '../src/webhooks/ssrf.ts';
import { sendAttempt } from '../src/webhooks/send.ts';
import { startReceiver, type Receiver } from './helpers/receiver.ts';

/** written from the spec text, independent of src/: v1 signatures, base64-decoded whsec_ key, ±5 min tolerance */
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

describe('Standard Webhooks signing (DW 6)', () => {
  it('matches the spec test vector', () => {
    expect(signWebhook('whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw', 'msg_p5jXN8AQM9LWM0D4loKWxJek', 1614265330, '{"test": 2432232314}'))
      .toBe('v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=');
  });
  it('verifies with the independent verifier; seconds, not ms; a changed body or id fails', () => {
    const secret = `whsec_${randomBytes(32).toString('base64')}`;
    const at = new Date('2026-12-21T10:00:00.900Z');
    const h = webhookHeaders(secret, 'msg_x', '{"a":1}', at);
    expect(h['webhook-timestamp']).toBe(String(Math.floor(at.getTime() / 1000)));
    expect(specVerify(secret, h, '{"a":1}', Math.floor(at.getTime() / 1000))).toBe('ok');
    expect(specVerify(secret, h, '{"a":2}', Math.floor(at.getTime() / 1000))).toBe('no matching signature');
    expect(specVerify(secret, { ...h, 'webhook-id': 'msg_y' }, '{"a":1}', Math.floor(at.getTime() / 1000))).toBe('no matching signature');
    expect(specVerify(secret, h, '{"a":1}', Math.floor(at.getTime() / 1000) + 360)).toBe('timestamp out of tolerance');
  });
});

describe('address guard (DW 4, A13)', () => {
  const refused = ['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1',
    '::1', '::', '::127.0.0.1', '::7f00:1', '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:0:7f00:1', '::ffff:169.254.169.254',
    '64:ff9b::a9fe:a9fe', '64:ff9b:1::a9fe:a9fe', '2001::1', '2001:db8::1', '2002:7f00:1::', '100::1', 'fc00::1', 'fd00::1', 'fe80::1', 'ff02::1', 'not-an-ip'];
  it.each(refused)('%s refused', (a) => { expect(addressAllowed(a)).toBe(false); });
  it.each(['8.8.8.8', '1.1.1.1', '2606:4700:4700::1111', '2a00:1450:4001:80b::200e', '::ffff:8.8.8.8'])('%s allowed', (a) => { expect(addressAllowed(a)).toBe(true); });
  it('a name with a public and a private answer is refused; a failing lookup is dns; IP literals and normalised IPv4 are checked', async () => {
    await expect(resolveChecked('mixed.test', async () => [{ address: '8.8.8.8', family: 4 }, { address: '10.0.0.1', family: 4 }])).rejects.toMatchObject({ reason: 'blocked_address' });
    await expect(resolveChecked('x.test', async () => { throw new Error('nx'); })).rejects.toBeInstanceOf(GuardError);
    await expect(resolveChecked('x.test', async () => { throw new Error('nx'); })).rejects.toMatchObject({ reason: 'dns' });
    for (const raw of ['https://2130706433/x', 'https://0x7f.1/x', 'https://[::ffff:7f00:1]/x']) {
      const c = checkWebhookUrl(raw);
      expect(c.ok).toBe(true);
      if (c.ok) await expect(resolveChecked(c.host, async () => [])).rejects.toMatchObject({ reason: 'blocked_address' });
    }
  });
  it('R10: URL problems answer a reason class only, never the URL', () => {
    const token = 'SECRETTOKEN' + randomBytes(4).toString('hex');
    for (const [raw, reason] of [[`https://hooks.example.com /services/${token}`, 'unparsable'], [`http://hooks.example.com/${token}`, 'not_https'], [`https://u:${token}@hooks.example.com/`, 'unparsable'], [42, 'unparsable']] as const) {
      const c = checkWebhookUrl(raw);
      expect(c).toEqual({ ok: false, reason });
      expect(JSON.stringify(c)).not.toContain(token);
    }
  });
});

describe('one send against a local receiver (DW 4, 16)', () => {
  let rx: Receiver;
  beforeAll(async () => { rx = await startReceiver(); });
  afterAll(async () => { await rx.close(); });

  it('200 delivered; DNS resolved once per send (pinned); TLS checks the host name', async () => {
    const before = rx.lookups();
    expect(await sendAttempt(rx.url('/ok'), {}, '{}', rx.send)).toEqual({ status: 200, errorClass: null });
    expect(rx.lookups() - before).toBe(1);
    // another name pinned to the same address: the certificate does not match
    const other = new URL(`https://evil.test:${rx.port}/ok`);
    const r = await sendAttempt(other, {}, '{}', { ...rx.send, resolver: async () => [{ address: '127.0.0.1', family: 4 }] });
    expect(r).toEqual({ status: null, errorClass: 'tls' });
  });

  it('the default guard refuses loopback before connecting; a changed DNS answer after the check is never used', async () => {
    const n = rx.got.length;
    expect(await sendAttempt(rx.url('/ok'), {}, '{}', { resolver: rx.send.resolver!, ca: rx.send.ca! })).toEqual({ status: null, errorClass: 'blocked_address' });
    let calls = 0;
    const flip = async () => { calls += 1; return [{ address: calls === 1 ? '127.0.0.1' : '10.9.9.9', family: 4 as const }]; };
    expect((await sendAttempt(rx.url('/ok'), {}, '{}', { ...rx.send, resolver: flip })).errorClass).toBeNull();
    expect(calls).toBe(1);
    expect(rx.got.length).toBe(n + 1);
  });

  it('a redirect to an internal address is not followed (redirect, one request)', async () => {
    const n = rx.got.length;
    expect(await sendAttempt(rx.url('/redirect'), {}, '{}', rx.send)).toEqual({ status: 302, errorClass: 'redirect' });
    expect(rx.got.length).toBe(n + 1);
  });

  it('status classes: 410 gone, 400 http_4xx, 503 http_5xx, 429 http_4xx', async () => {
    expect((await sendAttempt(rx.url('/s/410'), {}, '{}', rx.send)).errorClass).toBe('gone');
    expect((await sendAttempt(rx.url('/s/400'), {}, '{}', rx.send)).errorClass).toBe('http_4xx');
    expect((await sendAttempt(rx.url('/s/503'), {}, '{}', rx.send)).errorClass).toBe('http_5xx');
    expect(await sendAttempt(rx.url('/s/429'), {}, '{}', rx.send)).toEqual({ status: 429, errorClass: 'http_4xx' });
  });

  it('DW 16 (R8): a drip receiver ends as timeout at ≈ 5 s', async () => {
    const t0 = performance.now();
    const r = await sendAttempt(rx.url('/drip'), {}, '{}', rx.send);
    const ms = performance.now() - t0;
    expect(r.errorClass).toBe('timeout');
    expect(ms).toBeGreaterThan(4_800);
    expect(ms).toBeLessThan(6_000);
  }, 10_000);
});
