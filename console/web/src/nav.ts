/** The nav registry (phase-3 plan §10.3, S2): one entry per destination of sketch A's sidebar (variant-a.js:9-13), in
 *  its group and order. `enabled` switches an entry on in the stage that ships its screens: 3.2 the Admin pages,
 *  3.3 Monitor and System (on); the Control entries come with their phases (G4–G7): 5.3 Budgets, shown only when the
 *  server has the budget routes (`feature`, plan 13b); 6.3 Approvals, always (0.4.0 ships the server and the web
 *  together, phase-6 plan §11.1 row 1), with the waiting count of extra E1 (the shell's inbox query). A group with no
 *  enabled entry is not rendered. */
import type { Component } from 'vue';
import { Bot, ChartColumn, DollarSign, FileText, FlaskConical, Folder, Layers, List, Server, ShieldCheck, TriangleAlert, Users } from '@lucide/vue';

export type NavGroup = 'Monitor' | 'Control' | 'Admin';

export interface NavEntry {
  id: string;
  group: NavGroup;
  label: string;
  icon: Component;
  /** the route path; project destinations take the current project id */
  path: (projectId: string | null) => string;
  /** route names that mark this entry current (aria-current="page") */
  matches: string[];
  /** the build phase / capability it belongs to */
  phase: string;
  enabled: boolean;
  /** shown only while the server answers this feature's routes (feature-detected by the shell, budget.ts) */
  feature?: NavFeature;
}

export type NavFeature = 'budgets' | 'agents' | 'evals';

/** a project destination; with no project yet, Projects (where one is created) */
const projectPath = (p: string | null, page: string): string => (p ? `/p/${encodeURIComponent(p)}/${page}` : '/admin/projects');

export const NAV: NavEntry[] = [
  { id: 'runs', group: 'Monitor', label: 'Runs', icon: List, path: (p) => projectPath(p, 'runs'), matches: ['runs', 'trace'], phase: 'stage 3.3', enabled: true },
  { id: 'sessions', group: 'Monitor', label: 'Sessions', icon: Layers, path: (p) => projectPath(p, 'sessions'), matches: ['sessions', 'session'], phase: 'stage 3.3', enabled: true },
  { id: 'errors', group: 'Monitor', label: 'Errors', icon: TriangleAlert, path: (p) => projectPath(p, 'errors'), matches: ['errors'], phase: 'stage 3.3', enabled: true },
  { id: 'usage', group: 'Monitor', label: 'Usage', icon: ChartColumn, path: (p) => projectPath(p, 'usage'), matches: ['usage'], phase: 'stage 3.3', enabled: true },
  { id: 'approvals', group: 'Control', label: 'Approvals', icon: ShieldCheck, path: (p) => projectPath(p, 'approvals'), matches: ['approvals'], phase: 'G5 · stage 6.3', enabled: true },
  { id: 'budgets', group: 'Control', label: 'Budgets', icon: DollarSign, path: (p) => projectPath(p, 'budgets'), matches: ['budgets'], phase: 'G4 · stage 5.3', enabled: true, feature: 'budgets' },
  { id: 'agents', group: 'Control', label: 'Agents', icon: Bot, path: (p) => projectPath(p, 'agents'), matches: ['agents', 'agent', 'agent-version'], phase: 'G6 · stage 7.3', enabled: true, feature: 'agents' },
  { id: 'evals', group: 'Control', label: 'Evals', icon: FlaskConical, path: (p) => projectPath(p, 'evals'), matches: ['evals', 'eval-suite', 'eval-run', 'eval-case'], phase: 'G7 · stage 8.3', enabled: true, feature: 'evals' },
  { id: 'projects', group: 'Admin', label: 'Projects & keys', icon: Folder, path: () => '/admin/projects', matches: ['projects', 'project'], phase: 'stage 3.2', enabled: true },
  { id: 'users', group: 'Admin', label: 'Users', icon: Users, path: () => '/admin/users', matches: ['users'], phase: 'stage 3.2', enabled: true },
  { id: 'audit', group: 'Admin', label: 'Audit log', icon: FileText, path: () => '/admin/audit', matches: ['audit'], phase: 'stage 3.2', enabled: true },
  { id: 'system', group: 'Admin', label: 'System', icon: Server, path: () => '/admin/system', matches: ['system'], phase: 'stage 3.3', enabled: true },
  // 9.4 (sketch variant-a.js:12): the sketch draws it with the Usage icon
  { id: 'prices', group: 'Admin', label: 'Model prices', icon: ChartColumn, path: () => '/admin/prices', matches: ['prices'], phase: 'G8 · stage 9.4', enabled: true },
];

export const GROUPS: NavGroup[] = ['Monitor', 'Control', 'Admin'];

/** the groups to render, each with its enabled entries whose feature the server has (members see the Admin group too:
 *  members view everything) */
export function visibleNav(entries: NavEntry[] = NAV, features: ReadonlySet<NavFeature> = new Set()): { group: NavGroup; items: NavEntry[] }[] {
  const shown = (e: NavEntry): boolean => e.enabled && (e.feature === undefined || features.has(e.feature));
  return GROUPS.map((group) => ({ group, items: entries.filter((e) => e.group === group && shown(e)) })).filter((g) => g.items.length > 0);
}

/** where `/` lands: the last project's Runs once Monitor ships (3.3), Projects until then */
export function landingPath(lastProject: string | null, entries: NavEntry[] = NAV): string {
  const runs = entries.find((e) => e.id === 'runs');
  if (runs?.enabled && lastProject) return runs.path(lastProject);
  return '/admin/projects';
}
