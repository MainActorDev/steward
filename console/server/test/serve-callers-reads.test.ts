/** The serve-caller reads (steward serve plan §11 rows 1–4, §12d; screen contract §22.2–22.5; owner S4 decision 1).
 *
 *  - Every run row (runs list, "running now", the run's trace answer, a session's runs) carries `serveKey`:
 *    `{ id, label }` of the validated serve key that started it (`spans.serve_key_id`), or null.
 *  - `GET /api/projects/:id/runs?serveKey=<key id>` lists only that key's runs (in the cursor's filter hash).
 *  - `GET /api/projects/:id/usage?by=serve_key&range=…` ("By caller"): over the Usage page's own range (app time `ts`,
 *    whole UTC days), one row per serve key with spend or runs in it (revoked ones flagged) and one `serveKey: null`
 *    row for everything without a caller, so the rows' cost adds up to the page's total cost exactly.
 *  - The key answer carries the key's month spend (`spentUsd`, `allSpentUsd`: `keyBudget`'s numbers), so the keys
 *    page needs no second read (§22.7 gap 1). */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { KeysResponse, RunsResponse, UsageByCallerResponse } from '../src/read/schemas.ts';
import { call, login, makeApp, seedUser, truncateAll, type TestApp } from './helpers/app.ts';
import { noLimit, seedKey, type SeededKey } from './helpers/ingest.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

describeDb('serve-caller reads', () => {
  let db: TestDb;
  let t: TestApp;
  let cookie: string;
  let a: SeededKey;
  let b: SeededKey;
  let gone: SeededKey;
  beforeAll(async () => { db = await createTestDb(); t = await makeApp(db, {}, { ingestBucket: noLimit() }); }, 60_000);
  afterAll(async () => { await t.close(); await db.drop(); });

  const DAY = 86_400_000;
  const ago = (days: number, extraMs = 0): Date => new Date(Date.now() - days * DAY - extraMs);
  let seq = 0;
  /** a finished top-level run started `at` with one usage row of `usd` (null: unpriced), attributed to `keyId` */
  const run = async (project: string, keyId: string | null, at: Date, usd: number | null): Promise<string> => {
    const id = (++seq).toString(16).padStart(16, '0');
    await t.pool.query(`INSERT INTO spans (project_id, span_id, trace_id, run_id, kind, name, status, started_at, ended_at, serve_key_id)
      VALUES ($1, $2, $3, $2, 'run', 'support', 'ok', $4, $4::timestamptz + interval '1 second', $5)`, [project, id, id.padStart(32, '0'), at, keyId]);
    await t.pool.query(`INSERT INTO usage (project_id, span_id, trace_id, run_id, model, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, priced, ts, serve_key_id)
      VALUES ($1, $2, $3, $4, 'm', 10, 0, 0, 5, $5, $5::numeric IS NOT NULL, $6, $7)`, [project, `u${id.slice(1)}`, id.padStart(32, '0'), id, usd, at, keyId]);
    return id;
  };

  beforeEach(async () => {
    await truncateAll(t.pool);
    await seedUser(t.pool, { email: 'm@example.com' });
    cookie = await login(t.app, 'm@example.com');
    a = await seedKey(t.pool, 'pa', { scope: 'serve' });
    b = await seedKey(t.pool, 'pa', { scope: 'serve' });
    gone = await seedKey(t.pool, 'pa', { scope: 'serve', revoked: true });
    await seedKey(t.pool, 'pb', { scope: 'serve' });
    await t.pool.query(`UPDATE project_keys SET label = CASE id WHEN $1 THEN 'web' WHEN $2 THEN 'cli' WHEN $3 THEN 'old' ELSE label END`, [a.keyId, b.keyId, gone.keyId]);
  });

  const get = async (url: string) => {
    const r = await call(t.app, 'GET', url, { cookie });
    return r;
  };

  it('run rows carry serveKey { id, label } or null: runs list, the run\'s trace, a session\'s runs', async () => {
    const ra = await run('pa', a.keyId, ago(0, 60_000), 1);
    const rn = await run('pa', null, ago(0, 120_000), 1);
    await t.pool.query(`UPDATE spans SET session_id = 's1' WHERE span_id IN ($1, $2)`, [ra, rn]);
    const list = await get('/api/projects/pa/runs');
    expect(list.statusCode, list.body).toBe(200);
    RunsResponse.parse(list.json());
    expect(list.json().runs.map((r: { runId: string; serveKey: unknown }) => [r.runId, r.serveKey])).toEqual([[ra, { id: a.keyId, label: 'web' }], [rn, null]]);
    expect((await get(`/api/projects/pa/runs/${ra}/trace`)).json().run.serveKey).toEqual({ id: a.keyId, label: 'web' });
    expect((await get(`/api/projects/pa/runs/${rn}/trace`)).json().run.serveKey).toBeNull();
    const session = (await get('/api/projects/pa/sessions/s1')).json();
    expect(Object.fromEntries(session.runs.map((r: { runId: string; serveKey: unknown }) => [r.runId, r.serveKey]))).toEqual({ [ra]: { id: a.keyId, label: 'web' }, [rn]: null });
  });

  it('?serveKey= lists only that key\'s runs (revoked keys too); a cursor made without the filter is refused with it', async () => {
    const ra1 = await run('pa', a.keyId, ago(0, 10_000), 1);
    await run('pa', b.keyId, ago(0, 20_000), 1);
    const ra2 = await run('pa', a.keyId, ago(0, 30_000), 1);
    await run('pa', null, ago(0, 40_000), 1);
    const rg = await run('pa', gone.keyId, ago(0, 50_000), 1);
    const only = await get(`/api/projects/pa/runs?serveKey=${a.keyId}`);
    expect(only.json().runs.map((r: { runId: string }) => r.runId)).toEqual([ra1, ra2]);
    expect((await get(`/api/projects/pa/runs?serveKey=${gone.keyId}`)).json().runs.map((r: { runId: string }) => r.runId)).toEqual([rg]);
    // paging inside the filter
    const p1 = (await get(`/api/projects/pa/runs?serveKey=${a.keyId}&limit=1`)).json();
    expect(p1.runs.map((r: { runId: string }) => r.runId)).toEqual([ra1]);
    expect((await get(`/api/projects/pa/runs?serveKey=${a.keyId}&limit=1&cursor=${encodeURIComponent(p1.next)}`)).json().runs.map((r: { runId: string }) => r.runId)).toEqual([ra2]);
    const all = (await get('/api/projects/pa/runs?limit=1')).json();
    const mixed = await get(`/api/projects/pa/runs?serveKey=${a.keyId}&limit=1&cursor=${encodeURIComponent(all.next)}`);
    expect([mixed.statusCode, mixed.json().code]).toEqual([400, 'INVALID_CURSOR']);
  });

  it('S5 (contract §22.2: the caller filter narrows running and finished rows alike): ?serveKey= narrows the running group and its total; other filters still do not', async () => {
    const open = async (keyId: string | null, msAgo: number): Promise<string> => {
      const id = (++seq).toString(16).padStart(16, '0');
      await t.pool.query(`INSERT INTO spans (project_id, span_id, trace_id, run_id, kind, name, status, started_at, received_at, serve_key_id)
        VALUES ('pa', $1, $2, $1, 'run', 'support', 'open', $3, $3, $4)`, [id, id.padStart(32, '0'), new Date(Date.now() - msAgo), keyId]);
      return id;
    };
    const oa = await open(a.keyId, 1_000);
    const ob = await open(b.keyId, 2_000);
    const on = await open(null, 3_000);
    await run('pa', a.keyId, ago(0, 60_000), 1);
    const ids = (rows: { runId: string }[] | null) => (rows ?? []).map((r) => r.runId);
    const all = (await get('/api/projects/pa/runs')).json();
    expect([ids(all.running), all.runningTotal]).toEqual([[oa, ob, on], 3]);
    const onlyA = (await get(`/api/projects/pa/runs?serveKey=${a.keyId}`)).json();
    expect([ids(onlyA.running), onlyA.runningTotal]).toEqual([[oa], 1]);
    const onlyGone = (await get(`/api/projects/pa/runs?serveKey=${gone.keyId}`)).json();
    expect([ids(onlyGone.running), onlyGone.runningTotal]).toEqual([[], 0]);
    // the released rule stands for the other filters: the running group is not narrowed by them (sketch variant-a.js:62)
    const byStatus = (await get('/api/projects/pa/runs?status=error')).json();
    expect(ids(byStatus.running)).toEqual([oa, ob, on]);
  });

  it('?serveKey= must be a key id (16 lower-case hex digits): else 400 INVALID_REQUEST naming the field', async () => {
    for (const v of ['web', a.keyId.toUpperCase(), `${a.keyId}0`, '']) {
      const r = await get(`/api/projects/pa/runs?serveKey=${encodeURIComponent(v)}`);
      expect([r.statusCode, r.json().code], v).toEqual([400, 'INVALID_REQUEST']);
      expect(r.json().detail).toMatch(/^serveKey: /);
    }
  });

  describe('usage ?by=serve_key ("By caller")', () => {
    it('one row per key with spend or runs in the range (revoked flagged), then the no-caller row; the rows add up to the page totals', async () => {
      await run('pa', a.keyId, ago(1), 1.25);
      await run('pa', a.keyId, ago(2), 0.5);
      await run('pa', a.keyId, ago(3), null); // unpriced
      await run('pa', b.keyId, ago(0, 1000), 2);
      await run('pa', gone.keyId, ago(4), 0.25);
      await run('pa', null, ago(1), 3);
      await run('pa', null, ago(5), 0.125);
      await run('pa', a.keyId, ago(9), 100); // outside 7d
      await run('pb', null, ago(1), 50); // another project
      const r = await get('/api/projects/pa/usage?by=serve_key&range=7d');
      expect(r.statusCode, r.body).toBe(200);
      const body = UsageByCallerResponse.parse(r.json());
      const page = (await get('/api/projects/pa/usage?range=7d')).json();
      expect([body.range, body.from, body.to]).toEqual([page.range, page.from, page.to]);
      expect(body.byServeKey.map((x) => [x.serveKey, x.runs, x.calls, x.costUsd, x.unpricedCalls])).toEqual([
        [{ id: b.keyId, label: 'cli', revoked: false }, 1, 1, 2, 0],
        [{ id: a.keyId, label: 'web', revoked: false }, 3, 3, 1.75, 1],
        [{ id: gone.keyId, label: 'old', revoked: true }, 1, 1, 0.25, 0],
        [null, 2, 2, 3.125, 0],
      ]);
      const sum = body.byServeKey.reduce((s, x) => s + (x.costUsd ?? 0), 0);
      expect(sum).toBeCloseTo(page.totals.costUsd, 9);
      expect(body.byServeKey.reduce((s, x) => s + x.calls, 0)).toBe(page.totals.calls);
      expect(body.byServeKey.reduce((s, x) => s + x.tokens, 0)).toBe(page.totals.tokens);
    });

    it('the range follows the page: 30d takes the older row; a project without serve callers answers only the no-caller row; none at all → []', async () => {
      await run('pa', a.keyId, ago(9), 100);
      await run('pa', null, ago(1), 1);
      const r30 = (await get('/api/projects/pa/usage?by=serve_key&range=30d')).json();
      expect(r30.byServeKey.map((x: { serveKey: { id: string } | null; costUsd: number }) => [x.serveKey?.id ?? null, x.costUsd])).toEqual([[a.keyId, 100], [null, 1]]);
      const rb = (await get('/api/projects/pb/usage?by=serve_key')).json();
      expect(rb.byServeKey).toEqual([]);
      await run('pb', null, ago(1), 2);
      expect((await get('/api/projects/pb/usage?by=serve_key')).json().byServeKey.map((x: { serveKey: unknown }) => x.serveKey)).toEqual([null]);
      const bad = await get('/api/projects/pa/usage?by=agent');
      expect([bad.statusCode, bad.json().code]).toEqual([400, 'INVALID_REQUEST']);
    });

    it('a run without usage still counts as a run of its key (runs by started_at in the range)', async () => {
      await t.pool.query(`INSERT INTO spans (project_id, span_id, trace_id, run_id, kind, name, status, started_at, ended_at, serve_key_id)
        VALUES ('pa', 'ffffffffffffff01', 'f1', 'ffffffffffffff01', 'run', 'x', 'error', now() - interval '1 hour', now(), $1)`, [b.keyId]);
      const r = (await get('/api/projects/pa/usage?by=serve_key&range=7d')).json();
      expect(r.byServeKey).toEqual([{ serveKey: { id: b.keyId, label: 'cli', revoked: false }, runs: 1, calls: 0, tokens: 0, costUsd: null, unpricedCalls: 0 }]);
    });
  });

  it('the key answer carries the key\'s month spend (keyBudget\'s numbers); ingest keys null', async () => {
    await t.pool.query(`INSERT INTO usage (project_id, span_id, trace_id, run_id, model, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, priced, ts, budgeted, serve_key_id)
      VALUES ('pa', 'k1', 't', 'r', 'm', 1, 0, 0, 1, 1.5, true, now(), true, $1), ('pa', 'k2', 't', 'r', 'm', 1, 0, 0, 1, 0.25, true, now(), false, $1)`, [a.keyId]);
    await seedKey(t.pool, 'pa');
    const r = await get('/api/projects/pa/keys');
    KeysResponse.parse(r.json());
    const byId = Object.fromEntries((r.json().keys as { id: string; scope: string; spentUsd: number | null; allSpentUsd: number | null }[]).map((k) => [k.scope === 'serve' ? k.id : 'ingest', [k.spentUsd, k.allSpentUsd]]));
    expect(byId).toEqual({ [a.keyId]: [1.5, 1.75], [b.keyId]: [0, 0], [gone.keyId]: [0, 0], ingest: [null, null] });
  });
});
