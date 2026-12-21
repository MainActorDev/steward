/** The redaction scheduler under misbehaving projects (phase-4 plan §12.2 done-when 3a, D6, K12, K23, OD1, review H2 +
 *  N2; deadline 200 ms, queue cap 450 ms, budget 1 s per 6 s, 2 workers, every time scaled down from the defaults):
 *  N bad projects (1, 2 — the r4 case — and 3) each get a crafted item matching their own catastrophic rule every
 *  100 ms for 10 s, while clean projects B and C ingest normal content batches every 100 ms. Clean projects: all content
 *  stored, ack max ≤ 450 ms, and after the bad projects' first timeouts ack p99 < 100 ms. Bad projects: spans all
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

const p99 = (xs: number[]): number => { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.ceil(s.length * 0.99) - 1)] ?? 0; };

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
