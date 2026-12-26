/** Serve-key attribution on ingest (steward serve plan D14, §12d; stage S4). An event's `caller.keyId` (set by
 *  `steward serve` for a serve-key caller) is written to `usage.serve_key_id` and `spans.serve_key_id` only when it is
 *  16 lower-case hex digits AND names a `serve` key of the event's own project (revoked ones included: a run started
 *  while the key was live keeps its attribution when its events arrive late). Anything else — another project's serve
 *  key, an ingest key, an unknown id, a malformed value — stores no attribution; the event is still accepted and its
 *  `attrs` keep `caller` as sent, as before. */

import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { makeApp, truncateAll, type TestApp } from './helpers/app.ts';
import { genEvents, noLimit, postEvents, seedKey, type Ev } from './helpers/ingest.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

describeDb('serve_key_id from a validated caller', () => {
  let db: TestDb;
  let t: TestApp;
  let ev: Ev[];
  let runs: string[];
  beforeAll(async () => {
    db = await createTestDb();
    t = await makeApp(db, {}, { ingestBucket: noLimit() });
    ev = await genEvents(10, 2, 'pa');
    runs = [...new Set(ev.filter((e) => e.type === 'run.start').map((e) => e.runId))];
  });
  afterEach(async () => { await truncateAll(t.pool); });
  afterAll(async () => { await t.close(); await db.drop(); });

  /** each run's events with the caller value given for that run (undefined = no `caller` field) */
  const withCallers = (callers: unknown[]): Ev[] => ev.map((e) => {
    const c = callers[runs.indexOf(e.runId)];
    return c === undefined ? e : { ...e, caller: c } as unknown as Ev;
  });
  const byRun = async (): Promise<Record<string, { spans: (string | null)[]; usage: (string | null)[] }>> => {
    const out: Record<string, { spans: (string | null)[]; usage: (string | null)[] }> = {};
    for (const r of runs) {
      const s = (await t.pool.query(`SELECT DISTINCT serve_key_id FROM spans WHERE project_id = 'pa' AND run_id = $1`, [r])).rows.map((x: { serve_key_id: string | null }) => x.serve_key_id);
      const u = (await t.pool.query(`SELECT DISTINCT serve_key_id FROM usage WHERE project_id = 'pa' AND run_id = $1`, [r])).rows.map((x: { serve_key_id: string | null }) => x.serve_key_id);
      out[r] = { spans: s, usage: u };
    }
    return out;
  };

  it('a serve key of the project (live or revoked) is written to every span and usage row of the run; anything else stores none', async () => {
    const ingest = await seedKey(t.pool, 'pa');
    const serve = await seedKey(t.pool, 'pa', { scope: 'serve' });
    const serve2 = await seedKey(t.pool, 'pa', { scope: 'serve' });
    const revoked = await seedKey(t.pool, 'pa', { scope: 'serve', revoked: true });
    const otherProject = await seedKey(t.pool, 'pb', { scope: 'serve' });
    const callers: unknown[] = [
      { keyId: serve.keyId },                       // 0: attributed
      { keyId: serve2.keyId },                      // 1: a second key in the same batch
      { keyId: revoked.keyId },                     // 2: revoked: still attributed
      { keyId: otherProject.keyId },                // 3: another project's serve key
      { keyId: ingest.keyId },                      // 4: the project's ingest key
      { keyId: '0123456789abcdef' },                // 5: no such key
      { keyId: serve.keyId.toUpperCase() },         // 6: not lower-case hex
      { keyId: serve.keyId.slice(0, 15) },          // 7: 15 digits
      serve.keyId,                                  // 8: not an object
      undefined,                                    // 9: no caller
    ];
    const r = await postEvents(t.app, ingest.key, withCallers(callers));
    expect(r.statusCode, r.body).toBe(200);
    expect((r.json() as { rejected: unknown[] }).rejected).toEqual([]);
    const got = await byRun();
    const want = [serve.keyId, serve2.keyId, revoked.keyId, null, null, null, null, null, null, null];
    expect(runs.map((run) => got[run]!.spans)).toEqual(want.map((k) => [k]));
    expect(runs.map((run) => got[run]!.usage)).toEqual(want.map((k) => [k]));
    // attrs keep caller as sent (D14: an invalid one is dropped to attrs only)
    const attrs = (await t.pool.query(`SELECT attrs->'caller' AS c FROM spans WHERE project_id = 'pa' AND run_id = $1 AND kind = 'run'`, [runs[3]])).rows[0].c;
    expect(attrs).toEqual({ keyId: otherProject.keyId });
  });

  it('a run whose start lands before its end still carries the key after the end (one upsert per span)', async () => {
    const ingest = await seedKey(t.pool, 'pa');
    const serve = await seedKey(t.pool, 'pa', { scope: 'serve' });
    const events = withCallers(runs.map(() => ({ keyId: serve.keyId })));
    const starts = events.filter((e) => e.type.endsWith('.start'));
    const ends = events.filter((e) => !e.type.endsWith('.start'));
    for (const b of [starts, ends]) expect((await postEvents(t.app, ingest.key, b)).statusCode).toBe(200);
    expect(Object.values(await byRun()).every((x) => x.spans.length === 1 && x.spans[0] === serve.keyId && x.usage[0] === serve.keyId)).toBe(true);
  });

  // review S4 L2: a validated attribution is never cleared or replaced by a later event of the same span
  const strip = (e: Ev): Ev => { const { caller: _c, ...rest } = e as Ev & { caller?: unknown }; return rest as Ev; };

  it('end events in a later batch without `caller` keep the key the start events set (spans and usage)', async () => {
    const ingest = await seedKey(t.pool, 'pa');
    const serve = await seedKey(t.pool, 'pa', { scope: 'serve' });
    const events = withCallers(runs.map(() => ({ keyId: serve.keyId })));
    const starts = events.filter((e) => e.type.endsWith('.start'));
    const ends = events.filter((e) => !e.type.endsWith('.start')).map(strip);
    expect(ends.some((e) => 'caller' in e)).toBe(false);
    for (const b of [starts, ends]) expect((await postEvents(t.app, ingest.key, b)).statusCode).toBe(200);
    const got = await byRun();
    expect(runs.map((r) => got[r])).toEqual(runs.map(() => ({ spans: [serve.keyId], usage: [serve.keyId] })));
    // the spans did end (the end batch was applied, only the key kept)
    expect((await t.pool.query(`SELECT count(*)::int AS n FROM spans WHERE project_id = 'pa' AND ended_at IS NULL`)).rows[0].n).toBe(0);
  });

  it('the first validated key wins: end events naming another valid key change neither the spans nor the usage', async () => {
    const ingest = await seedKey(t.pool, 'pa');
    const first = await seedKey(t.pool, 'pa', { scope: 'serve' });
    const second = await seedKey(t.pool, 'pa', { scope: 'serve' });
    const starts = withCallers(runs.map(() => ({ keyId: first.keyId }))).filter((e) => e.type.endsWith('.start'));
    const ends = withCallers(runs.map(() => ({ keyId: second.keyId }))).filter((e) => !e.type.endsWith('.start'));
    for (const b of [starts, ends]) expect((await postEvents(t.app, ingest.key, b)).statusCode).toBe(200);
    const got = await byRun();
    expect(runs.map((r) => got[r])).toEqual(runs.map(() => ({ spans: [first.keyId], usage: [first.keyId] })));
  });

  it('a start without `caller` and an end with a valid key: the end attributes the span (nothing to keep)', async () => {
    const ingest = await seedKey(t.pool, 'pa');
    const serve = await seedKey(t.pool, 'pa', { scope: 'serve' });
    const events = withCallers(runs.map(() => ({ keyId: serve.keyId })));
    const starts = events.filter((e) => e.type.endsWith('.start')).map(strip);
    const ends = events.filter((e) => !e.type.endsWith('.start'));
    for (const b of [starts, ends]) expect((await postEvents(t.app, ingest.key, b)).statusCode).toBe(200);
    const got = await byRun();
    expect(runs.map((r) => got[r])).toEqual(runs.map(() => ({ spans: [serve.keyId], usage: [serve.keyId] })));
  });
});
