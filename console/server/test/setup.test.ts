/** The first admin (done-when 3): the claim token is printed once by the E33 writer, stored as SHA-256, replaced by a
 *  later start with no admin, accepted once; concurrent claims make exactly one admin. */

import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { ensureClaimToken } from '../src/accounts/setup.ts';
import { CLAIM_PREFIX } from '../src/accounts/claim-output.ts';
import { call, makeApp, PASSWORD, seedUser, truncateAll, type TestApp } from './helpers/app.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

const TOKEN_LINE = new RegExp(`^${CLAIM_PREFIX}([A-Za-z0-9_-]{43}) \\(open https://console\\.test/setup and paste it; it works once\\)\\n$`);

describeDb('first-admin claim', () => {
  let db: TestDb;
  let t: TestApp;
  beforeAll(async () => { db = await createTestDb(); t = await makeApp(db); });
  afterEach(async () => { await truncateAll(t.pool); });
  afterAll(async () => { await t.close(); await db.drop(); });

  async function printed(): Promise<string> {
    const lines: string[] = [];
    expect(await ensureClaimToken(t.pool, 'https://console.test', (l) => lines.push(l))).toBe(true);
    expect(lines).toHaveLength(1);
    const m = TOKEN_LINE.exec(lines[0]!);
    expect(m, lines[0]).not.toBeNull();
    return m![1]!;
  }

  it('prints one token; only its SHA-256 is stored; a later start replaces the unused token', async () => {
    const first = await printed();
    const rows = (await t.pool.query<{ token_sha256: Buffer }>('SELECT token_sha256 FROM setup_tokens')).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]!.token_sha256.equals(createHash('sha256').update(first).digest())).toBe(true);
    const second = await printed();
    expect(second).not.toBe(first);
    expect((await t.pool.query('SELECT 1 FROM setup_tokens')).rowCount).toBe(1);
    const old = await call(t.app, 'POST', '/api/auth/setup', { body: { token: first, email: 'a@example.com', name: 'A', password: PASSWORD } });
    expect(old.statusCode).toBe(410);
    expect(old.json()).toMatchObject({ code: 'TOKEN_USED_OR_EXPIRED' });
  });

  it('with an enabled admin nothing is printed', async () => {
    await seedUser(t.pool, { email: 'admin@example.com', role: 'admin' });
    const lines: string[] = [];
    expect(await ensureClaimToken(t.pool, 'https://console.test', (l) => lines.push(l))).toBe(false);
    expect(lines).toEqual([]);
  });

  it('logins switched on later with users present but no admin → a claim token is printed', async () => {
    await seedUser(t.pool, { email: 'member@example.com', role: 'member' });
    await printed();
  });

  it('setup with the token creates the admin once (201); a second use → 409 ALREADY_CLAIMED; the audit row exists', async () => {
    const token = await printed();
    const r = await call(t.app, 'POST', '/api/auth/setup', { body: { token, email: 'Owner@Example.com', name: 'Owner', password: PASSWORD } });
    expect(r.statusCode, r.body).toBe(201);
    expect(r.json().user).toMatchObject({ email: 'Owner@Example.com', role: 'admin', active: true, disabled: false });
    const again = await call(t.app, 'POST', '/api/auth/setup', { body: { token, email: 'x@example.com', name: 'X', password: PASSWORD } });
    expect(again.statusCode).toBe(409);
    const a = await t.pool.query('SELECT action, actor_label FROM audit_log');
    expect(a.rows).toEqual([{ action: 'setup_claimed', actor_label: 'Owner <Owner@Example.com>' }]);
    expect((await t.pool.query('SELECT used_at FROM setup_tokens')).rows[0].used_at).not.toBeNull();
  });

  it('an unknown token while no admin exists → 410; a password under 12 characters → 400', async () => {
    await printed();
    expect((await call(t.app, 'POST', '/api/auth/setup', { body: { token: 'nope', email: 'a@example.com', name: 'A', password: PASSWORD } })).statusCode).toBe(410);
    const short = await call(t.app, 'POST', '/api/auth/setup', { body: { token: 'nope', email: 'a@example.com', name: 'A', password: 'elevenchars' } });
    expect(short.statusCode).toBe(400);
    expect(short.json()).toMatchObject({ code: 'INVALID_REQUEST' });
  });

  it('8 concurrent setup calls with the token make exactly one admin (3 rounds)', async () => {
    for (let round = 0; round < 3; round++) {
      await truncateAll(t.pool);
      const token = await printed();
      const rs = await Promise.all(Array.from({ length: 8 }, (_, i) =>
        call(t.app, 'POST', '/api/auth/setup', { body: { token, email: `admin${round}-${i}@example.com`, name: `A${i}`, password: PASSWORD } })));
      expect(rs.map((r) => r.statusCode).filter((c) => c === 201)).toHaveLength(1);
      expect(rs.every((r) => [201, 409, 410].includes(r.statusCode))).toBe(true);
      expect((await t.pool.query("SELECT 1 FROM users WHERE role = 'admin'")).rowCount).toBe(1);
    }
  });
});
