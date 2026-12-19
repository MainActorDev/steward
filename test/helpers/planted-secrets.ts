/** Planted secrets for the redaction tests (plan 20261219T000000Z-butler-console-v1-phase-4, D4 catch list from probe
 *  p3). Every value is built at run time from random characters, so no literal secret is ever committed. */

import { randomBytes } from 'node:crypto';
import type { BuiltinClass } from '../../src/console/redact.ts';

const ALNUM = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
export const alnum = (n: number): string => Array.from(randomBytes(n), (b) => ALNUM[b % 62]).join('');
const UPNUM = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
export const upnum = (n: number): string => Array.from(randomBytes(n), (b) => UPNUM[b % 36]).join('');
export const hex = (n: number): string => randomBytes(n).toString('hex');
export const dash = '-'.repeat(5);
export const pemBody = (bytes: number): string => (randomBytes(bytes).toString('base64').match(/.{1,64}/g) ?? []).join('\n');
export const pem = (bytes = 1200): string => `${dash}BEGIN RSA PRIV${'ATE'} KEY${dash}\n${pemBody(bytes)}\n${dash}END RSA PRIV${'ATE'} KEY${dash}`;
export const jwt = (h = 20, p = 40, s = 43): string => `eyJ${alnum(h)}.eyJ${alnum(p)}.${alnum(s)}`;

/** the p3 catch list: 25 planted values, each with the class that must redact it and the part that must disappear */
export function plantedValues(): Array<{ name: string; text: string; secret: string; cls: BuiltinClass }> {
  const v = (name: string, cls: BuiltinClass, secret: string, wrap: (s: string) => string = (s) => s) => ({ name, cls, secret, text: wrap(secret) });
  const sk = ['sk', alnum(48)].join('-');
  const ant = ['sk', 'ant', alnum(80)].join('-');
  const proj = ['sk', 'proj', alnum(60)].join('-');
  const pemKey = pem();
  return [
    v('openai sk-', 'api_key', sk, (s) => `key is ${s} ok`),
    v('anthropic sk-ant-', 'api_key', ant),
    v('openai sk-proj-', 'api_key', proj, (s) => `export OPENAI=${s}`),
    v('stripe sk_live_', 'api_key', `sk_${'live'}_${alnum(24)}`),
    v('aws AKIA', 'api_key', `AK${'IA'}${upnum(16)}`, (s) => `aws_access_key_id = ${s}`),
    v('github ghp_', 'api_key', `gh${'p'}_${alnum(36)}`, (s) => `token ${s}`),
    v('github_pat_', 'api_key', `github${'_pat'}_${alnum(22)}_${alnum(59)}`),
    v('slack xoxb-', 'api_key', `xo${'xb'}-${hex(6)}-${alnum(24)}`),
    v('google AIza', 'api_key', `AI${'za'}${alnum(35)}`),
    v('gitlab glpat-', 'api_key', `gl${'pat'}-${alnum(20)}`),
    v('npm_', 'api_key', `np${'m'}_${alnum(36)}`),
    v('hf_', 'api_key', `h${'f'}_${alnum(34)}`),
    v('steward key', 'api_key', `st${'w'}_${hex(8)}_${randomBytes(32).toString('base64url')}`),
    v('bearer header', 'bearer', `Bearer ${alnum(40)}`, (s) => `Authorization: ${s}`),
    v('basic header', 'bearer', `Basic ${Buffer.from(`user:${alnum(12)}`).toString('base64')}`, (s) => `Authorization: ${s}`),
    v('jwt', 'jwt', jwt()),
    v('pem rsa', 'private_key', pemKey),
    v('pem unterminated (cut)', 'private_key', pemKey.slice(0, 900)),
    v('json password', 'credential', `"pass${'word'}": "${alnum(14)}"`, (s) => `{${s}}`),
    v('env SECRET=', 'credential', `DB_SEC${'RET'}=${alnum(10)}-value-123`),
    v('yaml api_key', 'credential', `api_${'key'}: '${alnum(12)}'`),
    v('visa 16', 'card', '4111 1111 1111 1111', (s) => `card ${s} exp 12/29`),
    v('mastercard dashed', 'card', '5555-5555-5555-4444'),
    v('amex 15', 'card', '378282246310005'),
    v('visa no sep', 'card', '4012888888881881'),
  ];
}
