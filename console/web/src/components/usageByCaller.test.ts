/** Usage "By caller" (steward serve S5; screen contract §22.5; sketch serve.js byCaller, sheet usage.png). */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Me, UsageResponse } from '@/api/types';
import UsagePage from '@/pages/UsagePage.vue';
import { SAMPLE_BY_CALLER } from './serveSample';
import { mountApp, stubFetch, type Call } from './testMount';

const ME: Me = { logins: true, actor: { kind: 'user', label: 'Cy Park <cy@example.org>', role: 'member' }, user: null };
const P = '/api/projects/support-bot';
const sums = { calls: 0, inputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 0, tokens: 0, costUsd: null, unpricedCalls: 0, unpricedTokens: 0 };
const usage = (calls: number): UsageResponse => ({
  range: '30d', from: '2026-11-27T00:00:00.000Z', to: '2026-12-27T00:00:00.000Z',
  totals: { ...sums, calls, tokens: 5_840_000, costUsd: 40.39 }, previous: { calls: 0, tokens: 0, costUsd: null, unpricedCalls: 0 },
  days: [{ day: '2026-12-26', byModel: [{ model: 'gpt-4.1', calls, tokens: 5_840_000, costUsd: 40.39, unpricedCalls: 0 }] }],
  byModel: [{ ...sums, model: 'gpt-4.1', provider: 'openai', calls, tokens: 5_840_000, costUsd: 40.39 }],
  byAgent: [{ ...sums, agentId: 'support', calls, tokens: 5_840_000, costUsd: 40.39 }],
});
const open = async (routes: Record<string, unknown>, path = '/p/support-bot/usage') => {
  const calls = stubFetch(routes);
  const m = await mountApp(UsagePage, { props: { me: ME }, path, pattern: '/p/:projectId/usage' });
  return { ...m, calls };
};
const byCaller = (calls: Call[]) => calls.filter((c) => c.url.pathname === `${P}/usage` && c.url.searchParams.get('by') === 'serve_key').map((c) => c.url.searchParams);

afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = ''; });

describe('Usage: By caller (§22.5)', () => {
  it('a section after the By agent / By model pair: Caller, Runs, Cost; one row per key, the revoked one marked, then "No caller"', async () => {
    const { w, calls } = await open({ [`GET ${P}/usage`]: (u: URL) => (u.searchParams.get('by') === 'serve_key' ? SAMPLE_BY_CALLER : usage(5400)) });
    expect(byCaller(calls).map((q) => q.get('range'))).toEqual(['30d']);
    const sec = w.get('section[aria-labelledby=usage-by-caller]');
    expect(sec.element.previousElementSibling!.classList.contains('a-two')).toBe(true);
    expect(sec.get('h2').text()).toBe('By caller');
    expect(sec.findAll('thead th').map((t) => [t.text(), t.classes('num')])).toEqual([['Caller', false], ['Runs', true], ['Cost', true]]);
    const rows = sec.findAll('tbody tr').map((r) => r.findAll('td').map((d) => d.text()));
    expect(rows).toEqual([
      ['serve (production)', '412', '$16.42'], ['serve (nightly)', '31', '$5.02'], ['serve (old) revoked', '96', '$3.18'], ['serve (staging)', '57', '$1.36'], ['No caller', '1,204', '$14.41'],
    ]);
    const label = sec.get('tbody tr td .trunc');
    expect(label.attributes('title')).toBe('serve (production)');
    expect(sec.findAll('tbody tr')[2]!.get('td .muted.small').text()).toBe('revoked');
    expect(sec.findAll('tbody tr')[4]!.get('td').classes()).toContain('muted');
  });

  it('the range goes to the caller read as well', async () => {
    const { calls } = await open({ [`GET ${P}/usage`]: (u: URL) => (u.searchParams.get('by') === 'serve_key' ? { ...SAMPLE_BY_CALLER, range: '7d' } : { ...usage(10), range: '7d' }) }, '/p/support-bot/usage?range=7d');
    expect(byCaller(calls).map((q) => q.get('range'))).toEqual(['7d']);
  });

  it('unpriced: the By agent rule (cost with "+N" unpriced; all unpriced → no $)', async () => {
    const one = { ...SAMPLE_BY_CALLER, byServeKey: [{ serveKey: null, runs: 3, calls: 9, tokens: 900, costUsd: 0.5, unpricedCalls: 2 }] };
    const { w } = await open({ [`GET ${P}/usage`]: (u: URL) => (u.searchParams.get('by') === 'serve_key' ? one : usage(9)) });
    expect(w.find('section[aria-labelledby=usage-by-caller] tbody tr td.num:last-child .unpriced-plus').exists()).toBe(true);
  });

  it('an empty range: no section (the page\'s empty state)', async () => {
    const { w } = await open({ [`GET ${P}/usage`]: (u: URL) => (u.searchParams.get('by') === 'serve_key' ? { ...SAMPLE_BY_CALLER, byServeKey: [] } : usage(0)) });
    expect(w.find('section[aria-labelledby=usage-by-caller]').exists()).toBe(false);
  });

  it('no rows in a range with calls (nothing ran): no section', async () => {
    const { w } = await open({ [`GET ${P}/usage`]: (u: URL) => (u.searchParams.get('by') === 'serve_key' ? { ...SAMPLE_BY_CALLER, byServeKey: [] } : usage(9)) });
    expect(w.find('section[aria-labelledby=usage-by-caller]').exists()).toBe(false);
  });

  it('the caller read failing: the section shows the released problem block with Retry; the rest of the page stays', async () => {
    const { w } = await open({ [`GET ${P}/usage`]: (u: URL) => (u.searchParams.get('by') === 'serve_key' ? [500, { status: 500, code: 'INTERNAL', detail: 'x' }] : usage(9)) });
    expect(w.find('section[aria-labelledby=usage-by-caller] [data-problem]').exists()).toBe(true);
    expect(w.find('[data-table=usage-agents]').exists()).toBe(true);
  });
});
