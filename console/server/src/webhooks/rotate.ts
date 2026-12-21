/** Secret-key rotation (phase-5 plan D8, N4, N5, R17). The server records its current key id in the one-row
 *  `console_settings` table at every start (`recordKeyId`); `/readyz` is unchanged and never shows it. The CLI
 *  `steward-console secrets rotate` (`rotateSecrets`) re-seals every webhook box sealed under a `…_PREVIOUS` key with
 *  the current key, in one transaction:
 *   - it refuses with `ROTATE_SERVER_KEY_MISMATCH` when the running server recorded a different current key id (or
 *     none): the fixed order is set keys → restart → rotate;
 *   - it is idempotent (boxes already under the current key are left as they are), prints counts only and returns a
 *     non-zero exit when any box is under a key id it does not hold;
 *   - the AAD comes from the same `webhookAad()` and `createdUsSql()` the server uses (`WEBHOOK_ROW_SQL`);
 *   - audited `secrets_rotated` (counts, actor `cli`). Never prints or logs a key, a key id is printed only as
 *     "matches"/"differs". */

import type { Pool } from 'pg';
import { audit, CLI_ACTOR } from '../accounts/audit.ts';
import { tx } from '../db/pool.ts';
import { open, seal, webhookAad, type SecretKeys } from './box.ts';
import { WEBHOOK_ROW_SQL, type WebhookRow } from './store.ts';

export class RotateError extends Error {
  readonly code: 'ROTATE_SERVER_KEY_MISMATCH';
  constructor(message: string) { super(message); this.name = 'RotateError'; this.code = 'ROTATE_SERVER_KEY_MISMATCH'; }
}

/** at start: writes this instance's current key id; returns a warning when another instance recorded a key this one
 *  does not hold ("instances disagree on the secret key", §8b), else null */
export async function recordKeyId(pool: Pool, keys: SecretKeys): Promise<string | null> {
  const before = (await pool.query(`SELECT current_key_id FROM console_settings WHERE singleton`)).rows[0] as { current_key_id: string | null } | undefined;
  await pool.query(
    `INSERT INTO console_settings (singleton, current_key_id, key_id_set_at) VALUES (true, $1, now())
     ON CONFLICT (singleton) DO UPDATE SET current_key_id = EXCLUDED.current_key_id, key_id_set_at = EXCLUDED.key_id_set_at`, [keys.currentId]);
  const old = before?.current_key_id ?? null;
  if (old !== null && old !== keys.currentId && !keys.previousIds.includes(old)) {
    return 'instances disagree on the secret key: another instance recorded a key this one does not hold in STEWARD_CONSOLE_SECRET_KEY_PREVIOUS';
  }
  return null;
}

export interface RotateCounts { resealed: number; current: number; unknown: number }

export async function rotateSecrets(pool: Pool, keys: SecretKeys): Promise<RotateCounts> {
  return tx(pool, async (c) => {
    const s = (await c.query(`SELECT current_key_id FROM console_settings WHERE singleton FOR UPDATE`)).rows[0] as { current_key_id: string | null } | undefined;
    if (!s || s.current_key_id !== keys.currentId) {
      throw new RotateError('the running Console recorded a different current secret key (or none): set the new key as STEWARD_CONSOLE_SECRET_KEY on the server, restart it, then run rotate with the same environment');
    }
    const rows = (await c.query(`${WEBHOOK_ROW_SQL} ORDER BY w.project_id FOR UPDATE OF w`)).rows as WebhookRow[];
    const n: RotateCounts = { resealed: 0, current: 0, unknown: 0 };
    for (const r of rows) {
      if (r.key_id === keys.currentId) { n.current += 1; continue; }
      if (!keys.find(r.key_id)) { n.unknown += 1; continue; }
      const urlAad = webhookAad(r.project_id, 'url_box', r.created_us);
      const secretAad = webhookAad(r.project_id, 'secret_box', r.created_us);
      const url = open(keys, r.url_box, urlAad);
      const secret = open(keys, r.secret_box, secretAad);
      await c.query(`UPDATE project_webhooks SET url_box = $2, secret_box = $3, key_id = $4, updated_at = now() WHERE project_id = $1`,
        [r.project_id, seal(keys, url, urlAad), seal(keys, secret, secretAad), keys.currentId]);
      n.resealed += 1;
    }
    await audit(c, CLI_ACTOR, { action: 'secrets_rotated', detail: { ...n } });
    return n;
  });
}
