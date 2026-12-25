/** D19 block cursor (stage 9.2, bench finding): each batch deletes the project's rows in the next range of heap
 *  blocks of spans, usage, content (a TID Range Scan), saves the cursor in the same transaction, and a final pass by
 *  `project_id` removes rows left behind the cursor before the project row goes. */

import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { createProjectPurger, purgeProjectBatch } from '../src/jobs/project-purge.ts';
import { sweepOnce } from '../src/otlp/sweep.ts';
import { call, truncateAll, makeApp, type TestApp } from './helpers/app.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

describeDb('project purge: block cursor and final pass', () => {
  let db: TestDb;
  let t: TestApp;
  beforeAll(async () => { db = await createTestDb(); t = await makeApp(db, { logins: false }); }, 60_000);
  afterAll(async () => { await t.close(); await db.drop(); });
  beforeEach(async () => { await truncateAll(t.pool); });
  const n = async (sql: string, p: unknown[] = []): Promise<number> => Number((await t.pool.query(sql, p)).rows[0].n);
  const cursor = async (id: string) => (await t.pool.query(`SELECT cursor_table AS t, cursor_block::int AS b FROM project_purge WHERE project_id = $1`, [id])).rows[0] as { t: number; b: number };

  async function queue(id: string, spans: number): Promise<void> {
    await t.pool.query(`INSERT INTO projects (id, name, deleting_at) VALUES ($1, $1, now())`, [id]);
    await t.pool.query(`INSERT INTO spans (project_id, span_id, trace_id, run_id, kind, name, status, started_at, ended_at)
      SELECT $1, lpad(to_hex(g), 16, '0'), lpad(to_hex(g), 32, '0'), lpad(to_hex(g), 16, '0'), 'span', 'op', 'ok', now(), now() FROM generate_series(1, $2) g`, [id, spans]);
    await t.pool.query(`INSERT INTO usage (project_id, span_id, trace_id, run_id, model, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, priced, ts)
      SELECT $1, lpad(to_hex(g), 16, '0'), lpad(to_hex(g), 32, '0'), lpad(to_hex(g), 16, '0'), 'm', 1, 0, 0, 1, 0.1, true, now() FROM generate_series(1, $2 / 10) g`, [id, spans]);
    await t.pool.query(`INSERT INTO project_purge (project_id) VALUES ($1)`, [id]);
  }

  it('each big table gets a TID Range Scan for the batch statement', async () => {
    for (const table of ['spans', 'usage', 'content']) {
      const c = await t.pool.connect();
      try {
        await c.query(`PREPARE b92_batch (text, tid, tid) AS DELETE FROM ${table} WHERE ctid >= $2 AND ctid < $3 AND project_id = $1`);
        await c.query('SET plan_cache_mode = force_generic_plan');
        const plan = (await c.query(`EXPLAIN EXECUTE b92_batch('p', '(0,0)', '(1024,0)')`)).rows.map((r) => r['QUERY PLAN'] as string).join('\n');
        expect(plan, table).toMatch(/Tid Range Scan on/);
        await c.query('DEALLOCATE b92_batch; RESET plan_cache_mode');
      } finally { c.release(); }
    }
  });

  it('the cursor is saved with each batch: a restart resumes from it, and a failed batch moves neither rows nor cursor', async () => {
    await queue('pc', 30_000);
    await purgeProjectBatch(t.pool, { blocks: 32 });
    await purgeProjectBatch(t.pool, { blocks: 32 });
    expect(await cursor('pc')).toEqual({ t: 0, b: 64 });
    const behind = `SELECT count(*) AS n FROM spans WHERE project_id = 'pc' AND ctid < $1::tid`;
    expect(await n(behind, ['(64,0)'])).toBe(0);
    const left = await n(`SELECT count(*) AS n FROM spans WHERE project_id = 'pc'`);
    expect(left).toBeGreaterThan(0);
    // the next batch fails when it saves the cursor: its deletes roll back with it
    await t.pool.query(`CREATE FUNCTION b92_no_cursor() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'b92 refused'; END $$`);
    await t.pool.query(`CREATE TRIGGER b92_no_cursor BEFORE UPDATE OF cursor_block ON project_purge FOR EACH ROW WHEN (NEW.cursor_block = 96) EXECUTE FUNCTION b92_no_cursor()`);
    await expect(purgeProjectBatch(t.pool, { blocks: 32 })).rejects.toThrow(/b92 refused/);
    expect(await cursor('pc')).toEqual({ t: 0, b: 64 });
    expect(await n(`SELECT count(*) AS n FROM spans WHERE project_id = 'pc'`)).toBe(left);
    await t.pool.query(`DROP TRIGGER b92_no_cursor ON project_purge; DROP FUNCTION b92_no_cursor()`);
    // "restart": a new purger picks up at block 64
    await purgeProjectBatch(t.pool, { blocks: 32 });
    expect(await cursor('pc')).toEqual({ t: 0, b: 96 });
    expect(await n(behind, ['(96,0)'])).toBe(0);
    const rest = await createProjectPurger({ pool: t.pool, blocks: 32, pauseMs: 0 }).drain();
    expect(rest.projects).toBe(1);
    expect(await n(`SELECT count(*) AS n FROM spans WHERE project_id = 'pc'`)).toBe(0);
  }, 60_000);

  it('the root sweep leaves a project being purged alone', async () => {
    await t.pool.query(`INSERT INTO projects (id, name) VALUES ('live', 'live'), ('gone', 'gone')`);
    for (const p of ['live', 'gone']) {
      await t.pool.query(`INSERT INTO spans (project_id, span_id, trace_id, parent_span_id, run_id, kind, name, status, started_at, ended_at, attrs) VALUES
        ($1, '00000000000000a1', 'cd', NULL, '00000000000000a1', 'run', 'root', 'ok', now(), now(), '{"source":"otlp"}'),
        ($1, '00000000000000b1', 'cd', '00000000000000a1', 'otlp:cd', 'span', 'child', 'ok', now(), now(), '{"source":"otlp"}')`, [p]);
    }
    await t.pool.query(`UPDATE projects SET deleting_at = now() WHERE id = 'gone'`);
    await t.pool.query(`INSERT INTO project_purge (project_id) VALUES ('gone')`);
    expect((await sweepOnce(t.pool)).projects).toBe(1);
    expect((await t.pool.query(`SELECT project_id, run_id FROM spans WHERE span_id = '00000000000000b1' ORDER BY project_id`)).rows)
      .toEqual([{ project_id: 'gone', run_id: 'otlp:cd' }, { project_id: 'live', run_id: '00000000000000a1' }]);
  });

  const plant = async (id: string, spanId: string): Promise<void> => {
    await t.pool.query(`INSERT INTO spans (project_id, span_id, trace_id, run_id, kind, name, status, started_at, ended_at) VALUES ($1, $2, 'ab', $2, 'span', 'op', 'ok', now(), now())`, [id, spanId]);
  };
  /** batches until `stop` (checked before each batch) or the project is gone: the rows and the sweeps seen */
  const run = async (id: string, stop: (c: { t: number; b: number; s: number }) => boolean = () => false) => {
    let rows = 0;
    let sweeps = 1;
    for (;;) {
      const c = (await t.pool.query(`SELECT cursor_table AS t, cursor_block::int AS b, sweep AS s FROM project_purge WHERE project_id = $1`, [id])).rows[0] as { t: number; b: number; s: number } | undefined;
      if (!c || stop(c)) return { rows, sweeps, done: !c };
      const b = (await purgeProjectBatch(t.pool, { blocks: 16 }))!;
      rows += b.rows;
      sweeps = Math.max(sweeps, b.sweep);
      if (b.done || b.phase === 'not-clean') return { rows, sweeps, done: b.done, notClean: b.phase === 'not-clean' };
    }
  };

  it('a row planted behind the cursor in the first sweep is deleted by the next sweep; then one clean sweep frees the id', async () => {
    await queue('ps', 5_000);
    const first = await run('ps', (c) => c.s === 1 && c.t >= 1); // spans passed in sweep 1
    expect(first.rows).toBe(5_000);
    await plant('ps', 'ffffffffffffff01');
    const rest = await run('ps');
    expect(rest).toMatchObject({ rows: 500 + 1, sweeps: 3, done: true }); // sweep 2 deletes it, sweep 3 is clean
    expect(await n(`SELECT count(*) AS n FROM projects WHERE id = 'ps'`)).toBe(0);
  }, 60_000);

  it('a straggler landing behind the cursor during the first clean sweep forces one more sweep', async () => {
    await queue('pq', 3_000);
    const first = await run('pq', (c) => c.s === 2 && c.t >= 1); // sweep 2 has passed spans and found nothing
    expect(first.rows).toBe(3_000 + 300);
    await plant('pq', 'ffffffffffffff02');
    const rest = await run('pq');
    // sweep 2 deletes 0 rows but saw a write (dirty) → sweep 3 deletes the straggler → sweep 4 clean
    expect(rest).toMatchObject({ rows: 1, sweeps: 4, done: true });
    expect(await n(`SELECT count(*) AS n FROM spans WHERE project_id = 'pq'`)).toBe(0);
  }, 60_000);

  it('never clean after 5 sweeps: the error code is stored, the project stays hidden, the next job run retries', async () => {
    await queue('pn', 1_000);
    // every sweep's end sees a write
    await t.pool.query(`CREATE FUNCTION b92_always_dirty() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.sweep_dirty := true; RETURN NEW; END $$`);
    await t.pool.query(`CREATE TRIGGER b92_always_dirty BEFORE UPDATE ON project_purge FOR EACH ROW WHEN (NEW.cursor_table = 3) EXECUTE FUNCTION b92_always_dirty()`);
    const purger = createProjectPurger({ pool: t.pool, blocks: 16, pauseMs: 0 });
    const r = await purger.drain(); // returns at the sweep limit instead of looping
    expect(r.projects).toBe(0);
    expect((await t.pool.query(`SELECT last_error, sweep, cursor_table FROM project_purge WHERE project_id = 'pn'`)).rows).toEqual([{ last_error: 'EPURGE_NOT_CLEAN', sweep: 1, cursor_table: 0 }]);
    const sys = await call(t.app, 'GET', '/api/system');
    expect(sys.statusCode).toBe(200);
    expect(JSON.parse(sys.body).projectPurge.projects).toEqual([{ projectId: 'pn', name: 'pn', queuedAt: expect.any(String), rowsLeft: 0, retrying: true, state: 'deleting', lastError: { at: expect.any(String), code: 'EPURGE_NOT_CLEAN' } }]);
    expect(await n(`SELECT count(*) AS n FROM projects WHERE id = 'pn' AND deleting_at IS NOT NULL`)).toBe(1);
    await t.pool.query(`DROP TRIGGER b92_always_dirty ON project_purge`);
    expect((await purger.drain()).projects).toBe(1); // the next job run
    expect(await n(`SELECT count(*) AS n FROM projects WHERE id = 'pn'`)).toBe(0);
  }, 60_000);

  const purgeState = async () => JSON.parse((await call(t.app, 'GET', '/api/system')).body).projectPurge.projects.map((x: { projectId: string; state: string }) => [x.projectId, x.state]);

  it('a big purge waits for a vacuum after its clean sweep: System says so, the id stays reserved; a vacuum frees it', async () => {
    await queue('pw', 1_000);
    const purger = createProjectPurger({ pool: t.pool, blocks: 16, pauseMs: 0, noWaitRows: 0 });
    expect(await purger.drain()).toMatchObject({ projects: 0 });
    expect(await purgeState()).toEqual([['pw', 'waiting_for_database_cleanup']]);
    expect(await n(`SELECT count(*) AS n FROM spans WHERE project_id = 'pw'`)).toBe(0);
    expect(await n(`SELECT count(*) AS n FROM projects WHERE id = 'pw'`)).toBe(1);
    expect((await call(t.app, 'POST', '/api/projects', { body: { id: 'pw', name: 'again' } })).statusCode).toBe(409);
    expect(await purger.drain()).toMatchObject({ projects: 0 }); // still no vacuum since the clean sweep began
    await t.pool.query('VACUUM spans, usage, content');
    expect(await purger.drain()).toMatchObject({ projects: 1 });
    expect(await n(`SELECT count(*) AS n FROM projects WHERE id = 'pw'`)).toBe(0);
  }, 60_000);

  it('a vacuum that finished before the clean sweep started does not count', async () => {
    await queue('pt', 1_000);
    await run('pt', (c) => c.s === 1 && c.t >= 1); // sweep 1 is under way (it deletes rows, so it is not clean)
    await t.pool.query('VACUUM spans, usage, content'); // before sweep 2, the clean one, starts
    await new Promise((r) => setTimeout(r, 20));
    expect(await createProjectPurger({ pool: t.pool, blocks: 16, pauseMs: 0, noWaitRows: 0 }).drain()).toMatchObject({ projects: 0 });
    expect(await purgeState()).toEqual([['pt', 'waiting_for_database_cleanup']]);
    await t.pool.query('VACUUM spans, usage, content');
    expect(await createProjectPurger({ pool: t.pool, blocks: 16, pauseMs: 0, noWaitRows: 0 }).drain()).toMatchObject({ projects: 1 });
  }, 60_000);

  it('after the wait limit the purge runs VACUUM (ANALYZE) itself; a small purge never waits', async () => {
    await queue('pv', 1_000);
    const vac = async () => (await t.pool.query(`SELECT max(greatest(last_vacuum, last_autovacuum)) AS v FROM pg_stat_user_tables WHERE relname IN ('spans', 'usage', 'content')`)).rows[0].v as Date | null;
    const before = await vac();
    expect(await createProjectPurger({ pool: t.pool, blocks: 16, pauseMs: 0, noWaitRows: 0, vacuumWaitMs: 0 }).drain()).toMatchObject({ projects: 0 });
    expect((await vac())!.getTime()).toBeGreaterThan(before?.getTime() ?? 0);
    expect(await createProjectPurger({ pool: t.pool, blocks: 16, pauseMs: 0, noWaitRows: 0, vacuumWaitMs: 0 }).drain()).toMatchObject({ projects: 1 });
    await queue('ps2', 1_000);
    expect(await createProjectPurger({ pool: t.pool, blocks: 16, pauseMs: 0 }).drain()).toMatchObject({ projects: 1 }); // 1,100 rows ≤ NO_WAIT_ROWS
  }, 60_000);

  it('System: a purge whose own VACUUM was denied says the operator must run VACUUM', async () => {
    await queue('pd', 10);
    await t.pool.query(`UPDATE project_purge SET vacuum_wait_since = now(), last_error = 'EPURGE_VACUUM_DENIED', last_error_at = now() WHERE project_id = 'pd'`);
    const p = JSON.parse((await call(t.app, 'GET', '/api/system')).body).projectPurge.projects;
    expect(p).toEqual([{ projectId: 'pd', name: 'pd', queuedAt: expect.any(String), rowsLeft: 0, retrying: false, state: 'needs_manual_vacuum', lastError: { at: expect.any(String), code: 'EPURGE_VACUUM_DENIED' } }]);
  });

  it('a write to a project that is not being purged costs no queue update', async () => {
    await t.pool.query(`INSERT INTO projects (id, name) VALUES ('ok1', 'ok1')`);
    await plant('ok1', 'ffffffffffffff03');
    expect(await n(`SELECT count(*) AS n FROM project_purge`)).toBe(0);
  });
});
