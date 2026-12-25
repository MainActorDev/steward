/** The redaction scheduler under misbehaving projects (phase-4 plan §12.2 done-when 3a, D6, K12, K23, OD1, review H2 +
 *  N2; deadline 200 ms, queue cap 450 ms, budget 1 s per 6 s, 2 workers, every time scaled down from the defaults):
 *  N bad projects (1, 2 — the r4 case — and 3) each get a crafted item matching their own catastrophic rule every
 *  100 ms for 10 s, while clean projects B and C ingest normal content batches every 100 ms. Clean projects: all content
 *  stored, max ≤ 450 ms (the queue cap) in the scheduler (queue wait + worker run), and after the bad projects' first
 *  timeouts p99 < 100 ms there (the ack's wall-clock max and p99 are logged). Bad projects: spans all
 *  stored, content refused only `REDACTION_FAILED` / `BUSY` / `BUDGET`, every `REDACTION_FAILED` names that project's
 *  own rule, worker time in any 6 s ≤ budget + one deadline, and after the first timeouts they never hold both workers.
 *  During the run a rule save with `(x+)+y` answers `RULE_TOO_SLOW` (the rule-check worker, not the pool) without
 *  moving B's p99. `/api/system` lists exactly the bad projects in `redaction` and names only them in the
 *  `REDACTION_LIMITED` banner; a bad project's key health shows `contentRefused24h`. */

import { afterAll, beforeAll, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { buildApp } from '../src/app.ts';
import { createPool } from '../src/db/pool.ts';
import type { SchedulerEvent } from '../src/content/scheduler.ts';
import { SystemResponse } from '../src/read/schemas.ts';
import { call, testConfig } from './helpers/app.ts';
import { noLimit, seedKey } from './helpers/ingest.ts';
import { id16, item, modelEnd, post, setContent } from './helpers/content.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

const DEADLINE = 200;
const BUDGET = 1_000;
const WINDOW = 6_000;
const RUN_MS = 10_000;
const EVIL_TEXT = `${'x'.repeat(40)}!`;

/** a clean batch's time in the scheduler, enqueue → done (queue wait + worker run), from the scheduler's own events:
 *  a project runs one batch at a time, so its `start` and `done`/`failed` events pair up in order. This is what the
 *  isolation claim is about; the ack's wall clock also holds the key lookup and the Postgres write, which a shared CI
 *  runner stalls for 150–400 ms at a time for every project at once (logged, not asserted; CI reached 416 ms max). */
const inScheduler = (events: SchedulerEvent[], p: string, t0: number): { enq: number; ms: number }[] => {
  const starts = events.filter((e) => e.type === 'start' && e.projectId === p && e.at > t0);
  const ends = events.filter((e) => (e.type === 'done' || e.type === 'failed') && e.projectId === p && e.at > t0);
  return starts.map((s, i) => ({ enq: s.at - (s.waited ?? 0) - t0, ms: (s.waited ?? 0) + (ends[i]?.ms ?? Number.POSITIVE_INFINITY) }));
};

const p99 = (xs: number[]): number => { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.ceil(s.length * 0.99) - 1)] ?? 0; };

describeDb('the redaction scheduler with bad projects', () => {
  let db: TestDb;
  beforeAll(async () => { db = await createTestDb(); });
  afterAll(async () => { await db.drop(); });

  for (const bad of [2, 1, 3]) {
    it(`${bad} bad project(s), 2 workers: clean projects keep all their content and a warm p99 < 100 ms`, async () => {
      const events: SchedulerEvent[] = [];
      const pool: Pool = createPool(db.url, { max: 20 });
      const app: FastifyInstance = buildApp({
        config: testConfig(db, { logins: false, redact: { workers: 2, deadlineMs: DEADLINE, budgetMs: BUDGET, queueMs: 450 } }), pool,
        ingestBucket: noLimit(), redactionOptions: { windowMs: WINDOW, onEvent: (e) => events.push(e) },
      });
      await app.ready();
      try {
        const tag = `b${bad}`;
        const badIds = Array.from({ length: bad }, (_, i) => `${tag}-a${i + 1}`);
        const goodIds = [`${tag}-b`, `${tag}-c`];
        const keys = new Map<string, { key: string; keyId: string }>();
        for (const p of [...badIds, ...goodIds]) {
          keys.set(p, await seedKey(pool, p));
          await setContent(pool, p, true, badIds.includes(p) ? [{ name: `evil-${p}`, pattern: '(x+)+y', flags: '' }] : [{ name: 'order', pattern: 'ORD-\\d{6}', flags: '' }]);
        }
        // warm the pool's workers (52–55 ms boots) before the clock starts
        await post(app, keys.get(goodIds[0]!)!.key, [], [item({ projectId: goodIds[0]! }, id16('warm'), id16('warm'))]);

        const acks = new Map<string, { at: number; ms: number; refused: string[]; status: number }[]>([...badIds, ...goodIds].map((p) => [p, []]));
        const pending: Promise<void>[] = [];
        const t0 = performance.now();
        let seq = 0;
        let saveAnswer: { status: number; code: string } | null = null;
        let saveAt = 0;
        const timer = setInterval(() => {
          for (const p of [...badIds, ...goodIds]) {
            const n = ++seq;
            const e = { projectId: p };
            const text = badIds.includes(p) ? EVIL_TEXT : `order ORD-${String(100000 + n)} and ordinary text ${'w '.repeat(200)}`;
            const sent = performance.now();
            pending.push(post(app, keys.get(p)!.key, [modelEnd(e, id16(n), id16(1))], [item(e, id16(n), id16(1), { text })]).then((r) => {
              acks.get(p)!.push({ at: sent - t0, ms: performance.now() - sent, refused: r.statusCode === 200 ? (r.json().contentRejected as { code: string }[]).map((x) => x.code) : ['HTTP'], status: r.statusCode });
            }));
          }
        }, 100);
        // the rule save in the middle of the run (on the rule-check worker)
        setTimeout(() => {
          saveAt = performance.now() - t0;
          pending.push(call(app, 'PUT', `/api/projects/${goodIds[0]}/redaction-rules`, { body: { rules: [{ name: 'slow', pattern: '(x+)+y', flags: '' }] } })
            .then((r) => { saveAnswer = { status: r.statusCode, code: r.json().code }; }));
        }, RUN_MS / 2);
        await new Promise((r) => setTimeout(r, RUN_MS));
        clearInterval(timer);
        await Promise.all(pending);

        // clean projects: everything stored, ack max ≤ queue cap, warm p99 < 100 ms
        const firstFail = Math.max(...badIds.map((p) => Math.min(...events.filter((e) => e.type === 'failed' && e.projectId === p).map((e) => e.at)))) - t0;
        const report: Record<string, unknown> = { bad, firstFail: Math.round(firstFail) };
        for (const p of goodIds) {
          const a = acks.get(p)!;
          const warm = a.filter((x) => x.at > firstFail + DEADLINE).map((x) => x.ms);
          const duringSave = a.filter((x) => x.at >= saveAt && x.at <= saveAt + 500).map((x) => x.ms);
          const waits = events.filter((e) => e.type === 'start' && e.projectId === p && e.at - t0 > firstFail + DEADLINE).map((e) => e.waited ?? 0);
          const slow = a.filter((x) => x.at > firstFail + DEADLINE).sort((x, y) => y.ms - x.ms).slice(0, 3).map((x) => `${Math.round(x.at)}:${Math.round(x.ms)}`);
          const sch = inScheduler(events, p, t0);
          const schWarm = sch.filter((x) => x.enq > firstFail + DEADLINE).map((x) => x.ms);
          const schSave = sch.filter((x) => x.enq >= saveAt && x.enq <= saveAt + 500).map((x) => x.ms);
          report[p] = { n: a.length, refused: a.filter((x) => x.refused.length).length, max: Math.round(Math.max(...a.map((x) => x.ms))), warmP50: Math.round([...warm].sort((x, y) => x - y)[warm.length >> 1] ?? 0), warmP99: Math.round(p99(warm)), saveP99: Math.round(p99(duringSave)), warmWaitMax: Math.round(Math.max(0, ...waits)), slow,
            sched: { n: sch.length, warmP99: Math.round(p99(schWarm)), saveP99: Math.round(p99(schSave)), max: Math.round(Math.max(0, ...sch.map((x) => x.ms))) } };
        }
        for (const p of badIds) {
          const a = acks.get(p)!;
          const codes: Record<string, number> = {};
          for (const c of a.flatMap((x) => x.refused)) codes[c] = (codes[c] ?? 0) + 1;
          report[p] = { n: a.length, codes, p99: Math.round(p99(a.map((x) => x.ms))) };
        }
        process.stdout.write(`scheduler ${JSON.stringify(report)}\n`);
        for (const p of goodIds) {
          const a = acks.get(p)!;
          // safety: every clean batch answered 200 with nothing refused, and (below) all its content stored
          expect(a.every((x) => x.status === 200 && x.refused.length === 0), `${p}: ${JSON.stringify(a.filter((x) => x.refused.length))}`).toBe(true);
          // every clean batch is counted (one start and one end each); none spends more than the queue cap (450 ms) in
          // the scheduler, and after the first timeouts a clean batch spends < 100 ms there (p99), also during the rule
          // save. The full-request max and p99 are logged above, not asserted (they hold the Postgres write).
          const sch = inScheduler(events, p, t0);
          expect(sch.length).toBe(a.length);
          expect(Math.max(...sch.map((x) => x.ms))).toBeLessThanOrEqual(450);
          const schWarm = sch.filter((x) => x.enq > firstFail + DEADLINE).map((x) => x.ms);
          const schSave = sch.filter((x) => x.enq >= saveAt && x.enq <= saveAt + 500).map((x) => x.ms);
          expect(schWarm.length).toBeGreaterThan(50);
          expect(schSave.length).toBeGreaterThan(2);
          expect(p99(schWarm)).toBeLessThan(100);
          expect(p99(schSave)).toBeLessThan(100);
          expect((await pool.query('SELECT count(*)::int AS n FROM content WHERE project_id = $1 AND span_id <> $2', [p, id16('warm')])).rows[0].n).toBe(a.length); // not the warm-up item
        }
        expect(saveAnswer).toEqual({ status: 400, code: 'RULE_TOO_SLOW' });

        // bad projects: spans stored, content refused only by the three codes, failures name their own rule
        for (const p of badIds) {
          const a = acks.get(p)!;
          expect(a.every((x) => x.status === 200)).toBe(true);
          expect(new Set(a.flatMap((x) => x.refused))).toEqual(expect.any(Set));
          for (const c of a.flatMap((x) => x.refused)) expect(['REDACTION_FAILED', 'REDACTION_BUSY', 'REDACTION_BUDGET']).toContain(c);
          expect(a.some((x) => x.refused.includes('REDACTION_FAILED'))).toBe(true);
          expect((await pool.query('SELECT count(*)::int AS n FROM spans WHERE project_id = $1', [p])).rows[0].n).toBe(a.length);
          expect((await pool.query('SELECT count(*)::int AS n FROM content WHERE project_id = $1', [p])).rows[0].n).toBe(0);
          for (const f of events.filter((e) => e.type === 'failed' && e.projectId === p)) expect(f.rule).toBe(`evil-${p}`);
          expect((await pool.query('SELECT redaction_failed_rule AS r FROM projects WHERE id = $1', [p])).rows[0].r).toBe(`evil-${p}`);
          // worker time in any window ≤ budget + one (measured) batch
          const runs = events.filter((e) => (e.type === 'done' || e.type === 'failed') && e.projectId === p);
          const longest = Math.max(...runs.map((e) => e.ms ?? 0));
          for (const end of runs) {
            const used = runs.filter((x) => x.at <= end.at && x.at > end.at - WINDOW).reduce((s, x) => s + (x.ms ?? 0), 0);
            expect(used).toBeLessThanOrEqual(BUDGET + longest);
          }
        }
        // after the first timeouts, bad projects never hold both workers
        const held = new Map<number, string>();
        let both = 0;
        for (const e of [...events].sort((x, y) => x.at - y.at)) {
          if (e.type === 'start') held.set(e.slot!, e.projectId);
          if (e.type === 'done' || e.type === 'failed') held.delete(e.slot!);
          if (e.at - t0 > firstFail && held.size === 2 && [...held.values()].every((p) => badIds.includes(p))) both += 1;
        }
        expect(both).toBe(0);

        // OD1: the System page names exactly the bad projects; key health counts their refusals
        const sys = SystemResponse.parse((await call(app, 'GET', '/api/system')).json());
        const listed = sys.redaction.map((r) => r.projectId).filter((p) => p.startsWith(`${tag}-`));
        expect(listed.sort()).toEqual([...badIds].sort());
        for (const r of sys.redaction.filter((x) => badIds.includes(x.projectId))) {
          expect(r.rule).toBe(`evil-${r.projectId}`);
          expect(r.refused24h.failed).toBeGreaterThan(0);
        }
        const banner = sys.banners.find((b) => b.code === 'REDACTION_LIMITED');
        expect((banner?.detail['projects'] as string[]).filter((p) => p.startsWith(`${tag}-`)).sort()).toEqual([...badIds].sort());
        for (const g of goodIds) expect(JSON.stringify(sys.redaction)).not.toContain(`"${g}"`);
        const k = sys.keys.find((x) => x.projectId === badIds[0]);
        expect(k!.contentRefused24h!['REDACTION_FAILED']).toBeGreaterThan(0);
      } finally {
        await app.close();
        await pool.end();
      }
    }, 60_000);
  }
});

describeDb('the System page\'s redaction view (K23, OD1), from rows', () => {
  let db: TestDb;
  beforeAll(async () => { db = await createTestDb(); });
  afterAll(async () => { await db.drop(); });

  it('lists failing and causing projects only; the banner names them until their rules are saved; victims never named', async () => {
    const pool = createPool(db.url, { max: 3 });
    const app = buildApp({ config: testConfig(db, { logins: false }), pool });
    await app.ready();
    try {
      const k: Record<string, string> = {};
      for (const p of ['bad', 'hog', 'victim', 'calm']) k[p] = (await seedKey(pool, p)).keyId;
      const rej = (p: string, code: string, n: number, ago = 60_000) => pool.query(
        `INSERT INTO ingest_rejections (key_id, item_sha256, project_id, code, first_seen_at, last_seen_at)
         SELECT $1, decode(md5($6 || g), 'hex'), $2, $3, now() - $4 * interval '1 millisecond', now() - $4 * interval '1 millisecond' FROM generate_series(1, $5::int) g`,
        [k[p], p, code, ago, n, `${p}${code}`]);
      await rej('bad', 'REDACTION_FAILED', 3);
      await rej('bad', 'REDACTION_BUDGET', 2);
      await rej('victim', 'REDACTION_BUSY', 4);
      await pool.query(`UPDATE projects SET redaction_failed_at = now(), redaction_failed_rule = 'slow-rule' WHERE id = 'bad'`);
      await pool.query(`INSERT INTO redaction_blame (project_id, minute, busy_caused) VALUES ('hog', date_trunc('minute', now()), 4)`);
      await pool.query(`INSERT INTO redaction_pool_busy (minute, busy) VALUES (date_trunc('minute', now()), 2), (date_trunc('minute', now()) - interval '2 days', 9)`);
      const sys = SystemResponse.parse((await call(app, 'GET', '/api/system')).json());
      expect(sys.redaction).toEqual([
        { projectId: 'bad', failedAt: expect.any(String), rule: 'slow-rule', refused24h: { failed: 3, busy: 0, budget: 2 }, busyCaused24h: 0 },
        { projectId: 'hog', failedAt: null, rule: null, refused24h: { failed: 0, busy: 0, budget: 0 }, busyCaused24h: 4 },
      ]);
      expect(sys.redactionPool).toEqual({ busy24h: 2 });
      expect(sys.banners.find((b) => b.code === 'REDACTION_LIMITED')).toEqual({ level: 'warning', code: 'REDACTION_LIMITED', detail: { projects: ['bad', 'hog'] } });
      expect(sys.keys.find((x) => x.projectId === 'victim')!.contentRefused24h).toEqual({ REDACTION_BUSY: 4 });
      expect(sys.keys.find((x) => x.projectId === 'calm')!.contentRefused24h).toEqual({});
      // saving the rules clears the failure and the banner (refusals before the save no longer count)
      await new Promise((r) => setTimeout(r, 10));
      expect((await call(app, 'PUT', '/api/projects/bad/redaction-rules', { body: { rules: [] } })).statusCode).toBe(200);
      const after = SystemResponse.parse((await call(app, 'GET', '/api/system')).json());
      expect(after.banners.find((b) => b.code === 'REDACTION_LIMITED')!.detail).toEqual({ projects: ['hog'] });
      expect(after.redaction.find((r) => r.projectId === 'bad')).toMatchObject({ failedAt: null, rule: null, refused24h: { failed: 3, budget: 2 } });
    } finally { await app.close(); await pool.end(); }
  });
});
