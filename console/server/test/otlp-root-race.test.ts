/** OTLP root resolution under concurrency (phase-9 plan D2, D17; p8; stage 9.2) and the root sweep.
 *  - p8: 200 random interleavings of a trace's root batch and its child batches, each in its own transaction with a
 *    random delay before COMMIT; with the `otlp:` lock every child ends under the root (0 orphans);
 *  - the sweep: a crash left rows waiting although their parent has a run (spans, usage and content), or a root that
 *    exists; one pass re-points them under the project's lock; a trace whose root never came keeps waiting. */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Pool } from 'pg';
import { createPool, tx } from '../src/db/pool.ts';
import { decodeJson } from '../src/otlp/decode-json.ts';
import { mapBatch } from '../src/otlp/map.ts';
import { writeOtlp } from '../src/otlp/write.ts';
import { sweepOnce, createRootSweeper } from '../src/otlp/sweep.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

const CAPS = { spansPerDay: 0, spansPerDayTotal: 0, spansPerDayFloor: 0 };
const KEY = { id: 'aaaaaaaaaaaaaaa1', projectId: 'pa' };
const ns = (msAgo: number): string => String(BigInt(Date.now() - msAgo) * 1_000_000n);
const hex = (n: number, w: number): string => n.toString(16).padStart(w, '0');
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

function body(trace: string, spans: { id: string; parent?: string }[]): Buffer {
  return Buffer.from(JSON.stringify({ resourceSpans: [{ scopeSpans: [{ scope: { name: 'app' }, spans: spans.map((s) => ({
    traceId: trace, spanId: s.id, ...(s.parent ? { parentSpanId: s.parent } : {}), name: 'op', startTimeUnixNano: ns(2_000), endTimeUnixNano: ns(1_000),
    attributes: [{ key: 'gen_ai.operation.name', value: { stringValue: 'chat' } }, { key: 'gen_ai.response.model', value: { stringValue: 'm' } }, { key: 'gen_ai.usage.input_tokens', value: { intValue: 1 } }],
  })) }] }] }));
}

/** one batch in its own transaction; `hold` ms between the write and COMMIT */
async function batch(pool: Pool, trace: string, spans: { id: string; parent?: string }[], hold: number): Promise<void> {
  const map = mapBatch(KEY.projectId, decodeJson(body(trace, spans)), new Date());
  await tx(pool, async (c) => { await writeOtlp(c, KEY, { map, caps: CAPS, content: null, contentDropped: 0, now: new Date() }); await sleep(hold); });
}

describeDb('OTLP roots under concurrency, and the sweep', () => {
  let db: TestDb;
  let pool: Pool;
  beforeAll(async () => {
    db = await createTestDb();
    pool = createPool(db.url, { max: 8 });
    await pool.query(`INSERT INTO projects (id, name) VALUES ('pa', 'A')`);
    await pool.query(`INSERT INTO project_keys (id, project_id, secret_sha256, label, scope, created_by_label) VALUES ($1, 'pa', '\\x01', 'k', 'ingest', 'Ana')`, [KEY.id]);
  }, 60_000);
  afterAll(async () => { await pool.end(); await db.drop(); });
  beforeEach(async () => { await pool.query('TRUNCATE spans, usage, content, otlp_daily'); });

  it('p8: 200 random interleavings of root and child batches leave 0 orphans', async () => {
    let seed = 0x9e3779b9;
    const rnd = (n: number): number => { seed = (seed * 1_103_515_245 + 12_345) >>> 0; return seed % n; };
    const traces: string[] = [];
    for (let i = 0; i < 200; i++) {
      const trace = hex(i + 1, 32);
      traces.push(trace);
      const root = hex(i * 16 + 1, 16);
      const kids = [1, 2, 3].map((k) => ({ id: hex(i * 16 + 1 + k, 16), parent: k === 3 ? hex(i * 16 + 3, 16) : root })); // a grandchild too
      const jobs = [
        () => batch(pool, trace, [{ id: root }], rnd(15)),
        () => batch(pool, trace, [kids[0]!], rnd(15)),
        () => batch(pool, trace, [kids[1]!, kids[2]!], rnd(15)),
      ];
      for (let j = jobs.length - 1; j > 0; j--) { const k = rnd(j + 1); [jobs[j], jobs[k]] = [jobs[k]!, jobs[j]!]; }
      await Promise.all(jobs.map(async (f) => { await sleep(rnd(5)); await f(); }));
    }
    const orphans = Number((await pool.query(`SELECT count(*) AS n FROM spans WHERE run_id LIKE 'otlp:%'`)).rows[0].n);
    const wrong = Number((await pool.query(`SELECT count(*) AS n FROM spans s WHERE s.kind <> 'run' AND s.run_id <> (SELECT r.span_id FROM spans r WHERE r.project_id = s.project_id AND r.trace_id = s.trace_id AND r.kind = 'run')`)).rows[0].n);
    const usageOrphans = Number((await pool.query(`SELECT count(*) AS n FROM usage WHERE run_id LIKE 'otlp:%'`)).rows[0].n);
    expect({ orphans, wrong, usageOrphans, spans: Number((await pool.query(`SELECT count(*) AS n FROM spans`)).rows[0].n) }).toEqual({ orphans: 0, wrong: 0, usageOrphans: 0, spans: 800 });
  }, 120_000);

  it('the sweep re-points rows a crash left waiting (spans down the chain, usage, content); a rootless trace keeps waiting', async () => {
    const T1 = 'a'.repeat(32), T2 = 'b'.repeat(32), T3 = 'c'.repeat(32);
    const R = '00000000000000a1';
    // T1: root stored, child + grandchild left waiting (as if the re-point had not committed)
    await pool.query(`INSERT INTO spans (project_id, span_id, trace_id, parent_span_id, run_id, kind, name, status, started_at, ended_at, attrs) VALUES
      ('pa', $1, $2, NULL, $1, 'run', 'r', 'ok', now(), now(), '{"source":"otlp"}'),
      ('pa', '00000000000000b1', $2, $1, 'otlp:' || $2, 'span', 'c', 'ok', now(), now(), '{"source":"otlp"}'),
      ('pa', '00000000000000b2', $2, '00000000000000b1', 'otlp:' || $2, 'span', 'g', 'ok', now(), now(), '{"source":"otlp"}'),
      ('pa', '00000000000000c1', $3, '00000000000000ff', 'otlp:' || $3, 'span', 'o', 'ok', now(), now(), '{"source":"otlp"}'),
      ('pa', '00000000000000d1', $4, '00000000000000fe', 'otlp:' || $4, 'span', 'w', 'ok', now(), now(), '{"source":"otlp"}'),
      ('pa', '00000000000000d2', $4, NULL, '00000000000000d2', 'run', 'r2', 'ok', now(), now(), '{"source":"otlp"}')`, [R, T1, T3, T2]);
    await pool.query(`INSERT INTO usage (project_id, span_id, trace_id, run_id, model, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, priced, ts)
      VALUES ('pa', '00000000000000b1', $1, 'otlp:' || $1, 'm', 1, 0, 0, 1, NULL, false, now())`, [T1]);
    await pool.query(`INSERT INTO content (project_id, span_id, kind, seq, trace_id, run_id, text, bytes, stored_bytes, truncated, redactions_sdk, redactions_console, ts)
      VALUES ('pa', '00000000000000b2', 'gen_ai.input.messages', 0, $1, 'otlp:' || $1, 'hi', 2, 2, false, 0, 0, now())`, [T1]);
    const s = createRootSweeper({ pool });
    const r = await s.runOnce();
    expect(r).toMatchObject({ projects: 1, usage: 1, content: 1 });
    const runs = Object.fromEntries((await pool.query(`SELECT span_id, run_id FROM spans ORDER BY span_id`)).rows.map((x) => [x.span_id, x.run_id]));
    expect(runs).toEqual({ [R]: R, '00000000000000b1': R, '00000000000000b2': R, '00000000000000c1': `otlp:${T3}`, '00000000000000d1': '00000000000000d2', '00000000000000d2': '00000000000000d2' });
    expect((await pool.query(`SELECT run_id FROM usage`)).rows).toEqual([{ run_id: R }]);
    expect((await pool.query(`SELECT run_id FROM content`)).rows).toEqual([{ run_id: R }]);
    expect([s.lastError(), typeof s.lastRun()]).toEqual([null, 'string']);
    // 9.4 (§21.11 gap 13): System's "re-pointed N spans, M still waiting" = the last pass's counts
    expect(r.spans).toBeGreaterThan(0);
    expect(s.lastPass()).toEqual({ repointed: r.spans, stillWaiting: 1 });
    expect(await sweepOnce(pool)).toEqual({ projects: 1, spans: 0, usage: 0, content: 0, waiting: 1 }); // only the rootless trace is left
  });

  it('"still waiting" leaves out a project being deleted (as System\'s per-project rows do)', async () => {
    await pool.query(`INSERT INTO projects (id, name) VALUES ('pz', 'Gone soon') ON CONFLICT DO NOTHING`);
    const T = 'e'.repeat(32);
    await pool.query(`INSERT INTO spans (project_id, span_id, trace_id, parent_span_id, run_id, kind, name, status, started_at, ended_at, attrs)
      VALUES ('pz', '00000000000000e1', $1, '00000000000000fd', 'otlp:' || $1, 'span', 'w', 'ok', now(), now(), '{"source":"otlp"}')`, [T]);
    const before = (await sweepOnce(pool)).waiting;
    await pool.query(`UPDATE projects SET deleting_at = now() WHERE id = 'pz'`);
    await pool.query(`INSERT INTO project_purge (project_id, queued_rows) VALUES ('pz', 1)`);
    expect((await sweepOnce(pool)).waiting).toBe(before - 1);
  });

  it('owner\'s ruling, crash leftover: in a trace the sweep visits, orphans under a bigger root move to the smallest (descendants, usage, content)', async () => {
    const T = 'e'.repeat(32);
    const SMALL = '00000000000000a0', BIG = '00000000000000f1';
    const row = (id: string, parent: string | null, run: string, kind = 'span') => pool.query(
      `INSERT INTO spans (project_id, span_id, trace_id, parent_span_id, run_id, kind, name, status, started_at, ended_at, attrs) VALUES ('pa', $1, $2, $3, $4, $5, 'x', 'ok', now(), now(), '{"source":"otlp"}')`,
      [id, T, parent, run, kind]);
    await row(SMALL, null, SMALL, 'run');
    await row(BIG, null, BIG, 'run');
    await row('00000000000000c1', '00000000000000ee', BIG); // orphan left under the bigger root
    await row('00000000000000c2', '00000000000000c1', BIG); // its child
    await row('00000000000000d1', BIG, BIG); // a real child of the bigger root: stays
    await row('00000000000000e1', '00000000000000ed', `otlp:${T}`); // a waiting row (why the sweep visits the trace)
    await pool.query(`INSERT INTO usage (project_id, span_id, trace_id, run_id, model, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, priced, ts)
      VALUES ('pa', '00000000000000c2', $1, $2, 'm', 1, 0, 0, 1, NULL, false, now())`, [T, BIG]);
    await pool.query(`INSERT INTO content (project_id, span_id, kind, seq, trace_id, run_id, text, bytes, stored_bytes, truncated, redactions_sdk, redactions_console, ts)
      VALUES ('pa', '00000000000000c1', 'gen_ai.input.messages', 0, $1, $2, 'hi', 2, 2, false, 0, 0, now())`, [T, BIG]);
    expect(await sweepOnce(pool)).toEqual({ projects: 1, spans: 3, usage: 1, content: 1, waiting: 0 });
    const runs = Object.fromEntries((await pool.query(`SELECT span_id, run_id FROM spans ORDER BY span_id`)).rows.map((x) => [x.span_id, x.run_id]));
    expect(runs).toEqual({ [SMALL]: SMALL, [BIG]: BIG, '00000000000000c1': SMALL, '00000000000000c2': SMALL, '00000000000000d1': BIG, '00000000000000e1': SMALL });
    expect((await pool.query(`SELECT run_id FROM usage`)).rows).toEqual([{ run_id: SMALL }]);
    expect((await pool.query(`SELECT run_id FROM content`)).rows).toEqual([{ run_id: SMALL }]);
  });
});

describe('sweeper loop', () => {
  it('records the error code only, and clears it on the next good pass', async () => {
    let fail = true;
    const pool = { query: async (sql: string) => { if (fail) throw Object.assign(new Error('secret text'), { code: 'ECONNREFUSED' }); return { rows: sql.includes('count(*)') ? [{ n: '0' }] : [] }; } } as unknown as Pool;
    const s = createRootSweeper({ pool });
    await expect(s.runOnce()).rejects.toThrow();
    expect(s.lastError()?.code).toBe('ECONNREFUSED');
    fail = false;
    expect(s.lastPass()).toBeNull(); // a failed pass leaves no counts
    await s.runOnce();
    expect(s.lastError()).toBeNull();
    expect(s.lastPass()).toEqual({ repointed: 0, stillWaiting: 0 });
  });

});
