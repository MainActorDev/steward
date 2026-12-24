/** Suite delete (screen contract §20.6): the preview before confirming, type-to-confirm, `If-Match` with the preview's
 *  gate ETag (never `*`), a 412 shows who and when, deletes nothing and re-reads the preview (the next confirm sends
 *  the new ETag), deleted → the suites list with the callout state and the toast. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import { toast } from 'vue-sonner';
import type { Me } from '@/api/types';
import { lastDeleted } from '@/evals';
import EvalSuitePage from '@/pages/EvalSuitePage.vue';
import { mountApp, stubFetch } from './testMount';
import { ETAG, supportRuns, supportSuite } from './evalsSample';

vi.mock('vue-sonner', () => ({ toast: vi.fn() }));
const ADMIN: Me = { logins: true, actor: { kind: 'user', label: 'Ana Lima <ana@example.org>', role: 'admin' }, user: null };
const SUITE = '/api/projects/support-bot/evals/support-replies';
const NEW_ETAG = 'c'.repeat(32);
const $ = <T extends Element = HTMLElement>(sel: string): T | null => document.body.querySelector<T>(sel);
const type = async (v: string) => { const i = $<HTMLInputElement>('[data-ev-del-input]')!; i.value = v; i.dispatchEvent(new Event('input')); await flushPromises(); };
const ifMatch = (init: RequestInit | undefined): string | undefined => (init?.headers as Record<string, string> | undefined)?.['if-match'];

describe('suite delete (§20.6)', () => {
  afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = ''; lastDeleted.value = null; vi.mocked(toast).mockClear(); });

  it('preview, type to confirm, DELETE with If-Match = the preview gateEtag; deleted → the list, the callout state, the toast', async () => {
    let previews = 0;
    stubFetch({
      [`GET ${SUITE}`]: supportSuite(), [`GET ${SUITE}/runs`]: (u: URL) => supportRuns(u.searchParams.get('cursor')),
      [`GET ${SUITE}/delete-preview`]: () => { previews++; return { suite: 'support-replies', runs: 46, approxCases: 9_190, gateEtag: ETAG }; },
      [`DELETE ${SUITE}`]: { deleted: 'support-replies', runs: 46, approxCases: 9_200 },
    });
    const { w, router } = await mountApp(EvalSuitePage, { props: { me: ADMIN }, path: '/p/support-bot/evals/support-replies', pattern: '/p/:projectId/evals/:suite' });
    await w.find('[data-ev-delete]').trigger('click');
    await flushPromises();
    expect($('[data-dialog] h2')!.textContent).toBe('Delete suite?');
    expect($('[data-ev-del-preview]')!.textContent).toBe("This deletes support-replies, its gate and 46 runs with about 9,200 case results. It can't be undone; the audit log keeps the counts.");
    expect(previews).toBe(1);
    const go = $<HTMLButtonElement>('[data-ev-del-go]')!;
    expect(go.disabled).toBe(true);
    await type('support-repl');
    expect(go.disabled).toBe(true);
    await type('support-replies');
    expect(go.disabled).toBe(false);
    go.click();
    await flushPromises();
    const del = vi.mocked(fetch).mock.calls.find(([, i]) => (i as RequestInit | undefined)?.method === 'DELETE')!;
    expect(ifMatch(del[1] as RequestInit)).toBe(`"${ETAG}"`);
    expect(lastDeleted.value).toEqual({ pid: 'support-bot', suite: 'support-replies', runs: 46, approxCases: 9_200 });
    expect(router.currentRoute.value.path).toBe('/p/support-bot/evals');
    expect(toast).toHaveBeenCalledWith('Suite deleted');
  });

  it('412 GATE_CHANGED: who and when, nothing deleted, the preview read again, the next confirm sends the NEW ETag', async () => {
    let etag = ETAG;
    let deletes = 0;
    stubFetch({
      [`GET ${SUITE}`]: supportSuite(), [`GET ${SUITE}/runs`]: (u: URL) => supportRuns(u.searchParams.get('cursor')),
      [`GET ${SUITE}/delete-preview`]: () => ({ suite: 'support-replies', runs: 46, approxCases: 9_200, gateEtag: etag }),
      [`DELETE ${SUITE}`]: () => {
        deletes++;
        if (deletes === 1) { etag = NEW_ETAG; return [412, { status: 412, code: 'GATE_CHANGED', detail: 'changed', current: { gate: null, gateEtag: NEW_ETAG, gateUpdatedAt: new Date(Date.now() - 30_000).toISOString(), gateUpdatedBy: 'Rui Costa <rui@example.org>' } }]; }
        return { deleted: 'support-replies', runs: 46, approxCases: 9_200 };
      },
    });
    const { w } = await mountApp(EvalSuitePage, { props: { me: ADMIN }, path: '/p/support-bot/evals/support-replies', pattern: '/p/:projectId/evals/:suite' });
    await w.find('[data-ev-delete]').trigger('click');
    await flushPromises();
    await type('support-replies');
    $<HTMLButtonElement>('[data-ev-del-go]')!.click();
    await flushPromises();
    const alert = $('[data-ev-del-412]')!;
    expect(alert.getAttribute('role')).toBe('alert');
    expect(alert.querySelector('strong')!.textContent).toBe('The suite changed meanwhile');
    expect(alert.querySelector('p')!.textContent).toBe('Rui Costa saved a new gate 30 s ago. Nothing was deleted; check and confirm again. 412 GATE_CHANGED');
    expect(lastDeleted.value).toBeNull();
    $<HTMLButtonElement>('[data-ev-del-go]')!.click();
    await flushPromises();
    const dels = vi.mocked(fetch).mock.calls.filter(([, i]) => (i as RequestInit | undefined)?.method === 'DELETE').map(([, i]) => ifMatch(i as RequestInit));
    expect(dels).toEqual([`"${ETAG}"`, `"${NEW_ETAG}"`]);
    expect(dels.some((h) => h === '*')).toBe(false);
  });
});
