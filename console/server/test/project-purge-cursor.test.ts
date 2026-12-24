/** D19 block cursor (stage 9.2, bench finding): each batch deletes the project's rows in the next range of heap
 *  blocks of spans, usage, content (a TID Range Scan), saves the cursor in the same transaction, and a final pass by
 *  `project_id` removes rows left behind the cursor before the project row goes. */

import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { createProjectPurger, purgeProjectBatch } from '../src/jobs/project-purge.ts';
import { sweepOnce } from '../src/otlp/sweep.ts';
import { truncateAll, makeApp, type TestApp } from './helpers/app.ts';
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

  it('a row behind the cursor is deleted by the final pass before the project row goes', async () => {
    await queue('ps', 5_000);
    const total = 5_000 + 500;
    let deleted = 0;
    while ((await cursor('ps')).t < 3) deleted += (await purgeProjectBatch(t.pool, { blocks: 16 }))!.rows;
    expect(deleted).toBe(total);
    // stragglers behind the cursor: a write that slipped in, in a table the cursor has passed
    await t.pool.query(`INSERT INTO spans (project_id, span_id, trace_id, run_id, kind, name, status, started_at, ended_at) VALUES ('ps', 'ffffffffffffff01', 'ab', 'ffffffffffffff01', 'span', 'op', 'ok', now(), now())`);
    await t.pool.query(`INSERT INTO usage (project_id, span_id, trace_id, run_id, model, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, priced, ts) VALUES ('ps', 'ffffffffffffff01', 'ab', 'ffffffffffffff01', 'm', 1, 0, 0, 1, 0.1, true, now())`);
    const final: { rows: number; phase: string }[] = [];
    for (;;) {
      const b = (await purgeProjectBatch(t.pool, { blocks: 16 }))!;
      final.push({ rows: b.rows, phase: b.phase });
      if (b.done) break;
    }
    // the final pass deleted both rows itself (the project row's cascade would hide a missing pass)
    expect(final).toEqual([{ rows: 1, phase: 'final' }, { rows: 1, phase: 'final' }, { rows: 0, phase: 'final' }]);
    expect(await n(`SELECT count(*) AS n FROM projects WHERE id = 'ps'`)).toBe(0);
  }, 60_000);
});
