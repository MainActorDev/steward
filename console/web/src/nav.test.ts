import { describe, expect, it } from 'vitest';
import { landingPath, NAV, visibleNav } from './nav';

describe('nav registry (S2)', () => {
  it('shows Monitor (Runs, Sessions, Errors, Usage), Control (Approvals, 6.3) and Admin (Projects & keys, Users, Audit log, System)', () => {
    const v = visibleNav();
    expect(v.map((g) => g.group)).toEqual(['Monitor', 'Control', 'Admin']);
    expect(v[0]!.items.map((i) => i.label)).toEqual(['Runs', 'Sessions', 'Errors', 'Usage']);
    expect(v[1]!.items.map((i) => i.label)).toEqual(['Approvals']);
    expect(v[2]!.items.map((i) => i.label)).toEqual(['Projects & keys', 'Users', 'Audit log', 'System', 'Model prices']);
  });
  it('every sketch destination is registered, in the sketch order; Control has Approvals (6.3), Budgets (5.3), Agents (7.3) and Evals (8.3)', () => {
    expect(NAV.map((n) => n.label)).toEqual(['Runs', 'Sessions', 'Errors', 'Usage', 'Approvals', 'Budgets', 'Agents', 'Evals', 'Projects & keys', 'Users', 'Audit log', 'System', 'Model prices']);
    expect(NAV.filter((n) => n.group === 'Control' && n.enabled).map((n) => n.id)).toEqual(['approvals', 'budgets', 'agents', 'evals']);
  });
  it('Evals (8.3, E1) replaces its "Later" entry: a project page under Control, shown only while the server has the eval routes', () => {
    const e = NAV.find((n) => n.id === 'evals')!;
    expect(e.feature).toBe('evals');
    expect(e.path(null)).toBe('/admin/projects');
    expect(visibleNav(NAV, new Set(['budgets', 'agents', 'evals']))[1]!.items.map((i) => i.label)).toEqual(['Approvals', 'Budgets', 'Agents', 'Evals']);
    expect(visibleNav(NAV, new Set(['budgets', 'agents']))[1]!.items.map((i) => i.label)).toEqual(['Approvals', 'Budgets', 'Agents']);
  });
  it('Agents (7.3, A1) replaces its "Later" entry: a project page under Control, shown only while the server has the agents routes', () => {
    const a = NAV.find((n) => n.id === 'agents')!;
    expect(a.enabled).toBe(true);
    expect(a.feature).toBe('agents');
    expect(a.path('support-bot')).toBe('/p/support-bot/agents');
    expect(a.path(null)).toBe('/admin/projects');
    expect(a.matches).toEqual(['agents', 'agent', 'agent-version']);
    expect(visibleNav(NAV, new Set(['budgets']))[1]!.items.map((i) => i.label)).toEqual(['Approvals', 'Budgets']);
    expect(visibleNav(NAV, new Set(['budgets', 'agents']))[1]!.items.map((i) => i.label)).toEqual(['Approvals', 'Budgets', 'Agents']);
    expect(visibleNav(NAV, new Set(['agents']))[1]!.items.map((i) => i.label)).toEqual(['Approvals', 'Agents']);
  });
  it('Budgets (5.3, B1) shows under Control only while the server has the budget routes (plan 13b break)', () => {
    expect(visibleNav()[1]!.items.map((i) => i.label)).toEqual(['Approvals']);
    const v = visibleNav(NAV, new Set(['budgets']));
    expect(v.map((g) => g.group)).toEqual(['Monitor', 'Control', 'Admin']);
    expect(v[1]!.items.map((i) => i.label)).toEqual(['Approvals', 'Budgets']);
    const b = NAV.find((n) => n.id === 'budgets')!;
    expect(b.path('support-bot')).toBe('/p/support-bot/budgets');
    expect(b.path(null)).toBe('/admin/projects');
    expect(b.matches).toEqual(['budgets']);
  });
  it('Approvals (6.3, A1) is a project page under Control, always shown; the webhook inboxUrl path', () => {
    const a = NAV.find((n) => n.id === 'approvals')!;
    expect(a.enabled).toBe(true);
    expect(a.feature).toBeUndefined();
    expect(a.path('support-bot')).toBe('/p/support-bot/approvals');
    expect(a.path(null)).toBe('/admin/projects');
    expect(a.matches).toEqual(['approvals']);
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
