/** Edit limits (steward serve S5; screen contract §22.4 dialog; sketch serve.js editDialog, sheets dlg-sv-edit*):
 *  edit, empty, saving read-only, 400 VALIDATION with the server's `fields`, 409 KEY_REVOKED, other errors. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import { toast } from 'vue-sonner';
import { keys } from '@/api/queries';
import ProjectPage from '@/pages/ProjectPage.vue';
import EditLimitsDialog from './EditLimitsDialog.vue';
import { SAMPLE_KEYS } from './serveSample';
import { mountApp, stubFetch } from './testMount';

vi.mock('vue-sonner', () => ({ toast: vi.fn() }));
afterEach(() => { vi.unstubAllGlobals(); vi.mocked(toast).mockClear(); document.body.innerHTML = ''; });

const PROD = SAMPLE_KEYS.find((k) => k.id === 'c7e2a90d14b6f358')!;
const STAGING = SAMPLE_KEYS.find((k) => k.id === 'a3f9e1c07b5d2864')!;
const PATH = 'PATCH /api/projects/support-bot/keys/c7e2a90d14b6f358';
const $ = (s: string) => document.querySelector(s) as HTMLElement | null;
const $$ = (s: string) => [...document.querySelectorAll(s)] as HTMLElement[];
const val = (id: string) => ($(`#${id}`) as HTMLInputElement).value;
const type = async (id: string, v: string) => { const i = $(`#${id}`) as HTMLInputElement; i.value = v; i.dispatchEvent(new Event('input')); await flushPromises(); };
const save = async () => { $('[data-save]')!.click(); await flushPromises(); };
const open = async (k = PROD, routes: Record<string, unknown> = {}) => {
  const calls = stubFetch(routes);
  const m = await mountApp(EditLimitsDialog, { props: { open: true, projectId: 'support-bot', keyrow: k } });
  return { ...m, calls };
};

describe('Edit limits dialog (§22.4)', () => {
  it('edit: title, intro, two fieldsets with hints, the key\'s values, the note, Cancel / Save limits', async () => {
    await open();
    expect($('[data-dialog] h2')!.textContent).toBe('Edit limits: serve (production)');
    expect($('[data-sv-intro]')!.textContent).toBe("Applies to runs started with serve (production) c7e2a90d14b6f358. The project's own budget still applies. Leave a field empty for no limit.");
    expect($$('legend').map((l) => l.textContent)).toEqual(['Monthly spend (UTC)', 'Rate']);
    expect($$('.sv-grid label').map((l) => l.textContent)).toEqual(['Soft limit', 'Hard limit', 'Runs per minute', 'Runs at once']);
    expect($$('.sv-grid .input-suffix span').map((l) => l.textContent)).toEqual(['USD', 'USD', 'runs / min', 'runs']);
    expect($$('.field-hint').map((l) => l.textContent)).toEqual(['One alert when this key\u2019s spend passes it.' /* the sketch's curly apostrophe */, 'New runs with this key are refused above it until the month ends.', 'More new runs get 429 RATE_LIMITED.', 'More concurrent runs get 429 SERVE_BUSY.']); // review S5 L2: serve's code for a concurrency cap
    expect([val('sv-soft'), val('sv-hard'), val('sv-rpm'), val('sv-conc')]).toEqual(['15', '20', '60', '4']);
    expect($('[data-sv-note]')!.textContent).toBe('steward serve picks up a change within 60 s. Every change is in the audit log.');
    expect($$('.dlg-foot button').map((b) => b.textContent)).toEqual(['Cancel', 'Save limits']);
    expect(($('#sv-soft') as HTMLInputElement).getAttribute('aria-describedby')).toBe('sv-soft-h');
  });

  it('empty: a key without limits opens with every field empty', async () => {
    await open(STAGING);
    expect([val('sv-soft'), val('sv-hard'), val('sv-rpm'), val('sv-conc')]).toEqual(['', '', '', '']);
  });

  it('save: PATCH with the four fields (empty = null), closes, the toast, the keys refresh', async () => {
    const { calls, qc } = await open(PROD, { [PATH]: { key: PROD } });
    const inv = vi.spyOn(qc, 'invalidateQueries');
    await type('sv-soft', '');
    await type('sv-hard', '25.5');
    await save();
    expect(calls.filter((c) => c.method === 'PATCH').map((c) => c.body)).toEqual([{ budgetSoftUsd: null, budgetHardUsd: 25.5, runsPerMinute: 60, concurrentRuns: 4 }]);
    expect(toast).toHaveBeenCalledWith('Limits saved. steward serve picks them up within 60 s.');
    expect(inv).toHaveBeenCalledWith({ queryKey: keys.keys('support-bot') });
    expect($('[data-dialog]')).toBeNull();
  });

  it('saving: the fields read-only, "Saving…" disabled and busy', async () => {
    let release = (): void => {};
    await open(PROD, { [PATH]: () => new Promise((r) => { release = () => r({ key: PROD }); }) });
    $('[data-save]')!.click();
    await flushPromises();
    expect($$('fieldset').every((f) => (f as HTMLFieldSetElement).disabled)).toBe(true);
    const b = $('[data-save]') as HTMLButtonElement;
    expect([b.textContent, b.disabled, b.getAttribute('aria-busy')]).toEqual(['Saving…', true, 'true']);
    release();
    await flushPromises();
  });

  it('review S5 M2: while saving, Escape, the backdrop, the × and Cancel do not close; a 400 after that shows in the dialog', async () => {
    let answer = (): void => {};
    const { calls } = await open(PROD, { [PATH]: () => new Promise((r) => { answer = () => r([400, { status: 400, code: 'VALIDATION', detail: 'invalid fields', fields: { runsPerMinute: 'min_1' } }]); }) });
    await type('sv-rpm', '0');
    $('[data-save]')!.click();
    await flushPromises();
    const esc = () => (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    esc(); await flushPromises();
    expect($('[data-dialog]')).not.toBeNull();
    document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); await flushPromises();
    expect($('[data-dialog]')).not.toBeNull();
    const x = $('[data-dialog] .dlg-head button') as HTMLButtonElement;
    expect([x.getAttribute('aria-label'), x.disabled]).toEqual(['Close', true]);
    x.click(); await flushPromises();
    const cancel = $$('.dlg-foot button').find((b) => b.textContent === 'Cancel') as HTMLButtonElement;
    expect(cancel.disabled).toBe(true);
    cancel.click(); await flushPromises();
    expect($('[data-dialog]')).not.toBeNull();
    answer(); await flushPromises();
    expect(calls.filter((c) => c.method === 'PATCH').length).toBe(1);
    expect($$('.field-msg').map((m) => m.textContent)).toEqual(['Must be 1 or more.']);
    // the answer arrived: closing works again
    esc(); await flushPromises();
    expect($('[data-dialog]')).toBeNull();
  });

  it('400 VALIDATION: the callout and each field\'s message from the server\'s `fields`; nothing closes', async () => {
    const { calls } = await open(PROD, { [PATH]: [400, { status: 400, code: 'VALIDATION', detail: 'invalid fields', fields: { budgetSoftUsd: 'above_hard', runsPerMinute: 'min_1', concurrentRuns: 'whole_number' } }] });
    await type('sv-soft', '25'); await type('sv-rpm', '-5'); await type('sv-conc', '2.5');
    await save();
    expect(calls.at(-1)!.body).toEqual({ budgetSoftUsd: 25, budgetHardUsd: 20, runsPerMinute: -5, concurrentRuns: 2.5 });
    const alert = $('[data-dialog] [role=alert]')!;
    expect(alert.textContent).toBe('Check the highlighted fields.Nothing was saved. 400 VALIDATION');
    expect($$('.field-msg').map((m) => m.textContent)).toEqual(['The soft limit must not be above the hard limit.', 'Must be 1 or more.', 'Must be a whole number.']);
    expect($('#sv-soft')!.getAttribute('aria-invalid')).toBe('true');
    expect($('#sv-soft')!.getAttribute('aria-describedby')).toBe('sv-soft-m');
    expect($('#sv-hard')!.getAttribute('aria-invalid')).toBeNull();
    expect($('[data-dialog]')).not.toBeNull();
  });

  it('review S5 L3: "1e12" goes as a number, so the server\'s max rule is what the admin reads', async () => {
    const { calls } = await open(PROD, { [PATH]: [400, { status: 400, code: 'VALIDATION', fields: { budgetHardUsd: 'max' } }] });
    await type('sv-hard', '1e12');
    await save();
    expect((calls.at(-1)!.body as Record<string, unknown>)['budgetHardUsd']).toBe(1e12);
    expect($$('.field-msg').map((m) => m.textContent)).toEqual(['Must be at most 999,999,999.999999.']);
  });

  it('every field rule has a message (money and rate wording differ)', async () => {
    await open(PROD, { [PATH]: [400, { status: 400, code: 'VALIDATION', fields: { budgetSoftUsd: 'min_0', budgetHardUsd: 'max_6_decimals', runsPerMinute: 'max', concurrentRuns: 'not_a_number' } }] });
    await save();
    expect($$('.field-msg').map((m) => m.textContent)).toEqual(['Must be 0 or more.', 'Use at most 6 decimals.', 'Must be at most 1,000,000.', 'Must be a number.']);
  });

  it('409 KEY_REVOKED: the warning callout, fields disabled, Close only; closing refreshes the keys', async () => {
    const { qc } = await open(PROD, { [PATH]: [409, { status: 409, code: 'KEY_REVOKED', detail: 'revoked' }] });
    const inv = vi.spyOn(qc, 'invalidateQueries');
    await save();
    expect($('[data-dialog] [role=alert]')!.textContent).toBe("This key was revoked while the dialog was open.Nothing was saved: a revoked key's limits can't be changed. Its spend stays counted for this month. 409 KEY_REVOKED");
    expect($$('fieldset').every((f) => (f as HTMLFieldSetElement).disabled)).toBe(true);
    expect($$('.dlg-foot button').map((b) => b.textContent)).toEqual(['Close']);
    $('.dlg-foot button')!.click();
    await flushPromises();
    expect(inv).toHaveBeenCalledWith({ queryKey: keys.keys('support-bot') });
    expect($('[data-dialog]')).toBeNull();
  });

  it('other errors: the released form alert; the fields stay editable', async () => {
    await open(PROD, { [PATH]: [500, { status: 500, code: 'INTERNAL', detail: 'boom' }] });
    await save();
    expect($('[data-form-alert]')!.getAttribute('data-code')).toBe('500 INTERNAL');
    expect($$('fieldset').some((f) => (f as HTMLFieldSetElement).disabled)).toBe(false);
  });
});

describe('the project page wires Edit limits (§22.4)', () => {
  const PROJECT_ANSWER = { project: { id: 'support-bot', name: 'Support bot', retentionSpansDays: 90, retentionUsageDays: null, createdAt: '2026-11-01T00:00:00.000Z', updatedAt: '2026-11-01T00:00:00.000Z', contentEnabled: false, retentionContentDays: 30, redactionRules: [], redactionFailedAt: null, redactionFailedRule: null } };
  const ME = { logins: true, actor: { kind: 'user', label: 'Ana Lima <ana@example.org>', role: 'admin' }, user: null };
  it('review S5 L1: after the 409 Close, focus goes to the row\'s Edit limits if it is still usable, else to the Keys heading', async () => {
    let revoked = false;
    stubFetch({
      'GET /api/projects/support-bot': PROJECT_ANSWER,
      'GET /api/projects/support-bot/keys': () => ({ keys: SAMPLE_KEYS.map((k) => (revoked && k.id === 'c7e2a90d14b6f358' ? { ...k, revokedAt: '2026-12-27T00:00:00.000Z' } : k)) }),
      [PATH]: () => { revoked = true; return [409, { status: 409, code: 'KEY_REVOKED', detail: 'revoked' }]; },
    });
    const { w } = await mountApp(ProjectPage, { props: { id: 'support-bot', me: ME } });
    await w.get('tr[data-key="c7e2a90d14b6f358"] [data-action=edit-limits]').trigger('click');
    await flushPromises();
    await save();
    $$('.dlg-foot button').find((b) => b.textContent === 'Close')!.click();
    await flushPromises(); await flushPromises();
    expect($('tr[data-key="c7e2a90d14b6f358"] [data-action=edit-limits]')!.hasAttribute('disabled')).toBe(true);
    expect(document.activeElement?.id).toBe('sec-keys');
  });

  it('review S5 L1: the button still usable after the refresh (the key not revoked after all) gets the focus back', async () => {
    stubFetch({
      'GET /api/projects/support-bot': PROJECT_ANSWER,
      'GET /api/projects/support-bot/keys': { keys: SAMPLE_KEYS },
      [PATH]: [409, { status: 409, code: 'KEY_REVOKED', detail: 'revoked' }],
    });
    const { w } = await mountApp(ProjectPage, { props: { id: 'support-bot', me: ME } });
    await w.get('tr[data-key="c7e2a90d14b6f358"] [data-action=edit-limits]').trigger('click');
    await flushPromises();
    await save();
    $$('.dlg-foot button').find((b) => b.textContent === 'Close')!.click();
    await flushPromises(); await flushPromises();
    expect(document.activeElement).toBe($('tr[data-key="c7e2a90d14b6f358"] [data-action=edit-limits]'));
  });

  it('Edit limits on a serve key opens the dialog for that key', async () => {
    stubFetch({
      'GET /api/projects/support-bot': PROJECT_ANSWER,
      'GET /api/projects/support-bot/keys': { keys: SAMPLE_KEYS },
    });
    const { w } = await mountApp(ProjectPage, { props: { id: 'support-bot', me: ME } });
    await w.get('tr[data-key="9b41d6e0a2c7f835"] [data-action=edit-limits]').trigger('click');
    await flushPromises();
    expect($('[data-dialog] h2')!.textContent).toBe('Edit limits: serve (nightly)');
    expect([val('sv-soft'), val('sv-hard'), val('sv-rpm'), val('sv-conc')]).toEqual(['', '5', '10', '2']);
  });
});
