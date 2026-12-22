/** The secret box (phase-5 plan D7, D8, N2, R14): AES-256-GCM sealed text `v1.<kid>.<iv>.<ct>.<tag>` (base64url
 *  parts), used for a project webhook's URL and signing secret. The AAD binds a box to its project, its column and the
 *  project's `created_at` as epoch microseconds, so a box swapped between columns, moved to another project, or restored
 *  under a re-created project with the same id fails to open. `created_at` is read with ONE SQL fragment
 *  (`createdUsSql`) and the AAD is built by ONE function (`webhookAad`), shared by the server and the `secrets rotate`
 *  CLI: timestamp text differs by precision and session time zone, epoch microseconds do not (p12).
 *
 *  `kid` = the first 8 hex of SHA-256 of the key. The key itself never leaves this module and `SecretKeys` hides it from
 *  `JSON.stringify`, `util.inspect` and loggers. The decipher sets `authTagLength: 16`: without it a truncated tag
 *  is accepted (p1). */

import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { inspect } from 'node:util';

export const KEY_BYTES = 32;
export const MAX_PREVIOUS_KEYS = 4;

export type BoxColumn = 'url_box' | 'secret_box';

export class BoxError extends Error {
  readonly code: 'UNKNOWN_KEY_ID' | 'BOX_INVALID';
  constructor(code: 'UNKNOWN_KEY_ID' | 'BOX_INVALID', message: string) { super(message); this.name = 'BoxError'; this.code = code; }
}

/** the first 8 hex of SHA-256 of the key */
export function keyId(key: Buffer): string {
  return createHash('sha256').update(key).digest('hex').slice(0, 8);
}

/** The current key plus up to 4 previous ones (D8 (c)). Only `seal`/`open` read the bytes. */
export class SecretKeys {
  readonly #current: Buffer;
  readonly #previous: readonly Buffer[];
  readonly currentId: string;
  readonly previousIds: readonly string[];
  constructor(current: Buffer, previous: readonly Buffer[] = []) {
    if (current.length !== KEY_BYTES || previous.some((k) => k.length !== KEY_BYTES)) throw new Error('a secret key must be 32 bytes');
    this.#current = Buffer.from(current);
    this.#previous = previous.map((k) => Buffer.from(k));
    this.currentId = keyId(current);
    this.previousIds = this.#previous.map(keyId);
  }
  /** the key with this id, current first; null when none matches */
  find(id: string): Buffer | null {
    if (id === this.currentId) return this.#current;
    const i = this.previousIds.indexOf(id);
    return i >= 0 ? this.#previous[i]! : null;
  }
  current(): Buffer { return this.#current; }
  toJSON(): string { return '[secret keys]'; }
  [inspect.custom](): string { return '[secret keys]'; }
}

/** `created_at` (or another timestamptz column) as epoch microseconds text, lossless and session-time-zone free */
export function createdUsSql(column = 'created_at'): string {
  return `(extract(epoch FROM ${column}) * 1000000)::bigint::text`;
}

/** the AAD of a project webhook box; `createdUs` must come from `createdUsSql` */
export function webhookAad(projectId: string, column: BoxColumn, createdUs: string): string {
  if (!/^-?\d+$/.test(createdUs)) throw new Error('createdUs must be epoch microseconds from createdUsSql');
  return `project_webhooks:${projectId}:${column}:${createdUs}`;
}

export function seal(keys: SecretKeys, plain: string, aad: string): string {
  const key = keys.current();
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv, { authTagLength: 16 });
  c.setAAD(Buffer.from(aad, 'utf8'));
  const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return `v1.${keys.currentId}.${iv.toString('base64url')}.${ct.toString('base64url')}.${c.getAuthTag().toString('base64url')}`;
}

/** the key id a box was sealed under, or null for a malformed box */
export function boxKeyId(box: string): string | null {
  const p = box.split('.');
  return p.length === 5 && p[0] === 'v1' && /^[0-9a-f]{8}$/.test(p[1]!) ? p[1]! : null;
}

export function open(keys: SecretKeys, box: string, aad: string): string {
  const p = box.split('.');
  if (p.length !== 5 || p[0] !== 'v1') throw new BoxError('BOX_INVALID', 'not a v1 secret box');
  const key = keys.find(p[1]!);
  if (!key) throw new BoxError('UNKNOWN_KEY_ID', 'the box was sealed under a key that is not configured');
  try {
    const d = createDecipheriv('aes-256-gcm', key, Buffer.from(p[2]!, 'base64url'), { authTagLength: 16 });
    d.setAAD(Buffer.from(aad, 'utf8'));
    d.setAuthTag(Buffer.from(p[4]!, 'base64url'));
    return Buffer.concat([d.update(Buffer.from(p[3]!, 'base64url')), d.final()]).toString('utf8');
  } catch {
    throw new BoxError('BOX_INVALID', 'the box does not open (tampered, moved, or the wrong key)');
  }
}
