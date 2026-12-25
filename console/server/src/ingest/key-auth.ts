/** Project-key authentication for `/v1` (E20, E32): `Authorization: Bearer stw_<key id>_<secret>`, parsed only with the
 *  fixed-length regex, looked up by key id, the secret's SHA-256 compared in constant time, then scope and revocation.
 *  Every refusal is the same 401 `KEY_INVALID` (unknown, malformed, wrong secret, revoked); a key of another scope is
 *  403 `KEY_SCOPE`. Runs in `onRequest`, before the body is read. */

import type { Pool } from 'pg';
import { HttpProblem } from '../http/problem.ts';
import { parseKey, secretHash, secretMatches, type RouteKeyScope } from '../projects/keys.ts';

export interface IngestKey { id: string; projectId: string }

/** where the refusal came from, for the log line (never the key itself) */
export type KeyRefusal = 'missing' | 'malformed' | 'unknown' | 'secret' | 'revoked';

export class KeyRefused extends HttpProblem {
  constructor(readonly reason: KeyRefusal, readonly keyId: string | null) {
    super(401, 'KEY_INVALID', 'the project key is missing, malformed, unknown or revoked', { 'www-authenticate': 'Bearer' });
  }
}

/** the 403 text per scope the route needs (the `ingest` text is the released one) */
const SCOPE_REFUSAL: Record<RouteKeyScope, string> = {
  ingest: 'this key may not be used for ingest',
  evals: 'this key may not post eval runs; create a key of scope evals',
};

/** phase-9 D14: a `serve` key on any route (every `/v1` route, `/otlp`), whatever scope the route takes */
export const SERVE_KEY_REFUSAL = 'this key is a serve key: give it to callers of steward serve; it cannot send data';

const BEARER = /^Bearer ([^\s]+)$/i;
/** compared against when the key id is unknown, so an unknown id costs the same as a wrong secret */
export const DUMMY_HASH = secretHash('steward-console-no-such-key');

export async function authenticateKey(pool: Pool, authorization: string | undefined, scope: RouteKeyScope): Promise<IngestKey> {
  if (!authorization) throw new KeyRefused('missing', null);
  const m = BEARER.exec(authorization);
  const parsed = m ? parseKey(m[1]!) : null;
  if (!parsed) throw new KeyRefused('malformed', null);
  const r = await pool.query<{ id: string; project_id: string; secret_sha256: Buffer; scope: string; revoked_at: Date | null }>(
    'SELECT id, project_id, secret_sha256, scope, revoked_at FROM project_keys WHERE id = $1', [parsed.keyId]);
  const row = r.rows[0];
  const ok = secretMatches(row?.secret_sha256 ?? DUMMY_HASH, parsed.secret);
  if (!row) throw new KeyRefused('unknown', parsed.keyId);
  if (!ok) throw new KeyRefused('secret', parsed.keyId);
  if (row.revoked_at !== null) throw new KeyRefused('revoked', parsed.keyId);
  if (row.scope !== scope) throw new HttpProblem(403, 'KEY_SCOPE', row.scope === 'serve' ? SERVE_KEY_REFUSAL : SCOPE_REFUSAL[scope]);
  return { id: row.id, projectId: row.project_id };
}
