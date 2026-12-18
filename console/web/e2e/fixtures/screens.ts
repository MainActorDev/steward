/** Every 3.2 screen × drawn state × role the sweeps visit (plan §10.2 item 6, §10.8 G4): `normal` against the seeded
 *  server, `empty` / `loading` / `error` and the contract states through `page.route()` stubs (states.ts). */
import type { Page } from '@playwright/test';
import { ADMIN_STATE, MEMBER_STATE, OFF_URL, ON_URL, PASSWORD } from './env.ts';
import { READS, problem, stub } from './states.ts';

export type Role = 'admin' | 'member' | 'off' | 'anon';
export interface Screen {
  id: string;
  path: string;
  role: Role;
  /** swept at every width × theme (else 1280 and 375 × both themes) */
  full?: boolean;
  before?: (page: Page) => Promise<unknown>;
  after?: (page: Page) => Promise<void>;
}

/** below 1024 px the sidebar is a drawer: open it first */
const shellMenu = async (page: Page): Promise<void> => {
  const open = page.getByRole('button', { name: 'Open menu' });
  if (await open.isVisible()) { await open.click(); await page.getByRole('dialog', { name: 'Main menu' }).waitFor(); }
};
const fill = async (page: Page, pairs: [string, string][]): Promise<void> => { for (const [l, v] of pairs) await page.getByLabel(l, { exact: true }).fill(v); };
const submitSetup = async (page: Page): Promise<void> => {
  await fill(page, [['Claim token', 'x'.repeat(43)], ['Your name', 'Ana Lima'], ['Email', 'ana@example.org'], ['Password', PASSWORD], ['Confirm password', PASSWORD]]);
  await page.getByRole('button', { name: 'Create admin account' }).click();
};
const CREATED = { key: { id: '7c1e9a04b2d35f68', label: 'production api', scope: 'ingest', createdAt: new Date().toISOString(), lastUsedAt: null, revokedAt: null, createdBy: 'Ana Lima <ana@example.org>' }, secret: 'stw_7c1e9a04b2d35f68_Qm9vdHN0cmFwLWtleS1zaG93bi1vbmNlLWU2ZQ' };

export const SCREENS: Screen[] = [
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

export const storageFor = (r: Role): string | undefined => (r === 'admin' ? ADMIN_STATE : r === 'member' ? MEMBER_STATE : undefined);
export const baseFor = (r: Role): string => (r === 'off' ? OFF_URL : ON_URL);
export const WIDTHS = [1600, 1280, 760, 375] as const;
export const THEMES = ['light', 'dark'] as const;
