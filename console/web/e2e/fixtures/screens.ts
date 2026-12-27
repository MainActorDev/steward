/** Every 3.2 screen × drawn state × role the sweeps visit (plan §10.2 item 6, §10.8 G4): `normal` against the seeded
 *  server, `empty` / `loading` / `error` and the contract states through `page.route()` stubs (states.ts). */
import type { Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { ADMIN_STATE, MEMBER_STATE, OFF_URL, ON_URL, PASSWORD, SEED_FILE, type Seed } from './env.ts';
import { READS, liveLost, problem, stub, transform } from './states.ts';
import { approvalStubs, atInbox, decideVia, openDialog, sysPolls, traceApproval } from './approvals-screens.ts';
import { agentStubs, runVersionStubs, traceVersionStub } from './agents-screens.ts';
import { EVAL_RUN_ID, evalStubs, LONG_CASE, OTHER_RUNS } from './evals-screens.ts';
import { reachScreens } from './reach-screens.ts';
import { serveScreens } from './serve-screens.ts';

export type Role = 'admin' | 'member' | 'off' | 'anon';
export interface Screen {
  id: string;
  /** a path, or one built from the seed (run ids exist only after the global setup) */
  path: string | ((s: Seed) => string);
  role: Role;
  /** swept at every width × theme (else 1280 and 375 × both themes) */
  full?: boolean;
  before?: (page: Page) => Promise<unknown>;
  after?: (page: Page) => Promise<void>;
  /** what the state is named for: for each selector, at least one element G5's viewport capture shows whole (inside the
   *  viewport and every scrolling box around it), checked by the G5 coverage test (steward serve S5) */
  shows?: string[];
  /** the same at 375 when the narrow layout can't show all of `shows` at once (a table scrolled sideways) */
  showsNarrow?: string[];
  /** G5 captures only this element (its box in the viewport), for a section whose surroundings tests running alongside
   *  change (the System page above the purge row grows with every unknown event and budget query those tests send) */
  clip?: string;
}

/** below 1024 px the sidebar is a drawer: open it first */
/** Opens the mobile sheet when the shell is the narrow one. Waits for the shell first: a one-shot `isVisible()` right
 *  after `goto` can run before the header renders, read "no menu button", skip the sheet, and leave the sidebar's
 *  controls hidden (G4 change-password 375 dark timed out this way on CI). */
const shellMenu = async (page: Page): Promise<void> => {
  const open = page.getByRole('button', { name: 'Open menu' });
  await open.or(page.locator('[data-user-menu]')).filter({ visible: true }).first().waitFor();
  if (await open.isVisible()) { await open.click(); await page.getByRole('dialog', { name: 'Main menu' }).waitFor(); }
};
const fill = async (page: Page, pairs: [string, string][]): Promise<void> => { for (const [l, v] of pairs) await page.getByLabel(l, { exact: true }).fill(v); };
const submitSetup = async (page: Page): Promise<void> => {
  await fill(page, [['Claim token', 'x'.repeat(43)], ['Your name', 'Ana Lima'], ['Email', 'ana@example.org'], ['Password', PASSWORD], ['Confirm password', PASSWORD]]);
  await page.getByRole('button', { name: 'Create admin account' }).click();
};
const CREATED = { key: { id: '7c1e9a04b2d35f68', label: 'production api', scope: 'ingest', createdAt: new Date().toISOString(), lastUsedAt: null, revokedAt: null, createdBy: 'Ana Lima <ana@example.org>' }, secret: 'stw_7c1e9a04b2d35f68_Qm9vdHN0cmFwLWtleS1zaG93bi1vbmNlLWU2ZQ' };

const PID = '/p/support-bot';
const unpriced = (u: { totals: Record<string, unknown>; previous: Record<string, unknown>; days: { byModel: Record<string, unknown>[] }[]; byModel: Record<string, unknown>[]; byAgent: Record<string, unknown>[] }) => ({
  ...u, totals: { ...u.totals, costUsd: null, unpricedCalls: u.totals['calls'], unpricedTokens: u.totals['tokens'] }, previous: { ...u.previous, costUsd: null },
  days: u.days.map((d) => ({ ...d, byModel: d.byModel.map((m) => ({ ...m, costUsd: null, unpricedCalls: m['calls'] })) })),
  byModel: u.byModel.map((m) => ({ ...m, costUsd: null, unpricedCalls: m['calls'], unpricedTokens: m['tokens'] })), byAgent: u.byAgent.map((m) => ({ ...m, costUsd: null, unpricedCalls: m['calls'] })),
});
const H = 3_600_000;
const ago = (ms: number): string => new Date(Date.now() - ms).toISOString();
/** the sketch's degraded System (admin.js:79, data.js:200-204): a failed backup with a stale dump, a failed restore
 *  check, retention failing twice, the disk at 86 %, a key with dropped events and skew */
const degraded = (s: { banners: unknown[]; jobs: { job: string; last: unknown; lastOkAt: unknown; nextAt: unknown }[]; storage: Record<string, unknown>; keys: Record<string, unknown>[] }) => ({
  ...s,
  banners: [
    { level: 'danger', code: 'BACKUP_FAILED', detail: { at: ago(6 * H), error: 'pg_dump: error: could not write to output file: No space left on device', nextAt: new Date(Date.now() + 20 * 60_000).toISOString() } },
    { level: 'warning', code: 'BACKUP_STALE', detail: { lastOkAt: ago(31 * H), nextAt: new Date(Date.now() + 20 * 60_000).toISOString() } },
    { level: 'danger', code: 'RESTORE_CHECK_FAILED', detail: { at: ago(4 * 24 * H), error: 'restored row counts differ (spans)' } },
    { level: 'warning', code: 'RETENTION_MISSED', detail: { at: ago(23 * 60_000), error: 'canceling statement due to statement timeout' } },
    { level: 'warning', code: 'DISK_HIGH', detail: { usedPct: 86, budgetSource: 'setting' } },
  ],
  jobs: s.jobs.map((j) => (j.job === 'backup'
    ? { ...j, last: { startedAt: ago(6 * H), endedAt: ago(6 * H - 3100), result: 'failed', durationMs: 3100, details: { file: 'steward-console.dump.part', error: 'pg_dump: error: could not write to output file: No space left on device', freeBytes: 410_000_000 } }, lastOkAt: ago(31 * H), nextAt: new Date(Date.now() + 20 * 60_000).toISOString() }
    : j.job === 'restore_check' ? { ...j, last: { startedAt: ago(4 * 24 * H), endedAt: ago(4 * 24 * H - 190_000), result: 'failed', durationMs: 190_000, details: { recorded: { spans: 318_220 }, counts: { spans: 318_219 }, differ: ['spans'], error: "restored counts differ from the dump's: spans" } }, lastOkAt: ago(11 * 24 * H) }
      : { ...j, last: { startedAt: ago(23 * 60_000), endedAt: ago(22 * 60_000), result: 'failed', durationMs: 60_000, details: { error: 'canceling statement due to statement timeout' } }, lastOkAt: ago(3 * H + 23 * 60_000) })),
  storage: { ...s.storage, backupFreeBytes: 410_000_000, usedPct: 86 },
});
const peekFirst = async (p: Page): Promise<void> => { await p.locator('[data-finished] tr[data-run]').first().click(); await p.locator('[data-peek]').waitFor(); await p.waitForTimeout(250); };
const peekRunning = async (p: Page): Promise<void> => { await p.locator('[data-running] tr[data-run]').first().click(); await p.locator('[data-peek]').waitFor(); await p.waitForTimeout(250); };
const nextErr = async (p: Page): Promise<void> => { await p.locator('[data-action="next-error"]').click(); await p.locator('.a-trace.has-detail').waitFor(); };

// ---------------------------------------------------------------- stage 4.3: run content (sketch content.js, A1)
const CONTENT = /^\/api\/projects\/[^/]+\/spans\/[^/]+\/content$/;
const tab = (s: Seed, span: keyof Seed['content'], run = s.featured.runId): string => `${PID}/runs/${run}?span=${s.content[span]}&tab=content`;
const contentShown = async (p: Page): Promise<void> => { await p.locator('[data-span-content]').waitFor(); await p.locator('[data-content-state], [data-problem], .c-skel').first().waitFor(); await p.waitForTimeout(200); };
const contentAs = (body: Record<string, unknown>) => (p: Page): Promise<void> => transform(p, CONTENT, (real: Record<string, unknown>) => ({ ...real, ...body }));
const DELETED = { state: 'deleted', items: [], next: null, prefix: null, deleted: { at: new Date(Date.now() - 2 * 86_400_000).toISOString(), by: 'Ana Lima <ana@example.org>', scope: 'run' } };
const limited = (s: { banners: unknown[]; redaction: unknown[]; keys: Record<string, unknown>[] }) => ({
  ...s,
  banners: [...s.banners, { level: 'warning', code: 'REDACTION_LIMITED', detail: { projects: ['support-bot'] } }],
  redaction: [{ projectId: 'support-bot', failedAt: ago(38 * 60_000), rule: 'order_ref', refused24h: { failed: 9, busy: 3, budget: 2 }, busyCaused24h: 0 }],
  keys: s.keys.map((k) => (k['projectId'] === 'support-bot' && String(k['label']).startsWith('production') ? { ...k, contentRefused24h: { REDACTION_FAILED: 41 } } : k)),
});
const failingRule = (b: { project: Record<string, unknown> }) => ({ project: { ...b.project, redactionFailedAt: ago(38 * 60_000), redactionFailedRule: 'order_ref', redactionRules: [...(b.project['redactionRules'] as unknown[]), { name: 'order_ref', pattern: '(\\w+\\s?)+#\\d+', flags: 'i' }] } });
const PROJECT_READ = /^\/api\/projects\/support-bot$/;
const atContent = async (p: Page): Promise<void> => { await p.locator('[data-run-content]').waitFor(); await p.waitForTimeout(300); };

// ---------------------------------------------------------------- stage 5.3: budgets (sketch budgets.js:22-61)
const BUDGET_RE = /^\/api\/projects\/support-bot\/budget$/;
const WEBHOOK_RE = /^\/api\/projects\/support-bot\/webhook$/;
const DELIV_RE = /^\/api\/projects\/support-bot\/webhook\/deliveries$/;
type BState = 'normal' | 'none' | 'hard' | '410' | 'key-missing';
/** the sketch's one-time secret (budgets.js:168), answered by the stubbed PUT for the reveal pair */
const SK_SECRET = 'whsec_k7Qm2Vx9pL4rTz8nB1cY6wE3aH5sJ0dFgU';
const budgetAnswer = (st: BState): Record<string, unknown> => {
  const period = { periodStart: '2026-12-01T00:00:00.000Z', periodEnd: '2027-01-01T00:00:00.000Z' };
  const soft = { threshold: 'soft', limitUsd: 40, spentUsd: 40.012907, crossedAt: ago(26 * H + 14 * 60_000), delivery: { status: 'delivered', attempt: 1, httpStatus: 204, errorClass: null } };
  const hard = { threshold: 'hard', limitUsd: 60, spentUsd: 60.018204, crossedAt: ago(38 * 60_000), delivery: { status: st === '410' ? 'refused' : 'delivered', attempt: 1, httpStatus: st === '410' ? 410 : 204, errorClass: st === '410' ? 'gone' : null } };
  if (st === 'none') return { budget: { state: 'none', spentUsd: 41.281734, softUsd: null, hardUsd: null, ...period }, calls: 1204, unpricedCalls: 18, alerts: [] };
  // the sketch's b-410 is soft spend with the disabled callout (budgets.js:24-38), so only `hard` is over the hard limit
  if (st === 'hard') return { budget: { state: 'hard', spentUsd: 60.018204, softUsd: 40, hardUsd: 60, ...period }, calls: 1771, unpricedCalls: 18, alerts: [soft, hard] };
  return { budget: { state: 'soft', spentUsd: 41.281734, softUsd: 40, hardUsd: 60, ...period }, calls: 1204, unpricedCalls: 18, alerts: [soft] };
};
const webhookAnswer = (st: BState): Record<string, unknown> => {
  if (st === 'key-missing') return { webhook: null, secretKey: 'missing' };
  if (st === '410') return { webhook: { host: 'alerts.example.org', enabled: false, disabledReason: 'gone', keyKnown: true, events: ['budget'], createdAt: ago(40 * 24 * H), updatedAt: ago(38 * 60_000), lastDelivery: { status: 'refused', attempt: 1, httpStatus: 410, errorClass: 'gone', createdAt: ago(38 * 60_000), finishedAt: ago(38 * 60_000) } }, secretKey: 'set' };
  return { webhook: { host: 'hooks.example.net', enabled: true, disabledReason: null, keyKnown: true, events: ['budget'], createdAt: ago(40 * 24 * H), updatedAt: ago(40 * 24 * H), lastDelivery: { status: 'delivered', attempt: 1, httpStatus: 204, errorClass: null, createdAt: ago(26 * H + 14 * 60_000), finishedAt: ago(26 * H + 14 * 60_000) } }, secretKey: 'set' };
};
const dRow = (id: string, o: Record<string, unknown>): Record<string, unknown> => ({ id, type: 'budget.soft', threshold: 'soft', period: '2026-12', attempt: 1, status: 'delivered', httpStatus: 204, errorClass: null, host: 'hooks.example.net', nextAttemptAt: null, createdAt: ago(26 * H + 14 * 60_000), finishedAt: ago(26 * H + 14 * 60_000), ...o });
const deliveriesAnswer = (st: BState): Record<string, unknown> => {
  if (st === 'key-missing') return { deliveries: [], next: null };
  const base = [
    dRow('0193e1a2-7c4d-7b0e-9f21-6a0d3e5b8c10', {}),
    dRow('0193dc40-11aa-7f3e-8e02-4b7c9d1e2f33', { type: 'budget.test', threshold: null, period: null, attempt: 3, status: 'failed', httpStatus: 503, errorClass: 'http_5xx', createdAt: ago(9 * 24 * H), finishedAt: ago(9 * 24 * H) }),
    dRow('0193dc3f-08b1-7d22-a4c5-91e2f0a7b644', { type: 'budget.test', threshold: null, period: null, attempt: 3, status: 'failed', httpStatus: null, errorClass: 'timeout', createdAt: ago(9 * 24 * H + 6 * 60_000), finishedAt: ago(9 * 24 * H + 6 * 60_000) }),
  ];
  if (st === '410') return { deliveries: [dRow('0193e7f0-2d11-7a90-b3c4-5e6f7a8b9c01', { type: 'budget.hard', threshold: 'hard', status: 'refused', httpStatus: 410, errorClass: 'gone', host: 'alerts.example.org', createdAt: ago(38 * 60_000), finishedAt: ago(38 * 60_000) }), ...base], next: 'x' };
  if (st === 'hard') return { deliveries: [dRow('0193e7f0-2d11-7a90-b3c4-5e6f7a8b9c01', { type: 'budget.hard', threshold: 'hard', attempt: 2, status: 'pending', httpStatus: 502, errorClass: 'http_5xx', nextAttemptAt: new Date(Date.now() + 4 * 60_000 + 12_000).toISOString(), createdAt: ago(38 * 60_000), finishedAt: null }), ...base], next: 'x' };
  return { deliveries: base, next: 'x' };
};
const budgetStubs = (st: BState) => async (p: Page): Promise<void> => {
  const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  await p.route((u) => BUDGET_RE.test(u.pathname), (r) => (r.request().method() === 'GET' ? r.fulfill(json(budgetAnswer(st))) : r.fallback()));
  await p.route((u) => WEBHOOK_RE.test(u.pathname), (r) => (r.request().method() === 'GET' ? r.fulfill(json(webhookAnswer(st)))
    : r.request().method() === 'PUT' ? r.fulfill(json({ secret: SK_SECRET, webhook: (webhookAnswer(st) as { webhook: unknown }).webhook })) : r.fallback()));
  await p.route((u) => DELIV_RE.test(u.pathname), (r) => r.fulfill(json(deliveriesAnswer(st))));
};
const atBudgets = async (p: Page): Promise<void> => { await p.locator('[data-budget-meter]').waitFor(); await p.locator('[data-webhook]:not([data-state="loading"])').waitFor(); await p.waitForTimeout(300); };
const atBanner = async (p: Page): Promise<void> => { await p.locator('[data-budget-banner]').waitFor(); await p.waitForTimeout(200); };
type SysB = { banners: unknown[]; webhooks: Record<string, unknown>; budgetQuery: Record<string, unknown> };
// the sketch's System section numbers (budgets.js:183-190): 7 delivered, p99 4 ms; a 410 counts as failed on the server
const sysBase = (s: SysB, w: Record<string, unknown>): SysB => ({ ...s, budgetQuery: { p99Ms: 4, samples: 120, errors: 0 }, webhooks: { ...s.webhooks, sender: 'running', inFlight: 0, cap: 16, pending: 1, unknownKeyWebhooks: 0, deliveries24h: { delivered: 7, failed: 0, failedProjects: [] }, ...w } });
const sysBudget = (s: SysB): SysB => ({
  ...sysBase(s, { deliveries24h: { delivered: 7, failed: 1, failedProjects: ['support-bot'] } }),
  banners: [...s.banners, { level: 'danger', code: 'WEBHOOK_DISABLED', detail: { projects: ['support-bot'] } }],
});
const sysKeyMissing = (s: SysB): SysB => sysBase(s, { secretKey: 'missing', sender: 'no_key', pending: 0, deliveries24h: { delivered: 0, failed: 0, failedProjects: [] } });
const sysJobsOff = (s: SysB): SysB => sysBase(s, { sender: 'off' });
const atSysB = async (p: Page): Promise<void> => { await p.locator('[data-secret-key]').waitFor(); await p.waitForTimeout(300); };
function BUDGET_SCREENS(): Screen[] {
  return [
    { id: 'budget-normal', path: `${PID}/budgets`, role: 'admin', full: true, before: budgetStubs('normal'), after: atBudgets },
    { id: 'budget-member', path: `${PID}/budgets`, role: 'member', before: budgetStubs('normal'), after: atBudgets },
    { id: 'budget-b-none', path: `${PID}/budgets`, role: 'admin', before: budgetStubs('none'), after: atBudgets },
    { id: 'budget-b-hard', path: `${PID}/budgets`, role: 'admin', before: budgetStubs('hard'), after: atBudgets },
    { id: 'budget-b-410', path: `${PID}/budgets`, role: 'admin', before: budgetStubs('410'), after: atBudgets },
    { id: 'budget-b-key-missing', path: `${PID}/budgets`, role: 'admin', before: budgetStubs('key-missing'), after: atBudgets },
    { id: 'runs-b-soft-banner', path: `${PID}/runs`, role: 'admin', before: budgetStubs('normal'), after: atBanner },
    { id: 'runs-b-hard-banner', path: `${PID}/runs`, role: 'admin', before: budgetStubs('hard'), after: atBanner },
    { id: 'system-b-410', path: '/admin/system', role: 'admin', before: (p) => transform(p, READS.system, sysBudget), after: async (p) => { await p.locator('[data-banner="WEBHOOK_DISABLED"]').waitFor(); await atSysB(p); } },
    { id: 'system-b-key-missing', path: '/admin/system', role: 'admin', before: (p) => transform(p, READS.system, sysKeyMissing), after: atSysB },
    { id: 'system-b-jobs-off', path: '/admin/system', role: 'admin', before: (p) => transform(p, READS.system, sysJobsOff), after: atSysB },
    // interactions: the one-time secret after Change URL → Save; soft 75 over hard 60 (budgets.js:103)
    { id: 'budget-b-reveal', path: `${PID}/budgets`, role: 'admin', before: budgetStubs('normal'), after: async (p) => {
      await atBudgets(p); await p.click('[data-change-url]'); await p.fill('#bu-url', 'https://hooks.example.net/steward'); await p.click('[data-save-url]');
      await p.locator('[data-secret]').waitFor(); await p.waitForTimeout(300); } },
    { id: 'budget-b-edit-error', path: `${PID}/budgets`, role: 'admin', before: budgetStubs('normal'), after: async (p) => {
      await atBudgets(p); await p.fill('#bu-soft', '75'); await p.fill('#bu-hard', '60'); await p.click('[data-save-limits]');
      await p.locator('#bu-soft-m').waitFor(); await p.waitForTimeout(200); } },
  ];
}

// ---------------------------------------------------------------- the budget deny box (FOLLOW-UPS; budgets.js:153-165)
/** the stopped run (sketch state `b-stopped`): the featured run ends `error` / `BUDGET_EXCEEDED`, and its last model call
 *  is the denied one, shaped as SDK 0.16.0 sends it (no usage, no served model: the call never ran) with the guard's
 *  note at the sketch's numbers (budgets.js:29, 164); `old` = an SDK ≤ 0.15 note (no `budget`). The denied span gets a
 *  fixed id (a leaf, so no parent link moves) for the `?span=` path. */
export const DENIED_SPAN = 'bd0000000000000d';
const DENY_REASON = "the project's monthly hard budget is reached: spent 60.018204 USD of the 60 USD hard limit for the period 2026-12-01T00:00:00.000Z – 2027-01-01T00:00:00.000Z";
const traceStopped = (old: boolean) => async (p: Page): Promise<void> => {
  await budgetStubs('hard')(p);
  type R = Record<string, unknown>;
  await transform(p, READS.trace, (t: { run: R; spans: R[] }) => {
    const models = t.spans.filter((x) => x['kind'] === 'model').sort((x, y) => String(x['startedAt']).localeCompare(String(y['startedAt'])));
    const last = models[models.length - 1]!;
    const note: R = { hook: 'steward.budget', action: 'deny', reason: DENY_REASON, code: 'BUDGET_EXCEEDED', ...(old ? {} : { budget: { state: 'hard', spentUsd: 60.018204, softUsd: 40, hardUsd: 60, periodEnd: '2027-01-01T00:00:00.000Z' } }) };
    const a = last['attrs'] as R;
    return {
      ...t, run: { ...t.run, status: 'error', errorCode: 'BUDGET_EXCEEDED' },
      spans: t.spans.map((x) => (x !== last ? (x['kind'] === 'run' && x['spanId'] === t.run['runId'] ? { ...x, status: 'error', errorCode: 'BUDGET_EXCEEDED' } : x)
        : { ...x, spanId: DENIED_SPAN, status: 'denied', errorCode: 'BUDGET_EXCEEDED', usage: null, attrs: { hop: a['hop'], requestedModel: a['requestedModel'], decisions: [note] } })),
    };
  });
};
const atDenied = async (p: Page): Promise<void> => { await p.locator('[data-span-detail] .callout').first().waitFor(); await p.waitForTimeout(300); };
function BUDGET_DENY_SCREENS(): Screen[] {
  return [
    { id: 'bu-trace-stopped', path: (s) => `${PID}/runs/${s.featured.runId}?span=${DENIED_SPAN}`, role: 'admin', full: true, before: traceStopped(false), after: atDenied },
    { id: 'bu-trace-stopped-old', path: (s) => `${PID}/runs/${s.featured.runId}?span=${DENIED_SPAN}`, role: 'admin', before: traceStopped(true), after: atDenied },
  ];
}

/** stage 6.3: approvals (sketch approvals.js, A1), stubbed with the sketch's sample data (approvals-screens.ts) */
function APPROVAL_SCREENS(): Screen[] {
  const IN = `${PID}/approvals`;
  const at = (q = '') => `${IN}${q}`;
  return [
    { id: 'ap-normal', path: at(), role: 'admin', full: true, before: approvalStubs('normal'), after: atInbox },
    { id: 'ap-one', path: at(), role: 'admin', before: approvalStubs('one'), after: atInbox },
    { id: 'ap-empty', path: at(), role: 'admin', before: approvalStubs('empty'), after: atInbox },
    { id: 'ap-hist-empty', path: at(), role: 'admin', before: approvalStubs('hist-empty'), after: atInbox },
    { id: 'ap-loading', path: at(), role: 'admin', before: approvalStubs('loading'), after: async (p) => { await p.locator('.skel-row').first().waitFor(); await p.waitForTimeout(200); } },
    { id: 'ap-error', path: at(), role: 'admin', before: approvalStubs('error'), after: async (p) => { await p.locator('[data-problem]').waitFor(); await p.waitForTimeout(200); } },
    { id: 'ap-member', path: at(), role: 'member', before: approvalStubs('normal'), after: atInbox },
    { id: 'ap-x-1', path: at('?ap=ap-1'), role: 'admin', full: true, before: approvalStubs('normal'), after: async (p) => { await p.locator('[data-ap-drawer]').waitFor(); await p.waitForTimeout(400); } },
    { id: 'ap-x-redacted', path: at('?ap=ap-2'), role: 'admin', before: approvalStubs('normal'), after: async (p) => { await p.locator('[data-ap-drawer]').waitFor(); await p.waitForTimeout(400); } },
    { id: 'ap-x-cut', path: at('?ap=ap-4'), role: 'admin', before: approvalStubs('normal'), after: async (p) => { await p.locator('[data-ap-drawer]').waitFor(); await p.waitForTimeout(400); } },
    { id: 'ap-x-gone', path: at('?ap=ap-3'), role: 'admin', before: approvalStubs('normal'), after: async (p) => { await p.locator('[data-ap-drawer]').waitFor(); await p.waitForTimeout(400); } },
    { id: 'ap-member-x-redacted', path: at('?ap=ap-2'), role: 'member', before: approvalStubs('normal'), after: async (p) => { await p.locator('[data-ap-drawer]').waitFor(); await p.waitForTimeout(400); } },
    { id: 'ap-approve', path: at('?ap=ap-1'), role: 'admin', before: approvalStubs('normal'), after: openDialog('[data-ap-approve]') },
    { id: 'ap-deny', path: at('?ap=ap-1'), role: 'admin', before: approvalStubs('normal'), after: openDialog('[data-ap-deny]') },
    { id: 'ap-edit', path: at('?ap=ap-1'), role: 'admin', before: approvalStubs('normal'), after: openDialog('[data-ap-edit]') },
    { id: 'ap-edit-invalid', path: at('?ap=ap-1'), role: 'admin', before: approvalStubs('normal'), after: openDialog('[data-ap-edit]', async (p) => { await p.fill('#ap-edit', '{"order_id":"ord_88213","amount_usd":40,'); await p.click('[data-dialog] [data-ap-confirm]'); await p.locator('[data-ap-edit-error]').waitFor(); }) },
    { id: 'ap-edit-secret', path: at('?ap=ap-1'), role: 'admin', before: approvalStubs('secret'), after: openDialog('[data-ap-edit]', async (p) => { await p.fill('#ap-edit', '{"order_id":"ord_88213","amount_usd":40,"api_key":"sk-live-x"}'); await p.click('[data-dialog] [data-ap-confirm]'); await p.locator('[data-ap-edit-error]').waitFor(); }) },
    { id: 'ap-approve-done', path: at('?ap=ap-1'), role: 'admin', before: approvalStubs('normal'), after: decideVia('[data-ap-approve]') },
    { id: 'ap-race', path: at('?ap=ap-1'), role: 'admin', before: approvalStubs('race'), after: decideVia('[data-ap-approve]') },
    { id: 'ap-expired-open', path: at('?ap=ap-1'), role: 'admin', before: approvalStubs('expired'), after: decideVia('[data-ap-deny]') },
    { id: 'ap-cancelled', path: at('?ap=ap-2'), role: 'admin', before: approvalStubs('cancelled'), after: decideVia('[data-ap-deny]') },
    { id: 'ap-gone-decided', path: at('?ap=ap-3'), role: 'admin', before: approvalStubs('normal'), after: decideVia('[data-ap-approve]') },
    { id: 'ap-trace-waiting', path: (s) => `${PID}/runs/${s.featured.runId}`, role: 'admin', before: traceApproval('waiting'), after: async (p) => { await p.locator('[data-approval-note]').first().waitFor(); await p.waitForTimeout(300); } },
    { id: 'ap-trace-toolate', path: (s) => `${PID}/runs/${s.featured.runId}`, role: 'admin', before: traceApproval('toolate'), after: async (p) => { await p.locator('[data-approval-note]').first().waitFor(); await p.waitForTimeout(300); } },
    { id: 'ap-peek-waiting', path: (s) => `${PID}/runs?run=${s.featured.runId}`, role: 'admin', before: traceApproval('waiting'), after: async (p) => { await p.locator('[data-peek] [data-approval-note]').waitFor(); await p.waitForTimeout(300); } },
    { id: 'ap-system-polls', path: '/admin/system', role: 'admin', before: (p) => transform(p, READS.system, sysPolls(false)), after: async (p) => { await p.locator('[data-long-polls]').waitFor(); await p.waitForTimeout(300); } },
    { id: 'ap-system-polls-full', path: '/admin/system', role: 'admin', before: (p) => transform(p, READS.system, sysPolls(true)), after: async (p) => { await p.locator('[data-polls-full]').waitFor(); await p.waitForTimeout(300); } },
    { id: 'ap-events', path: `${PID}/budgets`, role: 'admin', before: budgetStubs('normal'), after: async (p) => { await atBudgets(p); await p.locator('[data-webhook-events]').waitFor(); } },
    { id: 'ap-events-none', path: `${PID}/budgets`, role: 'admin', before: budgetStubs('normal'), after: async (p) => { await atBudgets(p); await p.uncheck('[data-event=budget]'); await p.locator('[data-events-none]').waitFor(); } },
  ];
}

/** stage 8.3: evals (owner pick E1, sketch evals.js), stubbed with the sketch's sample data (evals-screens.ts) */
function EVAL_SCREENS(): Screen[] {
  const EVL = `${PID}/evals`;
  const SU = `${EVL}/support-replies`;
  const at = (sel: string) => async (p: Page): Promise<void> => { await p.locator(sel).first().waitFor(); await p.waitForTimeout(300); };
  // the page's trend under the dialog's backdrop: unmasked here (G5 masks [data-chart-svg] over everything, which would
  // cover the middle of the dialog); the stub's answers are relative to its clock, so it holds still
  const dlg = (button: string) => async (p: Page): Promise<void> => { await p.locator(button).first().waitFor(); await p.evaluate(() => { document.querySelectorAll('[data-chart-svg]').forEach((e) => e.removeAttribute('data-chart-svg')); }); await p.locator(button).first().click(); await p.locator('[data-dialog]').waitFor(); await p.waitForTimeout(500); };
  return [
    { id: 'ev-list', path: EVL, role: 'admin', full: true, before: evalStubs('normal'), after: at('[data-table=eval-suites]') },
    { id: 'ev-suite', path: SU, role: 'admin', full: true, before: evalStubs('normal'), after: at('[data-table=eval-runs]') },
    { id: 'ev-run', path: `${SU}/runs/${EVAL_RUN_ID}`, role: 'admin', full: true, before: evalStubs('normal'), after: at('[data-table=eval-cases]') },
    { id: 'ev-case', path: `${SU}/cases?id=${encodeURIComponent(LONG_CASE)}`, role: 'admin', full: true, before: evalStubs('normal'), after: at('[data-table=eval-case-history]') },
    { id: 'ev-dense', path: `${EVL}/triage-routing?range=90`, role: 'admin', full: true, before: evalStubs('normal'), after: at('[data-table=eval-runs]') },
    { id: 'ev-nogate', path: `${EVL}/retrieval-kb`, role: 'admin', full: true, before: evalStubs('normal'), after: at('[data-table=eval-runs]') },
    { id: 'ev-run-pass', path: `${SU}/runs/${OTHER_RUNS.pass}`, role: 'admin', full: true, before: evalStubs('normal'), after: at('[data-table=eval-cases]') },
    { id: 'ev-run-none', path: `${EVL}/retrieval-kb/runs/${OTHER_RUNS.kb}`, role: 'admin', full: true, before: evalStubs('normal'), after: at('[data-table=eval-cases]') },
    { id: 'ev-run1k', path: `${EVL}/triage-routing/runs/${OTHER_RUNS.triage}`, role: 'admin', full: true, before: evalStubs('normal'), after: at('[data-table=eval-cases]') },
    { id: 'ev-list-empty', path: EVL, role: 'admin', before: evalStubs('empty'), after: at('[data-empty]') },
    { id: 'ev-list-member', path: EVL, role: 'member', before: evalStubs('normal'), after: at('[data-table=eval-suites]') },
    { id: 'ev-suite-member', path: SU, role: 'member', before: evalStubs('normal'), after: at('[data-table=eval-runs]') },
    { id: 'ev-run-member', path: `${SU}/runs/${EVAL_RUN_ID}`, role: 'member', before: evalStubs('normal'), after: at('[data-table=eval-cases]') },
    { id: 'ev-gate', path: SU, role: 'admin', before: async (p) => { await evalStubs('normal')(p); await agentStubs('normal')(p); }, after: dlg('[data-ev-edit-gate]') },
  ];
}

/** stage 8.3: the released screens with eval runs (sketch evals.js runs-hidden / errors / system states): the seed has no
 *  eval runs, so the server's own answer is fetched and only `evalRuns` / `evalPurge` (and, for "only eval runs", the
 *  rows) are replaced — every other byte is the server's */
function EVAL_RELEASED_SCREENS(): Screen[] {
  const patch = (re: RegExp, f: (j: Record<string, unknown>, u: URL) => Record<string, unknown>) => async (p: Page): Promise<void> => {
    await p.route((u) => re.test(u.pathname), async (r) => {
      if (r.request().method() !== 'GET') return r.fallback();
      const res = await r.fetch();
      return r.fulfill({ response: res, json: f(await res.json() as Record<string, unknown>, new URL(r.request().url())) });
    });
  };
  const RUNS = /^\/api\/projects\/support-bot\/runs$/;
  const ERRS = /^\/api\/projects\/support-bot\/errors$/;
  const evalRuns = (count: number, capped = false) => (j: Record<string, unknown>, u: URL) => ({ ...j, evalRuns: { count, capped, included: u.searchParams.get('includeEval') === '1' } });
  const at = (sel: string) => async (p: Page): Promise<void> => { await p.locator(sel).first().waitFor(); await p.waitForTimeout(300); };
  // the purge row sits below the fold: scrolled to its heading, and G5 clips the capture to the section (`clip`)
  const purgeAt = async (p: Page): Promise<void> => { await p.locator('#sys-ev').waitFor(); await p.locator('#sys-ev').evaluate((e) => e.scrollIntoView({ block: 'start' })); await p.waitForTimeout(300); };
  const purge = (v: Record<string, unknown>) => patch(/^\/api\/system$/, (j) => ({ ...j, evalPurge: { runs: 0, approxCases: 0, startedAt: null, waiting: null, lastError: null, ...v } }));
  const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
  return [
    { id: 'runs-ev', path: `${PID}/runs`, role: 'admin', before: patch(RUNS, evalRuns(312)), after: at('[data-ev-hidden]') },
    { id: 'runs-ev-on', path: `${PID}/runs?includeEval=1`, role: 'admin', before: patch(RUNS, evalRuns(312)), after: at('[data-ev-hidden]') },
    { id: 'runs-ev-cap', path: `${PID}/runs`, role: 'admin', before: patch(RUNS, evalRuns(1000, true)), after: at('[data-ev-hidden]') },
    { id: 'runs-ev-only', path: `${PID}/runs`, role: 'admin', before: patch(RUNS, (j, u) => ({ ...evalRuns(312)(j, u), runs: [], running: null, runningTotal: null, next: null, prev: null })), after: at('[data-runs-eval-only]') },
    { id: 'errors-ev', path: `${PID}/errors`, role: 'admin', before: patch(ERRS, evalRuns(312)), after: at('[data-ev-hidden]') },
    { id: 'system-purge-idle', path: '/admin/system', role: 'admin', before: purge({}), after: purgeAt, clip: '[data-eval-purge]' },
    { id: 'system-purge-running', path: '/admin/system', role: 'admin', before: purge({ runs: 1, approxCases: 9_190, startedAt: ago(40_000) }), after: purgeAt, clip: '[data-eval-purge]' },
    { id: 'system-purge-off', path: '/admin/system', role: 'admin', before: purge({ runs: 1, approxCases: 9_190, waiting: 'jobs_off' }), after: purgeAt, clip: '[data-eval-purge]' },
    { id: 'system-purge-err', path: '/admin/system', role: 'admin', before: purge({ runs: 1, approxCases: 9_190, startedAt: ago(300_000), lastError: { at: ago(180_000), code: '57014' } }), after: purgeAt, clip: '[data-eval-purge]' },
  ];
}

/** stage 7.3: agents (sketch agents.js, A1 with E1 + E2), stubbed with the sketch's sample data (agents-screens.ts) */
function AGENT_SCREENS(): Screen[] {
  const AG = `${PID}/agents`;
  const SB = `${AG}/support-bot`;
  const at = (sel: string) => async (p: Page): Promise<void> => { await p.locator(sel).first().waitFor(); await p.waitForTimeout(300); };
  const dlg = (button: string, then?: (p: Page) => Promise<void>) => async (p: Page): Promise<void> => {
    await p.locator(button).first().waitFor(); await p.locator(button).first().click(); await p.locator('[data-dialog]').waitFor();
    await p.locator('[data-dialog] [data-create-form], [data-dialog] [data-move-what], [data-dialog] #ag-a-n').first().waitFor();
    if (then) await then(p);
    await p.waitForTimeout(300);
  };
  const save = async (p: Page): Promise<void> => { await p.click('[data-dialog] [data-create-save]'); await p.locator('[data-create-error]').waitFor(); };
  const invalid = async (p: Page): Promise<void> => { await p.fill('[aria-label="Param 2 value (JSON)"]', '{"soft": 800}'); await save(p); };
  const secret = async (p: Page): Promise<void> => { await p.click('[data-add-param]'); await p.fill('[aria-label="Param 4 key"]', 'sk-proj-0000000000000000'); await p.fill('[aria-label="Param 4 value (JSON)"]', '"x"'); await save(p); };
  return [
    { id: 'ag-list', path: AG, role: 'admin', full: true, before: agentStubs('normal'), after: at('[data-table=agents]') },
    { id: 'ag-list-member', path: AG, role: 'member', before: agentStubs('normal'), after: at('[data-table=agents]') },
    { id: 'ag-list-empty', path: AG, role: 'admin', before: agentStubs('empty'), after: at('[data-empty]') },
    { id: 'ag-list-empty-member', path: AG, role: 'member', before: agentStubs('empty'), after: at('[data-empty]') },
    { id: 'ag-list-loading', path: AG, role: 'admin', before: agentStubs('loading'), after: at('.skel-row') },
    { id: 'ag-list-error', path: AG, role: 'admin', before: agentStubs('error'), after: at('[data-problem]') },
    { id: 'ag-agent', path: SB, role: 'admin', full: true, before: agentStubs('normal'), after: at('[data-table=versions]') },
    { id: 'ag-agent-member', path: SB, role: 'member', before: agentStubs('normal'), after: at('[data-table=versions]') },
    { id: 'ag-agent-triage', path: `${AG}/triage`, role: 'admin', before: agentStubs('normal'), after: at('[data-ver-more]') },
    { id: 'ag-agent-aliases', path: `${SB}?tab=aliases`, role: 'admin', full: true, before: agentStubs('normal'), after: at('[data-table=aliases]') },
    { id: 'ag-agent-aliases-member', path: `${SB}?tab=aliases`, role: 'member', before: agentStubs('normal'), after: at('[data-table=aliases]') },
    { id: 'ag-agent-history', path: `${SB}?tab=history&alias=prod`, role: 'admin', before: agentStubs('normal'), after: at('[data-table=alias-moves]') },
    { id: 'ag-agent-no-aliases', path: `${AG}/order-status?tab=aliases`, role: 'admin', before: agentStubs('normal'), after: at('[data-empty]') },
    { id: 'ag-agent-hist-empty', path: `${AG}/order-status?tab=history`, role: 'admin', before: agentStubs('normal'), after: at('[data-hist-empty]') },
    { id: 'ag-agent-loading', path: SB, role: 'admin', before: agentStubs('loading'), after: at('.skel-row') },
    { id: 'ag-agent-error', path: SB, role: 'admin', before: agentStubs('error'), after: at('[data-problem]') },
    { id: 'ag-agent-created', path: SB, role: 'admin', before: agentStubs('ag-created'), after: async (p) => {
      await dlg('[data-create-version]')(p); await p.fill('#ag-c-p', (await p.inputValue('#ag-c-p')).replace('over $500', 'over $300')); await p.fill('#ag-c-n', 'Escalate orders over $300');
      await p.click('[data-dialog] [data-create-save]'); await p.locator('[data-table=versions] tr[aria-selected=true]').waitFor(); await p.waitForTimeout(300); } },
    { id: 'ag-agent-ghost', path: `${AG}/ghost`, role: 'admin', before: agentStubs('normal'), after: at('[data-empty]') },
    { id: 'ag-version', path: `${SB}/versions/7`, role: 'admin', full: true, before: agentStubs('normal'), after: at('[data-prompt]') },
    { id: 'ag-version-member', path: `${SB}/versions/7`, role: 'member', before: agentStubs('normal'), after: at('[data-prompt]') },
    { id: 'ag-version-99', path: `${SB}/versions/99`, role: 'admin', before: agentStubs('normal'), after: at('[data-empty]') },
    { id: 'ag-diff', path: `${SB}/versions/7?compare=6`, role: 'admin', full: true, before: agentStubs('normal'), after: at('[data-diff]') },
    { id: 'ag-diff-same', path: `${SB}/versions/5?compare=3`, role: 'admin', before: agentStubs('normal'), after: at('[data-diff-same]') },
    { id: 'ag-diff-big', path: `${SB}/versions/2?compare=1`, role: 'admin', before: agentStubs('normal'), after: at('[data-diff-big]') },
    { id: 'ag-create', path: SB, role: 'admin', before: agentStubs('normal'), after: dlg('[data-create-version]') },
    { id: 'ag-create-first', path: AG, role: 'admin', before: agentStubs('normal'), after: dlg('[data-create-version]') },
    { id: 'ag-create-invalid', path: SB, role: 'admin', before: agentStubs('ag-create-invalid'), after: dlg('[data-create-version]', invalid) },
    { id: 'ag-create-secret', path: SB, role: 'admin', before: agentStubs('ag-create-secret'), after: dlg('[data-create-version]', secret) },
    { id: 'ag-create-unchanged', path: SB, role: 'admin', before: agentStubs('ag-create-unchanged'), after: dlg('[data-create-version]', save) },
    { id: 'ag-create-limit', path: SB, role: 'admin', before: agentStubs('ag-create-limit'), after: dlg('[data-create-version]', save) },
    { id: 'ag-create-big', path: SB, role: 'admin', before: agentStubs('ag-create-big'), after: dlg('[data-create-version]', save) },
    { id: 'ag-move', path: `${SB}?tab=aliases`, role: 'admin', full: true, before: agentStubs('normal'), after: dlg('[data-move=prod]') },
    { id: 'ag-move-race', path: `${SB}?tab=aliases`, role: 'admin', before: agentStubs('ag-move-race'), after: dlg('[data-move=prod]', async (p) => { await p.click('[data-dialog] [data-move-ok]'); await p.locator('[data-move-race]').waitFor(); }) },
    { id: 'ag-alias-new', path: `${SB}?tab=aliases`, role: 'admin', before: agentStubs('normal'), after: dlg('.ag-al-foot [data-new-alias]', async (p) => { await p.fill('#ag-a-n', 'canary'); }) },
    { id: 'ag-alias-limit', path: `${SB}?tab=aliases`, role: 'admin', before: agentStubs('ag-alias-limit'), after: dlg('.ag-al-foot [data-new-alias]', async (p) => { await p.fill('#ag-a-n', 'canary'); }) },
    { id: 'ag-runs-ver', path: `${PID}/runs?agent=refund-agent&ver=3`, role: 'admin', before: async (p) => { await agentStubs('normal')(p); await runVersionStubs(p); }, after: at('[data-filter-ver]') },
    { id: 'ag-trace-version', path: (s) => `${PID}/runs/${s.featured.runId}`, role: 'admin', before: traceVersionStub('3'), after: at('[data-stat-version]') },
    { id: 'ag-peek-version', path: (s) => `${PID}/runs?run=${s.featured.runId}`, role: 'admin', before: async (p) => { await runVersionStubs(p); await traceVersionStub('3')(p); }, after: at('[data-peek]') },
  ];
}

export const SCREENS: Screen[] = [
  ...AGENT_SCREENS(),
  ...EVAL_SCREENS(),
  ...EVAL_RELEASED_SCREENS(),
  // stage 9.4: the reach screens (reach-screens.ts)
  ...reachScreens(),
  // steward serve S5: the serve caller screens (serve-screens.ts); the featured run is read from the seed when shot
  ...serveScreens(() => (seedCache ??= JSON.parse(readFileSync(SEED_FILE, 'utf8')) as Seed).featured.runId),
  ...APPROVAL_SCREENS(),
  // ---------------------------------------------------------------- stage 5.3: budgets (sketch budgets.js, B1), stubbed
  // answers shaped like the sketch's sample data, so the captures are the sketch's states (a5-b1-*)
  ...BUDGET_SCREENS(),
  // the budget deny box on the stopped run's denied model span (SDK 0.16.0 note, and an older SDK's)
  ...BUDGET_DENY_SCREENS(),
  { id: 'content-model', path: (s) => tab(s, 'model1'), role: 'admin', full: true, after: contentShown },
  { id: 'content-tool', path: (s) => tab(s, 'refundFailed'), role: 'admin', full: true, after: contentShown },
  { id: 'content-cut', path: (s) => tab(s, 'transcript'), role: 'admin', after: contentShown },
  { id: 'content-hostile', path: (s) => tab(s, 'hostile'), role: 'admin', after: contentShown },
  { id: 'content-sanitized', path: (s) => tab(s, 'sanitized'), role: 'admin', after: contentShown },
  { id: 'content-denied', path: (s) => tab(s, 'denied'), role: 'admin', after: contentShown },
  { id: 'content-member', path: (s) => tab(s, 'model1'), role: 'member', after: contentShown },
  { id: 'content-logins-off', path: (s) => tab(s, 'model1'), role: 'off', after: contentShown },
  { id: 'content-more', path: (s) => tab(s, 'many', s.content.manyRun), role: 'admin', after: contentShown },
  { id: 'content-c-off', path: (s) => tab(s, 'model1'), role: 'admin', before: contentAs({ state: 'off', contentEnabled: false, items: [], next: null, prefix: null }), after: contentShown },
  { id: 'content-c-kept', path: (s) => tab(s, 'model1'), role: 'admin', before: contentAs({ contentEnabled: false }), after: contentShown },
  { id: 'content-c-expired', path: (s) => tab(s, 'model1'), role: 'admin', before: contentAs({ state: 'expired', items: [], next: null, prefix: null }), after: contentShown },
  { id: 'content-c-deleted', path: (s) => tab(s, 'model1'), role: 'admin', before: contentAs(DELETED), after: contentShown },
  { id: 'content-c-loading', path: (s) => tab(s, 'model1'), role: 'admin', before: (p) => stub(p, 'loading', CONTENT), after: async (p) => { await p.locator('.c-skel').waitFor(); } },
  { id: 'content-c-error', path: (s) => tab(s, 'model1'), role: 'admin', before: (p) => stub(p, 'busy', CONTENT), after: async (p) => { await p.locator('[data-span-content] [data-problem]').waitFor({ timeout: 15_000 }); } },
  { id: 'details-error', path: (s) => `${PID}/runs/${s.featured.runId}?span=${s.content.refundFailed}`, role: 'admin', after: async (p) => { await p.locator('[data-callout-result]').waitFor(); } },
  { id: 'peek-delete-run', path: (s) => `${PID}/runs?run=${s.featured.runId}`, role: 'admin', after: async (p) => { await p.locator('[data-content-box] [data-action="content-delete"]').click(); await p.locator('[data-delete-preview]').waitFor(); } },
  { id: 'peek-member', path: (s) => `${PID}/runs?run=${s.featured.runId}`, role: 'member', after: async (p) => { await p.locator('[data-content-box]').waitFor(); } },
  { id: 'session-delete', path: `${PID}/sessions/conv_8f2a41d0c39e4b7aa1f3`, role: 'admin', after: async (p) => { await p.locator('[data-content-box] [data-action="content-delete"]').click(); await p.locator('[data-delete-preview]').waitFor(); } },
  { id: 'project-content', path: '/admin/projects/support-bot?section=content', role: 'admin', full: true, after: atContent },
  { id: 'project-content-member', path: '/admin/projects/support-bot?section=content', role: 'member', after: atContent },
  { id: 'project-content-off', path: '/admin/projects/support-bot?section=content', role: 'off', after: atContent },
  { id: 'project-rule-failing', path: '/admin/projects/support-bot?section=content', role: 'admin', before: async (p) => { await transform(p, READS.system, limited); await transform(p, PROJECT_READ, failingRule); }, after: atContent },
  { id: 'project-c-errors', path: '/admin/projects/support-bot?section=content', role: 'admin', after: async (p) => {
    await atContent(p);
    await p.locator('#rc-days').fill('400'); await p.locator('[data-action="content-days-save"]').click();
    await p.route('**/api/projects/support-bot/redaction-rules', (r) => r.fulfill(problem(400, 'RULE_TOO_SLOW', 'the rule took longer than 200 ms on the self-test')));
    await p.locator('[data-action="rule-add"]').click(); await p.locator('#rf-name').fill('order_ref'); await p.locator('#rf-pat').fill('(\\w+\\s?)+#\\d+');
    await p.getByRole('button', { name: 'Save rule' }).click(); await p.locator('[data-rule-error]').waitFor();
  } },
  { id: 'project-switch-confirm', path: '/admin/projects/support-bot?section=content', role: 'admin', after: async (p) => { await atContent(p); await p.locator('[data-action="content-switch"]').click(); await p.getByRole('dialog').waitFor(); } },
  { id: 'project-purge', path: '/admin/projects/support-bot?section=content', role: 'admin', after: async (p) => { await atContent(p); await p.locator('[data-action="purge-content"]').click(); await p.locator('[data-delete-preview]').waitFor(); } },
  { id: 'system-redaction-limited', path: '/admin/system', role: 'admin', before: (p) => transform(p, READS.system, limited) },
  // ---------------------------------------------------------------- stage 3.3: monitoring (sketch variant-a.js:60-145)
  { id: 'runs', path: `${PID}/runs`, role: 'admin', full: true },
  { id: 'runs-member', path: `${PID}/runs`, role: 'member', full: true },
  { id: 'runs-off', path: `${PID}/runs`, role: 'off', full: true },
  { id: 'runs-empty', path: '/p/kb-assistant-staging-eu-west/runs', role: 'admin' },
  { id: 'runs-empty-member', path: '/p/kb-assistant-staging-eu-west/runs', role: 'member' },
  { id: 'runs-loading', path: `${PID}/runs`, role: 'admin', before: (p) => stub(p, 'loading', READS.runs) },
  { id: 'runs-error', path: `${PID}/runs`, role: 'admin', before: (p) => stub(p, 'busy', READS.runs), after: async (p) => { await p.locator('main [data-problem]').waitFor({ timeout: 15_000 }); } },
  { id: 'runs-live-lost', path: `${PID}/runs`, role: 'admin', before: (p) => liveLost(p), after: async (p) => { await p.locator('[data-live="paused"]').waitFor(); } },
  { id: 'runs-filtered-empty', path: `${PID}/runs?q=no-such-run`, role: 'admin' },
  { id: 'runs-filtered', path: `${PID}/runs?status=error`, role: 'admin' },
  { id: 'run-peek', path: `${PID}/runs`, role: 'admin', after: peekFirst },
  { id: 'run-peek-featured', path: (s) => `${PID}/runs?run=${s.featured.runId}`, role: 'admin', after: async (p) => { await p.locator('[data-worth]').waitFor(); } },
  { id: 'run-peek-running', path: `${PID}/runs`, role: 'admin', after: peekRunning },
  { id: 'trace', path: (s) => `${PID}/runs/${s.featured.runId}`, role: 'admin', full: true },
  { id: 'trace-member', path: (s) => `${PID}/runs/${s.featured.runId}`, role: 'member' },
  { id: 'trace-off', path: (s) => `${PID}/runs/${s.featured.runId}`, role: 'off' },
  { id: 'trace-span', path: (s) => `${PID}/runs/${s.featured.runId}`, role: 'admin', after: nextErr },
  { id: 'trace-running', path: (s) => `${PID}/runs/${s.running[0]}`, role: 'admin' },
  { id: 'trace-abandoned', path: (s) => `${PID}/runs/${s.abandoned}`, role: 'admin' },
  { id: 'trace-loading', path: (s) => `${PID}/runs/${s.featured.runId}`, role: 'admin', before: (p) => stub(p, 'loading', READS.trace) },
  { id: 'trace-error', path: `${PID}/runs/00000000deadbeef`, role: 'admin' },
  { id: 'trace-empty', path: (s) => `${PID}/runs/${s.featured.runId}`, role: 'admin', before: (p) => stub(p, 'empty', READS.trace) },
  { id: 'sessions', path: `${PID}/sessions`, role: 'admin', full: true },
  { id: 'sessions-member', path: `${PID}/sessions`, role: 'member' },
  { id: 'sessions-off', path: `${PID}/sessions`, role: 'off' },
  { id: 'sessions-empty', path: `${PID}/sessions`, role: 'admin', before: (p) => stub(p, 'empty', READS.sessions) },
  { id: 'sessions-loading', path: `${PID}/sessions`, role: 'admin', before: (p) => stub(p, 'loading', READS.sessions) },
  { id: 'sessions-error', path: `${PID}/sessions`, role: 'admin', before: (p) => stub(p, 'error', READS.sessions) },
  { id: 'session', path: `${PID}/sessions/conv_8f2a41d0c39e4b7aa1f3`, role: 'admin', after: async (p) => { await p.locator('[data-table="session-runs"]').waitFor(); await p.waitForTimeout(250); } },
  { id: 'errors', path: `${PID}/errors`, role: 'admin', full: true },
  { id: 'errors-member', path: `${PID}/errors`, role: 'member' },
  { id: 'errors-off', path: `${PID}/errors`, role: 'off' },
  { id: 'errors-empty', path: `${PID}/errors`, role: 'admin', before: (p) => stub(p, 'empty', READS.errors) },
  { id: 'errors-loading', path: `${PID}/errors`, role: 'admin', before: (p) => stub(p, 'loading', READS.errors) },
  { id: 'errors-error', path: `${PID}/errors`, role: 'admin', before: (p) => stub(p, 'error', READS.errors) },
  { id: 'usage', path: `${PID}/usage`, role: 'admin', full: true },
  { id: 'usage-member', path: `${PID}/usage`, role: 'member' },
  { id: 'usage-off', path: `${PID}/usage`, role: 'off' },
  { id: 'usage-7d', path: `${PID}/usage?range=7d`, role: 'admin' },
  { id: 'usage-90d', path: `${PID}/usage?range=90d`, role: 'admin' },
  { id: 'usage-empty', path: `${PID}/usage`, role: 'admin', before: (p) => stub(p, 'empty', READS.usage) },
  { id: 'usage-loading', path: `${PID}/usage`, role: 'admin', before: (p) => stub(p, 'loading', READS.usage) },
  { id: 'usage-error', path: `${PID}/usage`, role: 'admin', before: (p) => stub(p, 'error', READS.usage) },
  { id: 'usage-all-unpriced', path: `${PID}/usage`, role: 'admin', before: (p) => transform(p, READS.usage, unpriced) },
  { id: 'system', path: '/admin/system', role: 'admin', full: true },
  { id: 'system-member', path: '/admin/system', role: 'member', full: true },
  { id: 'system-off', path: '/admin/system', role: 'off', full: true },
  { id: 'system-degraded', path: '/admin/system', role: 'admin', before: (p) => transform(p, READS.system, degraded) },
  { id: 'system-empty', path: '/admin/system', role: 'admin', before: (p) => stub(p, 'empty', READS.system) },
  { id: 'system-loading', path: '/admin/system', role: 'admin', before: (p) => stub(p, 'loading', READS.system) },
  { id: 'system-error', path: '/admin/system', role: 'admin', before: (p) => stub(p, 'unavailable', READS.system), after: async (p) => { await p.locator('main [data-problem]').waitFor({ timeout: 15_000 }); } },
  // ---------------------------------------------------------------- stage 3.2
  { id: 'setup', path: '/setup', role: 'anon', full: true },
  { id: 'setup-409', path: '/setup', role: 'anon', before: (p) => p.route('**/api/auth/setup', (r) => r.fulfill(problem(409, 'ALREADY_CLAIMED', 'the Console already has an admin'))), after: submitSetup },
  { id: 'setup-410', path: '/setup', role: 'anon', before: (p) => p.route('**/api/auth/setup', (r) => r.fulfill(problem(410, 'TOKEN_USED_OR_EXPIRED', 'unknown or used claim token'))), after: submitSetup },
  { id: 'login', path: '/login', role: 'anon', full: true },
  { id: 'login-401', path: '/login', role: 'anon', before: (p) => p.route('**/api/auth/login', (r) => r.fulfill(problem(401, 'UNAUTHENTICATED', 'wrong email or password'))), after: async (p) => { await fill(p, [['Email', 'ana@example.org'], ['Password', 'wrong password!']]); await p.getByRole('button', { name: 'Sign in' }).click(); } },
  { id: 'login-rate-limited', path: '/login', role: 'anon', before: (p) => p.route('**/api/auth/login', (r) => r.fulfill(problem(429, 'RATE_LIMITED', 'too many failed sign-ins', { 'retry-after': '840' }))), after: async (p) => { await fill(p, [['Email', 'ana@example.org'], ['Password', 'wrong password!']]); await p.getByRole('button', { name: 'Sign in' }).click(); } },
  { id: 'login-expired', path: '/login?next=%2Fadmin%2Fusers&expired=1', role: 'anon' },
  { id: 'login-forgot', path: '/login', role: 'anon', after: async (p) => { await p.getByText('Forgot your password?').click(); } },
  { id: 'invite', path: '/invite#token=abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG', role: 'anon', full: true },
  { id: 'invite-410', path: '/invite', role: 'anon' },
  { id: 'reset', path: '/reset#token=abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG', role: 'anon', full: true },
  { id: 'reset-410', path: '/reset', role: 'anon' },
  { id: 'logins-off-card', path: '/login', role: 'off', full: true },
  { id: 'projects', path: '/admin/projects', role: 'admin', full: true },
  { id: 'projects-member', path: '/admin/projects', role: 'member', full: true },
  { id: 'projects-off', path: '/admin/projects', role: 'off', full: true },
  { id: 'projects-empty', path: '/admin/projects', role: 'admin', before: (p) => stub(p, 'empty', READS.projects) },
  { id: 'projects-loading', path: '/admin/projects', role: 'admin', before: (p) => stub(p, 'loading', READS.projects) },
  { id: 'projects-error', path: '/admin/projects', role: 'admin', before: (p) => stub(p, 'error', READS.projects) },
  { id: 'projects-forbidden', path: '/admin/projects', role: 'member', before: (p) => stub(p, 'forbidden', READS.projects) },
  { id: 'users-unavailable', path: '/admin/users', role: 'admin', before: (p) => stub(p, 'unavailable', READS.users), after: async (p) => { await p.locator('main [data-problem]').waitFor({ timeout: 15_000 }); } },
  { id: 'projects-create-409', path: '/admin/projects', role: 'admin', after: async (p) => { await p.locator('[data-action="new-project"]').click(); await fill(p, [['Name', 'Support'], ['Id', 'support-bot']]); await p.getByRole('dialog').getByRole('button', { name: 'Create project' }).click(); await p.getByText('409 PROJECT_EXISTS', { exact: false }).waitFor(); } },
  { id: 'project', path: '/admin/projects/support-bot', role: 'admin', full: true },
  { id: 'project-member', path: '/admin/projects/support-bot', role: 'member', full: true },
  { id: 'project-off', path: '/admin/projects/support-bot', role: 'off', full: true },
  { id: 'project-empty', path: '/admin/projects/support-bot', role: 'admin', before: (p) => stub(p, 'empty', READS.project) },
  { id: 'project-loading', path: '/admin/projects/support-bot', role: 'admin', before: (p) => stub(p, 'loading', READS.project) },
  { id: 'project-error', path: '/admin/projects/support-bot', role: 'admin', before: (p) => stub(p, 'error', READS.project) },
  { id: 'project-key-created', path: '/admin/projects/support-bot', role: 'admin', before: (p) => p.route('**/api/projects/support-bot/keys', (r) => (r.request().method() === 'POST' ? r.fulfill({ status: 201, json: CREATED }) : r.fallback())), after: async (p) => { await p.locator('[data-action="new-key"]').click(); await fill(p, [['Label', 'production api']]); await p.getByRole('dialog').getByRole('button', { name: 'Create key' }).click(); await p.getByRole('dialog', { name: 'Key created' }).waitFor(); } },
  { id: 'project-delete', path: '/admin/projects/nightly-evals', role: 'admin', after: async (p) => { await p.locator('[data-action="delete-project"]').click(); await p.locator('[data-delete-preview]').waitFor(); } },
  { id: 'users', path: '/admin/users', role: 'admin', full: true },
  { id: 'users-member', path: '/admin/users', role: 'member', full: true },
  { id: 'users-off', path: '/admin/users', role: 'off', full: true },
  { id: 'users-empty', path: '/admin/users', role: 'admin', before: (p) => stub(p, 'empty', READS.users) },
  { id: 'users-loading', path: '/admin/users', role: 'admin', before: (p) => stub(p, 'loading', READS.users) },
  { id: 'users-error', path: '/admin/users', role: 'admin', before: (p) => stub(p, 'error', READS.users) },
  { id: 'users-menu', path: '/admin/users', role: 'admin', after: async (p) => { await p.getByRole('button', { name: 'Actions for Dana Novak' }).click(); await p.getByRole('menu').waitFor(); } },
  { id: 'users-last-admin', path: '/admin/users', role: 'admin', before: (p) => p.route(/\/api\/users\/[^/]+$/, (r) => (r.request().method() === 'PATCH' ? r.fulfill(problem(409, 'LAST_ADMIN', 'the last enabled admin cannot be demoted or disabled')) : r.fallback())), after: async (p) => { await p.getByRole('button', { name: 'Actions for Ana Lima' }).click(); await p.getByRole('menuitem', { name: 'Change role' }).click(); await p.getByLabel('Member').check(); await p.getByRole('button', { name: 'Save role' }).click(); await p.getByText('409 LAST_ADMIN').waitFor(); } },
  { id: 'users-add', path: '/admin/users', role: 'admin', after: async (p) => { await p.locator('[data-action="new-user"]').click(); await p.getByRole('dialog', { name: 'Add user' }).waitFor(); } },
  { id: 'audit', path: '/admin/audit', role: 'admin', full: true },
  { id: 'audit-member', path: '/admin/audit', role: 'member', full: true },
  { id: 'audit-off', path: '/admin/audit', role: 'off', full: true },
  { id: 'audit-empty', path: '/admin/audit', role: 'admin', before: (p) => stub(p, 'empty', READS.audit) },
  { id: 'audit-loading', path: '/admin/audit', role: 'admin', before: (p) => stub(p, 'loading', READS.audit) },
  { id: 'audit-error', path: '/admin/audit', role: 'admin', before: (p) => stub(p, 'error', READS.audit) },
  { id: 'audit-expanded', path: '/admin/audit', role: 'admin', after: async (p) => { await p.locator('[data-table="audit"] summary').first().click(); } },
  { id: 'switcher-open', path: '/admin/projects', role: 'admin', after: async (p) => { await shellMenu(p); await p.locator('[data-switcher]').click(); await p.getByPlaceholder('Find a project').waitFor(); } },
  { id: 'user-menu-open', path: '/admin/projects', role: 'admin', after: async (p) => { await shellMenu(p); await p.locator('[data-user-menu]').click(); await p.getByRole('menu').waitFor(); } },
  { id: 'user-menu-off', path: '/admin/projects', role: 'off', after: async (p) => { await shellMenu(p); await p.locator('[data-user-menu]').click(); await p.getByRole('menu').waitFor(); } },
  { id: 'change-password', path: '/admin/projects', role: 'admin', after: async (p) => { await shellMenu(p); await p.locator('[data-user-menu]').click(); await p.getByRole('menuitem', { name: 'Change password' }).click(); await p.getByRole('dialog').waitFor(); } },
  { id: 'not-found', path: '/admin/nothing', role: 'admin' },
];

let seedCache: Seed | null = null;
/** a screen's path (resolved from the seed written by the global setup) */
export const pathOf = (s: Screen): string => (typeof s.path === 'string' ? s.path : s.path((seedCache ??= JSON.parse(readFileSync(SEED_FILE, 'utf8')) as Seed)));
export const storageFor = (r: Role): string | undefined => (r === 'admin' ? ADMIN_STATE : r === 'member' ? MEMBER_STATE : undefined);
export const baseFor = (r: Role): string => (r === 'off' ? OFF_URL : ON_URL);
export const WIDTHS = [1600, 1280, 760, 375] as const;
export const THEMES = ['light', 'dark'] as const;
