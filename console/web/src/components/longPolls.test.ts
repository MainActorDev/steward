/** G3 for stage 6.3 chunk C (§11.1 row 10, Done-when 8): System's "Approval long-polls" section from `longPolls`. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SystemResponse } from '@/api/types';
import LongPollsSection from './LongPollsSection.vue';
import SystemPage from '@/pages/SystemPage.vue';
import { mountApp, stubFetch } from './testMount';

const lp = (o: Partial<SystemResponse['longPolls']> = {}): SystemResponse['longPolls'] => ({ open: 5, cap: 200, perProjectCap: 50, byProject: [{ projectId: 'support-bot', open: 4 }, { projectId: 'code-review', open: 1 }], ...o });

describe('System: approval long-polls (6.3)', () => {
  afterEach(() => { document.body.innerHTML = ''; });
  it('open of the instance cap, the per-project cap, the projects with parked polls busiest first', async () => {
    const { w } = await mountApp(LongPollsSection, { props: { longPolls: lp() } });
    expect(w.find('h2').text()).toBe('Approval long-polls');
    expect(w.find('[data-polls-lead]').text()).toBe('5 of 200 open on this instance · at most 50 per project. A waiting poll holds no database connection.');
    expect(w.findAll('[data-table=long-polls] th').map((t) => t.text())).toEqual(['Project', 'Open polls', 'Project cap']);
    expect(w.findAll('[data-table=long-polls] tbody tr').map((r) => r.findAll('td').map((c) => c.text()))).toEqual([['support-bot', '4', '50'], ['code-review', '1', '50']]);
    expect(w.find('[data-polls-full]').exists()).toBe(false);
    w.unmount();
  });
  it('a project at its cap: the warning naming the variable, its count in the warning tone; caps come from the answer', async () => {
    const { w } = await mountApp(LongPollsSection, { props: { longPolls: lp({ open: 93, cap: 300, perProjectCap: 50, byProject: [{ projectId: 'support-bot', open: 50 }, { projectId: 'code-review', open: 31 }, { projectId: 'docs-search', open: 12 }] }) } });
    expect(w.find('[data-polls-full] strong').text()).toBe('support-bot is at its cap of 50 waiting polls.');
    expect(w.find('[data-polls-full] p').text()).toBe('Its apps get 503 APPROVAL_WAITS_FULL and retry until each call expires. Raise STEWARD_CONSOLE_APPROVAL_WAITS_PER_PROJECT if this is normal load.');
    expect(w.find('[data-polls-lead]').text()).toMatch(/^93 of 300 open on this instance · at most 50 per project\./);
    expect(w.find('[data-project=support-bot] td.num').classes()).toContain('t-warning');
    expect(w.find('[data-project=code-review] td.num').classes()).not.toContain('t-warning');
    w.unmount();
  });
  it('none open: "No app is waiting for an approval."', async () => {
    const { w } = await mountApp(LongPollsSection, { props: { longPolls: lp({ open: 0, byProject: [] }) } });
    expect(w.find('[data-polls-none]').text()).toBe('No app is waiting for an approval.');
    expect(w.find('[data-table=long-polls]').exists()).toBe(false);
    w.unmount();
  });
});

describe('System page: the Long-polls tile reads longPolls, never the SSE count (Done-when 8)', () => {
  afterEach(() => { document.body.innerHTML = ''; });
  it('Ingest shows "Long-polls 7 / 200 · approvals, cap 200" next to "Live streams 3 / 200", and the section follows Ingest', async () => {
    const now = new Date().toISOString();
    const sys: SystemResponse = {
      checkedAt: now, banners: [],
      ingest: { windowSeconds: 300, capped: false, eventsPerMin: 12, requests: 10, errorRate: 0, p95AckMs: 20, sanitized: 0, since: now, total: { requests: 10, errors: 0, events: 60, sanitized: 0 } },
      pool: { used: 2, idle: 8, waiting: 0, max: 10 }, live: { open: 3, max: 200 },
      longPolls: { open: 7, cap: 200, perProjectCap: 50, byProject: [{ projectId: 'support-bot', open: 7 }] },
      storage: { dbBytes: 1_000_000, backupFreeBytes: null, budgetBytes: null, usedPct: null, budgetSource: null },
      jobs: [], keys: [],
      webhooks: { secretKey: 'set', sender: 'running', inFlight: 0, cap: 4, pending: 0, pendingUnknownKey: 0, unknownKeyWebhooks: 0, deliveries24h: { delivered: 0, failed: 0, failedProjects: [] } },
      budgetQuery: { p99Ms: null, samples: 0, errors: 0 }, unknownEvents: [], redaction: [], redactionPool: { busy24h: 0 }, evalPurge: { runs: 0, approxCases: 0, startedAt: null, waiting: null, lastError: null },
    };
    stubFetch({ 'GET /api/system': sys, 'GET /api/projects': { projects: [] } });
    const me = { logins: true, actor: { kind: 'user', label: 'ana@example.com', role: 'admin' }, user: null };
    const { w } = await mountApp(SystemPage, { props: { me } });
    expect(w.find('[data-tile=long-polls]').text()).toBe('Long-polls7 / 200approvals, cap 200');
    expect(w.find('[data-tile=live]').text()).toBe('Live streams3 / 200SSE, cap 200');
    const secs = w.findAll('section.sys-sec h2').map((h) => h.text());
    expect(secs.slice(0, 3)).toEqual(['Ingest', 'Approval long-polls', 'Jobs']);
    w.unmount();
    vi.unstubAllGlobals();
  });
});
