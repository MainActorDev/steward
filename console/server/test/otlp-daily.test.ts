/** OTLP daily admission (phase-9 plan §5.1 D11 + r4 R1 floor; §3 items 9 and 14; stage 9.2). The pure rule:
 *  per-project cap, install-wide cap, the floor the install cap cannot take, 0 = off, refusals attributed to the
 *  project cap first. Against Postgres: counts land in today's UTC row; with 3 projects filling the install cap a
 *  4th project's first 2,000 spans are admitted and its 2,001st is refused by the install cap (Done-when 14, r4-b);
 *  `pruneDaily` keeps 400 days. */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Pool } from 'pg';
import { createPool } from '../src/db/pool.ts';
import { DEFAULT_OTLP } from '../src/config.ts';
import { addDaily, admit, admitBatch, usedToday } from '../src/otlp/daily.ts';
import { runRetention } from '../src/jobs/retention.ts';
import { systemOtlp } from '../src/otlp/stats.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

const CAPS = { spansPerDay: 20_000, spansPerDayTotal: 50_000, spansPerDayFloor: 2_000 };

describe('admit (pure)', () => {
  it('the defaults are the plan\'s numbers', () => {
    expect({ spansPerDay: DEFAULT_OTLP.spansPerDay, spansPerDayTotal: DEFAULT_OTLP.spansPerDayTotal, spansPerDayFloor: DEFAULT_OTLP.spansPerDayFloor }).toEqual(CAPS);
  });

  it.each([
    // batch, projectUsed, installUsed → accepted, byProject, byInstall
    [512, 0, 0, 512, 0, 0],
    [512, 19_800, 19_800, 200, 312, 0], // own cap
    [512, 20_000, 20_000, 0, 512, 0],
    [512, 0, 50_000, 512, 0, 0], // install full, still under the floor
    [512, 1_900, 50_000, 100, 0, 412], // the floor's last 100
    [512, 2_000, 50_000, 0, 0, 512], // floor used up: install cap refuses
    [512, 10_000, 49_900, 100, 0, 412], // install has 100 left, the floor is spent
    [1_500, 1_000, 49_000, 1_000, 0, 500], // installLeft 1,000 = floorLeft 1,000
    [512, 19_900, 50_000, 0, 412, 100], // floor beyond the own cap: the own cap still applies
  ])('batch %i, project used %i, install used %i → %i accepted, %i own cap, %i install cap', (batch, p, i, acc, own, inst) => {
    expect(admit(batch!, p!, i!, CAPS)).toEqual({ accepted: acc, rejectedProjectCap: own, rejectedInstallCap: inst });
  });

  it('a floor above the own cap never lets a project past its own cap', () => {
    // own cap 1,000 with 900 used, floor 2,000, install full: only the own cap's 100 are left
    expect(admit(512, 900, 50_000, { spansPerDay: 1_000, spansPerDayTotal: 50_000, spansPerDayFloor: 2_000 })).toEqual({ accepted: 100, rejectedProjectCap: 412, rejectedInstallCap: 0 });
  });

  it('a cap of 0 is off; no floor when the floor is 0', () => {
    expect(admit(512, 1e9, 1e9, { spansPerDay: 0, spansPerDayTotal: 0, spansPerDayFloor: 0 })).toEqual({ accepted: 512, rejectedProjectCap: 0, rejectedInstallCap: 0 });
    expect(admit(512, 0, 50_000, { ...CAPS, spansPerDayFloor: 0 })).toEqual({ accepted: 0, rejectedProjectCap: 0, rejectedInstallCap: 512 });
    expect(admit(512, 30_000, 30_000, { ...CAPS, spansPerDay: 0 })).toEqual({ accepted: 512, rejectedProjectCap: 0, rejectedInstallCap: 0 });
  });

  it('accepted + refused always equals the batch', () => {
    for (let k = 0; k < 2_000; k++) {
      const b = Math.floor(Math.random() * 3_000), p = Math.floor(Math.random() * 25_000), i = p + Math.floor(Math.random() * 60_000);
      const a = admit(b, p, i, CAPS);
      expect(a.accepted + a.rejectedProjectCap + a.rejectedInstallCap).toBe(b);
      expect(Math.min(a.accepted, a.rejectedProjectCap, a.rejectedInstallCap)).toBeGreaterThanOrEqual(0);
    }
  });
});

describeDb('otlp_daily against Postgres', () => {
  let db: TestDb;
  let pool: Pool;
  beforeAll(async () => {
    db = await createTestDb();
    pool = createPool(db.url, { max: 4 });
    await pool.query(`INSERT INTO projects (id, name) VALUES ('n1', 'N1'), ('n2', 'N2'), ('n3', 'N3'), ('quiet', 'Q')`);
  }, 60_000);
  afterAll(async () => { await pool.end(); await db.drop(); });

  /** one batch the way the writer does it: lock, admit, count */
  async function batch(project: string, n: number) {
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      await c.query(`SELECT pg_advisory_xact_lock(hashtextextended('otlp:' || $1, 0))`, [project]);
      const a = await admitBatch(c, project, n, CAPS);
      await addDaily(c, project, { spans: a.accepted, rejectedProjectCap: a.rejectedProjectCap, rejectedInstallCap: a.rejectedInstallCap });
      await c.query('COMMIT');
      return a;
    } finally { c.release(); }
  }

  it('Done-when 14: 3 projects fill the install cap; the 4th gets its first 2,000 spans, the 2,001st is refused by the install cap', async () => {
    for (const p of ['n1', 'n2', 'n3']) for (let k = 0; k < 17; k++) await batch(p, 1_000); // 51,000 offered, 50,000 admitted
    const c = await pool.connect();
    try { expect((await usedToday(c, 'n1')).install).toBe(50_000); } finally { c.release(); }
    expect(await batch('quiet', 1_999)).toEqual({ accepted: 1_999, rejectedProjectCap: 0, rejectedInstallCap: 0 });
    expect(await batch('quiet', 1)).toEqual({ accepted: 1, rejectedProjectCap: 0, rejectedInstallCap: 0 });
    expect(await batch('quiet', 1)).toEqual({ accepted: 0, rejectedProjectCap: 0, rejectedInstallCap: 1 });
    const rows = (await pool.query(`SELECT project_id, spans::int, rejected_install_cap::int AS inst FROM otlp_daily ORDER BY project_id`)).rows;
    expect(rows).toEqual([
      { project_id: 'n1', spans: 17_000, inst: 0 }, { project_id: 'n2', spans: 17_000, inst: 0 },
      { project_id: 'n3', spans: 16_000, inst: 1_000 }, { project_id: 'quiet', spans: 2_000, inst: 1 },
    ]);
    // System (S6) lists the install total's users, biggest first, with their install-cap refusals
    const sys = await systemOtlp(pool, { config: DEFAULT_OTLP, now: new Date(), jobs: true, sweeper: null });
    expect(sys.installToday).toBe(52_000);
    expect(sys.projects.map((p) => [p.projectId, p.spans, p.rejectedInstallCap])).toEqual([['n1', 17_000, 0], ['n2', 17_000, 0], ['n3', 16_000, 1_000], ['quiet', 2_000, 1]]);
  }, 60_000);

  it('refused spans never count as used (only admitted spans fill the caps)', async () => {
    await pool.query(`INSERT INTO projects (id, name) VALUES ('nx', 'NX')`);
    const c = await pool.connect();
    try {
      await addDaily(c, 'nx', { spans: 10, rejectedProjectCap: 5, rejectedInstallCap: 7, rejectedInvalid: 3, rejectedMismatch: 2 });
      expect((await usedToday(c, 'nx')).project).toBe(10);
    } finally { c.release(); }
  });

  it('every counter adds up in one row per project per UTC day', async () => {
    const c = await pool.connect();
    try {
      await addDaily(c, 'n1', { rejectedInvalid: 2, rejectedMismatch: 4, contentDropped: 3, costFallbacks: 4, attrsTooDeep: 5, stewardScope: 6, sanitized: 2 });
      await addDaily(c, 'n1', { rejectedInvalid: 1, rejectedMismatch: 1, stewardScope: 1, sanitized: 1 });
    } finally { c.release(); }
    const r = (await pool.query(`SELECT day = (now() AT TIME ZONE 'UTC')::date AS today, rejected_invalid::int AS inv, rejected_mismatch::int AS mis, content_dropped::int AS cd, cost_fallbacks::int AS cf, attrs_too_deep::int AS deep, steward_scope::int AS st, sanitized::int AS sz FROM otlp_daily WHERE project_id = 'n1'`)).rows;
    expect(r).toEqual([{ today: true, inv: 3, mis: 5, cd: 3, cf: 4, deep: 5, st: 7, sz: 3 }]);
  });

  it('retention keeps otlp_daily 400 days (UTC)', async () => {
    await pool.query(`INSERT INTO otlp_daily (project_id, day, spans) VALUES ('n2', (now() AT TIME ZONE 'UTC')::date - 400, 1), ('n2', (now() AT TIME ZONE 'UTC')::date - 401, 1)`);
    const r = await runRetention(pool, new Date());
    expect((r.details as { deleted: Record<string, number> }).deleted['otlp_daily']).toBe(1);
    expect(Number((await pool.query(`SELECT count(*) AS n FROM otlp_daily WHERE project_id = 'n2'`)).rows[0].n)).toBe(2);
  });
});
