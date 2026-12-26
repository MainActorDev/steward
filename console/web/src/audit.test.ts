import { describe, expect, it } from 'vitest';
import { ACTION_WORDS, actionWords, auditSummary } from './audit';

describe('audit words and summaries (sketch admin.js:53-64)', () => {
  it('known actions in words, unknown ones raw', () => {
    expect(actionWords('key_revoked')).toBe('Revoked a key');
    expect(actionWords('something_new')).toBe('something_new');
  });
  it('summaries per action', () => {
    expect(auditSummary({ action: 'role_changed', detail: { from: 'member', to: 'admin' } })).toBe('role member → admin');
    expect(auditSummary({ action: 'project_updated', detail: { changes: { retentionUsageDays: { from: 30, to: null } } } })).toBe('retentionUsageDays 30 → forever');
    expect(auditSummary({ action: 'project_deleted', detail: { name: 'Bot', rows: { spans: 1200, usage: 3 } } })).toBe('Bot; 1,200 spans, 3 usage');
    expect(auditSummary({ action: 'key_created', detail: { label: 'prod', projectId: 'support-bot' } })).toBe('prod (support-bot)');
    expect(auditSummary({ action: 'invite_issued', detail: { expiresAt: '2026-12-19T10:00:00.000Z' } })).toBe('valid until 2026-12-19 10:00:00 UTC');
    expect(auditSummary({ action: 'user_disabled', detail: { sessionsDeleted: 2 } })).toBe('2 sessions signed out');
    expect(auditSummary({ action: 'setup_claimed', detail: null })).toBe('');
    // 6.3: approval decisions (never args or the reason text, which the detail does not hold)
    expect(actionWords('approval_decided')).toBe('Decided a tool call');
    expect(auditSummary({ action: 'approval_decided', detail: { projectId: 'support-bot', tool: 'issue_refund', runId: 'r1', decision: 'denied', edited: false, hasReason: true } })).toBe('denied issue_refund, with a reason (support-bot)');
    expect(auditSummary({ action: 'approval_decided', detail: { projectId: 'support-bot', tool: 'send_email', runId: 'r1', decision: 'edited', edited: true, hasReason: false } })).toBe('edited send_email (support-bot)');
    // 7.3: agent versions (D14: hash and size only; the note as a flag)
    expect(actionWords('agent_version_created')).toBe('Created an agent version');
    expect(actionWords('agent_alias_moved')).toBe('Moved an alias');
    expect(auditSummary({ action: 'agent_version_created', detail: { projectId: 'support-bot', agentId: 'support-bot', version: 7, configSha256: 'a'.repeat(64), bytes: 697, hasNote: true } })).toBe('support-bot v7, 697 B (support-bot project)');
    expect(auditSummary({ action: 'agent_version_created', detail: { projectId: 'shop', agentId: 'support-bot', version: 8, configSha256: 'b'.repeat(64), bytes: 4100, hasNote: false } })).toBe('support-bot v8, 4.1 KB (shop project)');
    expect(auditSummary({ action: 'agent_alias_moved', detail: { projectId: 'support-bot', agentId: 'support-bot', alias: 'prod', from: 6, to: 7 } })).toBe('prod v6 → v7 (support-bot project)');
    expect(auditSummary({ action: 'agent_alias_moved', detail: { projectId: 'support-bot', agentId: 'support-bot', alias: 'canary', from: null, to: 7 } })).toBe('canary created → v7 (support-bot project)');
    for (const a of ['agent_version_created', 'agent_alias_moved']) expect(Object.keys(ACTION_WORDS)).toContain(a);
  });
});

describe('steward serve S5: a serve key\'s limits change (the Edit limits dialog: "Every change is in the audit log")', () => {
  it('in words, with the changed fields from → to ("none" for no limit; money through the shared formatter)', () => {
    expect(actionWords('key_limits_updated')).toBe('Changed a key\'s limits');
    expect(auditSummary({ action: 'key_limits_updated', detail: { projectId: 'support-bot', label: 'serve (production)', changes: {
      budgetSoftUsd: { from: 15, to: null }, budgetHardUsd: { from: 20, to: 25.5 }, runsPerMinute: { from: null, to: 60 }, concurrentRuns: { from: 4, to: 2 },
    } } })).toBe('serve (production) (support-bot): soft limit $15.00 → none, hard limit $20.00 → $25.50, runs per minute none → 60, runs at once 4 → 2');
    expect(auditSummary({ action: 'key_limits_updated', detail: { projectId: 'p', label: 'k', changes: { budgetHardUsd: { from: 0.5, to: 0 } } } })).toBe('k (p): hard limit $0.5000 → $0.0000'); // the shared usd(): 4 decimals under $1
  });
});
