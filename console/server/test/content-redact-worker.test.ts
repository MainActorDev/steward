/** The redaction worker and scheduler, without a database (phase-4 plan §12.2 done-when 3, K12, M4): the worker loads
 *  under Vitest (plain type stripping) and under a spawned plain `node` (no tsx); the Console runs the built-ins and the
 *  project rules; a catastrophic rule's batch is refused `REDACTION_FAILED` naming that rule and the next batch is
 *  served by a fresh worker; a crashed worker fails only its own batch while a batch queued at that moment is served;
 *  the event loop stays free while a worker is stuck; the queue cap must exceed the deadline + 250 ms (N2). The
 *  database half goes through `POST /v1/events`: the refused batch's spans are stored, `redaction_failed_at`/`_rule`
 *  are set, one log line names project and rule without any text, and the next batch is served. */

import { execFile } from 'node:child_process';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ConfigError, readRedact } from '../src/config.ts';
import { makeApp, type TestApp } from './helpers/app.ts';
import { noLimit, seedKey, ack } from './helpers/ingest.ts';
import { id16, item, post, runStart, setContent } from './helpers/content.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';
import { recut, redactString, compileRule, STORED_MAX_BYTES } from '../src/content/redact.ts';
import { RedactionScheduler, type SchedulerEvent } from '../src/content/scheduler.ts';

export const EVIL = { name: 'evil', pattern: '(x+)+y', flags: '' };
export const EVIL_TEXT = `${'x'.repeat(40)}!`;
const WORKER = fileURLToPath(new URL('../src/content/redact-worker.ts', import.meta.url));

const scheds: RedactionScheduler[] = [];
const make = (o: Partial<ConstructorParameters<typeof RedactionScheduler>[0]> = {}): RedactionScheduler => {
  const s = new RedactionScheduler({ workers: 2, deadlineMs: 200, budgetMs: 1_000, queueMs: 450, windowMs: 6_000, ...o });
  scheds.push(s);
  return s;
};
afterEach(async () => { await Promise.all(scheds.splice(0).map((s) => s.close())); });

describe('redaction worker', () => {
  it('loads under Vitest and runs the built-ins then the project rules', async () => {
    const s = make();
    const key = `sk-ant-${'a'.repeat(30)}`;
    const r = await s.submit('p', [{ name: 'order', pattern: 'ORD-\\d{6}', flags: '' }, { name: 'name', pattern: 'alice', flags: 'i' }], [`key ${key} order ORD-123456 by Alice`, 'plain']);
    expect(r).toMatchObject({ ok: true, strings: ['key [REDACTED:api_key] order [REDACTED:rule:order] by [REDACTED:rule:name]', 'plain'], redactions: [3, 0] });
  });

  it('a spawned plain node (no tsx) loads the worker file and answers a request (M4)', async () => {
    const script = `
      import { Worker } from 'node:worker_threads';
      const w = new Worker(${JSON.stringify(WORKER)}, { workerData: { progress: new SharedArrayBuffer(4) }, execArgv: [] });
      w.on('message', (m) => {
        if (m.type === 'ready') w.postMessage({ type: 'redact', id: 1, rules: [{ name: 'r', pattern: 'secret\\\\d+', flags: '' }], strings: ['a secret42 b'] });
        if (m.type === 'done') { process.stdout.write(JSON.stringify(m.strings)); w.terminate(); }
      });
      w.on('error', (e) => { process.stderr.write(String(e && e.message)); process.exit(2); });`;
    const env = { ...process.env };
    delete env['NODE_OPTIONS']; // nothing may bring tsx in
    const out = await new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve) => {
      execFile(process.execPath, ['--input-type=module', '-e', script], { env, timeout: 20_000 }, (err, stdout, stderr) => resolve({ code: err ? (err as { code?: number }).code ?? 1 : 0, stdout, stderr }));
    });
    expect(process.execArgv.join(' ')).not.toMatch(/tsx/);
    expect(out.stderr).not.toMatch(/ERR_|SyntaxError|TypeError/);
    expect(out.code).toBe(0);
    expect(JSON.parse(out.stdout)).toEqual(['a [REDACTED:rule:r] b']);
  });

  it('a catastrophic rule: that batch refused REDACTION_FAILED naming the rule; the next batch served by a fresh worker; the event loop stays free', async () => {
    const failures: [string, string | null][] = [];
    const logs: Record<string, unknown>[] = [];
    const s = make({ onFailure: (p, rule) => failures.push([p, rule]), log: (_m, x) => logs.push(x) });
    await s.submit('warm', [], ['x']); // boot the workers first (52–55 ms each)
    const h = monitorEventLoopDelay({ resolution: 5 });
    h.enable();
    const t0 = performance.now();
    const bad = await s.submit('a', [{ name: 'ok-rule', pattern: 'zzz', flags: '' }, EVIL], [EVIL_TEXT]);
    const took = performance.now() - t0;
    await new Promise((r) => setTimeout(r, 100)); // the wait after the work (a probe cleared at once never fires)
    h.disable();
    expect(bad).toEqual({ ok: false, code: 'REDACTION_FAILED', rule: 'evil' });
    expect(took).toBeGreaterThanOrEqual(195);
    expect(took).toBeLessThan(600);
    expect(h.max / 1e6).toBeLessThan(50);
    expect(failures).toEqual([['a', 'evil']]);
    expect(logs).toHaveLength(1);
    expect(JSON.stringify(logs)).not.toContain('xxxx');
    const next = await s.submit('a', [{ name: 'ok-rule', pattern: 'zzz', flags: '' }], ['fine zzz']);
    expect(next).toMatchObject({ ok: true, strings: ['fine [REDACTED:rule:ok-rule]'] });
  });

  it('a worker crash fails only its own batch at once (not at the deadline); a batch queued at that moment is served', async () => {
    const failures: [string, string | null][] = [];
    const s = make({ workers: 1, deadlineMs: 5_000, queueMs: 6_000, crashOn: 'CRASH-NOW', onFailure: (p, rule) => failures.push([p, rule]) });
    await s.submit('warm', [], ['x']);
    const t0 = performance.now();
    const a = s.submit('a', [], ['CRASH-NOW']);
    const b = s.submit('b', [{ name: 'r', pattern: 'b\\d', flags: '' }], ['b1']);
    expect(await a).toEqual({ ok: false, code: 'REDACTION_FAILED', rule: null });
    expect(performance.now() - t0).toBeLessThan(2_500);
    expect(await b).toMatchObject({ ok: true, strings: ['[REDACTED:rule:r]'] });
    expect(failures).toEqual([['a', null]]);
  });

  it('budget: worker time per window is capped (overshoot ≤ one deadline), then REDACTION_BUDGET without running', async () => {
    const ev: SchedulerEvent[] = [];
    const s = make({ budgetMs: 1_000, deadlineMs: 200, queueMs: 2_000, onEvent: (e) => ev.push(e) });
    const out: string[] = [];
    for (let i = 0; i < 8; i++) { const r = await s.submit('a', [EVIL], [EVIL_TEXT]); out.push(r.ok ? 'ok' : r.code); }
    expect(out.slice(0, 5)).toEqual(Array(5).fill('REDACTION_FAILED'));
    expect(out.slice(5)).toEqual(Array(3).fill('REDACTION_BUDGET'));
    expect(s.used('a')).toBeLessThanOrEqual(1_000 + 200 + 50);
    expect(ev.filter((e) => e.type === 'start')).toHaveLength(5);
  });

  it('the deadline counts from the start in a worker, not from submission: a batch queued behind a timeout is served', async () => {
    const s = make({ workers: 1, deadlineMs: 200, queueMs: 1_000 });
    await s.submit('warm', [], ['x']);
    const a = s.submit('a', [EVIL], [EVIL_TEXT]);
    await new Promise((r) => setTimeout(r, 20));
    const b = s.submit('b', [{ name: 'r', pattern: 'q\\d', flags: '' }], ['q1']);
    expect(await a).toMatchObject({ ok: false, code: 'REDACTION_FAILED' });
    expect(await b).toMatchObject({ ok: true, strings: ['[REDACTED:rule:r]'] });
  });

  it('at most one running batch per project; the queue cap refuses REDACTION_BUSY blamed on the waiting project itself', async () => {
    const ev: SchedulerEvent[] = [];
    const s = make({ workers: 2, deadlineMs: 200, queueMs: 450, onEvent: (e) => ev.push(e) });
    await Promise.all([s.submit('warm', [], ['x']), s.submit('warm2', [], ['x'])]);
    const out = await Promise.all([0, 1, 2].map(() => s.submit('a', [EVIL], [EVIL_TEXT])));
    let running = 0; let most = 0;
    for (const e of ev.filter((x) => x.projectId === 'a')) { if (e.type === 'start') most = Math.max(most, ++running); if (e.type === 'done' || e.type === 'failed') running--; }
    expect(most).toBe(1);
    // the first times out; the others wait behind it (and, as a suspect, behind the booting replacement) past the cap
    expect(out[0]).toMatchObject({ ok: false, code: 'REDACTION_FAILED' });
    const busy = out.filter((r) => !r.ok && r.code === 'REDACTION_BUSY');
    expect(busy.length).toBeGreaterThanOrEqual(1);
    for (const b of busy) expect(b).toMatchObject({ blame: ['a'] });
    expect(out.every((r) => !r.ok)).toBe(true);
  });

  it('suspects never hold the reserved worker: a clean project starts at once while two suspects wait (N2)', async () => {
    const ev: SchedulerEvent[] = [];
    const s = make({ workers: 2, deadlineMs: 600, queueMs: 2_000, budgetMs: 60_000, onEvent: (e) => ev.push(e) });
    await Promise.all([s.submit('warm', [], ['x']), s.submit('warm2', [], ['x'])]);
    await Promise.all([s.submit('a1', [EVIL], [EVIL_TEXT]), s.submit('a2', [EVIL], [EVIL_TEXT])]); // both suspects now
    await new Promise((r) => setTimeout(r, 300)); // the replaced workers boot
    const both = [s.submit('a1', [EVIL], [EVIL_TEXT]), s.submit('a2', [EVIL], [EVIL_TEXT])];
    await new Promise((r) => setTimeout(r, 20));
    const b = await s.submit('b', [], ['clean']);
    expect(b).toMatchObject({ ok: true });
    await Promise.all(both);
    const bStart = ev.find((e) => e.type === 'start' && e.projectId === 'b')!;
    expect(bStart.waited!).toBeLessThan(400); // without the reservation it waits a whole deadline (600 ms)
    expect(s.holders().length).toBe(0);
  });

  it('a free worker goes to the oldest batch of a CLEAN project before an older suspect batch', async () => {
    const ev: SchedulerEvent[] = [];
    const s = make({ workers: 2, deadlineMs: 2_000, queueMs: 6_000, budgetMs: 60_000, onEvent: (e) => ev.push(e) });
    const SLOWISH = { name: 'slowish', pattern: '(x+)+y', flags: '' };
    await Promise.all([s.submit('warm', [], ['x']), s.submit('warm2', [], ['x'])]);
    await s.submit('a', [EVIL], [EVIL_TEXT]); // a: suspect (a failure in the window)
    await new Promise((r) => setTimeout(r, 150));
    const busy = [s.submit('c', [SLOWISH], [`${'x'.repeat(24)}!`]), s.submit('d', [SLOWISH], [`${'x'.repeat(24)}!`])]; // both workers, for a while
    await new Promise((r) => setTimeout(r, 2));
    const older = s.submit('a', [EVIL], [EVIL_TEXT]);
    await new Promise((r) => setTimeout(r, 2));
    const newer = s.submit('b', [], ['clean']);
    await Promise.all([...busy, older, newer]);
    const startOf = (p: string) => ev.filter((e) => e.type === 'start' && e.projectId === p).at(-1)!.at;
    expect(startOf('b')).toBeLessThan(startOf('a'));
  }, 20_000);

  it('REDACTION_BUSY never names a clean project that holds a worker, only a failing one (deterministic hold times)', async () => {
    const SLEEP = new URL('./helpers/sleep-worker.ts', import.meta.url);
    const s = make({ workers: 2, deadlineMs: 1_000, queueMs: 1_250, budgetMs: 60_000, workerFile: SLEEP });
    await Promise.all([s.submit('warm', [], ['x']), s.submit('warm2', [], ['x'])]);
    expect(await s.submit('a', [], ['SLEEP:5000'])).toMatchObject({ ok: false, code: 'REDACTION_FAILED' }); // a: suspect
    await new Promise((r) => setTimeout(r, 300)); // its replacement boots
    // a holds one worker until its deadline; clean c, d and e (queued before w) hold the other for 0.9 s each, and the
    // first free worker after a's replacement boots goes to e (older than w): w waits past its 1.25 s cap while d runs
    const held = [s.submit('a', [], ['SLEEP:5000']), s.submit('c', [], ['SLEEP:900']), s.submit('d', [], ['SLEEP:900']), s.submit('e', [], ['SLEEP:900'])];
    await new Promise((r) => setTimeout(r, 5));
    const w = await s.submit('w', [], ['x']);
    await Promise.all(held);
    expect(w).toMatchObject({ ok: false, code: 'REDACTION_BUSY' });
    if (!w.ok && w.code === 'REDACTION_BUSY') for (const p of ['c', 'd', 'e', 'w']) expect(w.blame).not.toContain(p);
  }, 20_000);

  it('REDACTION_BUSY names the project whose failure left a worker still booting (it holds that worker), never the clean holder', async () => {
    const ev: SchedulerEvent[] = [];
    const s = make({ workers: 2, deadlineMs: 1_000, queueMs: 1_250, budgetMs: 60_000, workerFile: new URL('./helpers/sleep-worker.ts', import.meta.url), onEvent: (e) => ev.push(e) });
    try {
      await Promise.all([s.submit('warm', [], ['x']), s.submit('warm2', [], ['x'])]);
      process.env['SLEEP_WORKER_BOOT_MS'] = '3000'; // a's replacement boots slowly
      expect(await s.submit('a', [], ['SLEEP:5000'])).toMatchObject({ ok: false, code: 'REDACTION_FAILED' });
      delete process.env['SLEEP_WORKER_BOOT_MS'];
      // the other worker: clean c, then clean d (queued before w), 0.9 s each; w waits past its 1.25 s cap
      const c = Promise.all([s.submit('c', [], ['SLEEP:900']), s.submit('d', [], ['SLEEP:900'])]);
      await new Promise((r) => setTimeout(r, 5));
      const w = await s.submit('w', [], ['x']);
      expect(ev.filter((e) => e.type === 'failed').map((e) => e.projectId)).toEqual(['a']);
      expect(w).toMatchObject({ ok: false, code: 'REDACTION_BUSY', blame: ['a'] });
      await c;
    } finally { delete process.env['SLEEP_WORKER_BOOT_MS']; }
  }, 20_000);

  it('REDACTION_BUSY names only the suspect holders, never a clean project holding a worker', async () => {
    const s = make({ workers: 2, deadlineMs: 2_000, queueMs: 2_250, budgetMs: 60_000 });
    await Promise.all([s.submit('warm', [], ['x']), s.submit('warm2', [], ['x'])]);
    await s.submit('a', [EVIL], [EVIL_TEXT]); // a: suspect
    await new Promise((r) => setTimeout(r, 150));
    const held = [s.submit('a', [EVIL], [EVIL_TEXT]), s.submit('c', [{ name: 'slow', pattern: '(x+)+y', flags: '' }], [`${'x'.repeat(26)}!`])];
    await new Promise((r) => setTimeout(r, 20));
    const w = await s.submit('w', [], ['victim']);
    await Promise.all(held);
    if (!w.ok && w.code === 'REDACTION_BUSY') expect(w.blame).toEqual(['a']);
    else expect(w.ok).toBe(true); // c finished first on this machine: nothing to blame
  }, 20_000);

  it('the queue cap must be at least the deadline + 250 ms (config and constructor)', () => {
    expect(() => readRedact({ STEWARD_CONSOLE_REDACT_DEADLINE_MS: '1500', STEWARD_CONSOLE_REDACT_QUEUE_MS: '1000' })).toThrow(ConfigError);
    expect(readRedact({})).toEqual({ workers: 2, deadlineMs: 1_500, budgetMs: 15_000, queueMs: 2_000 });
    expect(() => readRedact({ STEWARD_CONSOLE_REDACT_WORKERS: '5' })).toThrow(/STEWARD_CONSOLE_REDACT_WORKERS/);
    expect(() => new RedactionScheduler({ workers: 2, deadlineMs: 1_500, budgetMs: 15_000, queueMs: 1_000 })).toThrow(/at least/);
  });
});

describe('redactString and recut', () => {
  it('a rule that matches empty on some input changes nothing there', () => {
    expect(redactString('ab', [compileRule({ name: 'e', pattern: '(?<=a)b?', flags: '' })]).text).toBe('a[REDACTED:rule:e]');
  });

  it('markers that grow a text past 65,536 bytes: cut text first, never inside a marker, then arguments longest first', () => {
    const marker = '[REDACTED:rule:long-name]';
    const text = `${'word '.repeat(13_000)}${marker}${' tail'.repeat(200)}`;
    const r = recut(text, ['{"a":1}']);
    expect(r.cut).toBe(true);
    expect(Buffer.byteLength(r.text) + 7).toBeLessThanOrEqual(STORED_MAX_BYTES);
    expect(r.text.endsWith('[REDACTED:rule:long')).toBe(false);
    const big = recut('', ['y'.repeat(40_000), 'z'.repeat(30_000)]);
    expect(big.args[0]!.length).toBeLessThan(40_000);
    expect(big.args[1]!.length).toBe(30_000);
    expect(recut('short', ['x'])).toEqual({ text: 'short', args: ['x'], cut: false });
  });
});

describeDb('redaction failures through the ingest route', () => {
  let db: TestDb;
  let t: TestApp;
  const lines: string[] = [];
  beforeAll(async () => {
    db = await createTestDb();
    t = await makeApp(db, { logins: false, logLevel: 'info', redact: { workers: 2, deadlineMs: 200, budgetMs: 1_000, queueMs: 450 } },
      { ingestBucket: noLimit(), logStream: { write: (l: string) => { lines.push(l); } }, redactionOptions: { windowMs: 6_000, crashOn: 'CRASH-NOW' } });
  });
  afterAll(async () => { await t.close(); await db.drop(); });

  it('a catastrophic rule: content refused REDACTION_FAILED, spans stored, redaction_failed_at/rule set, one log line without text; the next batch is served', async () => {
    const { key } = await seedKey(t.pool, 'evil');
    await setContent(t.pool, 'evil', true, [EVIL]);
    const e = { projectId: 'evil' };
    const secret = `${'x'.repeat(40)}!planted-text-77`;
    const r = await post(t.app, key, [runStart(e, id16(1))], [item(e, id16(2), id16(1), { text: secret })]);
    expect(r.statusCode, r.body).toBe(200);
    expect(ack(r.json())).toEqual({ accepted: 1, rejected: [], contentRejected: [{ index: 0, code: 'REDACTION_FAILED' }], content: 'on' });
    expect((await t.pool.query(`SELECT count(*)::int AS n FROM spans WHERE project_id = 'evil'`)).rows[0].n).toBe(1);
    expect((await t.pool.query(`SELECT count(*)::int AS n FROM content WHERE project_id = 'evil'`)).rows[0].n).toBe(0);
    const p = (await t.pool.query(`SELECT redaction_failed_at, redaction_failed_rule FROM projects WHERE id = 'evil'`)).rows[0];
    expect(p.redaction_failed_rule).toBe('evil');
    expect(p.redaction_failed_at).toBeInstanceOf(Date);
    const failed = lines.filter((l) => l.includes('redaction worker failed'));
    expect(failed).toHaveLength(1);
    expect(JSON.parse(failed[0]!)).toMatchObject({ projectId: 'evil', rule: 'evil', reason: 'timeout' });
    expect(lines.join('\n')).not.toContain('planted-text-77');
    expect(lines.join('\n')).not.toContain('xxxxxxxx');
    const next = await post(t.app, key, [], [item(e, id16(3), id16(1), { text: 'fine' })]);
    expect(next.json().contentRejected).toEqual([]);
  });

  it('a crashed worker: its batch refused REDACTION_FAILED with spans stored; a batch queued at that moment is served', async () => {
    const { key } = await seedKey(t.pool, 'crash');
    const { key: k2 } = await seedKey(t.pool, 'calm');
    await setContent(t.pool, 'crash', true);
    await setContent(t.pool, 'calm', true);
    const a = post(t.app, key, [runStart({ projectId: 'crash' }, id16(1))], [item({ projectId: 'crash' }, id16(2), id16(1), { text: 'CRASH-NOW' })]);
    const b = post(t.app, k2, [], [item({ projectId: 'calm' }, id16(2), id16(1), { text: 'kept' })]);
    const [ra, rb] = await Promise.all([a, b]);
    expect(ra.json().contentRejected).toEqual([{ index: 0, code: 'REDACTION_FAILED' }]);
    expect(rb.json().contentRejected).toEqual([]);
    expect((await t.pool.query(`SELECT count(*)::int AS n FROM spans WHERE project_id = 'crash'`)).rows[0].n).toBe(1);
    expect((await t.pool.query(`SELECT text FROM content WHERE project_id = 'calm'`)).rows).toEqual([{ text: 'kept' }]);
  });
});
