/** Released screens, phase 8 (screen contract §20.13): key scope (S11), System's eval purge row (S12), the project
 *  delete preview's eval line (S8), audit words and summaries for the three new actions (S7). */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import type { KeyRow, SystemResponse } from '@/api/types';
import { actionWords, auditSummary, auditTarget, gateChange } from '@/audit';
import { evalDataLine, evalRunsText, purgeLine } from '@/evals';
import SystemPage from '@/pages/SystemPage.vue';
import CreateKeyDialog from './CreateKeyDialog.vue';
import EvalLastCell from './EvalLastCell.vue';
import KeysTable from './KeysTable.vue';
import { mountApp, stubFetch } from './testMount';
import { SUPPORT_GATE } from './evalsSample';

const now = new Date().toISOString();
const health = { dropped: 0, rejected: 0, skewMs: null, skewFlagged: false, skewSeenAt: null, sdkVersion: null, contentRefused24h: {} } as unknown as KeyRow['health'];
const key = (id: string, scope: string, revokedAt: string | null = null): KeyRow => ({ id, projectId: 'support-bot', label: `k ${id}`, scope, createdBy: 'Ana Lima', createdAt: now, lastUsedAt: null, revokedAt, health } as unknown as KeyRow);

describe('keys (S11)', () => {
  it('a Scope column after Key id; an active evals key reads "posts eval runs only"; a revoked one "—"', () => {
    const w = mount(KeysTable, { props: { keys: [key('a1', 'ingest'), key('e7', 'evals'), key('e8', 'evals', now)], isAdmin: true }, global: { stubs: { RelTime: true } } });
    expect(w.findAll('thead th').map((t) => t.text()).slice(0, 3)).toEqual(['Label', 'Key id', 'Scope']);
    expect(w.findAll('[data-scope]').map((c) => c.text())).toEqual(['ingest', 'evals', 'evals']);
    const h = w.findAll('[data-health]').map((c) => c.text());
    expect(h[0]).toMatch(/^ok · 0 rejected/);
    expect(h[1]).toBe('posts eval runs only');
    expect(h[2]).toBe('—');
  });
});

describe('create key: scope (S11)', () => {
  afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = ''; });
  it('Scope radios (ingest by default, evals for CI); the body carries the scope', async () => {
    const calls = stubFetch({ 'POST /api/projects/support-bot/keys': [201, { key: { id: 'e7a0c3b19d42f685', projectId: 'support-bot', label: 'ci', scope: 'evals', createdBy: 'Ana', createdAt: now, lastUsedAt: null, revokedAt: null }, secret: 'x' }] });
    await mountApp(CreateKeyDialog, { props: { open: true, projectId: 'support-bot' } });
    await flushPromises();
    const fs = document.querySelector('[data-key-scope]')!;
    expect(fs.querySelector('legend')!.textContent).toBe('Scope');
    expect([...fs.querySelectorAll('label')].map((l) => l.textContent)).toEqual(['ingest — sends telemetry and OTLP', 'evals — posts eval runs only — use in CI', 'serve — for callers of steward serve; cannot send data']); // 9.4: the reach wording (contract §21.3)
    expect((fs.querySelector('input[value=ingest]') as HTMLInputElement).checked).toBe(true);
    const l = document.querySelector<HTMLInputElement>('#nk-l')!; l.value = 'ci (github actions)'; l.dispatchEvent(new Event('input'));
    const ev = fs.querySelector<HTMLInputElement>('input[value=evals]')!; ev.checked = true; ev.dispatchEvent(new Event('change'));
    await flushPromises();
    document.querySelector<HTMLFormElement>('#nk')!.dispatchEvent(new Event('submit'));
    await flushPromises();
    const post = vi.mocked(fetch).mock.calls.find(([, i]) => (i as RequestInit | undefined)?.method === 'POST')!;
    expect(JSON.parse(String((post[1] as RequestInit).body))).toEqual({ label: 'ci (github actions)', scope: 'evals' });
    expect(calls).toHaveLength(1);
  });
});

describe('System: Eval data purge (S12)', () => {
  afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = ''; });
  const P = { runs: 1, approxCases: 9_190, startedAt: new Date(Date.now() - 40_000).toISOString(), waiting: null, lastError: null } as const;
  it('idle · running · waiting (jobs off) · retrying (last batch failed)', () => {
    expect(purgeLine({ ...P, runs: 0 })).toEqual({ kind: 'idle' });
    expect(purgeLine(P)).toEqual({ kind: 'running', left: '1 run, about 9,200 case rows left', startedAt: P.startedAt });
    expect(purgeLine({ ...P, runs: 3, waiting: 'jobs_off' })).toEqual({ kind: 'off', left: '3 runs, about 9,200 case rows left' });
    expect(purgeLine({ ...P, lastError: { at: now, code: 'DB_BUSY' } })).toMatchObject({ kind: 'error', code: 'DB_BUSY' });
  });
  it('the section after Budgets and webhooks, admins only, with the drawn texts', async () => {
    const sys = (evalPurge: SystemResponse['evalPurge']): SystemResponse => ({
      checkedAt: now, banners: [],
      ingest: { windowSeconds: 300, capped: false, eventsPerMin: 12, requests: 10, errorRate: 0, p95AckMs: 20, sanitized: 0, since: now, total: { requests: 10, errors: 0, events: 60, sanitized: 0 } },
      pool: { used: 2, idle: 8, waiting: 0, max: 10 }, live: { open: 3, max: 200 }, longPolls: { open: 0, cap: 200, perProjectCap: 50, byProject: [] },
      storage: { dbBytes: 1_000_000, backupFreeBytes: null, budgetBytes: null, usedPct: null, budgetSource: null }, jobs: [], keys: [],
      webhooks: { secretKey: 'set', sender: 'running', inFlight: 0, cap: 4, pending: 0, pendingUnknownKey: 0, unknownKeyWebhooks: 0, deliveries24h: { delivered: 0, failed: 0, failedProjects: [] } },
      budgetQuery: { p99Ms: null, samples: 0, errors: 0 }, unknownEvents: [], redaction: [], redactionPool: { busy24h: 0 }, evalPurge,
    });
    const admin = { logins: true, actor: { kind: 'user', label: 'ana@example.com', role: 'admin' }, user: null };
    for (const [ep, text] of [
      [{ runs: 0, approxCases: 0, startedAt: null, waiting: null, lastError: null }, 'idle · nothing to remove'],
      [{ runs: 1, approxCases: 9_200, startedAt: new Date(Date.now() - 40_000).toISOString(), waiting: null, lastError: null }, 'running · 1 run, about 9,200 case rows left · started 40 s ago'],
      [{ runs: 1, approxCases: 9_200, startedAt: now, waiting: 'jobs_off', lastError: null }, 'waiting 1 run, about 9,200 case rows left · waiting: background jobs are off (STEWARD_CONSOLE_JOBS=off)'],
      [{ runs: 1, approxCases: 9_200, startedAt: now, waiting: null, lastError: { at: new Date(Date.now() - 180_000).toISOString(), code: 'DB_BUSY' } }, 'retrying 1 run, about 9,200 case rows left · last batch failed: DB_BUSY, 3 min ago'],
    ] as [SystemResponse['evalPurge'], string][]) {
      stubFetch({ 'GET /api/system': sys(ep), 'GET /api/projects': { projects: [] } });
      const { w } = await mountApp(SystemPage, { props: { me: admin } });
      expect(w.findAll('section.sys-sec h2').map((h) => h.text()).at(-1)).toBe('Eval data purge');
      expect(w.find('[data-eval-purge] th').text()).toBe('Case results of deleted suites and projects');
      expect(w.find('[data-eval-purge-line]').text().replace(/\s+/g, ' ')).toBe(text);
      w.unmount(); vi.unstubAllGlobals();
    }
    stubFetch({ 'GET /api/system': sys({ runs: 0, approxCases: 0, startedAt: null, waiting: null, lastError: null }), 'GET /api/projects': { projects: [] } });
    const m = (await mountApp(SystemPage, { props: { me: { ...admin, actor: { ...admin.actor, role: 'member' } } } })).w;
    await flushPromises();
    expect(m.find('[data-eval-purge]').exists()).toBe(false);
  });
});

describe('project delete preview (S8) and the hidden count (S9)', () => {
  it('"4 suites, 46 runs, about 9,000 case rows"; none without eval data; small counts by the hundred', () => {
    expect(evalDataLine({ rows: { spans: 10, eval_suites: 4, eval_runs: 46, eval_results: 9_190 }, approxEvalCases: 9_190 })).toBe('4 suites, 46 runs, about 9,000 case rows');
    expect(evalDataLine({ rows: { spans: 10 }, approxEvalCases: 0 })).toBeNull();
    expect(evalDataLine({ rows: { eval_suites: 1, eval_runs: 1 }, approxEvalCases: 340 })).toBe('1 suite, 1 run, about 300 case rows');
    expect(evalRunsText({ count: 312, capped: false, included: false })).toBe('312 eval runs hidden');
    expect(evalRunsText({ count: 1000, capped: true, included: false })).toBe('1,000+ eval runs hidden');
    expect(evalRunsText({ count: 312, capped: false, included: true })).toBe('including 312 eval runs');
    expect(evalRunsText({ count: 1, capped: false, included: false })).toBe('1 eval run hidden');
  });
});

describe('audit (S7)', () => {
  it('words, the drawn gate summaries, the suite target, deletes and the schema rollback', () => {
    expect(actionWords('eval_gate_changed')).toBe('Changed a gate');
    expect(actionWords('eval_suite_deleted')).toBe('Deleted an eval suite');
    expect(actionWords('migrated_down')).toBe('Rolled back the database schema');
    const base = SUPPORT_GATE.baseline!;
    const from = { minPassRate: 0.85, baseline: base, onMissingBaseline: 'pass' as const };
    expect(auditSummary({ action: 'eval_gate_changed', detail: { projectId: 'support-bot', suite: 'support-replies', from, to: SUPPORT_GATE } })).toBe('pass rate ≥ 85% → ≥ 90%; added helpfulness ≥ 0.80 (support-bot project)');
    expect(auditSummary({ action: 'eval_gate_changed', detail: { projectId: 'support-bot', suite: 'refund-policy', from: null, to: { minPassRate: 0.95, onMissingBaseline: 'pass' }, created: true } })).toBe('none → pass rate ≥ 95% (support-bot project)');
    expect(gateChange(SUPPORT_GATE, null)).toBe('pass rate ≥ 90% · helpfulness ≥ 0.80 · vs prod on main: drop ≤ 5 pts, no new failures → none');
    expect(gateChange(SUPPORT_GATE, { ...SUPPORT_GATE, baseline: undefined })).toBe('vs prod on main: drop ≤ 5 pts, no new failures → no baseline rule');
    expect(gateChange(SUPPORT_GATE, { ...SUPPORT_GATE, onMissingBaseline: 'fail' })).toBe('when no baseline: pass → fail');
    expect(auditTarget({ targetType: 'eval_suite', targetId: 'support-bot/support-replies' })).toEqual({ type: 'eval suite', id: 'support-replies' });
    expect(auditTarget({ targetType: 'project', targetId: 'support-bot' })).toEqual({ type: 'project', id: 'support-bot' });
    expect(auditSummary({ action: 'eval_suite_deleted', detail: { projectId: 'support-bot', suite: 'support-replies', runs: 46, approxCases: 9_190, gate: null } })).toBe('46 runs, about 9,200 case results (support-bot project)');
    expect(auditSummary({ action: 'migrated_down', detail: { from: '0009', to: '0008', reverted: ['0009_evals'], dump: 'pre-migration.0009-0008.20261224T0400Z.dump', deletedEvalKeys: ['support-bot/e7a0'] } })).toBe('0009 → 0008; dump pre-migration.0009-0008.20261224T0400Z.dump; 1 evals key deleted');
  });
});

describe('E8 Last eval (agent pages)', () => {
  it('per suite: the verdict pill and the suite linking to the run, ref/time/pass rate in the title; none → "no eval runs on main"', async () => {
    const at = '2026-12-18T07:35:00.000Z';
    const { w } = await mountApp(EvalLastCell, { props: { pid: 'support-bot', evals: [{ suite: 'support-replies', ref: 'refs/heads/main', runId: 'r1', verdict: 'fail', passRate: 0.86, receivedAt: at }, { suite: 'triage-routing', ref: 'refs/heads/main', runId: 'r2', verdict: 'pass', passRate: 0.95, receivedAt: at }] } });
    const a = w.findAll('[data-e8]');
    expect(a.map((x) => x.text())).toEqual(['Failsupport-replies', 'Passtriage-routing']);
    expect(a[0]!.attributes('href')).toBe('/p/support-bot/evals/support-replies/runs/r1');
    expect(a[0]!.attributes('title')).toBe('support-replies: last run on refs/heads/main, 2026-12-18 07:35:00 UTC, 86%');
    const n = (await mountApp(EvalLastCell, { props: { pid: 'support-bot', evals: [] } })).w;
    expect(n.find('[data-e8-none]').text()).toBe('no eval runs on main');
  });
});
