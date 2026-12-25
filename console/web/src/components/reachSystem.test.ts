/** Stage 9.4, S6 and S7 (screen contract §21.7, §21.8; sketch reach.js:265-305): the System page's OpenTelemetry ingest
 *  section (KPIs, decode line, per-project table, root sweep line), project deletes (states, rows left, retrying, the
 *  vacuum callout, None.), the serve key rows of "Ingest health per key", and the audit summaries for prices and
 *  serve keys. */
import { describe, expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import type { SystemKey, SystemResponse } from '@/api/types';
import { actionWords, auditSummary } from '@/audit';
import KeyHealthTable from './KeyHealthTable.vue';
import SystemReach from './SystemReach.vue';

type O = NonNullable<SystemResponse['otlp']>;
type PP = NonNullable<SystemResponse['projectPurge']>;
const NOW = Date.now();
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const proj = (o: Partial<O['projects'][number]>): O['projects'][number] => ({ projectId: 'support-bot', name: 'Support bot', spans: 18_240, rejectedInvalid: 9, rejectedMismatch: 3, rejectedProjectCap: 0, rejectedInstallCap: 0,
  costFallbacks: 2, attrsTooDeep: 0, contentDropped: 0, sanitized: 4, waitingForRoot: 41, waitingCostUsd: 0.0123, ...o });
const otlp = (o: Partial<O> = {}): O => ({ enabled: true, caps: { spansPerDay: 200_000, spansPerDayTotal: 2_000_000, spansPerDayFloor: 20_000 }, installToday: 52_310,
  projects: [proj({}), proj({ projectId: 'billing', name: 'Billing assistant with a long name', spans: 200_000, rejectedInvalid: 0, rejectedMismatch: 0, rejectedProjectCap: 1_204, waitingForRoot: 7, waitingCostUsd: 0, costFallbacks: 0, sanitized: 1 }),
    proj({ projectId: 'docs', name: 'Docs', spans: 900, rejectedInvalid: 0, rejectedMismatch: 0, rejectedInstallCap: 312, waitingForRoot: 0, waitingCostUsd: 0, costFallbacks: 0, sanitized: 0 })],
  rootSweep: { lastRun: ago(240_000), lastError: null, waiting: null, lastPass: { repointed: 12, stillWaiting: 41 } },
  decode: { workers: 2, limitMb: 256, queued: 0, queueFull: 3, outOfMemory: 0 }, ...o });
const purge = (rows: Partial<PP['projects'][number]>[], waiting: PP['waiting'] = null): PP => ({ waiting,
  projects: rows.map((r) => ({ projectId: 'nightly-evals', name: 'Nightly evals', queuedAt: ago(18 * 60_000), rowsLeft: 2_140_000, retrying: false, state: 'deleting', lastError: null, ...r })) });

describe('S6 OpenTelemetry ingest', () => {
  it('five KPIs, the decode line (warning colour above 0), the table, the root sweep line', () => {
    const w = mount(SystemReach, { props: { otlp: otlp() } });
    expect(w.find('#rc-sys').text()).toBe('OpenTelemetry ingest');
    expect(w.findAll('.kpi').map((k) => [k.find('.kpi-label').text(), k.find('.kpi-value').text(), k.find('.kpi-sub').text()])).toEqual([
      ['OTLP spans today', '52,310', 'of 2,000,000 install-wide'], ['Per-project limit', '200,000', 'floor 20,000 each · UTC day'], ['Rejected today', '1,528', 'all reasons'],
      ['Waiting for a root', '48', 'spans, all projects'], ['Cost fallbacks', '2', 'Steward cost refused, table price used']]);
    expect(w.find('[data-decode]').text()).toBe('Decoding: 2 workers, 256 MB each · 0 waiting · 3 refused, queue full (503) · 0 ran out of memory (413) · 5 sanitized today');
    expect(w.findAll('[data-decode] .t-warning').map((x) => x.text())).toEqual(['3 refused, queue full (503)']);
    expect(w.findAll('[data-table=otlp-projects] th').map((t) => t.text())).toEqual(['Project', 'Spans today', 'Rejected', 'Daily limit', 'Waiting for a root', 'Cost waiting']);
    const rows = w.findAll('[data-table=otlp-projects] tbody tr').map((r) => r.findAll('td').map((d) => d.text()));
    expect(rows).toEqual([['Support bot', '18,240', '12', '—', '41', '$0.0123'], ['Billing assistant with a long name', '200,000', '1,204', 'own limit', '7', '—'], ['Docs', '900', '312', 'install limit: 312', '0', '—']]);
    expect(w.find('[data-otlp-project=billing] .trunc').attributes('title')).toBe('billing');
    expect(w.find('[data-sweep]').text().replace(/\s+/g, ' ')).toBe('Root sweep · last run 4 min ago · re-pointed 12 spans, 41 still waiting');
  });
  it('root sweep: last error; jobs off → the waiting pill; no otlp in the answer → no section', () => {
    const e = mount(SystemReach, { props: { otlp: otlp({ rootSweep: { lastRun: ago(240_000), lastError: { at: ago(120_000), code: '57014' }, waiting: null, lastPass: null } }) } });
    expect(e.find('[data-sweep]').text().replace(/\s+/g, ' ')).toBe('Root sweep · last run 4 min ago · last error 57014 2 min ago');
    const off = mount(SystemReach, { props: { otlp: otlp({ rootSweep: { lastRun: null, lastError: null, waiting: 'jobs_off', lastPass: null } }) } });
    expect(off.find('[data-sweep]').text().replace(/\s+/g, ' ')).toBe('Root sweep · waiting waiting: background jobs are off (STEWARD_CONSOLE_JOBS=off)');
    expect(mount(SystemReach, { props: {} }).find('[data-sys-otlp]').exists()).toBe(false);
  });
});

describe('S6 project deletes', () => {
  const m = (p: PP) => mount(SystemReach, { props: { purge: p } });
  it('deleting: name + id, the info pill, "about N rows left", queued, "—"; the note', () => {
    const w = m(purge([{}]));
    expect(w.find('#rc-pq').text()).toBe('Project deletes in progress');
    expect(w.findAll('[data-table=project-purge] th').map((t) => t.text())).toEqual(['Project', 'State', 'Left', 'Queued', 'Last error']);
    expect(w.findAll('[data-purge] td').map((t) => t.text().replace(/\s+/g, ' '))).toEqual(['Nightly evals nightly-evals', 'deleting', 'about 2,140,000 rows left', '18 min ago', '—']);
    expect(w.find('[data-sys-purge] > p.muted.small').text()).toBe('Large projects are deleted in the background, 20,000 rows per batch. The project is already gone from every list; its keys were revoked.');
  });
  it('retrying with its error; the two vacuum states with their titles and the callout; None.; jobs off', () => {
    const r = m(purge([{ retrying: true, lastError: { at: ago(120_000), code: 'DB_BUSY'.replace('DB_BUSY', '40P01') } }]));
    expect(r.find('[data-purge] [data-status]').text()).toBe('retrying');
    expect(r.findAll('[data-purge] td')[4]!.text().replace(/\s+/g, ' ')).toBe('40P01 2 min ago');
    const v = m(purge([{ state: 'needs_manual_vacuum', rowsLeft: 0, lastError: { at: ago(60_000), code: 'EPURGE_VACUUM_DENIED' } }, { projectId: 'old', name: 'Old', state: 'waiting_for_database_cleanup', rowsLeft: 0 }]));
    expect(v.find('[data-callout=vacuum]').text()).toBe('A project delete needs a manual VACUUM.Run VACUUM on spans, usage and content as their owner; the project id stays reserved until then.');
    const pills = v.findAll('[data-purge] td:nth-child(2) > span');
    expect(pills.map((p) => [p.text(), p.attributes('title')])).toEqual([
      ['needs a manual VACUUM', 'The Console’s role may not vacuum: an operator runs VACUUM on spans, usage and content as their owner.'],
      ['waiting for database cleanup', 'Every row is deleted; the id stays reserved until the database vacuum has run.']]);
    expect(v.findAll('[data-purge] td:nth-child(3)').map((t) => t.text())).toEqual(['—', '—']);
    expect(m(purge([])).find('[data-purge-none]').text()).toBe('None.');
    expect(m(purge([], 'jobs_off')).find('[data-purge-waiting]').text().replace(/\s+/g, ' ')).toBe('waiting waiting: background jobs are off (STEWARD_CONSOLE_JOBS=off)');
  });
});

describe('S6 serve key rows', () => {
  it('label + id + the serve tag, last check as Last used, "—" in every health cell; ingest rows unchanged', () => {
    const serve: SystemKey = { projectId: 'support-bot', keyId: 'a3f9e1c07b5d2864', label: 'serve (staging)', lastUsedAt: null, scope: 'serve', dropped: null, rejected: null, skewMs: null, skewSeenAt: null,
      skewFlagged: null, sdkVersion: null, contentRefused24h: null, lastBudgetCheckAt: null, lastCheckedAt: ago(120_000) };
    const ing = { projectId: 'support-bot', keyId: 'b1c2d3e4f5a60718', label: 'production', lastUsedAt: ago(60_000), scope: 'ingest', dropped: 0, rejected: 2, skewMs: null, skewSeenAt: null, skewFlagged: false, sdkVersion: '0.9.3', contentRefused24h: {}, lastBudgetCheckAt: null } as unknown as SystemKey;
    const w = mount(KeyHealthTable, { props: { keys: [ing, serve] } });
    const rows = w.findAll('tbody tr');
    expect(rows.map((r) => r.attributes('data-key'))).toEqual(['b1c2d3e4f5a60718', 'a3f9e1c07b5d2864']); // the server's order
    const s = rows[1]!.findAll('td').map((t) => t.text().replace(/\s+/g, ' '));
    expect(s).toEqual(['support-bot', 'serve (staging) a3f9e1serve', '2 min ago', '—', '—', '—', '—', '—', '—']);
    expect(rows[1]!.find('[data-serve-tag]').attributes('title')).toBe('scope serve: sends no data');
    expect(rows[0]!.findAll('td')[4]!.text()).toBe('2');
  });
});

describe('S7 audit summaries', () => {
  it('the action words and the drawn summaries (money through the formatter; only changed fields)', () => {
    expect(['model_price_set', 'model_price_deleted', 'model_prices_imported', 'project_delete_queued', 'project_purged'].map(actionWords)).toEqual(['Set a model price', 'Deleted a model price', 'Imported model prices', 'Queued a project delete', 'Finished a project delete']);
    const P = (i: number, o: number, cr: number | null = null) => ({ inputPerMTok: i, outputPerMTok: o, cacheReadPerMTok: cr, cacheWritePerMTok: null });
    expect(auditSummary({ action: 'model_price_set', detail: { model: 'gpt-4o', from: P(2.5, 10), to: P(3, 10) } })).toBe('Set the price of gpt-4o: in $2.50 → $3.00');
    expect(auditSummary({ action: 'model_price_set', detail: { model: 'gpt-4o', from: P(2.5, 10), to: P(3, 12) } })).toBe('Set the price of gpt-4o: in $2.50 → $3.00, out $10.00 → $12.00');
    expect(auditSummary({ action: 'model_price_set', detail: { model: 'gpt-x', from: null, to: P(0.15, 0.6) } })).toBe('Set the price of gpt-x: in $0.1500, out $0.6000');
    expect(auditSummary({ action: 'model_price_set', detail: { model: 'gpt-x', from: P(1, 1), to: P(1, 1, 0.1) } })).toBe('Set the price of gpt-x: cache read — → $0.1000');
    expect(auditSummary({ action: 'model_price_deleted', detail: { model: 'gpt-3.5-turbo', from: P(0.5, 1.5) } })).toBe('Deleted the price of gpt-3.5-turbo (was in $0.5000, out $1.50)');
    expect(auditSummary({ action: 'model_prices_imported', detail: { added: 12, changed: 3, skipped: 1_040 } })).toBe('Imported prices: 12 added, 3 changed, 1,040 skipped');
    expect(auditSummary({ action: 'key_created', detail: { label: 'serve (staging)', projectId: 'support-bot', scope: 'serve' } })).toBe('serve (staging) (support-bot) · scope serve');
    expect(auditSummary({ action: 'key_created', detail: { label: 'production', projectId: 'support-bot', scope: 'ingest' } })).toBe('production (support-bot)');
  });
});
