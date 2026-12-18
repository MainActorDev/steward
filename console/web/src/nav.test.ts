import { describe, expect, it } from 'vitest';
import { landingPath, NAV, visibleNav } from './nav';

describe('nav registry (S2)', () => {
  it('stage 3.2 shows the Admin group only: Projects & keys, Users, Audit log', () => {
    const v = visibleNav();
    expect(v.map((g) => g.group)).toEqual(['Admin']);
    expect(v[0]!.items.map((i) => i.label)).toEqual(['Projects & keys', 'Users', 'Audit log']);
  });
  it('every sketch destination is registered, in the sketch order; Control stays off', () => {
    expect(NAV.map((n) => n.label)).toEqual(['Runs', 'Sessions', 'Errors', 'Usage', 'Approvals', 'Budgets', 'Agents', 'Evals', 'Projects & keys', 'Users', 'Audit log', 'System']);
    expect(NAV.filter((n) => n.group === 'Control').every((n) => !n.enabled)).toBe(true);
  });
  it('switching an entry on shows its group; the landing follows Runs once it ships', () => {
    const on = NAV.map((n) => (n.group === 'Monitor' ? { ...n, enabled: true } : n));
    expect(visibleNav(on).map((g) => g.group)).toEqual(['Monitor', 'Admin']);
    expect(landingPath('support-bot', on)).toBe('/p/support-bot/runs');
    expect(landingPath('support-bot')).toBe('/admin/projects');
    expect(landingPath(null, on)).toBe('/admin/projects');
  });
});
