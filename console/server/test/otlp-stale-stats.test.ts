/** The re-point under stale statistics (phase-9 §14 bench finding, stage 9.2). Statistics taken before a project had
 *  rows (a new project in a large install: autoanalyze waits for 10 % of the whole table to change) made the planner
 *  estimate 1 row for it. The released-in-9.2 form of "usage and content follow their span" joined `spans` and became a
 *  nested loop that scanned the whole project once per moved row (bench, full seed: 5,066 ms for 640 rows at 38,656
 *  project spans; after ANALYZE 3.9 ms). The writer now drives the update from the (span, run) pairs it already has,
 *  so each row is one primary-key lookup. Here: statistics taken while the project is empty, then 10,000 spans with
 *  usage wait under the placeholder and one root batch moves them all — well under a second (the joined form took
 *  tens of seconds at this size). */

import { afterAll, beforeAll, expect, it } from 'vitest';
import type { Pool } from 'pg';
import { createPool, tx } from '../src/db/pool.ts';
import { decodeJson } from '../src/otlp/decode-json.ts';
import { mapBatch } from '../src/otlp/map.ts';
import { writeOtlp } from '../src/otlp/write.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

const N = 10_000;
const T = 'ab'.repeat(16);
const ROOT = 'ffffffffffffff01';
const ns = (msAgo: number): string => String(BigInt(Date.now() - msAgo) * 1_000_000n);

describeDb('re-point with statistics taken before the project had rows', () => {
  let db: TestDb;
  let pool: Pool;
  beforeAll(async () => {
    db = await createTestDb();
    pool = createPool(db.url, { max: 4 });
    await pool.query(`INSERT INTO projects (id, name) VALUES ('pa', 'A'), ('other', 'O')`);
    await pool.query(`INSERT INTO project_keys (id, project_id, secret_sha256, label, scope, created_by_label) VALUES ('aaaaaaaaaaaaaaa1', 'pa', '\\x01', 'k', 'ingest', 'Ana')`);
    // another project's rows make the statistics say "project pa does not exist" (the bench's year seed)
    await pool.query(`INSERT INTO spans (project_id, span_id, trace_id, run_id, kind, name, status, started_at, ended_at)
      SELECT 'other', lpad(to_hex(g), 16, '0'), lpad(to_hex(g / 16), 32, '0'), lpad(to_hex(g - g % 16 + 1), 16, '0'), 'span', 'op', 'ok', now(), now() FROM generate_series(1, 100000) g`);
    await pool.query(`INSERT INTO usage (project_id, span_id, trace_id, run_id, model, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, priced, ts)
      SELECT 'other', lpad(to_hex(g), 16, '0'), lpad(to_hex(g / 16), 32, '0'), lpad(to_hex(g - g % 16 + 1), 16, '0'), 'm', 1, 0, 0, 1, 0.1, true, now() FROM generate_series(1, 100000) g`);
    await pool.query('ANALYZE spans; ANALYZE usage; ANALYZE content');
    await pool.query(`INSERT INTO spans (project_id, span_id, trace_id, parent_span_id, run_id, kind, name, status, started_at, ended_at, attrs)
      SELECT 'pa', lpad(to_hex(g), 16, '0'), $1, $2, 'otlp:' || $1, 'model', 'chat', 'ok', now(), now(), '{"source":"otlp"}' FROM generate_series(1, $3) g`, [T, ROOT, N]);
    await pool.query(`INSERT INTO usage (project_id, span_id, trace_id, run_id, model, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, priced, ts, budgeted)
      SELECT 'pa', lpad(to_hex(g), 16, '0'), $1, 'otlp:' || $1, 'm', 1, 0, 0, 1, NULL, false, now(), false FROM generate_series(1, $2) g`, [T, N]);
  }, 60_000);
  afterAll(async () => { await pool.end(); await db.drop(); });

  it(`the late root moves ${N.toLocaleString('en')} waiting spans and their usage in well under a second`, async () => {
    const body = Buffer.from(JSON.stringify({ resourceSpans: [{ scopeSpans: [{ scope: { name: 'app' }, spans: [{ traceId: T, spanId: ROOT, name: 'POST /x', startTimeUnixNano: ns(2_000), endTimeUnixNano: ns(1_000) }] }] }] }));
    const map = mapBatch('pa', decodeJson(body), new Date());
    const t0 = performance.now();
    await tx(pool, (c) => writeOtlp(c, { id: 'aaaaaaaaaaaaaaa1', projectId: 'pa' }, { map, caps: { spansPerDay: 0, spansPerDayTotal: 0, spansPerDayFloor: 0 }, content: null, contentDropped: 0, now: new Date() }));
    const ms = performance.now() - t0;
    process.stdout.write(`re-point of ${N} spans + usage under stale statistics: ${ms.toFixed(0)} ms\n`);
    expect((await pool.query(`SELECT count(*)::int AS n FROM usage WHERE run_id = $1`, [ROOT])).rows[0].n).toBe(N);
    expect((await pool.query(`SELECT count(*)::int AS n FROM spans WHERE run_id = $1`, [ROOT])).rows[0].n).toBe(N + 1);
    expect(ms).toBeLessThan(1_000);
  }, 120_000);
});
