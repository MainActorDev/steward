/** Project keys (done-when 10, E20): shown once, stored as SHA-256, revocable, never listed with a secret; parsed only
 *  with the fixed-length regex (a secret holds `_` and `-`). */

import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { generateKey, KEY_RE, parseKey, secretHash, secretMatches } from '../src/projects/keys.ts';
import { call, login, makeApp, seedUser, truncateAll, type TestApp } from './helpers/app.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

describe('the key format', () => {
  it('a generated key whose secret holds both _ and - parses with the E20 regex', () => {
    let g = generateKey();
    for (let i = 0; i < 2000 && !(g.secret.includes('_') && g.secret.includes('-')); i++) g = generateKey();
    expect(g.secret).toMatch(/_/);
    expect(g.secret).toMatch(/-/);
    expect(parseKey(g.key)).toEqual({ keyId: g.keyId, secret: g.secret });
    // a fixed example too: a split('_') parser reads this as four parts
    expect(parseKey('stw_0123456789abcdef_ab_cd-ef_gh-ij_kl-mn_op-qr_st-uv_wx-yz_01-2')).toEqual({ keyId: '0123456789abcdef', secret: 'ab_cd-ef_gh-ij_kl-mn_op-qr_st-uv_wx-yz_01-2' });
  });

  it('every generated key matches; malformed keys do not parse', () => {
    for (let i = 0; i < 500; i++) expect(generateKey().key).toMatch(KEY_RE);
    for (const k of ['', 'stw_', 'stw_0123456789ABCDEF_' + 'a'.repeat(43), 'stw_0123456789abcdef_' + 'a'.repeat(42), 'stw_0123456789abcdef_' + 'a'.repeat(44), 'stw_0123456789abcdef_' + 'a'.repeat(42) + '=', 'xstw_0123456789abcdef_' + 'a'.repeat(43), ' stw_0123456789abcdef_' + 'a'.repeat(43)]) {
      expect(parseKey(k), k).toBeNull();
    }
  });

  it('secrets are compared over the full SHA-256 (a hash differing only in its last byte fails)', () => {
    const g = generateKey();
    const h = secretHash(g.secret);
    expect(secretMatches(h, g.secret)).toBe(true);
    const lastByte = Buffer.from(h); lastByte[31] = lastByte[31]! ^ 1;
    expect(secretMatches(lastByte, g.secret)).toBe(false);
    const firstByte = Buffer.from(h); firstByte[0] = firstByte[0]! ^ 1;
    expect(secretMatches(firstByte, g.secret)).toBe(false);
    expect(secretMatches(h.subarray(0, 8), g.secret)).toBe(false);
  });
});

describeDb('keys through the app', () => {
  let db: TestDb;
  let t: TestApp;
  let admin: string;
  beforeAll(async () => { db = await createTestDb(); t = await makeApp(db); });
  afterEach(async () => { await truncateAll(t.pool); });
  afterAll(async () => { await t.close(); await db.drop(); });

  async function project(id: string): Promise<void> {
    if (!admin || (await call(t.app, 'GET', '/api/auth/me', { cookie: admin })).statusCode !== 200) {
      await seedUser(t.pool, { email: 'admin@example.com', role: 'admin' });
      admin = await login(t.app, 'admin@example.com');
    }
    expect((await call(t.app, 'POST', '/api/projects', { cookie: admin, body: { id, name: id } })).statusCode).toBe(201);
  }

  it('create returns the key once; the database holds only its SHA-256; listing never returns it', async () => {
    await project('app');
    const r = await call(t.app, 'POST', '/api/projects/app/keys', { cookie: admin, body: { label: 'ci' } });
    expect(r.statusCode, r.body).toBe(201);
    const { key, secret } = r.json();
    const parsed = parseKey(secret)!;
    expect(parsed.keyId).toBe(key.id);
    expect(key).toMatchObject({ projectId: 'app', label: 'ci', scope: 'ingest', createdBy: 'admin <admin@example.com>', revokedAt: null });
    const row = (await t.pool.query('SELECT * FROM project_keys')).rows[0];
    expect(row.secret_sha256.equals(createHash('sha256').update(parsed.secret).digest())).toBe(true);
    expect(JSON.stringify(row)).not.toContain(parsed.secret);
    const list = await call(t.app, 'GET', '/api/projects/app/keys', { cookie: admin });
    expect(list.body).not.toContain(parsed.secret);
    expect(Object.keys(list.json().keys[0]).sort()).toEqual(['allSpentUsd', 'budgetHardUsd', 'budgetSoftUsd', 'budgetState', 'concurrentRuns', 'createdAt', 'createdBy', 'health', 'id', 'label', 'lastUsedAt', 'projectId', 'refusedUntil', 'revokedAt', 'runsPerMinute', 'scope', 'spentUsd']);
    const audit = (await t.pool.query("SELECT detail FROM audit_log WHERE action = 'key_created'")).rows;
    expect(JSON.stringify(audit)).not.toContain(parsed.secret);
  });

  it('revoke sets revoked_at once (one audit row); another project\'s key → 404', async () => {
    await project('app');
    await project('other');
    const { key } = (await call(t.app, 'POST', '/api/projects/app/keys', { cookie: admin, body: { label: 'ci' } })).json();
    const r1 = await call(t.app, 'POST', `/api/projects/app/keys/${key.id}/revoke`, { cookie: admin });
    expect(r1.json().key.revokedAt).not.toBeNull();
    const r2 = await call(t.app, 'POST', `/api/projects/app/keys/${key.id}/revoke`, { cookie: admin });
    expect(r2.json().key.revokedAt).toBe(r1.json().key.revokedAt);
    expect((await t.pool.query("SELECT 1 FROM audit_log WHERE action = 'key_revoked'")).rowCount).toBe(1);
    expect((await call(t.app, 'POST', `/api/projects/other/keys/${key.id}/revoke`, { cookie: admin })).statusCode).toBe(404);
    expect((await call(t.app, 'POST', '/api/projects/nope/keys', { cookie: admin, body: { label: 'x' } })).statusCode).toBe(404);
  });
});
