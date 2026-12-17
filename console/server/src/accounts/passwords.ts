/** Passwords (plan E2): Argon2id through Node's built-in `crypto.argon2` (async only), OWASP parameters m = 19,456 KiB,
 *  t = 2, p = 1, a 32-byte tag and a 16-byte random salt, stored as a PHC string. Verify reads the parameters from the
 *  stored string, so older hashes keep working when the defaults change. */

import { argon2, randomBytes, timingSafeEqual } from 'node:crypto';

export const ARGON2_PARAMS = { memory: 19_456, passes: 2, parallelism: 1, tagLength: 32 } as const;
export const PASSWORD_MIN = 12;
export const PASSWORD_MAX = 1_024;

/** the hash spy for tests (plan §5.9 done-when 9): every Argon2 run, hash or verify, counts one */
export const argon2Stats = { calls: 0 };

interface Params { memory: number; passes: number; parallelism: number; tagLength: number }

function run(message: string, nonce: Buffer, p: Params): Promise<Buffer> {
  argon2Stats.calls++;
  return new Promise((resolve, reject) => {
    argon2('argon2id', { message, nonce, ...p }, (err, key) => (err ? reject(err) : resolve(Buffer.from(key))));
  });
}

const b64 = (b: Buffer): string => b.toString('base64').replace(/=+$/, '');
const PHC = /^\$argon2id\$v=19\$m=(\d{1,7}),t=(\d{1,3}),p=(\d{1,3})\$([A-Za-z0-9+/]{11,64})\$([A-Za-z0-9+/]{22,128})$/;

export async function hashPassword(plain: string): Promise<string> {
  const salt = randomBytes(16);
  const tag = await run(plain, salt, ARGON2_PARAMS);
  const { memory, passes, parallelism } = ARGON2_PARAMS;
  return `$argon2id$v=19$m=${memory},t=${passes},p=${parallelism}$${b64(salt)}$${b64(tag)}`;
}

/** true when `plain` matches the PHC string; false for a wrong password or a string this module cannot read */
export async function verifyPassword(plain: string, stored: string): Promise<boolean> {
  const m = PHC.exec(stored);
  if (!m) return false;
  const p: Params = { memory: Number(m[1]), passes: Number(m[2]), parallelism: Number(m[3]), tagLength: 0 };
  // bounds: a tampered row must not turn one login into a 4 GiB hash
  if (p.memory < 8 * p.parallelism || p.memory > 262_144 || p.passes < 1 || p.passes > 10 || p.parallelism < 1 || p.parallelism > 16) return false;
  const expected = Buffer.from(m[5]!, 'base64');
  p.tagLength = expected.length;
  const actual = await run(plain, Buffer.from(m[4]!, 'base64'), p);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

let dummy: Promise<string> | null = null;
/** a hash of a random password: an unknown email still costs one verify, so timing does not reveal which emails exist */
export function dummyHash(): Promise<string> {
  dummy ??= hashPassword(randomBytes(24).toString('base64url'));
  return dummy;
}

/** one timed hash at boot (E1): the log line shows what a login costs on this machine */
export async function timeOneHash(): Promise<number> {
  const t0 = performance.now();
  await dummyHash();
  return Math.round(performance.now() - t0);
}
