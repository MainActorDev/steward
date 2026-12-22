/** G3 for stage 6.3 chunk C (§11.1 row 9, Done-when 10): the run page / peek / span approval note from the trace's
 *  `approval` field. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ApprovalsResponse, RunRow, SpanRow } from '@/api/types';
import { decidedNote, denyReason, gatedSpan, type SpanApproval } from '@/approvals';
import ApprovalNote from './ApprovalNote.vue';
import RunPeek from './RunPeek.vue';
import TracePage from '@/pages/TracePage.vue';
import { noteServerDate, resetServerClock } from '@/lib/serverClock';
import { mountApp, stubFetch } from './testMount';

const HOUR = 3_600_000;
const SERVER = Date.now() - HOUR; // the server clock is an hour behind the browser's
const iso = (ms: number): string => new Date(ms).toISOString();
const P = '/api/projects/support-bot';
const ap = (o: Partial<SpanApproval> = {}): SpanApproval => ({ id: 'ap-2', state: 'pending', outcome: null, decidedBy: null, expiresAt: iso(SERVER + 7 * 60_000 + 12_000), decidedAppGone: false, ...o });
const span = (o: Partial<SpanRow> = {}): SpanRow & { approval: SpanApproval } => ({
  spanId: 's-tool', parentSpanId: 'r1', runId: 'r1', kind: 'tool', name: 'tool.call', status: 'running', errorCode: null, startedAt: iso(SERVER - 60_000), endedAt: null,
  receivedAt: iso(SERVER), agentId: 'refund-agent', agentVersion: null, sessionId: null, attrs: { tool: 'send_email' }, usage: null, approval: ap(), ...o,
} as SpanRow & { approval: SpanApproval });
const inbox = (): ApprovalsResponse => ({ now: iso(SERVER), next: null, total: 1, approvals: [] });

describe('approval note helpers', () => {
  it('decidedNote: every state, too late from outcome (never a plain "Approved")', () => {
    expect(decidedNote(ap({ state: 'approved', decidedBy: 'Ana Lima' }), 'send_email', null)).toMatchObject({ tone: 'info', title: 'Approved by Ana Lima', body: 'send_email ran with the original arguments.' });
    expect(decidedNote(ap({ state: 'approved', decidedBy: 'Ana Lima <ana@example.org>' }), 'send_email', null).title).toBe('Approved by Ana Lima'); // D32
    expect(decidedNote(ap({ state: 'edited', decidedBy: 'Ana Lima' }), 'send_email', null)).toMatchObject({ title: 'Edited by Ana Lima', body: 'send_email ran with edited arguments.' });
    expect(decidedNote(ap({ state: 'denied', decidedBy: 'Ana Lima' }), 'send_email', 'customer opted out of email')).toMatchObject({ tone: 'warning', title: 'Denied by Ana Lima: “customer opted out of email”', body: 'The model was told the call was refused and continued.' });
    expect(decidedNote(ap({ state: 'approved', outcome: 'too_late', decidedBy: 'Rui Costa' }), 'send_email', null)).toMatchObject({ tone: 'warning', title: 'Approved by Rui Costa, too late: not run', body: 'The answer reached the app after its deadline, so send_email did not run (APPROVAL_TOO_LATE).' });
    expect(decidedNote(ap({ state: 'edited', outcome: 'too_late', decidedBy: 'Rui Costa' }), 'x', null).title).toBe('Edited by Rui Costa, too late: not run');
    expect(decidedNote(ap({ state: 'expired' }), 'send_email', null)).toMatchObject({ title: 'Approval timed out', body: 'Nobody decided before the deadline; the app denied send_email.' });
    expect(decidedNote(ap({ state: 'cancelled' }), 'send_email', null)).toMatchObject({ tone: 'info', title: 'Approval cancelled', body: 'The run was stopped while send_email waited.' });
    // D26: decided while the app was not waiting → recorded, the step never ran
    expect(decidedNote(ap({ state: 'approved', decidedBy: 'Ana Lima', decidedAppGone: true }), 'send_email', null)).toMatchObject({ title: 'Approved by Ana Lima', body: 'The app was not waiting, so send_email did not run.' });
  });
  it('denyReason from the span\'s own decision note; gatedSpan prefers a waiting call, else the latest', () => {
    expect(denyReason({ attrs: { decisions: [{ hook: 'steward.approvals', action: 'deny', reason: 'denied by Ana Lima: customer opted out of email' }] } }, 'Ana Lima')).toBe('customer opted out of email');
    expect(denyReason({ attrs: { decisions: [{ action: 'deny', reason: 'approval timed out' }] } }, null)).toBeNull();
    expect(denyReason({ attrs: {} }, 'x')).toBeNull();
    const a = span({ spanId: 'a', startedAt: iso(SERVER - 5000), approval: ap({ state: 'approved' }) });
    const b = span({ spanId: 'b', startedAt: iso(SERVER - 1000), approval: ap({ state: 'denied' }) });
    const c = span({ spanId: 'c', startedAt: iso(SERVER - 9000), approval: ap({ state: 'pending' }) });
    expect(gatedSpan([a, b])!.spanId).toBe('b');
    expect(gatedSpan([a, b, c])!.spanId).toBe('c');
    const plain = { ...span({ spanId: 'd' }) } as SpanRow; delete (plain as { approval?: unknown }).approval;
    expect(gatedSpan([plain])).toBeNull();
  });
});

describe('ApprovalNote (run page, peek, span)', () => {
  afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = ''; });

  it('waiting: "Waiting for approval: send_email", m:ss left on the server clock, "Open in Approvals" to the inbox row', async () => {
    stubFetch({ [`GET ${P}/approvals`]: inbox() });
    const { w } = await mountApp(ApprovalNote, { props: { span: span(), projectId: 'support-bot' } });
    expect(w.find('[data-approval-note=pending] strong').text()).toBe('Waiting for approval: send_email');
    expect(w.find('[data-approval-note=pending] p').text()).toMatch(/^7:1[12] left\. The run continues when an admin decides\. Open in Approvals$/);
    expect(w.find('a').attributes('href')).toBe('/p/support-bot/approvals?ap=ap-2');
    w.unmount();
  });

  it('D24: with no inbox answer the waiting note counts on the server clock from the last Date header', async () => {
    stubFetch({ [`GET ${P}/approvals`]: () => new Promise(() => {}) });
    noteServerDate(new Date(SERVER).toUTCString());
    const { w } = await mountApp(ApprovalNote, { props: { span: span(), projectId: 'support-bot' } });
    expect(w.find('[data-approval-note=pending] p').text()).toMatch(/^7:1\d left\./); // 0:00 on the browser clock (an hour ahead)
    w.unmount();
    resetServerClock();
  });

  it('decided: the decision from `approval` (too late from outcome) with a History link; in a span it takes the span class', async () => {
    const { w } = await mountApp(ApprovalNote, { props: { span: span({ status: 'error', approval: ap({ state: 'approved', outcome: 'too_late', decidedBy: 'Rui Costa' }) }), projectId: 'support-bot', inSpan: true } });
    const n = w.find('[data-approval-note=too_late]');
    expect(n.classes()).toEqual(expect.arrayContaining(['callout-warning', 'ap-spannote']));
    expect(n.find('strong').text()).toBe('Approved by Rui Costa, too late: not run');
    expect(n.find('a').attributes('href')).toBe('/p/support-bot/approvals');
    w.unmount();
  });

  it('the run peek shows the note of its run\'s gated call (before the content box); none without an approval', async () => {
    const run = { runId: 'r1', traceId: 'a'.repeat(32), parentSpanId: null, name: 'agent.run', parentRunId: null, status: 'running', errorCode: null, agentId: 'refund-agent', agentVersion: null,
      sessionId: null, startedAt: iso(SERVER - 90_000), endedAt: null, receivedAt: iso(SERVER), durationMs: null, hops: 1, modelCalls: 1, toolCalls: 1, tokens: 10, costUsd: 0.01, unpricedCalls: 0, current: null } as RunRow;
    stubFetch({ [`GET ${P}/runs/r1/trace`]: { run, spans: [span()], truncated: false }, [`GET ${P}/approvals`]: inbox() });
    const a = await mountApp(RunPeek, { props: { run, projectId: 'support-bot' } });
    expect(document.querySelector('[data-peek] [data-approval-note=pending] strong')!.textContent).toBe('Waiting for approval: send_email');
    a.w.unmount();
    document.body.innerHTML = '';
    vi.unstubAllGlobals();
    const plain = { ...span() } as SpanRow; delete (plain as { approval?: unknown }).approval;
    stubFetch({ [`GET ${P}/runs/r1/trace`]: { run, spans: [plain], truncated: false } });
    const b = await mountApp(RunPeek, { props: { run, projectId: 'support-bot' } });
    expect(document.querySelector('[data-approval-note]')).toBeNull();
    b.w.unmount();
  });

  it('the run page shows the gated call\'s note above the tree, and the span detail repeats it (Done-when 10)', async () => {
    const run = { runId: 'r1', traceId: 'a'.repeat(32), parentSpanId: null, name: 'agent.run', parentRunId: null, status: 'ok', errorCode: null, agentId: 'refund-agent', agentVersion: null,
      sessionId: null, startedAt: iso(SERVER - 90_000), endedAt: iso(SERVER - 10_000), receivedAt: iso(SERVER), durationMs: 80_000, hops: 1, modelCalls: 1, toolCalls: 1, tokens: 10, costUsd: 0.01, unpricedCalls: 0, current: null } as RunRow;
    const root = { ...span({ spanId: 'r1', parentSpanId: null, kind: 'run', name: 'agent.run', status: 'ok', endedAt: iso(SERVER - 10_000), attrs: {} }) } as SpanRow;
    delete (root as { approval?: unknown }).approval;
    const tool = span({ status: 'denied', endedAt: iso(SERVER - 20_000), attrs: { tool: 'send_email', decisions: [{ hook: 'steward.approvals', action: 'deny', reason: 'denied by Ana Lima: customer opted out of email' }] }, approval: ap({ state: 'denied', decidedBy: 'Ana Lima' }) });
    stubFetch({ [`GET ${P}/runs/r1/trace`]: { run, spans: [root, tool], truncated: false }, 'GET /api/projects': { projects: [] } });
    const me = { logins: true, actor: { kind: 'user', label: 'ana@example.com', role: 'admin' }, user: null };
    const { w } = await mountApp(TracePage, { props: { me }, path: '/p/support-bot/runs/r1?span=s-tool', pattern: '/p/:projectId/runs/:runId' });
    const notes = [...document.querySelectorAll('[data-approval-note=denied]')];
    const banner = notes.filter((n) => !n.closest('[data-span-detail]'));
    expect(banner).toHaveLength(1); // the run page's own note, above the tree
    expect(banner[0]!.querySelector('strong')!.textContent).toBe('Denied by Ana Lima: “customer opted out of email”');
    expect(banner[0]!.querySelector('p')!.textContent).toBe('The model was told the call was refused and continued. History');
    w.unmount();
  });
  it('a running run waiting on a gated call shows the approval note in place of "Still running" (approvals.js:208-212; vision pass)', async () => {
    const run = { runId: 'r1', traceId: 'a'.repeat(32), parentSpanId: null, name: 'agent.run', parentRunId: null, status: 'running', errorCode: null, agentId: 'refund-agent', agentVersion: null,
      sessionId: null, startedAt: iso(SERVER - 90_000), endedAt: null, receivedAt: iso(SERVER), durationMs: null, hops: 1, modelCalls: 1, toolCalls: 1, tokens: 10, costUsd: 0.01, unpricedCalls: 0, current: null } as RunRow;
    const root = { ...span({ spanId: 'r1', parentSpanId: null, kind: 'run', name: 'agent.run', status: 'running', endedAt: null, attrs: {} }) } as SpanRow;
    delete (root as { approval?: unknown }).approval;
    const tool = span({});
    const inbox = { now: iso(SERVER), next: null, total: 0, approvals: [] };
    stubFetch({ [`GET ${P}/runs/r1/trace`]: { run, spans: [root, tool], truncated: false }, 'GET /api/projects': { projects: [] }, [`GET ${P}/approvals`]: inbox });
    const me = { logins: true, actor: { kind: 'user', label: 'ana@example.com', role: 'admin' }, user: null };
    const { w } = await mountApp(TracePage, { props: { me }, path: '/p/support-bot/runs/r1', pattern: '/p/:projectId/runs/:runId' });
    expect(document.querySelector('[data-approval-note=pending]')).not.toBeNull();
    expect(document.querySelector('[data-callout=running]')).toBeNull();
    w.unmount();
    // without a waiting call the run page still says "Still running"
    stubFetch({ [`GET ${P}/runs/r1/trace`]: { run, spans: [root], truncated: false }, 'GET /api/projects': { projects: [] } });
    const b = await mountApp(TracePage, { props: { me }, path: '/p/support-bot/runs/r1', pattern: '/p/:projectId/runs/:runId' });
    expect(document.querySelector('[data-callout=running]')).not.toBeNull();
    b.w.unmount();
  });
});
