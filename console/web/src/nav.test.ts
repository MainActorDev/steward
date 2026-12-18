import { describe, expect, it } from 'vitest';
import { landingPath, NAV, visibleNav } from './nav';

describe('nav registry (S2)', () => {
  it('stage 3.3 shows Monitor (Runs, Sessions, Errors, Usage) and Admin (Projects & keys, Users, Audit log, System)', () => {
    const v = visibleNav();
    expect(v.map((g) => g.group)).toEqual(['Monitor', 'Admin']);
    expect(v[0]!.items.map((i) => i.label)).toEqual(['Runs', 'Sessions', 'Errors', 'Usage']);
    expect(v[1]!.items.map((i) => i.label)).toEqual(['Projects & keys', 'Users', 'Audit log', 'System']);
  });
  it('every sketch destination is registered, in the sketch order; Control stays off', () => {
    expect(NAV.map((n) => n.label)).toEqual(['Runs', 'Sessions', 'Errors', 'Usage', 'Approvals', 'Budgets', 'Agents', 'Evals', 'Projects & keys', 'Users', 'Audit log', 'System']);
    expect(NAV.filter((n) => n.group === 'Control').every((n) => !n.enabled)).toBe(true);
  });
  it('project destinations take the project; with none yet they open Projects', () => {
    expect(NAV.find((n) => n.id === 'usage')!.path('support-bot')).toBe('/p/support-bot/usage');
    expect(NAV.find((n) => n.id === 'runs')!.path(null)).toBe('/admin/projects');
    expect(NAV.find((n) => n.id === 'system')!.path('support-bot')).toBe('/admin/system');
  });
  it("the landing is the last project's Runs, or Projects when there is no project", () => {
    expect(landingPath('support-bot')).toBe('/p/support-bot/runs');
    expect(landingPath(null)).toBe('/admin/projects');
    const off = NAV.map((n) => (n.group === 'Monitor' ? { ...n, enabled: false } : n));
    expect(landingPath('support-bot', off)).toBe('/admin/projects');
  });
});
