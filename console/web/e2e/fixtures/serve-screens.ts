/** steward serve S5 screens (owner pick: A's keys page + B's run caller line + E3 "By caller"; screen contract §22) for
 *  the G4 sweep, G5 and the vision pairs: each answer stubbed or patched with the sketch's sample data (serve.js KEYS,
 *  callerOf, byCaller), shared with the unit tests (src/components/serveSample.ts). The answers have the S4 server's
 *  shapes (read/schemas.ts, projects/keys.ts). */
import type { Page, Route } from '@playwright/test';
import { SAMPLE_BY_CALLER, SAMPLE_KEYS } from '../../src/components/serveSample.ts';
import type { Screen } from './screens.ts';
import { versionOf } from './agents-screens.ts';

const PID = '/p/support-bot';
const PROJECT = '/admin/projects/support-bot';
type J = Record<string, unknown>;
const KEYS = SAMPLE_KEYS.filter((k) => k.scope === 'serve');
const caller = (i: number) => ({ id: KEYS[i]!.id, label: KEYS[i]!.label });
const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;

/** the sketch's caller per run (serve.js callerOf): the featured run is production's; else by the run's position */
function callerOf(r: J, i: number, featured: string | null, now: number): { id: string; label: string } | null {
  if (r['source'] === 'otlp') return null;
  if (featured && r['runId'] === featured) return caller(0);
  const age = now - Date.parse(String(r['startedAt']));
  if (age > DAY && i % 6 === 3) return caller(3);
  if (i % 4 === 0) return caller(0);
  if (i % 7 === 2 && age > 5 * HOUR) return caller(1);
  if (i % 9 === 5) return caller(2);
  return null;
}

const keysStub = async (p: Page): Promise<void> => {
  await p.route((u) => u.pathname === '/api/projects/support-bot/keys', (r) => (r.request().method() === 'GET' ? r.fulfill({ json: { keys: SAMPLE_KEYS } }) : r.fallback()));
};
/** the runs list: the seeded runs (no callers) asked without `serveKey`, stamped with the sketch's callers, then
 *  filtered here as the server does (running and finished alike); the sketch's versions stamped as phase 7's stub does */
const runsStub = (featured: () => string | null) => async (p: Page): Promise<void> => {
  await keysStub(p);
  await p.route((u) => /^\/api\/projects\/[^/]+\/runs$/.test(u.pathname), async (route: Route) => {
    if (route.request().method() !== 'GET') { await route.fallback(); return; }
    const u = new URL(route.request().url());
    const want = u.searchParams.get('serveKey');
    u.searchParams.delete('serveKey');
    const b = (await (await route.fetch({ url: u.toString() })).json()) as { runs: J[]; running: J[] | null; runningTotal: number | null };
    const now = Date.now();
    const f = featured();
    const all = [...(b.running ?? []), ...b.runs].map((r, i) => ({ ...r, serveKey: callerOf(r, i, f, now), agentVersion: versionOf(r, i < (b.running?.length ?? 0) ? -1 : i - (b.running?.length ?? 0), now) }));
    const keep = (r: J): boolean => !want || (r['serveKey'] as { id: string } | null)?.id === want;
    const running = b.running ? all.slice(0, b.running.length).filter(keep) : null;
    await route.fulfill({ json: { ...b, runs: all.slice(b.running?.length ?? 0).filter(keep), running, runningTotal: running ? running.length : b.runningTotal } });
  });
};
/** the run's caller (and, for the featured run, the sketch's version 3, as phase 7's trace stub stamps it) */
const traceStub = (key: { id: string; label: string } | null, version: string | null = null) => async (p: Page): Promise<void> => {
  await p.route((u) => /^\/api\/projects\/[^/]+\/runs\/[^/]+\/trace$/.test(u.pathname), async (route: Route) => {
    if (route.request().method() !== 'GET') { await route.fallback(); return; }
    const b = (await (await route.fetch()).json()) as { run: J };
    await route.fulfill({ json: { ...b, run: { ...b.run, serveKey: key, ...(version ? { agentVersion: version } : {}) } } });
  });
};
const usageStub = async (p: Page): Promise<void> => {
  await p.route((u) => u.pathname === '/api/projects/support-bot/usage', (r) => (new URL(r.request().url()).searchParams.get('by') === 'serve_key' ? r.fulfill({ json: SAMPLE_BY_CALLER }) : r.fallback()));
};
/** PATCH …/keys/:keyId answered as the state draws it: 400 with the sketch's three field rules, 409, or never (saving) */
const patchStub = (mode: 'err' | 'race' | 'busy') => async (p: Page): Promise<void> => {
  await keysStub(p);
  await p.route((u) => /^\/api\/projects\/support-bot\/keys\/[0-9a-f]{16}$/.test(u.pathname), async (r) => {
    if (r.request().method() !== 'PATCH') { await r.fallback(); return; }
    if (mode === 'busy') return; // never answered: the dialog stays in its saving state
    await r.fulfill(mode === 'err'
      ? { status: 400, contentType: 'application/problem+json', body: JSON.stringify({ status: 400, code: 'VALIDATION', detail: 'invalid fields', fields: { budgetSoftUsd: 'above_hard', runsPerMinute: 'min_1', concurrentRuns: 'whole_number' } }) }
      : { status: 409, contentType: 'application/problem+json', body: JSON.stringify({ status: 409, code: 'KEY_REVOKED', detail: 'this key was revoked; a revoked key\'s limits can\'t be changed' }) });
  });
};
const at = (sel: string) => async (p: Page): Promise<void> => { await p.locator(sel).first().waitFor(); await p.waitForTimeout(300); };
/** G5 captures the viewport only: bring the state's subject into it (below the fold, or a table column scrolled off to
 *  the side at 375) after it renders */
const into = (sel: string, opts: ScrollIntoViewOptions) => async (p: Page): Promise<void> => {
  await at(sel)(p);
  await p.locator(sel).first().evaluate((el, o) => el.scrollIntoView(o), opts);
  await p.waitForTimeout(100);
};
const openEdit = (keyId: string, then?: (p: Page) => Promise<void>) => async (p: Page): Promise<void> => {
  const b = p.locator(`tr[data-key="${keyId}"] [data-action=edit-limits]`);
  await b.waitFor(); await b.click(); await p.locator('[data-dialog] #sv-soft').waitFor();
  if (then) await then(p);
  await p.waitForTimeout(300);
};
/** the sketch's invalid values (serve.js editDialog err: 25 / 20 / -5 / 2.5), then Save */
const typeInvalid = async (p: Page): Promise<void> => {
  for (const [id, v] of [['sv-soft', '25'], ['sv-hard', '20'], ['sv-rpm', '-5'], ['sv-conc', '2.5']] as const) await p.fill(`#${id}`, v);
  await p.click('[data-dialog] [data-save]'); await p.locator('[data-dialog] [role=alert]').waitFor();
};
const saveTo = (sel: string) => async (p: Page): Promise<void> => { await p.click('[data-dialog] [data-save]'); await p.locator(sel).waitFor(); };

/** what the keys states are named for: every serve row's label with its limits and its Status cell with the spend line */
const SERVE_ROWS = ['c7e2a90d14b6f358', '9b41d6e0a2c7f835', 'a3f9e1c07b5d2864', '5e8d2c41f0a7b396'].flatMap((k) => [`tr[data-key="${k}"] .sv-lim`, `tr[data-key="${k}"] [data-status-cell]`]);
/** the same at 375, where the table scrolls sideways: each serve row's Status cell with its pill and spend line */
const SERVE_STATUS = ['c7e2a90d14b6f358', '9b41d6e0a2c7f835', 'a3f9e1c07b5d2864', '5e8d2c41f0a7b396'].map((k) => `tr[data-key="${k}"] [data-status-cell]`);
/** an open dialog, its title to its actions */
const DIALOG = ['[data-dialog] h2', '[data-dialog] .dlg-foot'];

/** the screens; `featured` reads the seed's featured run id (the sketch's featured run is production's) */
export function serveScreens(featured: () => string | null): Screen[] {
  return [
    { id: 'sv-keys', path: PROJECT, role: 'admin', before: keysStub, after: into('tr[data-key="c7e2a90d14b6f358"] [data-status-cell]', { block: 'nearest', inline: 'nearest' }), shows: SERVE_ROWS, showsNarrow: SERVE_STATUS },
    { id: 'sv-keys-member', path: PROJECT, role: 'member', before: keysStub, after: into('tr[data-key="c7e2a90d14b6f358"] [data-status-cell]', { block: 'nearest', inline: 'nearest' }), shows: SERVE_ROWS, showsNarrow: SERVE_STATUS },
    { id: 'sv-edit', path: PROJECT, role: 'admin', before: keysStub, after: openEdit('c7e2a90d14b6f358'), shows: DIALOG },
    { id: 'sv-edit-empty', path: PROJECT, role: 'admin', before: keysStub, after: openEdit('a3f9e1c07b5d2864'), shows: DIALOG },
    { id: 'sv-edit-err', path: PROJECT, role: 'admin', before: patchStub('err'), after: openEdit('c7e2a90d14b6f358', typeInvalid), shows: [...DIALOG, '[data-dialog] [role=alert]', '[data-dialog] .field-msg'] },
    { id: 'sv-edit-race', path: PROJECT, role: 'admin', before: patchStub('race'), after: openEdit('c7e2a90d14b6f358', saveTo('[data-dialog] [data-code="409 KEY_REVOKED"]')), shows: [...DIALOG, '[data-dialog] [role=alert]'] },
    { id: 'sv-edit-busy', path: PROJECT, role: 'admin', before: patchStub('busy'), after: openEdit('c7e2a90d14b6f358', saveTo('[data-dialog] [data-save][aria-busy=true]')), shows: DIALOG },
    { id: 'sv-runs', path: `${PID}/runs`, role: 'admin', before: runsStub(featured), after: at('td.c-agent .sv-caller-under'), shows: ['select[data-filter-caller]', 'td.c-agent .sv-caller-under'] },
    { id: 'sv-runs-filtered', path: `${PID}/runs?serveKey=c7e2a90d14b6f358`, role: 'admin', before: runsStub(featured), after: at('td.c-agent .sv-caller-under'), shows: ['select[data-filter-caller]', '[data-action=filter-clear]', 'td.c-agent .sv-caller-under'] },
    { id: 'sv-run', path: (s) => `${PID}/runs/${s.featured.runId}`, role: 'admin', before: traceStub(caller(0), '3'), after: at('.sv-callerline'), shows: ['.sv-callerline'] },
    { id: 'sv-run-nocaller', path: (s) => `${PID}/runs/${s.featured.runId}`, role: 'admin', before: traceStub(null, '3'), after: at('.sv-callerline'), shows: ['.sv-callerline'] }, // the sketch's no-caller run is refund-agent v3 too
    { id: 'sv-usage', path: `${PID}/usage`, role: 'admin', before: usageStub, after: into('[data-table=usage-callers]', { block: 'center' }), shows: ['#usage-by-caller', '[data-table=usage-callers]'] },
  ];
}
