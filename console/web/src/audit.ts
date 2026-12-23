/** Audit rows in words (sketch admin.js:53-64): the action as a phrase and a one-line summary of `detail`. */
import type { AuditEntry } from './api/types';
import { abs, bytes, num } from './format';

export const ACTION_WORDS: Record<string, string> = {
  setup_claimed: 'Claimed the first admin', invite_accepted: 'Accepted an invite', password_reset: 'Reset a password', password_changed: 'Changed own password',
  password_reset_issued: 'Issued a reset link', user_created: 'Added a user', invite_issued: 'Issued an invite link', role_changed: 'Changed a role',
  user_disabled: 'Disabled a user', user_enabled: 'Enabled a user', user_renamed: 'Renamed a user', sessions_revoked_all: 'Signed everyone out',
  project_created: 'Created a project', project_updated: 'Changed project settings', project_deleted: 'Deleted a project', key_created: 'Created a key', key_revoked: 'Revoked a key',
  // run content (4.3; sketch content.js:356)
  content_deleted: 'Deleted run content', content_purged: 'Deleted all run content', redaction_rules_changed: 'Changed redaction rules',
  // approvals (6.3): the detail holds tool, decision, edited, hasReason, run id — never args or the reason text
  approval_decided: 'Decided a tool call',
  // agent versions (7.3; sketch agents.js:150-158, contract §19.12): hash, size and a has-note flag, never the config or
  // the note text (D14)
  agent_version_created: 'Created an agent version', agent_alias_moved: 'Moved an alias',
};

export function actionWords(action: string): string { return ACTION_WORDS[action] ?? action; }

export function auditSummary(a: Pick<AuditEntry, 'action' | 'detail'>): string {
  const d = (a.detail ?? {}) as Record<string, unknown>;
  const s = (v: unknown): string => (v === null ? 'forever' : String(v));
  switch (a.action) {
    case 'role_changed': return `role ${s(d['from'])} → ${s(d['to'])}`;
    case 'project_updated': return Object.entries((d['changes'] ?? {}) as Record<string, { from: unknown; to: unknown }>).map(([k, v]) => `${k} ${s(v.from)} → ${s(v.to)}`).join(', ');
    case 'project_deleted': return `${s(d['name'])}; ${Object.entries((d['rows'] ?? {}) as Record<string, number>).map(([k, v]) => `${num(v)} ${k}`).join(', ')}`;
    case 'key_created': case 'key_revoked': return `${s(d['label'])} (${s(d['projectId'])})`;
    case 'user_created': return `${s(d['email'])}, ${s(d['role'])}`;
    case 'invite_issued': case 'password_reset_issued': return `valid until ${abs(typeof d['expiresAt'] === 'string' ? d['expiresAt'] : null)}`;
    // run content (4.3; sketch content.js:357-362)
    case 'content_deleted': { const n = Array.isArray(d['runIds']) ? d['runIds'].length : 0; return `${num(Number(d['items'] ?? 0))} items, ${n} ${n === 1 ? 'run' : 'runs'} (${s(d['projectId'])})`; }
    case 'content_purged': return `${num(Number(d['items'] ?? 0))} items, ${num(Number(d['runs'] ?? 0))} runs (${s(d['projectId'])})`;
    case 'redaction_rules_changed': return `${Array.isArray(d['old']) ? d['old'].length : 0} → ${Array.isArray(d['new']) ? d['new'].length : 0} rules (${s(d['projectId'])})`;
    case 'approval_decided': return `${s(d['decision'])} ${s(d['tool'])}${d['hasReason'] === true ? ', with a reason' : ''} (${s(d['projectId'])})`;
    case 'agent_version_created': return `${s(d['agentId'])} v${s(d['version'])}, ${bytes(Number(d['bytes'] ?? 0))} (${s(d['projectId'])} project)`;
    case 'agent_alias_moved': return `${s(d['alias'])} ${d['from'] === null || d['from'] === undefined ? 'created' : `v${s(d['from'])}`} → v${s(d['to'])} (${s(d['projectId'])} project)`;
    case 'user_disabled': return `${s(d['sessionsDeleted'])} sessions signed out`;
    default: return '';
  }
}
