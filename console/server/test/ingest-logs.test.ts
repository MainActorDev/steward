/** The Authorization header and the key never reach the logs (plan §5.10 files: ingest-logs), on success, on a refused
 *  key and on a failed write; refusals log the key id and the reason only. */

import { afterAll, beforeAll, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import { createPool } from '../src/db/pool.ts';
import { testConfig } from './helpers/app.ts';
import { genEvents, noLimit, postEvents, seedKey } from './helpers/ingest.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

describeDb('ingest logs', () => {
  let db: TestDb;
  beforeAll(async () => { db = await createTestDb(); });
  afterAll(async () => { await db.drop(); });

  it('no key, secret or Authorization value in any log line (debug level)', async () => {
    const pool = createPool(db.url, { max: 3 });
    const lines: string[] = [];
    const app = buildApp({ config: testConfig(db, { logLevel: 'trace' }), pool, ingestBucket: noLimit(), logStream: { write: (l) => { lines.push(l); } } });
    try {
      await app.ready();
      const { key, keyId } = await seedKey(pool, 'pa');
      const revoked = await seedKey(pool, 'pa', { revoked: true });
      const ev = await genEvents(1, 2, 'pa');
      expect((await postEvents(app, key, ev)).statusCode).toBe(200);
      expect((await postEvents(app, revoked.key, ev)).statusCode).toBe(401);
      expect((await postEvents(app, `${key.slice(0, 21)}${'Z'.repeat(43)}`, ev)).statusCode).toBe(401);
      await pool.query(`CREATE FUNCTION fail_spans() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'boom'; END $$;
        CREATE TRIGGER fail_spans BEFORE INSERT ON spans FOR EACH ROW EXECUTE FUNCTION fail_spans()`);
      expect((await postEvents(app, key, [{ ...ev[0]!, spanId: 'abcdefabcdefabcd' }])).statusCode).toBe(503);
      const text = lines.join('');
      expect(text).toContain('"msg":"ingest key refused"');
      expect(text).toContain(`"keyId":"${revoked.keyId}","reason":"revoked"`);
      expect(text).toContain('ingest write failed');
      for (const secret of [key, key.slice(21), revoked.key, revoked.key.slice(21), 'Bearer ']) expect(text.includes(secret), secret.slice(0, 8)).toBe(false);
      expect(text).toContain(keyId); // the key id is not a secret
    } finally {
      await app.close(); await pool.end();
    }
  });

  // stage 4.2 (§12.2 done-when 12, K20, N3): planted content never reaches a log line — not from a stored batch, a
  // refused one, or a failing one whose database error quotes it in its detail or in a cast error's primary message
  it('planted content: stored, refused, and in a forced database error (detail; cast message) → logged by code only', async () => {
    const pool = createPool(db.url, { max: 3 });
    const lines: string[] = [];
    const app = buildApp({ config: testConfig(db, { logLevel: 'trace' }), pool, ingestBucket: noLimit(), logStream: { write: (l) => { lines.push(l); } } });
    try {
      await app.ready();
      const on = await seedKey(pool, 'con');
      const off = await seedKey(pool, 'coff');
      await pool.query(`UPDATE projects SET content_enabled = true WHERE id = 'con'`);
      const PLANT = 'planted-content-7d1f0c';
      const c = (p: string, span: string, text: string) => ({ v: 1, type: 'content', ts: Date.now(), projectId: p, traceId: 'a'.repeat(32), spanId: span, runId: span, kind: 'model.output', seq: 0, text, bytes: text.length, truncated: false, redactions: 0, sanitized: 0, toolCalls: [{ id: 'c', name: 'f', arguments: `{"q":"${PLANT}-args"}` }] });
      const body = (p: string, span: string, text: string) => JSON.stringify({ events: [], content: [c(p, span, text)] });
      const send = (key: string, raw: string) => postEvents(app, key, [], { raw });
      expect((await send(on.key, body('con', '0000000000000001', `${PLANT}-stored`))).statusCode).toBe(200);
      expect((await send(off.key, body('coff', '0000000000000002', `${PLANT}-refused`))).json().contentRejected).toEqual([{ index: 0, code: 'CONTENT_OFF' }]);
      await pool.query(`CREATE FUNCTION fail_content() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'content refused' USING DETAIL = NEW.text; END $$;
        CREATE TRIGGER fail_content BEFORE INSERT ON content FOR EACH ROW EXECUTE FUNCTION fail_content()`);
      expect((await send(on.key, body('con', '0000000000000003', `${PLANT}-detail`))).statusCode).toBe(503);
      await pool.query(`CREATE OR REPLACE FUNCTION fail_content() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM NEW.text::integer; RETURN NEW; END $$`);
      expect((await send(on.key, body('con', '0000000000000004', `${PLANT}-cast`))).statusCode).toBe(503);
      await pool.query('DROP TRIGGER fail_content ON content; DROP FUNCTION fail_content()');
      const text = lines.join('');
      expect(text).toContain('"code":"P0001"');
      expect(text).toContain('"code":"22P02"');
      expect(text.includes(PLANT)).toBe(false);
    } finally {
      await app.close(); await pool.end();
    }
  });
});
