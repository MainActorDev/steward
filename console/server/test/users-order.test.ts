/** `GET /api/users` lists people alphabetically by name (sketch A's Users table, data.js:55-62): locale-aware and
 *  case-insensitive, the email as the tie-break; not by when they were added. */

import { afterAll, beforeAll, expect, it } from 'vitest';
import { call, login, makeApp, seedUser, type TestApp } from './helpers/app.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

describeDb('users order', () => {
  let db: TestDb;
  let t: TestApp;
  beforeAll(async () => { db = await createTestDb(); t = await makeApp(db); });
  afterAll(async () => { await t.close(); await db.drop(); });

  it('alphabetical by name, case- and accent-insensitive, email breaks ties; insertion order does not matter', async () => {
    // added in this order on purpose
    const people: [string, string][] = [
      ['zoe@example.com', 'Zoë Adams'], ['dana@example.com', 'Dana Novak'], ['ana2@example.com', 'ana lima'], ['ben@example.com', 'Ben Okafor'],
      ['ana1@example.com', 'Ana Lima'], ['emil@example.com', 'Émile Roux'], ['eli@example.com', 'Eli Park'],
    ];
    for (const [email, name] of people) await seedUser(t.pool, { email, name, role: email === 'zoe@example.com' ? 'admin' : 'member' });
    const admin = await login(t.app, 'zoe@example.com');
    const r = await call(t.app, 'GET', '/api/users', { cookie: admin });
    expect(r.statusCode).toBe(200);
    expect(r.json().users.map((u: { email: string }) => u.email)).toEqual([
      'ana1@example.com', 'ana2@example.com', 'ben@example.com', 'dana@example.com', 'eli@example.com', 'emil@example.com', 'zoe@example.com',
    ]);
  });
});
