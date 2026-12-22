/** Stage 6.3 approvals screens (owner pick A1; sketch approvals.js) for the a11y sweep and the vision pairs: the
 *  inbox, its drawer and dialogs, History, the run page / peek notes, System's long-polls and the webhook events, each
 *  stubbed with the sketch's own sample data (approvals.js:23-62) so the pairs compare like for like. */
import type { Page } from '@playwright/test';
import { READS, transform } from './states.ts';

const SEC = 1000, MIN = 60 * SEC, HOUR = 60 * MIN;
const PID = '/p/support-bot';
const iso = (ms: number): string => new Date(ms).toISOString();
const RUN = ['5f0e3c9b1a7d2e84', '0c7b2a9e4d1f6a35', '3e91d0a7c5b2f468', 'a24f8c61d9e03b75', '9d3b6e0f2a8c4715', '6b1e9f2d4c0a8357', '2c8d5a1f7e3b9064', 'e7a0b4c9d2f15386', '41f6d8b3a9c0e275', 'b9c2e5f0a1d74368'];
const BIG = '{"report":"monthly-refunds","rows":[' + Array.from({ length: 14 }, (_, i) => `{"order_id":"ord_8${8200 + i}","amount_usd":${(12.5 + i * 3.25).toFixed(2)},"status":"refunded"}`).join(',') + ',{"order_id":"ord_88';
type Row = Record<string, unknown>;
const base = (now: number, o: Row): Row => ({
  spanId: '1111111111111111', traceId: 'a'.repeat(32), sessionId: null, state: 'pending', outcome: null, appGone: false, decidedAt: null, decidedBy: null, reason: null, editedArgs: null,
  decidedAppGone: false, lastPolledAt: iso(now - 6 * SEC), ...o,
  editable: o['argsRedactions'] === 0 && o['argsTruncated'] === false,
});
/** approvals.js PENDING() */
export function pending(now: number): Row[] {
  return [
    base(now, { id: 'ap-1', tool: 'issue_refund', runId: RUN[1], sessionId: 'conv_8f2a41d0c39e4b7aa1f3', createdAt: iso(now - 2 * MIN - 10 * SEC), expiresAt: iso(now + 48 * SEC),
      args: '{"order_id":"ord_88213","amount_usd":42.5,"currency":"USD","reason":"damaged on arrival"}', argsRedactions: 0, argsTruncated: false }),
    base(now, { id: 'ap-2', tool: 'send_email', runId: RUN[0], createdAt: iso(now - 4 * MIN - 31 * SEC), expiresAt: iso(now + 7 * MIN + 12 * SEC), lastPolledAt: iso(now - 11 * SEC),
      args: '{"to":"m.okafor@example.com","subject":"Your refund is on its way","headers":{"Authorization":"[REDACTED:bearer]"},[REDACTED:credential],"body":"Hi Maya, we refunded $42.50 to your card."}', argsRedactions: 2, argsTruncated: false }),
    base(now, { id: 'ap-3', tool: 'delete_customer_data', runId: RUN[5], sessionId: 'conv_31c0aa9e5d7741f2b8e6', createdAt: iso(now - 8 * MIN - 30 * SEC), expiresAt: iso(now + 21 * MIN + 30 * SEC), lastPolledAt: iso(now - 2 * MIN - 4 * SEC), appGone: true,
      args: '{"customer_id":"cus_51920","scope":["orders","messages"],"dry_run":false}', argsRedactions: 0, argsTruncated: false }),
    base(now, { id: 'ap-4', tool: 'export_report', runId: RUN[7], createdAt: iso(now - 1 * MIN - 55 * SEC), expiresAt: iso(now + 28 * MIN + 5 * SEC), lastPolledAt: iso(now - 3 * SEC), args: BIG, argsRedactions: 0, argsTruncated: true }),
  ];
}
const h = (now: number, o: Row): Row => base(now, { argsRedactions: 0, argsTruncated: false, args: '{}', createdAt: iso(now - 50 * HOUR), expiresAt: iso(now - 49 * HOUR), lastPolledAt: null, ...o });
/** approvals.js HIST() */
export function history(now: number): Row[] {
  return [
    h(now, { id: 'h-1', tool: 'issue_refund', state: 'approved', decidedBy: 'Ana Lima', decidedAt: iso(now - 12 * MIN), runId: RUN[3] }),
    h(now, { id: 'h-2', tool: 'send_email', state: 'denied', decidedBy: 'Ana Lima', decidedAt: iso(now - 41 * MIN), reason: 'customer opted out of email', runId: RUN[2] }),
    h(now, { id: 'h-3', tool: 'update_ticket_status', state: 'edited', decidedBy: 'Rui Costa', decidedAt: iso(now - 65 * MIN), runId: RUN[9] }),
    h(now, { id: 'h-4', tool: 'issue_refund', state: 'approved', outcome: 'too_late', decidedBy: 'Rui Costa', decidedAt: iso(now - 140 * MIN), runId: RUN[4] }),
    h(now, { id: 'h-5', tool: 'close_account', state: 'expired', decidedAt: iso(now - 182 * MIN), runId: RUN[6] }),
    h(now, { id: 'h-6', tool: 'send_sms', state: 'cancelled', decidedAt: iso(now - 344 * MIN), runId: RUN[8] }),
    h(now, { id: 'h-7', tool: 'add_ticket_note', state: 'edited', outcome: 'too_late', decidedBy: 'Ana Lima', decidedAt: iso(now - 26 * HOUR), runId: RUN[2] }),
    h(now, { id: 'h-8', tool: 'delete_customer_data', state: 'approved', decidedBy: 'Rui Costa', decidedAt: iso(now - 30 * HOUR), runId: RUN[5], decidedAppGone: true }),
  ];
}

export type ApState = 'normal' | 'one' | 'empty' | 'pend-empty' | 'hist-empty' | 'loading' | 'error' | 'race' | 'expired' | 'cancelled' | 'gone-decided' | 'secret';
const json = (body: unknown, status = 200) => ({ status, contentType: status >= 400 ? 'application/problem+json' : 'application/json', body: JSON.stringify(body) });
const APPROVALS_RE = /^\/api\/projects\/[^/]+\/approvals$/;
const DECISION_RE = /^\/api\/projects\/[^/]+\/approvals\/[^/]+\/decision$/;

/** GET inbox / history and POST decision, as the sketch's state draws them */
export const approvalStubs = (st: ApState) => async (p: Page): Promise<void> => {
  let decided: string | null = null;
  await p.route((u) => APPROVALS_RE.test(u.pathname), async (r) => {
    const now = Date.now();
    const u = new URL(r.request().url());
    if (u.searchParams.get('state') === 'decided') {
      const list = st === 'empty' || st === 'hist-empty' ? [] : history(now);
      // the row just decided moves to the top of History, as each sketch state draws it (approvals.js:150-160)
      const src = decided ? pending(now).find((x) => x['id'] === decided) : undefined;
      const state = st === 'race' ? 'approved' : st === 'expired' ? 'expired' : st === 'cancelled' ? 'cancelled' : 'approved';
      const top = src ? [h(now, { ...src, id: 'h-0', state, decidedBy: st === 'race' ? 'Rui Costa' : state === 'approved' ? 'Ana Lima <ana@example.org>' : null,
        decidedAt: iso(now - (st === 'race' ? 3 : 2) * SEC), decidedAppGone: src['appGone'] === true && state === 'approved', appGone: false })] : [];
      return r.fulfill(json({ now: iso(now), total: null, next: list.length ? 'c-2' : null, approvals: [...top, ...list] }));
    }
    if (st === 'loading') return; // never answered: the skeleton stays
    if (st === 'error') return r.fulfill(json({ status: 500, code: 'INTERNAL', title: 'x', detail: 'The Console answered with an error.', requestId: 'req-6d02b4' }, 500));
    let list = st === 'empty' || st === 'pend-empty' ? [] : st === 'one' ? pending(now).slice(0, 1) : pending(now);
    if (decided) list = list.filter((x) => x['id'] !== decided);
    return r.fulfill(json({ now: iso(now), next: null, total: list.length, approvals: list }));
  });
  await p.route((u) => DECISION_RE.test(u.pathname), async (r) => {
    const id = new URL(r.request().url()).pathname.split('/')[5]!;
    const now = Date.now();
    if (st === 'secret') return r.fulfill(json({ status: 400, code: 'APPROVAL_EDIT_SECRET', title: 'x', detail: 'the edited arguments contain a value that looks like a secret; secrets cannot be entered here' }, 400));
    decided = id;
    if (st === 'race') return r.fulfill(json({ status: 409, code: 'APPROVAL_ALREADY_DECIDED', title: 'x', detail: 'already approved by Rui Costa', state: 'approved', decidedBy: 'Rui Costa', decidedAt: iso(now - 3 * SEC) }, 409));
    if (st === 'expired') return r.fulfill(json({ status: 409, code: 'APPROVAL_EXPIRED', title: 'x', detail: 'x', state: 'expired' }, 409));
    if (st === 'cancelled') return r.fulfill(json({ status: 409, code: 'APPROVAL_CANCELLED', title: 'x', detail: 'x', state: 'cancelled' }, 409));
    const row = pending(now).find((x) => x['id'] === id)!;
    return r.fulfill(json({ ...row, state: 'approved', decidedBy: 'Ana Lima', decidedAt: iso(now), appGone: false }));
  });
};

export const atInbox = async (p: Page): Promise<void> => { await p.locator('#ap-h-wait').waitFor(); await p.waitForTimeout(400); };
export const openDialog = (button: string, then?: (p: Page) => Promise<void>) => async (p: Page): Promise<void> => {
  await p.locator('[data-ap-drawer]').waitFor();
  await p.click(button);
  await p.locator('[data-dialog]').waitFor();
  if (then) await then(p);
  await p.waitForTimeout(400);
};
export const decideVia = (button: string) => async (p: Page): Promise<void> => {
  await openDialog(button)(p);
  await p.click('[data-dialog] [data-ap-confirm]');
  await p.locator('[data-ap-notice]').waitFor();
  await p.waitForTimeout(400);
};

/** the featured run's send_email span carries the approval (approvals.js:214-224): waiting or a decided state */
export const traceApproval = (st: 'waiting' | 'toolate') => async (p: Page): Promise<void> => {
  await approvalStubs('normal')(p);
  // waiting: the run is still running, as the sketch's runById draws it (approvals.js:208)
  await transform(p, READS.trace, (t: { run: Row; spans: Row[] }) => ({
    ...t, run: st === 'waiting' ? { ...t.run, status: 'running', endedAt: null, durationMs: null } : t.run,
    spans: t.spans.map((s) => {
      if (s['kind'] !== 'tool' || (s['attrs'] as Row)['tool'] !== 'send_email') return s;
      const now = Date.now();
      if (st === 'waiting') return { ...s, status: 'running', errorCode: null, endedAt: null, attrs: { ...(s['attrs'] as Row), decisions: undefined }, approval: { id: 'ap-2', state: 'pending', outcome: null, decidedBy: null, expiresAt: iso(now + 7 * MIN + 12 * SEC), decidedAppGone: false } };
      return { ...s, status: 'denied', errorCode: 'APPROVAL_TOO_LATE', attrs: { ...(s['attrs'] as Row), decisions: [{ hook: 'steward.approvals', action: 'deny', reason: 'approval timed out' }] }, approval: { id: 'ap-2', state: 'approved', outcome: 'too_late', decidedBy: 'Rui Costa', expiresAt: iso(now - HOUR), decidedAppGone: false } };
    }),
  }));
};

/** System's long-polls (approvals.js:238-241): normal (4 + 1) or support-bot at its cap (50, 31, 12) */
export const sysPolls = (full: boolean) => (s: Row): Row => ({
  ...s, longPolls: { open: full ? 93 : 5, cap: 200, perProjectCap: 50, byProject: full ? [{ projectId: 'support-bot', open: 50 }, { projectId: 'code-review', open: 31 }, { projectId: 'docs-search', open: 12 }] : [{ projectId: 'support-bot', open: 4 }, { projectId: 'code-review', open: 1 }] },
});
export { PID as AP_PID };
