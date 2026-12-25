/** Stored project webhooks (phase-5 plan §7, D7, D11): the URL and the signing secret live only as secret boxes bound
 *  to the project, the column and the project's `created_at` (epoch microseconds, `createdUsSql`); the host is the only
 *  clear-text part. Used by the routes (chunk C's PUT), the test route and the sender. */

import type { Pool, PoolClient } from 'pg';
import { createdUsSql, open, seal, webhookAad, type SecretKeys } from './box.ts';
import { newWebhookSecret } from './sign.ts';

export interface OpenWebhook { projectId: string; url: string; host: string; secret: string; enabled: boolean }

export async function saveWebhook(db: Pool | PoolClient, keys: SecretKeys, projectId: string, url: URL, secret = newWebhookSecret()): Promise<{ secret: string; host: string } | null> {
  const p = (await db.query(`SELECT ${createdUsSql()} AS us FROM projects WHERE id = $1 AND deleting_at IS NULL`, [projectId]) /* phase-9 D19 (site 5) */).rows[0] as { us: string } | undefined;
  if (!p) return null;
  const host = url.hostname.replace(/^\[|\]$/g, '');
  await db.query(
    `INSERT INTO project_webhooks (project_id, url_box, url_host, secret_box, key_id, enabled) VALUES ($1, $2, $3, $4, $5, true)
     ON CONFLICT (project_id) DO UPDATE SET url_box = EXCLUDED.url_box, url_host = EXCLUDED.url_host, secret_box = EXCLUDED.secret_box,
       key_id = EXCLUDED.key_id, enabled = true, disabled_reason = NULL, updated_at = now()`,
    [projectId, seal(keys, url.href, webhookAad(projectId, 'url_box', p.us)), host, seal(keys, secret, webhookAad(projectId, 'secret_box', p.us)), keys.currentId]);
  return { secret, host };
}

/** the stored row with its `created_at` microseconds, for opening */
export const WEBHOOK_ROW_SQL = `SELECT w.project_id, w.url_box, w.url_host, w.secret_box, w.key_id, w.enabled, ${createdUsSql('p.created_at')} AS created_us
  FROM project_webhooks w JOIN projects p ON p.id = w.project_id`;

export interface WebhookRow { project_id: string; url_box: string; url_host: string; secret_box: string; key_id: string; enabled: boolean; created_us: string }

export function openWebhook(keys: SecretKeys, r: WebhookRow): OpenWebhook {
  return {
    projectId: r.project_id, host: r.url_host, enabled: r.enabled,
    url: open(keys, r.url_box, webhookAad(r.project_id, 'url_box', r.created_us)),
    secret: open(keys, r.secret_box, webhookAad(r.project_id, 'secret_box', r.created_us)),
  };
}
