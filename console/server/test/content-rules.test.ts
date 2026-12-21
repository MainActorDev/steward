/** Redaction rules (phase-4 plan §12.2 done-when 4, K13, D20): the K13 codes from the rule-check worker
 *  (`RULE_INVALID` with the engine's message, `RULE_MATCHES_EMPTY`, `RULE_TOO_SLOW`), `TOO_MANY_RULES` past 50, the
 *  audit row with the old and new lists, saving clears `redaction_failed_at`, members see the patterns, a member's PUT is
 *  403, and with logins off the local admin may save. */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { call, login, makeApp, seedUser, type TestApp } from './helpers/app.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';
import { RuleChecker, parseRules } from '../src/content/rules.ts';
import { RedactionScheduler } from '../src/content/scheduler.ts';
import { ProjectsResponse } from '../src/read/schemas.ts';

describe('parseRules (shape, before any worker)', () => {
  it('51 rules → TOO_MANY_RULES; a bad name, a duplicate, a bad flag → RULE_INVALID', () => {
    const rule = (i: number) => ({ name: `r${i}`, pattern: 'x', flags: '' });
    expect(() => parseRules({ rules: Array.from({ length: 51 }, (_, i) => rule(i)) })).toThrow(expect.objectContaining({ code: 'TOO_MANY_RULES', status: 400 }));
    expect(parseRules({ rules: Array.from({ length: 50 }, (_, i) => rule(i)) })).toHaveLength(50);
    expect(() => parseRules({ rules: [{ name: 'Bad Name', pattern: 'x' }] })).toThrow(expect.objectContaining({ code: 'RULE_INVALID' }));
    expect(() => parseRules({ rules: [rule(1), rule(1)] })).toThrow(expect.objectContaining({ code: 'RULE_INVALID' }));
    expect(() => parseRules({ rules: [{ name: 'a', pattern: 'x', flags: 'g' }] })).toThrow(expect.objectContaining({ code: 'RULE_INVALID' }));
    expect(() => parseRules({ rules: [{ name: 'a', pattern: 'x'.repeat(513) }] })).toThrow(expect.objectContaining({ code: 'RULE_INVALID' }));
    expect(parseRules({ rules: [{ name: 'a', pattern: 'x' }] })).toEqual([{ name: 'a', pattern: 'x', flags: '' }]);
  });
});

describe('the rule-check worker', () => {
  const rc = new RuleChecker();
  afterAll(async () => { await rc.close(); });
  it('compiles, refuses empty matches, times the self-test set; a stuck worker is replaced', async () => {
    expect(await rc.check([{ name: 'ok', pattern: 'ORD-\\d{6}', flags: 'i' }])).toBeNull();
    expect(await rc.check([{ name: 'bad', pattern: '(', flags: '' }])).toMatchObject({ code: 'RULE_INVALID', message: expect.stringMatching(/rule "bad": Invalid regular expression/) });
    expect(await rc.check([{ name: 'star', pattern: 'a*', flags: '' }])).toMatchObject({ code: 'RULE_MATCHES_EMPTY' });
    expect(await rc.check([{ name: 'look', pattern: '(?<=a)b?', flags: '' }])).toMatchObject({ code: 'RULE_MATCHES_EMPTY' });
    const t0 = performance.now();
    expect(await rc.check([{ name: 'ok', pattern: 'x', flags: '' }, { name: 'slow', pattern: '(x+)+y', flags: '' }])).toMatchObject({ code: 'RULE_TOO_SLOW', message: expect.stringContaining('"slow"') });
    expect(performance.now() - t0).toBeLessThan(2_000);
    expect(await rc.check([{ name: 'after', pattern: 'y+z', flags: '' }])).toBeNull(); // a fresh worker
  });
});

describeDb('PUT /api/projects/:id/redaction-rules', () => {
  let db: TestDb;
  let t: TestApp;
  let admin: string;
  let member: string;
  beforeAll(async () => {
    db = await createTestDb();
    t = await makeApp(db);
    await seedUser(t.pool, { email: 'admin@example.com', role: 'admin' });
    await seedUser(t.pool, { email: 'member@example.com', role: 'member' });
    admin = await login(t.app, 'admin@example.com');
    member = await login(t.app, 'member@example.com');
    await t.pool.query(`INSERT INTO projects (id, name) VALUES ('p', 'P')`);
  });
  afterAll(async () => { await t.close(); await db.drop(); });

  const put = (rules: unknown, cookie = admin) => call(t.app, 'PUT', '/api/projects/p/redaction-rules', { body: { rules }, cookie });

  it('the K13 codes as 400 problems; nothing saved', async () => {
    for (const [rules, code] of [
      [[{ name: 'bad', pattern: '[' }], 'RULE_INVALID'],
      [[{ name: 'empty', pattern: '\\s*' }], 'RULE_MATCHES_EMPTY'],
      [[{ name: 'slow', pattern: '(a|aa)+b' }], 'RULE_TOO_SLOW'],
      [Array.from({ length: 51 }, (_, i) => ({ name: `r${i}`, pattern: 'q' })), 'TOO_MANY_RULES'],
    ] as const) {
      const r = await put(rules);
      expect(r.statusCode, r.body).toBe(400);
      expect(r.json().code).toBe(code);
    }
    expect((await t.pool.query(`SELECT redaction_rules FROM projects WHERE id = 'p'`)).rows[0].redaction_rules).toEqual([]);
  });

  it('saving: the audit row holds the old and new lists; redaction_failed_at is cleared; members see the patterns', async () => {
    const first = [{ name: 'order', pattern: 'ORD-\\d{6}', flags: '' }];
    expect((await put(first)).statusCode).toBe(200);
    await t.pool.query(`UPDATE projects SET redaction_failed_at = now(), redaction_failed_rule = 'order' WHERE id = 'p'`);
    const second = [...first, { name: 'name', pattern: 'alice', flags: 'i' }];
    const r = await put(second);
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json().project).toMatchObject({ redactionRules: second, redactionFailedAt: null, redactionFailedRule: null });
    const audit = (await t.pool.query(`SELECT actor_label, target_type, target_id, detail FROM audit_log WHERE action = 'redaction_rules_changed' ORDER BY id`)).rows;
    expect(audit).toHaveLength(2);
    expect(audit[1]).toMatchObject({ target_type: 'project', target_id: 'p', detail: { projectId: 'p', old: first, new: second } });
    const list = await call(t.app, 'GET', '/api/projects', { cookie: member });
    const parsed = ProjectsResponse.parse(list.json());
    expect(parsed.projects.find((p) => p.id === 'p')!.redactionRules).toEqual(second);
    expect((await call(t.app, 'GET', '/api/projects/p', { cookie: member })).json().project.redactionRules).toEqual(second);
  });

  it('a member PUT → 403; an unknown project → 404', async () => {
    expect((await put([], member)).statusCode).toBe(403);
    expect((await call(t.app, 'PUT', '/api/projects/nope/redaction-rules', { body: { rules: [] }, cookie: admin })).statusCode).toBe(404);
  });

  it('a rule save never waits for the redaction pool: with its only worker held 4 s, the save answers at once', async () => {
    const pool = new RedactionScheduler({ workers: 1, deadlineMs: 5_000, queueMs: 5_250, budgetMs: 60_000, workerFile: new URL('./helpers/sleep-worker.ts', import.meta.url) });
    const off = await makeApp(db, { logins: false }, { redaction: pool });
    try {
      await pool.submit('warm', [], ['x']);
      const held = pool.submit('busy', [], ['SLEEP:4000']);
      const t0 = performance.now();
      const r = await call(off.app, 'PUT', '/api/projects/p/redaction-rules', { body: { rules: [{ name: 'fine', pattern: 'ORD-\\d{6}', flags: '' }] } });
      const ms = performance.now() - t0;
      expect(r.statusCode, r.body).toBe(200);
      expect(ms).toBeLessThan(2_000);
      await held;
    } finally { await off.close(); await pool.close(); }
  }, 20_000);

  it('4.3 POST …/redaction-rules/test: built-ins + the given rules over the sample; nothing stored or audited; K13 codes; member 403', async () => {
    const before = (await t.pool.query(`SELECT redaction_rules, updated_at FROM projects WHERE id = 'p'`)).rows[0];
    const audits = (await t.pool.query(`SELECT count(*)::int AS n FROM audit_log`)).rows[0].n;
    const test = (body: unknown, cookie = admin) => call(t.app, 'POST', '/api/projects/p/redaction-rules/test', { body, cookie });
    const ok = await test({ rules: [{ name: 'customer_no', pattern: '\\bCN-\\d{4}-\\d{4}\\b', flags: '' }], sample: 'Customer CN-0048-2291 asked, key sk-ant-api03-' + 'A'.repeat(40) });
    expect(ok.statusCode, ok.body).toBe(200);
    expect(ok.json()).toEqual({ text: 'Customer [REDACTED:rule:customer_no] asked, key [REDACTED:api_key]', redactions: 2 });
    expect((await test({ rules: [{ name: 'slow', pattern: '(a|aa)+b' }], sample: 'x' })).json().code).toBe('RULE_TOO_SLOW');
    expect((await test({ rules: [{ name: 'bad', pattern: '[' }], sample: 'x' })).json().code).toBe('RULE_INVALID');
    expect((await test({ rules: [{ name: 'empty', pattern: 'q*' }], sample: 'x' })).json().code).toBe('RULE_MATCHES_EMPTY');
    expect((await test({ rules: [], sample: 'x'.repeat(4097) })).statusCode).toBe(400);
    expect((await test({ rules: [], sample: '' })).statusCode).toBe(400);
    expect((await test({ rules: [{ name: 'a', pattern: 'x' }], sample: 'x' }, member)).statusCode).toBe(403);
    expect((await call(t.app, 'POST', '/api/projects/nope/redaction-rules/test', { body: { rules: [], sample: 'x' }, cookie: admin })).statusCode).toBe(404);
    expect((await t.pool.query(`SELECT redaction_rules, updated_at FROM projects WHERE id = 'p'`)).rows[0]).toEqual(before);
    expect((await t.pool.query(`SELECT count(*)::int AS n FROM audit_log`)).rows[0].n).toBe(audits);
  });

  it('logins off: the local admin may save', async () => {
    const off = await makeApp(db, { logins: false });
    try {
      const r = await call(off.app, 'PUT', '/api/projects/p/redaction-rules', { body: { rules: [] } });
      expect(r.statusCode, r.body).toBe(200);
      expect((await t.pool.query(`SELECT actor_label FROM audit_log WHERE action = 'redaction_rules_changed' ORDER BY id DESC LIMIT 1`)).rows[0].actor_label).toBe('local (logins off)');
    } finally { await off.close(); }
  });
});
