/** The audit log's only writer (plan §5.9 done-when 11; design "Audit log: one writer"). Rows keep the actor's label,
 *  so the name survives the user being disabled or deleted. Sign-in events go to `login_events`, never here (E28). */

import type { PoolClient } from 'pg';

/** who did it: a user, the built-in `local` actor (logins off), or the container shell (`cli`) */
export interface Actor {
  kind: 'user' | 'local' | 'cli' | 'system';
  userId: string | null;
  label: string;
  role: 'admin' | 'member';
}

export const LOCAL_ACTOR: Actor = { kind: 'local', userId: null, label: 'local (logins off)', role: 'admin' };
export const CLI_ACTOR: Actor = { kind: 'cli', userId: null, label: 'cli', role: 'admin' };
/** stage 5.2: the Console itself (a webhook disabled by a `410`) */
export const SYSTEM_ACTOR: Actor = { kind: 'system', userId: null, label: 'system', role: 'admin' };

export const userLabel = (u: { name: string; email: string }): string => `${u.name} <${u.email}>`;

export type AuditAction =
  | 'setup_claimed' | 'invite_accepted' | 'password_reset' | 'password_changed' | 'password_reset_issued'
  | 'user_created' | 'invite_issued' | 'role_changed' | 'user_disabled' | 'user_enabled' | 'user_renamed'
  | 'sessions_revoked_all' | 'project_created' | 'project_updated' | 'project_deleted' | 'key_created' | 'key_revoked'
  // stage 4.2 (phase-4 plan K13, K18, owner Q1)
  | 'redaction_rules_changed' | 'content_deleted' | 'content_purged'
  // stage 5.2 (phase-5 plan §13c, §10)
  | 'budget_updated' | 'webhook_set' | 'webhook_removed' | 'webhook_disabled' | 'webhook_tested' | 'webhook_secret_rotated' | 'secrets_rotated'
  // stage 6.2 (phase-6 plan §13c, D14): who decided which call; never args or reason text
  | 'approval_decided'
  // stage 7.2 (phase-7 plan D14): ids, versions, hash and size only; never the config or the note text
  | 'agent_version_created' | 'agent_alias_moved'
  // stage 8.2 (phase-8 plan §13c, D21): written by `steward-console migrate --down-to` (ids, dump file name, deleted key ids)
  | 'migrated_down'
  // stage 8.2 (phase-8 plan D15, D27): gate rules and counts only; never case text
  | 'eval_gate_changed' | 'eval_suite_deleted'
  // stage 9.2 (phase-9 plan §13d): model names and prices (numbers) only
  | 'model_price_set' | 'model_price_deleted' | 'model_prices_imported'
  // stage 9.2 (phase-9 D19): the background project delete (names and row counts only)
  | 'project_delete_queued' | 'project_purged'
  // steward serve S4 (§12d, owner decision 2): a serve key's limits or budget, the changed fields from → to (numbers)
  | 'key_limits_updated';

export interface AuditEntry {
  action: AuditAction;
  /** 9.4 (contract §21.8, sketch reach.js:301-305): `model` (id = the model name) for a price set / delete, `model_prices`
   *  (no id) for an import */
  targetType?: 'user' | 'project' | 'key' | 'sessions' | 'run' | 'session' | 'approval' | 'agent' | 'eval_suite' | 'model' | 'model_prices';
  targetId?: string;
  detail?: Record<string, unknown>;
  requestId?: string | null;
}

export async function audit(client: Pick<PoolClient, 'query'>, actor: Actor, e: AuditEntry): Promise<void> {
  await client.query(
    'INSERT INTO audit_log (actor_user_id, actor_label, action, target_type, target_id, detail, request_id) VALUES ($1, $2, $3, $4, $5, $6, $7)',
    [actor.userId, actor.label, e.action, e.targetType ?? null, e.targetId ?? null, JSON.stringify(e.detail ?? {}), e.requestId ?? null],
  );
}

export interface AuditRow { id: string; at: Date; actorLabel: string; action: string; targetType: string | null; targetId: string | null; detail: unknown }

/** newest first; `before` = an id from the previous page. ORDER BY names the table's column: a bare `id` is the
 *  output column `id::text`, which sorted 9 between 90 and 89 and put id 100 below 99 */
export async function listAudit(client: PoolClient, o: { before?: string; limit: number }): Promise<AuditRow[]> {
  const r = await client.query(
    `SELECT id::text, at, actor_label, action, target_type, target_id, detail FROM audit_log
      WHERE ($1::bigint IS NULL OR audit_log.id < $1::bigint) ORDER BY audit_log.id DESC LIMIT $2`,
    [o.before ?? null, o.limit],
  );
  return r.rows.map((x) => ({ id: x.id, at: x.at, actorLabel: x.actor_label, action: x.action, targetType: x.target_type, targetId: x.target_id, detail: x.detail }));
}
