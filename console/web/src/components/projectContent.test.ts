/** G3 for the stage 4.3 project content composites (plan §13.2-5): ProjectContentSection (switch + confirm both ways,
 *  keep days client check and the server's 400, failure banner, member read-only), RedactionRulesEditor per validation
 *  code, move / remove / test; the System's REDACTION_LIMITED words, key health's refused figure, the audit words. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import type { Project, SystemResponse } from '@/api/types';
import { auditSummary, actionWords } from '@/audit';
import { healthCell } from '@/keyHealth';
import { bannerTexts } from '@/system';
import ProjectContentSection from './ProjectContentSection.vue';
import RedactionRulesEditor from './RedactionRulesEditor.vue';
import { mountApp, stubFetch } from './testMount';

const NOW = Date.now();
const iso = (ms: number): string => new Date(ms).toISOString();
const project = (o: Partial<Project> = {}): Project => ({
  id: 'p1', name: 'P', retentionSpansDays: 90, retentionUsageDays: null, createdAt: iso(NOW), updatedAt: iso(NOW), contentEnabled: true, retentionContentDays: 30,
  redactionRules: [{ name: 'customer_no', pattern: '\\bCN-\\d{4}-\\d{4}\\b', flags: '' }, { name: 'internal_host', pattern: '\\b[a-z0-9-]+\\.internal\\.example\\b', flags: 'i' }],
  redactionFailedAt: null, redactionFailedRule: null, ...o,
});
const SYSTEM = (limited: string[] = [], red: SystemResponse['redaction'] = []): Partial<SystemResponse> => ({ banners: limited.length ? [{ level: 'warning', code: 'REDACTION_LIMITED', detail: { projects: limited } }] : [], redaction: red });
const problem = (code: string): [number, unknown] => [400, { status: 400, code, detail: `refused: ${code}` }];
afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = ''; });
const dialog = (): Element | null => document.querySelector('[role="dialog"]');

describe('ProjectContentSection (content.js:276-347)', () => {
  const section = async (o: { p?: Project; admin?: boolean; system?: unknown; patch?: unknown } = {}) => {
    const calls = stubFetch({ 'GET /api/system': o.system ?? SYSTEM(), 'GET /api/projects/p1/content/delete-preview': { items: 18_204, bytes: 1, runs: 2_310, backupKeepDays: 14 }, 'PATCH /api/projects/p1': o.patch ?? { project: o.p ?? project() } });
    const { w } = await mountApp(ProjectContentSection, { props: { project: o.p ?? project(), isAdmin: o.admin ?? true } });
    return { w, calls };
  };
  it('the switch asks first, in both directions; nothing is saved until the confirm', async () => {
    for (const on of [true, false]) {
      const { w, calls } = await section({ p: project({ contentEnabled: on }) });
      expect(w.find('[role="switch"]').attributes('aria-checked')).toBe(String(on));
      await w.find('[data-action="content-switch"]').trigger('click');
      await flushPromises();
      expect(dialog()!.querySelector('h2')!.textContent).toBe(on ? 'Stop storing run content?' : 'Store run content for this project?');
      if (on) expect(dialog()!.textContent).toContain('The 18,204 items already stored stay until they are 30 days old');
      expect(calls.filter((c) => c.method === 'PATCH')).toHaveLength(0);
      dialog()!.querySelector<HTMLButtonElement>('[data-confirm]')!.click();
      await flushPromises();
      expect(calls.filter((c) => c.method === 'PATCH').map((c) => c.body)).toEqual([{ contentEnabled: !on }]);
      document.body.innerHTML = '';
    }
  });
  it('keep content: more than the run details days is refused here (no request); the server\'s 400 shows with its code', async () => {
    const { w, calls } = await section();
    await w.find('#rc-days').setValue('400');
    await w.find('[data-action="content-days-save"]').trigger('click');
    await flushPromises();
    expect(w.find('[data-days-error]').text()).toBe("Content can't be kept longer than run details (90 days).");
    expect(w.find('#rc-days').attributes('aria-invalid')).toBe('true');
    expect(calls.filter((c) => c.method === 'PATCH')).toHaveLength(0);
    const s = await section({ patch: problem('RETENTION_CONTENT_TOO_LONG') });
    await s.w.find('#rc-days').setValue('60');
    await s.w.find('[data-action="content-days-save"]').trigger('click');
    await flushPromises();
    expect(s.calls.filter((c) => c.method === 'PATCH').map((c) => c.body)).toEqual([{ retentionContentDays: 60 }]);
    expect(s.w.find('[data-days-error]').text()).toBe("Content can't be kept longer than run details (90 days). 400 RETENTION_CONTENT_TOO_LONG");
  });
  it('failure banner: only while the System lists this project; rule, counts, the way to the rules', async () => {
    expect((await section()).w.find('[data-redaction-failing]').exists()).toBe(false);
    const red = [{ projectId: 'p1', failedAt: iso(NOW - 38 * 60_000), rule: 'order_ref', refused24h: { failed: 9, busy: 3, budget: 2 }, busyCaused24h: 0 }];
    const { w } = await section({ system: SYSTEM(['p1'], red), p: project({ redactionFailedAt: iso(NOW - 38 * 60_000), redactionFailedRule: 'order_ref' }) });
    const b = w.find('[data-redaction-failing]');
    expect(b.attributes('role')).toBe('alert');
    expect(b.find('strong').text()).toBe('Rule order_ref timed out 38 min ago');
    expect(b.text()).toContain('Content of 14 batches was not stored in the last 24 h: 9 timed out, 3 waited too long for a worker, 2 were over this project\'s redaction time.');
    expect(b.find('[data-action="goto-rules"]').attributes('href')).toBe('#rc-rules');
  });
  it('member: switch and days disabled, no Save, no rule actions; the order is a number', async () => {
    const { w } = await section({ admin: false });
    expect(w.find('[role="switch"]').attributes('disabled')).toBeDefined();
    expect(w.find('#rc-days').attributes('disabled')).toBeDefined();
    expect(w.find('[data-action="content-days-save"]').exists()).toBe(false);
    expect(w.find('[data-action="rule-add"]').exists()).toBe(false);
    expect(w.findAll('[data-table="rules"] td.c-ord').map((t) => t.text())).toEqual(['1', '2']);
    expect(w.find('[data-rules-note]').text()).toBe('Never put a real secret in a rule.Rules are visible to members and kept in the audit log.');
  });
  it('the app snippet carries content: true and the project id', async () => {
    const t = (await section()).w.find('[data-content-snippet]').text();
    expect(t).toContain('content: true,');
    expect(t).toContain("projectId: 'p1',");
  });
});

describe('RedactionRulesEditor (content.js:290-347)', () => {
  const editor = async (o: { put?: unknown; test?: unknown; p?: Project } = {}) => {
    const calls = stubFetch({ 'PUT /api/projects/p1/redaction-rules': o.put ?? { project: project() }, 'POST /api/projects/p1/redaction-rules/test': o.test ?? { text: 'x', redactions: 0 } });
    const { w } = await mountApp(RedactionRulesEditor, { props: { project: o.p ?? project(), isAdmin: true } });
    return { w, calls };
  };
  for (const code of ['RULE_INVALID', 'RULE_MATCHES_EMPTY', 'RULE_TOO_SLOW']) {
    it(`a ${code} from the save shows under the pattern with its code; the form stays open`, async () => {
      const { w } = await editor({ put: problem(code) });
      await w.find('[data-action="rule-add"]').trigger('click');
      await w.find('#rf-name').setValue('order_ref');
      await w.find('#rf-pat').setValue('(\\w+\\s?)+#\\d+');
      await w.find('[data-rule-form]').trigger('submit');
      await flushPromises();
      expect(w.find('[data-rule-error]').text()).toContain(`400 ${code}`);
      expect(w.find('#rf-pat').attributes('aria-invalid')).toBe('true');
      expect(w.find('[data-rule-form]').exists()).toBe(true);
    });
  }
  it('TOO_MANY_RULES: the problem above the form', async () => {
    const { w } = await editor({ put: problem('TOO_MANY_RULES') });
    await w.find('[data-action="rule-add"]').trigger('click');
    await w.find('#rf-name').setValue('r51');
    await w.find('#rf-pat').setValue('x');
    await w.find('[data-rule-form]').trigger('submit');
    await flushPromises();
    expect(w.find('[data-rule-form]').text()).toContain('A project has at most 50 rules');
  });
  it('empty name or pattern: field messages, no request', async () => {
    const { w, calls } = await editor();
    await w.find('[data-action="rule-add"]').trigger('click');
    await w.find('[data-rule-form]').trigger('submit');
    expect(w.text()).toContain('Enter a name.');
    expect(w.text()).toContain('Enter a pattern.');
    expect(calls).toHaveLength(0);
  });
  it('save: the full list with the new rule last; move: the swapped list; first up and last down disabled', async () => {
    const { w, calls } = await editor();
    expect(w.find('[data-rule="customer_no"] [data-move="-1"]').attributes('disabled')).toBeDefined();
    expect(w.find('[data-rule="internal_host"] [data-move="1"]').attributes('disabled')).toBeDefined();
    await w.find('[data-rule="customer_no"] [data-move="1"]').trigger('click');
    await flushPromises();
    expect((calls[0]!.body as { rules: { name: string }[] }).rules.map((r) => r.name)).toEqual(['internal_host', 'customer_no']);
    await w.find('[data-action="rule-add"]').trigger('click');
    await w.find('#rf-name').setValue('order_ref');
    await w.find('#rf-pat').setValue('#\\d+');
    await w.find('#rf-flags').setValue('i');
    await w.find('[data-rule-form]').trigger('submit');
    await flushPromises();
    expect((calls[1]!.body as { rules: unknown[] }).rules).toEqual([...project().redactionRules, { name: 'order_ref', pattern: '#\\d+', flags: 'i' }]);
    expect(w.find('[data-rule-form]').exists()).toBe(false);
  });
  it('remove asks first, then saves the list without the rule', async () => {
    const { w, calls } = await editor();
    await w.find('[data-rule="customer_no"] [data-action="rule-remove"]').trigger('click');
    await flushPromises();
    expect(dialog()!.textContent).toContain('Rule customer_no stops redacting content that arrives from now on.');
    expect(calls).toHaveLength(0);
    dialog()!.querySelector<HTMLButtonElement>('[data-confirm]')!.click();
    await flushPromises();
    expect((calls[0]!.body as { rules: { name: string }[] }).rules.map((r) => r.name)).toEqual(['internal_host']);
  });
  it('Test: sends the form\'s rule and the sample; shows the result with marks; a refused pattern is "Not tested"', async () => {
    const { w, calls } = await editor({ test: { text: 'Customer [REDACTED:rule:customer_no] asked', redactions: 1 } });
    await w.find('[data-rule="customer_no"] [data-action="rule-edit"]').trigger('click');
    await w.find('#rf-sample').setValue('Customer CN-0048-2291 asked');
    await w.find('[data-action="rule-test"]').trigger('click');
    await flushPromises();
    expect(calls[0]!.body).toEqual({ rules: [project().redactionRules[0]], sample: 'Customer CN-0048-2291 asked' });
    expect(w.find('[data-rule-result] mark.redact').attributes('aria-label')).toBe('redacted rule customer_no');
    const slow = await editor({ test: problem('RULE_TOO_SLOW') });
    await slow.w.find('[data-action="rule-add"]').trigger('click');
    await slow.w.find('#rf-pat').setValue('(a|aa)+b');
    await slow.w.find('#rf-sample').setValue('aaaa');
    await slow.w.find('[data-action="rule-test"]').trigger('click');
    await flushPromises();
    expect(slow.w.find('[data-rule-result]').text()).toBe('Not tested: the pattern was refused.');
  });
  it('the failing rule carries a "Timed out" pill', async () => {
    const { w } = await editor({ p: project({ redactionFailedAt: iso(NOW), redactionFailedRule: 'internal_host' }) });
    expect(w.find('[data-rule="internal_host"] [data-status="error"]').text()).toBe('Timed out');
    expect(w.find('[data-rule="customer_no"] [data-status="error"]').exists()).toBe(false);
  });
});

describe('System, key health and audit words (content.js:350-362)', () => {
  it('REDACTION_LIMITED: one banner per project, rule and 24-hour counts, a link to its rules', () => {
    const red = [{ projectId: 'support-bot', failedAt: iso(NOW), rule: 'order_ref', refused24h: { failed: 9, busy: 3, budget: 2 }, busyCaused24h: 0 }];
    const [b] = bannerTexts([{ level: 'warning', code: 'REDACTION_LIMITED', detail: { projects: ['support-bot'] } }], NOW, red);
    expect(b).toEqual({
      level: 'warning', code: 'REDACTION_LIMITED', key: 'REDACTION_LIMITED:support-bot', title: 'Redaction is limited for project support-bot: rule order_ref timed out.',
      body: 'Content of 14 batches was not stored in the last 24 h (9 timed out, 3 waited too long, 2 over its redaction time). Spans and cost were stored. Other projects are not affected.',
      link: { text: "Open the project's rules", to: '/admin/projects/support-bot?section=content' },
    });
  });
  it('key health: refused content items are a warning', () => {
    const h = { dropped: 0, rejected: 0, skewMs: null, skewSeenAt: null, skewFlagged: false, sdkVersion: null, contentRefused24h: { REDACTION_FAILED: 40, CONTENT_OFF: 1 }, lastBudgetCheckAt: null };
    expect(healthCell({ revokedAt: null, health: h })).toEqual({ kind: 'warn', text: '41 content items refused' });
  });
  it('audit: the three new actions in words', () => {
    expect(actionWords('content_deleted')).toBe('Deleted run content');
    expect(actionWords('content_purged')).toBe('Deleted all run content');
    expect(actionWords('redaction_rules_changed')).toBe('Changed redaction rules');
    expect(auditSummary({ action: 'content_deleted', detail: { projectId: 'p', runIds: ['a', 'b'], items: 31, bytes: 1 } })).toBe('31 items, 2 runs (p)');
    expect(auditSummary({ action: 'content_purged', detail: { projectId: 'p', items: 18_204, runs: 2_310, bytes: 1 } })).toBe('18,204 items, 2,310 runs (p)');
    expect(auditSummary({ action: 'redaction_rules_changed', detail: { projectId: 'p', old: [{}], new: [{}, {}] } })).toBe('1 → 2 rules (p)');
  });
});
