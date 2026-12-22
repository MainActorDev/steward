/** G3 for stage 6.3 chunk C (§11.1 row 10, Done-when 8): System's "Approval long-polls" section from `longPolls`. */
import { afterEach, describe, expect, it } from 'vitest';
import type { SystemResponse } from '@/api/types';
import LongPollsSection from './LongPollsSection.vue';
import { mountApp } from './testMount';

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
