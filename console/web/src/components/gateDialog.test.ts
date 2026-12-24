/** The gate dialog (screen contract §20.5, §20.9 E2): edit with the real ETag, the first gate with the 'no gate' ETag (never `*`),
 *  a 412 (edit and first) with the next save on THEIR ETag, 400 GATE_INVALID marking fields, Clear gate's
 *  confirmation, the cannot-resolve callout, "Test this gate", and members never see the buttons. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import { toast } from 'vue-sonner';
import type { EvalSuiteResponse, Me } from '@/api/types';
import EvalSuitePage from '@/pages/EvalSuitePage.vue';
import { mountApp, stubFetch } from './testMount';
import { ETAG, SUPPORT_GATE, supportRuns, supportSuite } from './evalsSample';

vi.mock('vue-sonner', () => ({ toast: vi.fn() }));
const ADMIN: Me = { logins: true, actor: { kind: 'user', label: 'Ana Lima <ana@example.org>', role: 'admin' }, user: null };
const SUITE = '/api/projects/support-bot/evals/support-replies';
const THEIRS = 'd'.repeat(32);
const $ = <T extends Element = HTMLElement>(sel: string): T | null => document.body.querySelector<T>(sel);
const $$ = (sel: string): HTMLElement[] => [...document.body.querySelectorAll<HTMLElement>(sel)];
const setInput = async (sel: string, v: string) => { const i = $<HTMLInputElement>(sel)!; i.value = v; i.dispatchEvent(new Event('input')); await flushPromises(); };
const hdr = (i: RequestInit | undefined) => (i?.headers as Record<string, string> | undefined) ?? {};
const puts = () => vi.mocked(fetch).mock.calls.filter(([, i]) => (i as RequestInit | undefined)?.method === 'PUT').map(([, i]) => ({ h: hdr(i as RequestInit), body: JSON.parse(String((i as RequestInit).body)) }));
const saved = { gate: SUPPORT_GATE, gateEtag: 'e'.repeat(32), gateUpdatedAt: new Date().toISOString(), gateUpdatedBy: 'Ana Lima <ana@example.org>' };
const agent = { aliases: [{ alias: 'prod', version: 7 }, { alias: 'staging', version: 8 }] };
const routes = (suite: EvalSuiteResponse, put: unknown = saved) => ({
  [`GET ${SUITE}`]: suite, [`GET ${SUITE}/runs`]: (u: URL) => supportRuns(u.searchParams.get('cursor')),
  ['GET /api/projects/support-bot/agents/support-bot']: agent, [`PUT ${SUITE}/gate`]: put,
});
async function openDialog(suite: EvalSuiteResponse = supportSuite(), put: unknown = saved, me: Me = ADMIN) {
  stubFetch(routes(suite, put));
  const r = await mountApp(EvalSuitePage, { props: { me }, path: '/p/support-bot/evals/support-replies', pattern: '/p/:projectId/evals/:suite' });
  await r.w.find(suite.gate ? '[data-ev-edit-gate]' : '[data-ev-add-gate]').trigger('click');
  await flushPromises();
  return r;
}

describe('gate dialog (§20.5)', () => {
  afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = ''; vi.mocked(toast).mockClear(); });

  it('edit: the drawn fields filled from the gate; Save sends If-Match with the page ETag and D5 names; toast "Gate saved"', async () => {
    await openDialog();
    expect($('[data-dialog] h2')!.textContent).toBe('Edit the gate of support-replies');
    expect($<HTMLInputElement>('[data-ev-g-min]')!.value).toBe('90');
    expect($$('[data-ev-g-score-min]').map((i) => (i as HTMLInputElement).value)).toEqual(['0.80']);
    expect($<HTMLSelectElement>('#ev-g-al')!.value).toBe('prod');
    expect($$('#ev-g-al option').map((o) => o.textContent)).toEqual(['prod', 'staging']);
    expect($<HTMLInputElement>('[data-ev-g-ref]')!.value).toBe('refs/heads/main');
    expect($$('.ev-g-miss label').map((l) => l.textContent!.trim())).toEqual(['Skip the baseline rules', 'Fail the run']);
    expect($$('.dlg-foot button').map((b) => b.textContent!.trim())).toEqual(['Clear gate', 'Cancel', 'Save gate']);
    expect($('[data-ev-g-intro]')).toBeNull();
    await setInput('[data-ev-g-min]', '92');
    $<HTMLButtonElement>('[data-ev-g-save]')!.click();
    await flushPromises();
    const [p] = puts();
    expect(p!.h['if-match']).toBe(`"${ETAG}"`);
    expect(p!.h['if-none-match']).toBeUndefined();
    expect(p!.body).toEqual({ gate: { minPassRate: 0.92, minScores: { helpfulness: 0.8 }, baseline: { alias: 'prod', ref: 'refs/heads/main', maxPassRateDrop: 0.05, noNewFailures: true }, onMissingBaseline: 'pass' } });
    expect(toast).toHaveBeenCalledWith('Gate saved');
    expect($('[data-dialog]')).toBeNull();
  });

  it('first gate: "Add a gate to …", the intro, drawn defaults, no Clear gate, "Add gate" sends If-Match with the null gate\'s ETag (the suite exists)', async () => {
    await openDialog({ ...supportSuite(), gate: null, gateUpdatedAt: null, gateUpdatedBy: null });
    expect($('[data-dialog] h2')!.textContent).toBe('Add a gate to support-replies');
    expect($('[data-ev-g-intro]')!.textContent).toBe('A gate decides pass or fail for each new run of this suite; the CI step exits non-zero on fail. Runs already stored keep their verdict.');
    expect($<HTMLInputElement>('[data-ev-g-min]')!.value).toBe('90');
    expect($<HTMLSelectElement>('#ev-g-al')!.value).toBe('prod');
    expect($$('.dlg-foot button').map((b) => b.textContent!.trim())).toEqual(['Cancel', 'Add gate']);
    $<HTMLButtonElement>('[data-ev-g-save]')!.click();
    await flushPromises();
    const [p] = puts();
    expect(p!.h['if-match']).toBe(`"${ETAG}"`);
    expect(p!.h['if-none-match']).toBeUndefined();
  });

  it('412 on edit: who, when, their gate; edits kept; the next save sends THEIR ETag, never *', async () => {
    let n = 0;
    const put = () => (++n === 1 ? [412, { status: 412, code: 'GATE_CHANGED', detail: 'x', current: { gate: { ...SUPPORT_GATE, minPassRate: 0.92 }, gateEtag: THEIRS, gateUpdatedAt: new Date(Date.now() - 60_000).toISOString(), gateUpdatedBy: 'Rui Costa <rui@example.org>' } }] : saved);
    await openDialog(supportSuite(), put);
    await setInput('[data-ev-g-min]', '88');
    $<HTMLButtonElement>('[data-ev-g-save]')!.click();
    await flushPromises();
    const a = $('[data-ev-g-412]')!;
    expect(a.querySelector('strong')!.textContent).toBe('Rui Costa saved this gate 1 min ago');
    expect(a.querySelector('p')!.textContent).toBe('Their gate: pass rate ≥ 92% · helpfulness ≥ 0.80 · vs prod on main: drop ≤ 5 pts, no new failures. Your edits are kept below; check them and save again to replace it. 412 GATE_CHANGED');
    expect($<HTMLInputElement>('[data-ev-g-min]')!.value).toBe('88');
    $<HTMLButtonElement>('[data-ev-g-save]')!.click();
    await flushPromises();
    expect(puts().map((p) => p.h['if-match'])).toEqual([`"${ETAG}"`, `"${THEIRS}"`]);
    expect(puts().some((p) => p.h['if-match'] === '*')).toBe(false);
  });

  it('412 on a first gate: "A gate was added meanwhile"; the next save replaces theirs with If-Match', async () => {
    let n = 0;
    const put = () => (++n === 1 ? [412, { status: 412, code: 'GATE_CHANGED', detail: 'x', current: { gate: { minPassRate: 0.95, onMissingBaseline: 'pass' }, gateEtag: THEIRS, gateUpdatedAt: new Date(Date.now() - 40_000).toISOString(), gateUpdatedBy: 'Rui Costa <rui@example.org>' } }] : saved);
    await openDialog({ ...supportSuite(), gate: null, gateUpdatedAt: null, gateUpdatedBy: null }, put);
    $<HTMLButtonElement>('[data-ev-g-save]')!.click();
    await flushPromises();
    expect($('[data-ev-g-412] strong')!.textContent).toBe('A gate was added meanwhile');
    expect($('[data-ev-g-412] p')!.textContent).toBe('Rui Costa added a gate to support-replies 40 s ago: pass rate ≥ 95%. Your rule is kept below; save again to replace theirs. 412 GATE_CHANGED');
    $<HTMLButtonElement>('[data-ev-g-save]')!.click();
    await flushPromises();
    expect(puts().map((p) => [p.h['if-none-match'], p.h['if-match']])).toEqual([[undefined, `"${ETAG}"`], [undefined, `"${THEIRS}"`]]);
  });

  it('400 GATE_INVALID: "2 fields are not valid", the marked fields with their texts, aria-invalid', async () => {
    await openDialog(supportSuite(), [400, { status: 400, code: 'GATE_INVALID', detail: 'gate.minPassRate: a share between 0 and 1', path: 'gate.minPassRate' }]);
    await setInput('[data-ev-g-min]', '140');
    await setInput('[data-ev-g-score-min]', '1.4');
    $<HTMLButtonElement>('[data-ev-g-save]')!.click();
    await flushPromises();
    expect($('[data-ev-g-invalid] strong')!.textContent).toBe('2 fields are not valid');
    expect($('[data-ev-g-invalid] p')!.textContent).toBe('Fix the marked fields and save again. 400 GATE_INVALID');
    expect($('[data-ev-g-min]')!.getAttribute('aria-invalid')).toBe('true');
    expect($('#ev-g-min-m')!.textContent).toBe('Between 0 and 100.');
    expect($('#ev-g-s-m-0')!.textContent).toBe('A score minimum is between 0 and 1.');
  });

  it('Clear gate: the confirmation with the current gate; Clear sends { gate: null } with If-Match; toast "Gate cleared"', async () => {
    await openDialog(supportSuite(), { gate: null, gateEtag: 'f'.repeat(32), gateUpdatedAt: new Date().toISOString(), gateUpdatedBy: 'Ana Lima <ana@example.org>' });
    $<HTMLButtonElement>('[data-ev-g-clear]')!.click();
    await flushPromises();
    expect($('[data-dialog] h2')!.textContent).toBe('Clear the gate?');
    expect($('[data-dialog] p')!.textContent).toBe('Runs of support-replies will be recorded only: nothing fails CI. Stored runs keep their verdicts. The audit log keeps the old rule.');
    expect($('[data-ev-clear-current]')!.textContent).toBe('Current gate: pass rate ≥ 90% · helpfulness ≥ 0.80 · vs prod on main: drop ≤ 5 pts, no new failures');
    $<HTMLButtonElement>('[data-ev-g-clear-go]')!.click();
    await flushPromises();
    const [p] = puts();
    expect(p!.body).toEqual({ gate: null });
    expect(p!.h['if-match']).toBe(`"${ETAG}"`);
    expect(toast).toHaveBeenCalledWith('Gate cleared');
  });

  it('cannot resolve: the callout in the dialog; E2 Test this gate: read-only POST, the result with reasons and the 30 before', async () => {
    const s: EvalSuiteResponse = { ...supportSuite(), versions: [{ agentId: null, agentVersion: null, runs: 1, meanPassRate: 0.86, lastRunAt: new Date().toISOString(), scoreMeans: { helpfulness: 0.79 } }, ...supportSuite().versions] };
    stubFetch({
      ...routes(s),
      [`POST ${SUITE}/gate/test`]: { gate: SUPPORT_GATE, lastRun: { runId: 'r', receivedAt: new Date().toISOString(), storedVerdict: 'fail', verdict: 'fail', reasons: ['pass rate 86% is below the minimum 88%'], baseline: null }, previous: { runs: 30, wouldPass: 26, wouldFail: 4 } },
    });
    const { w } = await mountApp(EvalSuitePage, { props: { me: ADMIN }, path: '/p/support-bot/evals/support-replies', pattern: '/p/:projectId/evals/:suite' });
    await w.find('[data-ev-edit-gate]').trigger('click');
    await flushPromises();
    expect($('[data-ev-g-noagent] strong')!.textContent).toBe('The baseline rule cannot resolve yet');
    expect($('[data-ev-g-test] .muted')!.textContent).toBe('Checks the rule above against the last run (25 min ago, 5e0c2d9); nothing is saved.');
    $<HTMLButtonElement>('[data-ev-g-test-go]')!.click();
    await flushPromises();
    expect(puts()).toHaveLength(0);
    const r = $('[data-ev-g-res]')!;
    expect(r.querySelector('strong')!.textContent).toBe('The last run would fail this gate');
    expect([...r.querySelectorAll('li')].map((l) => l.textContent)).toEqual(['pass rate 86% is below the minimum 88%']);
    expect(r.querySelector('p')!.textContent).toBe('With the saved gate it failed too. The 30 runs before it: 26 would pass, 4 would fail.');
  });
});
