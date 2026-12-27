/** Audit rows in words (sketch admin.js:53-64): the action as a phrase and a one-line summary of `detail`. */
import type { AuditEntry } from './api/types';
import type { EvalGate } from './api/types';
import { aboutCases, evalPct, gateSummaryText, score2 } from './evals';
import { abs, bytes, num, usd } from './format';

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
  // evals (8.3; sketch evals.js:360-371, contract §20.13 S7): gate rules and counts only, never case data
  eval_gate_changed: 'Changed a gate', eval_suite_deleted: 'Deleted an eval suite', migrated_down: 'Rolled back the database schema',
  // reach (9.4; sketch reach.js:300, contract §21.8): prices as numbers only, counts for an import
  model_price_set: 'Set a model price', model_price_deleted: 'Deleted a model price', model_prices_imported: 'Imported model prices',
  project_delete_queued: 'Queued a project delete', project_purged: 'Finished a project delete',
  // steward serve S5 (the Edit limits dialog says "Every change is in the audit log"): the changed fields from → to
  key_limits_updated: 'Changed a key\'s limits',
};

type P = Record<string, number | null | undefined>;
const money = (v: unknown): string => (typeof v === 'number' ? usd(v)! : '—');
/** "in $2.50 → $3.00, out …": the changed fields only (in, out; then cache read / write when they changed); a first set
 *  lists the new in and out */
function priceChange(from: P | null, to: P): string {
  if (!from) return `in ${money(to['inputPerMTok'])}, out ${money(to['outputPerMTok'])}`;
  const F: [string, string][] = [['inputPerMTok', 'in'], ['outputPerMTok', 'out'], ['cacheReadPerMTok', 'cache read'], ['cacheWritePerMTok', 'cache write']];
  return F.filter(([k]) => (from[k] ?? null) !== (to[k] ?? null)).map(([k, w]) => `${w} ${money(from[k])} → ${money(to[k])}`).join(', ');
}

/** a serve key's limits change: the changed fields in the dialog's order, "none" for no limit, money through usd() */
const LIMIT_WORDS: [string, string, boolean][] = [['budgetSoftUsd', 'soft limit', true], ['budgetHardUsd', 'hard limit', true], ['runsPerMinute', 'runs per minute', false], ['concurrentRuns', 'runs at once', false]];
function limitChanges(ch: Record<string, { from: number | null; to: number | null }>): string {
  const v = (x: number | null | undefined, m: boolean): string => (typeof x !== 'number' ? 'none' : m ? usd(x)! : num(x));
  return LIMIT_WORDS.filter(([k]) => ch[k]).map(([k, w, m]) => `${w} ${v(ch[k]!.from, m)} → ${v(ch[k]!.to, m)}`).join(', ');
}

export function actionWords(action: string): string { return ACTION_WORDS[action] ?? action; }

export function auditSummary(a: Pick<AuditEntry, 'action' | 'detail'>): string {
  const d = (a.detail ?? {}) as Record<string, unknown>;
  const s = (v: unknown): string => (v === null ? 'forever' : String(v));
  switch (a.action) {
    case 'role_changed': return `role ${s(d['from'])} → ${s(d['to'])}`;
    case 'project_updated': return Object.entries((d['changes'] ?? {}) as Record<string, { from: unknown; to: unknown }>).map(([k, v]) => `${k} ${s(v.from)} → ${s(v.to)}`).join(', ');
    case 'project_deleted': return `${s(d['name'])}; ${Object.entries((d['rows'] ?? {}) as Record<string, number>).map(([k, v]) => `${num(v)} ${k}`).join(', ')}`;
    case 'key_created': case 'key_revoked': return `${s(d['label'])} (${s(d['projectId'])})${a.action === 'key_created' && d['scope'] === 'serve' ? ' · scope serve' : ''}`;
    case 'key_limits_updated': return `${s(d['label'])} (${s(d['projectId'])}): ${limitChanges((d['changes'] ?? {}) as Record<string, { from: number | null; to: number | null }>)}`;
    case 'model_price_set': return `Set the price of ${s(d['model'])}: ${priceChange((d['from'] ?? null) as P | null, (d['to'] ?? {}) as P)}`;
    case 'model_price_deleted': { const f = (d['from'] ?? {}) as P; return `Deleted the price of ${s(d['model'])} (was in ${money(f['inputPerMTok'])}, out ${money(f['outputPerMTok'])})`; }
    case 'model_prices_imported': return `Imported prices: ${num(Number(d['added'] ?? 0))} added, ${num(Number(d['changed'] ?? 0))} changed, ${num(Number(d['skipped'] ?? 0))} skipped`;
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
    case 'eval_gate_changed': return `${gateChange((d['from'] ?? null) as EvalGate | null, (d['to'] ?? null) as EvalGate | null)} (${s(d['projectId'])} project)`;
    case 'eval_suite_deleted': { const n = Number(d['runs'] ?? 0); return `${num(n)} ${n === 1 ? 'run' : 'runs'}, about ${aboutCases(Number(d['approxCases'] ?? 0))} case results (${s(d['projectId'])} project)`; }
    case 'migrated_down': {
      const k = Array.isArray(d['deletedEvalKeys']) ? d['deletedEvalKeys'].length : 0;
      return `${s(d['from'])} → ${s(d['to'])}; ${d['dump'] ? `dump ${s(d['dump'])}` : 'no dump'}${k ? `; ${k} evals ${k === 1 ? 'key' : 'keys'} deleted` : ''}${d['forced'] === true ? '; forced' : ''}`;
    }
    default: return '';
  }
}

/** a gate change in words (sketch evals.js:366-367): "none → pass rate ≥ 95%", "pass rate ≥ 85% → ≥ 90%; added
 *  helpfulness ≥ 0.80"; the baseline rule and the no-baseline choice by their own words; a clear "… → none" */
export function gateChange(from: EvalGate | null, to: EvalGate | null): string {
  if (!from) return `none → ${to ? gateSummaryText(to) : 'none'}`;
  if (!to) return `${gateSummaryText(from)} → none`;
  const out: string[] = [];
  const pr = (g: EvalGate): string => (g.minPassRate !== undefined ? `pass rate ≥ ${evalPct(g.minPassRate)}` : '');
  if (from.minPassRate !== to.minPassRate) {
    if (from.minPassRate === undefined) out.push(`added ${pr(to)}`);
    else if (to.minPassRate === undefined) out.push(`removed ${pr(from)}`);
    else out.push(`${pr(from)} → ≥ ${evalPct(to.minPassRate)}`);
  }
  const a = from.minScores ?? {}; const b = to.minScores ?? {};
  for (const [k, v] of Object.entries(b)) if (a[k] === undefined) out.push(`added ${k} ≥ ${score2(v)}`); else if (a[k] !== v) out.push(`${k} ≥ ${score2(a[k]!)} → ≥ ${score2(v)}`);
  for (const [k, v] of Object.entries(a)) if (b[k] === undefined) out.push(`removed ${k} ≥ ${score2(v)}`);
  const base = (g: EvalGate): string => (g.baseline ? gateSummaryText({ baseline: g.baseline, onMissingBaseline: g.onMissingBaseline }) : 'no baseline rule');
  if (JSON.stringify(from.baseline ?? null) !== JSON.stringify(to.baseline ?? null)) out.push(`${base(from)} → ${base(to)}`);
  if (from.onMissingBaseline !== to.onMissingBaseline) out.push(`when no baseline: ${from.onMissingBaseline} → ${to.onMissingBaseline}`);
  return out.length ? out.join('; ') : 'no change';
}

/** the audit row's target (sketch evals.js:364): an eval suite reads "eval suite <name>" (the project is in the summary);
 *  every other target as stored */
export function auditTarget(a: Pick<AuditEntry, 'targetType' | 'targetId'>): { type: string; id: string } {
  if (a.targetType === 'eval_suite' && a.targetId) return { type: 'eval suite', id: a.targetId.slice(a.targetId.indexOf('/') + 1) };
  return { type: a.targetType ?? '', id: a.targetId ?? '' };
}
