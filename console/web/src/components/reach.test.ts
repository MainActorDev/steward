/** Stage 9.4, S1 and S2 (screen contract §21.2, §21.3; sketch reach.js:150-225): the OpenTelemetry section's states,
 *  numbers, reasons line and callouts with the contract's copy (owner ruling: "{n} invalid", with what "invalid"
 *  covers in the line's title), members' wording, the endpoint-off callout; serve keys in the keys table, the create
 *  dialog's three scopes, and the serve key's one-time dialog. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import type { BudgetResponse, KeyRow, ProjectOtlp } from '@/api/types';
import { ApiProblem } from '@/api/client';
import { otlpCallouts, otlpView, rejectedReasons, rejectedTitle } from '@/otlp';
import ProjectPage from '@/pages/ProjectPage.vue';
import CreateKeyDialog from './CreateKeyDialog.vue';
import KeyOnceDialog from './KeyOnceDialog.vue';
import KeysTable from './KeysTable.vue';
import OtlpSection from './OtlpSection.vue';
import { mountApp, stubFetch } from './testMount';

/** the sketch's sample story (reach.js:28-38): support-bot today */
const base = (o: Partial<ProjectOtlp> = {}): ProjectOtlp => ({
  enabled: true, endpoint: 'https://console.example.com/otlp', spansToday: 3_412,
  rejectedToday: { invalid: 12, mismatch: 6, projectCap: 0, installCap: 0 },
  contentDroppedToday: 0, attrsTooDeepToday: 0, sanitizedToday: 0, waitingForRoot: { spans: 41, costUsd: 0.0213 }, stewardScopeSeen: false,
  caps: { spansPerDay: 20_000, spansPerDayTotal: 50_000, spansPerDayFloor: 2_000 }, installToday: 25_412, serviceNames: ['kb-answerer'], ...o,
});
const budget = (o: Partial<BudgetResponse['budget']> = {}): BudgetResponse['budget'] => ({
  state: 'hard', spentUsd: 60.5, softUsd: 40, hardUsd: 60, periodStart: '2026-12-01T00:00:00.000Z', periodEnd: '2027-01-01T00:00:00.000Z', allSpentUsd: 87.9, ...o,
});

describe('S1 pure parts', () => {
  it('states: receiving, empty (nothing today, nothing waiting, no refusal), off', () => {
    expect(otlpView(base())).toBe('receiving');
    expect(otlpView(base({ spansToday: 0, waitingForRoot: { spans: 0, costUsd: 0 }, rejectedToday: { invalid: 0, mismatch: 0, projectCap: 0, installCap: 0 } }))).toBe('empty');
    expect(otlpView(base({ spansToday: 0, waitingForRoot: { spans: 3, costUsd: 0 } }))).toBe('receiving');
    // only refusals today (every span refused) is not "no span yet": the section shows why
    expect(otlpView(base({ spansToday: 0, waitingForRoot: { spans: 0, costUsd: 0 }, rejectedToday: { invalid: 0, mismatch: 4, projectCap: 0, installCap: 0 } }))).toBe('receiving');
    expect(otlpView(base({ enabled: false, endpoint: null }))).toBe('off');
  });

  it('reasons: non-zero only, sketch order; "invalid" (owner ruling) with what it covers in the title', () => {
    expect(rejectedReasons(base())).toBe('12 invalid · 6 project mismatch');
    expect(rejectedReasons(base({ rejectedToday: { invalid: 12, mismatch: 6, projectCap: 1_204, installCap: 0 } }))).toBe('1,204 over the daily limit · 12 invalid · 6 project mismatch');
    expect(rejectedReasons(base({ rejectedToday: { invalid: 0, mismatch: 0, projectCap: 0, installCap: 312 } }))).toBe('312 over the install-wide limit');
    expect(rejectedTitle(base())).toBe('12 invalid · 6 project mismatch. Invalid: span or trace ids, start or end times, or text the Console refuses, or spans past 10,000 in one request.');
    expect(rejectedTitle(base({ rejectedToday: { invalid: 0, mismatch: 0, projectCap: 0, installCap: 312 } }))).toBe('312 over the install-wide limit');
  });

  it('callouts with the contract copy, sketch order (daily, install, Steward exporter, hard limit)', () => {
    const c = otlpCallouts(base({ stewardScopeSeen: true, rejectedToday: { invalid: 0, mismatch: 0, projectCap: 1_204, installCap: 312 } }), budget());
    expect(c.map((x) => x.key)).toEqual(['cap', 'install', 'steward', 'hard']);
    expect(c[0]).toEqual({ tone: 'warning', key: 'cap', title: 'Daily span limit reached for this project (20,000).', body: '1,204 spans were refused today; the app logs one warning per refused batch. Resets at 00:00 UTC. An admin raises the limit with STEWARD_CONSOLE_OTLP_SPANS_PER_DAY.' });
    expect(c[1]).toEqual({ tone: 'warning', key: 'install', title: '312 spans refused today: install-wide limit.', body: 'This Console accepts 50,000 OpenTelemetry spans a day across all projects; every project keeps its first 2,000. Resets at 00:00 UTC.' });
    expect(c[2]).toEqual({ tone: 'info', key: 'steward', title: 'This project receives spans from Steward’s own OTLP exporter.', body: 'Steward apps should use consoleExporter: it gives the live view, budget stop and approvals.' });
    expect(c[3]).toEqual({ tone: 'warning', key: 'hard', title: 'Budget reached by Steward spend; OpenTelemetry apps keep running.', body: 'Steward apps in this project are stopped at the hard limit ($60.00). kb-answerer sends with OpenTelemetry, so the Console cannot stop it; its spend still counts for alerts.' });
  });

  it('hard-limit callout: only when hard AND OTLP spend this month; one service named, else the generic wording', () => {
    expect(otlpCallouts(base(), budget({ allSpentUsd: 60.5 }))).toEqual([]); // no OTLP spend
    expect(otlpCallouts(base(), budget({ state: 'soft' }))).toEqual([]);
    expect(otlpCallouts(base(), null)).toEqual([]);
    expect(otlpCallouts(base({ serviceNames: ['a', 'b'] }), budget())[0]!.body).toBe('Steward apps in this project are stopped at the hard limit ($60.00). Apps that send with OpenTelemetry keep running: the Console cannot stop them; their spend still counts for alerts.');
    expect(otlpCallouts(base({ serviceNames: [] }), budget())[0]!.body).toContain('Apps that send with OpenTelemetry keep running');
    expect(otlpCallouts(base({ enabled: false, endpoint: null, stewardScopeSeen: true }), budget())).toEqual([]); // off: only its own callout
  });
});

describe('S1 OtlpSection', () => {
  const m = (o: ProjectOtlp | null, p: { isAdmin?: boolean; contentEnabled?: boolean; error?: unknown } = {}) =>
    mount(OtlpSection, { props: { otlp: o, contentEnabled: p.contentEnabled ?? true, isAdmin: p.isAdmin ?? true, error: p.error ?? null, retry: () => undefined }, global: { directives: { scrollFocus: {} } } });

  it('own read: loading = a 3-line skeleton, no list or code; error = the drawn problem block with Retry', () => {
    const l = m(null);
    expect(l.findAll('.skel-block > *')).toHaveLength(3);
    for (const s of ['[data-otlp-kpis]', '.kvs', '[data-otlp-snippet]']) expect(l.find(s).exists()).toBe(false);
    const e = m(base(), { error: new ApiProblem({ status: 503, code: 'DB_UNAVAILABLE', detail: 'the database is unavailable; retry shortly', requestId: 'req-7c21b0', retryAfter: 5 }) });
    const pb = e.find('[data-problem]');
    expect(pb.text()).toContain('OpenTelemetry status is not available');
    expect(pb.text()).toContain('the database is unavailable; retry shortly');
    expect(pb.text()).toContain('The endpoint keeps accepting spans while this page cannot read them.');
    expect(pb.text()).toContain('503 DB_UNAVAILABLE');
    expect(pb.text()).toContain('Retry');
    expect(e.find('[data-otlp-kpis]').exists()).toBe(false);
  });

  it('receiving: heading, three cards with the sample numbers, endpoint + copy, key line, content line, snippet, the not-get line', () => {
    const w = m(base());
    expect(w.find('h2').text()).toBe('Send traces with OpenTelemetry');
    expect(w.findAll('.kpi').map((k) => k.text())).toEqual([
      'Spans today3,412of 20,000 a day · UTC',
      'Rejected today1812 invalid · 6 project mismatch',
      'Waiting for a root41cost waiting: $0.0213 in 41 spans',
    ]);
    expect(w.find('[data-otlp-reasons]').attributes('title')).toContain('Invalid: span or trace ids');
    expect(w.findAll('.kv dt').map((d) => d.text())).toEqual(['Endpoint', 'Key', 'Content']);
    expect(w.find('[data-otlp-endpoint]').text()).toBe('https://console.example.com/otlp');
    expect(w.find('[data-copy]').attributes('aria-label')).toBe('Copy endpoint');
    expect(w.findAll('.kv dd')[1]!.text()).toBe('Use a key of scope ingest: Create key');
    expect(w.find('[data-otlp-content]').text()).toBe('Content is on for this project: prompts sent by OTLP apps are kept 30 days, redacted by this Console’s rules only (the app has no Steward SDK).');
    expect(w.find('[data-otlp-snippet]').text()).toBe('OTEL_EXPORTER_OTLP_ENDPOINT=https://console.example.com/otlp\nOTEL_EXPORTER_OTLP_HEADERS=Authorization=Bearer%20<key>\nOTEL_METRICS_EXPORTER=none\nOTEL_LOGS_EXPORTER=none');
    expect(w.find('.rc-not').text()).toBe('OpenTelemetry apps get no live “running now” view, no hard budget stop, no approvals and no agent versions.');
  });

  it('"Create key" emits for admins; members read the other wording', async () => {
    const a = m(base());
    await a.find('[data-action=otlp-new-key]').trigger('click');
    expect(a.emitted('createKey')).toHaveLength(1);
    const mem = m(base(), { isAdmin: false });
    expect(mem.find('[data-action=otlp-new-key]').exists()).toBe(false);
    expect(mem.findAll('.kv dd')[1]!.text()).toBe('Use a key of scope ingest; an admin creates keys.');
  });

  it('no span yet: the line replaces the cards; content off: its line', () => {
    const w = m(base({ spansToday: 0, waitingForRoot: { spans: 0, costUsd: 0 }, rejectedToday: { invalid: 0, mismatch: 0, projectCap: 0, installCap: 0 } }), { contentEnabled: false });
    expect(w.find('[data-otlp-kpis]').exists()).toBe(false);
    expect(w.find('[data-otlp-empty]').text()).toBe('No OpenTelemetry span received yet. Set these variables in the app, then send a request: the counters below start moving within a minute.');
    expect(w.find('[data-otlp-content]').text()).toBe('Content is off for this project: prompts sent by OTLP apps are dropped.');
  });

  it('endpoint off: only the info callout (no cards, list, snippet or not-get line)', () => {
    const w = m(base({ enabled: false, endpoint: null }));
    expect(w.find('[data-otlp-callout=off]').text()).toBe(`The OpenTelemetry endpoint is off on this Console.STEWARD_CONSOLE_OTLP=off: ${window.location.origin}/otlp answers 404. An admin turns it on in console.env and restarts.`);
    for (const s of ['[data-otlp-kpis]', '.kvs', '[data-otlp-snippet]', '.rc-not']) expect(w.find(s).exists()).toBe(false);
  });
});

describe('S2 serve keys', () => {
  afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = ''; });
  const now = new Date().toISOString();
  const key = (id: string, scope: string, o: Partial<KeyRow> = {}): KeyRow => ({ id, projectId: 'support-bot', label: `k ${id}`, scope, createdBy: 'Ana Lima', createdAt: now, lastUsedAt: now, revokedAt: null, health: null, ...o } as unknown as KeyRow);

  it('keys table: scope serve (mono); health "last checked {rel}"; revoked or never checked "—"; no Revoke on revoked', () => {
    const w = mount(KeysTable, { props: { keys: [key('a3', 'serve'), key('5e', 'serve', { revokedAt: now }), key('9b', 'serve', { lastUsedAt: null })], isAdmin: true } });
    expect(w.findAll('[data-scope]').map((c) => c.text())).toEqual(['serve', 'serve', 'serve']);
    const h = w.findAll('[data-health]').map((c) => c.text());
    expect(h[0]).toMatch(/^last checked \d+ s ago$/);
    expect(h.slice(1)).toEqual(['—', '—']);
    expect(w.findAll('tbody tr')[1]!.find('[data-action=revoke-key]').exists()).toBe(false);
  });

  it('create dialog: three scopes with the reach wording, ingest checked; serve posts scope serve', async () => {
    const calls = stubFetch({ 'POST /api/projects/support-bot/keys': [201, { key: { id: 'c7e2a90d14b6f358', projectId: 'support-bot', label: 'serve (production)', scope: 'serve', createdBy: 'Ana', createdAt: now, lastUsedAt: null, revokedAt: null }, secret: 'x' }] });
    await mountApp(CreateKeyDialog, { props: { open: true, projectId: 'support-bot' } });
    await flushPromises();
    const fs = document.querySelector('[data-key-scope]')!;
    expect([...fs.querySelectorAll('label')].map((l) => l.textContent)).toEqual(['ingest — sends telemetry and OTLP', 'evals — posts eval runs only — use in CI', 'serve — for callers of steward serve; cannot send data']);
    expect((fs.querySelector('input[value=ingest]') as HTMLInputElement).checked).toBe(true);
    const l = document.querySelector<HTMLInputElement>('#nk-l')!; l.value = 'serve (production)'; l.dispatchEvent(new Event('input'));
    const sv = fs.querySelector<HTMLInputElement>('input[value=serve]')!; sv.checked = true; sv.dispatchEvent(new Event('change'));
    await flushPromises();
    document.querySelector<HTMLFormElement>('#nk')!.dispatchEvent(new Event('submit'));
    await flushPromises();
    expect(calls.map((c) => c.body)).toEqual([{ label: 'serve (production)', scope: 'serve' }]);
  });

  it('serve key once: title, warning, secret + Copy key, "Key id … · scope serve", the help line, no exporter snippet', async () => {
    await mountApp(KeyOnceDialog, { props: { open: true, secret: 'stw_c7e2a90d14b6f358_x', keyId: 'c7e2a90d14b6f358', scope: 'serve', projectId: 'support-bot' } });
    await flushPromises();
    const d = document.querySelector('[role=dialog]')!;
    expect(d.querySelector('h2')!.textContent).toBe('Serve key created');
    expect(d.textContent).toContain('Copy this key now.This is the only time it is shown. Only its hash is stored.');
    expect(d.querySelector('[data-secret]')!.textContent).toBe('stw_c7e2a90d14b6f358_x');
    expect(d.querySelector('[data-copy]')!.getAttribute('aria-label')).toBe('Copy key');
    expect(d.querySelector('[data-key-meta]')!.textContent).toBe('Key id c7e2a90d14b6f358 · scope serve');
    expect(d.querySelector('[data-serve-help]')!.textContent).toBe('Give this key to a caller of steward serve. It cannot send data. steward serve checks it with POST /v1/serve/authorize using its own ingest key; a revoke reaches it within 60 s.');
    expect(d.querySelector('[data-snippet]')).toBeNull();
  });
});

describe('S1 project being deleted (owner ruling 9.4: 404 PROJECT_DELETING on the project read)', () => {
  afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = ''; });
  it('"Project not found" with the drawn empty state, name, id, when, and "Go to projects"', async () => {
    const at = new Date(Date.now() - 18 * 60_000).toISOString();
    stubFetch({ 'GET /api/projects/nightly-evals': [404, { status: 404, code: 'PROJECT_DELETING', title: 'Not Found', detail: 'this project is being deleted', name: 'Nightly evals', queuedAt: at }] });
    const { w } = await mountApp(ProjectPage, { props: { me: { actor: { role: 'admin', kind: 'user', label: 'Ana' } }, id: 'nightly-evals' } });
    await flushPromises();
    expect(w.find('h1').text()).toBe('Project not found');
    expect(w.find('.a-crumbs').text()).toBe('Projects');
    const e = w.find('[data-project-deleting]');
    expect(e.find('strong').text()).toBe('This project is being deleted');
    expect(e.find('p').text()).toBe('Nightly evals (nightly-evals) was deleted 18 min ago and its data is being removed in the background. It is no longer listed; its keys were revoked.');
    expect(e.find('a.btn-secondary').text()).toBe('Go to projects');
    expect(w.find('[data-action=new-key]').exists()).toBe(false);
  });
});
