/** Long session ids reach their session page (stage 9.2 deviation; released bug found by the r4-a (3) test).
 *  `/v1/events` and OTLP store session ids up to 256 code points (Zod 4 counts code points; phase-9 D6). find-my-way
 *  9.10.2 compares `maxParamLength` with the DECODED path part's UTF-16 length (measured: 256 ASCII → 256, 256 `%`
 *  or `/` → 256 although 768 encoded, 256 CJK → 256 although 2,304 encoded, 256 emoji → 512 although 3,072 encoded).
 *  So the worst valid id is 256 four-byte characters = 512 UTF-16 units, and the released 128 answered the framework's
 *  404 for every id over 128 units: stored and listed, but its page never opened.
 *  - the worst case (256 emoji, 3,072 characters percent-encoded) opens the session page and the content preview;
 *  - a 257-code-point ASCII id gets the route's own refusal (no such session, no query); a 257-emoji id (514 units) is
 *    over the router limit and gets the framework's 404 problem — neither crashes. */

import { afterAll, beforeAll, expect, it } from 'vitest';
import { MAX_PARAM_LENGTH } from '../src/http/framework-errors.ts';
import { call, makeApp, type TestApp } from './helpers/app.ts';
import { seedKey } from './helpers/ingest.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

const WORST = '😀'.repeat(256);

describeDb('long session ids', () => {
  let db: TestDb;
  let t: TestApp;
  beforeAll(async () => {
    db = await createTestDb();
    t = await makeApp(db, { logins: false });
    await seedKey(t.pool, 'pa');
    await t.pool.query(`INSERT INTO spans (project_id, span_id, trace_id, run_id, session_id, kind, name, status, started_at, ended_at)
      VALUES ('pa', '00000000000000a1', $2, '00000000000000a1', $1, 'run', 'r', 'ok', now(), now())`, [WORST, 'ab'.repeat(16)]);
  }, 60_000);
  afterAll(async () => { await t.close(); await db.drop(); });

  it('the router limit is the measured worst case: 512', () => { expect(MAX_PARAM_LENGTH).toBe(512); });

  it('a 256-emoji id (3,072 characters encoded) opens its session page and content preview', async () => {
    const enc = encodeURIComponent(WORST);
    expect([[...WORST].length, WORST.length, enc.length]).toEqual([256, 512, 3_072]);
    const r = await call(t.app, 'GET', `/api/projects/pa/sessions/${enc}`);
    expect(r.statusCode).toBe(200);
    expect(r.json().session.id ?? r.json().session.sessionId).toBe(WORST);
    expect((await call(t.app, 'GET', `/api/projects/pa/sessions/${enc}/content/delete-preview`)).statusCode).toBe(200);
  });

  it('257 code points: the route\'s own refusal (ASCII) or the framework\'s 404 problem (emoji, 514 units) — never a crash', async () => {
    const a = await call(t.app, 'GET', `/api/projects/pa/sessions/${'x'.repeat(257)}`);
    expect([a.statusCode, a.json().code, a.json().detail]).toEqual([404, 'NOT_FOUND', 'no such session in this project']);
    const e = await call(t.app, 'GET', `/api/projects/pa/sessions/${encodeURIComponent('😀'.repeat(257))}`);
    expect([e.statusCode, e.json().code, e.json().detail]).toEqual([404, 'NOT_FOUND', 'no such resource']);
    expect(e.headers['x-request-id']).toBe(e.json().requestId);
  });
});
