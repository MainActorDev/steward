/** Stage 9.4, S5 and X3 (screen contract §21.6; sketch reach.js:228-290): the Model prices page (table, "—" for an
 *  unset price, the name of "Updated by", the count line, admin actions vs the member note, the empty state, `?add=`),
 *  the "Unpriced models (30 days)" list, the price form (checks, request, toast), delete (404 = already gone) and the
 *  import (size check before upload, preview with the changed models, 0 usable, the drawn error alerts, apply). */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import { toast } from 'vue-sonner';
import type { Me, ModelPrice } from '@/api/types';
import PricesPage from '@/pages/PricesPage.vue';
import { changeCell, checkPrice, importAlert, mb } from '@/prices';
import { ApiProblem } from '@/api/client';
import { mountApp, stubFetch } from './testMount';

vi.mock('vue-sonner', () => ({ toast: vi.fn() }));
const ADMIN: Me = { logins: true, actor: { kind: 'user', label: 'Ana Lima <ana@example.org>', role: 'admin' }, user: null };
const MEMBER: Me = { logins: true, actor: { kind: 'user', label: 'Cy Park <cy@example.org>', role: 'member' }, user: null };
const NOW = Date.now();
const price = (model: string, o: Partial<ModelPrice> = {}): ModelPrice => ({ model, inputPerMTok: 2.5, outputPerMTok: 10, cacheReadPerMTok: 1.25, cacheWritePerMTok: null, updatedAt: new Date(NOW - 7_200_000).toISOString(), updatedBy: 'Ben Okafor <ben@example.org>', updatedVia: 'manual', ...o });
const PRICES = { items: [price('gpt-4o', { inputPerMTok: 3 }), price('llama-3.3-70b-versatile', { inputPerMTok: 0.59, outputPerMTok: 0.79, cacheReadPerMTok: null, updatedBy: null }), price('gpt-4.1', { updatedBy: 'Ana Lima <ana@example.org>', updatedVia: 'import' })], next: null, total: 3 };
const UNPRICED = { items: [{ model: 'llama-3.3-70b-instruct', calls: 214, tokens: 418_220, lastSeen: new Date(NOW - 420_000).toISOString() }], total: 1 };
const dlg = () => document.querySelector('[data-dialog]') as HTMLElement | null;
const $ = (sel: string) => document.querySelector(sel) as HTMLElement | null;
const open = (me: Me, routes: Record<string, unknown> = {}, path = '/admin/prices') => {
  const calls = stubFetch({ 'GET /api/model-prices': PRICES, 'GET /api/model-prices/unpriced': UNPRICED, ...routes });
  return mountApp(PricesPage, { props: { me }, path }).then((m) => ({ ...m, calls }));
};
const type = async (sel: string, v: string) => { const i = $(sel) as HTMLInputElement; i.value = v; i.dispatchEvent(new Event('input')); await flushPromises(); };
const click = async (sel: string) => { $(sel)!.click(); await flushPromises(); };

afterEach(() => { vi.unstubAllGlobals(); vi.mocked(toast).mockClear(); document.body.innerHTML = ''; });

describe('S5 page', () => {
  it('admin: header actions, the note, the table ("—" for an unset price, the name of Updated by), the count line, row actions', async () => {
    const { w } = await open(ADMIN);
    expect(w.find('h1').text()).toBe('Model prices');
    expect(w.find('.a-sub').text()).toBe('What OpenTelemetry model calls cost, per 1M tokens');
    expect(w.findAll('.a-head-act button').map((b) => b.text())).toEqual(['Import LiteLLM file', 'Add price']);
    expect(w.find('[data-prices-note]').text()).toBe('Prices are per 1M tokens, for every project on this Console. Changes apply to new spans only; stored costs keep the price they were given.');
    expect(w.findAll('[data-table=prices] th').map((t) => t.text())).toEqual(['Model', 'Input', 'Output', 'Cache read', 'Cache write', 'Updated by', 'When', 'Actions']);
    const r = w.findAll('[data-table=prices] tbody tr').map((tr) => tr.findAll('td').map((td) => td.text()));
    expect(r[0]!.slice(0, 7)).toEqual(['gpt-4o', '$3.00', '$10.00', '$1.25', '—', 'Ben Okafor', '2 h ago']);
    expect(r[1]!.slice(0, 6)).toEqual(['llama-3.3-70b-versatile', '$0.5900', '$0.7900', '—', '—', '—']);
    expect(w.find('[data-price=gpt-4o] .c-by .trunc').attributes('title')).toBe('Ben Okafor <ben@example.org>');
    expect(r[2]![5]).toBe('Import (Ana Lima)');
    expect(w.find('[data-price="gpt-4.1"] .c-by .trunc').attributes('title')).toBe('Ana Lima <ana@example.org>');
    expect(r[0]![7]).toBe('EditDelete');
    expect(w.find('[data-prices-count]').text()).toBe('3 models · by name');
    expect(w.find('[data-more]').exists()).toBe(false);
  });
  it('member: no actions, the member note', async () => {
    const { w } = await open(MEMBER);
    expect(w.find('.a-head-act').exists()).toBe(false);
    expect(w.find('[data-member-note], .member-note').exists() || w.text().includes('Ask an admin')).toBe(true);
    expect(w.findAll('[data-table=prices] th')).toHaveLength(7);
    expect(w.findAll('[data-table=unpriced] th')).toHaveLength(4);
  });
  it('empty: "No prices yet" with both admin buttons, then the note; no unpriced list', async () => {
    const { w } = await open(ADMIN, { 'GET /api/model-prices': { items: [], next: null, total: 0 } });
    expect(w.find('[data-empty] strong').text()).toBe('No prices yet');
    expect(w.find('[data-empty] p').text()).toBe('OTLP calls show cost unknown until a price exists. Steward apps send their own cost and are not affected.');
    expect(w.findAll('[data-empty] button').map((b) => b.text())).toEqual(['Import LiteLLM file', 'Add price']);
    expect(w.find('[data-prices-note]').exists()).toBe(true);
    expect(w.find('[data-unpriced]').exists()).toBe(false);
  });
  it('a next page: "Load more" asks for ?after=', async () => {
    const { w, calls } = await open(ADMIN, { 'GET /api/model-prices': (u: URL) => (u.searchParams.get('after') ? { items: [price('o3')], next: null, total: 3 } : { ...PRICES, next: 'llama-3.3-70b-versatile', total: 3 }) });
    await w.find('[data-more]').trigger('click'); await flushPromises();
    expect(calls.filter((c) => c.url.pathname === '/api/model-prices').at(-1)!.url.searchParams.get('after')).toBe('llama-3.3-70b-versatile');
    expect(w.findAll('[data-table=prices] tbody tr')).toHaveLength(4);
  });
});

describe('X3 unpriced list', () => {
  it('Model, Calls, Tokens, Last seen; the note; "Add price" opens the add dialog with the model filled in', async () => {
    const { w } = await open(ADMIN);
    expect(w.find('#rc-unp').text()).toBe('Unpriced models (30 days)');
    expect(w.findAll('[data-table=unpriced] tbody td').map((t) => t.text())).toEqual(['llama-3.3-70b-instruct', '214', '418.2K', '7 min ago', 'Add price']);
    expect(w.find('[data-unpriced] p.muted').text()).toBe('OpenTelemetry model calls with no price, from every project. Their cost stays unknown.');
    await w.find('[data-action=add-unpriced]').trigger('click'); await flushPromises();
    expect(dlg()!.querySelector('h2')!.textContent).toBe('Add price');
    expect(($('#rc-m') as HTMLInputElement).value).toBe('llama-3.3-70b-instruct');
  });
  it('empty: "Every OpenTelemetry model call in the last 30 days had a price."', async () => {
    const { w } = await open(ADMIN, { 'GET /api/model-prices/unpriced': { items: [], total: 0 } });
    expect(w.find('[data-unpriced-empty]').text()).toBe('Every OpenTelemetry model call in the last 30 days had a price.');
  });
  it('?add={model} opens the add dialog for admins and drops the parameter; members get no dialog', async () => {
    const { router } = await open(ADMIN, {}, '/admin/prices?add=qwen3-32b');
    expect(($('#rc-m') as HTMLInputElement).value).toBe('qwen3-32b');
    expect(router.currentRoute.value.query['add']).toBeUndefined();
    document.body.innerHTML = '';
    await open(MEMBER, {}, '/admin/prices?add=qwen3-32b');
    expect(dlg()).toBeNull();
  });
});

describe('price form', () => {
  it('checks: "Must be 0 or more.", "Not a finite number.", the alert; nothing sent', async () => {
    const { w, calls } = await open(ADMIN);
    await w.find('[data-action=add-price]').trigger('click'); await flushPromises();
    expect([...dlg()!.querySelectorAll('label')].map((l) => l.textContent)).toEqual(['Model', 'Input', 'Output', 'Cache read (optional)', 'Cache write (optional)']);
    expect([...dlg()!.querySelectorAll('.input-suffix span')].map((s) => s.textContent)).toEqual(['USD / 1M', 'USD / 1M', 'USD / 1M', 'USD / 1M']);
    await type('#rc-m', 'gpt-x'); await type('#rc-in', '-2.5'); await type('#rc-out', '1e400');
    await click('[data-save]');
    expect(dlg()!.querySelector('[role=alert] strong')!.textContent).toBe('Check the highlighted fields.');
    expect(dlg()!.querySelector('[role=alert] p')!.textContent).toBe('Prices are numbers from 0 to 1,000,000 USD per 1M tokens (400 INVALID_REQUEST).');
    expect($('#rc-in-e')!.textContent).toBe('Must be 0 or more.');
    expect($('#rc-out-e')!.textContent).toBe('Not a finite number.');
    expect(calls.filter((c) => c.method === 'PUT')).toHaveLength(0);
  });
  it('add: PUT with the numbers (an empty cache price is left out), the toast', async () => {
    const { w, calls } = await open(ADMIN, { 'PUT /api/model-prices/*': { model: 'gpt-x' } });
    await w.find('[data-action=add-price]').trigger('click'); await flushPromises();
    await type('#rc-m', 'openai/gpt-x'); await type('#rc-in', '0.15'); await type('#rc-out', '0.6');
    await click('[data-save]');
    const put = calls.find((c) => c.method === 'PUT')!;
    expect(put.url.pathname).toBe('/api/model-prices/openai%2Fgpt-x');
    expect(put.body).toEqual({ inputPerMTok: 0.15, outputPerMTok: 0.6 });
    expect(toast).toHaveBeenCalledWith('Price saved. New spans use it.');
  });
  it('edit: the title names the model, Model disabled, values filled; "Save price"', async () => {
    const { w } = await open(ADMIN);
    await w.find('[data-price=gpt-4o] [data-action=edit]').trigger('click'); await flushPromises();
    expect(dlg()!.querySelector('h2')!.textContent).toBe('Edit price: gpt-4o');
    expect(($('#rc-m') as HTMLInputElement).disabled).toBe(true);
    expect([($('#rc-in') as HTMLInputElement).value, ($('#rc-cr') as HTMLInputElement).value, ($('#rc-cw') as HTMLInputElement).value]).toEqual(['3', '1.25', '']);
    expect($('[data-save]')!.textContent).toBe('Save price');
  });
  it('delete: the copy; a 404 reads as already gone', async () => {
    const { w, calls } = await open(ADMIN, { 'DELETE /api/model-prices/*': [404, { status: 404, code: 'NOT_FOUND' }] });
    await w.find('[data-price=gpt-4o] [data-action=delete]').trigger('click'); await flushPromises();
    expect(dlg()!.querySelector('h2')!.textContent).toBe('Delete price?');
    expect(dlg()!.querySelector('.dlg-body p')!.textContent).toBe('New calls to gpt-4o from OpenTelemetry apps will show cost unknown. Stored costs are not changed. The audit log keeps the old price.');
    await click('[data-confirm]');
    expect(calls.some((c) => c.method === 'DELETE')).toBe(true);
    expect(toast).toHaveBeenCalledWith('Price deleted');
    expect(dlg()).toBeNull();
  });
});

describe('import', () => {
  const choose = async (name: string, size: number) => {
    const f = new File(['{}'], name, { type: 'application/json' }); Object.defineProperty(f, 'size', { value: size });
    const i = $('[data-file-input]') as HTMLInputElement; Object.defineProperty(i, 'files', { value: [f], configurable: true });
    i.dispatchEvent(new Event('change')); await flushPromises();
  };
  const openImport = async (routes: Record<string, unknown>) => { const m = await open(ADMIN, routes); await m.w.find('[data-action=import]').trigger('click'); await flushPromises(); return m; };
  it('pick a file: "Check file" disabled until chosen; the file row with its size', async () => {
    await openImport({});
    expect(dlg()!.querySelector('h2')!.textContent).toBe('Import prices');
    expect(($('[data-action=check]') as HTMLButtonElement).disabled).toBe(true);
    await choose('model_prices_and_context_window.json', 6_600_000);
    expect($('[data-file] .trunc')!.textContent).toBe('model_prices_and_context_window.json');
    expect($('[data-file-size]')!.textContent).toBe('6.6 MB');
    expect(($('[data-action=check]') as HTMLButtonElement).disabled).toBe(false);
  });
  it('over 32 MB: refused before uploading', async () => {
    const { calls } = await openImport({});
    await choose('big.json', 41_200_000);
    expect($('[data-import-alert] strong')!.textContent).toBe('The file is over 32 MB.');
    expect(($('[data-action=check]') as HTMLButtonElement).disabled).toBe(true);
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(0);
  });
  it('preview: counts, the changed models ("$3.00 → $2.50"), the note, "Apply 15 prices" → the toast', async () => {
    const pre = { added: 12, changed: 3, unchanged: 1186, skipped: 40, applied: false, changes: [{ model: 'gpt-4o', from: { inputPerMTok: 3, outputPerMTok: 10, cacheReadPerMTok: null, cacheWritePerMTok: null }, to: { inputPerMTok: 2.5, outputPerMTok: 10, cacheReadPerMTok: null, cacheWritePerMTok: null } }] };
    const { calls } = await openImport({ 'POST /api/model-prices/import': (u: URL) => (u.searchParams.get('dryRun') === '1' ? pre : { added: 12, changed: 3, unchanged: 1186, skipped: 40, applied: true }) });
    await choose('model_prices_and_context_window.json', 6_600_000);
    await click('[data-action=check]');
    expect(calls.find((c) => c.method === 'POST')!.body).toBeInstanceOf(Blob);
    expect([...dlg()!.querySelectorAll('.rc-counts div')].map((d) => d.textContent)).toEqual(['Added12', 'Changed3', 'Unchanged1,186', 'Skipped40']);
    expect([...dlg()!.querySelectorAll('[data-table=changes] td')].map((d) => d.textContent)).toEqual(['gpt-4o', '$3.00 → $2.50', '$10.00']);
    expect(dlg()!.querySelector('[data-preview] p.muted')!.textContent).toBe('Only the added and changed models are written. Models not in the file keep their price. Skipped: 40 names or prices the Console refuses.');
    expect($('[data-action=apply]')!.textContent).toBe('Apply 15 prices');
    await click('[data-action=apply]');
    expect(toast).toHaveBeenCalledWith('Imported prices: 12 added, 3 changed, 40 skipped');
  });
  it('0 usable prices; not a LiteLLM file; network error', async () => {
    await openImport({ 'POST /api/model-prices/import': { added: 0, changed: 0, unchanged: 0, skipped: 1481, applied: false, changes: [] } });
    await choose('x.json', 10); await click('[data-action=check]');
    expect($('[data-import-alert] strong')!.textContent).toBe('The file has 0 usable prices (1,481 skipped).');
    expect($('[data-preview]')).toBeNull();
    document.body.innerHTML = ''; vi.unstubAllGlobals();
    await openImport({ 'POST /api/model-prices/import': [400, { status: 400, code: 'IMPORT_INVALID' }] });
    await choose('x.json', 10); await click('[data-action=check]');
    expect($('[data-import-alert] strong')!.textContent).toBe('This is not a LiteLLM price file.');
    expect(($('[data-action=check]') as HTMLButtonElement).disabled).toBe(true);
  });
  it('pure parts', () => {
    expect(checkPrice('', true)).toEqual({ value: null, error: null });
    expect(checkPrice('', false).error).toBe('Not a finite number.');
    expect(checkPrice('1000001', false).error).toBe('Must be 1,000,000 or less.');
    expect(checkPrice(' 0 ', false)).toEqual({ value: 0, error: null });
    expect(changeCell({ inputPerMTok: 1, outputPerMTok: 5, cacheReadPerMTok: null, cacheWritePerMTok: null }, { inputPerMTok: 1, outputPerMTok: 4, cacheReadPerMTok: null, cacheWritePerMTok: null }, 'outputPerMTok')).toBe('$5.00 → $4.00');
    expect(mb(6_600_000)).toBe('6.6 MB');
    expect(importAlert(new TypeError('Failed to fetch'))!.title).toBe('The upload did not reach the Console.');
    expect(importAlert(new ApiProblem({ status: 413, code: 'BODY_TOO_LARGE', detail: null, requestId: null, retryAfter: null, body: {} }))!.title).toBe('The file is over 32 MB.');
    expect(importAlert(new ApiProblem({ status: 400, code: 'IMPORT_TOO_MANY', detail: null, requestId: null, retryAfter: null, body: {} }))!.body).toBe('The file lists more than 30,000 models (400 IMPORT_TOO_MANY). Remove models you do not use and try again.');
    expect(importAlert(new ApiProblem({ status: 503, code: 'IMPORT_BUSY', detail: null, requestId: null, retryAfter: 5, body: {} }))!.title).toBe('Another price import is running.');
    expect(importAlert(new ApiProblem({ status: 503, code: 'IMPORT_FAILED', detail: null, requestId: null, retryAfter: 5, body: {} }))!.title).toBe('The file could not be read in time.');
  });
});
