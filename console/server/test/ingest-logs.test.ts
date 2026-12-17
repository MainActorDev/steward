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
});
